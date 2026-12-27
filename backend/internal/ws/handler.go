package ws

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"strings"
	"time"

	"github.com/Keta-Factory/pinzoro-lab/backend/internal/auth"
	"github.com/aws/aws-lambda-go/events"
)

const (
	defaultTTLDuration = 2 * time.Hour
	maxMessageLength   = 2048
	maxEventBytes      = 16 * 1024
	typeRoomEvent      = "room_event"
)

var ErrConnectionGone = errors.New("connection_gone")

type ConnectionStore interface {
	Put(ctx context.Context, roomID, connectionID, userID string, expiresAt int64) error
	Delete(ctx context.Context, roomID, connectionID string) error
	DeleteByConnectionID(ctx context.Context, connectionID string) error
	FindRoomByConnectionID(ctx context.Context, connectionID string) (string, error)
	ListConnectionIDsByRoom(ctx context.Context, roomID string) ([]string, error)
}

type Broadcaster interface {
	PostToConnection(ctx context.Context, connectionID string, payload []byte) error
}

type BroadcasterFactory func(domainName, stage string) Broadcaster

type sendRequest struct {
	Action  string          `json:"action"`
	Message string          `json:"message"`
	Event   json.RawMessage `json:"event"`
}

type broadcastPayload struct {
	RoomID  string `json:"roomId"`
	From    string `json:"from"`
	Message string `json:"message"`
}

type roomEventPayload struct {
	Type   string          `json:"type"`
	RoomID string          `json:"roomId"`
	From   string          `json:"from"`
	Event  json.RawMessage `json:"event"`
}

type Handler struct {
	store              ConnectionStore
	broadcasterFactory BroadcasterFactory
	verifier           auth.TokenVerifier
	checker            RoomMembershipChecker
	now                func() time.Time
	onErr              func(route string, err error)
}

func NewHandler(
	store ConnectionStore,
	broadcasterFactory BroadcasterFactory,
	verifier auth.TokenVerifier,
	checker RoomMembershipChecker,
	now func() time.Time,
	onErr func(route string, err error),
) *Handler {
	if now == nil {
		now = time.Now
	}
	return &Handler{
		store:              store,
		broadcasterFactory: broadcasterFactory,
		verifier:           verifier,
		checker:            checker,
		now:                now,
		onErr:              onErr,
	}
}

func (h *Handler) Handle(ctx context.Context, req events.APIGatewayWebsocketProxyRequest) events.APIGatewayProxyResponse {
	routeKey := req.RequestContext.RouteKey
	connectionID := strings.TrimSpace(req.RequestContext.ConnectionID)
	if connectionID == "" {
		return jsonResponse(http.StatusBadRequest, `{"error":"missing_connection_id"}`)
	}

	switch routeKey {
	case "$connect":
		return h.handleConnect(ctx, req, connectionID)

	case "$disconnect":
		if err := h.store.DeleteByConnectionID(ctx, connectionID); err != nil {
			h.logErr(routeKey, err)
			return jsonResponse(http.StatusInternalServerError, `{"error":"internal_error"}`)
		}
		return jsonResponse(http.StatusOK, `{"status":"disconnected"}`)

	case "send":
		return h.handleSend(ctx, req, connectionID)

	default:
		return jsonResponse(http.StatusNotFound, `{"error":"route_not_found"}`)
	}
}

func (h *Handler) handleConnect(
	ctx context.Context,
	req events.APIGatewayWebsocketProxyRequest,
	connectionID string,
) events.APIGatewayProxyResponse {
	if h.verifier == nil {
		h.logErr("$connect", errors.New("verifier_unconfigured"))
		return jsonResponse(http.StatusInternalServerError, `{"error":"internal_error"}`)
	}
	rawToken := extractConnectToken(req)
	if rawToken == "" {
		return jsonResponse(http.StatusUnauthorized, `{"error":"unauthorized"}`)
	}
	identity, err := h.verifier.Verify(ctx, rawToken)
	if err != nil {
		if errors.Is(err, auth.ErrJWKSFetch) {
			h.logErr("$connect", err)
			return jsonResponse(http.StatusServiceUnavailable, `{"error":"auth_unavailable"}`)
		}
		return jsonResponse(http.StatusUnauthorized, `{"error":"unauthorized"}`)
	}
	roomID := strings.ToLower(strings.TrimSpace(req.QueryStringParameters["roomId"]))
	if !isValidUUID(roomID) {
		return jsonResponse(http.StatusBadRequest, `{"error":"invalid_room_id"}`)
	}
	if h.checker != nil {
		isMember, err := h.checker.IsRoomMember(ctx, roomID, identity.Subject)
		if err != nil {
			h.logErr("$connect", err)
			return jsonResponse(http.StatusInternalServerError, `{"error":"internal_error"}`)
		}
		if !isMember {
			return jsonResponse(http.StatusForbidden, `{"error":"forbidden"}`)
		}
	}
	expiresAt := h.now().Add(defaultTTLDuration).Unix()
	if err := h.store.Put(ctx, roomID, connectionID, identity.Subject, expiresAt); err != nil {
		h.logErr("$connect", err)
		return jsonResponse(http.StatusInternalServerError, `{"error":"internal_error"}`)
	}
	return jsonResponse(http.StatusOK, `{"status":"connected"}`)
}

func (h *Handler) handleSend(
	ctx context.Context,
	req events.APIGatewayWebsocketProxyRequest,
	connectionID string,
) events.APIGatewayProxyResponse {
	var body sendRequest
	if err := json.Unmarshal([]byte(req.Body), &body); err != nil {
		return jsonResponse(http.StatusBadRequest, `{"error":"invalid_json"}`)
	}

	var validatedEvent json.RawMessage
	var message string
	eventRaw := bytes.TrimSpace(body.Event)
	if len(eventRaw) > 0 {
		if strings.TrimSpace(body.Message) != "" {
			return jsonResponse(http.StatusBadRequest, `{"error":"invalid_event"}`)
		}
		ev, errCode := validateRoomEvent(eventRaw)
		if errCode != "" {
			return jsonResponse(http.StatusBadRequest, `{"error":"`+errCode+`"}`)
		}
		validatedEvent = ev
	} else {
		message = strings.TrimSpace(body.Message)
		if message == "" || len(message) > maxMessageLength {
			return jsonResponse(http.StatusBadRequest, `{"error":"invalid_message"}`)
		}
	}

	if h.broadcasterFactory == nil {
		h.logErr("send", errors.New("broadcaster_unconfigured"))
		return jsonResponse(http.StatusInternalServerError, `{"error":"internal_error"}`)
	}

	roomID, err := h.store.FindRoomByConnectionID(ctx, connectionID)
	if err != nil {
		h.logErr("send", err)
		return jsonResponse(http.StatusInternalServerError, `{"error":"internal_error"}`)
	}
	if roomID == "" {
		return jsonResponse(http.StatusNotFound, `{"error":"connection_not_registered"}`)
	}

	targets, err := h.store.ListConnectionIDsByRoom(ctx, roomID)
	if err != nil {
		h.logErr("send", err)
		return jsonResponse(http.StatusInternalServerError, `{"error":"internal_error"}`)
	}

	var payload []byte
	if len(validatedEvent) > 0 {
		payload, err = json.Marshal(roomEventPayload{
			Type:   typeRoomEvent,
			RoomID: roomID,
			From:   connectionID,
			Event:  validatedEvent,
		})
	} else {
		payload, err = json.Marshal(broadcastPayload{
			RoomID:  roomID,
			From:    connectionID,
			Message: message,
		})
	}
	if err != nil {
		h.logErr("send", err)
		return jsonResponse(http.StatusInternalServerError, `{"error":"internal_error"}`)
	}

	broadcaster := h.broadcasterFactory(req.RequestContext.DomainName, req.RequestContext.Stage)
	if broadcaster == nil {
		h.logErr("send", errors.New("broadcaster_unconfigured"))
		return jsonResponse(http.StatusInternalServerError, `{"error":"internal_error"}`)
	}

	for _, targetID := range targets {
		if err := broadcaster.PostToConnection(ctx, targetID, payload); err != nil {
			if errors.Is(err, ErrConnectionGone) {
				if delErr := h.store.Delete(ctx, roomID, targetID); delErr != nil {
					h.logErr("send", delErr)
				}
				continue
			}
			h.logErr("send", err)
		}
	}

	return jsonResponse(http.StatusOK, `{"status":"sent"}`)
}

func validateRoomEvent(raw []byte) (json.RawMessage, string) {
	if len(raw) > maxEventBytes {
		return nil, "event_too_large"
	}
	if len(raw) == 0 || raw[0] != '{' {
		return nil, "invalid_event"
	}
	var fields map[string]json.RawMessage
	if err := json.Unmarshal(raw, &fields); err != nil {
		return nil, "invalid_event"
	}
	rawType, ok := fields["type"]
	if !ok {
		return nil, "invalid_event"
	}
	var eventType string
	if err := json.Unmarshal(rawType, &eventType); err != nil || strings.TrimSpace(eventType) == "" {
		return nil, "invalid_event"
	}
	var compacted bytes.Buffer
	if err := json.Compact(&compacted, raw); err != nil {
		return nil, "invalid_event"
	}
	return compacted.Bytes(), ""
}

func extractConnectToken(req events.APIGatewayWebsocketProxyRequest) string {
	if tok := strings.TrimSpace(req.QueryStringParameters["token"]); tok != "" {
		return tok
	}
	for k, v := range req.Headers {
		if strings.EqualFold(k, "Authorization") {
			trimmed := strings.TrimSpace(v)
			if len(trimmed) > 7 && strings.EqualFold(trimmed[:7], "Bearer ") {
				return strings.TrimSpace(trimmed[7:])
			}
		}
	}
	return ""
}

func (h *Handler) logErr(route string, err error) {
	if h.onErr != nil && err != nil {
		h.onErr(route, err)
	}
}

func jsonResponse(status int, body string) events.APIGatewayProxyResponse {
	return events.APIGatewayProxyResponse{
		StatusCode: status,
		Headers: map[string]string{
			"content-type": "application/json",
		},
		Body: body,
	}
}
