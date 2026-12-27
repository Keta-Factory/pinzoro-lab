package session

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"math"
	"strings"
	"time"
	"unicode"
	"unicode/utf8"
)

const (
	ModeLocal  = "local"
	ModeOnline = "online"

	DefaultHistoryLimit = 30
	MinHistoryLimit     = 1
	MaxHistoryLimit     = 50

	minParticipants     = 1
	maxParticipants     = 20
	minDisplayNameRunes = 1
	maxDisplayNameRunes = 24
)

var (
	ErrInvalidParticipants = errors.New("invalid_participants")
	ErrInvalidDisplayName  = errors.New("invalid_display_name")
	ErrInvalidSeatOrder    = errors.New("invalid_seat_order")
	ErrInvalidChips        = errors.New("invalid_chips")
	ErrInvalidSettings     = errors.New("invalid_settings")
	ErrInvalidLimit        = errors.New("invalid_limit")
)

type LocalParticipantInput struct {
	DisplayName  string `json:"displayName"`
	SeatOrder    int    `json:"seatOrder"`
	InitialChips int    `json:"initialChips"`
	AddedChips   int    `json:"addedChips"`
	CurrentChips int    `json:"currentChips"`
}

type SaveLocalInput struct {
	Settings     json.RawMessage         `json:"settings"`
	Participants []LocalParticipantInput `json:"participants"`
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

type RoundRow struct {
	SessionID  string
	GameType   string
	RoundNo    int
	ResultJSON json.RawMessage
}

type Round struct {
	GameType   string         `json:"gameType"`
	RoundNo    int            `json:"roundNo"`
	ChipDeltas map[string]int `json:"chipDeltas"`
}

type HistoryItem struct {
	Session      Session       `json:"session"`
	Participants []Participant `json:"participants"`
	Rounds       []Round       `json:"rounds"`
}

type Store interface {
	ResolveUserID(ctx context.Context, authSubject string) (string, error)
	CreateLocalSession(ctx context.Context, hostUserID string, settingsJSON json.RawMessage, participants []LocalParticipantInput) (string, error)
	ListUserSessions(ctx context.Context, userID string, limit int) ([]Session, error)
	ListParticipantsBySessionIDs(ctx context.Context, sessionIDs []string) ([]Participant, error)
	ListRoundsBySessionIDs(ctx context.Context, sessionIDs []string) ([]RoundRow, error)
}

type Service struct {
	store Store
}

func NewService(store Store) *Service {
	return &Service{store: store}
}

func (s *Service) SaveLocalSession(ctx context.Context, authSubject string, in SaveLocalInput) (string, error) {
	settings, err := normalizeSettingsJSON(in.Settings)
	if err != nil {
		return "", err
	}

	participants, err := validateParticipants(in.Participants)
	if err != nil {
		return "", err
	}

	meID, err := s.store.ResolveUserID(ctx, authSubject)
	if err != nil {
		return "", err
	}

	return s.store.CreateLocalSession(ctx, meID, settings, participants)
}

func (s *Service) ListHistory(ctx context.Context, authSubject string, limit int) ([]HistoryItem, error) {
	if limit < MinHistoryLimit || limit > MaxHistoryLimit {
		return nil, ErrInvalidLimit
	}

	meID, err := s.store.ResolveUserID(ctx, authSubject)
	if err != nil {
		return nil, err
	}

	sessions, err := s.store.ListUserSessions(ctx, meID, limit)
	if err != nil {
		return nil, err
	}
	if len(sessions) == 0 {
		return make([]HistoryItem, 0), nil
	}

	sessionIDs := make([]string, 0, len(sessions))
	onlineIDs := make([]string, 0, len(sessions))
	for _, sess := range sessions {
		sessionIDs = append(sessionIDs, sess.ID)
		if sess.Mode == ModeOnline {
			onlineIDs = append(onlineIDs, sess.ID)
		}
	}

	participantRows, err := s.store.ListParticipantsBySessionIDs(ctx, sessionIDs)
	if err != nil {
		return nil, err
	}
	participantsBySession := make(map[string][]Participant, len(sessions))
	for _, p := range participantRows {
		participantsBySession[p.SessionID] = append(participantsBySession[p.SessionID], p)
	}

	roundsBySession := make(map[string][]Round, len(onlineIDs))
	incompleteSessions := make(map[string]bool)
	if len(onlineIDs) > 0 {
		roundRows, err := s.store.ListRoundsBySessionIDs(ctx, onlineIDs)
		if err != nil {
			return nil, err
		}
		for _, row := range roundRows {
			if incompleteSessions[row.SessionID] {
				continue
			}
			deltas, ok := extractChipDeltas(row.ResultJSON)
			if !ok {
				incompleteSessions[row.SessionID] = true
				delete(roundsBySession, row.SessionID)
				continue
			}
			roundsBySession[row.SessionID] = append(roundsBySession[row.SessionID], Round{
				GameType:   row.GameType,
				RoundNo:    row.RoundNo,
				ChipDeltas: deltas,
			})
		}
	}

	items := make([]HistoryItem, 0, len(sessions))
	for _, sess := range sessions {
		sess.Settings = normalizeStoredSettings(sess.Settings)

		participants := participantsBySession[sess.ID]
		if participants == nil {
			participants = make([]Participant, 0)
		}

		var rounds []Round
		if sess.Mode == ModeOnline && !incompleteSessions[sess.ID] {
			rounds = roundsBySession[sess.ID]
		}
		if rounds == nil {
			rounds = make([]Round, 0)
		}

		items = append(items, HistoryItem{
			Session:      sess,
			Participants: participants,
			Rounds:       rounds,
		})
	}
	return items, nil
}

func normalizeSettingsJSON(raw json.RawMessage) (json.RawMessage, error) {
	trimmed := bytes.TrimSpace(raw)
	if len(trimmed) == 0 {
		return json.RawMessage(`{}`), nil
	}
	if !utf8.Valid(trimmed) || trimmed[0] != '{' {
		return nil, ErrInvalidSettings
	}

	var obj map[string]json.RawMessage
	if err := json.Unmarshal(trimmed, &obj); err != nil || obj == nil {
		return nil, ErrInvalidSettings
	}
	if !isPostgresJSONBCompatible(trimmed) {
		return nil, ErrInvalidSettings
	}

	var compact bytes.Buffer
	if err := json.Compact(&compact, trimmed); err != nil {
		return nil, ErrInvalidSettings
	}
	return json.RawMessage(compact.Bytes()), nil
}

func isPostgresJSONBCompatible(raw []byte) bool {
	inString := false
	for i := 0; i < len(raw); i++ {
		c := raw[i]
		if !inString {
			if c == '"' {
				inString = true
			}
			continue
		}
		if c == 0 {
			return false
		}
		if c == '"' {
			inString = false
			continue
		}
		if c != '\\' {
			continue
		}
		if i+1 >= len(raw) {
			return false
		}
		next := raw[i+1]
		if next != 'u' {
			i++
			continue
		}
		r1, ok := parseHex4(raw, i+2)
		if !ok || r1 == 0 {
			return false
		}
		if r1 >= 0xDC00 && r1 <= 0xDFFF {
			return false
		}
		if r1 >= 0xD800 && r1 <= 0xDBFF {
			if i+7 >= len(raw) || raw[i+6] != '\\' || raw[i+7] != 'u' {
				return false
			}
			r2, ok := parseHex4(raw, i+8)
			if !ok || r2 < 0xDC00 || r2 > 0xDFFF {
				return false
			}
			i += 11
			continue
		}
		i += 5
	}
	return !inString
}

func parseHex4(b []byte, start int) (uint16, bool) {
	if start+4 > len(b) {
		return 0, false
	}
	var val uint16
	for i := start; i < start+4; i++ {
		c := b[i]
		var digit uint16
		switch {
		case c >= '0' && c <= '9':
			digit = uint16(c - '0')
		case c >= 'a' && c <= 'f':
			digit = uint16(c-'a') + 10
		case c >= 'A' && c <= 'F':
			digit = uint16(c-'A') + 10
		default:
			return 0, false
		}
		val = (val << 4) | digit
	}
	return val, true
}

func validateParticipants(in []LocalParticipantInput) ([]LocalParticipantInput, error) {
	if len(in) < minParticipants || len(in) > maxParticipants {
		return nil, ErrInvalidParticipants
	}

	normalized := make([]LocalParticipantInput, len(in))
	seenSeats := make(map[int]struct{}, len(in))
	for i, p := range in {
		name := strings.TrimSpace(p.DisplayName)
		runeCount := utf8.RuneCountInString(name)
		if runeCount < minDisplayNameRunes || runeCount > maxDisplayNameRunes || containsControlRune(name) {
			return nil, ErrInvalidDisplayName
		}
		if p.SeatOrder < 0 || p.SeatOrder > math.MaxInt32 {
			return nil, ErrInvalidSeatOrder
		}
		if _, dup := seenSeats[p.SeatOrder]; dup {
			return nil, ErrInvalidSeatOrder
		}
		seenSeats[p.SeatOrder] = struct{}{}

		if p.InitialChips < 0 || p.InitialChips > math.MaxInt32 ||
			p.AddedChips < 0 || p.AddedChips > math.MaxInt32 ||
			p.CurrentChips < math.MinInt32 || p.CurrentChips > math.MaxInt32 {
			return nil, ErrInvalidChips
		}

		normalized[i] = LocalParticipantInput{
			DisplayName:  name,
			SeatOrder:    p.SeatOrder,
			InitialChips: p.InitialChips,
			AddedChips:   p.AddedChips,
			CurrentChips: p.CurrentChips,
		}
	}
	return normalized, nil
}

func extractChipDeltas(raw json.RawMessage) (map[string]int, bool) {
	if len(bytes.TrimSpace(raw)) == 0 {
		return nil, false
	}
	var payload struct {
		ChipDeltas map[string]*int `json:"chipDeltas"`
	}
	if err := json.Unmarshal(raw, &payload); err != nil || payload.ChipDeltas == nil {
		return nil, false
	}
	deltas := make(map[string]int, len(payload.ChipDeltas))
	for k, v := range payload.ChipDeltas {
		if v == nil {
			return nil, false
		}
		deltas[k] = *v
	}
	return deltas, true
}

func containsControlRune(s string) bool {
	for _, r := range s {
		if unicode.IsControl(r) {
			return true
		}
	}
	return false
}
