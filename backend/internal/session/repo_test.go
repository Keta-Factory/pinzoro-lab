package session

import (
	"context"
	"encoding/json"
	"errors"
	"strings"
	"testing"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgconn"
	"github.com/jackc/pgx/v5/pgtype"
	"github.com/jackc/pgx/v5/pgxpool"
)

type fakeRow struct {
	id  string
	err error
}

func (r fakeRow) Scan(dest ...any) error {
	if r.err != nil {
		return r.err
	}
	*(dest[0].(*string)) = r.id
	return nil
}

type fakeBatchResults struct {
	pgx.BatchResults
	execErrAt int
	execCalls int
	closeErr  error
	closed    bool
}

func (b *fakeBatchResults) Exec() (pgconn.CommandTag, error) {
	b.execCalls++
	if b.execErrAt > 0 && b.execCalls == b.execErrAt {
		return pgconn.CommandTag{}, errors.New("postgres://secret-batch-error")
	}
	return pgconn.NewCommandTag("INSERT 0 1"), nil
}

func (b *fakeBatchResults) Query() (pgx.Rows, error) { return nil, nil }
func (b *fakeBatchResults) QueryRow() pgx.Row        { return fakeRow{} }
func (b *fakeBatchResults) Close() error {
	b.closed = true
	return b.closeErr
}

type fakeTx struct {
	pgx.Tx
	sessionRow  fakeRow
	sessionArgs []any
	batch       *pgx.Batch
	batchRes    *fakeBatchResults
}

func (t *fakeTx) QueryRow(_ context.Context, _ string, args ...any) pgx.Row {
	t.sessionArgs = append([]any(nil), args...)
	return t.sessionRow
}

func (t *fakeTx) SendBatch(_ context.Context, b *pgx.Batch) pgx.BatchResults {
	t.batch = b
	return t.batchRes
}

type fakeTxDB struct {
	tx        pgx.Tx
	commitErr error
}

func (d fakeTxDB) Pool(context.Context) (*pgxpool.Pool, error) {
	panic("Pool should not be called")
}

func (d fakeTxDB) WithTx(ctx context.Context, fn func(context.Context, pgx.Tx) error) error {
	if err := fn(ctx, d.tx); err != nil {
		return err
	}
	return d.commitErr
}

type panicDB struct{}

func (panicDB) Pool(context.Context) (*pgxpool.Pool, error) {
	panic("Pool should not be called")
}

func (panicDB) WithTx(context.Context, func(context.Context, pgx.Tx) error) error {
	panic("WithTx should not be called")
}

func TestCreateLocalSession(t *testing.T) {
	t.Run("runs within WithTx, sets user_id only for first participant, and passes all arguments", func(t *testing.T) {
		br := &fakeBatchResults{}
		tx := &fakeTx{
			sessionRow: fakeRow{id: testSession1ID},
			batchRes:   br,
		}
		repo := NewRepository(fakeTxDB{tx: tx})
		gotID, err := repo.CreateLocalSession(
			context.Background(),
			testMeID,
			json.RawMessage(`{"gameType":"chinchiro"}`),
			[]LocalParticipantInput{
				{DisplayName: "Me", SeatOrder: 0, InitialChips: 1000, AddedChips: 0, CurrentChips: 1200},
				{DisplayName: "Friend", SeatOrder: 1, InitialChips: 1000, AddedChips: 100, CurrentChips: 900},
			},
		)
		if err != nil {
			t.Fatalf("unexpected error: %v", err)
		}
		if gotID != testSession1ID {
			t.Fatalf("id = %q, want %q", gotID, testSession1ID)
		}
		if len(tx.sessionArgs) != 2 || tx.sessionArgs[0] != testMeID || tx.sessionArgs[1] != `{"gameType":"chinchiro"}` {
			t.Fatalf("unexpected session INSERT args: %#v", tx.sessionArgs)
		}
		if tx.batch == nil || len(tx.batch.QueuedQueries) != 2 || !br.closed {
			t.Fatalf("unexpected batch state: batch=%v closed=%v", tx.batch, br.closed)
		}
		q0 := tx.batch.QueuedQueries[0].Arguments
		firstUID, ok := q0[1].(*string)
		if !ok || firstUID == nil || *firstUID != testMeID {
			t.Fatalf("first participant user_id = %#v, want %q", q0[1], testMeID)
		}
		if q0[0] != testSession1ID || q0[2] != "Me" || q0[3] != 0 || q0[4] != 1000 || q0[5] != 0 || q0[6] != 1200 {
			t.Fatalf("unexpected first participant args: %#v", q0)
		}
		q1 := tx.batch.QueuedQueries[1].Arguments
		secondUID, ok := q1[1].(*string)
		if !ok || secondUID != nil {
			t.Fatalf("second participant user_id = %#v, want nil", q1[1])
		}
		if q1[0] != testSession1ID || q1[2] != "Friend" || q1[3] != 1 || q1[4] != 1000 || q1[5] != 100 || q1[6] != 900 {
			t.Fatalf("unexpected second participant args: %#v", q1)
		}
	})

	t.Run("returns empty id when WithTx commit fails", func(t *testing.T) {
		tx := &fakeTx{
			sessionRow: fakeRow{id: testSession1ID},
			batchRes:   &fakeBatchResults{},
		}
		commitSentinel := errors.New("db_tx_failed")
		gotID, err := NewRepository(fakeTxDB{tx: tx, commitErr: commitSentinel}).CreateLocalSession(
			context.Background(),
			testMeID,
			json.RawMessage(`{}`),
			[]LocalParticipantInput{{DisplayName: "Me", SeatOrder: 0}},
		)
		if !errors.Is(err, commitSentinel) || gotID != "" {
			t.Fatalf("id=%q err=%v, want empty id and commitSentinel", gotID, err)
		}
	})

	t.Run("redacts raw db errors on session insert, batch exec, and batch close", func(t *testing.T) {
		txSessionErr := &fakeTx{
			sessionRow: fakeRow{err: errors.New("postgres://secret-host/db")},
			batchRes:   &fakeBatchResults{},
		}
		_, err := createLocalSessionTx(context.Background(), txSessionErr, testMeID, json.RawMessage(`{}`), []LocalParticipantInput{
			{DisplayName: "Me", SeatOrder: 0},
		})
		if !errors.Is(err, ErrSessionCreate) || strings.Contains(err.Error(), "secret-host") {
			t.Fatalf("session insert err = %v, want sanitized ErrSessionCreate", err)
		}

		br := &fakeBatchResults{execErrAt: 2}
		txBatchErr := &fakeTx{
			sessionRow: fakeRow{id: testSession1ID},
			batchRes:   br,
		}
		_, err = createLocalSessionTx(context.Background(), txBatchErr, testMeID, json.RawMessage(`{}`), []LocalParticipantInput{
			{DisplayName: "Me", SeatOrder: 0},
			{DisplayName: "Guest", SeatOrder: 1},
		})
		if !errors.Is(err, ErrSessionCreate) || strings.Contains(err.Error(), "secret-batch-error") || !br.closed {
			t.Fatalf("batch err = %v closed=%v, want sanitized ErrSessionCreate and closed batch", err, br.closed)
		}

		brCloseErr := &fakeBatchResults{closeErr: errors.New("postgres://secret-close-error")}
		txCloseErr := &fakeTx{
			sessionRow: fakeRow{id: testSession1ID},
			batchRes:   brCloseErr,
		}
		_, err = createLocalSessionTx(context.Background(), txCloseErr, testMeID, json.RawMessage(`{}`), []LocalParticipantInput{
			{DisplayName: "Me", SeatOrder: 0},
		})
		if !errors.Is(err, ErrSessionCreate) || strings.Contains(err.Error(), "secret-close-error") {
			t.Fatalf("batch close err = %v, want sanitized ErrSessionCreate", err)
		}
	})
}

func TestRepositoryEmptySessionIDGuards(t *testing.T) {
	repo := NewRepository(panicDB{})

	parts, err := repo.ListParticipantsBySessionIDs(context.Background(), nil)
	if err != nil || parts == nil || len(parts) != 0 {
		t.Fatalf("parts=%#v err=%v", parts, err)
	}

	rounds, err := repo.ListRoundsBySessionIDs(context.Background(), []string{})
	if err != nil || rounds == nil || len(rounds) != 0 {
		t.Fatalf("rounds=%#v err=%v", rounds, err)
	}
}

func TestPGXParameterEncoding(t *testing.T) {
	m := pgtype.NewMap()

	if plan := m.PlanEncode(pgtype.TextArrayOID, pgtype.BinaryFormatCode, []string{testSession1ID, testSession2ID}); plan == nil {
		t.Fatal("pgx failed to plan binary encode of []string as text[]")
	}

	var nilUID *string
	if plan := m.PlanEncode(pgtype.TextOID, pgtype.BinaryFormatCode, nilUID); plan == nil {
		t.Fatal("pgx failed to plan binary encode of (*string)(nil) as text")
	}
	me := testMeID
	if plan := m.PlanEncode(pgtype.TextOID, pgtype.BinaryFormatCode, &me); plan == nil {
		t.Fatal("pgx failed to plan binary encode of *string as text")
	}
}
