package user

import (
	"context"
	"encoding/json"
	"net/http"

	"github.com/Keta-Factory/pinzoro-lab/backend/internal/auth"
)

type UserStore interface {
	FindOrCreate(ctx context.Context, in UpsertInput) (User, error)
}

type Response struct {
	StatusCode int
	Headers    map[string]string
	Body       string
}

type Handler struct {
	store UserStore
	onErr func(error)
}

func NewHandler(store UserStore, onErr func(error)) *Handler {
	return &Handler{
		store: store,
		onErr: onErr,
	}
}

func (h *Handler) HandleMe(ctx context.Context, identity auth.Identity) Response {
	if identity.Subject == "" {
		return jsonResponse(http.StatusUnauthorized, map[string]string{"error": "unauthorized"})
	}

	u, err := h.store.FindOrCreate(ctx, UpsertInput{
		AuthProvider: identity.Provider,
		AuthSubject:  identity.Subject,
		DisplayName:  identity.DisplayName,
		AvatarURL:    identity.AvatarURL,
	})
	if err != nil {
		if h.onErr != nil {
			h.onErr(err)
		}
		return jsonResponse(http.StatusInternalServerError, map[string]string{"error": "internal_error"})
	}

	return jsonResponse(http.StatusOK, u)
}

func jsonResponse(status int, payload any) Response {
	b, _ := json.Marshal(payload)
	return Response{
		StatusCode: status,
		Headers: map[string]string{
			"content-type": "application/json",
		},
		Body: string(b),
	}
}
