package user

import (
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"strings"
	"testing"
	"time"

	"github.com/Keta-Factory/pinzoro-lab/backend/internal/auth"
)

type fakeStore struct {
	user User
	err  error
	got  UpsertInput
}

func (f *fakeStore) FindOrCreate(_ context.Context, in UpsertInput) (User, error) {
	f.got = in
	if f.err != nil {
		return User{}, f.err
	}
	return f.user, nil
}

func TestHandlerHandleMe(t *testing.T) {
	t.Run("returns 200 with user json", func(t *testing.T) {
		avatar := "https://img.clerk.com/u.png"
		now := time.Date(2026, 12, 27, 5, 0, 0, 0, time.UTC)
		store := &fakeStore{
			user: User{
				ID:           "11111111-1111-1111-1111-111111111111",
				AuthProvider: "clerk",
				DisplayName:  "Keita",
				FriendCode:   "ABCD2345",
				AvatarURL:    &avatar,
				CreatedAt:    now,
			},
		}

		h := NewHandler(store, nil)
		res := h.HandleMe(context.Background(), auth.Identity{
			Provider:    auth.ProviderClerk,
			Subject:     "user_abc",
			DisplayName: "Keita",
			AvatarURL:   &avatar,
		})

		if res.StatusCode != http.StatusOK {
			t.Fatalf("status = %d, want 200", res.StatusCode)
		}
		if store.got.AuthSubject != "user_abc" || store.got.AuthProvider != "clerk" {
			t.Fatalf("unexpected upsert input: %+v", store.got)
		}

		var got User
		if err := json.Unmarshal([]byte(res.Body), &got); err != nil {
			t.Fatalf("unmarshal response: %v", err)
		}
		if got.ID != "11111111-1111-1111-1111-111111111111" || got.FriendCode != "ABCD2345" {
			t.Fatalf("unexpected user body: %+v", got)
		}
	})

	t.Run("returns 401 when subject is empty", func(t *testing.T) {
		h := NewHandler(&fakeStore{}, nil)
		res := h.HandleMe(context.Background(), auth.Identity{})
		if res.StatusCode != http.StatusUnauthorized {
			t.Fatalf("status = %d, want 401", res.StatusCode)
		}
	})

	t.Run("returns 500 without leaking db error details", func(t *testing.T) {
		var logged error
		h := NewHandler(&fakeStore{err: errors.New("postgres://secret-url failed")}, func(err error) {
			logged = err
		})

		res := h.HandleMe(context.Background(), auth.Identity{
			Provider:    auth.ProviderClerk,
			Subject:     "user_abc",
			DisplayName: "Keita",
		})
		if res.StatusCode != http.StatusInternalServerError {
			t.Fatalf("status = %d, want 500", res.StatusCode)
		}
		if strings.Contains(res.Body, "secret-url") {
			t.Fatalf("response leaked internal error: %s", res.Body)
		}
		if logged == nil {
			t.Fatal("expected error callback to be invoked")
		}
	})
}
