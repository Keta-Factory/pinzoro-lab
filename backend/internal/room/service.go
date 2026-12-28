package room

import (
	"context"
	"encoding/json"
	"errors"
	"math"
	"strings"
	"time"
)

const (
	ModeOnline = "online"

	StatusWaiting  = "waiting"
	StatusPlaying  = "playing"
	StatusFinished = "finished"

	GameTypeChinchiro = "chinchiro"
	GameTypeBlackjack = "blackjack"

	DefaultPresentationFrequency = "normal"
	DefaultInitialChips          = 1000
	defaultMaxRolls              = 3
	defaultChipTheme             = "classic"

	MaxAddChipsAmount = 10_000_000

	ReasonParticipantJoined = "participant_joined"
	ReasonSessionUpdated    = "session_updated"
	ReasonChipsAdded        = "chips_added"
	ReasonRoundSettled      = "round_settled"
)

var (
	ErrInvalidSessionID             = errors.New("invalid_session_id")
	ErrInvalidParticipantID         = errors.New("invalid_participant_id")
	ErrInvalidInviteCode            = errors.New("invalid_invite_code")
	ErrInvalidCustomInviteCode      = errors.New("invalid_custom_invite_code")
	ErrInvalidChips                 = errors.New("invalid_chips")
	ErrInvalidChipAmount            = errors.New("invalid_chip_amount")
	ErrInvalidGameType              = errors.New("invalid_game_type")
	ErrInvalidPresentationFrequency = errors.New("invalid_presentation_frequency")
	ErrInvalidChinchiroRates        = errors.New("invalid_chinchiro_rates")
	ErrInvalidStatus                = errors.New("invalid_status")
	ErrInvalidLineup                = errors.New("invalid_lineup")
	ErrInvalidSpectators            = errors.New("invalid_spectators")
	ErrInvalidRoundInput            = errors.New("invalid_round_input")
	ErrInvalidChipDeltas            = errors.New("invalid_chip_deltas")
	ErrNoUpdateFields               = errors.New("no_update_fields")
	ErrForbidden                    = errors.New("forbidden")
	ErrSessionFinished              = errors.New("session_finished")
	ErrParticipantNotFound          = errors.New("participant_not_found")
	ErrInvalidParticipant           = errors.New("invalid_participant")
)

type RoomNotifier interface {
	NotifyRoomUpdated(ctx context.Context, sessionID, reason string)
}

type UserInfo struct {
	ID          string
	DisplayName string
}

type ChinchiroCustomHandRates struct {
	Arashi  float64 `json:"arashi"`
	Pinzoro float64 `json:"pinzoro"`
	Hifumi  float64 `json:"hifumi"`
	Shigoro float64 `json:"shigoro"`
}

type ChinchiroHandRateSetting struct {
	Mode  string                    `json:"mode"`
	Rates *ChinchiroCustomHandRates `json:"rates,omitempty"`
}

type ActiveRoundLineup struct {
	RoundNo        int                       `json:"roundNo"`
	CycleNo        int                       `json:"cycleNo"`
	GameType       string                    `json:"gameType"`
	ParentID       string                    `json:"parentId"`
	ChildIDs       []string                  `json:"childIds"`
	BaseBet        int                       `json:"baseBet"`
	DealVersion    *int                      `json:"dealVersion,omitempty"`
	ChinchiroRates *ChinchiroHandRateSetting `json:"chinchiroRates,omitempty"`
}

type Session struct {
	ID         string          `json:"id"`
	Mode       string          `json:"mode"`
	Status     string          `json:"status"`
	InviteCode *string         `json:"inviteCode"`
	HostUserID string          `json:"hostUserId"`
	Settings   json.RawMessage `json:"settings"`
	CreatedAt  time.Time       `json:"createdAt"`
	EndedAt    *time.Time      `json:"endedAt"`
}

type Participant struct {
	ID           string  `json:"id"`
	SessionID    string  `json:"sessionId"`
	UserID       *string `json:"userId"`
	DisplayName  string  `json:"displayName"`
	SeatOrder    int     `json:"seatOrder"`
	InitialChips int     `json:"initialChips"`
	AddedChips   int     `json:"addedChips"`
	CurrentChips int     `json:"currentChips"`
}

type LastRoundSummary struct {
	RoundNo             int    `json:"roundNo"`
	CycleNo             int    `json:"cycleNo"`
	ParentParticipantID string `json:"parentParticipantId"`
}

type RoomSnapshot struct {
	Session      Session           `json:"session"`
	Participants []Participant     `json:"participants"`
	RoundCount   int               `json:"roundCount"`
	LastRound    *LastRoundSummary `json:"lastRound"`
}

type CreateRoomInput struct {
	GameType              string
	InitialChips          int
	BaseBet               int
	PresentationFrequency string
	ChinchiroRates        *ChinchiroHandRateSetting
	InviteCode            string
}

type JoinRoomResult struct {
	SessionID string
	Joined    bool
}

type UpdateRoomInput struct {
	Status               *string
	ActiveRoundLineupSet bool
	ActiveRoundLineup    *ActiveRoundLineup
	ShortageSpectatorIDs *[]string
	GameType             *string
	ChinchiroRates       *ChinchiroHandRateSetting
}

func (u UpdateRoomInput) HasUpdates() bool {
	return u.Status != nil ||
		u.ActiveRoundLineupSet ||
		u.ShortageSpectatorIDs != nil ||
		u.GameType != nil ||
		u.ChinchiroRates != nil
}

type createRoomSettings struct {
	GameType              string                    `json:"gameType"`
	InitialChips          int                       `json:"initialChips"`
	BaseBet               int                       `json:"baseBet"`
	MaxRolls              int                       `json:"maxRolls"`
	AllowVita             bool                      `json:"allowVita"`
	VitaTriggerRate       int                       `json:"vitaTriggerRate"`
	PresentationFrequency string                    `json:"presentationFrequency"`
	ChinchiroRates        *ChinchiroHandRateSetting `json:"chinchiroRates,omitempty"`
	ChipTheme             string                    `json:"chipTheme"`
	ActiveRoundLineup     *ActiveRoundLineup        `json:"activeRoundLineup"`
}

type SettleRoundInput struct {
	GameType            string
	CycleNo             int
	RoundNo             int
	ParentParticipantID string
	ChipDeltas          map[string]int
}

type SettleRoundResult struct {
	RoundNo int  `json:"roundNo"`
	Applied bool `json:"applied"`
}

type Store interface {
	ResolveUser(ctx context.Context, authSubject string) (UserInfo, error)
	CreateOnlineRoom(ctx context.Context, host UserInfo, customInviteCode string, initialChips int, settingsJSON json.RawMessage) (Session, error)
	JoinByInviteCode(ctx context.Context, user UserInfo, inviteCode string) (JoinRoomResult, error)
	FindOnlineSession(ctx context.Context, sessionID string) (Session, error)
	ListParticipants(ctx context.Context, sessionID string) ([]Participant, error)
	GetRoundSummary(ctx context.Context, sessionID string) (int, *LastRoundSummary, error)
	UpdateOnlineRoom(ctx context.Context, sessionID, hostUserID string, patch UpdateRoomInput) (Session, error)
	AddParticipantChips(ctx context.Context, sessionID, participantID, callerUserID string, amount int) (Participant, error)
	SettleOnlineRound(ctx context.Context, sessionID, callerUserID string, in SettleRoundInput) (SettleRoundResult, error)
}

type Service struct {
	store    Store
	notifier RoomNotifier
}

func NewService(store Store, notifier RoomNotifier) *Service {
	return &Service{
		store:    store,
		notifier: notifier,
	}
}

func (s *Service) CreateRoom(ctx context.Context, authSubject string, in CreateRoomInput) (Session, error) {
	if in.InitialChips <= 0 || in.InitialChips > math.MaxInt32 || in.BaseBet <= 0 || in.BaseBet > math.MaxInt32 {
		return Session{}, ErrInvalidChips
	}

	gameType := in.GameType
	if gameType == "" {
		gameType = GameTypeChinchiro
	}
	if !isValidGameType(gameType) {
		return Session{}, ErrInvalidGameType
	}

	freq := in.PresentationFrequency
	if freq == "" {
		freq = DefaultPresentationFrequency
	}
	if !isValidPresentationFrequency(freq) {
		return Session{}, ErrInvalidPresentationFrequency
	}

	var rates *ChinchiroHandRateSetting
	if in.ChinchiroRates != nil {
		validated, err := validateChinchiroRates(*in.ChinchiroRates)
		if err != nil {
			return Session{}, err
		}
		rates = &validated
	}

	customInviteCode, err := normalizeCustomInviteCode(in.InviteCode)
	if err != nil {
		return Session{}, err
	}

	me, err := s.store.ResolveUser(ctx, authSubject)
	if err != nil {
		return Session{}, err
	}

	settingsBytes, err := json.Marshal(createRoomSettings{
		GameType:              gameType,
		InitialChips:          in.InitialChips,
		BaseBet:               in.BaseBet,
		MaxRolls:              defaultMaxRolls,
		AllowVita:             false,
		VitaTriggerRate:       0,
		PresentationFrequency: freq,
		ChinchiroRates:        rates,
		ChipTheme:             defaultChipTheme,
		ActiveRoundLineup:     nil,
	})
	if err != nil {
		return Session{}, ErrRoomCreate
	}

	created, err := s.store.CreateOnlineRoom(ctx, me, customInviteCode, in.InitialChips, settingsBytes)
	if err != nil {
		return Session{}, err
	}
	created.Settings = normalizeStoredSettings(created.Settings)
	return created, nil
}

func (s *Service) JoinByInviteCode(ctx context.Context, authSubject, rawInviteCode string) (string, error) {
	code := strings.ToUpper(strings.TrimSpace(rawInviteCode))
	if code == "" || len(code) > maxInviteCodeInputLen || containsControlRune(code) {
		return "", ErrInvalidInviteCode
	}

	me, err := s.store.ResolveUser(ctx, authSubject)
	if err != nil {
		return "", err
	}

	res, err := s.store.JoinByInviteCode(ctx, me, code)
	if err != nil {
		return "", err
	}

	if res.Joined {
		s.notify(ctx, res.SessionID, ReasonParticipantJoined)
	}
	return res.SessionID, nil
}

func (s *Service) GetSnapshot(ctx context.Context, authSubject, sessionID string) (RoomSnapshot, error) {
	if !isValidUUID(sessionID) {
		return RoomSnapshot{}, ErrInvalidSessionID
	}

	me, err := s.store.ResolveUser(ctx, authSubject)
	if err != nil {
		return RoomSnapshot{}, err
	}

	sess, err := s.store.FindOnlineSession(ctx, sessionID)
	if err != nil {
		return RoomSnapshot{}, err
	}

	participants, err := s.store.ListParticipants(ctx, sessionID)
	if err != nil {
		return RoomSnapshot{}, err
	}
	if participants == nil {
		participants = make([]Participant, 0)
	}

	if !isRoomMember(me.ID, sess.HostUserID, participants) {
		return RoomSnapshot{}, ErrForbidden
	}

	roundCount, lastRound, err := s.store.GetRoundSummary(ctx, sessionID)
	if err != nil {
		return RoomSnapshot{}, err
	}

	sess.Settings = normalizeStoredSettings(sess.Settings)
	return RoomSnapshot{
		Session:      sess,
		Participants: participants,
		RoundCount:   roundCount,
		LastRound:    lastRound,
	}, nil
}

func (s *Service) UpdateRoom(ctx context.Context, authSubject, sessionID string, in UpdateRoomInput) (Session, error) {
	if !isValidUUID(sessionID) {
		return Session{}, ErrInvalidSessionID
	}
	if !in.HasUpdates() {
		return Session{}, ErrNoUpdateFields
	}

	patch, err := normalizeUpdatePatch(in)
	if err != nil {
		return Session{}, err
	}

	me, err := s.store.ResolveUser(ctx, authSubject)
	if err != nil {
		return Session{}, err
	}

	updated, err := s.store.UpdateOnlineRoom(ctx, sessionID, me.ID, patch)
	if err != nil {
		return Session{}, err
	}

	s.notify(ctx, updated.ID, ReasonSessionUpdated)
	updated.Settings = normalizeStoredSettings(updated.Settings)
	return updated, nil
}

func (s *Service) AddChips(ctx context.Context, authSubject, sessionID, participantID string, amount int) (Participant, error) {
	if !isValidUUID(sessionID) {
		return Participant{}, ErrInvalidSessionID
	}
	if !isValidUUID(participantID) {
		return Participant{}, ErrInvalidParticipantID
	}
	if amount < 1 || amount > MaxAddChipsAmount {
		return Participant{}, ErrInvalidChipAmount
	}

	me, err := s.store.ResolveUser(ctx, authSubject)
	if err != nil {
		return Participant{}, err
	}

	updated, err := s.store.AddParticipantChips(ctx, strings.ToLower(sessionID), strings.ToLower(participantID), me.ID, amount)
	if err != nil {
		return Participant{}, err
	}

	s.notify(ctx, updated.SessionID, ReasonChipsAdded)
	return updated, nil
}

func (s *Service) SettleRound(ctx context.Context, authSubject, sessionID string, in SettleRoundInput) (SettleRoundResult, error) {
	if !isValidUUID(sessionID) {
		return SettleRoundResult{}, ErrInvalidSessionID
	}

	validated, err := validateSettleRoundInput(in)
	if err != nil {
		return SettleRoundResult{}, err
	}

	me, err := s.store.ResolveUser(ctx, authSubject)
	if err != nil {
		return SettleRoundResult{}, err
	}

	normalizedSessionID := strings.ToLower(sessionID)
	result, err := s.store.SettleOnlineRound(ctx, normalizedSessionID, me.ID, validated)
	if err != nil {
		return SettleRoundResult{}, err
	}

	if result.Applied {
		s.notify(ctx, normalizedSessionID, ReasonRoundSettled)
	}
	return result, nil
}

func (s *Service) notify(ctx context.Context, sessionID, reason string) {
	if s.notifier != nil {
		s.notifier.NotifyRoomUpdated(ctx, sessionID, reason)
	}
}
