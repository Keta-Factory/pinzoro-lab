package ws

import (
	"context"
	"encoding/json"
	"errors"
	"strings"
	"time"
)

const (
	typeDBChanged = "db_changed"
	notifyTimeout = 3 * time.Second
)

type dbChangedPayload struct {
	Type      string `json:"type"`
	SessionID string `json:"sessionId"`
	Reason    string `json:"reason"`
}

type RoomNotifier struct {
	store       ConnectionStore
	broadcaster Broadcaster
	onErr       func(error)
}

func NewRoomNotifier(store ConnectionStore, broadcaster Broadcaster, onErr func(error)) *RoomNotifier {
	return &RoomNotifier{
		store:       store,
		broadcaster: broadcaster,
		onErr:       onErr,
	}
}

func (n *RoomNotifier) NotifyRoomUpdated(ctx context.Context, sessionID, reason string) {
	if n == nil || n.store == nil || n.broadcaster == nil {
		return
	}
	roomID := strings.ToLower(strings.TrimSpace(sessionID))
	if roomID == "" {
		return
	}

	notifyCtx, cancel := context.WithTimeout(ctx, notifyTimeout)
	defer cancel()

	targets, err := n.store.ListConnectionIDsByRoom(notifyCtx, roomID)
	if err != nil {
		n.logErr(err)
		return
	}
	if len(targets) == 0 {
		return
	}

	payload, err := json.Marshal(dbChangedPayload{
		Type:      typeDBChanged,
		SessionID: roomID,
		Reason:    reason,
	})
	if err != nil {
		n.logErr(err)
		return
	}

	for _, targetID := range targets {
		if err := n.broadcaster.PostToConnection(notifyCtx, targetID, payload); err != nil {
			if errors.Is(err, ErrConnectionGone) {
				if delErr := n.store.Delete(notifyCtx, roomID, targetID); delErr != nil {
					n.logErr(delErr)
				}
				continue
			}
			n.logErr(err)
		}
	}
}

func (n *RoomNotifier) logErr(err error) {
	if n.onErr != nil && err != nil {
		n.onErr(err)
	}
}
