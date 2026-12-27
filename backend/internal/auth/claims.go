package auth

import (
	"errors"
	"strings"

	"github.com/aws/aws-lambda-go/events"
)

const (
	ProviderClerk      = "clerk"
	defaultDisplayName = "Player"
)

var ErrUnauthenticated = errors.New("unauthenticated")

type Identity struct {
	Provider    string
	Subject     string
	DisplayName string
	AvatarURL   *string
}

func ExtractIdentity(req events.APIGatewayV2HTTPRequest) (Identity, error) {
	authz := req.RequestContext.Authorizer
	if authz == nil || authz.JWT == nil || authz.JWT.Claims == nil {
		return Identity{}, ErrUnauthenticated
	}

	sub := strings.TrimSpace(authz.JWT.Claims["sub"])
	if sub == "" {
		return Identity{}, ErrUnauthenticated
	}

	displayName := strings.TrimSpace(authz.JWT.Claims["name"])
	if displayName == "" {
		displayName = defaultDisplayName
	}

	var avatarURL *string
	if rawAvatar := strings.TrimSpace(authz.JWT.Claims["avatar"]); rawAvatar != "" {
		avatarURL = &rawAvatar
	}

	return Identity{
		Provider:    ProviderClerk,
		Subject:     sub,
		DisplayName: displayName,
		AvatarURL:   avatarURL,
	}, nil
}
