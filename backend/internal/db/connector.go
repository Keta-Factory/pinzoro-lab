package db

import (
	"context"
	"errors"
	"sync"
	"time"

	"github.com/aws/aws-sdk-go-v2/aws"
	"github.com/aws/aws-sdk-go-v2/service/ssm"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
)

var (
	ErrSSMRead   = errors.New("ssm_read_failed")
	ErrDBConfig  = errors.New("db_config_failed")
	ErrDBConnect = errors.New("db_connect_failed")
	ErrDBQuery   = errors.New("db_query_failed")
	ErrDBTx      = errors.New("db_tx_failed")
)

type txBeginner interface {
	Begin(ctx context.Context) (pgx.Tx, error)
}

type SSMClient interface {
	GetParameter(ctx context.Context, params *ssm.GetParameterInput, optFns ...func(*ssm.Options)) (*ssm.GetParameterOutput, error)
}

type Connector struct {
	ssmClient SSMClient
	paramName string

	mu   sync.Mutex
	pool *pgxpool.Pool
}

func NewConnector(ssmClient SSMClient, paramName string) *Connector {
	return &Connector{
		ssmClient: ssmClient,
		paramName: paramName,
	}
}

func (c *Connector) Pool(ctx context.Context) (*pgxpool.Pool, error) {
	return c.getPool(ctx)
}

func (c *Connector) Ping(ctx context.Context) error {
	pool, err := c.getPool(ctx)
	if err != nil {
		return err
	}

	queryCtx, cancel := context.WithTimeout(ctx, 10*time.Second)
	defer cancel()

	var one int
	if err := pool.QueryRow(queryCtx, "SELECT 1").Scan(&one); err != nil {
		return ErrDBQuery
	}
	if one != 1 {
		return ErrDBQuery
	}
	return nil
}

func (c *Connector) WithTx(ctx context.Context, fn func(ctx context.Context, tx pgx.Tx) error) error {
	pool, err := c.getPool(ctx)
	if err != nil {
		return err
	}
	return runInTx(ctx, pool, fn)
}

func runInTx(ctx context.Context, beginner txBeginner, fn func(ctx context.Context, tx pgx.Tx) error) error {
	tx, err := beginner.Begin(ctx)
	if err != nil {
		return ErrDBTx
	}

	committed := false
	defer func() {
		if !committed {
			rbCtx, cancel := context.WithTimeout(context.WithoutCancel(ctx), 5*time.Second)
			defer cancel()
			_ = tx.Rollback(rbCtx)
		}
	}()

	if err := fn(ctx, tx); err != nil {
		return err
	}

	if err := tx.Commit(ctx); err != nil {
		return ErrDBTx
	}
	committed = true
	return nil
}

func (c *Connector) getPool(ctx context.Context) (*pgxpool.Pool, error) {
	c.mu.Lock()
	defer c.mu.Unlock()

	if c.pool != nil {
		return c.pool, nil
	}

	out, err := c.ssmClient.GetParameter(ctx, &ssm.GetParameterInput{
		Name:           aws.String(c.paramName),
		WithDecryption: aws.Bool(true),
	})
	if err != nil || out.Parameter == nil || out.Parameter.Value == nil || *out.Parameter.Value == "" {
		return nil, ErrSSMRead
	}

	cfg, err := pgxpool.ParseConfig(*out.Parameter.Value)
	if err != nil {
		return nil, ErrDBConfig
	}
	cfg.MaxConns = 2
	cfg.MinConns = 0
	cfg.MaxConnIdleTime = 30 * time.Second

	pool, err := pgxpool.NewWithConfig(ctx, cfg)
	if err != nil {
		return nil, ErrDBConnect
	}

	c.pool = pool
	return c.pool, nil
}
