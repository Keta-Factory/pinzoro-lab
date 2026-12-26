package ws

import (
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"strings"
	"testing"
	"time"

	"github.com/aws/aws-lambda-go/events"
)

type stubStore struct {
	putRoomID     string
	putConnID     string
	putExpiresAt  int64
	deletedConnID string
	deletedPairs  [][2]string
	roomByConn    map[string]string
	connsByRoom   map[string][]string
	putErr        error
	delErr        error
}

func (s *stubStore) Put(_ context.Context, roomID, connectionID string, expiresAt int64) error {
	s.putRoomID = roomID
	s.putConnID = connectionID
	s.putExpiresAt = expiresAt
	return s.putErr
}

func (s *stubStore) Delete(_ context.Context, roomID, connectionID string) error {
	s.deletedPairs = append(s.deletedPairs, [2]string{roomID, connectionID})
	return s.delErr
}

func (s *stubStore) DeleteByConnectionID(_ context.Context, connectionID string) error {
	s.deletedConnID = connectionID
	return s.delErr
}

func (s *stubStore) FindRoomByConnectionID(_ context.Context, connectionID string) (string, error) {
	return s.roomByConn[connectionID], nil
}

func (s *stubStore) ListConnectionIDsByRoom(_ context.Context, roomID string) ([]string, error) {
	return s.connsByRoom[roomID], nil
}

type stubBroadcaster struct {
	sent     map[string][]byte
	goneIDs  map[string]bool
	failErr  error
}

func (b *stubBroadcaster) PostToConnection(_ context.Context, connectionID string, payload []byte) error {
	if b.goneIDs[connectionID] {
		return ErrConnectionGone
	}
	if b.failErr != nil {
		return b.failErr
	}
	if b.sent == nil {
		b.sent = map[string][]byte{}
	}
	b.sent[connectionID] = payload
	return nil
}

func TestHandleConnectSuccess(t *testing.T) {
	fixedNow := time.Unix(1700000000, 0)
	store := &stubStore{}
	h := NewHandler(store, nil, func() time.Time { return fixedNow }, nil)

	res := h.Handle(context.Background(), events.APIGatewayWebsocketProxyRequest{
		QueryStringParameters: map[string]string{"roomId": "test-room"},
		RequestContext: events.APIGatewayWebsocketProxyRequestContext{
			RouteKey:     "$connect",
			ConnectionID: "conn-1",
		},
	})

	if res.StatusCode != http.StatusOK {
		t.Fatalf("expected 200, got %d", res.StatusCode)
	}
	if store.putRoomID != "test-room" || store.putConnID != "conn-1" {
		t.Fatalf("unexpected put args: room=%q conn=%q", store.putRoomID, store.putConnID)
	}
	wantExpires := fixedNow.Add(2 * time.Hour).Unix()
	if store.putExpiresAt != wantExpires {
		t.Fatalf("expected expiresAt=%d, got %d", wantExpires, store.putExpiresAt)
	}
}

func TestHandleConnectInvalidRoomID(t *testing.T) {
	store := &stubStore{}
	h := NewHandler(store, nil, nil, nil)

	res := h.Handle(context.Background(), events.APIGatewayWebsocketProxyRequest{
		RequestContext: events.APIGatewayWebsocketProxyRequestContext{
			RouteKey:     "$connect",
			ConnectionID: "conn-1",
		},
	})

	if res.StatusCode != http.StatusBadRequest {
		t.Fatalf("expected 400, got %d", res.StatusCode)
	}
	if store.putConnID != "" {
		t.Fatal("store.Put should not be called when roomId is missing")
	}
}

func TestHandleDisconnectSuccess(t *testing.T) {
	store := &stubStore{}
	h := NewHandler(store, nil, nil, nil)

	res := h.Handle(context.Background(), events.APIGatewayWebsocketProxyRequest{
		RequestContext: events.APIGatewayWebsocketProxyRequestContext{
			RouteKey:     "$disconnect",
			ConnectionID: "conn-9",
		},
	})

	if res.StatusCode != http.StatusOK {
		t.Fatalf("expected 200, got %d", res.StatusCode)
	}
	if store.deletedConnID != "conn-9" {
		t.Fatalf("expected deleted conn-9, got %q", store.deletedConnID)
	}
}

func TestHandleSendBroadcastAndCleanupGone(t *testing.T) {
	store := &stubStore{
		roomByConn: map[string]string{
			"conn-a": "room-1",
		},
		connsByRoom: map[string][]string{
			"room-1": {"conn-a", "conn-b", "conn-stale"},
			"room-2": {"conn-other"},
		},
	}
	bc := &stubBroadcaster{
		goneIDs: map[string]bool{"conn-stale": true},
	}
	h := NewHandler(store, func(_, _ string) Broadcaster { return bc }, nil, nil)

	res := h.Handle(context.Background(), events.APIGatewayWebsocketProxyRequest{
		Body: `{"action":"send","message":"ピンゾロ！"}`,
		RequestContext: events.APIGatewayWebsocketProxyRequestContext{
			RouteKey:     "send",
			ConnectionID: "conn-a",
			DomainName:   "example.execute-api.ap-northeast-1.amazonaws.com",
			Stage:        "dev",
		},
	})

	if res.StatusCode != http.StatusOK {
		t.Fatalf("expected 200, got %d", res.StatusCode)
	}
	if len(bc.sent) != 2 {
		t.Fatalf("expected 2 recipients, got %d", len(bc.sent))
	}
	if _, ok := bc.sent["conn-other"]; ok {
		t.Fatal("message leaked to another room")
	}
	var got broadcastPayload
	if err := json.Unmarshal(bc.sent["conn-b"], &got); err != nil {
		t.Fatalf("invalid json payload: %v", err)
	}
	if got.RoomID != "room-1" || got.From != "conn-a" || got.Message != "ピンゾロ！" {
		t.Fatalf("unexpected payload: %+v", got)
	}
	if len(store.deletedPairs) != 1 || store.deletedPairs[0] != [2]string{"room-1", "conn-stale"} {
		t.Fatalf("expected stale connection cleanup, got %+v", store.deletedPairs)
	}
}

func TestHandleSendValidationErrors(t *testing.T) {
	store := &stubStore{roomByConn: map[string]string{}}
	bc := &stubBroadcaster{}
	h := NewHandler(store, func(_, _ string) Broadcaster { return bc }, nil, nil)

	emptyRes := h.Handle(context.Background(), events.APIGatewayWebsocketProxyRequest{
		Body: `{"action":"send","message":"   "}`,
		RequestContext: events.APIGatewayWebsocketProxyRequestContext{
			RouteKey:     "send",
			ConnectionID: "conn-a",
		},
	})
	if emptyRes.StatusCode != http.StatusBadRequest {
		t.Fatalf("expected 400 for empty message, got %d", emptyRes.StatusCode)
	}

	unregRes := h.Handle(context.Background(), events.APIGatewayWebsocketProxyRequest{
		Body: `{"action":"send","message":"hi"}`,
		RequestContext: events.APIGatewayWebsocketProxyRequestContext{
			RouteKey:     "send",
			ConnectionID: "conn-unknown",
		},
	})
	if unregRes.StatusCode != http.StatusNotFound {
		t.Fatalf("expected 404 for unregistered connection, got %d", unregRes.StatusCode)
	}
}

func TestHandleStoreErrorHidesDetails(t *testing.T) {
	store := &stubStore{putErr: errors.New("sensitive-internal-detail")}
	var loggedRoute string
	h := NewHandler(store, nil, nil, func(route string, _ error) {
		loggedRoute = route
	})

	res := h.Handle(context.Background(), events.APIGatewayWebsocketProxyRequest{
		QueryStringParameters: map[string]string{"roomId": "test-room"},
		RequestContext: events.APIGatewayWebsocketProxyRequestContext{
			RouteKey:     "$connect",
			ConnectionID: "conn-1",
		},
	})

	if res.StatusCode != http.StatusInternalServerError {
		t.Fatalf("expected 500, got %d", res.StatusCode)
	}
	if strings.Contains(res.Body, "sensitive-internal-detail") {
		t.Fatal("response body leaked internal error detail")
	}
	if loggedRoute != "$connect" {
		t.Fatalf("expected logged route $connect, got %q", loggedRoute)
	}
}

func TestHandleUnknownRoute(t *testing.T) {
	h := NewHandler(&stubStore{}, nil, nil, nil)

	res := h.Handle(context.Background(), events.APIGatewayWebsocketProxyRequest{
		RequestContext: events.APIGatewayWebsocketProxyRequestContext{
			RouteKey:     "unknown",
			ConnectionID: "conn-1",
		},
	})

	if res.StatusCode != http.StatusNotFound {
		t.Fatalf("expected 404, got %d", res.StatusCode)
	}
}
