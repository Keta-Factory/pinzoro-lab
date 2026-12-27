package friend

import (
	"context"
	"errors"
	"strings"
	"unicode"
	"unicode/utf8"
)

const (
	DirectionIncoming = "incoming"
	DirectionOutgoing = "outgoing"
	DirectionAccepted = "accepted"

	minFriendCodeLen = 4
	maxFriendCodeLen = 32
)

var (
	ErrCannotAddSelf       = errors.New("cannot_add_self")
	ErrForbidden           = errors.New("forbidden")
	ErrInvalidFriendCode   = errors.New("invalid_friend_code")
	ErrInvalidFriendshipID = errors.New("invalid_friendship_id")
	ErrFriendConflict      = errors.New("friend_conflict")
)

type FriendItem struct {
	FriendshipID string `json:"friendshipId"`
	PeerUserID   string `json:"peerUserId"`
	DisplayName  string `json:"displayName"`
	FriendCode   string `json:"friendCode"`
	Status       string `json:"status"`
	Direction    string `json:"direction"`
}

type Store interface {
	ResolveUserID(ctx context.Context, authSubject string) (string, error)
	ListFriendships(ctx context.Context, userID string) ([]FriendshipRow, error)
	FindUserByFriendCode(ctx context.Context, code string) (LookupResult, error)
	FindFriendshipBetween(ctx context.Context, userA, userB string) (string, error)
	CreateFriendship(ctx context.Context, requesterID, addresseeID string) (string, error)
	FindFriendshipByID(ctx context.Context, friendshipID string) (Friendship, error)
	AcceptFriendship(ctx context.Context, friendshipID, addresseeID string) error
	DeleteFriendship(ctx context.Context, friendshipID, userID string) error
}

type SendRequestResult struct {
	FriendshipID string
	Created      bool
}

type Service struct {
	store Store
}

func NewService(store Store) *Service {
	return &Service{store: store}
}

func (s *Service) ListFriends(ctx context.Context, authSubject string) ([]FriendItem, error) {
	meID, err := s.store.ResolveUserID(ctx, authSubject)
	if err != nil {
		return nil, err
	}

	rows, err := s.store.ListFriendships(ctx, meID)
	if err != nil {
		return nil, err
	}

	items := make([]FriendItem, 0, len(rows))
	for _, row := range rows {
		direction := DirectionOutgoing
		if row.Status == StatusAccepted {
			direction = DirectionAccepted
		} else if row.AddresseeID == meID {
			direction = DirectionIncoming
		}
		items = append(items, FriendItem{
			FriendshipID: row.FriendshipID,
			PeerUserID:   row.PeerUserID,
			DisplayName:  row.DisplayName,
			FriendCode:   row.FriendCode,
			Status:       row.Status,
			Direction:    direction,
		})
	}
	return items, nil
}

func (s *Service) LookupByCode(ctx context.Context, authSubject, rawCode string) (LookupResult, error) {
	code, err := normalizeFriendCode(rawCode)
	if err != nil {
		return LookupResult{}, err
	}

	if _, err := s.store.ResolveUserID(ctx, authSubject); err != nil {
		return LookupResult{}, err
	}

	return s.store.FindUserByFriendCode(ctx, code)
}

func (s *Service) SendRequest(ctx context.Context, authSubject, rawCode string) (SendRequestResult, error) {
	code, err := normalizeFriendCode(rawCode)
	if err != nil {
		return SendRequestResult{}, err
	}

	meID, err := s.store.ResolveUserID(ctx, authSubject)
	if err != nil {
		return SendRequestResult{}, err
	}

	target, err := s.store.FindUserByFriendCode(ctx, code)
	if err != nil {
		return SendRequestResult{}, err
	}
	if target.UserID == meID {
		return SendRequestResult{}, ErrCannotAddSelf
	}

	existingID, err := s.store.FindFriendshipBetween(ctx, meID, target.UserID)
	if err == nil {
		return SendRequestResult{FriendshipID: existingID, Created: false}, nil
	}
	if !errors.Is(err, ErrFriendshipNotFound) {
		return SendRequestResult{}, err
	}

	createdID, err := s.store.CreateFriendship(ctx, meID, target.UserID)
	if err == nil {
		return SendRequestResult{FriendshipID: createdID, Created: true}, nil
	}
	if !errors.Is(err, ErrFriendshipAlreadyExists) {
		return SendRequestResult{}, err
	}

	existingID, err = s.store.FindFriendshipBetween(ctx, meID, target.UserID)
	if err != nil {
		if errors.Is(err, ErrFriendshipNotFound) {
			return SendRequestResult{}, ErrFriendConflict
		}
		return SendRequestResult{}, err
	}
	return SendRequestResult{FriendshipID: existingID, Created: false}, nil
}

func (s *Service) AcceptRequest(ctx context.Context, authSubject, friendshipID string) error {
	if !isValidUUID(friendshipID) {
		return ErrInvalidFriendshipID
	}

	meID, err := s.store.ResolveUserID(ctx, authSubject)
	if err != nil {
		return err
	}

	f, err := s.store.FindFriendshipByID(ctx, friendshipID)
	if err != nil {
		return err
	}
	if f.AddresseeID != meID {
		return ErrForbidden
	}
	if f.Status == StatusAccepted {
		return nil
	}

	return s.store.AcceptFriendship(ctx, friendshipID, meID)
}

func (s *Service) DeleteFriendship(ctx context.Context, authSubject, friendshipID string) error {
	if !isValidUUID(friendshipID) {
		return ErrInvalidFriendshipID
	}

	meID, err := s.store.ResolveUserID(ctx, authSubject)
	if err != nil {
		return err
	}

	f, err := s.store.FindFriendshipByID(ctx, friendshipID)
	if err != nil {
		return err
	}
	if f.RequesterID != meID && f.AddresseeID != meID {
		return ErrForbidden
	}

	return s.store.DeleteFriendship(ctx, friendshipID, meID)
}

func normalizeFriendCode(raw string) (string, error) {
	normalized := strings.ToUpper(strings.TrimSpace(raw))
	runeCount := utf8.RuneCountInString(normalized)
	if runeCount < minFriendCodeLen || runeCount > maxFriendCodeLen || containsControlRune(normalized) {
		return "", ErrInvalidFriendCode
	}
	return normalized, nil
}

func containsControlRune(s string) bool {
	for _, r := range s {
		if unicode.IsControl(r) {
			return true
		}
	}
	return false
}

func isValidUUID(s string) bool {
	if len(s) != 36 {
		return false
	}
	for i := 0; i < len(s); i++ {
		c := s[i]
		if i == 8 || i == 13 || i == 18 || i == 23 {
			if c != '-' {
				return false
			}
			continue
		}
		if !isHexChar(c) {
			return false
		}
	}
	return true
}

func isHexChar(c byte) bool {
	return (c >= '0' && c <= '9') || (c >= 'a' && c <= 'f') || (c >= 'A' && c <= 'F')
}
