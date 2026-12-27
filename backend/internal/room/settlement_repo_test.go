package room

import (
	"context"
	"encoding/json"
	"errors"
	"reflect"
	"strings"
	"testing"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgconn"
)

func TestRepoAddParticipantChipsTx(t *testing.T) {
	t.Run("locks online session FOR UPDATE and updates participant scoped to session", func(t *testing.T) {
		step := 0
		var updateArgs []any
		uid := testHostID
		tx := &fakeTx{
			queryRowFn: func(_ string, args ...any) pgx.Row {
				step++
				if step == 1 {
					return fakeRow{scan: func(dest ...any) error {
						*(dest[0].(*string)) = testHostID
						*(dest[1].(*string)) = StatusPlaying
						return nil
					}}
				}
				updateArgs = append([]any(nil), args...)
				return fakeRow{scan: func(dest ...any) error {
					*(dest[0].(*string)) = testPart1ID
					*(dest[1].(*string)) = testSessionID
					*(dest[2].(**string)) = &uid
					*(dest[3].(*string)) = "Host"
					*(dest[4].(*int)) = 0
					*(dest[5].(*int)) = 1000
					*(dest[6].(*int)) = 500
					*(dest[7].(*int)) = 1500
					return nil
				}}
			},
		}

		p, err := addParticipantChipsTx(context.Background(), tx, testSessionID, testPart1ID, testHostID, 500)
		if err != nil {
			t.Fatalf("unexpected err: %v", err)
		}
		if p.ID != testPart1ID || p.AddedChips != 500 || p.CurrentChips != 1500 {
			t.Fatalf("unexpected participant: %+v", p)
		}
		if len(tx.queries) != 2 ||
			!strings.Contains(tx.queries[0], "FOR UPDATE") ||
			!strings.Contains(tx.queries[0], "mode = 'online'") ||
			!strings.Contains(tx.queries[1], "WHERE id = $2::uuid AND session_id = $3::uuid") {
			t.Fatalf("unexpected queries: %v", tx.queries)
		}
		if !reflect.DeepEqual(updateArgs, []any{500, testPart1ID, testSessionID}) {
			t.Fatalf("updateArgs = %#v", updateArgs)
		}
	})

	t.Run("enforces room existence, host ownership, unfinished status, participant membership, and error sanitization", func(t *testing.T) {
		txMissing := &fakeTx{
			queryRowFn: func(_ string, _ ...any) pgx.Row {
				return fakeRow{scan: func(...any) error { return pgx.ErrNoRows }}
			},
		}
		if _, err := addParticipantChipsTx(context.Background(), txMissing, testSessionID, testPart1ID, testHostID, 500); !errors.Is(err, ErrRoomNotFound) {
			t.Fatalf("err = %v, want ErrRoomNotFound", err)
		}

		txNonHost := &fakeTx{
			queryRowFn: func(_ string, _ ...any) pgx.Row {
				return fakeRow{scan: func(dest ...any) error {
					*(dest[0].(*string)) = testHostID
					*(dest[1].(*string)) = StatusPlaying
					return nil
				}}
			},
		}
		if _, err := addParticipantChipsTx(context.Background(), txNonHost, testSessionID, testPart1ID, testMemberID, 500); !errors.Is(err, ErrForbidden) {
			t.Fatalf("err = %v, want ErrForbidden", err)
		}

		txFinished := &fakeTx{
			queryRowFn: func(_ string, _ ...any) pgx.Row {
				return fakeRow{scan: func(dest ...any) error {
					*(dest[0].(*string)) = testHostID
					*(dest[1].(*string)) = StatusFinished
					return nil
				}}
			},
		}
		if _, err := addParticipantChipsTx(context.Background(), txFinished, testSessionID, testPart1ID, testHostID, 500); !errors.Is(err, ErrSessionFinished) {
			t.Fatalf("err = %v, want ErrSessionFinished", err)
		}

		step := 0
		txNoPart := &fakeTx{
			queryRowFn: func(_ string, _ ...any) pgx.Row {
				step++
				if step == 1 {
					return fakeRow{scan: func(dest ...any) error {
						*(dest[0].(*string)) = testHostID
						*(dest[1].(*string)) = StatusPlaying
						return nil
					}}
				}
				return fakeRow{scan: func(...any) error { return pgx.ErrNoRows }}
			},
		}
		if _, err := addParticipantChipsTx(context.Background(), txNoPart, testSessionID, testPart1ID, testHostID, 500); !errors.Is(err, ErrParticipantNotFound) {
			t.Fatalf("err = %v, want ErrParticipantNotFound", err)
		}

		step = 0
		txOverflow := &fakeTx{
			queryRowFn: func(_ string, _ ...any) pgx.Row {
				step++
				if step == 1 {
					return fakeRow{scan: func(dest ...any) error {
						*(dest[0].(*string)) = testHostID
						*(dest[1].(*string)) = StatusPlaying
						return nil
					}}
				}
				return fakeRow{scan: func(...any) error { return &pgconn.PgError{Code: "22003"} }}
			},
		}
		if _, err := addParticipantChipsTx(context.Background(), txOverflow, testSessionID, testPart1ID, testHostID, MaxAddChipsAmount); !errors.Is(err, ErrInvalidChipAmount) {
			t.Fatalf("err = %v, want ErrInvalidChipAmount on 22003 overflow", err)
		}

		step = 0
		txDBErr := &fakeTx{
			queryRowFn: func(_ string, _ ...any) pgx.Row {
				step++
				if step == 1 {
					return fakeRow{scan: func(dest ...any) error {
						*(dest[0].(*string)) = testHostID
						*(dest[1].(*string)) = StatusPlaying
						return nil
					}}
				}
				return fakeRow{scan: func(...any) error { return errors.New("postgres://secret-addchips/db") }}
			},
		}
		_, err := addParticipantChipsTx(context.Background(), txDBErr, testSessionID, testPart1ID, testHostID, 500)
		if !errors.Is(err, ErrRoomUpdate) || strings.Contains(err.Error(), "secret-addchips") {
			t.Fatalf("err = %v, want sanitized ErrRoomUpdate", err)
		}
	})
}

func TestRepoSettleOnlineRoundTx(t *testing.T) {
	const testPart3ID = "dddddddd-dddd-4ddd-8ddd-dddddddddddd"
	baseInput := SettleRoundInput{
		GameType:            GameTypeChinchiro,
		CycleNo:             1,
		RoundNo:             3,
		ParentParticipantID: testPart1ID,
		ChipDeltas: map[string]int{
			testPart3ID: 0,
			testPart2ID: 200,
			testPart1ID: -200,
		},
	}

	t.Run("locks session, verifies participants, inserts round, updates nonzero deltas in ascending ID order, and clears pendingSettlement", func(t *testing.T) {
		step := 0
		var membershipArgs []any
		var insertArgs []any
		tx := &fakeTx{
			queryRowFn: func(_ string, args ...any) pgx.Row {
				step++
				switch step {
				case 1:
					return fakeRow{scan: func(dest ...any) error {
						*(dest[0].(*string)) = testHostID
						*(dest[1].(*string)) = StatusPlaying
						*(dest[2].(*[]byte)) = []byte(`{"gameType":"chinchiro","pendingSettlement":{"roundNo":3}}`)
						return nil
					}}
				case 2:
					membershipArgs = append([]any(nil), args...)
					return fakeRow{scan: func(dest ...any) error {
						*(dest[0].(*int)) = 3
						return nil
					}}
				default:
					insertArgs = append([]any(nil), args...)
					return fakeRow{scan: func(dest ...any) error {
						*(dest[0].(*string)) = "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee"
						return nil
					}}
				}
			},
			execFn: func(_ string, _ ...any) (pgconn.CommandTag, error) {
				return pgconn.NewCommandTag("UPDATE 1"), nil
			},
		}

		res, err := settleOnlineRoundTx(context.Background(), tx, testSessionID, testHostID, baseInput)
		if err != nil {
			t.Fatalf("unexpected err: %v", err)
		}
		if !res.Applied || res.RoundNo != 3 {
			t.Fatalf("res = %+v", res)
		}
		if len(tx.queries) != 3 ||
			!strings.Contains(tx.queries[0], "FOR UPDATE") ||
			!strings.Contains(tx.queries[1], "ANY($2::text[]::uuid[])") ||
			!strings.Contains(tx.queries[2], "ON CONFLICT (session_id, round_no) DO NOTHING") {
			t.Fatalf("unexpected queries: %v", tx.queries)
		}
		wantRequired := []string{testPart1ID, testPart2ID, testPart3ID}
		if len(membershipArgs) != 2 || membershipArgs[0] != testSessionID || !reflect.DeepEqual(membershipArgs[1], wantRequired) {
			t.Fatalf("membershipArgs = %#v, want [%q, %v]", membershipArgs, testSessionID, wantRequired)
		}

		var resultObj map[string]map[string]int
		if err := json.Unmarshal([]byte(insertArgs[5].(string)), &resultObj); err != nil {
			t.Fatalf("unmarshal result_json: %v", err)
		}
		if resultObj["chipDeltas"][testPart1ID] != -200 || resultObj["chipDeltas"][testPart2ID] != 200 || resultObj["chipDeltas"][testPart3ID] != 0 {
			t.Fatalf("unexpected result_json: %s", insertArgs[5])
		}

		if len(tx.execs) != 3 {
			t.Fatalf("execs count = %d, want 3 (2 nonzero participant updates + 1 pendingSettlement clear): %#v", len(tx.execs), tx.execs)
		}
		if tx.execs[0].args[1] != testPart1ID || tx.execs[0].args[0] != -200 || tx.execs[0].args[2] != testSessionID {
			t.Fatalf("first update = %#v", tx.execs[0].args)
		}
		if tx.execs[1].args[1] != testPart2ID || tx.execs[1].args[0] != 200 || tx.execs[1].args[2] != testSessionID {
			t.Fatalf("second update = %#v", tx.execs[1].args)
		}
		var cleared map[string]any
		if err := json.Unmarshal([]byte(tx.execs[2].args[1].(string)), &cleared); err != nil {
			t.Fatalf("unmarshal cleared settings: %v", err)
		}
		if val, exists := cleared["pendingSettlement"]; !exists || val != nil || cleared["gameType"] != "chinchiro" {
			t.Fatalf("unexpected cleared settings: %#v", cleared)
		}
	})

	t.Run("verifies parentParticipantId even when chipDeltas is empty and writes empty JSON object", func(t *testing.T) {
		step := 0
		var membershipArgs []any
		var insertArgs []any
		tx := &fakeTx{
			queryRowFn: func(_ string, args ...any) pgx.Row {
				step++
				switch step {
				case 1:
					return fakeRow{scan: func(dest ...any) error {
						*(dest[0].(*string)) = testHostID
						*(dest[1].(*string)) = StatusPlaying
						*(dest[2].(*[]byte)) = []byte(`{}`)
						return nil
					}}
				case 2:
					membershipArgs = append([]any(nil), args...)
					return fakeRow{scan: func(dest ...any) error {
						*(dest[0].(*int)) = 1
						return nil
					}}
				default:
					insertArgs = append([]any(nil), args...)
					return fakeRow{scan: func(dest ...any) error {
						*(dest[0].(*string)) = "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee"
						return nil
					}}
				}
			},
		}

		res, err := settleOnlineRoundTx(context.Background(), tx, testSessionID, testHostID, SettleRoundInput{
			GameType:            GameTypeBlackjack,
			CycleNo:             1,
			RoundNo:             1,
			ParentParticipantID: testPart1ID,
			ChipDeltas:          map[string]int{},
		})
		if err != nil || !res.Applied || len(tx.execs) != 0 {
			t.Fatalf("res=%+v err=%v execs=%d", res, err, len(tx.execs))
		}
		if !reflect.DeepEqual(membershipArgs[1], []string{testPart1ID}) {
			t.Fatalf("membershipArgs = %#v, want [%q]", membershipArgs, testPart1ID)
		}
		if insertArgs[5] != `{"chipDeltas":{}}` {
			t.Fatalf("result_json = %q, want empty chipDeltas object", insertArgs[5])
		}
	})

	t.Run("skips settings update when pendingSettlement is absent or already null", func(t *testing.T) {
		for _, rawSettings := range []string{`{"gameType":"chinchiro"}`, `{"gameType":"chinchiro","pendingSettlement":null}`} {
			step := 0
			tx := &fakeTx{
				queryRowFn: func(_ string, _ ...any) pgx.Row {
					step++
					switch step {
					case 1:
						return fakeRow{scan: func(dest ...any) error {
							*(dest[0].(*string)) = testHostID
							*(dest[1].(*string)) = StatusPlaying
							*(dest[2].(*[]byte)) = []byte(rawSettings)
							return nil
						}}
					case 2:
						return fakeRow{scan: func(dest ...any) error {
							*(dest[0].(*int)) = 3
							return nil
						}}
					default:
						return fakeRow{scan: func(dest ...any) error {
							*(dest[0].(*string)) = "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee"
							return nil
						}}
					}
				},
				execFn: func(_ string, _ ...any) (pgconn.CommandTag, error) {
					return pgconn.NewCommandTag("UPDATE 1"), nil
				},
			}
			res, err := settleOnlineRoundTx(context.Background(), tx, testSessionID, testHostID, baseInput)
			if err != nil || !res.Applied || len(tx.execs) != 2 {
				t.Fatalf("raw=%s: res=%+v err=%v execs=%d", rawSettings, res, err, len(tx.execs))
			}
		}
	})

	t.Run("returns applied=false without updating chips when round_no already exists", func(t *testing.T) {
		step := 0
		tx := &fakeTx{
			queryRowFn: func(_ string, _ ...any) pgx.Row {
				step++
				switch step {
				case 1:
					return fakeRow{scan: func(dest ...any) error {
						*(dest[0].(*string)) = testHostID
						*(dest[1].(*string)) = StatusPlaying
						*(dest[2].(*[]byte)) = []byte(`{"pendingSettlement":{"roundNo":3}}`)
						return nil
					}}
				case 2:
					return fakeRow{scan: func(dest ...any) error {
						*(dest[0].(*int)) = 3
						return nil
					}}
				default:
					return fakeRow{scan: func(...any) error { return pgx.ErrNoRows }}
				}
			},
		}

		res, err := settleOnlineRoundTx(context.Background(), tx, testSessionID, testHostID, baseInput)
		if err != nil {
			t.Fatalf("unexpected err: %v", err)
		}
		if res.Applied || res.RoundNo != 3 || len(tx.execs) != 0 {
			t.Fatalf("res=%+v execs=%d", res, len(tx.execs))
		}
	})

	t.Run("rejects missing room, cross-room participant, non-host, finished session, overflow, and rolls back on chip update failure", func(t *testing.T) {
		txMissing := &fakeTx{
			queryRowFn: func(_ string, _ ...any) pgx.Row {
				return fakeRow{scan: func(...any) error { return pgx.ErrNoRows }}
			},
		}
		if _, err := settleOnlineRoundTx(context.Background(), txMissing, testSessionID, testHostID, baseInput); !errors.Is(err, ErrRoomNotFound) {
			t.Fatalf("err = %v, want ErrRoomNotFound", err)
		}

		step := 0
		txForeign := &fakeTx{
			queryRowFn: func(_ string, _ ...any) pgx.Row {
				step++
				if step == 1 {
					return fakeRow{scan: func(dest ...any) error {
						*(dest[0].(*string)) = testHostID
						*(dest[1].(*string)) = StatusPlaying
						*(dest[2].(*[]byte)) = []byte(`{}`)
						return nil
					}}
				}
				return fakeRow{scan: func(dest ...any) error {
					*(dest[0].(*int)) = 2
					return nil
				}}
			},
		}
		if _, err := settleOnlineRoundTx(context.Background(), txForeign, testSessionID, testHostID, baseInput); !errors.Is(err, ErrInvalidParticipant) {
			t.Fatalf("err = %v, want ErrInvalidParticipant", err)
		}
		if len(txForeign.queries) != 2 || len(txForeign.execs) != 0 {
			t.Fatalf("must stop before round insert on foreign participant: queries=%d execs=%d", len(txForeign.queries), len(txForeign.execs))
		}

		txNonHost := &fakeTx{
			queryRowFn: func(_ string, _ ...any) pgx.Row {
				return fakeRow{scan: func(dest ...any) error {
					*(dest[0].(*string)) = testHostID
					*(dest[1].(*string)) = StatusPlaying
					*(dest[2].(*[]byte)) = []byte(`{}`)
					return nil
				}}
			},
		}
		if _, err := settleOnlineRoundTx(context.Background(), txNonHost, testSessionID, testMemberID, baseInput); !errors.Is(err, ErrForbidden) {
			t.Fatalf("err = %v, want ErrForbidden", err)
		}

		txFinished := &fakeTx{
			queryRowFn: func(_ string, _ ...any) pgx.Row {
				return fakeRow{scan: func(dest ...any) error {
					*(dest[0].(*string)) = testHostID
					*(dest[1].(*string)) = StatusFinished
					*(dest[2].(*[]byte)) = []byte(`{}`)
					return nil
				}}
			},
		}
		if _, err := settleOnlineRoundTx(context.Background(), txFinished, testSessionID, testHostID, baseInput); !errors.Is(err, ErrSessionFinished) {
			t.Fatalf("err = %v, want ErrSessionFinished", err)
		}

		step = 0
		txOverflow := &fakeTx{
			queryRowFn: func(_ string, _ ...any) pgx.Row {
				step++
				switch step {
				case 1:
					return fakeRow{scan: func(dest ...any) error {
						*(dest[0].(*string)) = testHostID
						*(dest[1].(*string)) = StatusPlaying
						*(dest[2].(*[]byte)) = []byte(`{}`)
						return nil
					}}
				case 2:
					return fakeRow{scan: func(dest ...any) error {
						*(dest[0].(*int)) = 3
						return nil
					}}
				default:
					return fakeRow{scan: func(dest ...any) error {
						*(dest[0].(*string)) = "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee"
						return nil
					}}
				}
			},
			execFn: func(_ string, _ ...any) (pgconn.CommandTag, error) {
				return pgconn.CommandTag{}, &pgconn.PgError{Code: "22003"}
			},
		}
		if _, err := settleOnlineRoundTx(context.Background(), txOverflow, testSessionID, testHostID, baseInput); !errors.Is(err, ErrInvalidRoundInput) {
			t.Fatalf("err = %v, want ErrInvalidRoundInput on 22003 overflow", err)
		}

		step = 0
		execCount := 0
		txPartialFail := &fakeTx{
			queryRowFn: func(_ string, _ ...any) pgx.Row {
				step++
				switch step {
				case 1:
					return fakeRow{scan: func(dest ...any) error {
						*(dest[0].(*string)) = testHostID
						*(dest[1].(*string)) = StatusPlaying
						*(dest[2].(*[]byte)) = []byte(`{}`)
						return nil
					}}
				case 2:
					return fakeRow{scan: func(dest ...any) error {
						*(dest[0].(*int)) = 3
						return nil
					}}
				default:
					return fakeRow{scan: func(dest ...any) error {
						*(dest[0].(*string)) = "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee"
						return nil
					}}
				}
			},
			execFn: func(_ string, _ ...any) (pgconn.CommandTag, error) {
				execCount++
				if execCount == 2 {
					return pgconn.NewCommandTag("UPDATE 0"), nil
				}
				return pgconn.NewCommandTag("UPDATE 1"), nil
			},
		}
		if _, err := settleOnlineRoundTx(context.Background(), txPartialFail, testSessionID, testHostID, baseInput); !errors.Is(err, ErrRoomUpdate) {
			t.Fatalf("err = %v, want ErrRoomUpdate on 0 affected rows", err)
		}
	})
}

func TestSettlementWithTxCommitFailureSkipsNotification(t *testing.T) {
	commitSentinel := errors.New("db_tx_failed")

	t.Run("AddChips does not notify when WithTx commit fails", func(t *testing.T) {
		step := 0
		db := &fakeTxDB{
			commitErr: commitSentinel,
			txFactory: func() pgx.Tx {
				return &fakeTx{
					queryRowFn: func(_ string, _ ...any) pgx.Row {
						step++
						if step == 1 {
							return fakeRow{scan: func(dest ...any) error {
								*(dest[0].(*string)) = testHostID
								*(dest[1].(*string)) = StatusPlaying
								return nil
							}}
						}
						return fakeRow{scan: func(dest ...any) error {
							*(dest[0].(*string)) = testPart1ID
							*(dest[1].(*string)) = testSessionID
							*(dest[2].(**string)) = nil
							*(dest[3].(*string)) = "Host"
							*(dest[4].(*int)) = 0
							*(dest[5].(*int)) = 1000
							*(dest[6].(*int)) = 500
							*(dest[7].(*int)) = 1500
							return nil
						}}
					},
				}
			},
		}
		notifier := &fakeNotifier{}
		svc := NewService(&repoStoreWithFixedUser{Repository: NewRepository(db), user: UserInfo{ID: testHostID}}, notifier)
		if _, err := svc.AddChips(context.Background(), "sub_host", testSessionID, testPart1ID, 500); !errors.Is(err, commitSentinel) {
			t.Fatalf("err = %v, want commitSentinel", err)
		}
		if len(notifier.events) != 0 {
			t.Fatalf("expected no notify when commit fails, got %+v", notifier.events)
		}
	})

	t.Run("SettleRound does not notify when WithTx commit fails", func(t *testing.T) {
		step := 0
		db := &fakeTxDB{
			commitErr: commitSentinel,
			txFactory: func() pgx.Tx {
				return &fakeTx{
					queryRowFn: func(_ string, _ ...any) pgx.Row {
						step++
						switch step {
						case 1:
							return fakeRow{scan: func(dest ...any) error {
								*(dest[0].(*string)) = testHostID
								*(dest[1].(*string)) = StatusPlaying
								*(dest[2].(*[]byte)) = []byte(`{}`)
								return nil
							}}
						case 2:
							return fakeRow{scan: func(dest ...any) error {
								*(dest[0].(*int)) = 2
								return nil
							}}
						default:
							return fakeRow{scan: func(dest ...any) error {
								*(dest[0].(*string)) = "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee"
								return nil
							}}
						}
					},
					execFn: func(_ string, _ ...any) (pgconn.CommandTag, error) {
						return pgconn.NewCommandTag("UPDATE 1"), nil
					},
				}
			},
		}
		notifier := &fakeNotifier{}
		svc := NewService(&repoStoreWithFixedUser{Repository: NewRepository(db), user: UserInfo{ID: testHostID}}, notifier)
		_, err := svc.SettleRound(context.Background(), "sub_host", testSessionID, SettleRoundInput{
			GameType:            GameTypeChinchiro,
			CycleNo:             1,
			RoundNo:             1,
			ParentParticipantID: testPart1ID,
			ChipDeltas:          map[string]int{testPart1ID: -100, testPart2ID: 100},
		})
		if !errors.Is(err, commitSentinel) {
			t.Fatalf("err = %v, want commitSentinel", err)
		}
		if len(notifier.events) != 0 {
			t.Fatalf("expected no notify when commit fails, got %+v", notifier.events)
		}
	})
}
