package friend

import (
	"context"
	"errors"
	"strings"
	"testing"
)

const (
	testMeID       = "11111111-1111-4111-8111-111111111111"
	testPeerID     = "22222222-2222-4222-8222-222222222222"
	testOtherID    = "33333333-3333-4333-8333-333333333333"
	testRelationID = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa"
)

type fakeStore struct {
	meID               string
	resolveErr         error
	resolveCalls       int
	rows               []FriendshipRow
	listErr            error
	lookupResult       LookupResult
	lookupErr          error
	gotLookupCode      string
	betweenIDs         []string
	betweenErrs        []error
	betweenCalls       int
	createID           string
	createErr          error
	createCalls        int
	createdRequesterID string
	createdAddresseeID string
	friendshipByID     Friendship
	findByIDErr        error
	acceptErr          error
	acceptCalls        int
	deleteErr          error
	deleteCalls        int
	deletedUserID      string
	acceptedUserID     string
}

func (f *fakeStore) ResolveUserID(_ context.Context, _ string) (string, error) {
	f.resolveCalls++
	if f.resolveErr != nil {
		return "", f.resolveErr
	}
	return f.meID, nil
}

func (f *fakeStore) ListFriendships(_ context.Context, _ string) ([]FriendshipRow, error) {
	if f.listErr != nil {
		return nil, f.listErr
	}
	return f.rows, nil
}

func (f *fakeStore) FindUserByFriendCode(_ context.Context, code string) (LookupResult, error) {
	f.gotLookupCode = code
	if f.lookupErr != nil {
		return LookupResult{}, f.lookupErr
	}
	return f.lookupResult, nil
}

func (f *fakeStore) FindFriendshipBetween(_ context.Context, _, _ string) (string, error) {
	idx := f.betweenCalls
	f.betweenCalls++
	if idx < len(f.betweenErrs) && f.betweenErrs[idx] != nil {
		return "", f.betweenErrs[idx]
	}
	if idx < len(f.betweenIDs) {
		return f.betweenIDs[idx], nil
	}
	return "", ErrFriendshipNotFound
}

func (f *fakeStore) CreateFriendship(_ context.Context, requesterID, addresseeID string) (string, error) {
	f.createCalls++
	f.createdRequesterID = requesterID
	f.createdAddresseeID = addresseeID
	if f.createErr != nil {
		return "", f.createErr
	}
	return f.createID, nil
}

func (f *fakeStore) FindFriendshipByID(_ context.Context, _ string) (Friendship, error) {
	if f.findByIDErr != nil {
		return Friendship{}, f.findByIDErr
	}
	return f.friendshipByID, nil
}

func (f *fakeStore) AcceptFriendship(_ context.Context, _, addresseeID string) error {
	f.acceptCalls++
	f.acceptedUserID = addresseeID
	return f.acceptErr
}

func (f *fakeStore) DeleteFriendship(_ context.Context, _, userID string) error {
	f.deleteCalls++
	f.deletedUserID = userID
	return f.deleteErr
}

func TestServiceListFriends(t *testing.T) {
	t.Run("maps incoming, outgoing, and accepted directions", func(t *testing.T) {
		store := &fakeStore{
			meID: testMeID,
			rows: []FriendshipRow{
				{
					FriendshipID: "f-accepted",
					RequesterID:  testMeID,
					AddresseeID:  testPeerID,
					Status:       StatusAccepted,
					PeerUserID:   testPeerID,
					DisplayName:  "Alice",
					FriendCode:   "ALIC2345",
				},
				{
					FriendshipID: "f-incoming",
					RequesterID:  testOtherID,
					AddresseeID:  testMeID,
					Status:       StatusPending,
					PeerUserID:   testOtherID,
					DisplayName:  "Bob",
					FriendCode:   "BOB23456",
				},
				{
					FriendshipID: "f-outgoing",
					RequesterID:  testMeID,
					AddresseeID:  testOtherID,
					Status:       StatusPending,
					PeerUserID:   testOtherID,
					DisplayName:  "Carol",
					FriendCode:   "CARO2345",
				},
			},
		}

		items, err := NewService(store).ListFriends(context.Background(), "sub_me")
		if err != nil {
			t.Fatalf("unexpected error: %v", err)
		}
		if len(items) != 3 {
			t.Fatalf("len(items) = %d, want 3", len(items))
		}
		if items[0].Direction != DirectionAccepted || items[1].Direction != DirectionIncoming || items[2].Direction != DirectionOutgoing {
			t.Fatalf("unexpected directions: %+v", items)
		}
	})

	t.Run("returns empty non-nil slice when no rows", func(t *testing.T) {
		items, err := NewService(&fakeStore{meID: testMeID}).ListFriends(context.Background(), "sub_me")
		if err != nil {
			t.Fatalf("unexpected error: %v", err)
		}
		if items == nil || len(items) != 0 {
			t.Fatalf("items = %#v, want empty non-nil slice", items)
		}
	})

	t.Run("propagates ErrUserNotFound when user is missing", func(t *testing.T) {
		_, err := NewService(&fakeStore{resolveErr: ErrUserNotFound}).ListFriends(context.Background(), "sub_missing")
		if !errors.Is(err, ErrUserNotFound) {
			t.Fatalf("err = %v, want ErrUserNotFound", err)
		}
	})
}

func TestServiceLookupByCode(t *testing.T) {
	t.Run("normalizes whitespace and case before lookup and allows 32-rune boundary", func(t *testing.T) {
		maxCode := strings.Repeat("a", 32)
		store := &fakeStore{
			meID: testMeID,
			lookupResult: LookupResult{
				UserID:      testPeerID,
				DisplayName: "Alice",
				FriendCode:  strings.ToUpper(maxCode),
			},
		}

		got, err := NewService(store).LookupByCode(context.Background(), "sub_me", "  "+maxCode+"  ")
		if err != nil {
			t.Fatalf("unexpected error: %v", err)
		}
		if store.gotLookupCode != strings.ToUpper(maxCode) {
			t.Fatalf("lookup code = %q, want %q", store.gotLookupCode, strings.ToUpper(maxCode))
		}
		if got.UserID != testPeerID || got.DisplayName != "Alice" {
			t.Fatalf("unexpected result: %+v", got)
		}
	})

	t.Run("rejects short, overlong, and control-char codes without hitting store", func(t *testing.T) {
		invalidCodes := []string{
			"",
			"   ",
			"abc",
			" a b ",
			"あいう",
			"ABCD\x00",
			"AB\nCD",
			strings.Repeat("A", 33),
		}
		for _, raw := range invalidCodes {
			store := &fakeStore{meID: testMeID}
			_, err := NewService(store).LookupByCode(context.Background(), "sub_me", raw)
			if !errors.Is(err, ErrInvalidFriendCode) {
				t.Fatalf("raw=%q: err = %v, want ErrInvalidFriendCode", raw, err)
			}
			if store.resolveCalls != 0 {
				t.Fatalf("raw=%q: store should not be called on invalid code", raw)
			}
		}
	})

	t.Run("returns ErrFriendCodeNotFound when code does not exist", func(t *testing.T) {
		store := &fakeStore{meID: testMeID, lookupErr: ErrFriendCodeNotFound}
		_, err := NewService(store).LookupByCode(context.Background(), "sub_me", "ZZZZ9999")
		if !errors.Is(err, ErrFriendCodeNotFound) {
			t.Fatalf("err = %v, want ErrFriendCodeNotFound", err)
		}
	})
}

func TestServiceSendRequest(t *testing.T) {
	t.Run("creates new pending friendship with requester and addressee in order", func(t *testing.T) {
		store := &fakeStore{
			meID:         testMeID,
			lookupResult: LookupResult{UserID: testPeerID, DisplayName: "Alice", FriendCode: "ABCD2345"},
			betweenErrs:  []error{ErrFriendshipNotFound},
			createID:     testRelationID,
		}

		res, err := NewService(store).SendRequest(context.Background(), "sub_me", " abcd2345 ")
		if err != nil {
			t.Fatalf("unexpected error: %v", err)
		}
		if !res.Created || res.FriendshipID != testRelationID {
			t.Fatalf("unexpected result: %+v", res)
		}
		if store.gotLookupCode != "ABCD2345" || store.createCalls != 1 {
			t.Fatalf("unexpected store state: code=%q createCalls=%d", store.gotLookupCode, store.createCalls)
		}
		if store.createdRequesterID != testMeID || store.createdAddresseeID != testPeerID {
			t.Fatalf("created pair = (%q, %q), want (%q, %q)", store.createdRequesterID, store.createdAddresseeID, testMeID, testPeerID)
		}
	})

	t.Run("returns existing friendship idempotently without inserting", func(t *testing.T) {
		store := &fakeStore{
			meID:         testMeID,
			lookupResult: LookupResult{UserID: testPeerID, DisplayName: "Alice", FriendCode: "ABCD2345"},
			betweenIDs:   []string{testRelationID},
		}

		res, err := NewService(store).SendRequest(context.Background(), "sub_me", "ABCD2345")
		if err != nil {
			t.Fatalf("unexpected error: %v", err)
		}
		if res.Created || res.FriendshipID != testRelationID {
			t.Fatalf("unexpected result: %+v", res)
		}
		if store.createCalls != 0 {
			t.Fatalf("createCalls = %d, want 0", store.createCalls)
		}
	})

	t.Run("handles 23505 unique violation race idempotently", func(t *testing.T) {
		store := &fakeStore{
			meID:         testMeID,
			lookupResult: LookupResult{UserID: testPeerID, DisplayName: "Alice", FriendCode: "ABCD2345"},
			betweenIDs:   []string{"", testRelationID},
			betweenErrs:  []error{ErrFriendshipNotFound, nil},
			createErr:    ErrFriendshipAlreadyExists,
		}

		res, err := NewService(store).SendRequest(context.Background(), "sub_me", "ABCD2345")
		if err != nil {
			t.Fatalf("unexpected error: %v", err)
		}
		if res.Created || res.FriendshipID != testRelationID {
			t.Fatalf("unexpected result: %+v", res)
		}
		if store.betweenCalls != 2 || store.createCalls != 1 {
			t.Fatalf("betweenCalls=%d createCalls=%d, want 2 and 1", store.betweenCalls, store.createCalls)
		}
	})

	t.Run("returns ErrFriendConflict when row disappears right after 23505", func(t *testing.T) {
		store := &fakeStore{
			meID:         testMeID,
			lookupResult: LookupResult{UserID: testPeerID, DisplayName: "Alice", FriendCode: "ABCD2345"},
			betweenErrs:  []error{ErrFriendshipNotFound, ErrFriendshipNotFound},
			createErr:    ErrFriendshipAlreadyExists,
		}

		_, err := NewService(store).SendRequest(context.Background(), "sub_me", "ABCD2345")
		if !errors.Is(err, ErrFriendConflict) {
			t.Fatalf("err = %v, want ErrFriendConflict", err)
		}
	})

	t.Run("propagates store errors across lookup, create, and re-fetch steps", func(t *testing.T) {
		cases := []struct {
			name    string
			store   *fakeStore
			wantErr error
		}{
			{
				name:    "resolve user error",
				store:   &fakeStore{resolveErr: ErrUserNotFound},
				wantErr: ErrUserNotFound,
			},
			{
				name: "initial between query error",
				store: &fakeStore{
					meID:         testMeID,
					lookupResult: LookupResult{UserID: testPeerID, DisplayName: "Alice", FriendCode: "ABCD2345"},
					betweenErrs:  []error{ErrFriendQuery},
				},
				wantErr: ErrFriendQuery,
			},
			{
				name: "create non-23505 error",
				store: &fakeStore{
					meID:         testMeID,
					lookupResult: LookupResult{UserID: testPeerID, DisplayName: "Alice", FriendCode: "ABCD2345"},
					betweenErrs:  []error{ErrFriendshipNotFound},
					createErr:    ErrFriendCreate,
				},
				wantErr: ErrFriendCreate,
			},
			{
				name: "re-fetch query error after 23505",
				store: &fakeStore{
					meID:         testMeID,
					lookupResult: LookupResult{UserID: testPeerID, DisplayName: "Alice", FriendCode: "ABCD2345"},
					betweenErrs:  []error{ErrFriendshipNotFound, ErrFriendQuery},
					createErr:    ErrFriendshipAlreadyExists,
				},
				wantErr: ErrFriendQuery,
			},
		}
		for _, tc := range cases {
			t.Run(tc.name, func(t *testing.T) {
				_, err := NewService(tc.store).SendRequest(context.Background(), "sub_me", "ABCD2345")
				if !errors.Is(err, tc.wantErr) {
					t.Fatalf("err = %v, want %v", err, tc.wantErr)
				}
			})
		}
	})

	t.Run("rejects adding self", func(t *testing.T) {
		store := &fakeStore{
			meID:         testMeID,
			lookupResult: LookupResult{UserID: testMeID, DisplayName: "Me", FriendCode: "SELF2345"},
		}

		_, err := NewService(store).SendRequest(context.Background(), "sub_me", "SELF2345")
		if !errors.Is(err, ErrCannotAddSelf) {
			t.Fatalf("err = %v, want ErrCannotAddSelf", err)
		}
	})

	t.Run("rejects invalid friend code and missing target", func(t *testing.T) {
		for _, bad := range []string{"ABC", "ABCD\x00", strings.Repeat("Z", 33)} {
			if _, err := NewService(&fakeStore{meID: testMeID}).SendRequest(context.Background(), "sub_me", bad); !errors.Is(err, ErrInvalidFriendCode) {
				t.Fatalf("code=%q: err = %v, want ErrInvalidFriendCode", bad, err)
			}
		}

		store := &fakeStore{meID: testMeID, lookupErr: ErrFriendCodeNotFound}
		if _, err := NewService(store).SendRequest(context.Background(), "sub_me", "NOPE2345"); !errors.Is(err, ErrFriendCodeNotFound) {
			t.Fatalf("missing target err = %v, want ErrFriendCodeNotFound", err)
		}
	})
}

func TestServiceAcceptRequest(t *testing.T) {
	t.Run("accepts pending request for addressee including uppercase uuid", func(t *testing.T) {
		upperID := strings.ToUpper(testRelationID)
		store := &fakeStore{
			meID: testMeID,
			friendshipByID: Friendship{
				ID:          testRelationID,
				RequesterID: testPeerID,
				AddresseeID: testMeID,
				Status:      StatusPending,
			},
		}

		if err := NewService(store).AcceptRequest(context.Background(), "sub_me", upperID); err != nil {
			t.Fatalf("unexpected error: %v", err)
		}
		if store.acceptCalls != 1 || store.acceptedUserID != testMeID {
			t.Fatalf("unexpected accept call: calls=%d user=%q", store.acceptCalls, store.acceptedUserID)
		}
	})

	t.Run("is idempotent when already accepted by addressee", func(t *testing.T) {
		store := &fakeStore{
			meID: testMeID,
			friendshipByID: Friendship{
				ID:          testRelationID,
				RequesterID: testPeerID,
				AddresseeID: testMeID,
				Status:      StatusAccepted,
			},
		}

		if err := NewService(store).AcceptRequest(context.Background(), "sub_me", testRelationID); err != nil {
			t.Fatalf("unexpected error: %v", err)
		}
		if store.acceptCalls != 0 {
			t.Fatalf("acceptCalls = %d, want 0", store.acceptCalls)
		}
	})

	t.Run("rejects requester and third party with ErrForbidden", func(t *testing.T) {
		cases := []Friendship{
			{ID: testRelationID, RequesterID: testMeID, AddresseeID: testPeerID, Status: StatusPending},
			{ID: testRelationID, RequesterID: testPeerID, AddresseeID: testOtherID, Status: StatusPending},
			{ID: testRelationID, RequesterID: testMeID, AddresseeID: testPeerID, Status: StatusAccepted},
		}
		for _, f := range cases {
			store := &fakeStore{meID: testMeID, friendshipByID: f}
			if err := NewService(store).AcceptRequest(context.Background(), "sub_me", testRelationID); !errors.Is(err, ErrForbidden) {
				t.Fatalf("friendship=%+v: err = %v, want ErrForbidden", f, err)
			}
		}
	})

	t.Run("rejects invalid uuid and not found", func(t *testing.T) {
		invalidIDs := []string{
			"",
			"not-a-uuid",
			"11111111-1111-1111-1111-11111111111g",
			"111111111-111-1111-1111-111111111111",
			"11111111_1111_1111_1111_111111111111",
			" " + testRelationID,
		}
		for _, id := range invalidIDs {
			store := &fakeStore{meID: testMeID}
			if err := NewService(store).AcceptRequest(context.Background(), "sub_me", id); !errors.Is(err, ErrInvalidFriendshipID) {
				t.Fatalf("id=%q: err = %v, want ErrInvalidFriendshipID", id, err)
			}
			if store.resolveCalls != 0 {
				t.Fatalf("id=%q: store should not be called on invalid uuid", id)
			}
		}

		store := &fakeStore{meID: testMeID, findByIDErr: ErrFriendshipNotFound}
		if err := NewService(store).AcceptRequest(context.Background(), "sub_me", testRelationID); !errors.Is(err, ErrFriendshipNotFound) {
			t.Fatalf("err = %v, want ErrFriendshipNotFound", err)
		}
	})
}

func TestServiceDeleteFriendship(t *testing.T) {
	t.Run("allows requester and addressee to delete", func(t *testing.T) {
		cases := []Friendship{
			{ID: testRelationID, RequesterID: testMeID, AddresseeID: testPeerID, Status: StatusPending},
			{ID: testRelationID, RequesterID: testPeerID, AddresseeID: testMeID, Status: StatusAccepted},
		}
		for _, f := range cases {
			store := &fakeStore{meID: testMeID, friendshipByID: f}
			if err := NewService(store).DeleteFriendship(context.Background(), "sub_me", testRelationID); err != nil {
				t.Fatalf("friendship=%+v: unexpected error: %v", f, err)
			}
			if store.deleteCalls != 1 || store.deletedUserID != testMeID {
				t.Fatalf("unexpected delete call: calls=%d user=%q", store.deleteCalls, store.deletedUserID)
			}
		}
	})

	t.Run("rejects third party, invalid uuid, and missing friendship", func(t *testing.T) {
		store := &fakeStore{
			meID: testMeID,
			friendshipByID: Friendship{
				ID:          testRelationID,
				RequesterID: testPeerID,
				AddresseeID: testOtherID,
				Status:      StatusAccepted,
			},
		}
		if err := NewService(store).DeleteFriendship(context.Background(), "sub_me", testRelationID); !errors.Is(err, ErrForbidden) {
			t.Fatalf("err = %v, want ErrForbidden", err)
		}

		if err := NewService(&fakeStore{meID: testMeID}).DeleteFriendship(context.Background(), "sub_me", "bad-id"); !errors.Is(err, ErrInvalidFriendshipID) {
			t.Fatalf("err = %v, want ErrInvalidFriendshipID", err)
		}

		missing := &fakeStore{meID: testMeID, findByIDErr: ErrFriendshipNotFound}
		if err := NewService(missing).DeleteFriendship(context.Background(), "sub_me", testRelationID); !errors.Is(err, ErrFriendshipNotFound) {
			t.Fatalf("err = %v, want ErrFriendshipNotFound", err)
		}
	})
}
