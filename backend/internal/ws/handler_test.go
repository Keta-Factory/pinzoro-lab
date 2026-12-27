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

const (
	testRoomUUID  = "11111111-1111-4111-8111-111111111111"
	testRoomUUID2 = "22222222-2222-4222-8222-222222222222"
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
	listErr       error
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
	if s.listErr != nil {
		return nil, s.listErr
	}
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

type stubMembershipChecker struct {
	isMember   bool
	err        error
	gotRoomID  string
	gotSubject string
	called     bool
}

func (c *stubMembershipChecker) IsRoomMember(_ context.Context, roomID, authSubject string) (bool, error) {
	c.called = true
	c.gotRoomID = roomID
	c.gotSubject = authSubject
	if c.err != nil {
		return false, c.err
	}
	return c.isMember, nil
}

type stubBroadcaster struct {
	sent      map[string][]byte
	goneIDs   map[string]bool
	failErrBy map[string]error
	failErr   error
}

func (b *stubBroadcaster) PostToConnection(_ context.Context, connectionID string, payload []byte) error {
	if b.goneIDs[connectionID] {
		return ErrConnectionGone
	}
	if err, ok := b.failErrBy[connectionID]; ok {
		return err
	}
	if b.failErr != nil {
		return b.failErr
	}
	if b.sent == nil {
		b.sent = map[string][]byte{}
	}
	b.sent[connectionID] = append([]byte(nil), payload...)
	return nil
}

func TestHandleConnectSuccess(t *testing.T) {
	fixedNow := time.Unix(1700000000, 0)
	store := &stubStore{}
	verifier := &stubVerifier{
		identity: auth.Identity{Provider: auth.ProviderClerk, Subject: "user_123", DisplayName: "Keita"},
	}
	checker := &stubMembershipChecker{isMember: true}
	h := NewHandler(store, nil, verifier, checker, func() time.Time { return fixedNow }, nil)

	res := h.Handle(context.Background(), events.APIGatewayWebsocketProxyRequest{
		QueryStringParameters: map[string]string{
			"roomId": strings.ToUpper(testRoomUUID),
			"token":  "valid-jwt",
		},
		RequestContext: events.APIGatewayWebsocketProxyRequestContext{
			RouteKey:     "$connect",
			ConnectionID: "conn-1",
		},
	})

	if res.StatusCode != http.StatusOK {
		t.Fatalf("expected 200, got %d (body=%s)", res.StatusCode, res.Body)
	}
	if verifier.gotToken != "valid-jwt" {
		t.Fatalf("expected token valid-jwt, got %q", verifier.gotToken)
	}
	if !checker.called || checker.gotRoomID != testRoomUUID || checker.gotSubject != "user_123" {
		t.Fatalf("unexpected checker args: called=%v room=%q sub=%q", checker.called, checker.gotRoomID, checker.gotSubject)
	}
	if store.putRoomID != testRoomUUID || store.putConnID != "conn-1" || store.putUserID != "user_123" {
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
	h := NewHandler(store, nil, verifier, nil, nil, nil)

	res := h.Handle(context.Background(), events.APIGatewayWebsocketProxyRequest{
		Headers:               map[string]string{"authorization": "Bearer hdr-jwt"},
		QueryStringParameters: map[string]string{"roomId": testRoomUUID},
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
		h := NewHandler(store, nil, &stubVerifier{}, nil, nil, nil)

		res := h.Handle(context.Background(), events.APIGatewayWebsocketProxyRequest{
			QueryStringParameters: map[string]string{"roomId": testRoomUUID},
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
		h := NewHandler(store, nil, &stubVerifier{err: auth.ErrInvalidToken}, nil, nil, nil)

		res := h.Handle(context.Background(), events.APIGatewayWebsocketProxyRequest{
			QueryStringParameters: map[string]string{"roomId": testRoomUUID, "token": "bad"},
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
		h := NewHandler(store, nil, &stubVerifier{err: auth.ErrJWKSFetch}, nil, nil, nil)

		res := h.Handle(context.Background(), events.APIGatewayWebsocketProxyRequest{
			QueryStringParameters: map[string]string{"roomId": testRoomUUID, "token": "some-jwt"},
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
	cases := []struct {
		name   string
		roomID string
	}{
		{name: "missing roomId", roomID: ""},
		{name: "non-uuid roomId", roomID: "test-room"},
		{name: "invalid hex char", roomID: "11111111-1111-4111-8111-11111111111z"},
	}

	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			store := &stubStore{}
			verifier := &stubVerifier{identity: auth.Identity{Subject: "user_1"}}
			checker := &stubMembershipChecker{isMember: true}
			h := NewHandler(store, nil, verifier, checker, nil, nil)

			params := map[string]string{"token": "valid-jwt"}
			if tc.roomID != "" {
				params["roomId"] = tc.roomID
			}
			res := h.Handle(context.Background(), events.APIGatewayWebsocketProxyRequest{
				QueryStringParameters: params,
				RequestContext: events.APIGatewayWebsocketProxyRequestContext{
					RouteKey:     "$connect",
					ConnectionID: "conn-1",
				},
			})

			if res.StatusCode != http.StatusBadRequest {
				t.Fatalf("expected 400, got %d", res.StatusCode)
			}
			if res.Body != `{"error":"invalid_room_id"}` {
				t.Fatalf("unexpected body: %s", res.Body)
			}
			if checker.called {
				t.Fatal("checker should not be called for invalid roomId")
			}
			if store.putConnID != "" {
				t.Fatal("store.Put should not be called when roomId is invalid")
			}
		})
	}
}

func TestHandleConnectMembershipAuthorization(t *testing.T) {
	t.Run("non-member returns 403 forbidden", func(t *testing.T) {
		store := &stubStore{}
		verifier := &stubVerifier{identity: auth.Identity{Subject: "user_outsider"}}
		checker := &stubMembershipChecker{isMember: false}
		h := NewHandler(store, nil, verifier, checker, nil, nil)

		res := h.Handle(context.Background(), events.APIGatewayWebsocketProxyRequest{
			QueryStringParameters: map[string]string{"roomId": testRoomUUID, "token": "valid-jwt"},
			RequestContext: events.APIGatewayWebsocketProxyRequestContext{
				RouteKey:     "$connect",
				ConnectionID: "conn-1",
			},
		})

		if res.StatusCode != http.StatusForbidden {
			t.Fatalf("expected 403, got %d", res.StatusCode)
		}
		if res.Body != `{"error":"forbidden"}` {
			t.Fatalf("unexpected body: %s", res.Body)
		}
		if store.putConnID != "" {
			t.Fatal("store.Put should not be called for non-member")
		}
	})

	t.Run("membership checker DB error returns 500 without leaking details", func(t *testing.T) {
		store := &stubStore{}
		verifier := &stubVerifier{identity: auth.Identity{Subject: "user_1"}}
		checker := &stubMembershipChecker{err: ErrMembershipQuery}
		var loggedRoute string
		var loggedErr error
		h := NewHandler(store, nil, verifier, checker, nil, func(route string, err error) {
			loggedRoute = route
			loggedErr = err
		})

		res := h.Handle(context.Background(), events.APIGatewayWebsocketProxyRequest{
			QueryStringParameters: map[string]string{"roomId": testRoomUUID, "token": "valid-jwt"},
			RequestContext: events.APIGatewayWebsocketProxyRequestContext{
				RouteKey:     "$connect",
				ConnectionID: "conn-1",
			},
		})

		if res.StatusCode != http.StatusInternalServerError {
			t.Fatalf("expected 500, got %d", res.StatusCode)
		}
		if res.Body != `{"error":"internal_error"}` {
			t.Fatalf("unexpected body: %s", res.Body)
		}
		if store.putConnID != "" {
			t.Fatal("store.Put should not be called on membership DB error")
		}
		if loggedRoute != "$connect" || !errors.Is(loggedErr, ErrMembershipQuery) {
			t.Fatalf("unexpected logged error: route=%q err=%v", loggedRoute, loggedErr)
		}
	})
}

func TestHandleDisconnectSuccess(t *testing.T) {
	store := &stubStore{}
	h := NewHandler(store, nil, &stubVerifier{}, nil, nil, nil)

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
			"conn-a": testRoomUUID,
		},
		connsByRoom: map[string][]string{
			testRoomUUID:  {"conn-a", "conn-b", "conn-stale"},
			testRoomUUID2: {"conn-other"},
		},
	}
	bc := &stubBroadcaster{
		goneIDs: map[string]bool{"conn-stale": true},
	}
	h := NewHandler(store, func(_, _ string) Broadcaster { return bc }, &stubVerifier{}, nil, nil, nil)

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
	if got.RoomID != testRoomUUID || got.From != "conn-a" || got.Message != "ピンゾロ！" {
		t.Fatalf("unexpected payload: %+v", got)
	}
	if len(store.deletedPairs) != 1 || store.deletedPairs[0] != [2]string{testRoomUUID, "conn-stale"} {
		t.Fatalf("expected stale connection cleanup, got %+v", store.deletedPairs)
	}
}

func TestHandleSendRoomEventBroadcastAndCleanupGone(t *testing.T) {
	store := &stubStore{
		roomByConn: map[string]string{
			"conn-a": testRoomUUID,
		},
		connsByRoom: map[string][]string{
			testRoomUUID:  {"conn-a", "conn-b", "conn-stale"},
			testRoomUUID2: {"conn-other"},
		},
	}
	bc := &stubBroadcaster{
		goneIDs: map[string]bool{"conn-stale": true},
	}
	h := NewHandler(store, func(_, _ string) Broadcaster { return bc }, &stubVerifier{}, nil, nil, nil)

	res := h.Handle(context.Background(), events.APIGatewayWebsocketProxyRequest{
		Body: `{"action":"send","event":{"type":"SPIN_STARTED","actorParticipantId":"33333333-3333-4333-8333-333333333333"}}`,
		RequestContext: events.APIGatewayWebsocketProxyRequestContext{
			RouteKey:     "send",
			ConnectionID: "conn-a",
			DomainName:   "example.execute-api.ap-northeast-1.amazonaws.com",
			Stage:        "dev",
		},
	})

	if res.StatusCode != http.StatusOK {
		t.Fatalf("expected 200, got %d (body=%s)", res.StatusCode, res.Body)
	}
	if len(bc.sent) != 2 {
		t.Fatalf("expected 2 recipients, got %d", len(bc.sent))
	}
	if _, ok := bc.sent["conn-other"]; ok {
		t.Fatal("event leaked to another room")
	}

	var got struct {
		Type   string `json:"type"`
		RoomID string `json:"roomId"`
		From   string `json:"from"`
		Event  struct {
			Type               string `json:"type"`
			ActorParticipantID string `json:"actorParticipantId"`
		} `json:"event"`
	}
	if err := json.Unmarshal(bc.sent["conn-b"], &got); err != nil {
		t.Fatalf("invalid json payload: %v", err)
	}
	if got.Type != "room_event" || got.RoomID != testRoomUUID || got.From != "conn-a" {
		t.Fatalf("unexpected envelope: %+v", got)
	}
	if got.Event.Type != "SPIN_STARTED" || got.Event.ActorParticipantID != "33333333-3333-4333-8333-333333333333" {
		t.Fatalf("unexpected event body: %+v", got.Event)
	}
	if len(store.deletedPairs) != 1 || store.deletedPairs[0] != [2]string{testRoomUUID, "conn-stale"} {
		t.Fatalf("expected stale connection cleanup, got %+v", store.deletedPairs)
	}
}

func TestHandleSendRoomEventValidation(t *testing.T) {
	store := &stubStore{
		roomByConn:  map[string]string{"conn-a": testRoomUUID},
		connsByRoom: map[string][]string{testRoomUUID: {"conn-a"}},
	}

	const eventPrefix = `{"type":"SPIN_STARTED","pad":"`
	const eventSuffix = `"}`
	exactPad := strings.Repeat("a", maxEventBytes-len(eventPrefix)-len(eventSuffix))
	overPad := strings.Repeat("a", maxEventBytes-len(eventPrefix)-len(eventSuffix)+1)

	cases := []struct {
		name       string
		body       string
		wantStatus int
		wantError  string
		wantSent   int
	}{
		{
			name:       "exact 16KB event succeeds",
			body:       `{"action":"send","event":` + eventPrefix + exactPad + eventSuffix + `}`,
			wantStatus: http.StatusOK,
			wantSent:   1,
		},
		{
			name:       "whitespace formatted event compacts and succeeds",
			body:       "{\"action\":\"send\",\"event\":{ \"type\" : \"GAME_CHANGED\" , \"gameType\" : \"blackjack\" }}",
			wantStatus: http.StatusOK,
			wantSent:   1,
		},
		{
			name:       "over 16KB event returns 400",
			body:       `{"action":"send","event":` + eventPrefix + overPad + eventSuffix + `}`,
			wantStatus: http.StatusBadRequest,
			wantError:  "event_too_large",
		},
		{
			name:       "missing type returns 400",
			body:       `{"action":"send","event":{"actorParticipantId":"33333333-3333-4333-8333-333333333333"}}`,
			wantStatus: http.StatusBadRequest,
			wantError:  "invalid_event",
		},
		{
			name:       "blank type returns 400",
			body:       `{"action":"send","event":{"type":"   "}}`,
			wantStatus: http.StatusBadRequest,
			wantError:  "invalid_event",
		},
		{
			name:       "null type returns 400",
			body:       `{"action":"send","event":{"type":null}}`,
			wantStatus: http.StatusBadRequest,
			wantError:  "invalid_event",
		},
		{
			name:       "non-string type returns 400",
			body:       `{"action":"send","event":{"type":123}}`,
			wantStatus: http.StatusBadRequest,
			wantError:  "invalid_event",
		},
		{
			name:       "array event returns 400",
			body:       `{"action":"send","event":[{"type":"SPIN_STARTED"}]}`,
			wantStatus: http.StatusBadRequest,
			wantError:  "invalid_event",
		},
		{
			name:       "null event returns 400",
			body:       `{"action":"send","event":null}`,
			wantStatus: http.StatusBadRequest,
			wantError:  "invalid_event",
		},
		{
			name:       "both message and event returns 400",
			body:       `{"action":"send","message":"hi","event":{"type":"SPIN_STARTED"}}`,
			wantStatus: http.StatusBadRequest,
			wantError:  "invalid_event",
		},
	}

	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			bc := &stubBroadcaster{}
			h := NewHandler(store, func(_, _ string) Broadcaster { return bc }, &stubVerifier{}, nil, nil, nil)
			res := h.Handle(context.Background(), events.APIGatewayWebsocketProxyRequest{
				Body: tc.body,
				RequestContext: events.APIGatewayWebsocketProxyRequestContext{
					RouteKey:     "send",
					ConnectionID: "conn-a",
				},
			})
			if res.StatusCode != tc.wantStatus {
				t.Fatalf("status=%d want=%d body=%s", res.StatusCode, tc.wantStatus, res.Body)
			}
			if tc.wantError != "" && res.Body != `{"error":"`+tc.wantError+`"}` {
				t.Fatalf("body=%s want error %q", res.Body, tc.wantError)
			}
			if len(bc.sent) != tc.wantSent {
				t.Fatalf("sent=%d want=%d", len(bc.sent), tc.wantSent)
			}
		})
	}
}

func TestHandleSendValidationErrors(t *testing.T) {
	store := &stubStore{roomByConn: map[string]string{}}
	bc := &stubBroadcaster{}
	h := NewHandler(store, func(_, _ string) Broadcaster { return bc }, &stubVerifier{}, nil, nil, nil)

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
	h := NewHandler(store, nil, verifier, nil, nil, func(route string, _ error) {
		loggedRoute = route
	})

	res := h.Handle(context.Background(), events.APIGatewayWebsocketProxyRequest{
		QueryStringParameters: map[string]string{"roomId": testRoomUUID, "token": "valid-jwt"},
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
	h := NewHandler(&stubStore{}, nil, &stubVerifier{}, nil, nil, nil)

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
