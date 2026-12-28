package room

import (
	"bytes"
	"context"
	"crypto/rand"
	"encoding/json"
	"errors"
	"math/big"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgconn"
	"github.com/jackc/pgx/v5/pgxpool"
)

const (
	inviteCodeAlphabet   = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"
	inviteCodeLength     = 6
	maxInviteCodeRetries = 5
	queryTimeout         = 10 * time.Second
)

var (
	ErrUserNotFound        = errors.New("user_not_found")
	ErrRoomNotFound        = errors.New("room_not_found")
	ErrSessionNotFound     = errors.New("session_not_found")
	ErrInviteCodeGen       = errors.New("invite_code_gen_failed")
	ErrInviteCodeCollision = errors.New("invite_code_collision")
	ErrInviteCodeInUse     = errors.New("invite_code_in_use")
	ErrRoomQuery           = errors.New("room_query_failed")
	ErrRoomCreate          = errors.New("room_create_failed")
	ErrRoomUpdate          = errors.New("room_update_failed")
)

type DB interface {
	Pool(ctx context.Context) (*pgxpool.Pool, error)
	WithTx(ctx context.Context, fn func(ctx context.Context, tx pgx.Tx) error) error
}

type Repository struct {
	db           DB
	generateCode func() (string, error)
}

func NewRepository(db DB) *Repository {
	return &Repository{
		db:           db,
		generateCode: generateInviteCode,
	}
}

func (r *Repository) ResolveUser(ctx context.Context, authSubject string) (UserInfo, error) {
	pool, err := r.db.Pool(ctx)
	if err != nil {
		return UserInfo{}, err
	}

	queryCtx, cancel := context.WithTimeout(ctx, queryTimeout)
	defer cancel()

	var u UserInfo
	err = pool.QueryRow(
		queryCtx,
		`SELECT id::text, display_name
		 FROM public.users
		 WHERE auth_subject = $1
		 LIMIT 1`,
		authSubject,
	).Scan(&u.ID, &u.DisplayName)
	if err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			return UserInfo{}, ErrUserNotFound
		}
		return UserInfo{}, ErrRoomQuery
	}
	return u, nil
}

func (r *Repository) CreateOnlineRoom(
	ctx context.Context,
	host UserInfo,
	customInviteCode string,
	initialChips int,
	settingsJSON json.RawMessage,
) (Session, error) {
	txCtx, cancel := context.WithTimeout(ctx, queryTimeout)
	defer cancel()

	if customInviteCode != "" {
		var created Session
		err := r.db.WithTx(txCtx, func(ctx context.Context, tx pgx.Tx) error {
			sess, err := createOnlineRoomTx(ctx, tx, host, customInviteCode, initialChips, settingsJSON)
			if err != nil {
				return err
			}
			created = sess
			return nil
		})
		if err != nil {
			if errors.Is(err, ErrInviteCodeCollision) {
				return Session{}, ErrInviteCodeInUse
			}
			return Session{}, err
		}
		return created, nil
	}

	gen := r.generateCode
	if gen == nil {
		gen = generateInviteCode
	}

	for attempt := 0; attempt <= maxInviteCodeRetries; attempt++ {
		code, err := gen()
		if err != nil {
			return Session{}, ErrInviteCodeGen
		}

		var created Session
		err = r.db.WithTx(txCtx, func(ctx context.Context, tx pgx.Tx) error {
			sess, err := createOnlineRoomTx(ctx, tx, host, code, initialChips, settingsJSON)
			if err != nil {
				return err
			}
			created = sess
			return nil
		})
		if err == nil {
			return created, nil
		}
		if errors.Is(err, ErrInviteCodeCollision) {
			continue
		}
		return Session{}, err
	}

	return Session{}, ErrInviteCodeCollision
}

func createOnlineRoomTx(
	ctx context.Context,
	tx pgx.Tx,
	host UserInfo,
	inviteCode string,
	initialChips int,
	settingsJSON json.RawMessage,
) (Session, error) {
	sess, err := scanSession(tx.QueryRow(
		ctx,
		`INSERT INTO public.sessions (mode, status, invite_code, host_user_id, settings_json)
		 VALUES ('online', 'waiting', $1, $2::uuid, $3::jsonb)
		 RETURNING
			id::text,
			mode,
			status,
			invite_code,
			host_user_id::text,
			settings_json,
			created_at,
			ended_at`,
		inviteCode,
		host.ID,
		string(settingsJSON),
	))
	if err != nil {
		var pgErr *pgconn.PgError
		if errors.As(err, &pgErr) && pgErr.Code == "23505" {
			return Session{}, ErrInviteCodeCollision
		}
		return Session{}, ErrRoomCreate
	}

	if _, err := tx.Exec(
		ctx,
		`INSERT INTO public.session_participants
			(session_id, user_id, display_name, seat_order, initial_chips, added_chips, current_chips)
		 VALUES ($1::uuid, $2::uuid, $3, 0, $4, 0, $4)`,
		sess.ID,
		host.ID,
		host.DisplayName,
		initialChips,
	); err != nil {
		return Session{}, ErrRoomCreate
	}

	return sess, nil
}

func (r *Repository) JoinByInviteCode(ctx context.Context, user UserInfo, inviteCode string) (JoinRoomResult, error) {
	txCtx, cancel := context.WithTimeout(ctx, queryTimeout)
	defer cancel()

	var result JoinRoomResult
	err := r.db.WithTx(txCtx, func(ctx context.Context, tx pgx.Tx) error {
		res, err := joinByInviteCodeTx(ctx, tx, user, inviteCode)
		if err != nil {
			return err
		}
		result = res
		return nil
	})
	if err != nil {
		return JoinRoomResult{}, err
	}
	return result, nil
}

func joinByInviteCodeTx(
	ctx context.Context,
	tx pgx.Tx,
	user UserInfo,
	inviteCode string,
) (JoinRoomResult, error) {
	var sessionID string
	var settingsRaw []byte
	err := tx.QueryRow(
		ctx,
		`SELECT id::text, settings_json
		 FROM public.sessions
		 WHERE invite_code = $1 AND mode = 'online' AND status = 'waiting'
		 FOR UPDATE`,
		inviteCode,
	).Scan(&sessionID, &settingsRaw)
	if err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			return JoinRoomResult{}, ErrSessionNotFound
		}
		return JoinRoomResult{}, ErrRoomQuery
	}

	var alreadyJoined bool
	err = tx.QueryRow(
		ctx,
		`SELECT EXISTS (
			SELECT 1
			FROM public.session_participants
			WHERE session_id = $1::uuid AND user_id = $2::uuid
		 )`,
		sessionID,
		user.ID,
	).Scan(&alreadyJoined)
	if err != nil {
		return JoinRoomResult{}, ErrRoomQuery
	}
	if alreadyJoined {
		return JoinRoomResult{SessionID: sessionID, Joined: false}, nil
	}

	var nextSeat int
	err = tx.QueryRow(
		ctx,
		`SELECT COALESCE(MAX(seat_order), -1) + 1
		 FROM public.session_participants
		 WHERE session_id = $1::uuid`,
		sessionID,
	).Scan(&nextSeat)
	if err != nil {
		return JoinRoomResult{}, ErrRoomQuery
	}

	initialChips := extractInitialChips(settingsRaw)
	if _, err := tx.Exec(
		ctx,
		`INSERT INTO public.session_participants
			(session_id, user_id, display_name, seat_order, initial_chips, added_chips, current_chips)
		 VALUES ($1::uuid, $2::uuid, $3, $4, $5, 0, $5)`,
		sessionID,
		user.ID,
		user.DisplayName,
		nextSeat,
		initialChips,
	); err != nil {
		return JoinRoomResult{}, ErrRoomCreate
	}

	return JoinRoomResult{SessionID: sessionID, Joined: true}, nil
}

func (r *Repository) FindOnlineSession(ctx context.Context, sessionID string) (Session, error) {
	pool, err := r.db.Pool(ctx)
	if err != nil {
		return Session{}, err
	}

	queryCtx, cancel := context.WithTimeout(ctx, queryTimeout)
	defer cancel()

	sess, err := scanSession(pool.QueryRow(
		queryCtx,
		`SELECT
			id::text,
			mode,
			status,
			invite_code,
			host_user_id::text,
			settings_json,
			created_at,
			ended_at
		 FROM public.sessions
		 WHERE id = $1::uuid AND mode = 'online'`,
		sessionID,
	))
	if err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			return Session{}, ErrRoomNotFound
		}
		return Session{}, ErrRoomQuery
	}
	return sess, nil
}

func (r *Repository) ListParticipants(ctx context.Context, sessionID string) ([]Participant, error) {
	pool, err := r.db.Pool(ctx)
	if err != nil {
		return nil, err
	}

	queryCtx, cancel := context.WithTimeout(ctx, queryTimeout)
	defer cancel()

	rows, err := pool.Query(
		queryCtx,
		`SELECT
			id::text,
			session_id::text,
			user_id::text,
			display_name,
			seat_order,
			initial_chips,
			added_chips,
			current_chips
		 FROM public.session_participants
		 WHERE session_id = $1::uuid
		 ORDER BY seat_order ASC`,
		sessionID,
	)
	if err != nil {
		return nil, ErrRoomQuery
	}
	defer rows.Close()

	participants := make([]Participant, 0)
	for rows.Next() {
		var p Participant
		if err := rows.Scan(
			&p.ID,
			&p.SessionID,
			&p.UserID,
			&p.DisplayName,
			&p.SeatOrder,
			&p.InitialChips,
			&p.AddedChips,
			&p.CurrentChips,
		); err != nil {
			return nil, ErrRoomQuery
		}
		participants = append(participants, p)
	}
	if err := rows.Err(); err != nil {
		return nil, ErrRoomQuery
	}
	return participants, nil
}

func (r *Repository) GetRoundSummary(ctx context.Context, sessionID string) (int, *LastRoundSummary, error) {
	pool, err := r.db.Pool(ctx)
	if err != nil {
		return 0, nil, err
	}

	queryCtx, cancel := context.WithTimeout(ctx, queryTimeout)
	defer cancel()

	var last LastRoundSummary
	var roundCount int
	err = pool.QueryRow(
		queryCtx,
		`SELECT
			round_no,
			cycle_no,
			parent_participant_id::text,
			COUNT(*) OVER()::int
		 FROM public.session_rounds
		 WHERE session_id = $1::uuid
		 ORDER BY round_no DESC
		 LIMIT 1`,
		sessionID,
	).Scan(&last.RoundNo, &last.CycleNo, &last.ParentParticipantID, &roundCount)
	if err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			return 0, nil, nil
		}
		return 0, nil, ErrRoomQuery
	}
	return roundCount, &last, nil
}

func (r *Repository) UpdateOnlineRoom(
	ctx context.Context,
	sessionID string,
	hostUserID string,
	patch UpdateRoomInput,
) (Session, error) {
	txCtx, cancel := context.WithTimeout(ctx, queryTimeout)
	defer cancel()

	var updated Session
	err := r.db.WithTx(txCtx, func(ctx context.Context, tx pgx.Tx) error {
		sess, err := updateOnlineRoomTx(ctx, tx, sessionID, hostUserID, patch)
		if err != nil {
			return err
		}
		updated = sess
		return nil
	})
	if err != nil {
		return Session{}, err
	}
	return updated, nil
}

func updateOnlineRoomTx(
	ctx context.Context,
	tx pgx.Tx,
	sessionID string,
	hostUserID string,
	patch UpdateRoomInput,
) (Session, error) {
	current, err := scanSession(tx.QueryRow(
		ctx,
		`SELECT
			id::text,
			mode,
			status,
			invite_code,
			host_user_id::text,
			settings_json,
			created_at,
			ended_at
		 FROM public.sessions
		 WHERE id = $1::uuid AND mode = 'online'
		 FOR UPDATE`,
		sessionID,
	))
	if err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			return Session{}, ErrRoomNotFound
		}
		return Session{}, ErrRoomQuery
	}
	if current.HostUserID != hostUserID {
		return Session{}, ErrForbidden
	}

	mergedSettings, err := mergeSettingsJSON(current.Settings, patch)
	if err != nil {
		return Session{}, err
	}

	nextStatus := current.Status
	if patch.Status != nil {
		nextStatus = *patch.Status
	}

	updated, err := scanSession(tx.QueryRow(
		ctx,
		`UPDATE public.sessions
		 SET
			status = $2,
			invite_code = CASE WHEN $2 = 'finished' THEN NULL ELSE invite_code END,
			settings_json = $3::jsonb,
			ended_at = CASE WHEN $2 = 'finished' THEN COALESCE(ended_at, now()) ELSE ended_at END
		 WHERE id = $1::uuid AND mode = 'online'
		 RETURNING
			id::text,
			mode,
			status,
			invite_code,
			host_user_id::text,
			settings_json,
			created_at,
			ended_at`,
		sessionID,
		nextStatus,
		string(mergedSettings),
	))
	if err != nil {
		return Session{}, ErrRoomUpdate
	}
	return updated, nil
}

func scanSession(row pgx.Row) (Session, error) {
	var s Session
	var settingsRaw []byte
	if err := row.Scan(
		&s.ID,
		&s.Mode,
		&s.Status,
		&s.InviteCode,
		&s.HostUserID,
		&settingsRaw,
		&s.CreatedAt,
		&s.EndedAt,
	); err != nil {
		return Session{}, err
	}
	s.Settings = normalizeStoredSettings(settingsRaw)
	return s, nil
}

func normalizeStoredSettings(raw []byte) json.RawMessage {
	trimmed := bytes.TrimSpace(raw)
	if len(trimmed) == 0 || !json.Valid(trimmed) {
		return json.RawMessage(`{}`)
	}
	return append(json.RawMessage(nil), trimmed...)
}

func generateInviteCode() (string, error) {
	max := big.NewInt(int64(len(inviteCodeAlphabet)))
	buf := make([]byte, inviteCodeLength)
	for i := range buf {
		n, err := rand.Int(rand.Reader, max)
		if err != nil {
			return "", err
		}
		buf[i] = inviteCodeAlphabet[n.Int64()]
	}
	return string(buf), nil
}
