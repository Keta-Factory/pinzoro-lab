package user

import (
	"context"
	"crypto/rand"
	"errors"
	"math/big"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgconn"
	"github.com/jackc/pgx/v5/pgxpool"
)

const (
	friendCodeAlphabet = "23456789ABCDEFGHJKLMNPQRSTUVWXYZ"
	friendCodeLength   = 8
	maxInsertAttempts  = 3
)

var (
	ErrUserQuery           = errors.New("user_query_failed")
	ErrUserInsert          = errors.New("user_insert_failed")
	ErrUserUpdate          = errors.New("user_update_failed")
	ErrUserNotFound        = errors.New("user_not_found")
	ErrFriendCodeGen       = errors.New("friend_code_gen_failed")
	ErrFriendCodeCollision = errors.New("friend_code_collision")
)

type PoolProvider interface {
	Pool(ctx context.Context) (*pgxpool.Pool, error)
}

type User struct {
	ID           string    `json:"id"`
	AuthProvider string    `json:"authProvider"`
	DisplayName  string    `json:"displayName"`
	FriendCode   string    `json:"friendCode"`
	AvatarURL    *string   `json:"avatarUrl"`
	CreatedAt    time.Time `json:"createdAt"`
}

type UpsertInput struct {
	AuthProvider string
	AuthSubject  string
	DisplayName  string
	AvatarURL    *string
}

type Repository struct {
	pools PoolProvider
}

func NewRepository(pools PoolProvider) *Repository {
	return &Repository{pools: pools}
}

func (r *Repository) FindOrCreate(ctx context.Context, in UpsertInput) (User, error) {
	pool, err := r.pools.Pool(ctx)
	if err != nil {
		return User{}, err
	}

	queryCtx, cancel := context.WithTimeout(ctx, 10*time.Second)
	defer cancel()

	existing, err := scanUser(pool.QueryRow(
		queryCtx,
		`SELECT id::text, auth_provider, display_name, friend_code, avatar_url, created_at
		 FROM public.users
		 WHERE auth_subject = $1`,
		in.AuthSubject,
	))
	if err == nil {
		return existing, nil
	}
	if !errors.Is(err, pgx.ErrNoRows) {
		return User{}, ErrUserQuery
	}

	for attempt := 0; attempt < maxInsertAttempts; attempt++ {
		code, err := generateFriendCode()
		if err != nil {
			return User{}, ErrFriendCodeGen
		}

		created, err := scanUser(pool.QueryRow(
			queryCtx,
			`INSERT INTO public.users (auth_provider, auth_subject, display_name, friend_code, avatar_url)
			 VALUES ($1, $2, $3, $4, $5)
			 ON CONFLICT (auth_subject) DO UPDATE SET auth_subject = EXCLUDED.auth_subject
			 RETURNING id::text, auth_provider, display_name, friend_code, avatar_url, created_at`,
			in.AuthProvider,
			in.AuthSubject,
			in.DisplayName,
			code,
			in.AvatarURL,
		))
		if err == nil {
			return created, nil
		}

		var pgErr *pgconn.PgError
		if errors.As(err, &pgErr) && pgErr.Code == "23505" {
			continue
		}
		return User{}, ErrUserInsert
	}

	return User{}, ErrFriendCodeCollision
}

func (r *Repository) UpdateDisplayName(ctx context.Context, authSubject, displayName string) (User, error) {
	pool, err := r.pools.Pool(ctx)
	if err != nil {
		return User{}, err
	}

	queryCtx, cancel := context.WithTimeout(ctx, 10*time.Second)
	defer cancel()

	updated, err := scanUser(pool.QueryRow(
		queryCtx,
		`UPDATE public.users
		 SET display_name = $2
		 WHERE auth_subject = $1
		 RETURNING id::text, auth_provider, display_name, friend_code, avatar_url, created_at`,
		authSubject,
		displayName,
	))
	if err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			return User{}, ErrUserNotFound
		}
		return User{}, ErrUserUpdate
	}
	return updated, nil
}

func scanUser(row pgx.Row) (User, error) {
	var u User
	err := row.Scan(
		&u.ID,
		&u.AuthProvider,
		&u.DisplayName,
		&u.FriendCode,
		&u.AvatarURL,
		&u.CreatedAt,
	)
	return u, err
}

func generateFriendCode() (string, error) {
	max := big.NewInt(int64(len(friendCodeAlphabet)))
	buf := make([]byte, friendCodeLength)
	for i := range buf {
		n, err := rand.Int(rand.Reader, max)
		if err != nil {
			return "", err
		}
		buf[i] = friendCodeAlphabet[n.Int64()]
	}
	return string(buf), nil
}
