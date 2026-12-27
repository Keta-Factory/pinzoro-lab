package db

import (
	"context"
	"errors"
	"strings"
	"testing"

	"github.com/aws/aws-sdk-go-v2/aws"
	"github.com/aws/aws-sdk-go-v2/service/ssm"
	"github.com/aws/aws-sdk-go-v2/service/ssm/types"
	"github.com/jackc/pgx/v5"
)

type stubSSMClient struct {
	out *ssm.GetParameterOutput
	err error
}

func (s stubSSMClient) GetParameter(context.Context, *ssm.GetParameterInput, ...func(*ssm.Options)) (*ssm.GetParameterOutput, error) {
	return s.out, s.err
}

type fakeTx struct {
	pgx.Tx
	commitErr           error
	rollbackErr         error
	committed           bool
	rolledBack          bool
	rollbackCtxErr      error
	rollbackHasDeadline bool
}

func (f *fakeTx) Commit(context.Context) error {
	f.committed = true
	return f.commitErr
}

func (f *fakeTx) Rollback(ctx context.Context) error {
	f.rolledBack = true
	f.rollbackCtxErr = ctx.Err()
	_, f.rollbackHasDeadline = ctx.Deadline()
	return f.rollbackErr
}

type fakeBeginner struct {
	tx  pgx.Tx
	err error
}

func (f fakeBeginner) Begin(context.Context) (pgx.Tx, error) {
	if f.err != nil {
		return nil, f.err
	}
	return f.tx, nil
}

func TestConnectorSSMErrorRedactsSecret(t *testing.T) {
	c := NewConnector(stubSSMClient{err: errors.New("raw ssm detail")}, "/pinzoro-lab/dev/database-url")
	err := c.Ping(context.Background())
	if !errors.Is(err, ErrSSMRead) {
		t.Fatalf("expected ErrSSMRead, got %v", err)
	}
}

func TestConnectorInvalidURLRedactsSecret(t *testing.T) {
	badURL := "postgres://user:top-secret-password@%%%invalid"
	c := NewConnector(stubSSMClient{
		out: &ssm.GetParameterOutput{
			Parameter: &types.Parameter{
				Value: aws.String(badURL),
			},
		},
	}, "/pinzoro-lab/dev/database-url")

	err := c.Ping(context.Background())
	if !errors.Is(err, ErrDBConfig) {
		t.Fatalf("expected ErrDBConfig, got %v", err)
	}
	if strings.Contains(err.Error(), "top-secret-password") {
		t.Fatal("error leaked secret from database url")
	}
}

func TestConnectorWithTxPropagatesPoolError(t *testing.T) {
	c := NewConnector(stubSSMClient{err: errors.New("ssm failed")}, "/pinzoro-lab/dev/database-url")
	err := c.WithTx(context.Background(), func(context.Context, pgx.Tx) error {
		t.Fatal("fn should not be called when pool creation fails")
		return nil
	})
	if !errors.Is(err, ErrSSMRead) {
		t.Fatalf("expected ErrSSMRead, got %v", err)
	}
}

func TestRunInTx(t *testing.T) {
	t.Run("commits when fn succeeds", func(t *testing.T) {
		tx := &fakeTx{}
		err := runInTx(context.Background(), fakeBeginner{tx: tx}, func(_ context.Context, got pgx.Tx) error {
			if got != tx {
				t.Fatal("unexpected tx passed to fn")
			}
			return nil
		})
		if err != nil {
			t.Fatalf("unexpected error: %v", err)
		}
		if !tx.committed || tx.rolledBack {
			t.Fatalf("committed=%v rolledBack=%v, want true/false", tx.committed, tx.rolledBack)
		}
	})

	t.Run("rolls back and returns fn error", func(t *testing.T) {
		tx := &fakeTx{}
		sentinel := errors.New("domain_error")
		err := runInTx(context.Background(), fakeBeginner{tx: tx}, func(context.Context, pgx.Tx) error {
			return sentinel
		})
		if !errors.Is(err, sentinel) {
			t.Fatalf("err = %v, want %v", err, sentinel)
		}
		if tx.committed || !tx.rolledBack {
			t.Fatalf("committed=%v rolledBack=%v, want false/true", tx.committed, tx.rolledBack)
		}
	})

	t.Run("rolls back and rethrows on panic", func(t *testing.T) {
		tx := &fakeTx{}
		var recovered any
		func() {
			defer func() {
				recovered = recover()
			}()
			_ = runInTx(context.Background(), fakeBeginner{tx: tx}, func(context.Context, pgx.Tx) error {
				panic("boom")
			})
		}()

		if recovered != "boom" {
			t.Fatalf("recovered = %v, want boom", recovered)
		}
		if tx.committed || !tx.rolledBack {
			t.Fatalf("committed=%v rolledBack=%v, want false/true", tx.committed, tx.rolledBack)
		}
	})

	t.Run("redacts begin and commit errors", func(t *testing.T) {
		err := runInTx(context.Background(), fakeBeginner{err: errors.New("raw pg begin")}, func(context.Context, pgx.Tx) error {
			return nil
		})
		if !errors.Is(err, ErrDBTx) || strings.Contains(err.Error(), "raw pg") {
			t.Fatalf("unexpected begin error: %v", err)
		}

		tx := &fakeTx{commitErr: errors.New("raw pg commit")}
		err = runInTx(context.Background(), fakeBeginner{tx: tx}, func(context.Context, pgx.Tx) error {
			return nil
		})
		if !errors.Is(err, ErrDBTx) || strings.Contains(err.Error(), "raw pg") {
			t.Fatalf("unexpected commit error: %v", err)
		}
		if !tx.rolledBack {
			t.Fatal("expected rollback when commit fails")
		}
	})

	t.Run("rolls back with uncanceled deadline context when caller ctx is canceled", func(t *testing.T) {
		ctx, cancel := context.WithCancel(context.Background())
		cancel()

		tx := &fakeTx{}
		err := runInTx(ctx, fakeBeginner{tx: tx}, func(context.Context, pgx.Tx) error {
			return context.Canceled
		})
		if !errors.Is(err, context.Canceled) {
			t.Fatalf("err = %v, want context.Canceled", err)
		}
		if !tx.rolledBack {
			t.Fatal("expected rollback to be invoked")
		}
		if tx.rollbackCtxErr != nil {
			t.Fatalf("expected non-canceled rollback context, got err=%v", tx.rollbackCtxErr)
		}
		if !tx.rollbackHasDeadline {
			t.Fatal("expected rollback context to have a deadline")
		}
	})
}
