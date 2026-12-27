package room

import (
	"context"
	"encoding/json"
	"errors"
	"sort"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgconn"
)

type roundResultPayload struct {
	ChipDeltas map[string]int `json:"chipDeltas"`
}

func (r *Repository) AddParticipantChips(
	ctx context.Context,
	sessionID string,
	participantID string,
	callerUserID string,
	amount int,
) (Participant, error) {
	txCtx, cancel := context.WithTimeout(ctx, queryTimeout)
	defer cancel()

	var updated Participant
	err := r.db.WithTx(txCtx, func(ctx context.Context, tx pgx.Tx) error {
		p, err := addParticipantChipsTx(ctx, tx, sessionID, participantID, callerUserID, amount)
		if err != nil {
			return err
		}
		updated = p
		return nil
	})
	if err != nil {
		return Participant{}, err
	}
	return updated, nil
}

func addParticipantChipsTx(
	ctx context.Context,
	tx pgx.Tx,
	sessionID string,
	participantID string,
	callerUserID string,
	amount int,
) (Participant, error) {
	var hostUserID string
	var status string
	err := tx.QueryRow(
		ctx,
		`SELECT host_user_id::text, status
		 FROM public.sessions
		 WHERE id = $1::uuid AND mode = 'online'
		 FOR UPDATE`,
		sessionID,
	).Scan(&hostUserID, &status)
	if err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			return Participant{}, ErrRoomNotFound
		}
		return Participant{}, ErrRoomQuery
	}
	if hostUserID != callerUserID {
		return Participant{}, ErrForbidden
	}
	if status == StatusFinished {
		return Participant{}, ErrSessionFinished
	}

	var p Participant
	err = tx.QueryRow(
		ctx,
		`UPDATE public.session_participants
		 SET added_chips = added_chips + $1, current_chips = current_chips + $1
		 WHERE id = $2::uuid AND session_id = $3::uuid
		 RETURNING
			id::text,
			session_id::text,
			user_id::text,
			display_name,
			seat_order,
			initial_chips,
			added_chips,
			current_chips`,
		amount,
		participantID,
		sessionID,
	).Scan(
		&p.ID,
		&p.SessionID,
		&p.UserID,
		&p.DisplayName,
		&p.SeatOrder,
		&p.InitialChips,
		&p.AddedChips,
		&p.CurrentChips,
	)
	if err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			return Participant{}, ErrParticipantNotFound
		}
		if isNumericOutOfRange(err) {
			return Participant{}, ErrInvalidChipAmount
		}
		return Participant{}, ErrRoomUpdate
	}
	return p, nil
}

func (r *Repository) SettleOnlineRound(
	ctx context.Context,
	sessionID string,
	callerUserID string,
	in SettleRoundInput,
) (SettleRoundResult, error) {
	txCtx, cancel := context.WithTimeout(ctx, queryTimeout)
	defer cancel()

	var result SettleRoundResult
	err := r.db.WithTx(txCtx, func(ctx context.Context, tx pgx.Tx) error {
		res, err := settleOnlineRoundTx(ctx, tx, sessionID, callerUserID, in)
		if err != nil {
			return err
		}
		result = res
		return nil
	})
	if err != nil {
		return SettleRoundResult{}, err
	}
	return result, nil
}

func settleOnlineRoundTx(
	ctx context.Context,
	tx pgx.Tx,
	sessionID string,
	callerUserID string,
	in SettleRoundInput,
) (SettleRoundResult, error) {
	var hostUserID string
	var status string
	var settingsRaw []byte
	err := tx.QueryRow(
		ctx,
		`SELECT host_user_id::text, status, settings_json
		 FROM public.sessions
		 WHERE id = $1::uuid AND mode = 'online'
		 FOR UPDATE`,
		sessionID,
	).Scan(&hostUserID, &status, &settingsRaw)
	if err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			return SettleRoundResult{}, ErrRoomNotFound
		}
		return SettleRoundResult{}, ErrRoomQuery
	}
	if hostUserID != callerUserID {
		return SettleRoundResult{}, ErrForbidden
	}
	if status == StatusFinished {
		return SettleRoundResult{}, ErrSessionFinished
	}

	requiredIDs := collectRoundParticipantIDs(in)
	var matchedCount int
	err = tx.QueryRow(
		ctx,
		`SELECT COUNT(*)::int
		 FROM public.session_participants
		 WHERE session_id = $1::uuid AND id = ANY($2::text[]::uuid[])`,
		sessionID,
		requiredIDs,
	).Scan(&matchedCount)
	if err != nil {
		return SettleRoundResult{}, ErrRoomQuery
	}
	if matchedCount != len(requiredIDs) {
		return SettleRoundResult{}, ErrInvalidParticipant
	}

	deltas := in.ChipDeltas
	if deltas == nil {
		deltas = map[string]int{}
	}
	resultBytes, err := json.Marshal(roundResultPayload{ChipDeltas: deltas})
	if err != nil {
		return SettleRoundResult{}, ErrRoomUpdate
	}

	var insertedID string
	err = tx.QueryRow(
		ctx,
		`INSERT INTO public.session_rounds
			(session_id, game_type, cycle_no, round_no, parent_participant_id, result_json)
		 VALUES ($1::uuid, $2, $3, $4, $5::uuid, $6::jsonb)
		 ON CONFLICT (session_id, round_no) DO NOTHING
		 RETURNING id::text`,
		sessionID,
		in.GameType,
		in.CycleNo,
		in.RoundNo,
		in.ParentParticipantID,
		string(resultBytes),
	).Scan(&insertedID)
	if err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			return SettleRoundResult{RoundNo: in.RoundNo, Applied: false}, nil
		}
		return SettleRoundResult{}, ErrRoomUpdate
	}

	deltaIDs := make([]string, 0, len(deltas))
	for participantID, delta := range deltas {
		if delta != 0 {
			deltaIDs = append(deltaIDs, participantID)
		}
	}
	sort.Strings(deltaIDs)

	for _, participantID := range deltaIDs {
		tag, err := tx.Exec(
			ctx,
			`UPDATE public.session_participants
			 SET current_chips = current_chips + $1
			 WHERE id = $2::uuid AND session_id = $3::uuid`,
			deltas[participantID],
			participantID,
			sessionID,
		)
		if err != nil {
			if isNumericOutOfRange(err) {
				return SettleRoundResult{}, ErrInvalidRoundInput
			}
			return SettleRoundResult{}, ErrRoomUpdate
		}
		if tag.RowsAffected() != 1 {
			return SettleRoundResult{}, ErrRoomUpdate
		}
	}

	clearedSettings, needsClear, err := clearPendingSettlement(settingsRaw)
	if err != nil {
		return SettleRoundResult{}, ErrRoomUpdate
	}
	if needsClear {
		tag, err := tx.Exec(
			ctx,
			`UPDATE public.sessions
			 SET settings_json = $2::jsonb
			 WHERE id = $1::uuid AND mode = 'online'`,
			sessionID,
			string(clearedSettings),
		)
		if err != nil || tag.RowsAffected() != 1 {
			return SettleRoundResult{}, ErrRoomUpdate
		}
	}

	return SettleRoundResult{RoundNo: in.RoundNo, Applied: true}, nil
}

func isNumericOutOfRange(err error) bool {
	var pgErr *pgconn.PgError
	return errors.As(err, &pgErr) && pgErr.Code == "22003"
}
