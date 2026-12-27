package auth

import (
	"errors"
	"testing"

	"github.com/aws/aws-lambda-go/events"
)

func TestExtractIdentity(t *testing.T) {
	t.Run("extracts subject name and avatar", func(t *testing.T) {
		req := events.APIGatewayV2HTTPRequest{
			RequestContext: events.APIGatewayV2HTTPRequestContext{
				Authorizer: &events.APIGatewayV2HTTPRequestContextAuthorizerDescription{
					JWT: &events.APIGatewayV2HTTPRequestContextAuthorizerJWTDescription{
						Claims: map[string]string{
							"sub":    "user_123",
							"name":   "Keita",
							"avatar": "https://img.clerk.com/avatar.png",
						},
					},
				},
			},
		}

		got, err := ExtractIdentity(req)
		if err != nil {
			t.Fatalf("unexpected error: %v", err)
		}
		if got.Provider != ProviderClerk {
			t.Fatalf("provider = %q, want %q", got.Provider, ProviderClerk)
		}
		if got.Subject != "user_123" {
			t.Fatalf("subject = %q, want user_123", got.Subject)
		}
		if got.DisplayName != "Keita" {
			t.Fatalf("displayName = %q, want Keita", got.DisplayName)
		}
		if got.AvatarURL == nil || *got.AvatarURL != "https://img.clerk.com/avatar.png" {
			t.Fatalf("avatarURL = %v, want https://img.clerk.com/avatar.png", got.AvatarURL)
		}
	})

	t.Run("falls back to default display name when name is empty", func(t *testing.T) {
		req := events.APIGatewayV2HTTPRequest{
			RequestContext: events.APIGatewayV2HTTPRequestContext{
				Authorizer: &events.APIGatewayV2HTTPRequestContextAuthorizerDescription{
					JWT: &events.APIGatewayV2HTTPRequestContextAuthorizerJWTDescription{
						Claims: map[string]string{
							"sub": "user_456",
						},
					},
				},
			},
		}

		got, err := ExtractIdentity(req)
		if err != nil {
			t.Fatalf("unexpected error: %v", err)
		}
		if got.DisplayName != defaultDisplayName {
			t.Fatalf("displayName = %q, want %q", got.DisplayName, defaultDisplayName)
		}
		if got.AvatarURL != nil {
			t.Fatalf("avatarURL = %v, want nil", got.AvatarURL)
		}
	})

	t.Run("rejects missing authorizer or subject", func(t *testing.T) {
		cases := []events.APIGatewayV2HTTPRequest{
			{},
			{
				RequestContext: events.APIGatewayV2HTTPRequestContext{
					Authorizer: &events.APIGatewayV2HTTPRequestContextAuthorizerDescription{},
				},
			},
			{
				RequestContext: events.APIGatewayV2HTTPRequestContext{
					Authorizer: &events.APIGatewayV2HTTPRequestContextAuthorizerDescription{
						JWT: &events.APIGatewayV2HTTPRequestContextAuthorizerJWTDescription{
							Claims: map[string]string{"sub": "   "},
						},
					},
				},
			},
		}

		for i, req := range cases {
			_, err := ExtractIdentity(req)
			if !errors.Is(err, ErrUnauthenticated) {
				t.Fatalf("case %d: err = %v, want ErrUnauthenticated", i, err)
			}
		}
	})
}
