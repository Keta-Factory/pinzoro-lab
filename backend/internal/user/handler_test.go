package user

import (
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/Keta-Factory/pinzoro-lab/backend/internal/auth"
	"github.com/Keta-Factory/pinzoro-lab/backend/internal/httpx"
)

type fakeStore struct {
	user           User
	err            error
	got            UpsertInput
	updatedSubject string
	updatedName    string
	updateUser     User
	updateErr      error
}

func (f *fakeStore) FindOrCreate(_ context.Context, in UpsertInput) (User, error) {
	f.got = in
	if f.err != nil {
		return User{}, f.err
	}
	return f.user, nil
}

func (f *fakeStore) UpdateDisplayName(_ context.Context, authSubject, displayName string) (User, error) {
	f.updatedSubject = authSubject
	f.updatedName = displayName
	if f.updateErr != nil {
		return User{}, f.updateErr
	}
	return f.updateUser, nil
}

func requestWithIdentity(method, target, body string, identity *auth.Identity) *http.Request {
	req := httptest.NewRequest(method, target, strings.NewReader(body))
	if identity != nil {
		req = req.WithContext(httpx.WithIdentity(req.Context(), *identity))
	}
	return req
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
		rec := httptest.NewRecorder()
		req := requestWithIdentity(http.MethodGet, "/me", "", &auth.Identity{
			Provider:    auth.ProviderClerk,
			Subject:     "user_abc",
			DisplayName: "Keita",
			AvatarURL:   &avatar,
		})
		h.HandleMe(rec, req)

		if rec.Code != http.StatusOK {
			t.Fatalf("status = %d, want 200", rec.Code)
		}
		if store.got.AuthSubject != "user_abc" || store.got.AuthProvider != "clerk" {
			t.Fatalf("unexpected upsert input: %+v", store.got)
		}

		var got User
		if err := json.Unmarshal(rec.Body.Bytes(), &got); err != nil {
			t.Fatalf("unmarshal response: %v", err)
		}
		if got.ID != "11111111-1111-1111-1111-111111111111" || got.FriendCode != "ABCD2345" {
			t.Fatalf("unexpected user body: %+v", got)
		}
	})

	t.Run("returns 401 when identity is missing", func(t *testing.T) {
		h := NewHandler(&fakeStore{}, nil)
		rec := httptest.NewRecorder()
		h.HandleMe(rec, requestWithIdentity(http.MethodGet, "/me", "", nil))
		if rec.Code != http.StatusUnauthorized {
			t.Fatalf("status = %d, want 401", rec.Code)
		}
	})

	t.Run("returns 500 without leaking db error details", func(t *testing.T) {
		var logged error
		h := NewHandler(&fakeStore{err: errors.New("postgres://secret-url failed")}, func(err error) {
			logged = err
		})

		rec := httptest.NewRecorder()
		h.HandleMe(rec, requestWithIdentity(http.MethodGet, "/me", "", &auth.Identity{
			Provider:    auth.ProviderClerk,
			Subject:     "user_abc",
			DisplayName: "Keita",
		}))
		if rec.Code != http.StatusInternalServerError {
			t.Fatalf("status = %d, want 500", rec.Code)
		}
		if strings.Contains(rec.Body.String(), "secret-url") {
			t.Fatalf("response leaked internal error: %s", rec.Body.String())
		}
		if logged == nil {
			t.Fatal("expected error callback to be invoked")
		}
	})
}

func TestHandlerHandleUpdateMe(t *testing.T) {
	identity := &auth.Identity{
		Provider:    auth.ProviderClerk,
		Subject:     "user_abc",
		DisplayName: "Keita",
	}

	t.Run("returns 200 with updated user and trims whitespace", func(t *testing.T) {
		now := time.Date(2026, 12, 27, 5, 0, 0, 0, time.UTC)
		twentyFourRunes := strings.Repeat("あ", 24)
		store := &fakeStore{
			updateUser: User{
				ID:           "11111111-1111-1111-1111-111111111111",
				AuthProvider: "clerk",
				DisplayName:  twentyFourRunes,
				FriendCode:   "ABCD2345",
				CreatedAt:    now,
			},
		}

		h := NewHandler(store, nil)
		rec := httptest.NewRecorder()
		req := requestWithIdentity(http.MethodPatch, "/me", `{"displayName":"  `+twentyFourRunes+`  "}`, identity)
		h.HandleUpdateMe(rec, req)

		if rec.Code != http.StatusOK {
			t.Fatalf("status = %d, want 200 (body=%s)", rec.Code, rec.Body.String())
		}
		if store.updatedSubject != "user_abc" || store.updatedName != twentyFourRunes {
			t.Fatalf("unexpected update call: subject=%q name=%q", store.updatedSubject, store.updatedName)
		}
		var got User
		if err := json.Unmarshal(rec.Body.Bytes(), &got); err != nil {
			t.Fatalf("unmarshal response: %v", err)
		}
		if got.DisplayName != twentyFourRunes || got.ID != "11111111-1111-1111-1111-111111111111" {
			t.Fatalf("unexpected user body: %+v", got)
		}
	})

	t.Run("returns 400 on empty or whitespace-only displayName", func(t *testing.T) {
		for _, body := range []string{`{"displayName":""}`, `{"displayName":"   "}`} {
			h := NewHandler(&fakeStore{}, nil)
			rec := httptest.NewRecorder()
			h.HandleUpdateMe(rec, requestWithIdentity(http.MethodPatch, "/me", body, identity))
			if rec.Code != http.StatusBadRequest {
				t.Fatalf("body=%s: status = %d, want 400", body, rec.Code)
			}
			var errBody httpx.ErrorBody
			if err := json.Unmarshal(rec.Body.Bytes(), &errBody); err != nil {
				t.Fatalf("unmarshal error body: %v", err)
			}
			if errBody.Error != httpx.CodeValidationError || errBody.Message == "" {
				t.Fatalf("unexpected error body: %+v", errBody)
			}
		}
	})

	t.Run("returns 400 when displayName exceeds 24 runes", func(t *testing.T) {
		h := NewHandler(&fakeStore{}, nil)
		rec := httptest.NewRecorder()
		tooLong := strings.Repeat("あ", 25)
		h.HandleUpdateMe(rec, requestWithIdentity(http.MethodPatch, "/me", `{"displayName":"`+tooLong+`"}`, identity))
		if rec.Code != http.StatusBadRequest {
			t.Fatalf("status = %d, want 400", rec.Code)
		}
		var errBody httpx.ErrorBody
		if err := json.Unmarshal(rec.Body.Bytes(), &errBody); err != nil {
			t.Fatalf("unmarshal error body: %v", err)
		}
		if errBody.Error != httpx.CodeValidationError {
			t.Fatalf("error code = %q, want %q", errBody.Error, httpx.CodeValidationError)
		}
	})

	t.Run("returns 400 on malformed json", func(t *testing.T) {
		for _, body := range []string{`{invalid`, ``, `{"displayName":123}`, `{"displayName":"ok"}{"extra":1}`} {
			h := NewHandler(&fakeStore{}, nil)
			rec := httptest.NewRecorder()
			h.HandleUpdateMe(rec, requestWithIdentity(http.MethodPatch, "/me", body, identity))
			if rec.Code != http.StatusBadRequest {
				t.Fatalf("body=%q: status = %d, want 400", body, rec.Code)
			}
			var errBody httpx.ErrorBody
			if err := json.Unmarshal(rec.Body.Bytes(), &errBody); err != nil {
				t.Fatalf("unmarshal error body: %v", err)
			}
			if errBody.Error != httpx.CodeValidationError {
				t.Fatalf("error code = %q, want %q", errBody.Error, httpx.CodeValidationError)
			}
		}
	})

	t.Run("returns 400 on control characters and does not call store", func(t *testing.T) {
		for _, body := range []string{"{\"displayName\":\"a\\u0000b\"}", `{"displayName":"line1\nline2"}`} {
			store := &fakeStore{}
			h := NewHandler(store, nil)
			rec := httptest.NewRecorder()
			h.HandleUpdateMe(rec, requestWithIdentity(http.MethodPatch, "/me", body, identity))
			if rec.Code != http.StatusBadRequest {
				t.Fatalf("body=%q: status = %d, want 400", body, rec.Code)
			}
			if store.updatedSubject != "" {
				t.Fatalf("store should not be called on validation error, got subject=%q", store.updatedSubject)
			}
		}
	})

	t.Run("returns 200 on 1-rune displayName", func(t *testing.T) {
		store := &fakeStore{
			updateUser: User{
				ID:           "11111111-1111-1111-1111-111111111111",
				AuthProvider: "clerk",
				DisplayName:  "あ",
				FriendCode:   "ABCD2345",
			},
		}
		h := NewHandler(store, nil)
		rec := httptest.NewRecorder()
		h.HandleUpdateMe(rec, requestWithIdentity(http.MethodPatch, "/me", `{"displayName":"あ"}`, identity))
		if rec.Code != http.StatusOK {
			t.Fatalf("status = %d, want 200", rec.Code)
		}
		if store.updatedName != "あ" {
			t.Fatalf("updatedName = %q, want あ", store.updatedName)
		}
	})

	t.Run("returns 401 when identity is missing or whitespace", func(t *testing.T) {
		h := NewHandler(&fakeStore{}, nil)
		for _, id := range []*auth.Identity{nil, {Subject: "   "}} {
			rec := httptest.NewRecorder()
			h.HandleUpdateMe(rec, requestWithIdentity(http.MethodPatch, "/me", `{"displayName":"NewName"}`, id))
			if rec.Code != http.StatusUnauthorized {
				t.Fatalf("status = %d, want 401", rec.Code)
			}
		}
	})

	t.Run("returns 404 when user does not exist", func(t *testing.T) {
		h := NewHandler(&fakeStore{updateErr: ErrUserNotFound}, nil)
		rec := httptest.NewRecorder()
		h.HandleUpdateMe(rec, requestWithIdentity(http.MethodPatch, "/me", `{"displayName":"NewName"}`, identity))
		if rec.Code != http.StatusNotFound {
			t.Fatalf("status = %d, want 404", rec.Code)
		}
		var errBody httpx.ErrorBody
		if err := json.Unmarshal(rec.Body.Bytes(), &errBody); err != nil {
			t.Fatalf("unmarshal error body: %v", err)
		}
		if errBody.Error != httpx.CodeNotFound || errBody.Message == "" {
			t.Fatalf("unexpected error body: %+v", errBody)
		}
	})

	t.Run("returns 500 without leaking db error details", func(t *testing.T) {
		var logged error
		h := NewHandler(&fakeStore{updateErr: errors.New("postgres://secret-db failed")}, func(err error) {
			logged = err
		})
		rec := httptest.NewRecorder()
		h.HandleUpdateMe(rec, requestWithIdentity(http.MethodPatch, "/me", `{"displayName":"NewName"}`, identity))
		if rec.Code != http.StatusInternalServerError {
			t.Fatalf("status = %d, want 500", rec.Code)
		}
		if strings.Contains(rec.Body.String(), "secret-db") {
			t.Fatalf("response leaked internal error: %s", rec.Body.String())
		}
		if logged == nil {
			t.Fatal("expected error callback to be invoked")
		}
	})
}
