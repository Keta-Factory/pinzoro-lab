package friend

import (
	"context"
	"errors"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgconn"
	"github.com/jackc/pgx/v5/pgxpool"
)

const (
	StatusPending  = "pending"
	StatusAccepted = "accepted"

	queryTimeout = 10 * time.Second
)

var (
	ErrUserNotFound            = errors.New("user_not_found")
	ErrFriendCodeNotFound      = errors.New("friend_code_not_found")
	ErrFriendshipNotFound      = errors.New("friendship_not_found")
	ErrFriendshipAlreadyExists = errors.New("friendship_already_exists")
	ErrFriendQuery             = errors.New("friend_query_failed")
	ErrFriendCreate            = errors.New("friend_create_failed")
	ErrFriendUpdate            = errors.New("friend_update_failed")
	ErrFriendDelete            = errors.New("friend_delete_failed")
)

type PoolProvider interface {
	Pool(ctx context.Context) (*pgxpool.Pool, error)
}

type LookupResult struct {
	UserID      string `json:"userId"`
	DisplayName string `json:"displayName"`
	FriendCode  string `json:"friendCode"`
}

type FriendshipRow struct {
	FriendshipID string
	RequesterID  string
	AddresseeID  string
	Status       string
	PeerUserID   string
	DisplayName  string
	FriendCode   string
}

type Friendship struct {
	ID          string
	RequesterID string
	AddresseeID string
	Status      string
}

type Repository struct {
	pools PoolProvider
}

func NewRepository(pools PoolProvider) *Repository {
	return &Repository{pools: pools}
}

func (r *Repository) ResolveUserID(ctx context.Context, authSubject string) (string, error) {
	pool, err := r.pools.Pool(ctx)
	if err != nil {
		return "", err
	}

	queryCtx, cancel := context.WithTimeout(ctx, queryTimeout)
	defer cancel()

	var id string
	err = pool.QueryRow(
		queryCtx,
		`SELECT id::text
		 FROM public.users
		 WHERE auth_subject = $1
		 LIMIT 1`,
		authSubject,
	).Scan(&id)
	if err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			return "", ErrUserNotFound
		}
		return "", ErrFriendQuery
	}
	return id, nil
}

func (r *Repository) ListFriendships(ctx context.Context, userID string) ([]FriendshipRow, error) {
	pool, err := r.pools.Pool(ctx)
	if err != nil {
		return nil, err
	}

	queryCtx, cancel := context.WithTimeout(ctx, queryTimeout)
	defer cancel()

	rows, err := pool.Query(
		queryCtx,
		`SELECT
			f.id::text,
			f.requester_id::text,
			f.addressee_id::text,
			f.status,
			u.id::text,
			u.display_name,
			u.friend_code
		 FROM public.friendships f
		 JOIN public.users u
		   ON u.id = CASE WHEN f.requester_id = $1::uuid THEN f.addressee_id ELSE f.requester_id END
		 WHERE f.requester_id = $1::uuid OR f.addressee_id = $1::uuid
		 ORDER BY f.created_at DESC, f.id DESC`,
		userID,
	)
	if err != nil {
		return nil, ErrFriendQuery
	}
	defer rows.Close()

	result := make([]FriendshipRow, 0)
	for rows.Next() {
		var row FriendshipRow
		if err := rows.Scan(
			&row.FriendshipID,
			&row.RequesterID,
			&row.AddresseeID,
			&row.Status,
			&row.PeerUserID,
			&row.DisplayName,
			&row.FriendCode,
		); err != nil {
			return nil, ErrFriendQuery
		}
		result = append(result, row)
	}
	if err := rows.Err(); err != nil {
		return nil, ErrFriendQuery
	}
	return result, nil
}

func (r *Repository) FindUserByFriendCode(ctx context.Context, code string) (LookupResult, error) {
	pool, err := r.pools.Pool(ctx)
	if err != nil {
		return LookupResult{}, err
	}

	queryCtx, cancel := context.WithTimeout(ctx, queryTimeout)
	defer cancel()

	var out LookupResult
	err = pool.QueryRow(
		queryCtx,
		`SELECT id::text, display_name, friend_code
		 FROM public.users
		 WHERE friend_code = $1
		 LIMIT 1`,
		code,
	).Scan(&out.UserID, &out.DisplayName, &out.FriendCode)
	if err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			return LookupResult{}, ErrFriendCodeNotFound
		}
		return LookupResult{}, ErrFriendQuery
	}
	return out, nil
}

func (r *Repository) FindFriendshipBetween(ctx context.Context, userA, userB string) (string, error) {
	pool, err := r.pools.Pool(ctx)
	if err != nil {
		return "", err
	}

	queryCtx, cancel := context.WithTimeout(ctx, queryTimeout)
	defer cancel()

	var id string
	err = pool.QueryRow(
		queryCtx,
		`SELECT id::text
		 FROM public.friendships
		 WHERE (requester_id = $1::uuid AND addressee_id = $2::uuid)
		    OR (requester_id = $2::uuid AND addressee_id = $1::uuid)
		 LIMIT 1`,
		userA,
		userB,
	).Scan(&id)
	if err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			return "", ErrFriendshipNotFound
		}
		return "", ErrFriendQuery
	}
	return id, nil
}

func (r *Repository) CreateFriendship(ctx context.Context, requesterID, addresseeID string) (string, error) {
	pool, err := r.pools.Pool(ctx)
	if err != nil {
		return "", err
	}

	queryCtx, cancel := context.WithTimeout(ctx, queryTimeout)
	defer cancel()

	var id string
	err = pool.QueryRow(
		queryCtx,
		`INSERT INTO public.friendships (requester_id, addressee_id, status)
		 VALUES ($1::uuid, $2::uuid, 'pending')
		 RETURNING id::text`,
		requesterID,
		addresseeID,
	).Scan(&id)
	if err != nil {
		return "", classifyCreateError(err)
	}
	return id, nil
}

func classifyCreateError(err error) error {
	var pgErr *pgconn.PgError
	if errors.As(err, &pgErr) && pgErr.Code == "23505" {
		return ErrFriendshipAlreadyExists
	}
	return ErrFriendCreate
}

func (r *Repository) FindFriendshipByID(ctx context.Context, friendshipID string) (Friendship, error) {
	pool, err := r.pools.Pool(ctx)
	if err != nil {
		return Friendship{}, err
	}

	queryCtx, cancel := context.WithTimeout(ctx, queryTimeout)
	defer cancel()

	var f Friendship
	err = pool.QueryRow(
		queryCtx,
		`SELECT id::text, requester_id::text, addressee_id::text, status
		 FROM public.friendships
		 WHERE id = $1::uuid`,
		friendshipID,
	).Scan(&f.ID, &f.RequesterID, &f.AddresseeID, &f.Status)
	if err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			return Friendship{}, ErrFriendshipNotFound
		}
		return Friendship{}, ErrFriendQuery
	}
	return f, nil
}

func (r *Repository) AcceptFriendship(ctx context.Context, friendshipID, addresseeID string) error {
	pool, err := r.pools.Pool(ctx)
	if err != nil {
		return err
	}

	queryCtx, cancel := context.WithTimeout(ctx, queryTimeout)
	defer cancel()

	tag, err := pool.Exec(
		queryCtx,
		`UPDATE public.friendships
		 SET status = 'accepted'
		 WHERE id = $1::uuid AND addressee_id = $2::uuid`,
		friendshipID,
		addresseeID,
	)
	if err != nil {
		return ErrFriendUpdate
	}
	if tag.RowsAffected() == 0 {
		return ErrFriendshipNotFound
	}
	return nil
}

func (r *Repository) DeleteFriendship(ctx context.Context, friendshipID, userID string) error {
	pool, err := r.pools.Pool(ctx)
	if err != nil {
		return err
	}

	queryCtx, cancel := context.WithTimeout(ctx, queryTimeout)
	defer cancel()

	tag, err := pool.Exec(
		queryCtx,
		`DELETE FROM public.friendships
		 WHERE id = $1::uuid AND (requester_id = $2::uuid OR addressee_id = $2::uuid)`,
		friendshipID,
		userID,
	)
	if err != nil {
		return ErrFriendDelete
	}
	if tag.RowsAffected() == 0 {
		return ErrFriendshipNotFound
	}
	return nil
}
