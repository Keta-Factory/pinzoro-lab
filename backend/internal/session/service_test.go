package session

import (
	"context"
	"encoding/json"
	"errors"
	"math"
	"strings"
	"testing"
	"time"
)

const (
	testMeID       = "11111111-1111-4111-8111-111111111111"
	testSession1ID = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa"
	testSession2ID = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb"
	testSession3ID = "cccccccc-cccc-4ccc-8ccc-cccccccccccc"
	testPart1ID    = "dddddddd-dddd-4ddd-8ddd-dddddddddddd"
	testPart2ID    = "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee"
)

type fakeStore struct {
	meID                  string
	resolveErr            error
	resolveCalls          int
	createdID             string
	createErr             error
	createCalls           int
	gotHostUserID         string
	gotSettings           json.RawMessage
	gotParticipants       []LocalParticipantInput
	sessions              []Session
	listSessionsErr       error
	gotLimit              int
	participants          []Participant
	listParticipantsErr   error
	participantCalls      int
	gotParticipantSessIDs []string
	rounds                []RoundRow
	listRoundsErr         error
	roundCalls            int
	gotRoundSessIDs       []string
}

func (f *fakeStore) ResolveUserID(_ context.Context, _ string) (string, error) {
	f.resolveCalls++
	if f.resolveErr != nil {
		return "", f.resolveErr
	}
	return f.meID, nil
}

func (f *fakeStore) CreateLocalSession(
	_ context.Context,
	hostUserID string,
	settingsJSON json.RawMessage,
	participants []LocalParticipantInput,
) (string, error) {
	f.createCalls++
	f.gotHostUserID = hostUserID
	f.gotSettings = settingsJSON
	f.gotParticipants = participants
	if f.createErr != nil {
		return "", f.createErr
	}
	return f.createdID, nil
}

func (f *fakeStore) ListUserSessions(_ context.Context, _ string, limit int) ([]Session, error) {
	f.gotLimit = limit
	if f.listSessionsErr != nil {
		return nil, f.listSessionsErr
	}
	return f.sessions, nil
}

func (f *fakeStore) ListParticipantsBySessionIDs(_ context.Context, sessionIDs []string) ([]Participant, error) {
	f.participantCalls++
	f.gotParticipantSessIDs = append([]string(nil), sessionIDs...)
	if f.listParticipantsErr != nil {
		return nil, f.listParticipantsErr
	}
	return f.participants, nil
}

func (f *fakeStore) ListRoundsBySessionIDs(_ context.Context, sessionIDs []string) ([]RoundRow, error) {
	f.roundCalls++
	f.gotRoundSessIDs = append([]string(nil), sessionIDs...)
	if f.listRoundsErr != nil {
		return nil, f.listRoundsErr
	}
	return f.rounds, nil
}

func TestServiceSaveLocalSession(t *testing.T) {
	t.Run("saves single participant with trimmed name, defaulted settings, and negative currentChips", func(t *testing.T) {
		store := &fakeStore{meID: testMeID, createdID: testSession1ID}
		id, err := NewService(store).SaveLocalSession(context.Background(), "sub_me", SaveLocalInput{
			Participants: []LocalParticipantInput{
				{
					DisplayName:  "  " + strings.Repeat("あ", 24) + "  ",
					SeatOrder:    0,
					InitialChips: 0,
					AddedChips:   0,
					CurrentChips: -500,
				},
			},
		})
		if err != nil {
			t.Fatalf("unexpected error: %v", err)
		}
		if id != testSession1ID {
			t.Fatalf("id = %q, want %q", id, testSession1ID)
		}
		if store.gotHostUserID != testMeID || string(store.gotSettings) != `{}` {
			t.Fatalf("host=%q settings=%s, want %q and {}", store.gotHostUserID, string(store.gotSettings), testMeID)
		}
		if len(store.gotParticipants) != 1 || store.gotParticipants[0].DisplayName != strings.Repeat("あ", 24) || store.gotParticipants[0].CurrentChips != -500 {
			t.Fatalf("unexpected normalized participants: %+v", store.gotParticipants)
		}
	})

	t.Run("allows 20 participants boundary and compacts json object settings", func(t *testing.T) {
		participants := make([]LocalParticipantInput, 20)
		for i := range participants {
			participants[i] = LocalParticipantInput{
				DisplayName:  "P",
				SeatOrder:    i,
				InitialChips: 1000,
				AddedChips:   100,
				CurrentChips: 1100,
			}
		}
		store := &fakeStore{meID: testMeID, createdID: testSession1ID}
		_, err := NewService(store).SaveLocalSession(context.Background(), "sub_me", SaveLocalInput{
			Settings:     json.RawMessage(` { "gameType": "chinchiro", "baseBet": 100 } `),
			Participants: participants,
		})
		if err != nil {
			t.Fatalf("unexpected error: %v", err)
		}
		if string(store.gotSettings) != `{"gameType":"chinchiro","baseBet":100}` {
			t.Fatalf("settings = %s", string(store.gotSettings))
		}
		if len(store.gotParticipants) != 20 {
			t.Fatalf("len(participants) = %d, want 20", len(store.gotParticipants))
		}
	})

	t.Run("rejects invalid participant counts without hitting store", func(t *testing.T) {
		tooMany := make([]LocalParticipantInput, 21)
		for i := range tooMany {
			tooMany[i] = LocalParticipantInput{DisplayName: "P", SeatOrder: i}
		}
		for _, tc := range []struct {
			name string
			list []LocalParticipantInput
		}{
			{"nil", nil},
			{"empty", []LocalParticipantInput{}},
			{"21 items", tooMany},
		} {
			t.Run(tc.name, func(t *testing.T) {
				store := &fakeStore{meID: testMeID}
				_, err := NewService(store).SaveLocalSession(context.Background(), "sub_me", SaveLocalInput{
					Participants: tc.list,
				})
				if !errors.Is(err, ErrInvalidParticipants) {
					t.Fatalf("err = %v, want ErrInvalidParticipants", err)
				}
				if store.resolveCalls != 0 || store.createCalls != 0 {
					t.Fatal("store should not be called on invalid input")
				}
			})
		}
	})

	t.Run("rejects invalid display names without hitting store", func(t *testing.T) {
		for _, name := range []string{"", "   ", strings.Repeat("あ", 25), "A\x00B", "A\nB"} {
			store := &fakeStore{meID: testMeID}
			_, err := NewService(store).SaveLocalSession(context.Background(), "sub_me", SaveLocalInput{
				Participants: []LocalParticipantInput{{DisplayName: name, SeatOrder: 0}},
			})
			if !errors.Is(err, ErrInvalidDisplayName) {
				t.Fatalf("name=%q: err = %v, want ErrInvalidDisplayName", name, err)
			}
			if store.resolveCalls != 0 {
				t.Fatalf("name=%q: store should not be called", name)
			}
		}
	})

	t.Run("rejects negative, duplicate, and overflowing seat orders without hitting store", func(t *testing.T) {
		cases := []struct {
			name string
			list []LocalParticipantInput
		}{
			{"negative", []LocalParticipantInput{{DisplayName: "A", SeatOrder: -1}}},
			{"overflow", []LocalParticipantInput{{DisplayName: "A", SeatOrder: math.MaxInt32 + 1}}},
			{"duplicate", []LocalParticipantInput{
				{DisplayName: "A", SeatOrder: 1},
				{DisplayName: "B", SeatOrder: 1},
			}},
		}
		for _, tc := range cases {
			t.Run(tc.name, func(t *testing.T) {
				store := &fakeStore{meID: testMeID}
				_, err := NewService(store).SaveLocalSession(context.Background(), "sub_me", SaveLocalInput{
					Participants: tc.list,
				})
				if !errors.Is(err, ErrInvalidSeatOrder) {
					t.Fatalf("err = %v, want ErrInvalidSeatOrder", err)
				}
				if store.resolveCalls != 0 {
					t.Fatal("store should not be called")
				}
			})
		}
	})

	t.Run("rejects negative initial or added chips and int32 overflow", func(t *testing.T) {
		cases := []struct {
			name string
			p    LocalParticipantInput
		}{
			{"negative initial", LocalParticipantInput{DisplayName: "A", SeatOrder: 0, InitialChips: -1}},
			{"negative added", LocalParticipantInput{DisplayName: "A", SeatOrder: 0, AddedChips: -1}},
			{"overflow initial", LocalParticipantInput{DisplayName: "A", SeatOrder: 0, InitialChips: math.MaxInt32 + 1}},
			{"overflow added", LocalParticipantInput{DisplayName: "A", SeatOrder: 0, AddedChips: math.MaxInt32 + 1}},
			{"overflow current max", LocalParticipantInput{DisplayName: "A", SeatOrder: 0, CurrentChips: math.MaxInt32 + 1}},
			{"overflow current min", LocalParticipantInput{DisplayName: "A", SeatOrder: 0, CurrentChips: math.MinInt32 - 1}},
		}
		for _, tc := range cases {
			t.Run(tc.name, func(t *testing.T) {
				store := &fakeStore{meID: testMeID}
				_, err := NewService(store).SaveLocalSession(context.Background(), "sub_me", SaveLocalInput{
					Participants: []LocalParticipantInput{tc.p},
				})
				if !errors.Is(err, ErrInvalidChips) {
					t.Fatalf("err = %v, want ErrInvalidChips", err)
				}
				if store.resolveCalls != 0 {
					t.Fatal("store should not be called")
				}
			})
		}
	})

	t.Run("rejects non-object, invalid, and postgres jsonb-incompatible settings", func(t *testing.T) {
		badSettings := [][]byte{
			[]byte(`null`),
			[]byte(`[]`),
			[]byte(`[1,2]`),
			[]byte(`"str"`),
			[]byte(`123`),
			[]byte(`true`),
			[]byte(`{bad`),
			[]byte(`{"note":"\u0000"}`),
			[]byte(`{"\u0000":"x"}`),
			[]byte(`{"nested":{"k":"\u0000"}}`),
			[]byte(`{"note":"\ud800"}`),
			[]byte(`{"note":"\udc00"}`),
			[]byte(`{"note":"\ud800abc"}`),
			{'{', '"', 'a', '"', ':', '"', 0xff, '"', '}'},
		}
		for _, raw := range badSettings {
			store := &fakeStore{meID: testMeID}
			_, err := NewService(store).SaveLocalSession(context.Background(), "sub_me", SaveLocalInput{
				Settings:     json.RawMessage(raw),
				Participants: []LocalParticipantInput{{DisplayName: "A", SeatOrder: 0}},
			})
			if !errors.Is(err, ErrInvalidSettings) {
				t.Fatalf("settings=%q: err = %v, want ErrInvalidSettings", string(raw), err)
			}
			if store.resolveCalls != 0 {
				t.Fatalf("settings=%q: store should not be called", string(raw))
			}
		}
	})

	t.Run("accepts valid surrogate pairs and escaped backslashes in settings", func(t *testing.T) {
		for _, raw := range []string{`{"emoji":"\ud83d\ude00"}`, `{"literal":"\\u0000"}`} {
			store := &fakeStore{meID: testMeID, createdID: testSession1ID}
			if _, err := NewService(store).SaveLocalSession(context.Background(), "sub_me", SaveLocalInput{
				Settings:     json.RawMessage(raw),
				Participants: []LocalParticipantInput{{DisplayName: "A", SeatOrder: 0}},
			}); err != nil {
				t.Fatalf("settings=%s: unexpected error: %v", raw, err)
			}
		}
	})

	t.Run("propagates resolve and create errors", func(t *testing.T) {
		validIn := SaveLocalInput{
			Participants: []LocalParticipantInput{{DisplayName: "A", SeatOrder: 0}},
		}
		if _, err := NewService(&fakeStore{resolveErr: ErrUserNotFound}).SaveLocalSession(context.Background(), "sub", validIn); !errors.Is(err, ErrUserNotFound) {
			t.Fatalf("err = %v, want ErrUserNotFound", err)
		}
		if _, err := NewService(&fakeStore{meID: testMeID, createErr: ErrSessionCreate}).SaveLocalSession(context.Background(), "sub", validIn); !errors.Is(err, ErrSessionCreate) {
			t.Fatalf("err = %v, want ErrSessionCreate", err)
		}
	})
}

func TestServiceListHistory(t *testing.T) {
	t.Run("returns empty non-nil slice when user has no sessions without querying children", func(t *testing.T) {
		store := &fakeStore{meID: testMeID}
		items, err := NewService(store).ListHistory(context.Background(), "sub_me", DefaultHistoryLimit)
		if err != nil {
			t.Fatalf("unexpected error: %v", err)
		}
		if items == nil || len(items) != 0 {
			t.Fatalf("items = %#v, want empty non-nil slice", items)
		}
		if store.participantCalls != 0 || store.roundCalls != 0 {
			t.Fatalf("participantCalls=%d roundCalls=%d, want 0/0", store.participantCalls, store.roundCalls)
		}
	})

	t.Run("aggregates online and local sessions in batch without N+1", func(t *testing.T) {
		now := time.Date(2026, 12, 27, 9, 0, 0, 0, time.UTC)
		invite := "ABC123"
		me := testMeID

		store := &fakeStore{
			meID: testMeID,
			sessions: []Session{
				{
					ID:         testSession1ID,
					Mode:       ModeOnline,
					Status:     "finished",
					InviteCode: &invite,
					HostUserID: testMeID,
					Settings:   json.RawMessage(`{"gameType":"chinchiro"}`),
					CreatedAt:  now,
					EndedAt:    &now,
				},
				{
					ID:         testSession2ID,
					Mode:       ModeLocal,
					Status:     "finished",
					InviteCode: nil,
					HostUserID: testMeID,
					Settings:   json.RawMessage(`{broken`),
					CreatedAt:  now.Add(-time.Hour),
					EndedAt:    &now,
				},
				{
					ID:         testSession3ID,
					Mode:       ModeOnline,
					Status:     "playing",
					InviteCode: &invite,
					HostUserID: testMeID,
					Settings:   json.RawMessage(`{}`),
					CreatedAt:  now.Add(-2 * time.Hour),
					EndedAt:    nil,
				},
			},
			participants: []Participant{
				{ID: testPart1ID, SessionID: testSession1ID, UserID: &me, DisplayName: "Me", SeatOrder: 0, InitialChips: 1000, CurrentChips: 1200},
				{ID: testPart2ID, SessionID: testSession1ID, UserID: nil, DisplayName: "Guest", SeatOrder: 1, InitialChips: 1000, CurrentChips: 800},
				{ID: "p-local", SessionID: testSession2ID, UserID: &me, DisplayName: "Me", SeatOrder: 0, InitialChips: 500, CurrentChips: 500},
			},
			rounds: []RoundRow{
				{
					SessionID:  testSession1ID,
					GameType:   "chinchiro",
					RoundNo:    1,
					ResultJSON: json.RawMessage(`{"chipDeltas":{"` + testPart1ID + `":200,"` + testPart2ID + `":-200}}`),
				},
				{
					SessionID:  testSession1ID,
					GameType:   "blackjack",
					RoundNo:    2,
					ResultJSON: json.RawMessage(`{"chipDeltas":{}}`),
				},
			},
		}

		items, err := NewService(store).ListHistory(context.Background(), "sub_me", 50)
		if err != nil {
			t.Fatalf("unexpected error: %v", err)
		}
		if store.gotLimit != 50 {
			t.Fatalf("limit = %d, want 50", store.gotLimit)
		}
		if store.participantCalls != 1 || len(store.gotParticipantSessIDs) != 3 {
			t.Fatalf("participants batch calls=%d ids=%v", store.participantCalls, store.gotParticipantSessIDs)
		}
		if store.roundCalls != 1 || len(store.gotRoundSessIDs) != 2 || store.gotRoundSessIDs[0] != testSession1ID || store.gotRoundSessIDs[1] != testSession3ID {
			t.Fatalf("rounds batch calls=%d ids=%v, want only online sessions", store.roundCalls, store.gotRoundSessIDs)
		}
		if len(items) != 3 {
			t.Fatalf("len(items) = %d, want 3", len(items))
		}

		onlineWithRounds := items[0]
		if len(onlineWithRounds.Participants) != 2 || len(onlineWithRounds.Rounds) != 2 {
			t.Fatalf("unexpected online item: %+v", onlineWithRounds)
		}
		if onlineWithRounds.Rounds[0].ChipDeltas[testPart1ID] != 200 || onlineWithRounds.Rounds[0].ChipDeltas[testPart2ID] != -200 {
			t.Fatalf("unexpected chipDeltas: %+v", onlineWithRounds.Rounds[0].ChipDeltas)
		}
		if onlineWithRounds.Rounds[1].ChipDeltas == nil || len(onlineWithRounds.Rounds[1].ChipDeltas) != 0 {
			t.Fatalf("expected non-nil empty chipDeltas map, got %#v", onlineWithRounds.Rounds[1].ChipDeltas)
		}

		localItem := items[1]
		if string(localItem.Session.Settings) != `{}` {
			t.Fatalf("local settings = %s, want {}", string(localItem.Session.Settings))
		}
		if localItem.Rounds == nil || len(localItem.Rounds) != 0 {
			t.Fatalf("local rounds = %#v, want empty non-nil slice", localItem.Rounds)
		}

		onlineNoRounds := items[2]
		if onlineNoRounds.Participants == nil || len(onlineNoRounds.Participants) != 0 {
			t.Fatalf("onlineNoRounds participants = %#v, want empty non-nil slice", onlineNoRounds.Participants)
		}
		if onlineNoRounds.Rounds == nil || len(onlineNoRounds.Rounds) != 0 {
			t.Fatalf("onlineNoRounds rounds = %#v, want empty non-nil slice", onlineNoRounds.Rounds)
		}
	})

	t.Run("returns empty rounds when an online session has any malformed round result_json", func(t *testing.T) {
		malformedPayloads := []string{
			`{}`,
			`{"chipDeltas":null}`,
			`{"chipDeltas":{"` + testPart1ID + `":null}}`,
			`{"chipDeltas":{"` + testPart1ID + `":"bad"}}`,
			`{broken`,
		}
		for _, bad := range malformedPayloads {
			store := &fakeStore{
				meID: testMeID,
				sessions: []Session{
					{ID: testSession1ID, Mode: ModeOnline, Status: "finished", HostUserID: testMeID},
					{ID: testSession3ID, Mode: ModeOnline, Status: "finished", HostUserID: testMeID},
				},
				rounds: []RoundRow{
					{SessionID: testSession1ID, GameType: "chinchiro", RoundNo: 1, ResultJSON: json.RawMessage(`{"chipDeltas":{"` + testPart1ID + `":100}}`)},
					{SessionID: testSession1ID, GameType: "chinchiro", RoundNo: 2, ResultJSON: json.RawMessage(bad)},
					{SessionID: testSession3ID, GameType: "chinchiro", RoundNo: 1, ResultJSON: json.RawMessage(`{"chipDeltas":{"` + testPart1ID + `":50}}`)},
				},
			}
			items, err := NewService(store).ListHistory(context.Background(), "sub_me", DefaultHistoryLimit)
			if err != nil {
				t.Fatalf("bad=%s: unexpected error: %v", bad, err)
			}
			if items[0].Rounds == nil || len(items[0].Rounds) != 0 {
				t.Fatalf("bad=%s: incomplete session rounds = %#v, want []", bad, items[0].Rounds)
			}
			if len(items[1].Rounds) != 1 || items[1].Rounds[0].ChipDeltas[testPart1ID] != 50 {
				t.Fatalf("bad=%s: unaffected session rounds = %#v", bad, items[1].Rounds)
			}
		}
	})

	t.Run("skips round query when all sessions are local", func(t *testing.T) {
		store := &fakeStore{
			meID: testMeID,
			sessions: []Session{
				{ID: testSession2ID, Mode: ModeLocal, Status: "finished", HostUserID: testMeID},
			},
		}
		items, err := NewService(store).ListHistory(context.Background(), "sub_me", 1)
		if err != nil {
			t.Fatalf("unexpected error: %v", err)
		}
		if store.roundCalls != 0 || len(items) != 1 || items[0].Rounds == nil {
			t.Fatalf("roundCalls=%d items=%+v", store.roundCalls, items)
		}
	})

	t.Run("rejects out-of-range limits without hitting store", func(t *testing.T) {
		for _, limit := range []int{-10, 0, 51, 100} {
			store := &fakeStore{meID: testMeID}
			_, err := NewService(store).ListHistory(context.Background(), "sub_me", limit)
			if !errors.Is(err, ErrInvalidLimit) {
				t.Fatalf("limit=%d: err = %v, want ErrInvalidLimit", limit, err)
			}
			if store.resolveCalls != 0 {
				t.Fatalf("limit=%d: store should not be called", limit)
			}
		}
	})

	t.Run("propagates store errors across all query stages", func(t *testing.T) {
		cases := []struct {
			name    string
			store   *fakeStore
			wantErr error
		}{
			{"resolve", &fakeStore{resolveErr: ErrUserNotFound}, ErrUserNotFound},
			{"sessions", &fakeStore{meID: testMeID, listSessionsErr: ErrSessionQuery}, ErrSessionQuery},
			{
				"participants",
				&fakeStore{
					meID:                testMeID,
					sessions:            []Session{{ID: testSession1ID, Mode: ModeOnline}},
					listParticipantsErr: ErrSessionQuery,
				},
				ErrSessionQuery,
			},
			{
				"rounds",
				&fakeStore{
					meID:          testMeID,
					sessions:      []Session{{ID: testSession1ID, Mode: ModeOnline}},
					listRoundsErr: ErrSessionQuery,
				},
				ErrSessionQuery,
			},
		}
		for _, tc := range cases {
			t.Run(tc.name, func(t *testing.T) {
				_, err := NewService(tc.store).ListHistory(context.Background(), "sub_me", DefaultHistoryLimit)
				if !errors.Is(err, tc.wantErr) {
					t.Fatalf("err = %v, want %v", err, tc.wantErr)
				}
			})
		}
	})
}
