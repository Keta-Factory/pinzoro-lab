package ws

import (
	"context"
	"encoding/json"
	"errors"
	"strings"
	"testing"

	"github.com/Keta-Factory/pinzoro-lab/backend/internal/room"
	"github.com/aws/aws-sdk-go-v2/aws"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
)

var _ room.RoomNotifier = (*RoomNotifier)(nil)

type fakeRow struct {
	scan func(dest ...any) error
}

func (r fakeRow) Scan(dest ...any) error {
	return r.scan(dest...)
}

type fakeQuerier struct {
	sql  string
	args []any
	row  pgx.Row
}

func (q *fakeQuerier) QueryRow(_ context.Context, sql string, args ...any) pgx.Row {
	q.sql = sql
	q.args = append([]any(nil), args...)
	return q.row
}

type fakePoolProvider struct {
	pool   *pgxpool.Pool
	err    error
	called bool
}

func (p *fakePoolProvider) Pool(context.Context) (*pgxpool.Pool, error) {
	p.called = true
	return p.pool, p.err
}

func TestRoomNotifierBroadcastAndCleanup(t *testing.T) {
	store := &stubStore{
		connsByRoom: map[string][]string{
			testRoomUUID: {"conn-1", "conn-2", "conn-gone"},
		},
	}
	bc := &stubBroadcaster{
		goneIDs: map[string]bool{"conn-gone": true},
	}
	var logged []error
	notifier := NewRoomNotifier(store, bc, func(err error) {
		logged = append(logged, err)
	})

	notifier.NotifyRoomUpdated(context.Background(), strings.ToUpper(testRoomUUID), room.ReasonRoundSettled)

	if len(bc.sent) != 2 {
		t.Fatalf("expected 2 recipients, got %d", len(bc.sent))
	}
	for _, id := range []string{"conn-1", "conn-2"} {
		var got dbChangedPayload
		if err := json.Unmarshal(bc.sent[id], &got); err != nil {
			t.Fatalf("invalid json for %s: %v", id, err)
		}
		if got.Type != "db_changed" || got.SessionID != testRoomUUID || got.Reason != room.ReasonRoundSettled {
			t.Fatalf("unexpected payload for %s: %+v", id, got)
		}
	}
	if len(store.deletedPairs) != 1 || store.deletedPairs[0] != [2]string{testRoomUUID, "conn-gone"} {
		t.Fatalf("expected stale connection deletion, got %+v", store.deletedPairs)
	}
	if len(logged) != 0 {
		t.Fatalf("expected no error callback, got %v", logged)
	}
}

func TestRoomNotifierEdgeCasesAndErrors(t *testing.T) {
	t.Run("transient PostToConnection error logs and continues to remaining targets", func(t *testing.T) {
		store := &stubStore{
			connsByRoom: map[string][]string{
				testRoomUUID: {"conn-fail", "conn-ok"},
			},
		}
		bc := &stubBroadcaster{
			failErrBy: map[string]error{"conn-fail": ErrPostToConnection},
		}
		var logged []error
		notifier := NewRoomNotifier(store, bc, func(err error) {
			logged = append(logged, err)
		})

		notifier.NotifyRoomUpdated(context.Background(), testRoomUUID, room.ReasonChipsAdded)

		if len(bc.sent) != 1 || bc.sent["conn-ok"] == nil {
			t.Fatalf("expected conn-ok to receive payload, sent=%v", bc.sent)
		}
		if len(logged) != 1 || !errors.Is(logged[0], ErrPostToConnection) {
			t.Fatalf("expected ErrPostToConnection callback, got %v", logged)
		}
	})

	t.Run("store list error invokes onErr without panic", func(t *testing.T) {
		store := &stubStore{listErr: ErrDynamoQuery}
		bc := &stubBroadcaster{}
		var logged []error
		notifier := NewRoomNotifier(store, bc, func(err error) {
			logged = append(logged, err)
		})

		notifier.NotifyRoomUpdated(context.Background(), testRoomUUID, room.ReasonSessionUpdated)

		if len(bc.sent) != 0 {
			t.Fatalf("expected no sends, got %d", len(bc.sent))
		}
		if len(logged) != 1 || !errors.Is(logged[0], ErrDynamoQuery) {
			t.Fatalf("expected ErrDynamoQuery callback, got %v", logged)
		}
	})

	t.Run("gone delete error invokes onErr without panic", func(t *testing.T) {
		store := &stubStore{
			connsByRoom: map[string][]string{testRoomUUID: {"conn-gone"}},
			delErr:      ErrDynamoDelete,
		}
		bc := &stubBroadcaster{goneIDs: map[string]bool{"conn-gone": true}}
		var logged []error
		notifier := NewRoomNotifier(store, bc, func(err error) {
			logged = append(logged, err)
		})

		notifier.NotifyRoomUpdated(context.Background(), testRoomUUID, room.ReasonParticipantJoined)

		if len(logged) != 1 || !errors.Is(logged[0], ErrDynamoDelete) {
			t.Fatalf("expected ErrDynamoDelete callback, got %v", logged)
		}
	})

	t.Run("empty sessionID or empty room connections are no-op", func(t *testing.T) {
		store := &stubStore{connsByRoom: map[string][]string{}}
		bc := &stubBroadcaster{}
		var logged []error
		notifier := NewRoomNotifier(store, bc, func(err error) {
			logged = append(logged, err)
		})

		notifier.NotifyRoomUpdated(context.Background(), "   ", room.ReasonSessionUpdated)
		notifier.NotifyRoomUpdated(context.Background(), testRoomUUID, room.ReasonSessionUpdated)

		if len(bc.sent) != 0 || len(logged) != 0 {
			t.Fatalf("expected no-op, sent=%d logged=%v", len(bc.sent), logged)
		}
	})

	t.Run("nil dependencies or nil onErr do not panic", func(t *testing.T) {
		var nilNotifier *RoomNotifier
		nilNotifier.NotifyRoomUpdated(context.Background(), testRoomUUID, room.ReasonSessionUpdated)

		NewRoomNotifier(nil, nil, nil).NotifyRoomUpdated(context.Background(), testRoomUUID, room.ReasonSessionUpdated)

		store := &stubStore{listErr: ErrDynamoQuery}
		NewRoomNotifier(store, &stubBroadcaster{}, nil).NotifyRoomUpdated(context.Background(), testRoomUUID, room.ReasonSessionUpdated)
	})
}

func TestPGMembershipChecker(t *testing.T) {
	t.Run("checkRoomMembership returns true for member and passes expected args", func(t *testing.T) {
		q := &fakeQuerier{
			row: fakeRow{scan: func(dest ...any) error {
				*(dest[0].(*bool)) = true
				return nil
			}},
		}

		ok, err := checkRoomMembership(context.Background(), q, testRoomUUID, "user_host")
		if err != nil || !ok {
			t.Fatalf("got ok=%v err=%v, want true nil", ok, err)
		}
		if len(q.args) != 2 || q.args[0] != testRoomUUID || q.args[1] != "user_host" {
			t.Fatalf("unexpected query args: %#v", q.args)
		}
		if !strings.Contains(q.sql, "mode = 'online'") || !strings.Contains(q.sql, "session_participants") {
			t.Fatalf("unexpected query sql: %s", q.sql)
		}
	})

	t.Run("checkRoomMembership returns false for non-member", func(t *testing.T) {
		q := &fakeQuerier{
			row: fakeRow{scan: func(dest ...any) error {
				*(dest[0].(*bool)) = false
				return nil
			}},
		}

		ok, err := checkRoomMembership(context.Background(), q, testRoomUUID, "user_other")
		if err != nil || ok {
			t.Fatalf("got ok=%v err=%v, want false nil", ok, err)
		}
	})

	t.Run("checkRoomMembership masks raw DB error as ErrMembershipQuery", func(t *testing.T) {
		q := &fakeQuerier{
			row: fakeRow{scan: func(_ ...any) error {
				return errors.New("postgres://secret@db.internal:5432/pinzoro")
			}},
		}

		ok, err := checkRoomMembership(context.Background(), q, testRoomUUID, "user_1")
		if ok || !errors.Is(err, ErrMembershipQuery) {
			t.Fatalf("got ok=%v err=%v, want false ErrMembershipQuery", ok, err)
		}
		if strings.Contains(err.Error(), "secret") {
			t.Fatalf("raw DB error leaked: %v", err)
		}
	})

	t.Run("IsRoomMember returns false on invalid uuid or blank subject without calling pool", func(t *testing.T) {
		pools := &fakePoolProvider{err: errors.New("should not be called")}
		checker := NewPGMembershipChecker(pools)

		ok, err := checker.IsRoomMember(context.Background(), "not-a-uuid", "user_1")
		if err != nil || ok || pools.called {
			t.Fatalf("invalid uuid: ok=%v err=%v called=%v", ok, err, pools.called)
		}

		ok, err = checker.IsRoomMember(context.Background(), testRoomUUID, "   ")
		if err != nil || ok || pools.called {
			t.Fatalf("blank subject: ok=%v err=%v called=%v", ok, err, pools.called)
		}
	})

	t.Run("IsRoomMember guards nil receiver, nil provider, nil pool, and masks pool error", func(t *testing.T) {
		var nilChecker *PGMembershipChecker
		if ok, err := nilChecker.IsRoomMember(context.Background(), testRoomUUID, "user_1"); ok || !errors.Is(err, ErrMembershipPool) {
			t.Fatalf("nil receiver: ok=%v err=%v", ok, err)
		}

		if ok, err := NewPGMembershipChecker(nil).IsRoomMember(context.Background(), testRoomUUID, "user_1"); ok || !errors.Is(err, ErrMembershipPool) {
			t.Fatalf("nil provider: ok=%v err=%v", ok, err)
		}

		if ok, err := NewPGMembershipChecker(&fakePoolProvider{pool: nil, err: nil}).IsRoomMember(context.Background(), testRoomUUID, "user_1"); ok || !errors.Is(err, ErrMembershipPool) {
			t.Fatalf("nil pool: ok=%v err=%v", ok, err)
		}

		ok, err := NewPGMembershipChecker(&fakePoolProvider{err: errors.New("raw-ssm-secret")}).IsRoomMember(context.Background(), strings.ToUpper(testRoomUUID), "user_1")
		if ok || !errors.Is(err, ErrMembershipPool) {
			t.Fatalf("pool error: ok=%v err=%v", ok, err)
		}
		if strings.Contains(err.Error(), "raw-ssm-secret") {
			t.Fatalf("raw pool error leaked: %v", err)
		}
	})
}

func TestNewStaticAPIGatewayBroadcaster(t *testing.T) {
	cases := []struct {
		name     string
		endpoint string
		want     string
	}{
		{
			name:     "trims whitespace and trailing slash",
			endpoint: " https://example.execute-api.ap-northeast-1.amazonaws.com/dev/ ",
			want:     "https://example.execute-api.ap-northeast-1.amazonaws.com/dev",
		},
		{
			name:     "normalizes wss scheme to https",
			endpoint: "wss://example.execute-api.ap-northeast-1.amazonaws.com/dev/",
			want:     "https://example.execute-api.ap-northeast-1.amazonaws.com/dev",
		},
	}

	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			b := NewStaticAPIGatewayBroadcaster(aws.Config{Region: "ap-northeast-1"}, tc.endpoint)
			if b == nil || b.client == nil {
				t.Fatal("expected non-nil static broadcaster and client")
			}
			got := aws.ToString(b.client.Options().BaseEndpoint)
			if got != tc.want {
				t.Fatalf("BaseEndpoint=%q want=%q", got, tc.want)
			}
		})
	}
}
