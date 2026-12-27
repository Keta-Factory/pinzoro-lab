package room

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

type fakeRoomService struct {
	createSession Session
	createErr     error
	gotCreateIn   CreateRoomInput
	createCalls   int

	joinID    string
	joinErr   error
	gotCode   string
	joinCalls int

	snap      RoomSnapshot
	snapErr   error
	gotSnapID string
	snapCalls int

	updateSession Session
	updateErr     error
	gotUpdateID   string
	gotUpdateIn   UpdateRoomInput
	updateCalls   int

	gotSubject string
}

func (f *fakeRoomService) CreateRoom(_ context.Context, authSubject string, in CreateRoomInput) (Session, error) {
	f.createCalls++
	f.gotSubject = authSubject
	f.gotCreateIn = in
	return f.createSession, f.createErr
}

func (f *fakeRoomService) JoinByInviteCode(_ context.Context, authSubject, rawInviteCode string) (string, error) {
	f.joinCalls++
	f.gotSubject = authSubject
	f.gotCode = rawInviteCode
	return f.joinID, f.joinErr
}

func (f *fakeRoomService) GetSnapshot(_ context.Context, authSubject, sessionID string) (RoomSnapshot, error) {
	f.snapCalls++
	f.gotSubject = authSubject
	f.gotSnapID = sessionID
	return f.snap, f.snapErr
}

func (f *fakeRoomService) UpdateRoom(_ context.Context, authSubject, sessionID string, in UpdateRoomInput) (Session, error) {
	f.updateCalls++
	f.gotSubject = authSubject
	f.gotUpdateID = sessionID
	f.gotUpdateIn = in
	return f.updateSession, f.updateErr
}

func newTestRequest(method, target, body string, identity *auth.Identity) *http.Request {
	req := httptest.NewRequest(method, target, strings.NewReader(body))
	if identity != nil {
		req = req.WithContext(httpx.WithIdentity(req.Context(), *identity))
	}
	return req
}

func decodeErr(t *testing.T, body []byte) httpx.ErrorBody {
	t.Helper()
	var errBody httpx.ErrorBody
	if err := json.Unmarshal(body, &errBody); err != nil {
		t.Fatalf("unmarshal error body %q: %v", string(body), err)
	}
	return errBody
}

func TestHandlerCreate(t *testing.T) {
	id := &auth.Identity{Provider: auth.ProviderClerk, Subject: "sub_host"}

	t.Run("returns 201 with Session JSON", func(t *testing.T) {
		code := "ABC234"
		svc := &fakeRoomService{
			createSession: Session{
				ID:         testSessionID,
				Mode:       ModeOnline,
				Status:     StatusWaiting,
				InviteCode: &code,
				HostUserID: testHostID,
				Settings:   json.RawMessage(`{"gameType":"chinchiro","initialChips":1000,"baseBet":100}`),
				CreatedAt:  time.Date(2026, 12, 27, 9, 0, 0, 0, time.UTC),
			},
		}
		h := NewHandler(svc, nil)
		rec := httptest.NewRecorder()
		h.HandleCreate(rec, newTestRequest(http.MethodPost, "/rooms", `{"initialChips":1000,"baseBet":100}`, id))

		if rec.Code != http.StatusCreated {
			t.Fatalf("status = %d, want 201 (body=%s)", rec.Code, rec.Body.String())
		}
		var got Session
		if err := json.Unmarshal(rec.Body.Bytes(), &got); err != nil {
			t.Fatalf("unmarshal: %v", err)
		}
		if got.ID != testSessionID || got.InviteCode == nil || *got.InviteCode != "ABC234" {
			t.Fatalf("got = %+v", got)
		}
	})

	t.Run("rejects missing required fields, null optional fields, incomplete custom rates, and bad json", func(t *testing.T) {
		bodies := []string{
			``,
			`{bad`,
			`{"initialChips":1000}`,
			`{"baseBet":100}`,
			`{"initialChips":null,"baseBet":100}`,
			`{"initialChips":1000,"baseBet":100,"gameType":null}`,
			`{"initialChips":1000,"baseBet":100,"presentationFrequency":null}`,
			`{"initialChips":1000,"baseBet":100,"chinchiroRates":null}`,
			`{"initialChips":1000,"baseBet":100,"chinchiroRates":{"mode":"custom","rates":{"arashi":10}}}`,
		}
		for _, body := range bodies {
			svc := &fakeRoomService{}
			h := NewHandler(svc, nil)
			rec := httptest.NewRecorder()
			h.HandleCreate(rec, newTestRequest(http.MethodPost, "/rooms", body, id))
			if rec.Code != http.StatusBadRequest || decodeErr(t, rec.Body.Bytes()).Error != httpx.CodeValidationError {
				t.Fatalf("body=%s: status=%d resp=%s", body, rec.Code, rec.Body.String())
			}
			if svc.createCalls != 0 {
				t.Fatalf("body=%s: service should not be called", body)
			}
		}
	})

	t.Run("returns 401 when unauthenticated and 500 without leaking DB error", func(t *testing.T) {
		var logged error
		h := NewHandler(&fakeRoomService{createErr: errors.New("postgres://user:secret@host/db")}, func(err error) {
			logged = err
		})

		recUnauth := httptest.NewRecorder()
		h.HandleCreate(recUnauth, newTestRequest(http.MethodPost, "/rooms", `{"initialChips":1000,"baseBet":100}`, nil))
		if recUnauth.Code != http.StatusUnauthorized {
			t.Fatalf("status = %d, want 401", recUnauth.Code)
		}

		recErr := httptest.NewRecorder()
		h.HandleCreate(recErr, newTestRequest(http.MethodPost, "/rooms", `{"initialChips":1000,"baseBet":100}`, id))
		if recErr.Code != http.StatusInternalServerError {
			t.Fatalf("status = %d, want 500", recErr.Code)
		}
		if strings.Contains(recErr.Body.String(), "secret") || decodeErr(t, recErr.Body.Bytes()).Error != httpx.CodeInternalError {
			t.Fatalf("unexpected 500 body: %s", recErr.Body.String())
		}
		if logged == nil {
			t.Fatal("expected onErr to be called")
		}
	})
}

func TestHandlerJoin(t *testing.T) {
	id := &auth.Identity{Provider: auth.ProviderClerk, Subject: "sub_alice"}

	t.Run("returns 200 with sessionId", func(t *testing.T) {
		svc := &fakeRoomService{joinID: testSessionID}
		h := NewHandler(svc, nil)
		rec := httptest.NewRecorder()
		h.HandleJoin(rec, newTestRequest(http.MethodPost, "/rooms/join", `{"inviteCode":"abc234"}`, id))

		if rec.Code != http.StatusOK || rec.Body.String() != `{"sessionId":"`+testSessionID+`"}` {
			t.Fatalf("status=%d body=%s", rec.Code, rec.Body.String())
		}
	})

	t.Run("maps ErrSessionNotFound to 404 session_not_found and missing inviteCode to 400 validation_error", func(t *testing.T) {
		hMissing := NewHandler(&fakeRoomService{}, nil)
		recMissing := httptest.NewRecorder()
		hMissing.HandleJoin(recMissing, newTestRequest(http.MethodPost, "/rooms/join", `{}`, id))
		if recMissing.Code != http.StatusBadRequest || decodeErr(t, recMissing.Body.Bytes()).Error != httpx.CodeValidationError {
			t.Fatalf("missing: status=%d body=%s", recMissing.Code, recMissing.Body.String())
		}

		hNotFound := NewHandler(&fakeRoomService{joinErr: ErrSessionNotFound}, nil)
		recNF := httptest.NewRecorder()
		hNotFound.HandleJoin(recNF, newTestRequest(http.MethodPost, "/rooms/join", `{"inviteCode":"NOPE99"}`, id))
		if recNF.Code != http.StatusNotFound || decodeErr(t, recNF.Body.Bytes()).Error != CodeSessionNotFound {
			t.Fatalf("not found: status=%d body=%s", recNF.Code, recNF.Body.String())
		}
	})
}

func TestHandlerGetSnapshot(t *testing.T) {
	id := &auth.Identity{Provider: auth.ProviderClerk, Subject: "sub_member"}

	t.Run("returns 200 with snapshot JSON and maps 400/403/404", func(t *testing.T) {
		svc := &fakeRoomService{
			snap: RoomSnapshot{
				Session:      Session{ID: testSessionID, Mode: ModeOnline, Status: StatusWaiting, Settings: json.RawMessage(`{}`)},
				Participants: []Participant{},
				RoundCount:   0,
				LastRound:    nil,
			},
		}
		h := NewHandler(svc, nil)
		req := newTestRequest(http.MethodGet, "/rooms/"+testSessionID, "", id)
		req.SetPathValue("sessionId", testSessionID)
		rec := httptest.NewRecorder()
		h.HandleGetSnapshot(rec, req)
		if rec.Code != http.StatusOK || !strings.Contains(rec.Body.String(), `"lastRound":null`) {
			t.Fatalf("status=%d body=%s", rec.Code, rec.Body.String())
		}

		errCases := []struct {
			svcErr     error
			wantStatus int
			wantCode   string
		}{
			{ErrInvalidSessionID, http.StatusBadRequest, httpx.CodeValidationError},
			{ErrForbidden, http.StatusForbidden, httpx.CodeForbidden},
			{ErrRoomNotFound, http.StatusNotFound, httpx.CodeNotFound},
		}
		for _, tc := range errCases {
			hErr := NewHandler(&fakeRoomService{snapErr: tc.svcErr}, nil)
			reqErr := newTestRequest(http.MethodGet, "/rooms/"+testSessionID, "", id)
			reqErr.SetPathValue("sessionId", testSessionID)
			recErr := httptest.NewRecorder()
			hErr.HandleGetSnapshot(recErr, reqErr)
			if recErr.Code != tc.wantStatus || decodeErr(t, recErr.Body.Bytes()).Error != tc.wantCode {
				t.Fatalf("err=%v: status=%d body=%s", tc.svcErr, recErr.Code, recErr.Body.String())
			}
		}
	})
}

func TestHandlerUpdate(t *testing.T) {
	id := &auth.Identity{Provider: auth.ProviderClerk, Subject: "sub_host"}

	t.Run("distinguishes explicit null activeRoundLineup from omitted field", func(t *testing.T) {
		svc := &fakeRoomService{
			updateSession: Session{ID: testSessionID, Status: StatusPlaying, Settings: json.RawMessage(`{}`)},
		}
		h := NewHandler(svc, nil)

		reqNull := newTestRequest(http.MethodPatch, "/rooms/"+testSessionID, `{"activeRoundLineup":null}`, id)
		reqNull.SetPathValue("sessionId", testSessionID)
		recNull := httptest.NewRecorder()
		h.HandleUpdate(recNull, reqNull)
		if recNull.Code != http.StatusOK {
			t.Fatalf("null lineup: status=%d body=%s", recNull.Code, recNull.Body.String())
		}
		if !svc.gotUpdateIn.ActiveRoundLineupSet || svc.gotUpdateIn.ActiveRoundLineup != nil {
			t.Fatalf("expected ActiveRoundLineupSet=true and nil, got %+v", svc.gotUpdateIn)
		}

		reqOmitted := newTestRequest(http.MethodPatch, "/rooms/"+testSessionID, `{"status":"playing"}`, id)
		reqOmitted.SetPathValue("sessionId", testSessionID)
		recOmitted := httptest.NewRecorder()
		h.HandleUpdate(recOmitted, reqOmitted)
		if recOmitted.Code != http.StatusOK {
			t.Fatalf("omitted lineup: status=%d body=%s", recOmitted.Code, recOmitted.Body.String())
		}
		if svc.gotUpdateIn.ActiveRoundLineupSet {
			t.Fatalf("expected ActiveRoundLineupSet=false when omitted, got %+v", svc.gotUpdateIn)
		}
	})

	t.Run("accepts activeRoundLineup object, empty shortageSpectatorIds, and rejects null for non-nullable fields", func(t *testing.T) {
		svc := &fakeRoomService{
			updateSession: Session{ID: testSessionID, Status: StatusPlaying, Settings: json.RawMessage(`{}`)},
		}
		h := NewHandler(svc, nil)

		body := `{"status":"playing","shortageSpectatorIds":[],"activeRoundLineup":{"roundNo":1,"cycleNo":1,"gameType":"chinchiro","parentId":"p1","childIds":["p2"],"baseBet":100,"dealVersion":2}}`
		req := newTestRequest(http.MethodPatch, "/rooms/"+testSessionID, body, id)
		req.SetPathValue("sessionId", testSessionID)
		rec := httptest.NewRecorder()
		h.HandleUpdate(rec, req)
		if rec.Code != http.StatusOK {
			t.Fatalf("status=%d body=%s", rec.Code, rec.Body.String())
		}
		if !svc.gotUpdateIn.ActiveRoundLineupSet || svc.gotUpdateIn.ActiveRoundLineup == nil || svc.gotUpdateIn.ActiveRoundLineup.DealVersion == nil || *svc.gotUpdateIn.ActiveRoundLineup.DealVersion != 2 {
			t.Fatalf("unexpected lineup: %+v", svc.gotUpdateIn.ActiveRoundLineup)
		}
		if svc.gotUpdateIn.ShortageSpectatorIDs == nil || len(*svc.gotUpdateIn.ShortageSpectatorIDs) != 0 {
			t.Fatalf("unexpected spectators: %+v", svc.gotUpdateIn.ShortageSpectatorIDs)
		}

		for _, badBody := range []string{
			`{"status":null}`,
			`{"shortageSpectatorIds":null}`,
			`{"gameType":null}`,
			`{"chinchiroRates":null}`,
			`{"activeRoundLineup":{"roundNo":1}}`,
		} {
			svcBad := &fakeRoomService{}
			hBad := NewHandler(svcBad, nil)
			reqBad := newTestRequest(http.MethodPatch, "/rooms/"+testSessionID, badBody, id)
			reqBad.SetPathValue("sessionId", testSessionID)
			recBad := httptest.NewRecorder()
			hBad.HandleUpdate(recBad, reqBad)
			if recBad.Code != http.StatusBadRequest || decodeErr(t, recBad.Body.Bytes()).Error != httpx.CodeValidationError {
				t.Fatalf("body=%s: status=%d resp=%s", badBody, recBad.Code, recBad.Body.String())
			}
			if svcBad.updateCalls != 0 {
				t.Fatalf("body=%s: service should not be called", badBody)
			}
		}
	})

	t.Run("rejects empty body object through real service with 400 validation_error", func(t *testing.T) {
		h := NewHandler(NewService(&fakeStore{}, nil), nil)
		req := newTestRequest(http.MethodPatch, "/rooms/"+testSessionID, `{}`, id)
		req.SetPathValue("sessionId", testSessionID)
		rec := httptest.NewRecorder()
		h.HandleUpdate(rec, req)
		if rec.Code != http.StatusBadRequest || decodeErr(t, rec.Body.Bytes()).Error != httpx.CodeValidationError {
			t.Fatalf("status=%d body=%s", rec.Code, rec.Body.String())
		}
	})
}
