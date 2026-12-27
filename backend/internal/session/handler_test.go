package session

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

type fakeService struct {
	saveID     string
	saveErr    error
	gotSubject string
	gotSaveIn  SaveLocalInput
	saveCalls  int

	historyItems []HistoryItem
	historyErr   error
	gotLimit     int
	historyCalls int
}

func (f *fakeService) SaveLocalSession(_ context.Context, authSubject string, in SaveLocalInput) (string, error) {
	f.saveCalls++
	f.gotSubject = authSubject
	f.gotSaveIn = in
	return f.saveID, f.saveErr
}

func (f *fakeService) ListHistory(_ context.Context, authSubject string, limit int) ([]HistoryItem, error) {
	f.historyCalls++
	f.gotSubject = authSubject
	f.gotLimit = limit
	return f.historyItems, f.historyErr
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

func TestHandlerSaveLocal(t *testing.T) {
	id := &auth.Identity{Provider: auth.ProviderClerk, Subject: "sub_1", DisplayName: "Keita"}

	t.Run("returns 201 with sessionId and forwards payload", func(t *testing.T) {
		svc := &fakeService{saveID: testSession1ID}
		h := NewHandler(svc, nil)
		rec := httptest.NewRecorder()
		body := `{"settings":{"gameType":"chinchiro"},"participants":[{"displayName":"Player 1","seatOrder":0,"initialChips":1000,"addedChips":0,"currentChips":1200}]}`
		h.HandleSaveLocal(rec, newTestRequest(http.MethodPost, "/sessions/local", body, id))

		if rec.Code != http.StatusCreated {
			t.Fatalf("status = %d, want 201 (body=%s)", rec.Code, rec.Body.String())
		}
		if rec.Body.String() != `{"sessionId":"`+testSession1ID+`"}` {
			t.Fatalf("body = %s", rec.Body.String())
		}
		if svc.gotSubject != "sub_1" || len(svc.gotSaveIn.Participants) != 1 || svc.gotSaveIn.Participants[0].CurrentChips != 1200 {
			t.Fatalf("forwarded subject=%q input=%+v", svc.gotSubject, svc.gotSaveIn)
		}
	})

	t.Run("rejects explicit null settings while accepting omitted settings through real service", func(t *testing.T) {
		store := &fakeStore{meID: testMeID, createdID: testSession1ID}
		h := NewHandler(NewService(store), nil)

		recNull := httptest.NewRecorder()
		h.HandleSaveLocal(recNull, newTestRequest(
			http.MethodPost,
			"/sessions/local",
			`{"settings":null,"participants":[{"displayName":"P1","seatOrder":0,"initialChips":100,"addedChips":0,"currentChips":100}]}`,
			id,
		))
		if recNull.Code != http.StatusBadRequest || decodeErrorBody(t, recNull.Body.Bytes()).Error != httpx.CodeValidationError {
			t.Fatalf("null settings: status=%d body=%s", recNull.Code, recNull.Body.String())
		}

		recOmitted := httptest.NewRecorder()
		h.HandleSaveLocal(recOmitted, newTestRequest(
			http.MethodPost,
			"/sessions/local",
			`{"participants":[{"displayName":"P1","seatOrder":0,"initialChips":100,"addedChips":0,"currentChips":100}]}`,
			id,
		))
		if recOmitted.Code != http.StatusCreated {
			t.Fatalf("omitted settings: status=%d body=%s", recOmitted.Code, recOmitted.Body.String())
		}
		if string(store.gotSettings) != `{}` {
			t.Fatalf("stored settings = %s, want {}", string(store.gotSettings))
		}
	})

	t.Run("returns 401 when identity is missing or whitespace", func(t *testing.T) {
		h := NewHandler(&fakeService{}, nil)
		for _, badID := range []*auth.Identity{nil, {Subject: "   "}} {
			rec := httptest.NewRecorder()
			h.HandleSaveLocal(rec, newTestRequest(http.MethodPost, "/sessions/local", `{}`, badID))
			if rec.Code != http.StatusUnauthorized {
				t.Fatalf("status = %d, want 401", rec.Code)
			}
		}
	})

	t.Run("rejects missing or null required numeric participant fields with 400 validation_error", func(t *testing.T) {
		bodies := []string{
			`{"participants":[{"displayName":"P1"}]}`,
			`{"participants":[{"displayName":"P1","seatOrder":null,"initialChips":0,"addedChips":0,"currentChips":0}]}`,
			`{"participants":[{"displayName":"P1","seatOrder":0,"initialChips":null,"addedChips":0,"currentChips":0}]}`,
			`{"participants":[{"displayName":"P1","seatOrder":0,"initialChips":0,"addedChips":null,"currentChips":0}]}`,
			`{"participants":[{"displayName":"P1","seatOrder":0,"initialChips":0,"addedChips":0,"currentChips":null}]}`,
			`{"participants":[{"displayName":"P1","seat_order":0,"initial_chips":1000,"added_chips":0,"current_chips":1200}]}`,
		}
		for _, body := range bodies {
			svc := &fakeService{}
			h := NewHandler(svc, nil)
			rec := httptest.NewRecorder()
			h.HandleSaveLocal(rec, newTestRequest(http.MethodPost, "/sessions/local", body, id))
			if rec.Code != http.StatusBadRequest {
				t.Fatalf("body=%s: status = %d, want 400", body, rec.Code)
			}
			if decodeErrorBody(t, rec.Body.Bytes()).Error != httpx.CodeValidationError {
				t.Fatalf("body=%s: resp = %s", body, rec.Body.String())
			}
			if svc.saveCalls != 0 {
				t.Fatalf("body=%s: service should not be called", body)
			}
		}
	})

	t.Run("rejects malformed and oversized json with 400 validation_error", func(t *testing.T) {
		oversized := `{"participants":[{"displayName":"` + strings.Repeat("A", 1<<20) + `"}]}`
		for _, body := range []string{``, `{bad`, `{"participants":"bad"}`, `{"participants":[]}{"extra":1}`, oversized} {
			svc := &fakeService{}
			h := NewHandler(svc, nil)
			rec := httptest.NewRecorder()
			h.HandleSaveLocal(rec, newTestRequest(http.MethodPost, "/sessions/local", body, id))
			if rec.Code != http.StatusBadRequest {
				t.Fatalf("len=%d: status = %d, want 400", len(body), rec.Code)
			}
			if decodeErrorBody(t, rec.Body.Bytes()).Error != httpx.CodeValidationError {
				t.Fatalf("len=%d: body = %s", len(body), rec.Body.String())
			}
			if svc.saveCalls != 0 {
				t.Fatalf("len=%d: service should not be called", len(body))
			}
		}
	})

	t.Run("maps validation, not found, and internal errors without leaking details", func(t *testing.T) {
		cases := []struct {
			name       string
			err        error
			wantStatus int
			wantCode   string
			wantOnErr  bool
		}{
			{"participants", ErrInvalidParticipants, http.StatusBadRequest, httpx.CodeValidationError, false},
			{"displayName", ErrInvalidDisplayName, http.StatusBadRequest, httpx.CodeValidationError, false},
			{"seatOrder", ErrInvalidSeatOrder, http.StatusBadRequest, httpx.CodeValidationError, false},
			{"chips", ErrInvalidChips, http.StatusBadRequest, httpx.CodeValidationError, false},
			{"settings", ErrInvalidSettings, http.StatusBadRequest, httpx.CodeValidationError, false},
			{"user not found", ErrUserNotFound, http.StatusNotFound, httpx.CodeNotFound, false},
			{"db error", errors.New("postgres://secret-host/db"), http.StatusInternalServerError, httpx.CodeInternalError, true},
		}
		for _, tc := range cases {
			t.Run(tc.name, func(t *testing.T) {
				var logged error
				h := NewHandler(&fakeService{saveErr: tc.err}, func(err error) {
					logged = err
				})
				rec := httptest.NewRecorder()
				h.HandleSaveLocal(rec, newTestRequest(http.MethodPost, "/sessions/local", `{"participants":[]}`, id))

				if rec.Code != tc.wantStatus {
					t.Fatalf("status = %d, want %d", rec.Code, tc.wantStatus)
				}
				errBody := decodeErrorBody(t, rec.Body.Bytes())
				if errBody.Error != tc.wantCode || errBody.Message == "" {
					t.Fatalf("unexpected error body: %+v", errBody)
				}
				if strings.Contains(rec.Body.String(), "secret-host") {
					t.Fatalf("leaked internal error: %s", rec.Body.String())
				}
				if (logged != nil) != tc.wantOnErr {
					t.Fatalf("logged=%v wantOnErr=%v", logged, tc.wantOnErr)
				}
			})
		}
	})
}

func TestHandlerListHistory(t *testing.T) {
	id := &auth.Identity{Provider: auth.ProviderClerk, Subject: "sub_1", DisplayName: "Keita"}

	t.Run("uses default limit 30 and returns empty json array instead of null", func(t *testing.T) {
		svc := &fakeService{historyItems: nil}
		h := NewHandler(svc, nil)
		rec := httptest.NewRecorder()
		h.HandleListHistory(rec, newTestRequest(http.MethodGet, "/sessions/history", "", id))

		if rec.Code != http.StatusOK {
			t.Fatalf("status = %d, want 200", rec.Code)
		}
		if rec.Body.String() != `{"items":[]}` {
			t.Fatalf("body = %s, want {\"items\":[]}", rec.Body.String())
		}
		if svc.gotSubject != "sub_1" || svc.gotLimit != 30 {
			t.Fatalf("subject=%q limit=%d, want sub_1 and 30", svc.gotSubject, svc.gotLimit)
		}
	})

	t.Run("accepts boundary limit values 1 and 50", func(t *testing.T) {
		for _, tc := range []struct {
			query string
			want  int
		}{
			{"?limit=1", 1},
			{"?limit=50", 50},
		} {
			svc := &fakeService{historyItems: []HistoryItem{}}
			h := NewHandler(svc, nil)
			rec := httptest.NewRecorder()
			h.HandleListHistory(rec, newTestRequest(http.MethodGet, "/sessions/history"+tc.query, "", id))
			if rec.Code != http.StatusOK || svc.gotLimit != tc.want {
				t.Fatalf("query=%s: status=%d limit=%d", tc.query, rec.Code, svc.gotLimit)
			}
		}
	})

	t.Run("serializes full history item json contract", func(t *testing.T) {
		now := time.Date(2026, 12, 27, 9, 0, 0, 0, time.UTC)
		me := testMeID
		svc := &fakeService{
			historyItems: []HistoryItem{
				{
					Session: Session{
						ID:         testSession1ID,
						Mode:       ModeOnline,
						Status:     "finished",
						InviteCode: nil,
						HostUserID: testMeID,
						Settings:   json.RawMessage(`{"gameType":"chinchiro"}`),
						CreatedAt:  now,
						EndedAt:    nil,
					},
					Participants: []Participant{
						{
							ID:           testPart1ID,
							SessionID:    testSession1ID,
							UserID:       &me,
							DisplayName:  "Keita",
							SeatOrder:    0,
							InitialChips: 1000,
							AddedChips:   0,
							CurrentChips: 1200,
						},
					},
					Rounds: []Round{
						{
							GameType:   "chinchiro",
							RoundNo:    1,
							ChipDeltas: map[string]int{testPart1ID: 200},
						},
					},
				},
			},
		}

		h := NewHandler(svc, nil)
		rec := httptest.NewRecorder()
		h.HandleListHistory(rec, newTestRequest(http.MethodGet, "/sessions/history?limit=10", "", id))

		if rec.Code != http.StatusOK {
			t.Fatalf("status = %d, want 200", rec.Code)
		}
		var raw struct {
			Items []map[string]any `json:"items"`
		}
		if err := json.Unmarshal(rec.Body.Bytes(), &raw); err != nil {
			t.Fatalf("unmarshal: %v", err)
		}
		if len(raw.Items) != 1 {
			t.Fatalf("len(items) = %d, want 1", len(raw.Items))
		}
		sess := raw.Items[0]["session"].(map[string]any)
		for _, key := range []string{"id", "mode", "status", "inviteCode", "hostUserId", "settings", "createdAt", "endedAt"} {
			if _, ok := sess[key]; !ok {
				t.Fatalf("missing session key %q in %+v", key, sess)
			}
		}
		parts := raw.Items[0]["participants"].([]any)
		part0 := parts[0].(map[string]any)
		for _, key := range []string{"id", "sessionId", "userId", "displayName", "seatOrder", "initialChips", "addedChips", "currentChips"} {
			if _, ok := part0[key]; !ok {
				t.Fatalf("missing participant key %q in %+v", key, part0)
			}
		}
		rounds := raw.Items[0]["rounds"].([]any)
		round0 := rounds[0].(map[string]any)
		for _, key := range []string{"gameType", "roundNo", "chipDeltas"} {
			if _, ok := round0[key]; !ok {
				t.Fatalf("missing round key %q in %+v", key, round0)
			}
		}
	})

	t.Run("rejects invalid limit queries with 400 validation_error", func(t *testing.T) {
		badQueries := []string{
			"?limit=",
			"?limit=abc",
			"?limit=0",
			"?limit=010",
			"?limit=-1",
			"?limit=51",
			"?limit=+10",
			"?limit=10.5",
			"?limit=10&limit=20",
			"?limit=%ZZ",
			"?limit=10;x=1",
		}
		for _, q := range badQueries {
			svc := &fakeService{}
			h := NewHandler(svc, nil)
			rec := httptest.NewRecorder()
			req := newTestRequest(http.MethodGet, "/sessions/history", "", id)
			req.URL.RawQuery = strings.TrimPrefix(q, "?")
			h.HandleListHistory(rec, req)
			if rec.Code != http.StatusBadRequest {
				t.Fatalf("query=%s: status = %d, want 400", q, rec.Code)
			}
			if decodeErrorBody(t, rec.Body.Bytes()).Error != httpx.CodeValidationError {
				t.Fatalf("query=%s: body = %s", q, rec.Body.String())
			}
			if svc.historyCalls != 0 {
				t.Fatalf("query=%s: service should not be called", q)
			}
		}
	})

	t.Run("returns 401 when identity is missing or whitespace", func(t *testing.T) {
		h := NewHandler(&fakeService{}, nil)
		for _, badID := range []*auth.Identity{nil, {Subject: "   "}} {
			rec := httptest.NewRecorder()
			h.HandleListHistory(rec, newTestRequest(http.MethodGet, "/sessions/history", "", badID))
			if rec.Code != http.StatusUnauthorized {
				t.Fatalf("status = %d, want 401", rec.Code)
			}
		}
	})

	t.Run("maps not found and internal errors without leaking details", func(t *testing.T) {
		hNotFound := NewHandler(&fakeService{historyErr: ErrUserNotFound}, nil)
		recNF := httptest.NewRecorder()
		hNotFound.HandleListHistory(recNF, newTestRequest(http.MethodGet, "/sessions/history", "", id))
		if recNF.Code != http.StatusNotFound || decodeErrorBody(t, recNF.Body.Bytes()).Error != httpx.CodeNotFound {
			t.Fatalf("not found: status=%d body=%s", recNF.Code, recNF.Body.String())
		}

		var logged error
		hErr := NewHandler(&fakeService{historyErr: errors.New("postgres://secret-host/db")}, func(err error) {
			logged = err
		})
		recErr := httptest.NewRecorder()
		hErr.HandleListHistory(recErr, newTestRequest(http.MethodGet, "/sessions/history", "", id))
		if recErr.Code != http.StatusInternalServerError {
			t.Fatalf("status = %d, want 500", recErr.Code)
		}
		if strings.Contains(recErr.Body.String(), "secret-host") {
			t.Fatalf("leaked internal error: %s", recErr.Body.String())
		}
		if logged == nil {
			t.Fatal("expected onErr callback to be called")
		}
	})
}
