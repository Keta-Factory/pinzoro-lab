package main

import (
	"context"
	"encoding/json"
	"net/http"
	"testing"
	"time"

	"github.com/Keta-Factory/pinzoro-lab/backend/internal/health"
	"github.com/Keta-Factory/pinzoro-lab/backend/internal/httpx"
	"github.com/Keta-Factory/pinzoro-lab/backend/internal/user"
	"github.com/aws/aws-lambda-go/events"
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

func TestNewRouterRoutes(t *testing.T) {
	baseUser := user.User{
		ID:           "11111111-1111-4111-8111-111111111111",
		AuthProvider: "clerk",
		DisplayName:  "Keita",
		FriendCode:   "ABCD2345",
		CreatedAt:    time.Date(2026, 12, 27, 5, 0, 0, 0, time.UTC),
	}
	mux := newRouter(health.NewHandler(stubPinger{}, nil), user.NewHandler(&stubUserStore{user: baseUser}, nil))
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
}
