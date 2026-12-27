package ws

import (
	"context"
	"errors"
	"strings"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
)

const membershipQueryTimeout = 10 * time.Second

var (
	ErrMembershipPool  = errors.New("membership_pool_failed")
	ErrMembershipQuery = errors.New("membership_query_failed")
)

type RoomMembershipChecker interface {
	IsRoomMember(ctx context.Context, roomID, authSubject string) (bool, error)
}

type PoolProvider interface {
	Pool(ctx context.Context) (*pgxpool.Pool, error)
}

type rowQuerier interface {
	QueryRow(ctx context.Context, sql string, args ...any) pgx.Row
}

type PGMembershipChecker struct {
	pools PoolProvider
}

func NewPGMembershipChecker(pools PoolProvider) *PGMembershipChecker {
	return &PGMembershipChecker{pools: pools}
}

func (c *PGMembershipChecker) IsRoomMember(ctx context.Context, roomID, authSubject string) (bool, error) {
	normalizedRoomID := strings.ToLower(strings.TrimSpace(roomID))
	subject := strings.TrimSpace(authSubject)
	if !isValidUUID(normalizedRoomID) || subject == "" {
		return false, nil
	}
	if c == nil || c.pools == nil {
		return false, ErrMembershipPool
	}

	pool, err := c.pools.Pool(ctx)
	if err != nil || pool == nil {
		return false, ErrMembershipPool
	}
	return checkRoomMembership(ctx, pool, normalizedRoomID, subject)
}

func checkRoomMembership(ctx context.Context, q rowQuerier, roomID, authSubject string) (bool, error) {
	queryCtx, cancel := context.WithTimeout(ctx, membershipQueryTimeout)
	defer cancel()

	var isMember bool
	err := q.QueryRow(
		queryCtx,
		`SELECT EXISTS (
			SELECT 1
			FROM public.users u
			JOIN public.sessions s
				ON s.id = $1::uuid
				AND s.mode = 'online'
			WHERE u.auth_subject = $2
				AND (
					s.host_user_id = u.id
					OR EXISTS (
						SELECT 1
						FROM public.session_participants sp
						WHERE sp.session_id = s.id
							AND sp.user_id = u.id
					)
				)
		)`,
		roomID,
		authSubject,
	).Scan(&isMember)
	if err != nil {
		return false, ErrMembershipQuery
	}
	return isMember, nil
}

func isValidUUID(s string) bool {
	if len(s) != 36 {
		return false
	}
	for i := 0; i < len(s); i++ {
		c := s[i]
		if i == 8 || i == 13 || i == 18 || i == 23 {
			if c != '-' {
				return false
			}
			continue
		}
		if !((c >= '0' && c <= '9') || (c >= 'a' && c <= 'f') || (c >= 'A' && c <= 'F')) {
			return false
		}
	}
	return true
}
