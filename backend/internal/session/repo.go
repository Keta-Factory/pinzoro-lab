package session

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
)

const queryTimeout = 10 * time.Second

var (
	ErrUserNotFound  = errors.New("user_not_found")
	ErrSessionQuery  = errors.New("session_query_failed")
	ErrSessionCreate = errors.New("session_create_failed")
)

type DB interface {
	Pool(ctx context.Context) (*pgxpool.Pool, error)
	WithTx(ctx context.Context, fn func(ctx context.Context, tx pgx.Tx) error) error
}

type Repository struct {
	db DB
}

func NewRepository(db DB) *Repository {
	return &Repository{db: db}
}

func (r *Repository) ResolveUserID(ctx context.Context, authSubject string) (string, error) {
	pool, err := r.db.Pool(ctx)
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
		return "", ErrSessionQuery
	}
	return id, nil
}

func (r *Repository) CreateLocalSession(
	ctx context.Context,
	hostUserID string,
	settingsJSON json.RawMessage,
	participants []LocalParticipantInput,
) (string, error) {
	txCtx, cancel := context.WithTimeout(ctx, queryTimeout)
	defer cancel()

	var sessionID string
	err := r.db.WithTx(txCtx, func(ctx context.Context, tx pgx.Tx) error {
		id, err := createLocalSessionTx(ctx, tx, hostUserID, settingsJSON, participants)
		if err != nil {
			return err
		}
		sessionID = id
		return nil
	})
	if err != nil {
		return "", err
	}
	return sessionID, nil
}

func createLocalSessionTx(
	ctx context.Context,
	tx pgx.Tx,
	hostUserID string,
	settingsJSON json.RawMessage,
	participants []LocalParticipantInput,
) (string, error) {
	var sessionID string
	err := tx.QueryRow(
		ctx,
		`INSERT INTO public.sessions (mode, status, invite_code, host_user_id, settings_json, ended_at)
		 VALUES ('local', 'finished', NULL, $1::uuid, $2::jsonb, now())
		 RETURNING id::text`,
		hostUserID,
		string(settingsJSON),
	).Scan(&sessionID)
	if err != nil {
		return "", ErrSessionCreate
	}

	batch := &pgx.Batch{}
	for i, p := range participants {
		var userID *string
		if i == 0 {
			uid := hostUserID
			userID = &uid
		}
		batch.Queue(
			`INSERT INTO public.session_participants
				(session_id, user_id, display_name, seat_order, initial_chips, added_chips, current_chips)
			 VALUES ($1::uuid, $2::text::uuid, $3, $4, $5, $6, $7)`,
			sessionID,
			userID,
			p.DisplayName,
			p.SeatOrder,
			p.InitialChips,
			p.AddedChips,
			p.CurrentChips,
		)
	}

	br := tx.SendBatch(ctx, batch)
	for range participants {
		if _, err := br.Exec(); err != nil {
			_ = br.Close()
			return "", ErrSessionCreate
		}
	}
	if err := br.Close(); err != nil {
		return "", ErrSessionCreate
	}
	return sessionID, nil
}

func (r *Repository) ListUserSessions(ctx context.Context, userID string, limit int) ([]Session, error) {
	pool, err := r.db.Pool(ctx)
	if err != nil {
		return nil, err
	}

	queryCtx, cancel := context.WithTimeout(ctx, queryTimeout)
	defer cancel()

	rows, err := pool.Query(
		queryCtx,
		`SELECT
			s.id::text,
			s.mode,
			s.status,
			s.invite_code,
			s.host_user_id::text,
			s.settings_json,
			s.created_at,
			s.ended_at
		 FROM public.sessions s
		 WHERE EXISTS (
			SELECT 1
			FROM public.session_participants sp
			WHERE sp.session_id = s.id AND sp.user_id = $1::uuid
		 )
		 ORDER BY s.created_at DESC, s.id DESC
		 LIMIT $2`,
		userID,
		limit,
	)
	if err != nil {
		return nil, ErrSessionQuery
	}
	defer rows.Close()

	sessions := make([]Session, 0)
	for rows.Next() {
		var s Session
		var settingsRaw []byte
		if err := rows.Scan(
			&s.ID,
			&s.Mode,
			&s.Status,
			&s.InviteCode,
			&s.HostUserID,
			&settingsRaw,
			&s.CreatedAt,
			&s.EndedAt,
		); err != nil {
			return nil, ErrSessionQuery
		}
		s.Settings = normalizeStoredSettings(settingsRaw)
		sessions = append(sessions, s)
	}
	if err := rows.Err(); err != nil {
		return nil, ErrSessionQuery
	}
	return sessions, nil
}

func (r *Repository) ListParticipantsBySessionIDs(ctx context.Context, sessionIDs []string) ([]Participant, error) {
	if len(sessionIDs) == 0 {
		return make([]Participant, 0), nil
	}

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
		 WHERE session_id = ANY($1::text[]::uuid[])
		 ORDER BY session_id ASC, seat_order ASC`,
		sessionIDs,
	)
	if err != nil {
		return nil, ErrSessionQuery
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
			return nil, ErrSessionQuery
		}
		participants = append(participants, p)
	}
	if err := rows.Err(); err != nil {
		return nil, ErrSessionQuery
	}
	return participants, nil
}

func (r *Repository) ListRoundsBySessionIDs(ctx context.Context, sessionIDs []string) ([]RoundRow, error) {
	if len(sessionIDs) == 0 {
		return make([]RoundRow, 0), nil
	}

	pool, err := r.db.Pool(ctx)
	if err != nil {
		return nil, err
	}

	queryCtx, cancel := context.WithTimeout(ctx, queryTimeout)
	defer cancel()

	rows, err := pool.Query(
		queryCtx,
		`SELECT session_id::text, game_type, round_no, result_json
		 FROM public.session_rounds
		 WHERE session_id = ANY($1::text[]::uuid[])
		 ORDER BY session_id ASC, round_no ASC`,
		sessionIDs,
	)
	if err != nil {
		return nil, ErrSessionQuery
	}
	defer rows.Close()

	rounds := make([]RoundRow, 0)
	for rows.Next() {
		var row RoundRow
		var resultRaw []byte
		if err := rows.Scan(
			&row.SessionID,
			&row.GameType,
			&row.RoundNo,
			&resultRaw,
		); err != nil {
			return nil, ErrSessionQuery
		}
		row.ResultJSON = append(json.RawMessage(nil), resultRaw...)
		rounds = append(rounds, row)
	}
	if err := rows.Err(); err != nil {
		return nil, ErrSessionQuery
	}
	return rounds, nil
}

func normalizeStoredSettings(raw []byte) json.RawMessage {
	trimmed := bytes.TrimSpace(raw)
	if len(trimmed) == 0 || !json.Valid(trimmed) {
		return json.RawMessage(`{}`)
	}
	return append(json.RawMessage(nil), trimmed...)
}
