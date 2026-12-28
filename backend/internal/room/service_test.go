package room

import (
	"context"
	"encoding/json"
	"errors"
	"math"
	"reflect"
	"testing"
	"time"
)

const (
	testHostID    = "11111111-1111-4111-8111-111111111111"
	testMemberID  = "22222222-2222-4222-8222-222222222222"
	testOtherID   = "33333333-3333-4333-8333-333333333333"
	testSessionID = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa"
	testPart1ID   = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb"
	testPart2ID   = "cccccccc-cccc-4ccc-8ccc-cccccccccccc"
)

type notifyEvent struct {
	sessionID string
	reason    string
}

type fakeNotifier struct {
	events []notifyEvent
	onCall func(sessionID, reason string)
}

func (n *fakeNotifier) NotifyRoomUpdated(_ context.Context, sessionID, reason string) {
	n.events = append(n.events, notifyEvent{sessionID: sessionID, reason: reason})
	if n.onCall != nil {
		n.onCall(sessionID, reason)
	}
}

type fakeStore struct {
	user           UserInfo
	resolveErr     error
	resolveCalls   int
	createdSession      Session
	createErr           error
	gotHost             UserInfo
	gotCustomInviteCode string
	gotInitChips        int
	gotSettings         json.RawMessage

	joinRes     JoinRoomResult
	joinErr     error
	gotJoinCode string
	onJoin      func()

	foundSession  Session
	findErr       error
	participants  []Participant
	listPartErr   error
	roundCount    int
	lastRound     *LastRoundSummary
	roundErr      error
	roundSumCalls int

	updatedSession Session
	updateErr      error
	gotUpdateID    string
	gotUpdateHost  string
	gotUpdatePatch UpdateRoomInput
	onUpdate       func()

	addedParticipant Participant
	addChipsErr      error
	gotAddSessionID  string
	gotAddPartID     string
	gotAddCallerID   string
	gotAddAmount     int
	onAddChips       func()

	settleRes         SettleRoundResult
	settleErr         error
	gotSettleSessID   string
	gotSettleCallerID string
	gotSettleIn       SettleRoundInput
	onSettle          func()
}

func (f *fakeStore) ResolveUser(_ context.Context, _ string) (UserInfo, error) {
	f.resolveCalls++
	if f.resolveErr != nil {
		return UserInfo{}, f.resolveErr
	}
	return f.user, nil
}

func (f *fakeStore) CreateOnlineRoom(_ context.Context, host UserInfo, customInviteCode string, initialChips int, settingsJSON json.RawMessage) (Session, error) {
	f.gotHost = host
	f.gotCustomInviteCode = customInviteCode
	f.gotInitChips = initialChips
	f.gotSettings = append(json.RawMessage(nil), settingsJSON...)
	if f.createErr != nil {
		return Session{}, f.createErr
	}
	return f.createdSession, nil
}

func (f *fakeStore) JoinByInviteCode(_ context.Context, user UserInfo, inviteCode string) (JoinRoomResult, error) {
	f.gotHost = user
	f.gotJoinCode = inviteCode
	if f.onJoin != nil {
		f.onJoin()
	}
	if f.joinErr != nil {
		return JoinRoomResult{}, f.joinErr
	}
	return f.joinRes, nil
}

func (f *fakeStore) FindOnlineSession(_ context.Context, _ string) (Session, error) {
	if f.findErr != nil {
		return Session{}, f.findErr
	}
	return f.foundSession, nil
}

func (f *fakeStore) ListParticipants(_ context.Context, _ string) ([]Participant, error) {
	if f.listPartErr != nil {
		return nil, f.listPartErr
	}
	return f.participants, nil
}

func (f *fakeStore) GetRoundSummary(_ context.Context, _ string) (int, *LastRoundSummary, error) {
	f.roundSumCalls++
	if f.roundErr != nil {
		return 0, nil, f.roundErr
	}
	return f.roundCount, f.lastRound, nil
}

func (f *fakeStore) UpdateOnlineRoom(_ context.Context, sessionID, hostUserID string, patch UpdateRoomInput) (Session, error) {
	f.gotUpdateID = sessionID
	f.gotUpdateHost = hostUserID
	f.gotUpdatePatch = patch
	if f.onUpdate != nil {
		f.onUpdate()
	}
	if f.updateErr != nil {
		return Session{}, f.updateErr
	}
	return f.updatedSession, nil
}

func (f *fakeStore) AddParticipantChips(_ context.Context, sessionID, participantID, callerUserID string, amount int) (Participant, error) {
	f.gotAddSessionID = sessionID
	f.gotAddPartID = participantID
	f.gotAddCallerID = callerUserID
	f.gotAddAmount = amount
	if f.onAddChips != nil {
		f.onAddChips()
	}
	if f.addChipsErr != nil {
		return Participant{}, f.addChipsErr
	}
	return f.addedParticipant, nil
}

func (f *fakeStore) SettleOnlineRound(_ context.Context, sessionID, callerUserID string, in SettleRoundInput) (SettleRoundResult, error) {
	f.gotSettleSessID = sessionID
	f.gotSettleCallerID = callerUserID
	f.gotSettleIn = in
	if f.onSettle != nil {
		f.onSettle()
	}
	if f.settleErr != nil {
		return SettleRoundResult{}, f.settleErr
	}
	return f.settleRes, nil
}

func TestServiceCreateRoom(t *testing.T) {
	t.Run("fills defaults and constructs expected settings_json", func(t *testing.T) {
		code := "ABC234"
		store := &fakeStore{
			user: UserInfo{ID: testHostID, DisplayName: "Keita"},
			createdSession: Session{
				ID:         testSessionID,
				Mode:       ModeOnline,
				Status:     StatusWaiting,
				InviteCode: &code,
				HostUserID: testHostID,
				Settings:   json.RawMessage(`{"gameType":"chinchiro"}`),
				CreatedAt:  time.Date(2026, 12, 27, 9, 0, 0, 0, time.UTC),
			},
		}
		svc := NewService(store, nil)

		got, err := svc.CreateRoom(context.Background(), "sub_host", CreateRoomInput{
			InitialChips: 1000,
			BaseBet:      100,
		})
		if err != nil {
			t.Fatalf("unexpected err: %v", err)
		}
		if got.ID != testSessionID || store.gotInitChips != 1000 {
			t.Fatalf("got=%+v initChips=%d", got, store.gotInitChips)
		}

		var settings map[string]any
		if err := json.Unmarshal(store.gotSettings, &settings); err != nil {
			t.Fatalf("unmarshal settings: %v", err)
		}
		if settings["gameType"] != "chinchiro" ||
			settings["initialChips"] != float64(1000) ||
			settings["baseBet"] != float64(100) ||
			settings["maxRolls"] != float64(3) ||
			settings["allowVita"] != false ||
			settings["vitaTriggerRate"] != float64(0) ||
			settings["presentationFrequency"] != "normal" ||
			settings["chipTheme"] != "classic" {
			t.Fatalf("unexpected settings: %#v", settings)
		}
		if val, exists := settings["activeRoundLineup"]; !exists || val != nil {
			t.Fatalf("activeRoundLineup must exist and be null, got exists=%v val=%v", exists, val)
		}
		if _, exists := settings["chinchiroRates"]; exists {
			t.Fatalf("chinchiroRates should be omitted when nil")
		}
	})

	t.Run("includes validated custom chinchiroRates and accepts exact sum 100", func(t *testing.T) {
		store := &fakeStore{
			user:           UserInfo{ID: testHostID, DisplayName: "Keita"},
			createdSession: Session{ID: testSessionID, Settings: json.RawMessage(`{}`)},
		}
		svc := NewService(store, nil)

		_, err := svc.CreateRoom(context.Background(), "sub_host", CreateRoomInput{
			GameType:              GameTypeBlackjack,
			InitialChips:          2000,
			BaseBet:               50,
			PresentationFrequency: "high",
			ChinchiroRates: &ChinchiroHandRateSetting{
				Mode: "custom",
				Rates: &ChinchiroCustomHandRates{
					Arashi:  25,
					Pinzoro: 25,
					Hifumi:  25,
					Shigoro: 25,
				},
			},
		})
		if err != nil {
			t.Fatalf("unexpected err: %v", err)
		}
		var settings map[string]any
		if err := json.Unmarshal(store.gotSettings, &settings); err != nil {
			t.Fatalf("unmarshal: %v", err)
		}
		if settings["gameType"] != "blackjack" || settings["presentationFrequency"] != "high" {
			t.Fatalf("unexpected settings: %#v", settings)
		}
		if settings["chinchiroRates"] == nil {
			t.Fatalf("expected chinchiroRates in settings")
		}
	})

	t.Run("validates chips, gameType, presentationFrequency, and chinchiroRates before DB access", func(t *testing.T) {
		cases := []struct {
			name    string
			in      CreateRoomInput
			wantErr error
		}{
			{"zero initialChips", CreateRoomInput{InitialChips: 0, BaseBet: 100}, ErrInvalidChips},
			{"negative baseBet", CreateRoomInput{InitialChips: 1000, BaseBet: -1}, ErrInvalidChips},
			{"initialChips exceeds MaxInt32", CreateRoomInput{InitialChips: math.MaxInt32 + 1, BaseBet: 100}, ErrInvalidChips},
			{"baseBet exceeds MaxInt32", CreateRoomInput{InitialChips: 1000, BaseBet: math.MaxInt32 + 1}, ErrInvalidChips},
			{"invalid gameType", CreateRoomInput{InitialChips: 1000, BaseBet: 100, GameType: "poker"}, ErrInvalidGameType},
			{"invalid presentationFrequency", CreateRoomInput{InitialChips: 1000, BaseBet: 100, PresentationFrequency: "turbo"}, ErrInvalidPresentationFrequency},
			{"rates unknown mode", CreateRoomInput{InitialChips: 1000, BaseBet: 100, ChinchiroRates: &ChinchiroHandRateSetting{Mode: "x"}}, ErrInvalidChinchiroRates},
			{"rates custom nil", CreateRoomInput{InitialChips: 1000, BaseBet: 100, ChinchiroRates: &ChinchiroHandRateSetting{Mode: "custom"}}, ErrInvalidChinchiroRates},
			{"rates sum exceeds 100", CreateRoomInput{InitialChips: 1000, BaseBet: 100, ChinchiroRates: &ChinchiroHandRateSetting{
				Mode:  "custom",
				Rates: &ChinchiroCustomHandRates{Arashi: 40, Pinzoro: 30, Hifumi: 20, Shigoro: 10.1},
			}}, ErrInvalidChinchiroRates},
			{"rates negative", CreateRoomInput{InitialChips: 1000, BaseBet: 100, ChinchiroRates: &ChinchiroHandRateSetting{
				Mode:  "custom",
				Rates: &ChinchiroCustomHandRates{Arashi: -1, Pinzoro: 0, Hifumi: 0, Shigoro: 0},
			}}, ErrInvalidChinchiroRates},
			{"rates NaN", CreateRoomInput{InitialChips: 1000, BaseBet: 100, ChinchiroRates: &ChinchiroHandRateSetting{
				Mode:  "custom",
				Rates: &ChinchiroCustomHandRates{Arashi: math.NaN()},
			}}, ErrInvalidChinchiroRates},
			{"rates +Inf", CreateRoomInput{InitialChips: 1000, BaseBet: 100, ChinchiroRates: &ChinchiroHandRateSetting{
				Mode:  "custom",
				Rates: &ChinchiroCustomHandRates{Arashi: math.Inf(1)},
			}}, ErrInvalidChinchiroRates},
			{"rates -Inf", CreateRoomInput{InitialChips: 1000, BaseBet: 100, ChinchiroRates: &ChinchiroHandRateSetting{
				Mode:  "custom",
				Rates: &ChinchiroCustomHandRates{Arashi: math.Inf(-1)},
			}}, ErrInvalidChinchiroRates},
			{"custom inviteCode too short", CreateRoomInput{InitialChips: 1000, BaseBet: 100, InviteCode: "12"}, ErrInvalidCustomInviteCode},
			{"custom inviteCode too long", CreateRoomInput{InitialChips: 1000, BaseBet: 100, InviteCode: "ABCDEFGHIJKLM"}, ErrInvalidCustomInviteCode},
			{"custom inviteCode with symbol", CreateRoomInput{InitialChips: 1000, BaseBet: 100, InviteCode: "AB-12"}, ErrInvalidCustomInviteCode},
			{"custom inviteCode with internal space", CreateRoomInput{InitialChips: 1000, BaseBet: 100, InviteCode: "AB 12"}, ErrInvalidCustomInviteCode},
			{"custom inviteCode non-ASCII", CreateRoomInput{InitialChips: 1000, BaseBet: 100, InviteCode: "あいう"}, ErrInvalidCustomInviteCode},
			{"custom inviteCode full-width digits", CreateRoomInput{InitialChips: 1000, BaseBet: 100, InviteCode: "１１１１"}, ErrInvalidCustomInviteCode},
		}

		for _, tc := range cases {
			t.Run(tc.name, func(t *testing.T) {
				store := &fakeStore{user: UserInfo{ID: testHostID, DisplayName: "Keita"}}
				_, err := NewService(store, nil).CreateRoom(context.Background(), "sub", tc.in)
				if !errors.Is(err, tc.wantErr) {
					t.Fatalf("err = %v, want %v", err, tc.wantErr)
				}
				if store.resolveCalls != 0 {
					t.Fatalf("ResolveUser should not be called on validation error")
				}
			})
		}
	})

	t.Run("normalizes custom inviteCode, treats whitespace-only as auto, and propagates ErrInviteCodeInUse", func(t *testing.T) {
		validCases := []struct {
			raw  string
			want string
		}{
			{"", ""},
			{"   \t ", ""},
			{"222", "222"},
			{"  nomi  ", "NOMI"},
			{"ab1234567890", "AB1234567890"},
		}
		for _, tc := range validCases {
			store := &fakeStore{
				user:           UserInfo{ID: testHostID, DisplayName: "Keita"},
				createdSession: Session{ID: testSessionID, Settings: json.RawMessage(`{}`)},
			}
			_, err := NewService(store, nil).CreateRoom(context.Background(), "sub_host", CreateRoomInput{
				InitialChips: 1000,
				BaseBet:      100,
				InviteCode:   tc.raw,
			})
			if err != nil {
				t.Fatalf("raw=%q: unexpected err: %v", tc.raw, err)
			}
			if store.gotCustomInviteCode != tc.want {
				t.Fatalf("raw=%q: gotCustomInviteCode=%q, want %q", tc.raw, store.gotCustomInviteCode, tc.want)
			}
		}

		conflictStore := &fakeStore{
			user:      UserInfo{ID: testHostID, DisplayName: "Keita"},
			createErr: ErrInviteCodeInUse,
		}
		_, err := NewService(conflictStore, nil).CreateRoom(context.Background(), "sub_host", CreateRoomInput{
			InitialChips: 1000,
			BaseBet:      100,
			InviteCode:   "1111",
		})
		if !errors.Is(err, ErrInviteCodeInUse) {
			t.Fatalf("err = %v, want ErrInviteCodeInUse", err)
		}
	})
}

func TestServiceJoinByInviteCode(t *testing.T) {
	t.Run("normalizes invite code and notifies after commit only when newly joined", func(t *testing.T) {
		var order []string
		store := &fakeStore{
			user:    UserInfo{ID: testMemberID, DisplayName: "Alice"},
			joinRes: JoinRoomResult{SessionID: testSessionID, Joined: true},
			onJoin: func() {
				order = append(order, "db_commit")
			},
		}
		notifier := &fakeNotifier{
			onCall: func(sessionID, reason string) {
				order = append(order, "notify:"+sessionID+":"+reason)
			},
		}

		id, err := NewService(store, notifier).JoinByInviteCode(context.Background(), "sub_alice", "  ab23cd \n")
		if err != nil {
			t.Fatalf("unexpected err: %v", err)
		}
		if id != testSessionID || store.gotJoinCode != "AB23CD" {
			t.Fatalf("id=%q code=%q", id, store.gotJoinCode)
		}
		wantOrder := []string{"db_commit", "notify:" + testSessionID + ":participant_joined"}
		if !reflect.DeepEqual(order, wantOrder) {
			t.Fatalf("order = %v, want %v", order, wantOrder)
		}
	})

	t.Run("does not notify on idempotent join or DB failure", func(t *testing.T) {
		notifier := &fakeNotifier{}
		store := &fakeStore{
			user:    UserInfo{ID: testMemberID, DisplayName: "Alice"},
			joinRes: JoinRoomResult{SessionID: testSessionID, Joined: false},
		}
		id, err := NewService(store, notifier).JoinByInviteCode(context.Background(), "sub_alice", "AB23CD")
		if err != nil || id != testSessionID {
			t.Fatalf("id=%q err=%v", id, err)
		}
		if len(notifier.events) != 0 {
			t.Fatalf("expected no notify on idempotent join, got %+v", notifier.events)
		}

		store.joinErr = ErrSessionNotFound
		if _, err := NewService(store, notifier).JoinByInviteCode(context.Background(), "sub_alice", "AB23CD"); !errors.Is(err, ErrSessionNotFound) {
			t.Fatalf("err = %v, want ErrSessionNotFound", err)
		}
		if len(notifier.events) != 0 {
			t.Fatalf("expected no notify on error, got %+v", notifier.events)
		}
	})

	t.Run("rejects blank, overlong, or control-char invite codes", func(t *testing.T) {
		tooLong := "ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456"
		for _, bad := range []string{"", "   ", "\t\n", "AB\x00CD", tooLong} {
			store := &fakeStore{}
			_, err := NewService(store, nil).JoinByInviteCode(context.Background(), "sub", bad)
			if !errors.Is(err, ErrInvalidInviteCode) || store.resolveCalls != 0 {
				t.Fatalf("code=%q: err=%v resolveCalls=%d", bad, err, store.resolveCalls)
			}
		}
	})
}

func TestServiceGetSnapshot(t *testing.T) {
	memberUID := testMemberID
	hostUID := testHostID
	baseSession := Session{
		ID:         testSessionID,
		Mode:       ModeOnline,
		Status:     StatusPlaying,
		HostUserID: testHostID,
		Settings:   json.RawMessage(`{"gameType":"chinchiro"}`),
	}
	baseParticipants := []Participant{
		{ID: testPart1ID, SessionID: testSessionID, UserID: &hostUID, DisplayName: "Host", SeatOrder: 0, InitialChips: 1000, CurrentChips: 1000},
		{ID: testPart2ID, SessionID: testSessionID, UserID: &memberUID, DisplayName: "Alice", SeatOrder: 1, InitialChips: 1000, CurrentChips: 1000},
	}

	t.Run("allows host and participant members and returns round summary", func(t *testing.T) {
		for _, viewer := range []UserInfo{{ID: testHostID}, {ID: testMemberID}} {
			store := &fakeStore{
				user:         viewer,
				foundSession: baseSession,
				participants: baseParticipants,
				roundCount:   3,
				lastRound: &LastRoundSummary{
					RoundNo:             3,
					CycleNo:             2,
					ParentParticipantID: testPart1ID,
				},
			}
			snap, err := NewService(store, nil).GetSnapshot(context.Background(), "sub", testSessionID)
			if err != nil {
				t.Fatalf("viewer=%s err=%v", viewer.ID, err)
			}
			if snap.RoundCount != 3 || snap.LastRound == nil || snap.LastRound.RoundNo != 3 || len(snap.Participants) != 2 {
				t.Fatalf("unexpected snapshot: %+v", snap)
			}
		}
	})

	t.Run("returns 403 forbidden for non-member without fetching rounds", func(t *testing.T) {
		store := &fakeStore{
			user:         UserInfo{ID: testOtherID},
			foundSession: baseSession,
			participants: baseParticipants,
		}
		_, err := NewService(store, nil).GetSnapshot(context.Background(), "sub_other", testSessionID)
		if !errors.Is(err, ErrForbidden) {
			t.Fatalf("err = %v, want ErrForbidden", err)
		}
		if store.roundSumCalls != 0 {
			t.Fatalf("GetRoundSummary should not be called for non-member")
		}
	})

	t.Run("rejects invalid UUID and propagates room not found", func(t *testing.T) {
		store := &fakeStore{user: UserInfo{ID: testHostID}, findErr: ErrRoomNotFound}
		svc := NewService(store, nil)

		if _, err := svc.GetSnapshot(context.Background(), "sub", "not-a-uuid"); !errors.Is(err, ErrInvalidSessionID) {
			t.Fatalf("err = %v, want ErrInvalidSessionID", err)
		}
		if _, err := svc.GetSnapshot(context.Background(), "sub", testSessionID); !errors.Is(err, ErrRoomNotFound) {
			t.Fatalf("err = %v, want ErrRoomNotFound", err)
		}
	})
}

func TestServiceUpdateRoom(t *testing.T) {
	t.Run("notifies session_updated after commit and passes validated patch", func(t *testing.T) {
		var order []string
		st := StatusPlaying
		store := &fakeStore{
			user:           UserInfo{ID: testHostID},
			updatedSession: Session{ID: testSessionID, Status: StatusPlaying, Settings: json.RawMessage(`{}`)},
			onUpdate: func() {
				order = append(order, "db_commit")
			},
		}
		notifier := &fakeNotifier{
			onCall: func(sessionID, reason string) {
				order = append(order, "notify:"+sessionID+":"+reason)
			},
		}

		updated, err := NewService(store, notifier).UpdateRoom(context.Background(), "sub_host", testSessionID, UpdateRoomInput{
			Status: &st,
		})
		if err != nil {
			t.Fatalf("unexpected err: %v", err)
		}
		if updated.ID != testSessionID || store.gotUpdateHost != testHostID {
			t.Fatalf("updated=%+v host=%q", updated, store.gotUpdateHost)
		}
		wantOrder := []string{"db_commit", "notify:" + testSessionID + ":session_updated"}
		if !reflect.DeepEqual(order, wantOrder) {
			t.Fatalf("order = %v, want %v", order, wantOrder)
		}
	})

	t.Run("does not notify when store returns forbidden or error", func(t *testing.T) {
		st := StatusFinished
		notifier := &fakeNotifier{}
		store := &fakeStore{
			user:      UserInfo{ID: testMemberID},
			updateErr: ErrForbidden,
		}
		if _, err := NewService(store, notifier).UpdateRoom(context.Background(), "sub_member", testSessionID, UpdateRoomInput{Status: &st}); !errors.Is(err, ErrForbidden) {
			t.Fatalf("err = %v, want ErrForbidden", err)
		}
		if len(notifier.events) != 0 {
			t.Fatalf("expected no notify on error, got %+v", notifier.events)
		}
	})

	t.Run("rejects empty patch, invalid status, duplicate lineup/spectator IDs, conflicting gameType+lineup, and invalid rates", func(t *testing.T) {
		badStatus := StatusWaiting
		badGame := "poker"
		validGame := GameTypeBlackjack
		emptySpectators := []string{""}
		dupSpectators := []string{testPart1ID, " " + testPart1ID + " "}
		badDealVersion := 0
		cases := []struct {
			name    string
			id      string
			in      UpdateRoomInput
			wantErr error
		}{
			{"invalid uuid", "bad-uuid", UpdateRoomInput{Status: &badStatus}, ErrInvalidSessionID},
			{"no fields", testSessionID, UpdateRoomInput{}, ErrNoUpdateFields},
			{"waiting status", testSessionID, UpdateRoomInput{Status: &badStatus}, ErrInvalidStatus},
			{"invalid gameType", testSessionID, UpdateRoomInput{GameType: &badGame}, ErrInvalidGameType},
			{"empty spectator id", testSessionID, UpdateRoomInput{ShortageSpectatorIDs: &emptySpectators}, ErrInvalidSpectators},
			{"duplicate spectator id", testSessionID, UpdateRoomInput{ShortageSpectatorIDs: &dupSpectators}, ErrInvalidSpectators},
			{"lineup without children", testSessionID, UpdateRoomInput{
				ActiveRoundLineupSet: true,
				ActiveRoundLineup: &ActiveRoundLineup{
					RoundNo:  1,
					CycleNo:  1,
					GameType: GameTypeChinchiro,
					ParentID: testPart1ID,
					ChildIDs: []string{},
					BaseBet:  100,
				},
			}, ErrInvalidLineup},
			{"lineup parent duplicated in childIds", testSessionID, UpdateRoomInput{
				ActiveRoundLineupSet: true,
				ActiveRoundLineup: &ActiveRoundLineup{
					RoundNo:  1,
					CycleNo:  1,
					GameType: GameTypeChinchiro,
					ParentID: testPart1ID,
					ChildIDs: []string{testPart1ID, testPart2ID},
					BaseBet:  100,
				},
			}, ErrInvalidLineup},
			{"lineup duplicate childIds", testSessionID, UpdateRoomInput{
				ActiveRoundLineupSet: true,
				ActiveRoundLineup: &ActiveRoundLineup{
					RoundNo:  1,
					CycleNo:  1,
					GameType: GameTypeChinchiro,
					ParentID: testPart1ID,
					ChildIDs: []string{testPart2ID, " " + testPart2ID},
					BaseBet:  100,
				},
			}, ErrInvalidLineup},
			{"lineup invalid dealVersion", testSessionID, UpdateRoomInput{
				ActiveRoundLineupSet: true,
				ActiveRoundLineup: &ActiveRoundLineup{
					RoundNo:     1,
					CycleNo:     1,
					GameType:    GameTypeChinchiro,
					ParentID:    testPart1ID,
					ChildIDs:    []string{testPart2ID},
					BaseBet:     100,
					DealVersion: &badDealVersion,
				},
			}, ErrInvalidLineup},
			{"gameType combined with non-null activeRoundLineup", testSessionID, UpdateRoomInput{
				GameType:             &validGame,
				ActiveRoundLineupSet: true,
				ActiveRoundLineup: &ActiveRoundLineup{
					RoundNo:  1,
					CycleNo:  1,
					GameType: GameTypeBlackjack,
					ParentID: testPart1ID,
					ChildIDs: []string{testPart2ID},
					BaseBet:  100,
				},
			}, ErrInvalidLineup},
			{"rates over 100", testSessionID, UpdateRoomInput{
				ChinchiroRates: &ChinchiroHandRateSetting{
					Mode:  "custom",
					Rates: &ChinchiroCustomHandRates{Arashi: 60, Pinzoro: 50, Hifumi: 0, Shigoro: 0},
				},
			}, ErrInvalidChinchiroRates},
		}

		for _, tc := range cases {
			t.Run(tc.name, func(t *testing.T) {
				store := &fakeStore{user: UserInfo{ID: testHostID}}
				_, err := NewService(store, nil).UpdateRoom(context.Background(), "sub", tc.id, tc.in)
				if !errors.Is(err, tc.wantErr) {
					t.Fatalf("err = %v, want %v", err, tc.wantErr)
				}
			})
		}
	})
}

func TestMergeSettingsJSON(t *testing.T) {
	base := json.RawMessage(`{"gameType":"chinchiro","initialChips":1000,"baseBet":100,"activeRoundLineup":{"roundNo":1,"cycleNo":1,"gameType":"chinchiro","parentId":"p1","childIds":["p2"],"baseBet":100}}`)

	t.Run("preserves activeRoundLineup when omitted and clears to null when explicitly null", func(t *testing.T) {
		spectators := []string{"p2"}
		keptRaw, err := mergeSettingsJSON(base, UpdateRoomInput{ShortageSpectatorIDs: &spectators})
		if err != nil {
			t.Fatalf("unexpected err: %v", err)
		}
		var kept map[string]any
		if err := json.Unmarshal(keptRaw, &kept); err != nil {
			t.Fatalf("unmarshal: %v", err)
		}
		if kept["activeRoundLineup"] == nil {
			t.Fatalf("omitted activeRoundLineup should be preserved, got %s", string(keptRaw))
		}
		if kept["initialChips"] != float64(1000) {
			t.Fatalf("existing initialChips should be preserved, got %s", string(keptRaw))
		}

		clearedRaw, err := mergeSettingsJSON(base, UpdateRoomInput{
			ActiveRoundLineupSet: true,
			ActiveRoundLineup:    nil,
		})
		if err != nil {
			t.Fatalf("unexpected err: %v", err)
		}
		var cleared map[string]any
		if err := json.Unmarshal(clearedRaw, &cleared); err != nil {
			t.Fatalf("unmarshal: %v", err)
		}
		if val, ok := cleared["activeRoundLineup"]; !ok || val != nil {
			t.Fatalf("explicit null should set activeRoundLineup=null, got %s", string(clearedRaw))
		}
	})

	t.Run("clears activeRoundLineup to null whenever gameType is updated", func(t *testing.T) {
		gt := GameTypeBlackjack
		mergedRaw, err := mergeSettingsJSON(base, UpdateRoomInput{GameType: &gt})
		if err != nil {
			t.Fatalf("unexpected err: %v", err)
		}
		var merged map[string]any
		if err := json.Unmarshal(mergedRaw, &merged); err != nil {
			t.Fatalf("unmarshal: %v", err)
		}
		if merged["gameType"] != "blackjack" {
			t.Fatalf("gameType = %v, want blackjack", merged["gameType"])
		}
		if val, ok := merged["activeRoundLineup"]; !ok || val != nil {
			t.Fatalf("gameType update must clear activeRoundLineup to null, got %s", string(mergedRaw))
		}
	})
}

func TestExtractInitialChips(t *testing.T) {
	cases := []struct {
		raw  string
		want int
	}{
		{`{"initialChips":2500}`, 2500},
		{`{}`, 1000},
		{`{"initialChips":null}`, 1000},
		{`{"initialChips":0}`, 1000},
		{`{"initialChips":-50}`, 1000},
		{`{"initialChips":"2500"}`, 1000},
		{`invalid`, 1000},
	}
	for _, tc := range cases {
		if got := extractInitialChips([]byte(tc.raw)); got != tc.want {
			t.Fatalf("raw=%s got=%d want=%d", tc.raw, got, tc.want)
		}
	}
}
