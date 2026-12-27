package room

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"net/http"

	"github.com/Keta-Factory/pinzoro-lab/backend/internal/httpx"
)

const CodeSessionNotFound = "session_not_found"

type RoomService interface {
	CreateRoom(ctx context.Context, authSubject string, in CreateRoomInput) (Session, error)
	JoinByInviteCode(ctx context.Context, authSubject, rawInviteCode string) (string, error)
	GetSnapshot(ctx context.Context, authSubject, sessionID string) (RoomSnapshot, error)
	UpdateRoom(ctx context.Context, authSubject, sessionID string, in UpdateRoomInput) (Session, error)
}

type Handler struct {
	service RoomService
	onErr   func(error)
}

type chinchiroCustomHandRatesRequest struct {
	Arashi  *float64 `json:"arashi"`
	Pinzoro *float64 `json:"pinzoro"`
	Hifumi  *float64 `json:"hifumi"`
	Shigoro *float64 `json:"shigoro"`
}

type chinchiroHandRateSettingRequest struct {
	Mode  *string                          `json:"mode"`
	Rates *chinchiroCustomHandRatesRequest `json:"rates"`
}

type activeRoundLineupRequest struct {
	RoundNo        *int            `json:"roundNo"`
	CycleNo        *int            `json:"cycleNo"`
	GameType       *string         `json:"gameType"`
	ParentID       *string         `json:"parentId"`
	ChildIDs       []string        `json:"childIds"`
	BaseBet        *int            `json:"baseBet"`
	DealVersion    json.RawMessage `json:"dealVersion"`
	ChinchiroRates json.RawMessage `json:"chinchiroRates"`
}

type createRoomRequest struct {
	GameType              json.RawMessage `json:"gameType"`
	InitialChips          *int            `json:"initialChips"`
	BaseBet               *int            `json:"baseBet"`
	PresentationFrequency json.RawMessage `json:"presentationFrequency"`
	ChinchiroRates        json.RawMessage `json:"chinchiroRates"`
}

type joinRoomRequest struct {
	InviteCode *string `json:"inviteCode"`
}

type joinRoomResponse struct {
	SessionID string `json:"sessionId"`
}

type updateRoomRequest struct {
	Status               json.RawMessage `json:"status"`
	ActiveRoundLineup    json.RawMessage `json:"activeRoundLineup"`
	ShortageSpectatorIDs json.RawMessage `json:"shortageSpectatorIds"`
	GameType             json.RawMessage `json:"gameType"`
	ChinchiroRates       json.RawMessage `json:"chinchiroRates"`
}

func NewHandler(service RoomService, onErr func(error)) *Handler {
	return &Handler{
		service: service,
		onErr:   onErr,
	}
}

func (h *Handler) HandleCreate(w http.ResponseWriter, r *http.Request) {
	identity, ok := httpx.IdentityFromContext(r.Context())
	if !ok {
		httpx.WriteUnauthorized(w, "")
		return
	}

	var req createRoomRequest
	if err := httpx.DecodeJSON(r, &req); err != nil {
		httpx.WriteValidationError(w, "リクエスト形式が不正です")
		return
	}

	input, err := toCreateRoomInput(req)
	if err != nil {
		h.writeServiceError(w, err)
		return
	}

	created, err := h.service.CreateRoom(r.Context(), identity.Subject, input)
	if err != nil {
		h.writeServiceError(w, err)
		return
	}

	httpx.WriteJSON(w, http.StatusCreated, created)
}

func (h *Handler) HandleJoin(w http.ResponseWriter, r *http.Request) {
	identity, ok := httpx.IdentityFromContext(r.Context())
	if !ok {
		httpx.WriteUnauthorized(w, "")
		return
	}

	var req joinRoomRequest
	if err := httpx.DecodeJSON(r, &req); err != nil {
		httpx.WriteValidationError(w, "リクエスト形式が不正です")
		return
	}
	if req.InviteCode == nil {
		h.writeServiceError(w, ErrInvalidInviteCode)
		return
	}

	sessionID, err := h.service.JoinByInviteCode(r.Context(), identity.Subject, *req.InviteCode)
	if err != nil {
		h.writeServiceError(w, err)
		return
	}

	httpx.WriteJSON(w, http.StatusOK, joinRoomResponse{SessionID: sessionID})
}

func (h *Handler) HandleGetSnapshot(w http.ResponseWriter, r *http.Request) {
	identity, ok := httpx.IdentityFromContext(r.Context())
	if !ok {
		httpx.WriteUnauthorized(w, "")
		return
	}

	snapshot, err := h.service.GetSnapshot(r.Context(), identity.Subject, r.PathValue("sessionId"))
	if err != nil {
		h.writeServiceError(w, err)
		return
	}
	if snapshot.Participants == nil {
		snapshot.Participants = make([]Participant, 0)
	}

	httpx.WriteJSON(w, http.StatusOK, snapshot)
}

func (h *Handler) HandleUpdate(w http.ResponseWriter, r *http.Request) {
	identity, ok := httpx.IdentityFromContext(r.Context())
	if !ok {
		httpx.WriteUnauthorized(w, "")
		return
	}

	var req updateRoomRequest
	if err := httpx.DecodeJSON(r, &req); err != nil {
		httpx.WriteValidationError(w, "リクエスト形式が不正です")
		return
	}

	input, err := toUpdateRoomInput(req)
	if err != nil {
		h.writeServiceError(w, err)
		return
	}

	updated, err := h.service.UpdateRoom(r.Context(), identity.Subject, r.PathValue("sessionId"), input)
	if err != nil {
		h.writeServiceError(w, err)
		return
	}

	httpx.WriteJSON(w, http.StatusOK, updated)
}

func toCreateRoomInput(req createRoomRequest) (CreateRoomInput, error) {
	if req.InitialChips == nil || req.BaseBet == nil {
		return CreateRoomInput{}, ErrInvalidChips
	}

	var out CreateRoomInput
	out.InitialChips = *req.InitialChips
	out.BaseBet = *req.BaseBet

	if len(req.GameType) > 0 {
		gt, err := decodeNonNullString(req.GameType)
		if err != nil || gt == "" {
			return CreateRoomInput{}, ErrInvalidGameType
		}
		out.GameType = gt
	}

	if len(req.PresentationFrequency) > 0 {
		freq, err := decodeNonNullString(req.PresentationFrequency)
		if err != nil || freq == "" {
			return CreateRoomInput{}, ErrInvalidPresentationFrequency
		}
		out.PresentationFrequency = freq
	}

	if len(req.ChinchiroRates) > 0 {
		rates, err := decodeChinchiroRates(req.ChinchiroRates)
		if err != nil {
			return CreateRoomInput{}, err
		}
		out.ChinchiroRates = &rates
	}

	return out, nil
}

func toUpdateRoomInput(req updateRoomRequest) (UpdateRoomInput, error) {
	var out UpdateRoomInput

	if len(req.Status) > 0 {
		st, err := decodeNonNullString(req.Status)
		if err != nil {
			return UpdateRoomInput{}, ErrInvalidStatus
		}
		out.Status = &st
	}

	if len(req.ActiveRoundLineup) > 0 {
		out.ActiveRoundLineupSet = true
		if !isJSONNull(req.ActiveRoundLineup) {
			lineup, err := decodeActiveRoundLineup(req.ActiveRoundLineup)
			if err != nil {
				return UpdateRoomInput{}, err
			}
			out.ActiveRoundLineup = &lineup
		}
	}

	if len(req.ShortageSpectatorIDs) > 0 {
		if isJSONNull(req.ShortageSpectatorIDs) {
			return UpdateRoomInput{}, ErrInvalidSpectators
		}
		var ids []string
		if err := json.Unmarshal(req.ShortageSpectatorIDs, &ids); err != nil || ids == nil {
			return UpdateRoomInput{}, ErrInvalidSpectators
		}
		out.ShortageSpectatorIDs = &ids
	}

	if len(req.GameType) > 0 {
		gt, err := decodeNonNullString(req.GameType)
		if err != nil {
			return UpdateRoomInput{}, ErrInvalidGameType
		}
		out.GameType = &gt
	}

	if len(req.ChinchiroRates) > 0 {
		rates, err := decodeChinchiroRates(req.ChinchiroRates)
		if err != nil {
			return UpdateRoomInput{}, err
		}
		out.ChinchiroRates = &rates
	}

	return out, nil
}

func decodeNonNullString(raw json.RawMessage) (string, error) {
	if isJSONNull(raw) {
		return "", errors.New("null_string")
	}
	var s string
	if err := json.Unmarshal(raw, &s); err != nil {
		return "", err
	}
	return s, nil
}

func decodeChinchiroRates(raw json.RawMessage) (ChinchiroHandRateSetting, error) {
	if isJSONNull(raw) {
		return ChinchiroHandRateSetting{}, ErrInvalidChinchiroRates
	}
	var req chinchiroHandRateSettingRequest
	if err := json.Unmarshal(raw, &req); err != nil || req.Mode == nil {
		return ChinchiroHandRateSetting{}, ErrInvalidChinchiroRates
	}
	switch *req.Mode {
	case "default":
		return ChinchiroHandRateSetting{Mode: "default"}, nil
	case "custom":
		if req.Rates == nil ||
			req.Rates.Arashi == nil ||
			req.Rates.Pinzoro == nil ||
			req.Rates.Hifumi == nil ||
			req.Rates.Shigoro == nil {
			return ChinchiroHandRateSetting{}, ErrInvalidChinchiroRates
		}
		return ChinchiroHandRateSetting{
			Mode: "custom",
			Rates: &ChinchiroCustomHandRates{
				Arashi:  *req.Rates.Arashi,
				Pinzoro: *req.Rates.Pinzoro,
				Hifumi:  *req.Rates.Hifumi,
				Shigoro: *req.Rates.Shigoro,
			},
		}, nil
	default:
		return ChinchiroHandRateSetting{}, ErrInvalidChinchiroRates
	}
}

func decodeActiveRoundLineup(raw json.RawMessage) (ActiveRoundLineup, error) {
	var req activeRoundLineupRequest
	if err := json.Unmarshal(raw, &req); err != nil {
		return ActiveRoundLineup{}, ErrInvalidLineup
	}
	if req.RoundNo == nil || req.CycleNo == nil || req.GameType == nil || req.ParentID == nil || req.BaseBet == nil {
		return ActiveRoundLineup{}, ErrInvalidLineup
	}

	out := ActiveRoundLineup{
		RoundNo:  *req.RoundNo,
		CycleNo:  *req.CycleNo,
		GameType: *req.GameType,
		ParentID: *req.ParentID,
		ChildIDs: req.ChildIDs,
		BaseBet:  *req.BaseBet,
	}

	if len(req.DealVersion) > 0 {
		if isJSONNull(req.DealVersion) {
			return ActiveRoundLineup{}, ErrInvalidLineup
		}
		var dv int
		if err := json.Unmarshal(req.DealVersion, &dv); err != nil {
			return ActiveRoundLineup{}, ErrInvalidLineup
		}
		out.DealVersion = &dv
	}

	if len(req.ChinchiroRates) > 0 {
		rates, err := decodeChinchiroRates(req.ChinchiroRates)
		if err != nil {
			return ActiveRoundLineup{}, ErrInvalidLineup
		}
		out.ChinchiroRates = &rates
	}

	return out, nil
}

func isJSONNull(raw json.RawMessage) bool {
	return bytes.Equal(bytes.TrimSpace(raw), []byte("null"))
}

func (h *Handler) writeServiceError(w http.ResponseWriter, err error) {
	switch {
	case errors.Is(err, ErrInvalidSessionID):
		httpx.WriteValidationError(w, "セッションIDの形式が不正です")
	case errors.Is(err, ErrInvalidInviteCode):
		httpx.WriteValidationError(w, "招待コードを入力してください")
	case errors.Is(err, ErrInvalidChips):
		httpx.WriteValidationError(w, "初期チップと基本ベットは1以上の整数で指定してください")
	case errors.Is(err, ErrInvalidGameType):
		httpx.WriteValidationError(w, "ゲーム種別はchinchiroまたはblackjackを指定してください")
	case errors.Is(err, ErrInvalidPresentationFrequency):
		httpx.WriteValidationError(w, "演出頻度の指定が不正です")
	case errors.Is(err, ErrInvalidChinchiroRates):
		httpx.WriteValidationError(w, "チンチロ役確率の指定が不正です")
	case errors.Is(err, ErrInvalidStatus):
		httpx.WriteValidationError(w, "ステータスはplayingまたはfinishedを指定してください")
	case errors.Is(err, ErrInvalidLineup):
		httpx.WriteValidationError(w, "ラウンドラインナップの指定が不正です")
	case errors.Is(err, ErrInvalidSpectators):
		httpx.WriteValidationError(w, "観戦者IDの指定が不正です")
	case errors.Is(err, ErrNoUpdateFields):
		httpx.WriteValidationError(w, "更新する項目を1つ以上指定してください")
	case errors.Is(err, ErrForbidden):
		httpx.WriteForbidden(w, "")
	case errors.Is(err, ErrSessionNotFound):
		httpx.WriteError(w, http.StatusNotFound, CodeSessionNotFound, "ルームが見つかりませんでした")
	case errors.Is(err, ErrRoomNotFound):
		httpx.WriteNotFound(w, "ルームが見つかりません")
	case errors.Is(err, ErrUserNotFound):
		httpx.WriteNotFound(w, "ユーザーが見つかりません")
	default:
		if h.onErr != nil {
			h.onErr(err)
		}
		httpx.WriteInternalError(w, "")
	}
}
