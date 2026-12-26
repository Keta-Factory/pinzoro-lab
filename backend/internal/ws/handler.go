package ws

import (
	"context"
	"net/http"
	"strings"
	"time"

	"github.com/aws/aws-lambda-go/events"
)

const (
	defaultTTLDuration = 2 * time.Hour
	maxRoomIDLength    = 64
)

type ConnectionStore interface {
	Put(ctx context.Context, roomID, connectionID string, expiresAt int64) error
	DeleteByConnectionID(ctx context.Context, connectionID string) error
}

type Handler struct {
	store ConnectionStore
	now   func() time.Time
	onErr func(route string, err error)
}

func NewHandler(store ConnectionStore, now func() time.Time, onErr func(route string, err error)) *Handler {
	if now == nil {
		now = time.Now
	}
	return &Handler{
		store: store,
		now:   now,
		onErr: onErr,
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
		roomID := strings.TrimSpace(req.QueryStringParameters["roomId"])
		if roomID == "" || len(roomID) > maxRoomIDLength {
			return jsonResponse(http.StatusBadRequest, `{"error":"invalid_room_id"}`)
		}
		expiresAt := h.now().Add(defaultTTLDuration).Unix()
		if err := h.store.Put(ctx, roomID, connectionID, expiresAt); err != nil {
			h.logErr(routeKey, err)
			return jsonResponse(http.StatusInternalServerError, `{"error":"internal_error"}`)
		}
		return jsonResponse(http.StatusOK, `{"status":"connected"}`)

	case "$disconnect":
		if err := h.store.DeleteByConnectionID(ctx, connectionID); err != nil {
			h.logErr(routeKey, err)
			return jsonResponse(http.StatusInternalServerError, `{"error":"internal_error"}`)
		}
		return jsonResponse(http.StatusOK, `{"status":"disconnected"}`)

	default:
		return jsonResponse(http.StatusNotFound, `{"error":"route_not_found"}`)
	}
}

func (h *Handler) logErr(route string, err error) {
	if h.onErr != nil {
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
