package room

import (
	"context"
	"errors"
	"math"
	"reflect"
	"testing"
)

func TestServiceAddChips(t *testing.T) {
	t.Run("notifies chips_added after commit and accepts boundary amounts", func(t *testing.T) {
		for _, amount := range []int{1, 500, MaxAddChipsAmount} {
			var order []string
			store := &fakeStore{
				user: UserInfo{ID: testHostID},
				addedParticipant: Participant{
					ID:           testPart1ID,
					SessionID:    testSessionID,
					DisplayName:  "Host",
					InitialChips: 1000,
					AddedChips:   amount,
					CurrentChips: 1000 + amount,
				},
				onAddChips: func() {
					order = append(order, "db_commit")
				},
			}
			notifier := &fakeNotifier{
				onCall: func(sessionID, reason string) {
					order = append(order, "notify:"+sessionID+":"+reason)
				},
			}

			got, err := NewService(store, notifier).AddChips(
				context.Background(),
				"sub_host",
				"AAAAAAAA-AAAA-4AAA-8AAA-AAAAAAAAAAAA",
				"BBBBBBBB-BBBB-4BBB-8BBB-BBBBBBBBBBBB",
				amount,
			)
			if err != nil {
				t.Fatalf("amount=%d unexpected err: %v", amount, err)
			}
			if got.AddedChips != amount || store.gotAddSessionID != testSessionID || store.gotAddPartID != testPart1ID || store.gotAddCallerID != testHostID {
				t.Fatalf("got=%+v store=(%q,%q,%q)", got, store.gotAddSessionID, store.gotAddPartID, store.gotAddCallerID)
			}
			wantOrder := []string{"db_commit", "notify:" + testSessionID + ":chips_added"}
			if !reflect.DeepEqual(order, wantOrder) {
				t.Fatalf("order = %v, want %v", order, wantOrder)
			}
		}
	})

	t.Run("validates UUIDs and amount bounds before DB access", func(t *testing.T) {
		cases := []struct {
			name      string
			sessionID string
			partID    string
			amount    int
			wantErr   error
		}{
			{"invalid sessionId", "bad-uuid", testPart1ID, 500, ErrInvalidSessionID},
			{"invalid participantId", testSessionID, "bad-uuid", 500, ErrInvalidParticipantID},
			{"zero amount", testSessionID, testPart1ID, 0, ErrInvalidChipAmount},
			{"negative amount", testSessionID, testPart1ID, -100, ErrInvalidChipAmount},
			{"amount exceeds max", testSessionID, testPart1ID, MaxAddChipsAmount + 1, ErrInvalidChipAmount},
		}
		for _, tc := range cases {
			t.Run(tc.name, func(t *testing.T) {
				store := &fakeStore{user: UserInfo{ID: testHostID}}
				notifier := &fakeNotifier{}
				_, err := NewService(store, notifier).AddChips(context.Background(), "sub", tc.sessionID, tc.partID, tc.amount)
				if !errors.Is(err, tc.wantErr) {
					t.Fatalf("err = %v, want %v", err, tc.wantErr)
				}
				if store.resolveCalls != 0 || len(notifier.events) != 0 {
					t.Fatalf("expected no DB call or notify, resolveCalls=%d events=%+v", store.resolveCalls, notifier.events)
				}
			})
		}
	})

	t.Run("does not notify when store returns error", func(t *testing.T) {
		for _, storeErr := range []error{ErrForbidden, ErrSessionFinished, ErrParticipantNotFound, ErrRoomNotFound, ErrRoomUpdate} {
			notifier := &fakeNotifier{}
			store := &fakeStore{user: UserInfo{ID: testMemberID}, addChipsErr: storeErr}
			_, err := NewService(store, notifier).AddChips(context.Background(), "sub", testSessionID, testPart1ID, 500)
			if !errors.Is(err, storeErr) {
				t.Fatalf("err = %v, want %v", err, storeErr)
			}
			if len(notifier.events) != 0 {
				t.Fatalf("expected no notify on error %v, got %+v", storeErr, notifier.events)
			}
		}
	})
}

func TestServiceSettleRound(t *testing.T) {
	validInput := SettleRoundInput{
		GameType:            GameTypeChinchiro,
		CycleNo:             1,
		RoundNo:             1,
		ParentParticipantID: testPart1ID,
		ChipDeltas: map[string]int{
			testPart1ID: -200,
			testPart2ID: 200,
		},
	}

	t.Run("notifies round_settled after commit when newly applied and normalizes UUIDs", func(t *testing.T) {
		var order []string
		store := &fakeStore{
			user:      UserInfo{ID: testHostID},
			settleRes: SettleRoundResult{RoundNo: 1, Applied: true},
			onSettle: func() {
				order = append(order, "db_commit")
			},
		}
		notifier := &fakeNotifier{
			onCall: func(sessionID, reason string) {
				order = append(order, "notify:"+sessionID+":"+reason)
			},
		}

		res, err := NewService(store, notifier).SettleRound(
			context.Background(),
			"sub_host",
			"AAAAAAAA-AAAA-4AAA-8AAA-AAAAAAAAAAAA",
			SettleRoundInput{
				GameType:            GameTypeBlackjack,
				CycleNo:             2,
				RoundNo:             1,
				ParentParticipantID: "BBBBBBBB-BBBB-4BBB-8BBB-BBBBBBBBBBBB",
				ChipDeltas: map[string]int{
					"BBBBBBBB-BBBB-4BBB-8BBB-BBBBBBBBBBBB": -200,
					"CCCCCCCC-CCCC-4CCC-8CCC-CCCCCCCCCCCC": 200,
				},
			},
		)
		if err != nil {
			t.Fatalf("unexpected err: %v", err)
		}
		if !res.Applied || res.RoundNo != 1 {
			t.Fatalf("res = %+v", res)
		}
		if store.gotSettleSessID != testSessionID || store.gotSettleCallerID != testHostID || store.gotSettleIn.ParentParticipantID != testPart1ID {
			t.Fatalf("unexpected store args: sess=%q caller=%q in=%+v", store.gotSettleSessID, store.gotSettleCallerID, store.gotSettleIn)
		}
		if store.gotSettleIn.ChipDeltas[testPart1ID] != -200 || store.gotSettleIn.ChipDeltas[testPart2ID] != 200 {
			t.Fatalf("unexpected normalized deltas: %+v", store.gotSettleIn.ChipDeltas)
		}
		wantOrder := []string{"db_commit", "notify:" + testSessionID + ":round_settled"}
		if !reflect.DeepEqual(order, wantOrder) {
			t.Fatalf("order = %v, want %v", order, wantOrder)
		}
	})

	t.Run("skips notification on idempotent duplicate replay", func(t *testing.T) {
		notifier := &fakeNotifier{}
		store := &fakeStore{
			user:      UserInfo{ID: testHostID},
			settleRes: SettleRoundResult{RoundNo: 1, Applied: false},
		}
		res, err := NewService(store, notifier).SettleRound(context.Background(), "sub_host", testSessionID, validInput)
		if err != nil || res.Applied || res.RoundNo != 1 {
			t.Fatalf("res=%+v err=%v", res, err)
		}
		if len(notifier.events) != 0 {
			t.Fatalf("expected no notify on idempotent replay, got %+v", notifier.events)
		}
	})

	t.Run("accepts empty chipDeltas for draw round and notifies once", func(t *testing.T) {
		notifier := &fakeNotifier{}
		store := &fakeStore{
			user:      UserInfo{ID: testHostID},
			settleRes: SettleRoundResult{RoundNo: 2, Applied: true},
		}
		emptyIn := SettleRoundInput{
			GameType:            GameTypeChinchiro,
			CycleNo:             1,
			RoundNo:             2,
			ParentParticipantID: testPart1ID,
			ChipDeltas:          map[string]int{},
		}
		res, err := NewService(store, notifier).SettleRound(context.Background(), "sub_host", testSessionID, emptyIn)
		if err != nil || !res.Applied || len(notifier.events) != 1 {
			t.Fatalf("empty draw: res=%+v err=%v events=%+v", res, err, notifier.events)
		}
	})

	t.Run("validates fields, UUIDs, case-variant duplicates, and zero-sum before DB access", func(t *testing.T) {
		cases := []struct {
			name      string
			sessionID string
			in        SettleRoundInput
			wantErr   error
		}{
			{"invalid sessionId", "not-uuid", validInput, ErrInvalidSessionID},
			{"invalid gameType", testSessionID, SettleRoundInput{GameType: "poker", CycleNo: 1, RoundNo: 1, ParentParticipantID: testPart1ID, ChipDeltas: map[string]int{}}, ErrInvalidGameType},
			{"cycleNo zero", testSessionID, SettleRoundInput{GameType: GameTypeChinchiro, CycleNo: 0, RoundNo: 1, ParentParticipantID: testPart1ID, ChipDeltas: map[string]int{}}, ErrInvalidRoundInput},
			{"roundNo zero", testSessionID, SettleRoundInput{GameType: GameTypeChinchiro, CycleNo: 1, RoundNo: 0, ParentParticipantID: testPart1ID, ChipDeltas: map[string]int{}}, ErrInvalidRoundInput},
			{"invalid parentParticipantId", testSessionID, SettleRoundInput{GameType: GameTypeChinchiro, CycleNo: 1, RoundNo: 1, ParentParticipantID: "bad", ChipDeltas: map[string]int{}}, ErrInvalidParticipantID},
			{"nil chipDeltas", testSessionID, SettleRoundInput{GameType: GameTypeChinchiro, CycleNo: 1, RoundNo: 1, ParentParticipantID: testPart1ID, ChipDeltas: nil}, ErrInvalidRoundInput},
			{"invalid chipDeltas key UUID", testSessionID, SettleRoundInput{GameType: GameTypeChinchiro, CycleNo: 1, RoundNo: 1, ParentParticipantID: testPart1ID, ChipDeltas: map[string]int{"bad-key": -100, testPart1ID: 100}}, ErrInvalidParticipantID},
			{"case-variant duplicate UUID keys", testSessionID, SettleRoundInput{GameType: GameTypeChinchiro, CycleNo: 1, RoundNo: 1, ParentParticipantID: testPart1ID, ChipDeltas: map[string]int{testPart1ID: -100, "BBBBBBBB-BBBB-4BBB-8BBB-BBBBBBBBBBBB": 100}}, ErrInvalidRoundInput},
			{"non-zero sum", testSessionID, SettleRoundInput{GameType: GameTypeChinchiro, CycleNo: 1, RoundNo: 1, ParentParticipantID: testPart1ID, ChipDeltas: map[string]int{testPart1ID: -200, testPart2ID: 100}}, ErrInvalidChipDeltas},
			{"delta exceeds MaxInt32", testSessionID, SettleRoundInput{GameType: GameTypeChinchiro, CycleNo: 1, RoundNo: 1, ParentParticipantID: testPart1ID, ChipDeltas: map[string]int{testPart1ID: math.MaxInt32 + 1, testPart2ID: -(math.MaxInt32 + 1)}}, ErrInvalidRoundInput},
		}
		for _, tc := range cases {
			t.Run(tc.name, func(t *testing.T) {
				store := &fakeStore{user: UserInfo{ID: testHostID}}
				notifier := &fakeNotifier{}
				_, err := NewService(store, notifier).SettleRound(context.Background(), "sub", tc.sessionID, tc.in)
				if !errors.Is(err, tc.wantErr) {
					t.Fatalf("err = %v, want %v", err, tc.wantErr)
				}
				if store.resolveCalls != 0 || len(notifier.events) != 0 {
					t.Fatalf("expected no DB call or notify, resolveCalls=%d events=%+v", store.resolveCalls, notifier.events)
				}
			})
		}
	})

	t.Run("does not notify when store returns error", func(t *testing.T) {
		for _, storeErr := range []error{ErrInvalidParticipant, ErrForbidden, ErrSessionFinished, ErrRoomNotFound, ErrRoomUpdate} {
			notifier := &fakeNotifier{}
			store := &fakeStore{user: UserInfo{ID: testHostID}, settleErr: storeErr}
			_, err := NewService(store, notifier).SettleRound(context.Background(), "sub", testSessionID, validInput)
			if !errors.Is(err, storeErr) {
				t.Fatalf("err = %v, want %v", err, storeErr)
			}
			if len(notifier.events) != 0 {
				t.Fatalf("expected no notify on error %v, got %+v", storeErr, notifier.events)
			}
		}
	})
}
