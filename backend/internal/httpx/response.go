package httpx

import (
	"bytes"
	"encoding/json"
	"errors"
	"io"
	"net/http"
)

const (
	CodeValidationError = "validation_error"
	CodeUnauthorized    = "unauthorized"
	CodeForbidden       = "forbidden"
	CodeNotFound        = "not_found"
	CodeConflict        = "conflict"
	CodeInternalError   = "internal_error"

	maxJSONBodyBytes = 1 << 20
)

var (
	ErrInvalidJSON  = errors.New("invalid_json")
	ErrBodyTooLarge = errors.New("body_too_large")
)

type ErrorBody struct {
	Error   string `json:"error"`
	Message string `json:"message"`
}

func WriteJSON(w http.ResponseWriter, status int, payload any) {
	b, err := json.Marshal(payload)
	if err != nil {
		b = []byte(`{"error":"internal_error","message":"サーバーエラーが発生しました"}`)
		status = http.StatusInternalServerError
	}
	w.Header().Set("content-type", "application/json")
	w.WriteHeader(status)
	_, _ = w.Write(b)
}

func WriteError(w http.ResponseWriter, status int, code, message string) {
	WriteJSON(w, status, ErrorBody{
		Error:   code,
		Message: message,
	})
}

func WriteValidationError(w http.ResponseWriter, message string) {
	if message == "" {
		message = "入力内容を確認してください"
	}
	WriteError(w, http.StatusBadRequest, CodeValidationError, message)
}

func WriteUnauthorized(w http.ResponseWriter, message string) {
	if message == "" {
		message = "認証が必要です"
	}
	WriteError(w, http.StatusUnauthorized, CodeUnauthorized, message)
}

func WriteForbidden(w http.ResponseWriter, message string) {
	if message == "" {
		message = "アクセス権限がありません"
	}
	WriteError(w, http.StatusForbidden, CodeForbidden, message)
}

func WriteNotFound(w http.ResponseWriter, message string) {
	if message == "" {
		message = "対象が見つかりません"
	}
	WriteError(w, http.StatusNotFound, CodeNotFound, message)
}

func WriteConflict(w http.ResponseWriter, message string) {
	if message == "" {
		message = "競合が発生しました"
	}
	WriteError(w, http.StatusConflict, CodeConflict, message)
}

func WriteInternalError(w http.ResponseWriter, message string) {
	if message == "" {
		message = "サーバーエラーが発生しました"
	}
	WriteError(w, http.StatusInternalServerError, CodeInternalError, message)
}

func DecodeJSON(r *http.Request, dst any) error {
	if r == nil || r.Body == nil {
		return ErrInvalidJSON
	}
	raw, err := io.ReadAll(io.LimitReader(r.Body, maxJSONBodyBytes+1))
	if err != nil {
		return ErrInvalidJSON
	}
	if len(raw) > maxJSONBodyBytes {
		return ErrBodyTooLarge
	}

	dec := json.NewDecoder(bytes.NewReader(raw))
	if err := dec.Decode(dst); err != nil {
		return ErrInvalidJSON
	}
	var extra struct{}
	if err := dec.Decode(&extra); err != io.EOF {
		return ErrInvalidJSON
	}
	return nil
}
