package ws

import (
	"context"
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
	putErr        error
	delErr        error
}

func (s *stubStore) Put(_ context.Context, roomID, connectionID string, expiresAt int64) error {
	s.putRoomID = roomID
	s.putConnID = connectionID
	s.putExpiresAt = expiresAt
	return s.putErr
}

func (s *stubStore) DeleteByConnectionID(_ context.Context, connectionID string) error {
	s.deletedConnID = connectionID
	return s.delErr
}

func TestHandleConnectSuccess(t *testing.T) {
	fixedNow := time.Unix(1700000000, 0)
	store := &stubStore{}
	h := NewHandler(store, func() time.Time { return fixedNow }, nil)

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
	h := NewHandler(store, nil, nil)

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
	h := NewHandler(store, nil, nil)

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

func TestHandleStoreErrorHidesDetails(t *testing.T) {
	store := &stubStore{putErr: errors.New("sensitive-internal-detail")}
	var loggedRoute string
	h := NewHandler(store, nil, func(route string, _ error) {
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
	h := NewHandler(&stubStore{}, nil, nil)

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
