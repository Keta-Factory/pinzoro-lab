package room

import (
	"context"
	"encoding/json"
	"errors"
	"strings"
	"testing"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgconn"
	"github.com/jackc/pgx/v5/pgxpool"
)

type fakeRow struct {
	scan func(dest ...any) error
}

func (r fakeRow) Scan(dest ...any) error {
	return r.scan(dest...)
}

type recordedExec struct {
	sql  string
	args []any
}

type fakeTx struct {
	pgx.Tx
	queryRowFn func(sql string, args ...any) pgx.Row
	execFn     func(sql string, args ...any) (pgconn.CommandTag, error)
	queries    []string
	execs      []recordedExec
}

func (t *fakeTx) QueryRow(_ context.Context, sql string, args ...any) pgx.Row {
	t.queries = append(t.queries, sql)
	return t.queryRowFn(sql, args...)
}

func (t *fakeTx) Exec(_ context.Context, sql string, args ...any) (pgconn.CommandTag, error) {
	t.execs = append(t.execs, recordedExec{sql: sql, args: append([]any(nil), args...)})
	if t.execFn != nil {
		return t.execFn(sql, args...)
	}
	return pgconn.NewCommandTag("INSERT 0 1"), nil
}

type fakeTxDB struct {
	txFactory func() pgx.Tx
	txCalls   int
	commitErr error
}

func (d *fakeTxDB) Pool(context.Context) (*pgxpool.Pool, error) {
	panic("Pool should not be called")
}

func (d *fakeTxDB) WithTx(ctx context.Context, fn func(context.Context, pgx.Tx) error) error {
	d.txCalls++
	if err := fn(ctx, d.txFactory()); err != nil {
		return err
	}
	return d.commitErr
}

func TestRepoCreateOnlineRoomRetry(t *testing.T) {
	t.Run("retries on 23505 invite_code collision and succeeds within limit", func(t *testing.T) {
		codes := []string{"DUP001", "DUP002", "OK0003"}
		codeIdx := 0
		var lastTx *fakeTx
		db := &fakeTxDB{
			txFactory: func() pgx.Tx {
				attempt := codeIdx
				tx := &fakeTx{
					queryRowFn: func(_ string, args ...any) pgx.Row {
						return fakeRow{scan: func(dest ...any) error {
							if attempt < 3 {
								return &pgconn.PgError{Code: "23505"}
							}
							code := args[0].(string)
							*(dest[0].(*string)) = testSessionID
							*(dest[1].(*string)) = ModeOnline
							*(dest[2].(*string)) = StatusWaiting
							*(dest[3].(**string)) = &code
							*(dest[4].(*string)) = testHostID
							*(dest[5].(*[]byte)) = []byte(`{"gameType":"chinchiro"}`)
							*(dest[6].(*time.Time)) = time.Date(2026, 12, 27, 9, 0, 0, 0, time.UTC)
							*(dest[7].(**time.Time)) = nil
							return nil
						}}
					},
				}
				lastTx = tx
				return tx
			},
		}

		repo := NewRepository(db)
		repo.generateCode = func() (string, error) {
			c := codes[codeIdx]
			codeIdx++
			return c, nil
		}

		sess, err := repo.CreateOnlineRoom(
			context.Background(),
			UserInfo{ID: testHostID, DisplayName: "Keita"},
			"",
			1000,
			json.RawMessage(`{"gameType":"chinchiro"}`),
		)
		if err != nil {
			t.Fatalf("unexpected err: %v", err)
		}
		if db.txCalls != 3 || sess.InviteCode == nil || *sess.InviteCode != "OK0003" {
			t.Fatalf("txCalls=%d inviteCode=%v", db.txCalls, sess.InviteCode)
		}
		if len(lastTx.execs) != 1 || lastTx.execs[0].args[1] != testHostID || lastTx.execs[0].args[3] != 1000 {
			t.Fatalf("unexpected participant insert: %#v", lastTx.execs)
		}
	})

	t.Run("stops after maxInviteCodeRetries and returns ErrInviteCodeCollision", func(t *testing.T) {
		db := &fakeTxDB{
			txFactory: func() pgx.Tx {
				return &fakeTx{
					queryRowFn: func(_ string, _ ...any) pgx.Row {
						return fakeRow{scan: func(...any) error {
							return &pgconn.PgError{Code: "23505"}
						}}
					},
				}
			},
		}
		repo := NewRepository(db)
		repo.generateCode = func() (string, error) { return "DUP999", nil }

		_, err := repo.CreateOnlineRoom(context.Background(), UserInfo{ID: testHostID, DisplayName: "Keita"}, "", 1000, json.RawMessage(`{}`))
		if !errors.Is(err, ErrInviteCodeCollision) {
			t.Fatalf("err = %v, want ErrInviteCodeCollision", err)
		}
		if db.txCalls != maxInviteCodeRetries+1 {
			t.Fatalf("txCalls = %d, want %d", db.txCalls, maxInviteCodeRetries+1)
		}
	})

	t.Run("creates room with custom inviteCode without generating random code", func(t *testing.T) {
		var gotArgCode string
		db := &fakeTxDB{
			txFactory: func() pgx.Tx {
				return &fakeTx{
					queryRowFn: func(_ string, args ...any) pgx.Row {
						gotArgCode = args[0].(string)
						return fakeRow{scan: func(dest ...any) error {
							code := args[0].(string)
							*(dest[0].(*string)) = testSessionID
							*(dest[1].(*string)) = ModeOnline
							*(dest[2].(*string)) = StatusWaiting
							*(dest[3].(**string)) = &code
							*(dest[4].(*string)) = testHostID
							*(dest[5].(*[]byte)) = []byte(`{}`)
							*(dest[6].(*time.Time)) = time.Date(2026, 12, 27, 9, 0, 0, 0, time.UTC)
							*(dest[7].(**time.Time)) = nil
							return nil
						}}
					},
				}
			},
		}
		repo := NewRepository(db)
		repo.generateCode = func() (string, error) {
			t.Fatal("generateCode should not be called when custom invite code is set")
			return "", nil
		}

		sess, err := repo.CreateOnlineRoom(context.Background(), UserInfo{ID: testHostID, DisplayName: "Keita"}, "NOMI", 1000, json.RawMessage(`{}`))
		if err != nil {
			t.Fatalf("unexpected err: %v", err)
		}
		if db.txCalls != 1 || gotArgCode != "NOMI" || sess.InviteCode == nil || *sess.InviteCode != "NOMI" {
			t.Fatalf("txCalls=%d gotArgCode=%q inviteCode=%v", db.txCalls, gotArgCode, sess.InviteCode)
		}
	})

	t.Run("returns ErrInviteCodeInUse without retry on 23505 for custom inviteCode", func(t *testing.T) {
		db := &fakeTxDB{
			txFactory: func() pgx.Tx {
				return &fakeTx{
					queryRowFn: func(_ string, _ ...any) pgx.Row {
						return fakeRow{scan: func(...any) error {
							return &pgconn.PgError{Code: "23505"}
						}}
					},
				}
			},
		}
		repo := NewRepository(db)
		repo.generateCode = func() (string, error) {
			t.Fatal("generateCode should not be called when custom invite code is set")
			return "", nil
		}

		_, err := repo.CreateOnlineRoom(context.Background(), UserInfo{ID: testHostID, DisplayName: "Keita"}, "1111", 1000, json.RawMessage(`{}`))
		if !errors.Is(err, ErrInviteCodeInUse) {
			t.Fatalf("err = %v, want ErrInviteCodeInUse", err)
		}
		if db.txCalls != 1 {
			t.Fatalf("txCalls = %d, want 1", db.txCalls)
		}
	})

	t.Run("sanitizes raw DB error on participant insert", func(t *testing.T) {
		db := &fakeTxDB{
			txFactory: func() pgx.Tx {
				return &fakeTx{
					queryRowFn: func(_ string, args ...any) pgx.Row {
						return fakeRow{scan: func(dest ...any) error {
							code := args[0].(string)
							*(dest[0].(*string)) = testSessionID
							*(dest[1].(*string)) = ModeOnline
							*(dest[2].(*string)) = StatusWaiting
							*(dest[3].(**string)) = &code
							*(dest[4].(*string)) = testHostID
							*(dest[5].(*[]byte)) = []byte(`{}`)
							*(dest[6].(*time.Time)) = time.Now()
							*(dest[7].(**time.Time)) = nil
							return nil
						}}
					},
					execFn: func(_ string, _ ...any) (pgconn.CommandTag, error) {
						return pgconn.CommandTag{}, errors.New("postgres://secret-host/db")
					},
				}
			},
		}
		_, err := NewRepository(db).CreateOnlineRoom(context.Background(), UserInfo{ID: testHostID, DisplayName: "Keita"}, "", 1000, json.RawMessage(`{}`))
		if !errors.Is(err, ErrRoomCreate) || strings.Contains(err.Error(), "secret-host") {
			t.Fatalf("err = %v, want sanitized ErrRoomCreate", err)
		}
	})
}

func TestRepoJoinByInviteCodeTx(t *testing.T) {
	t.Run("locks session row with FOR UPDATE, assigns next seat, and inserts initialChips from settings_json", func(t *testing.T) {
		step := 0
		tx := &fakeTx{
			queryRowFn: func(_ string, _ ...any) pgx.Row {
				step++
				switch step {
				case 1:
					return fakeRow{scan: func(dest ...any) error {
						*(dest[0].(*string)) = testSessionID
						*(dest[1].(*[]byte)) = []byte(`{"initialChips":2500}`)
						return nil
					}}
				case 2:
					return fakeRow{scan: func(dest ...any) error {
						*(dest[0].(*bool)) = false
						return nil
					}}
				default:
					return fakeRow{scan: func(dest ...any) error {
						*(dest[0].(*int)) = 2
						return nil
					}}
				}
			},
		}

		res, err := joinByInviteCodeTx(context.Background(), tx, UserInfo{ID: testMemberID, DisplayName: "Alice"}, "ABC234")
		if err != nil {
			t.Fatalf("unexpected err: %v", err)
		}
		if !res.Joined || res.SessionID != testSessionID {
			t.Fatalf("res = %+v", res)
		}
		if len(tx.queries) < 1 ||
			!strings.Contains(tx.queries[0], "FOR UPDATE") ||
			!strings.Contains(tx.queries[0], "mode = 'online'") ||
			!strings.Contains(tx.queries[0], "status = 'waiting'") {
			t.Fatalf("first query must lock waiting online session row with FOR UPDATE: %v", tx.queries)
		}
		if len(tx.execs) != 1 || tx.execs[0].args[3] != 2 || tx.execs[0].args[4] != 2500 {
			t.Fatalf("unexpected participant insert args: %#v", tx.execs)
		}
	})

	t.Run("returns idempotent result without inserting when already joined", func(t *testing.T) {
		step := 0
		tx := &fakeTx{
			queryRowFn: func(_ string, _ ...any) pgx.Row {
				step++
				if step == 1 {
					return fakeRow{scan: func(dest ...any) error {
						*(dest[0].(*string)) = testSessionID
						*(dest[1].(*[]byte)) = []byte(`{}`)
						return nil
					}}
				}
				return fakeRow{scan: func(dest ...any) error {
					*(dest[0].(*bool)) = true
					return nil
				}}
			},
		}
		res, err := joinByInviteCodeTx(context.Background(), tx, UserInfo{ID: testMemberID, DisplayName: "Alice"}, "ABC234")
		if err != nil || res.Joined || res.SessionID != testSessionID || len(tx.execs) != 0 {
			t.Fatalf("res=%+v err=%v execs=%d", res, err, len(tx.execs))
		}
	})

	t.Run("returns ErrSessionNotFound when no waiting online room matches", func(t *testing.T) {
		tx := &fakeTx{
			queryRowFn: func(_ string, _ ...any) pgx.Row {
				return fakeRow{scan: func(...any) error { return pgx.ErrNoRows }}
			},
		}
		_, err := joinByInviteCodeTx(context.Background(), tx, UserInfo{ID: testMemberID, DisplayName: "Alice"}, "NOPE99")
		if !errors.Is(err, ErrSessionNotFound) {
			t.Fatalf("err = %v, want ErrSessionNotFound", err)
		}
	})
}

func TestRepoUpdateOnlineRoomTx(t *testing.T) {
	t.Run("locks row with FOR UPDATE, enforces host ownership, merges settings, sets ended_at and releases invite_code on finished", func(t *testing.T) {
		step := 0
		var updateArgs []any
		tx := &fakeTx{
			queryRowFn: func(_ string, args ...any) pgx.Row {
				step++
				if step == 1 {
					return fakeRow{scan: func(dest ...any) error {
						code := "ABC234"
						*(dest[0].(*string)) = testSessionID
						*(dest[1].(*string)) = ModeOnline
						*(dest[2].(*string)) = StatusPlaying
						*(dest[3].(**string)) = &code
						*(dest[4].(*string)) = testHostID
						*(dest[5].(*[]byte)) = []byte(`{"gameType":"chinchiro","initialChips":1000,"activeRoundLineup":{"roundNo":1}}`)
						*(dest[6].(*time.Time)) = time.Date(2026, 12, 27, 9, 0, 0, 0, time.UTC)
						*(dest[7].(**time.Time)) = nil
						return nil
					}}
				}
				updateArgs = append([]any(nil), args...)
				return fakeRow{scan: func(dest ...any) error {
					var code *string
					if args[1].(string) != StatusFinished {
						c := "ABC234"
						code = &c
					}
					ended := time.Date(2026, 12, 27, 10, 0, 0, 0, time.UTC)
					*(dest[0].(*string)) = testSessionID
					*(dest[1].(*string)) = ModeOnline
					*(dest[2].(*string)) = args[1].(string)
					*(dest[3].(**string)) = code
					*(dest[4].(*string)) = testHostID
					*(dest[5].(*[]byte)) = []byte(args[2].(string))
					*(dest[6].(*time.Time)) = time.Date(2026, 12, 27, 9, 0, 0, 0, time.UTC)
					*(dest[7].(**time.Time)) = &ended
					return nil
				}}
			},
		}

		st := StatusFinished
		gt := GameTypeBlackjack
		updated, err := updateOnlineRoomTx(context.Background(), tx, testSessionID, testHostID, UpdateRoomInput{
			Status:   &st,
			GameType: &gt,
		})
		if err != nil {
			t.Fatalf("unexpected err: %v", err)
		}
		if !strings.Contains(tx.queries[0], "FOR UPDATE") ||
			!strings.Contains(tx.queries[0], "mode = 'online'") ||
			!strings.Contains(tx.queries[1], "invite_code = CASE WHEN $2 = 'finished' THEN NULL ELSE invite_code END") ||
			!strings.Contains(tx.queries[1], "COALESCE(ended_at, now())") {
			t.Fatalf("unexpected SQLs: %v", tx.queries)
		}
		if updated.Status != StatusFinished || updated.EndedAt == nil || updated.InviteCode != nil {
			t.Fatalf("unexpected updated session: %+v", updated)
		}
		var merged map[string]any
		if err := json.Unmarshal([]byte(updateArgs[2].(string)), &merged); err != nil {
			t.Fatalf("unmarshal merged settings: %v", err)
		}
		if merged["gameType"] != "blackjack" || merged["initialChips"] != float64(1000) || merged["activeRoundLineup"] != nil {
			t.Fatalf("unexpected merged settings: %#v", merged)
		}
	})

	t.Run("returns ErrForbidden when caller is not host, ErrRoomNotFound when absent, and sanitizes update DB error", func(t *testing.T) {
		txNonHost := &fakeTx{
			queryRowFn: func(_ string, _ ...any) pgx.Row {
				return fakeRow{scan: func(dest ...any) error {
					*(dest[0].(*string)) = testSessionID
					*(dest[1].(*string)) = ModeOnline
					*(dest[2].(*string)) = StatusWaiting
					*(dest[3].(**string)) = nil
					*(dest[4].(*string)) = testHostID
					*(dest[5].(*[]byte)) = []byte(`{}`)
					*(dest[6].(*time.Time)) = time.Now()
					*(dest[7].(**time.Time)) = nil
					return nil
				}}
			},
		}
		st := StatusPlaying
		if _, err := updateOnlineRoomTx(context.Background(), txNonHost, testSessionID, testMemberID, UpdateRoomInput{Status: &st}); !errors.Is(err, ErrForbidden) {
			t.Fatalf("err = %v, want ErrForbidden", err)
		}

		txMissing := &fakeTx{
			queryRowFn: func(_ string, _ ...any) pgx.Row {
				return fakeRow{scan: func(...any) error { return pgx.ErrNoRows }}
			},
		}
		if _, err := updateOnlineRoomTx(context.Background(), txMissing, testSessionID, testHostID, UpdateRoomInput{Status: &st}); !errors.Is(err, ErrRoomNotFound) {
			t.Fatalf("err = %v, want ErrRoomNotFound", err)
		}

		step := 0
		txUpdateErr := &fakeTx{
			queryRowFn: func(_ string, _ ...any) pgx.Row {
				step++
				if step == 1 {
					return fakeRow{scan: func(dest ...any) error {
						*(dest[0].(*string)) = testSessionID
						*(dest[1].(*string)) = ModeOnline
						*(dest[2].(*string)) = StatusWaiting
						*(dest[3].(**string)) = nil
						*(dest[4].(*string)) = testHostID
						*(dest[5].(*[]byte)) = []byte(`{}`)
						*(dest[6].(*time.Time)) = time.Now()
						*(dest[7].(**time.Time)) = nil
						return nil
					}}
				}
				return fakeRow{scan: func(...any) error { return errors.New("postgres://secret-update-host/db") }}
			},
		}
		if _, err := updateOnlineRoomTx(context.Background(), txUpdateErr, testSessionID, testHostID, UpdateRoomInput{Status: &st}); !errors.Is(err, ErrRoomUpdate) || strings.Contains(err.Error(), "secret-update-host") {
			t.Fatalf("err = %v, want sanitized ErrRoomUpdate", err)
		}
	})
}

type repoStoreWithFixedUser struct {
	*Repository
	user UserInfo
}

func (r *repoStoreWithFixedUser) ResolveUser(context.Context, string) (UserInfo, error) {
	return r.user, nil
}

func TestWithTxCommitFailureSkipsNotification(t *testing.T) {
	commitSentinel := errors.New("db_tx_failed")

	t.Run("JoinByInviteCode does not notify when WithTx commit fails", func(t *testing.T) {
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
								*(dest[0].(*string)) = testSessionID
								*(dest[1].(*[]byte)) = []byte(`{"initialChips":1000}`)
								return nil
							}}
						case 2:
							return fakeRow{scan: func(dest ...any) error {
								*(dest[0].(*bool)) = false
								return nil
							}}
						default:
							return fakeRow{scan: func(dest ...any) error {
								*(dest[0].(*int)) = 1
								return nil
							}}
						}
					},
				}
			},
		}
		notifier := &fakeNotifier{}
		svc := NewService(&repoStoreWithFixedUser{Repository: NewRepository(db), user: UserInfo{ID: testMemberID, DisplayName: "Alice"}}, notifier)

		if _, err := svc.JoinByInviteCode(context.Background(), "sub_alice", "ABC234"); !errors.Is(err, commitSentinel) {
			t.Fatalf("err = %v, want commitSentinel", err)
		}
		if len(notifier.events) != 0 {
			t.Fatalf("expected no notify when commit fails, got %+v", notifier.events)
		}
	})

	t.Run("UpdateRoom does not notify when WithTx commit fails", func(t *testing.T) {
		step := 0
		db := &fakeTxDB{
			commitErr: commitSentinel,
			txFactory: func() pgx.Tx {
				return &fakeTx{
					queryRowFn: func(_ string, _ ...any) pgx.Row {
						step++
						return fakeRow{scan: func(dest ...any) error {
							*(dest[0].(*string)) = testSessionID
							*(dest[1].(*string)) = ModeOnline
							*(dest[2].(*string)) = StatusPlaying
							*(dest[3].(**string)) = nil
							*(dest[4].(*string)) = testHostID
							*(dest[5].(*[]byte)) = []byte(`{}`)
							*(dest[6].(*time.Time)) = time.Now()
							*(dest[7].(**time.Time)) = nil
							return nil
						}}
					},
				}
			},
		}
		notifier := &fakeNotifier{}
		svc := NewService(&repoStoreWithFixedUser{Repository: NewRepository(db), user: UserInfo{ID: testHostID, DisplayName: "Host"}}, notifier)
		st := StatusPlaying
		if _, err := svc.UpdateRoom(context.Background(), "sub_host", testSessionID, UpdateRoomInput{Status: &st}); !errors.Is(err, commitSentinel) {
			t.Fatalf("err = %v, want commitSentinel", err)
		}
		if len(notifier.events) != 0 {
			t.Fatalf("expected no notify when commit fails, got %+v", notifier.events)
		}
	})

	t.Run("CreateOnlineRoom does not retry when WithTx commit fails", func(t *testing.T) {
		db := &fakeTxDB{
			commitErr: commitSentinel,
			txFactory: func() pgx.Tx {
				return &fakeTx{
					queryRowFn: func(_ string, args ...any) pgx.Row {
						return fakeRow{scan: func(dest ...any) error {
							code := args[0].(string)
							*(dest[0].(*string)) = testSessionID
							*(dest[1].(*string)) = ModeOnline
							*(dest[2].(*string)) = StatusWaiting
							*(dest[3].(**string)) = &code
							*(dest[4].(*string)) = testHostID
							*(dest[5].(*[]byte)) = []byte(`{}`)
							*(dest[6].(*time.Time)) = time.Now()
							*(dest[7].(**time.Time)) = nil
							return nil
						}}
					},
				}
			},
		}
		if _, err := NewRepository(db).CreateOnlineRoom(context.Background(), UserInfo{ID: testHostID, DisplayName: "Host"}, "", 1000, json.RawMessage(`{}`)); !errors.Is(err, commitSentinel) {
			t.Fatalf("err = %v, want commitSentinel", err)
		}
		if db.txCalls != 1 {
			t.Fatalf("txCalls = %d, want 1", db.txCalls)
		}
	})
}

func TestGenerateInviteCodeFormat(t *testing.T) {
	code, err := generateInviteCode()
	if err != nil {
		t.Fatalf("unexpected err: %v", err)
	}
	if len(code) != inviteCodeLength {
		t.Fatalf("len = %d, want %d", len(code), inviteCodeLength)
	}
	for i := 0; i < len(code); i++ {
		if !strings.ContainsRune(inviteCodeAlphabet, rune(code[i])) {
			t.Fatalf("invalid char %q in code %q", code[i], code)
		}
	}
}
