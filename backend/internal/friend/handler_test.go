package friend

import (
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/Keta-Factory/pinzoro-lab/backend/internal/auth"
	"github.com/Keta-Factory/pinzoro-lab/backend/internal/httpx"
)

type fakeService struct {
	listItems  []FriendItem
	listErr    error
	lookupRes  LookupResult
	lookupErr  error
	gotCode    string
	sendRes    SendRequestResult
	sendErr    error
	acceptErr  error
	deleteErr  error
	gotID      string
	gotSubject string
}

func (f *fakeService) ListFriends(_ context.Context, authSubject string) ([]FriendItem, error) {
	f.gotSubject = authSubject
	return f.listItems, f.listErr
}

func (f *fakeService) LookupByCode(_ context.Context, authSubject, rawCode string) (LookupResult, error) {
	f.gotSubject = authSubject
	f.gotCode = rawCode
	return f.lookupRes, f.lookupErr
}

func (f *fakeService) SendRequest(_ context.Context, authSubject, rawCode string) (SendRequestResult, error) {
	f.gotSubject = authSubject
	f.gotCode = rawCode
	return f.sendRes, f.sendErr
}

func (f *fakeService) AcceptRequest(_ context.Context, authSubject, friendshipID string) error {
	f.gotSubject = authSubject
	f.gotID = friendshipID
	return f.acceptErr
}

func (f *fakeService) DeleteFriendship(_ context.Context, authSubject, friendshipID string) error {
	f.gotSubject = authSubject
	f.gotID = friendshipID
	return f.deleteErr
}

func newTestRequest(method, target, body string, identity *auth.Identity) *http.Request {
	req := httptest.NewRequest(method, target, strings.NewReader(body))
	if identity != nil {
		req = req.WithContext(httpx.WithIdentity(req.Context(), *identity))
	}
	return req
}

func decodeErrorBody(t *testing.T, body []byte) httpx.ErrorBody {
	t.Helper()
	var errBody httpx.ErrorBody
	if err := json.Unmarshal(body, &errBody); err != nil {
		t.Fatalf("unmarshal error body %q: %v", string(body), err)
	}
	return errBody
}

func TestHandlerListFriends(t *testing.T) {
	id := &auth.Identity{Provider: auth.ProviderClerk, Subject: "sub_1", DisplayName: "Keita"}

	t.Run("returns empty json array instead of null", func(t *testing.T) {
		h := NewHandler(&fakeService{listItems: nil}, nil)
		rec := httptest.NewRecorder()
		h.HandleListFriends(rec, newTestRequest(http.MethodGet, "/friends", "", id))

		if rec.Code != http.StatusOK {
			t.Fatalf("status = %d, want 200", rec.Code)
		}
		if rec.Body.String() != `{"friends":[]}` {
			t.Fatalf("body = %s, want {\"friends\":[]}", rec.Body.String())
		}
	})

	t.Run("returns friend items with FriendItem json fields", func(t *testing.T) {
		svc := &fakeService{
			listItems: []FriendItem{
				{
					FriendshipID: testRelationID,
					PeerUserID:   testPeerID,
					DisplayName:  "Alice",
					FriendCode:   "ALIC2345",
					Status:       StatusPending,
					Direction:    DirectionIncoming,
				},
			},
		}
		h := NewHandler(svc, nil)
		rec := httptest.NewRecorder()
		h.HandleListFriends(rec, newTestRequest(http.MethodGet, "/friends", "", id))

		if rec.Code != http.StatusOK {
			t.Fatalf("status = %d, want 200", rec.Code)
		}
		if svc.gotSubject != "sub_1" {
			t.Fatalf("gotSubject = %q, want sub_1", svc.gotSubject)
		}
		var body struct {
			Friends []FriendItem `json:"friends"`
		}
		if err := json.Unmarshal(rec.Body.Bytes(), &body); err != nil {
			t.Fatalf("unmarshal: %v", err)
		}
		if len(body.Friends) != 1 || body.Friends[0].Direction != DirectionIncoming || body.Friends[0].FriendshipID != testRelationID {
			t.Fatalf("unexpected friends payload: %+v", body.Friends)
		}
	})

	t.Run("returns 401 when identity is missing or whitespace across handlers", func(t *testing.T) {
		h := NewHandler(&fakeService{}, nil)
		for _, badID := range []*auth.Identity{nil, {Subject: "   "}} {
			for _, tc := range []struct {
				name string
				fn   func(http.ResponseWriter, *http.Request)
				req  *http.Request
			}{
				{"list", h.HandleListFriends, newTestRequest(http.MethodGet, "/friends", "", badID)},
				{"lookup", h.HandleLookup, newTestRequest(http.MethodGet, "/friends/lookup?code=ABCD", "", badID)},
				{"send", h.HandleSendRequest, newTestRequest(http.MethodPost, "/friends/requests", `{"friendCode":"ABCD"}`, badID)},
				{"accept", h.HandleAccept, newTestRequest(http.MethodPost, "/friends/"+testRelationID+"/accept", "", badID)},
				{"delete", h.HandleDelete, newTestRequest(http.MethodDelete, "/friends/"+testRelationID, "", badID)},
			} {
				rec := httptest.NewRecorder()
				tc.fn(rec, tc.req)
				if rec.Code != http.StatusUnauthorized {
					t.Fatalf("%s: status = %d, want 401", tc.name, rec.Code)
				}
			}
		}
	})

	t.Run("returns 500 without leaking db error details", func(t *testing.T) {
		var logged error
		h := NewHandler(&fakeService{listErr: errors.New("postgres://secret-host/db")}, func(err error) {
			logged = err
		})
		rec := httptest.NewRecorder()
		h.HandleListFriends(rec, newTestRequest(http.MethodGet, "/friends", "", id))

		if rec.Code != http.StatusInternalServerError {
			t.Fatalf("status = %d, want 500", rec.Code)
		}
		if strings.Contains(rec.Body.String(), "secret-host") {
			t.Fatalf("leaked internal error: %s", rec.Body.String())
		}
		if logged == nil {
			t.Fatal("expected onErr callback to be called")
		}
	})
}

func TestHandlerLookup(t *testing.T) {
	id := &auth.Identity{Provider: auth.ProviderClerk, Subject: "sub_1", DisplayName: "Keita"}

	t.Run("returns minimal lookup payload", func(t *testing.T) {
		svc := &fakeService{
			lookupRes: LookupResult{
				UserID:      testPeerID,
				DisplayName: "Alice",
				FriendCode:  "ALIC2345",
			},
		}
		h := NewHandler(svc, nil)
		rec := httptest.NewRecorder()
		h.HandleLookup(rec, newTestRequest(http.MethodGet, "/friends/lookup?code=alic2345", "", id))

		if rec.Code != http.StatusOK {
			t.Fatalf("status = %d, want 200", rec.Code)
		}
		if svc.gotSubject != "sub_1" || svc.gotCode != "alic2345" {
			t.Fatalf("forwarded subject=%q code=%q, want sub_1 and alic2345", svc.gotSubject, svc.gotCode)
		}
		var raw map[string]any
		if err := json.Unmarshal(rec.Body.Bytes(), &raw); err != nil {
			t.Fatalf("unmarshal: %v", err)
		}
		if len(raw) != 3 || raw["userId"] != testPeerID || raw["displayName"] != "Alice" || raw["friendCode"] != "ALIC2345" {
			t.Fatalf("unexpected lookup body: %+v", raw)
		}
	})

	t.Run("maps validation and not found errors", func(t *testing.T) {
		cases := []struct {
			name       string
			err        error
			wantStatus int
			wantCode   string
		}{
			{"short code", ErrInvalidFriendCode, http.StatusBadRequest, httpx.CodeValidationError},
			{"missing friend code", ErrFriendCodeNotFound, http.StatusNotFound, CodeFriendCodeNotFound},
			{"missing user", ErrUserNotFound, http.StatusNotFound, httpx.CodeNotFound},
		}
		for _, tc := range cases {
			t.Run(tc.name, func(t *testing.T) {
				h := NewHandler(&fakeService{lookupErr: tc.err}, nil)
				rec := httptest.NewRecorder()
				h.HandleLookup(rec, newTestRequest(http.MethodGet, "/friends/lookup?code=ab", "", id))
				if rec.Code != tc.wantStatus {
					t.Fatalf("status = %d, want %d", rec.Code, tc.wantStatus)
				}
				errBody := decodeErrorBody(t, rec.Body.Bytes())
				if errBody.Error != tc.wantCode || errBody.Message == "" {
					t.Fatalf("unexpected error body: %+v", errBody)
				}
			})
		}
	})
}

func TestHandlerSendRequest(t *testing.T) {
	id := &auth.Identity{Provider: auth.ProviderClerk, Subject: "sub_1", DisplayName: "Keita"}

	t.Run("returns 201 when newly created and 200 when existing", func(t *testing.T) {
		for _, tc := range []struct {
			name       string
			created    bool
			wantStatus int
		}{
			{"created", true, http.StatusCreated},
			{"idempotent existing", false, http.StatusOK},
		} {
			t.Run(tc.name, func(t *testing.T) {
				svc := &fakeService{
					sendRes: SendRequestResult{FriendshipID: testRelationID, Created: tc.created},
				}
				h := NewHandler(svc, nil)
				rec := httptest.NewRecorder()
				h.HandleSendRequest(rec, newTestRequest(http.MethodPost, "/friends/requests", `{"friendCode":"ABCD2345"}`, id))
				if rec.Code != tc.wantStatus {
					t.Fatalf("status = %d, want %d", rec.Code, tc.wantStatus)
				}
				if svc.gotSubject != "sub_1" || svc.gotCode != "ABCD2345" {
					t.Fatalf("forwarded subject=%q code=%q, want sub_1 and ABCD2345", svc.gotSubject, svc.gotCode)
				}
				var res sendRequestResponse
				if err := json.Unmarshal(rec.Body.Bytes(), &res); err != nil {
					t.Fatalf("unmarshal: %v", err)
				}
				if res.FriendshipID != testRelationID {
					t.Fatalf("friendshipId = %q, want %q", res.FriendshipID, testRelationID)
				}
			})
		}
	})

	t.Run("rejects malformed and oversized json with 400 validation_error", func(t *testing.T) {
		oversized := `{"friendCode":"` + strings.Repeat("A", 1<<20) + `"}`
		for _, body := range []string{``, `{bad`, `{"friendCode":123}`, `{"friendCode":"ABCD"}{"x":1}`, oversized} {
			h := NewHandler(&fakeService{}, nil)
			rec := httptest.NewRecorder()
			h.HandleSendRequest(rec, newTestRequest(http.MethodPost, "/friends/requests", body, id))
			if rec.Code != http.StatusBadRequest {
				t.Fatalf("len=%d: status = %d, want 400", len(body), rec.Code)
			}
			errBody := decodeErrorBody(t, rec.Body.Bytes())
			if errBody.Error != httpx.CodeValidationError {
				t.Fatalf("error = %q, want %q", errBody.Error, httpx.CodeValidationError)
			}
		}
	})

	t.Run("maps service errors to status and error codes", func(t *testing.T) {
		cases := []struct {
			name       string
			err        error
			wantStatus int
			wantCode   string
		}{
			{"invalid code", ErrInvalidFriendCode, http.StatusBadRequest, httpx.CodeValidationError},
			{"cannot add self", ErrCannotAddSelf, http.StatusBadRequest, CodeCannotAddSelf},
			{"friend code not found", ErrFriendCodeNotFound, http.StatusNotFound, CodeFriendCodeNotFound},
			{"conflict", ErrFriendConflict, http.StatusConflict, httpx.CodeConflict},
		}
		for _, tc := range cases {
			t.Run(tc.name, func(t *testing.T) {
				h := NewHandler(&fakeService{sendErr: tc.err}, nil)
				rec := httptest.NewRecorder()
				h.HandleSendRequest(rec, newTestRequest(http.MethodPost, "/friends/requests", `{"friendCode":"ABCD2345"}`, id))
				if rec.Code != tc.wantStatus {
					t.Fatalf("status = %d, want %d", rec.Code, tc.wantStatus)
				}
				errBody := decodeErrorBody(t, rec.Body.Bytes())
				if errBody.Error != tc.wantCode {
					t.Fatalf("error = %q, want %q", errBody.Error, tc.wantCode)
				}
			})
		}
	})
}

func TestHandlerAcceptAndDelete(t *testing.T) {
	id := &auth.Identity{Provider: auth.ProviderClerk, Subject: "sub_1", DisplayName: "Keita"}

	t.Run("accept returns 200 status accepted", func(t *testing.T) {
		svc := &fakeService{}
		h := NewHandler(svc, nil)
		req := newTestRequest(http.MethodPost, "/friends/"+testRelationID+"/accept", "", id)
		req.SetPathValue("friendshipId", testRelationID)
		rec := httptest.NewRecorder()
		h.HandleAccept(rec, req)

		if rec.Code != http.StatusOK || rec.Body.String() != `{"status":"accepted"}` {
			t.Fatalf("unexpected response: status=%d body=%s", rec.Code, rec.Body.String())
		}
		if svc.gotSubject != "sub_1" || svc.gotID != testRelationID {
			t.Fatalf("forwarded subject=%q id=%q, want sub_1 and %q", svc.gotSubject, svc.gotID, testRelationID)
		}
	})

	t.Run("accept maps validation, forbidden, not found, and internal errors", func(t *testing.T) {
		cases := []struct {
			name       string
			err        error
			wantStatus int
			wantCode   string
		}{
			{"invalid uuid", ErrInvalidFriendshipID, http.StatusBadRequest, httpx.CodeValidationError},
			{"forbidden", ErrForbidden, http.StatusForbidden, httpx.CodeForbidden},
			{"not found", ErrFriendshipNotFound, http.StatusNotFound, httpx.CodeNotFound},
			{"db error", errors.New("postgres://leak"), http.StatusInternalServerError, httpx.CodeInternalError},
		}
		for _, tc := range cases {
			t.Run(tc.name, func(t *testing.T) {
				h := NewHandler(&fakeService{acceptErr: tc.err}, nil)
				req := newTestRequest(http.MethodPost, "/friends/bad/accept", "", id)
				req.SetPathValue("friendshipId", "bad")
				rec := httptest.NewRecorder()
				h.HandleAccept(rec, req)
				if rec.Code != tc.wantStatus {
					t.Fatalf("status = %d, want %d", rec.Code, tc.wantStatus)
				}
				errBody := decodeErrorBody(t, rec.Body.Bytes())
				if errBody.Error != tc.wantCode {
					t.Fatalf("error = %q, want %q", errBody.Error, tc.wantCode)
				}
				if strings.Contains(rec.Body.String(), "leak") {
					t.Fatalf("leaked internal error: %s", rec.Body.String())
				}
			})
		}
	})

	t.Run("delete returns 200 status deleted", func(t *testing.T) {
		svc := &fakeService{}
		h := NewHandler(svc, nil)
		req := newTestRequest(http.MethodDelete, "/friends/"+testRelationID, "", id)
		req.SetPathValue("friendshipId", testRelationID)
		rec := httptest.NewRecorder()
		h.HandleDelete(rec, req)

		if rec.Code != http.StatusOK || rec.Body.String() != `{"status":"deleted"}` {
			t.Fatalf("unexpected response: status=%d body=%s", rec.Code, rec.Body.String())
		}
		if svc.gotSubject != "sub_1" || svc.gotID != testRelationID {
			t.Fatalf("forwarded subject=%q id=%q, want sub_1 and %q", svc.gotSubject, svc.gotID, testRelationID)
		}
	})

	t.Run("delete maps validation, forbidden, not found, and internal errors", func(t *testing.T) {
		cases := []struct {
			name       string
			err        error
			wantStatus int
			wantCode   string
		}{
			{"invalid uuid", ErrInvalidFriendshipID, http.StatusBadRequest, httpx.CodeValidationError},
			{"forbidden", ErrForbidden, http.StatusForbidden, httpx.CodeForbidden},
			{"not found", ErrFriendshipNotFound, http.StatusNotFound, httpx.CodeNotFound},
			{"db error", errors.New("postgres://leak"), http.StatusInternalServerError, httpx.CodeInternalError},
		}
		for _, tc := range cases {
			t.Run(tc.name, func(t *testing.T) {
				h := NewHandler(&fakeService{deleteErr: tc.err}, nil)
				req := newTestRequest(http.MethodDelete, "/friends/bad", "", id)
				req.SetPathValue("friendshipId", "bad")
				rec := httptest.NewRecorder()
				h.HandleDelete(rec, req)
				if rec.Code != tc.wantStatus {
					t.Fatalf("status = %d, want %d", rec.Code, tc.wantStatus)
				}
				errBody := decodeErrorBody(t, rec.Body.Bytes())
				if errBody.Error != tc.wantCode {
					t.Fatalf("error = %q, want %q", errBody.Error, tc.wantCode)
				}
				if strings.Contains(rec.Body.String(), "leak") {
					t.Fatalf("leaked internal error: %s", rec.Body.String())
				}
			})
		}
	})
}
