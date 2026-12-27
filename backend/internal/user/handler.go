package user

import (
	"context"
	"errors"
	"net/http"
	"strings"
	"unicode"
	"unicode/utf8"

	"github.com/Keta-Factory/pinzoro-lab/backend/internal/httpx"
)

const (
	minDisplayNameRunes = 1
	maxDisplayNameRunes = 24
)

type UserStore interface {
	FindOrCreate(ctx context.Context, in UpsertInput) (User, error)
	UpdateDisplayName(ctx context.Context, authSubject, displayName string) (User, error)
}

type Handler struct {
	store UserStore
	onErr func(error)
}

type updateDisplayNameRequest struct {
	DisplayName string `json:"displayName"`
}

func NewHandler(store UserStore, onErr func(error)) *Handler {
	return &Handler{
		store: store,
		onErr: onErr,
	}
}

func (h *Handler) HandleMe(w http.ResponseWriter, r *http.Request) {
	identity, ok := httpx.IdentityFromContext(r.Context())
	if !ok {
		httpx.WriteUnauthorized(w, "")
		return
	}

	u, err := h.store.FindOrCreate(r.Context(), UpsertInput{
		AuthProvider: identity.Provider,
		AuthSubject:  identity.Subject,
		DisplayName:  identity.DisplayName,
		AvatarURL:    identity.AvatarURL,
	})
	if err != nil {
		if h.onErr != nil {
			h.onErr(err)
		}
		httpx.WriteInternalError(w, "")
		return
	}

	httpx.WriteJSON(w, http.StatusOK, u)
}

func (h *Handler) HandleUpdateMe(w http.ResponseWriter, r *http.Request) {
	identity, ok := httpx.IdentityFromContext(r.Context())
	if !ok {
		httpx.WriteUnauthorized(w, "")
		return
	}

	var req updateDisplayNameRequest
	if err := httpx.DecodeJSON(r, &req); err != nil {
		httpx.WriteValidationError(w, "リクエスト形式が不正です")
		return
	}

	trimmed := strings.TrimSpace(req.DisplayName)
	runeCount := utf8.RuneCountInString(trimmed)
	if runeCount < minDisplayNameRunes || runeCount > maxDisplayNameRunes || containsControlRune(trimmed) {
		httpx.WriteValidationError(w, "表示名は1〜24文字で入力してください")
		return
	}

	u, err := h.store.UpdateDisplayName(r.Context(), identity.Subject, trimmed)
	if err != nil {
		if errors.Is(err, ErrUserNotFound) {
			httpx.WriteNotFound(w, "ユーザーが見つかりません")
			return
		}
		if h.onErr != nil {
			h.onErr(err)
		}
		httpx.WriteInternalError(w, "")
		return
	}

	httpx.WriteJSON(w, http.StatusOK, u)
}

func containsControlRune(s string) bool {
	for _, r := range s {
		if unicode.IsControl(r) {
			return true
		}
	}
	return false
}
