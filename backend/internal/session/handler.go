package session

import (
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"net/url"
	"strconv"

	"github.com/Keta-Factory/pinzoro-lab/backend/internal/httpx"
)

type SessionService interface {
	SaveLocalSession(ctx context.Context, authSubject string, in SaveLocalInput) (string, error)
	ListHistory(ctx context.Context, authSubject string, limit int) ([]HistoryItem, error)
}

type Handler struct {
	service SessionService
	onErr   func(error)
}

type saveLocalParticipantRequest struct {
	DisplayName  string `json:"displayName"`
	SeatOrder    *int   `json:"seatOrder"`
	InitialChips *int   `json:"initialChips"`
	AddedChips   *int   `json:"addedChips"`
	CurrentChips *int   `json:"currentChips"`
}

type saveLocalRequest struct {
	Settings     json.RawMessage               `json:"settings"`
	Participants []saveLocalParticipantRequest `json:"participants"`
}

type saveLocalResponse struct {
	SessionID string `json:"sessionId"`
}

type listHistoryResponse struct {
	Items []HistoryItem `json:"items"`
}

func NewHandler(service SessionService, onErr func(error)) *Handler {
	return &Handler{
		service: service,
		onErr:   onErr,
	}
}

func (h *Handler) HandleSaveLocal(w http.ResponseWriter, r *http.Request) {
	identity, ok := httpx.IdentityFromContext(r.Context())
	if !ok {
		httpx.WriteUnauthorized(w, "")
		return
	}

	var req saveLocalRequest
	if err := httpx.DecodeJSON(r, &req); err != nil {
		httpx.WriteValidationError(w, "リクエスト形式が不正です")
		return
	}

	input, err := toSaveLocalInput(req)
	if err != nil {
		h.writeServiceError(w, err)
		return
	}

	sessionID, err := h.service.SaveLocalSession(r.Context(), identity.Subject, input)
	if err != nil {
		h.writeServiceError(w, err)
		return
	}

	httpx.WriteJSON(w, http.StatusCreated, saveLocalResponse{SessionID: sessionID})
}

func (h *Handler) HandleListHistory(w http.ResponseWriter, r *http.Request) {
	identity, ok := httpx.IdentityFromContext(r.Context())
	if !ok {
		httpx.WriteUnauthorized(w, "")
		return
	}

	limit, err := parseLimit(r.URL.RawQuery)
	if err != nil {
		h.writeServiceError(w, err)
		return
	}

	items, err := h.service.ListHistory(r.Context(), identity.Subject, limit)
	if err != nil {
		h.writeServiceError(w, err)
		return
	}
	if items == nil {
		items = make([]HistoryItem, 0)
	}

	httpx.WriteJSON(w, http.StatusOK, listHistoryResponse{Items: items})
}

func toSaveLocalInput(req saveLocalRequest) (SaveLocalInput, error) {
	participants := make([]LocalParticipantInput, 0, len(req.Participants))
	for _, p := range req.Participants {
		if p.SeatOrder == nil {
			return SaveLocalInput{}, ErrInvalidSeatOrder
		}
		if p.InitialChips == nil || p.AddedChips == nil || p.CurrentChips == nil {
			return SaveLocalInput{}, ErrInvalidChips
		}
		participants = append(participants, LocalParticipantInput{
			DisplayName:  p.DisplayName,
			SeatOrder:    *p.SeatOrder,
			InitialChips: *p.InitialChips,
			AddedChips:   *p.AddedChips,
			CurrentChips: *p.CurrentChips,
		})
	}
	return SaveLocalInput{
		Settings:     req.Settings,
		Participants: participants,
	}, nil
}

func parseLimit(rawQuery string) (int, error) {
	values, err := url.ParseQuery(rawQuery)
	if err != nil {
		return 0, ErrInvalidLimit
	}
	rawVals, ok := values["limit"]
	if !ok || len(rawVals) == 0 {
		return DefaultHistoryLimit, nil
	}
	if len(rawVals) > 1 {
		return 0, ErrInvalidLimit
	}
	raw := rawVals[0]
	if raw == "" || raw[0] == '0' || !isDigitsOnly(raw) {
		return 0, ErrInvalidLimit
	}
	n, err := strconv.Atoi(raw)
	if err != nil || n < MinHistoryLimit || n > MaxHistoryLimit {
		return 0, ErrInvalidLimit
	}
	return n, nil
}

func isDigitsOnly(s string) bool {
	for i := 0; i < len(s); i++ {
		if s[i] < '0' || s[i] > '9' {
			return false
		}
	}
	return true
}

func (h *Handler) writeServiceError(w http.ResponseWriter, err error) {
	switch {
	case errors.Is(err, ErrInvalidParticipants):
		httpx.WriteValidationError(w, "参加者は1〜20人で指定してください")
	case errors.Is(err, ErrInvalidDisplayName):
		httpx.WriteValidationError(w, "表示名は1〜24文字で入力してください")
	case errors.Is(err, ErrInvalidSeatOrder):
		httpx.WriteValidationError(w, "席順は0以上の重複しない整数で指定してください")
	case errors.Is(err, ErrInvalidChips):
		httpx.WriteValidationError(w, "チップ数が不正です")
	case errors.Is(err, ErrInvalidSettings):
		httpx.WriteValidationError(w, "設定はJSONオブジェクトで指定してください")
	case errors.Is(err, ErrInvalidLimit):
		httpx.WriteValidationError(w, "limitは1〜50の整数で指定してください")
	case errors.Is(err, ErrUserNotFound):
		httpx.WriteNotFound(w, "ユーザーが見つかりません")
	default:
		if h.onErr != nil {
			h.onErr(err)
		}
		httpx.WriteInternalError(w, "")
	}
}
