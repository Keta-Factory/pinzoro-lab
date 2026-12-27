package friend

import (
	"context"
	"errors"
	"net/http"

	"github.com/Keta-Factory/pinzoro-lab/backend/internal/httpx"
)

const (
	CodeFriendCodeNotFound = "friend_code_not_found"
	CodeCannotAddSelf      = "cannot_add_self"
)

type FriendService interface {
	ListFriends(ctx context.Context, authSubject string) ([]FriendItem, error)
	LookupByCode(ctx context.Context, authSubject, rawCode string) (LookupResult, error)
	SendRequest(ctx context.Context, authSubject, rawCode string) (SendRequestResult, error)
	AcceptRequest(ctx context.Context, authSubject, friendshipID string) error
	DeleteFriendship(ctx context.Context, authSubject, friendshipID string) error
}

type Handler struct {
	service FriendService
	onErr   func(error)
}

type listFriendsResponse struct {
	Friends []FriendItem `json:"friends"`
}

type sendRequestBody struct {
	FriendCode string `json:"friendCode"`
}

type sendRequestResponse struct {
	FriendshipID string `json:"friendshipId"`
}

type statusResponse struct {
	Status string `json:"status"`
}

func NewHandler(service FriendService, onErr func(error)) *Handler {
	return &Handler{
		service: service,
		onErr:   onErr,
	}
}

func (h *Handler) HandleListFriends(w http.ResponseWriter, r *http.Request) {
	identity, ok := httpx.IdentityFromContext(r.Context())
	if !ok {
		httpx.WriteUnauthorized(w, "")
		return
	}

	items, err := h.service.ListFriends(r.Context(), identity.Subject)
	if err != nil {
		h.writeServiceError(w, err)
		return
	}
	if items == nil {
		items = make([]FriendItem, 0)
	}

	httpx.WriteJSON(w, http.StatusOK, listFriendsResponse{Friends: items})
}

func (h *Handler) HandleLookup(w http.ResponseWriter, r *http.Request) {
	identity, ok := httpx.IdentityFromContext(r.Context())
	if !ok {
		httpx.WriteUnauthorized(w, "")
		return
	}

	result, err := h.service.LookupByCode(r.Context(), identity.Subject, r.URL.Query().Get("code"))
	if err != nil {
		h.writeServiceError(w, err)
		return
	}

	httpx.WriteJSON(w, http.StatusOK, result)
}

func (h *Handler) HandleSendRequest(w http.ResponseWriter, r *http.Request) {
	identity, ok := httpx.IdentityFromContext(r.Context())
	if !ok {
		httpx.WriteUnauthorized(w, "")
		return
	}

	var body sendRequestBody
	if err := httpx.DecodeJSON(r, &body); err != nil {
		httpx.WriteValidationError(w, "リクエスト形式が不正です")
		return
	}

	res, err := h.service.SendRequest(r.Context(), identity.Subject, body.FriendCode)
	if err != nil {
		h.writeServiceError(w, err)
		return
	}

	status := http.StatusOK
	if res.Created {
		status = http.StatusCreated
	}
	httpx.WriteJSON(w, status, sendRequestResponse{FriendshipID: res.FriendshipID})
}

func (h *Handler) HandleAccept(w http.ResponseWriter, r *http.Request) {
	identity, ok := httpx.IdentityFromContext(r.Context())
	if !ok {
		httpx.WriteUnauthorized(w, "")
		return
	}

	if err := h.service.AcceptRequest(r.Context(), identity.Subject, r.PathValue("friendshipId")); err != nil {
		h.writeServiceError(w, err)
		return
	}

	httpx.WriteJSON(w, http.StatusOK, statusResponse{Status: StatusAccepted})
}

func (h *Handler) HandleDelete(w http.ResponseWriter, r *http.Request) {
	identity, ok := httpx.IdentityFromContext(r.Context())
	if !ok {
		httpx.WriteUnauthorized(w, "")
		return
	}

	if err := h.service.DeleteFriendship(r.Context(), identity.Subject, r.PathValue("friendshipId")); err != nil {
		h.writeServiceError(w, err)
		return
	}

	httpx.WriteJSON(w, http.StatusOK, statusResponse{Status: "deleted"})
}

func (h *Handler) writeServiceError(w http.ResponseWriter, err error) {
	switch {
	case errors.Is(err, ErrInvalidFriendCode):
		httpx.WriteValidationError(w, "フレンドコードは4〜32文字の有効な文字で入力してください")
	case errors.Is(err, ErrInvalidFriendshipID):
		httpx.WriteValidationError(w, "フレンド申請IDの形式が不正です")
	case errors.Is(err, ErrCannotAddSelf):
		httpx.WriteError(w, http.StatusBadRequest, CodeCannotAddSelf, "自分自身にはフレンド申請できません")
	case errors.Is(err, ErrFriendCodeNotFound):
		httpx.WriteError(w, http.StatusNotFound, CodeFriendCodeNotFound, "該当するフレンドコードが見つかりませんでした")
	case errors.Is(err, ErrUserNotFound):
		httpx.WriteNotFound(w, "ユーザーが見つかりません")
	case errors.Is(err, ErrFriendshipNotFound):
		httpx.WriteNotFound(w, "フレンド情報が見つかりません")
	case errors.Is(err, ErrForbidden):
		httpx.WriteForbidden(w, "")
	case errors.Is(err, ErrFriendConflict):
		httpx.WriteConflict(w, "")
	default:
		if h.onErr != nil {
			h.onErr(err)
		}
		httpx.WriteInternalError(w, "")
	}
}
