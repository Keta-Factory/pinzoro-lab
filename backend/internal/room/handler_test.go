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

	addChipsPart  Participant
	addChipsErr   error
	gotAddSessID  string
	gotAddPartID  string
	gotAddAmount  int
	addChipsCalls int

	settleRes   SettleRoundResult
	settleErr   error
	gotSettleID string
	gotSettleIn SettleRoundInput
	settleCalls int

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

func (f *fakeRoomService) AddChips(_ context.Context, authSubject, sessionID, participantID string, amount int) (Participant, error) {
	f.addChipsCalls++
	f.gotSubject = authSubject
	f.gotAddSessID = sessionID
	f.gotAddPartID = participantID
	f.gotAddAmount = amount
	return f.addChipsPart, f.addChipsErr
}

func (f *fakeRoomService) SettleRound(_ context.Context, authSubject, sessionID string, in SettleRoundInput) (SettleRoundResult, error) {
	f.settleCalls++
	f.gotSubject = authSubject
	f.gotSettleID = sessionID
	f.gotSettleIn = in
	return f.settleRes, f.settleErr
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
			`{"initialChips":1000,"baseBet":100,"inviteCode":null}`,
			`{"initialChips":1000,"baseBet":100,"inviteCode":1111}`,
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

	t.Run("passes custom inviteCode and maps 400 invalid custom code and 409 invite_code_in_use", func(t *testing.T) {
		code := "NOMI"
		svc := &fakeRoomService{
			createSession: Session{
				ID:         testSessionID,
				Mode:       ModeOnline,
				Status:     StatusWaiting,
				InviteCode: &code,
				HostUserID: testHostID,
				Settings:   json.RawMessage(`{}`),
			},
		}
		h := NewHandler(svc, nil)
		rec := httptest.NewRecorder()
		h.HandleCreate(rec, newTestRequest(http.MethodPost, "/rooms", `{"initialChips":1000,"baseBet":100,"inviteCode":"  nomi "}`, id))
		if rec.Code != http.StatusCreated || svc.gotCreateIn.InviteCode != "  nomi " {
			t.Fatalf("status=%d inviteCode=%q body=%s", rec.Code, svc.gotCreateIn.InviteCode, rec.Body.String())
		}

		hInvalid := NewHandler(&fakeRoomService{createErr: ErrInvalidCustomInviteCode}, nil)
		recInvalid := httptest.NewRecorder()
		hInvalid.HandleCreate(recInvalid, newTestRequest(http.MethodPost, "/rooms", `{"initialChips":1000,"baseBet":100,"inviteCode":"12"}`, id))
		errInvalid := decodeErr(t, recInvalid.Body.Bytes())
		if recInvalid.Code != http.StatusBadRequest ||
			errInvalid.Error != httpx.CodeValidationError ||
			errInvalid.Message != "合言葉は3〜12文字の半角英数字で入力してください" {
			t.Fatalf("invalid: status=%d body=%+v", recInvalid.Code, errInvalid)
		}

		hConflict := NewHandler(&fakeRoomService{createErr: ErrInviteCodeInUse}, nil)
		recConflict := httptest.NewRecorder()
		hConflict.HandleCreate(recConflict, newTestRequest(http.MethodPost, "/rooms", `{"initialChips":1000,"baseBet":100,"inviteCode":"1111"}`, id))
		errConflict := decodeErr(t, recConflict.Body.Bytes())
		if recConflict.Code != http.StatusConflict ||
			errConflict.Error != CodeInviteCodeInUse ||
			errConflict.Message != "その合言葉は現在使用中です。別の合言葉を入力してください" {
			t.Fatalf("conflict: status=%d body=%+v", recConflict.Code, errConflict)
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

func TestHandlerAddChips(t *testing.T) {
	id := &auth.Identity{Provider: auth.ProviderClerk, Subject: "sub_host"}

	t.Run("returns 200 with updated Participant JSON", func(t *testing.T) {
		uid := testHostID
		svc := &fakeRoomService{
			addChipsPart: Participant{
				ID:           testPart1ID,
				SessionID:    testSessionID,
				UserID:       &uid,
				DisplayName:  "Host",
				SeatOrder:    0,
				InitialChips: 1000,
				AddedChips:   500,
				CurrentChips: 1500,
			},
		}
		h := NewHandler(svc, nil)
		req := newTestRequest(http.MethodPost, "/rooms/"+testSessionID+"/participants/"+testPart1ID+"/chips", `{"amount":500}`, id)
		req.SetPathValue("sessionId", testSessionID)
		req.SetPathValue("participantId", testPart1ID)
		rec := httptest.NewRecorder()
		h.HandleAddChips(rec, req)

		if rec.Code != http.StatusOK {
			t.Fatalf("status=%d body=%s", rec.Code, rec.Body.String())
		}
		var got Participant
		if err := json.Unmarshal(rec.Body.Bytes(), &got); err != nil {
			t.Fatalf("unmarshal: %v", err)
		}
		if got.ID != testPart1ID || got.AddedChips != 500 || got.CurrentChips != 1500 || svc.gotAddAmount != 500 {
			t.Fatalf("got=%+v svcAmount=%d", got, svc.gotAddAmount)
		}
	})

	t.Run("rejects unauthenticated, malformed body, and out-of-range amount", func(t *testing.T) {
		hUnauth := NewHandler(&fakeRoomService{}, nil)
		recUnauth := httptest.NewRecorder()
		hUnauth.HandleAddChips(recUnauth, newTestRequest(http.MethodPost, "/rooms/"+testSessionID+"/participants/"+testPart1ID+"/chips", `{"amount":500}`, nil))
		if recUnauth.Code != http.StatusUnauthorized {
			t.Fatalf("status=%d, want 401", recUnauth.Code)
		}

		for _, badBody := range []string{``, `{bad`, `{}`, `{"amount":null}`, `{"amount":10.5}`, `{"amount":"500"}`} {
			svc := &fakeRoomService{}
			h := NewHandler(svc, nil)
			req := newTestRequest(http.MethodPost, "/rooms/"+testSessionID+"/participants/"+testPart1ID+"/chips", badBody, id)
			req.SetPathValue("sessionId", testSessionID)
			req.SetPathValue("participantId", testPart1ID)
			rec := httptest.NewRecorder()
			h.HandleAddChips(rec, req)
			if rec.Code != http.StatusBadRequest || decodeErr(t, rec.Body.Bytes()).Error != httpx.CodeValidationError {
				t.Fatalf("body=%s: status=%d resp=%s", badBody, rec.Code, rec.Body.String())
			}
			if svc.addChipsCalls != 0 {
				t.Fatalf("body=%s: service should not be called", badBody)
			}
		}

		hReal := NewHandler(NewService(&fakeStore{}, nil), nil)
		for _, tc := range []struct {
			sessID string
			partID string
			body   string
		}{
			{"bad-uuid", testPart1ID, `{"amount":500}`},
			{testSessionID, "bad-uuid", `{"amount":500}`},
			{testSessionID, testPart1ID, `{"amount":0}`},
			{testSessionID, testPart1ID, `{"amount":-1}`},
			{testSessionID, testPart1ID, `{"amount":10000001}`},
		} {
			req := newTestRequest(http.MethodPost, "/rooms/"+tc.sessID+"/participants/"+tc.partID+"/chips", tc.body, id)
			req.SetPathValue("sessionId", tc.sessID)
			req.SetPathValue("participantId", tc.partID)
			rec := httptest.NewRecorder()
			hReal.HandleAddChips(rec, req)
			if rec.Code != http.StatusBadRequest || decodeErr(t, rec.Body.Bytes()).Error != httpx.CodeValidationError {
				t.Fatalf("sess=%s part=%s body=%s: status=%d resp=%s", tc.sessID, tc.partID, tc.body, rec.Code, rec.Body.String())
			}
		}
	})

	t.Run("maps 403, 409 session_finished, 404 participant_not_found, 404 not_found, and 500 without leaking DB error", func(t *testing.T) {
		errCases := []struct {
			svcErr     error
			wantStatus int
			wantCode   string
		}{
			{ErrForbidden, http.StatusForbidden, httpx.CodeForbidden},
			{ErrSessionFinished, http.StatusConflict, CodeSessionFinished},
			{ErrParticipantNotFound, http.StatusNotFound, CodeParticipantNotFound},
			{ErrRoomNotFound, http.StatusNotFound, httpx.CodeNotFound},
		}
		for _, tc := range errCases {
			h := NewHandler(&fakeRoomService{addChipsErr: tc.svcErr}, nil)
			req := newTestRequest(http.MethodPost, "/rooms/"+testSessionID+"/participants/"+testPart1ID+"/chips", `{"amount":500}`, id)
			req.SetPathValue("sessionId", testSessionID)
			req.SetPathValue("participantId", testPart1ID)
			rec := httptest.NewRecorder()
			h.HandleAddChips(rec, req)
			if rec.Code != tc.wantStatus || decodeErr(t, rec.Body.Bytes()).Error != tc.wantCode {
				t.Fatalf("err=%v: status=%d body=%s", tc.svcErr, rec.Code, rec.Body.String())
			}
		}

		var logged error
		hErr := NewHandler(&fakeRoomService{addChipsErr: errors.New("postgres://secret-chips@host/db")}, func(err error) {
			logged = err
		})
		req := newTestRequest(http.MethodPost, "/rooms/"+testSessionID+"/participants/"+testPart1ID+"/chips", `{"amount":500}`, id)
		req.SetPathValue("sessionId", testSessionID)
		req.SetPathValue("participantId", testPart1ID)
		rec := httptest.NewRecorder()
		hErr.HandleAddChips(rec, req)
		if rec.Code != http.StatusInternalServerError || strings.Contains(rec.Body.String(), "secret-chips") || decodeErr(t, rec.Body.Bytes()).Error != httpx.CodeInternalError || logged == nil {
			t.Fatalf("unexpected 500: status=%d body=%s logged=%v", rec.Code, rec.Body.String(), logged)
		}
	})
}

func TestHandlerSettleRound(t *testing.T) {
	id := &auth.Identity{Provider: auth.ProviderClerk, Subject: "sub_host"}
	validBody := `{"gameType":"chinchiro","cycleNo":2,"roundNo":3,"parentParticipantId":"` + testPart1ID + `","chipDeltas":{"` + testPart1ID + `":-200,"` + testPart2ID + `":200}}`

	t.Run("returns 201 when applied, forwards decoded input, and returns 200 on idempotent replay", func(t *testing.T) {
		svcApplied := &fakeRoomService{settleRes: SettleRoundResult{RoundNo: 3, Applied: true}}
		hApplied := NewHandler(svcApplied, nil)
		req1 := newTestRequest(http.MethodPost, "/rooms/"+testSessionID+"/rounds", validBody, id)
		req1.SetPathValue("sessionId", testSessionID)
		rec1 := httptest.NewRecorder()
		hApplied.HandleSettleRound(rec1, req1)
		if rec1.Code != http.StatusCreated || rec1.Body.String() != `{"roundNo":3,"applied":true}` {
			t.Fatalf("applied: status=%d body=%s", rec1.Code, rec1.Body.String())
		}
		if svcApplied.gotSubject != "sub_host" ||
			svcApplied.gotSettleID != testSessionID ||
			svcApplied.gotSettleIn.GameType != GameTypeChinchiro ||
			svcApplied.gotSettleIn.CycleNo != 2 ||
			svcApplied.gotSettleIn.RoundNo != 3 ||
			svcApplied.gotSettleIn.ParentParticipantID != testPart1ID ||
			svcApplied.gotSettleIn.ChipDeltas[testPart1ID] != -200 ||
			svcApplied.gotSettleIn.ChipDeltas[testPart2ID] != 200 {
			t.Fatalf("unexpected forwarded input: sub=%q id=%q in=%+v", svcApplied.gotSubject, svcApplied.gotSettleID, svcApplied.gotSettleIn)
		}

		hReplay := NewHandler(&fakeRoomService{settleRes: SettleRoundResult{RoundNo: 3, Applied: false}}, nil)
		req2 := newTestRequest(http.MethodPost, "/rooms/"+testSessionID+"/rounds", validBody, id)
		req2.SetPathValue("sessionId", testSessionID)
		rec2 := httptest.NewRecorder()
		hReplay.HandleSettleRound(rec2, req2)
		if rec2.Code != http.StatusOK || rec2.Body.String() != `{"roundNo":3,"applied":false}` {
			t.Fatalf("replay: status=%d body=%s", rec2.Code, rec2.Body.String())
		}
	})

	t.Run("rejects unauthenticated, malformed bodies, invalid UUIDs, null delta value, and zero-sum mismatch", func(t *testing.T) {
		hUnauth := NewHandler(&fakeRoomService{}, nil)
		recUnauth := httptest.NewRecorder()
		hUnauth.HandleSettleRound(recUnauth, newTestRequest(http.MethodPost, "/rooms/"+testSessionID+"/rounds", validBody, nil))
		if recUnauth.Code != http.StatusUnauthorized {
			t.Fatalf("status=%d, want 401", recUnauth.Code)
		}

		badBodies := []string{
			``,
			`{bad`,
			`{"gameType":"chinchiro","cycleNo":1,"roundNo":1,"parentParticipantId":"` + testPart1ID + `"}`,
			`{"gameType":"chinchiro","cycleNo":1,"roundNo":1,"parentParticipantId":"` + testPart1ID + `","chipDeltas":null}`,
			`{"gameType":"chinchiro","cycleNo":1,"roundNo":1,"parentParticipantId":"` + testPart1ID + `","chipDeltas":{"` + testPart1ID + `":null}}`,
			`{"gameType":"chinchiro","cycleNo":1,"roundNo":1,"parentParticipantId":"` + testPart1ID + `","chipDeltas":{"` + testPart1ID + `":1.5}}`,
			`{"gameType":null,"cycleNo":1,"roundNo":1,"parentParticipantId":"` + testPart1ID + `","chipDeltas":{}}`,
		}
		for _, body := range badBodies {
			svc := &fakeRoomService{}
			h := NewHandler(svc, nil)
			req := newTestRequest(http.MethodPost, "/rooms/"+testSessionID+"/rounds", body, id)
			req.SetPathValue("sessionId", testSessionID)
			rec := httptest.NewRecorder()
			h.HandleSettleRound(rec, req)
			if rec.Code != http.StatusBadRequest || decodeErr(t, rec.Body.Bytes()).Error != httpx.CodeValidationError || svc.settleCalls != 0 {
				t.Fatalf("body=%s: status=%d resp=%s calls=%d", body, rec.Code, rec.Body.String(), svc.settleCalls)
			}
		}

		hReal := NewHandler(NewService(&fakeStore{}, nil), nil)
		for _, tc := range []struct {
			sessID string
			body   string
		}{
			{"bad-uuid", validBody},
			{testSessionID, `{"gameType":"chinchiro","cycleNo":1,"roundNo":1,"parentParticipantId":"bad-uuid","chipDeltas":{}}`},
			{testSessionID, `{"gameType":"chinchiro","cycleNo":1,"roundNo":1,"parentParticipantId":"` + testPart1ID + `","chipDeltas":{"bad-key":0}}`},
		} {
			req := newTestRequest(http.MethodPost, "/rooms/"+tc.sessID+"/rounds", tc.body, id)
			req.SetPathValue("sessionId", tc.sessID)
			rec := httptest.NewRecorder()
			hReal.HandleSettleRound(rec, req)
			if rec.Code != http.StatusBadRequest || decodeErr(t, rec.Body.Bytes()).Error != httpx.CodeValidationError {
				t.Fatalf("sess=%s body=%s: status=%d resp=%s", tc.sessID, tc.body, rec.Code, rec.Body.String())
			}
		}

		nonZeroBody := `{"gameType":"chinchiro","cycleNo":1,"roundNo":1,"parentParticipantId":"` + testPart1ID + `","chipDeltas":{"` + testPart1ID + `":-200,"` + testPart2ID + `":100}}`
		reqNZ := newTestRequest(http.MethodPost, "/rooms/"+testSessionID+"/rounds", nonZeroBody, id)
		reqNZ.SetPathValue("sessionId", testSessionID)
		recNZ := httptest.NewRecorder()
		hReal.HandleSettleRound(recNZ, reqNZ)
		if recNZ.Code != http.StatusBadRequest || decodeErr(t, recNZ.Body.Bytes()).Error != CodeInvalidChipDeltas {
			t.Fatalf("non-zero sum: status=%d body=%s", recNZ.Code, recNZ.Body.String())
		}
	})

	t.Run("maps 400 invalid_participant, 403, 409 session_finished, 404, and 500 without leaking DB error", func(t *testing.T) {
		errCases := []struct {
			svcErr     error
			wantStatus int
			wantCode   string
		}{
			{ErrInvalidParticipant, http.StatusBadRequest, CodeInvalidParticipant},
			{ErrInvalidChipDeltas, http.StatusBadRequest, CodeInvalidChipDeltas},
			{ErrForbidden, http.StatusForbidden, httpx.CodeForbidden},
			{ErrSessionFinished, http.StatusConflict, CodeSessionFinished},
			{ErrRoomNotFound, http.StatusNotFound, httpx.CodeNotFound},
		}
		for _, tc := range errCases {
			h := NewHandler(&fakeRoomService{settleErr: tc.svcErr}, nil)
			req := newTestRequest(http.MethodPost, "/rooms/"+testSessionID+"/rounds", validBody, id)
			req.SetPathValue("sessionId", testSessionID)
			rec := httptest.NewRecorder()
			h.HandleSettleRound(rec, req)
			if rec.Code != tc.wantStatus || decodeErr(t, rec.Body.Bytes()).Error != tc.wantCode {
				t.Fatalf("err=%v: status=%d body=%s", tc.svcErr, rec.Code, rec.Body.String())
			}
		}

		var logged error
		hErr := NewHandler(&fakeRoomService{settleErr: errors.New("postgres://secret-round@host/db")}, func(err error) {
			logged = err
		})
		req := newTestRequest(http.MethodPost, "/rooms/"+testSessionID+"/rounds", validBody, id)
		req.SetPathValue("sessionId", testSessionID)
		rec := httptest.NewRecorder()
		hErr.HandleSettleRound(rec, req)
		if rec.Code != http.StatusInternalServerError || strings.Contains(rec.Body.String(), "secret-round") || decodeErr(t, rec.Body.Bytes()).Error != httpx.CodeInternalError || logged == nil {
			t.Fatalf("unexpected 500: status=%d body=%s logged=%v", rec.Code, rec.Body.String(), logged)
		}
	})
}
