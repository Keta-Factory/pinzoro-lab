package httpx

import (
	"context"
	"net/http"
	"strings"

	"github.com/Keta-Factory/pinzoro-lab/backend/internal/auth"
	"github.com/aws/aws-lambda-go/events"
)

type contextKey int

const (
	apigwRequestKey contextKey = iota
	identityKey
)

func withAPIGatewayRequest(ctx context.Context, req events.APIGatewayV2HTTPRequest) context.Context {
	return context.WithValue(ctx, apigwRequestKey, req)
}

func apiGatewayRequestFromContext(ctx context.Context) (events.APIGatewayV2HTTPRequest, bool) {
	req, ok := ctx.Value(apigwRequestKey).(events.APIGatewayV2HTTPRequest)
	return req, ok
}

func WithIdentity(ctx context.Context, identity auth.Identity) context.Context {
	return context.WithValue(ctx, identityKey, identity)
}

func IdentityFromContext(ctx context.Context) (auth.Identity, bool) {
	identity, ok := ctx.Value(identityKey).(auth.Identity)
	if !ok || strings.TrimSpace(identity.Subject) == "" {
		return auth.Identity{}, false
	}
	return identity, true
}

func RequireAuth(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if _, ok := IdentityFromContext(r.Context()); ok {
			next.ServeHTTP(w, r)
			return
		}

		apigwReq, ok := apiGatewayRequestFromContext(r.Context())
		if !ok {
			WriteUnauthorized(w, "")
			return
		}

		identity, err := auth.ExtractIdentity(apigwReq)
		if err != nil {
			WriteUnauthorized(w, "")
			return
		}

		next.ServeHTTP(w, r.WithContext(WithIdentity(r.Context(), identity)))
	})
}
