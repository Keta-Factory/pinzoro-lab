package main

import (
	"context"
	"encoding/json"
	"net/http"
	"testing"
	"time"

	"github.com/Keta-Factory/pinzoro-lab/backend/internal/friend"
	"github.com/Keta-Factory/pinzoro-lab/backend/internal/health"
	"github.com/Keta-Factory/pinzoro-lab/backend/internal/httpx"
	"github.com/Keta-Factory/pinzoro-lab/backend/internal/room"
	"github.com/Keta-Factory/pinzoro-lab/backend/internal/session"
	"github.com/Keta-Factory/pinzoro-lab/backend/internal/user"
	"github.com/aws/aws-lambda-go/events"
	"github.com/aws/aws-sdk-go-v2/aws"
)

type stubPinger struct{}

func (stubPinger) Ping(context.Context) error { return nil }

type stubUserStore struct {
	user user.User
}

func (s *stubUserStore) FindOrCreate(context.Context, user.UpsertInput) (user.User, error) {
	return s.user, nil
}

func (s *stubUserStore) UpdateDisplayName(_ context.Context, _ string, displayName string) (user.User, error) {
	u := s.user
	u.DisplayName = displayName
	return u, nil
}

type stubFriendService struct {
	lastOp   string
	lastCode string
	lastID   string
	lastSub  string
}

func (s *stubFriendService) ListFriends(_ context.Context, sub string) ([]friend.FriendItem, error) {
	s.lastOp = "list"
	s.lastSub = sub
	return []friend.FriendItem{}, nil
}

func (s *stubFriendService) LookupByCode(_ context.Context, sub, code string) (friend.LookupResult, error) {
	s.lastOp = "lookup"
	s.lastSub = sub
	s.lastCode = code
	return friend.LookupResult{
		UserID:      "22222222-2222-4222-8222-222222222222",
		DisplayName: "Alice",
		FriendCode:  code,
	}, nil
}

func (s *stubFriendService) SendRequest(_ context.Context, sub, code string) (friend.SendRequestResult, error) {
	s.lastOp = "request"
	s.lastSub = sub
	s.lastCode = code
	return friend.SendRequestResult{
		FriendshipID: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
		Created:      true,
	}, nil
}

func (s *stubFriendService) AcceptRequest(_ context.Context, sub, id string) error {
	s.lastOp = "accept"
	s.lastSub = sub
	s.lastID = id
	return nil
}

func (s *stubFriendService) DeleteFriendship(_ context.Context, sub, id string) error {
	s.lastOp = "delete"
	s.lastSub = sub
	s.lastID = id
	return nil
}

type stubSessionService struct {
	lastOp    string
	lastSub   string
	lastLimit int
}

func (s *stubSessionService) SaveLocalSession(_ context.Context, sub string, _ session.SaveLocalInput) (string, error) {
	s.lastOp = "save_local"
	s.lastSub = sub
	return "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb", nil
}

func (s *stubSessionService) ListHistory(_ context.Context, sub string, limit int) ([]session.HistoryItem, error) {
	s.lastOp = "history"
	s.lastSub = sub
	s.lastLimit = limit
	return []session.HistoryItem{}, nil
}

type stubRoomService struct {
	lastOp     string
	lastSub    string
	lastID     string
	lastPartID string
	lastCode   string
}

func (s *stubRoomService) CreateRoom(_ context.Context, sub string, _ room.CreateRoomInput) (room.Session, error) {
	s.lastOp = "create"
	s.lastSub = sub
	code := "ABC234"
	return room.Session{
		ID:         "cccccccc-cccc-4ccc-8ccc-cccccccccccc",
		Mode:       room.ModeOnline,
		Status:     room.StatusWaiting,
		InviteCode: &code,
		HostUserID: "11111111-1111-4111-8111-111111111111",
		Settings:   json.RawMessage(`{"gameType":"chinchiro"}`),
		CreatedAt:  time.Date(2026, 12, 27, 5, 0, 0, 0, time.UTC),
	}, nil
}

func (s *stubRoomService) JoinByInviteCode(_ context.Context, sub, code string) (string, error) {
	s.lastOp = "join"
	s.lastSub = sub
	s.lastCode = code
	return "cccccccc-cccc-4ccc-8ccc-cccccccccccc", nil
}

func (s *stubRoomService) GetSnapshot(_ context.Context, sub, id string) (room.RoomSnapshot, error) {
	s.lastOp = "snapshot"
	s.lastSub = sub
	s.lastID = id
	return room.RoomSnapshot{
		Session: room.Session{
			ID:       id,
			Mode:     room.ModeOnline,
			Status:   room.StatusWaiting,
			Settings: json.RawMessage(`{}`),
		},
		Participants: []room.Participant{},
	}, nil
}

func (s *stubRoomService) UpdateRoom(_ context.Context, sub, id string, _ room.UpdateRoomInput) (room.Session, error) {
	s.lastOp = "update"
	s.lastSub = sub
	s.lastID = id
	return room.Session{
		ID:       id,
		Mode:     room.ModeOnline,
		Status:   room.StatusPlaying,
		Settings: json.RawMessage(`{}`),
	}, nil
}

func (s *stubRoomService) AddChips(_ context.Context, sub, sessionID, participantID string, amount int) (room.Participant, error) {
	s.lastOp = "add_chips"
	s.lastSub = sub
	s.lastID = sessionID
	s.lastPartID = participantID
	return room.Participant{
		ID:           participantID,
		SessionID:    sessionID,
		DisplayName:  "Keita",
		InitialChips: 1000,
		AddedChips:   amount,
		CurrentChips: 1000 + amount,
	}, nil
}

func (s *stubRoomService) SettleRound(_ context.Context, sub, sessionID string, in room.SettleRoundInput) (room.SettleRoundResult, error) {
	s.lastOp = "settle_round"
	s.lastSub = sub
	s.lastID = sessionID
	return room.SettleRoundResult{
		RoundNo: in.RoundNo,
		Applied: true,
	}, nil
}

func TestNewRouterRoutes(t *testing.T) {
	baseUser := user.User{
		ID:           "11111111-1111-4111-8111-111111111111",
		AuthProvider: "clerk",
		DisplayName:  "Keita",
		FriendCode:   "ABCD2345",
		CreatedAt:    time.Date(2026, 12, 27, 5, 0, 0, 0, time.UTC),
	}
	friendSvc := &stubFriendService{}
	sessionSvc := &stubSessionService{}
	roomSvc := &stubRoomService{}
	mux := newRouter(
		health.NewHandler(stubPinger{}, nil),
		user.NewHandler(&stubUserStore{user: baseUser}, nil),
		friend.NewHandler(friendSvc, nil),
		session.NewHandler(sessionSvc, nil),
		room.NewHandler(roomSvc, nil),
	)
	handler := httpx.NewLambdaHandler(mux, nil)

	authedContext := func(method string) events.APIGatewayV2HTTPRequestContext {
		return events.APIGatewayV2HTTPRequestContext{
			HTTP: events.APIGatewayV2HTTPRequestContextHTTPDescription{Method: method},
			Authorizer: &events.APIGatewayV2HTTPRequestContextAuthorizerDescription{
				JWT: &events.APIGatewayV2HTTPRequestContextAuthorizerJWTDescription{
					Claims: map[string]string{"sub": "user_1", "name": "Keita"},
				},
			},
		}
	}

	t.Run("GET /health/db returns 200", func(t *testing.T) {
		res, err := handler(context.Background(), events.APIGatewayV2HTTPRequest{
			RawPath: "/health/db",
			RequestContext: events.APIGatewayV2HTTPRequestContext{
				HTTP: events.APIGatewayV2HTTPRequestContextHTTPDescription{Method: http.MethodGet},
			},
		})
		if err != nil || res.StatusCode != http.StatusOK || res.Body != `{"db":"ok"}` {
			t.Fatalf("unexpected health response: err=%v status=%d body=%s", err, res.StatusCode, res.Body)
		}
	})

	t.Run("GET /me requires auth and returns user", func(t *testing.T) {
		unauth, _ := handler(context.Background(), events.APIGatewayV2HTTPRequest{
			RawPath: "/me",
			RequestContext: events.APIGatewayV2HTTPRequestContext{
				HTTP: events.APIGatewayV2HTTPRequestContextHTTPDescription{Method: http.MethodGet},
			},
		})
		if unauth.StatusCode != http.StatusUnauthorized {
			t.Fatalf("unauth status = %d, want 401", unauth.StatusCode)
		}

		res, _ := handler(context.Background(), events.APIGatewayV2HTTPRequest{
			RawPath:        "/me",
			RequestContext: authedContext(http.MethodGet),
		})
		if res.StatusCode != http.StatusOK {
			t.Fatalf("status = %d, want 200", res.StatusCode)
		}
	})

	t.Run("PATCH /me requires auth and updates displayName", func(t *testing.T) {
		unauth, _ := handler(context.Background(), events.APIGatewayV2HTTPRequest{
			RawPath: "/me",
			Body:    `{"displayName":"NewPlayer"}`,
			RequestContext: events.APIGatewayV2HTTPRequestContext{
				HTTP: events.APIGatewayV2HTTPRequestContextHTTPDescription{Method: http.MethodPatch},
			},
		})
		if unauth.StatusCode != http.StatusUnauthorized {
			t.Fatalf("unauth status = %d, want 401", unauth.StatusCode)
		}

		res, _ := handler(context.Background(), events.APIGatewayV2HTTPRequest{
			RawPath:        "/me",
			Body:           `{"displayName":"NewPlayer"}`,
			RequestContext: authedContext(http.MethodPatch),
		})
		if res.StatusCode != http.StatusOK {
			t.Fatalf("status = %d, want 200 (body=%s)", res.StatusCode, res.Body)
		}
		var got user.User
		if err := json.Unmarshal([]byte(res.Body), &got); err != nil {
			t.Fatalf("unmarshal: %v", err)
		}
		if got.DisplayName != "NewPlayer" {
			t.Fatalf("displayName = %q, want NewPlayer", got.DisplayName)
		}
	})

	t.Run("friend routes require auth and dispatch properly", func(t *testing.T) {
		const targetID = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa"
		cases := []struct {
			name       string
			method     string
			path       string
			query      string
			body       string
			wantStatus int
			wantOp     string
			wantCode   string
			wantID     string
		}{
			{"list", http.MethodGet, "/friends", "", "", http.StatusOK, "list", "", ""},
			{"lookup", http.MethodGet, "/friends/lookup", "code=ALIC2345", "", http.StatusOK, "lookup", "ALIC2345", ""},
			{"request", http.MethodPost, "/friends/requests", "", `{"friendCode":"BOB23456"}`, http.StatusCreated, "request", "BOB23456", ""},
			{"accept", http.MethodPost, "/friends/" + targetID + "/accept", "", "", http.StatusOK, "accept", "", targetID},
			{"delete", http.MethodDelete, "/friends/" + targetID, "", "", http.StatusOK, "delete", "", targetID},
		}

		for _, tc := range cases {
			t.Run(tc.name, func(t *testing.T) {
				unauth, _ := handler(context.Background(), events.APIGatewayV2HTTPRequest{
					RawPath:        tc.path,
					RawQueryString: tc.query,
					Body:           tc.body,
					RequestContext: events.APIGatewayV2HTTPRequestContext{
						HTTP: events.APIGatewayV2HTTPRequestContextHTTPDescription{Method: tc.method},
					},
				})
				if unauth.StatusCode != http.StatusUnauthorized {
					t.Fatalf("unauth status = %d, want 401", unauth.StatusCode)
				}

				friendSvc.lastOp = ""
				friendSvc.lastCode = ""
				friendSvc.lastID = ""
				friendSvc.lastSub = ""

				res, err := handler(context.Background(), events.APIGatewayV2HTTPRequest{
					RawPath:        tc.path,
					RawQueryString: tc.query,
					Body:           tc.body,
					RequestContext: authedContext(tc.method),
				})
				if err != nil || res.StatusCode != tc.wantStatus {
					t.Fatalf("err=%v status=%d want=%d body=%s", err, res.StatusCode, tc.wantStatus, res.Body)
				}
				if friendSvc.lastOp != tc.wantOp || friendSvc.lastSub != "user_1" {
					t.Fatalf("dispatched op=%q sub=%q, want %q and user_1", friendSvc.lastOp, friendSvc.lastSub, tc.wantOp)
				}
				if tc.wantCode != "" && friendSvc.lastCode != tc.wantCode {
					t.Fatalf("dispatched code=%q, want %q", friendSvc.lastCode, tc.wantCode)
				}
				if tc.wantID != "" && friendSvc.lastID != tc.wantID {
					t.Fatalf("dispatched id=%q, want %q", friendSvc.lastID, tc.wantID)
				}
			})
		}
	})

	t.Run("session routes require auth and dispatch properly", func(t *testing.T) {
		cases := []struct {
			name       string
			method     string
			path       string
			query      string
			body       string
			wantStatus int
			wantOp     string
			wantLimit  int
		}{
			{
				name:       "save local",
				method:     http.MethodPost,
				path:       "/sessions/local",
				body:       `{"settings":{},"participants":[{"displayName":"P1","seatOrder":0,"initialChips":1000,"addedChips":0,"currentChips":1200}]}`,
				wantStatus: http.StatusCreated,
				wantOp:     "save_local",
			},
			{
				name:       "list history",
				method:     http.MethodGet,
				path:       "/sessions/history",
				query:      "limit=15",
				wantStatus: http.StatusOK,
				wantOp:     "history",
				wantLimit:  15,
			},
		}

		for _, tc := range cases {
			t.Run(tc.name, func(t *testing.T) {
				unauth, _ := handler(context.Background(), events.APIGatewayV2HTTPRequest{
					RawPath:        tc.path,
					RawQueryString: tc.query,
					Body:           tc.body,
					RequestContext: events.APIGatewayV2HTTPRequestContext{
						HTTP: events.APIGatewayV2HTTPRequestContextHTTPDescription{Method: tc.method},
					},
				})
				if unauth.StatusCode != http.StatusUnauthorized {
					t.Fatalf("unauth status = %d, want 401", unauth.StatusCode)
				}

				sessionSvc.lastOp = ""
				sessionSvc.lastSub = ""
				sessionSvc.lastLimit = 0

				res, err := handler(context.Background(), events.APIGatewayV2HTTPRequest{
					RawPath:        tc.path,
					RawQueryString: tc.query,
					Body:           tc.body,
					RequestContext: authedContext(tc.method),
				})
				if err != nil || res.StatusCode != tc.wantStatus {
					t.Fatalf("err=%v status=%d want=%d body=%s", err, res.StatusCode, tc.wantStatus, res.Body)
				}
				if sessionSvc.lastOp != tc.wantOp || sessionSvc.lastSub != "user_1" {
					t.Fatalf("dispatched op=%q sub=%q, want %q and user_1", sessionSvc.lastOp, sessionSvc.lastSub, tc.wantOp)
				}
				if tc.wantLimit != 0 && sessionSvc.lastLimit != tc.wantLimit {
					t.Fatalf("dispatched limit=%d, want %d", sessionSvc.lastLimit, tc.wantLimit)
				}
			})
		}
	})

	t.Run("room routes require auth and dispatch properly", func(t *testing.T) {
		const targetID = "cccccccc-cccc-4ccc-8ccc-cccccccccccc"
		const partID = "dddddddd-dddd-4ddd-8ddd-dddddddddddd"
		cases := []struct {
			name       string
			method     string
			path       string
			body       string
			wantStatus int
			wantOp     string
			wantCode   string
			wantID     string
			wantPartID string
		}{
			{"create", http.MethodPost, "/rooms", `{"initialChips":1000,"baseBet":100}`, http.StatusCreated, "create", "", "", ""},
			{"join", http.MethodPost, "/rooms/join", `{"inviteCode":"ABC234"}`, http.StatusOK, "join", "ABC234", "", ""},
			{"snapshot", http.MethodGet, "/rooms/" + targetID, "", http.StatusOK, "snapshot", "", targetID, ""},
			{"update", http.MethodPatch, "/rooms/" + targetID, `{"status":"playing"}`, http.StatusOK, "update", "", targetID, ""},
			{"add chips", http.MethodPost, "/rooms/" + targetID + "/participants/" + partID + "/chips", `{"amount":500}`, http.StatusOK, "add_chips", "", targetID, partID},
			{"settle round", http.MethodPost, "/rooms/" + targetID + "/rounds", `{"gameType":"chinchiro","cycleNo":1,"roundNo":1,"parentParticipantId":"` + partID + `","chipDeltas":{}}`, http.StatusCreated, "settle_round", "", targetID, ""},
		}

		for _, tc := range cases {
			t.Run(tc.name, func(t *testing.T) {
				unauth, _ := handler(context.Background(), events.APIGatewayV2HTTPRequest{
					RawPath: tc.path,
					Body:    tc.body,
					RequestContext: events.APIGatewayV2HTTPRequestContext{
						HTTP: events.APIGatewayV2HTTPRequestContextHTTPDescription{Method: tc.method},
					},
				})
				if unauth.StatusCode != http.StatusUnauthorized {
					t.Fatalf("unauth status = %d, want 401", unauth.StatusCode)
				}

				roomSvc.lastOp = ""
				roomSvc.lastSub = ""
				roomSvc.lastCode = ""
				roomSvc.lastID = ""
				roomSvc.lastPartID = ""

				res, err := handler(context.Background(), events.APIGatewayV2HTTPRequest{
					RawPath:        tc.path,
					Body:           tc.body,
					RequestContext: authedContext(tc.method),
				})
				if err != nil || res.StatusCode != tc.wantStatus {
					t.Fatalf("err=%v status=%d want=%d body=%s", err, res.StatusCode, tc.wantStatus, res.Body)
				}
				if roomSvc.lastOp != tc.wantOp || roomSvc.lastSub != "user_1" {
					t.Fatalf("dispatched op=%q sub=%q, want %q and user_1", roomSvc.lastOp, roomSvc.lastSub, tc.wantOp)
				}
				if tc.wantCode != "" && roomSvc.lastCode != tc.wantCode {
					t.Fatalf("dispatched code=%q, want %q", roomSvc.lastCode, tc.wantCode)
				}
				if tc.wantID != "" && roomSvc.lastID != tc.wantID {
					t.Fatalf("dispatched id=%q, want %q", roomSvc.lastID, tc.wantID)
				}
				if tc.wantPartID != "" && roomSvc.lastPartID != tc.wantPartID {
					t.Fatalf("dispatched partID=%q, want %q", roomSvc.lastPartID, tc.wantPartID)
				}
			})
		}
	})
}

func TestNewRoomNotifier(t *testing.T) {
	cfg := aws.Config{Region: "ap-northeast-1"}

	cases := []struct {
		name    string
		env     map[string]string
		wantNil bool
	}{
		{
			name:    "both unset returns nil",
			env:     map[string]string{},
			wantNil: true,
		},
		{
			name:    "only endpoint set returns nil",
			env:     map[string]string{"WS_MANAGEMENT_ENDPOINT": "https://example.execute-api.ap-northeast-1.amazonaws.com/dev"},
			wantNil: true,
		},
		{
			name:    "only table set returns nil",
			env:     map[string]string{"WS_CONNECTIONS_TABLE": "pinzoro-lab-dev-ws-connections"},
			wantNil: true,
		},
		{
			name: "whitespace only returns nil",
			env: map[string]string{
				"WS_MANAGEMENT_ENDPOINT": "   ",
				"WS_CONNECTIONS_TABLE":   "pinzoro-lab-dev-ws-connections",
			},
			wantNil: true,
		},
		{
			name: "both set returns notifier",
			env: map[string]string{
				"WS_MANAGEMENT_ENDPOINT": "https://example.execute-api.ap-northeast-1.amazonaws.com/dev",
				"WS_CONNECTIONS_TABLE":   "pinzoro-lab-dev-ws-connections",
			},
			wantNil: false,
		},
	}

	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			got := newRoomNotifier(cfg, func(k string) string { return tc.env[k] }, nil)
			if tc.wantNil && got != nil {
				t.Fatalf("expected nil notifier, got %T", got)
			}
			if !tc.wantNil && got == nil {
				t.Fatal("expected non-nil notifier")
			}
		})
	}
}
