package ws

import (
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"strings"
	"testing"
	"time"

	"github.com/Keta-Factory/pinzoro-lab/backend/internal/auth"
	"github.com/aws/aws-lambda-go/events"
)

type stubStore struct {
	putRoomID     string
	putConnID     string
	putUserID     string
	putExpiresAt  int64
	deletedConnID string
	deletedPairs  [][2]string
	roomByConn    map[string]string
	connsByRoom   map[string][]string
	putErr        error
	delErr        error
}

func (s *stubStore) Put(_ context.Context, roomID, connectionID, userID string, expiresAt int64) error {
	s.putRoomID = roomID
	s.putConnID = connectionID
	s.putUserID = userID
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

type stubVerifier struct {
	identity auth.Identity
	err      error
	gotToken string
}

func (v *stubVerifier) Verify(_ context.Context, rawToken string) (auth.Identity, error) {
	v.gotToken = rawToken
	if v.err != nil {
		return auth.Identity{}, v.err
	}
	return v.identity, nil
}

type stubBroadcaster struct {
	sent    map[string][]byte
	goneIDs map[string]bool
	failErr error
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
	verifier := &stubVerifier{
		identity: auth.Identity{Provider: auth.ProviderClerk, Subject: "user_123", DisplayName: "Keita"},
	}
	h := NewHandler(store, nil, verifier, func() time.Time { return fixedNow }, nil)

	res := h.Handle(context.Background(), events.APIGatewayWebsocketProxyRequest{
		QueryStringParameters: map[string]string{
			"roomId": "test-room",
			"token":  "valid-jwt",
		},
		RequestContext: events.APIGatewayWebsocketProxyRequestContext{
			RouteKey:     "$connect",
			ConnectionID: "conn-1",
		},
	})

	if res.StatusCode != http.StatusOK {
		t.Fatalf("expected 200, got %d", res.StatusCode)
	}
	if verifier.gotToken != "valid-jwt" {
		t.Fatalf("expected token valid-jwt, got %q", verifier.gotToken)
	}
	if store.putRoomID != "test-room" || store.putConnID != "conn-1" || store.putUserID != "user_123" {
		t.Fatalf("unexpected put args: room=%q conn=%q user=%q", store.putRoomID, store.putConnID, store.putUserID)
	}
	wantExpires := fixedNow.Add(2 * time.Hour).Unix()
	if store.putExpiresAt != wantExpires {
		t.Fatalf("expected expiresAt=%d, got %d", wantExpires, store.putExpiresAt)
	}
}

func TestHandleConnectBearerHeader(t *testing.T) {
	store := &stubStore{}
	verifier := &stubVerifier{
		identity: auth.Identity{Provider: auth.ProviderClerk, Subject: "user_hdr"},
	}
	h := NewHandler(store, nil, verifier, nil, nil)

	res := h.Handle(context.Background(), events.APIGatewayWebsocketProxyRequest{
		Headers:               map[string]string{"authorization": "Bearer hdr-jwt"},
		QueryStringParameters: map[string]string{"roomId": "room-h"},
		RequestContext: events.APIGatewayWebsocketProxyRequestContext{
			RouteKey:     "$connect",
			ConnectionID: "conn-h",
		},
	})

	if res.StatusCode != http.StatusOK {
		t.Fatalf("expected 200, got %d", res.StatusCode)
	}
	if verifier.gotToken != "hdr-jwt" || store.putUserID != "user_hdr" {
		t.Fatalf("unexpected token=%q user=%q", verifier.gotToken, store.putUserID)
	}
}

func TestHandleConnectAuthErrors(t *testing.T) {
	t.Run("missing token returns 401", func(t *testing.T) {
		store := &stubStore{}
		h := NewHandler(store, nil, &stubVerifier{}, nil, nil)

		res := h.Handle(context.Background(), events.APIGatewayWebsocketProxyRequest{
			QueryStringParameters: map[string]string{"roomId": "test-room"},
			RequestContext: events.APIGatewayWebsocketProxyRequestContext{
				RouteKey:     "$connect",
				ConnectionID: "conn-1",
			},
		})
		if res.StatusCode != http.StatusUnauthorized {
			t.Fatalf("expected 401, got %d", res.StatusCode)
		}
		if store.putConnID != "" {
			t.Fatal("store.Put should not be called when unauthorized")
		}
	})

	t.Run("invalid token returns 401", func(t *testing.T) {
		store := &stubStore{}
		h := NewHandler(store, nil, &stubVerifier{err: auth.ErrInvalidToken}, nil, nil)

		res := h.Handle(context.Background(), events.APIGatewayWebsocketProxyRequest{
			QueryStringParameters: map[string]string{"roomId": "test-room", "token": "bad"},
			RequestContext: events.APIGatewayWebsocketProxyRequestContext{
				RouteKey:     "$connect",
				ConnectionID: "conn-1",
			},
		})
		if res.StatusCode != http.StatusUnauthorized {
			t.Fatalf("expected 401, got %d", res.StatusCode)
		}
		if store.putConnID != "" {
			t.Fatal("store.Put should not be called when token is invalid")
		}
	})

	t.Run("jwks fetch failure returns 503", func(t *testing.T) {
		store := &stubStore{}
		h := NewHandler(store, nil, &stubVerifier{err: auth.ErrJWKSFetch}, nil, nil)

		res := h.Handle(context.Background(), events.APIGatewayWebsocketProxyRequest{
			QueryStringParameters: map[string]string{"roomId": "test-room", "token": "some-jwt"},
			RequestContext: events.APIGatewayWebsocketProxyRequestContext{
				RouteKey:     "$connect",
				ConnectionID: "conn-1",
			},
		})
		if res.StatusCode != http.StatusServiceUnavailable {
			t.Fatalf("expected 503, got %d", res.StatusCode)
		}
	})
}

func TestHandleConnectInvalidRoomID(t *testing.T) {
	store := &stubStore{}
	verifier := &stubVerifier{identity: auth.Identity{Subject: "user_1"}}
	h := NewHandler(store, nil, verifier, nil, nil)

	res := h.Handle(context.Background(), events.APIGatewayWebsocketProxyRequest{
		QueryStringParameters: map[string]string{"token": "valid-jwt"},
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
	h := NewHandler(store, nil, &stubVerifier{}, nil, nil)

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
	h := NewHandler(store, func(_, _ string) Broadcaster { return bc }, &stubVerifier{}, nil, nil)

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
	h := NewHandler(store, func(_, _ string) Broadcaster { return bc }, &stubVerifier{}, nil, nil)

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
	verifier := &stubVerifier{identity: auth.Identity{Subject: "user_1"}}
	var loggedRoute string
	h := NewHandler(store, nil, verifier, nil, func(route string, _ error) {
		loggedRoute = route
	})

	res := h.Handle(context.Background(), events.APIGatewayWebsocketProxyRequest{
		QueryStringParameters: map[string]string{"roomId": "test-room", "token": "valid-jwt"},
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
	h := NewHandler(&stubStore{}, nil, &stubVerifier{}, nil, nil)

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
