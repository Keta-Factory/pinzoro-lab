package httpx

import (
	"bytes"
	"context"
	"encoding/base64"
	"encoding/json"
	"io"
	"log/slog"
	"net/http"
	"strings"
	"testing"

	"github.com/aws/aws-lambda-go/events"
)

func TestLambdaAdapterRoutingHeadersQueryBodyAndPathParam(t *testing.T) {
	mux := NewMux()
	mux.HandleFunc("PATCH /rooms/{id}", func(w http.ResponseWriter, r *http.Request) {
		rawBody, _ := io.ReadAll(r.Body)
		WriteJSON(w, http.StatusOK, map[string]string{
			"id":     r.PathValue("id"),
			"filter": r.URL.Query().Get("filter"),
			"custom": r.Header.Get("X-Custom"),
			"body":   string(rawBody),
		})
	})

	var logBuf bytes.Buffer
	logger := slog.New(slog.NewJSONHandler(&logBuf, nil))
	lambdaHandler := NewLambdaHandler(mux, logger)

	res, err := lambdaHandler(context.Background(), events.APIGatewayV2HTTPRequest{
		RawPath:        "/rooms/room-42",
		RawQueryString: "filter=active&token=secret-query-token",
		Headers: map[string]string{
			"X-Custom":      "hello",
			"Authorization": "Bearer super-secret-jwt",
		},
		Body: `{"name":"test"}`,
		RequestContext: events.APIGatewayV2HTTPRequestContext{
			RequestID: "req-123",
			HTTP: events.APIGatewayV2HTTPRequestContextHTTPDescription{
				Method: http.MethodPatch,
				Path:   "/rooms/room-42",
			},
		},
	})
	if err != nil {
		t.Fatalf("unexpected error: %v", err)
	}
	if res.StatusCode != http.StatusOK {
		t.Fatalf("status = %d, want 200 (body=%s)", res.StatusCode, res.Body)
	}
	if res.Headers["content-type"] != "application/json" {
		t.Fatalf("content-type = %q, want application/json", res.Headers["content-type"])
	}

	var got map[string]string
	if err := json.Unmarshal([]byte(res.Body), &got); err != nil {
		t.Fatalf("unmarshal response: %v", err)
	}
	if got["id"] != "room-42" || got["filter"] != "active" || got["custom"] != "hello" || got["body"] != `{"name":"test"}` {
		t.Fatalf("unexpected response payload: %+v", got)
	}

	logLine := logBuf.String()
	if strings.Contains(logLine, "super-secret-jwt") || strings.Contains(logLine, "secret-query-token") {
		t.Fatalf("log leaked sensitive data: %s", logLine)
	}
	var logEntry map[string]any
	if err := json.Unmarshal(logBuf.Bytes(), &logEntry); err != nil {
		t.Fatalf("unmarshal log json: %v", err)
	}
	if logEntry["requestId"] != "req-123" || logEntry["method"] != "PATCH" || logEntry["path"] != "/rooms/room-42" {
		t.Fatalf("unexpected log fields: %+v", logEntry)
	}
	if logEntry["status"] != float64(http.StatusOK) {
		t.Fatalf("log status = %v, want 200", logEntry["status"])
	}
	if _, ok := logEntry["latencyMs"]; !ok {
		t.Fatalf("expected latencyMs in log entry: %+v", logEntry)
	}
}

func TestLambdaAdapterBase64BodyAndNotFound(t *testing.T) {
	mux := NewMux()
	mux.HandleFunc("POST /echo", func(w http.ResponseWriter, r *http.Request) {
		var payload map[string]string
		if err := DecodeJSON(r, &payload); err != nil {
			WriteValidationError(w, "不正なJSONです")
			return
		}
		WriteJSON(w, http.StatusOK, payload)
	})
	lambdaHandler := NewLambdaHandler(mux, nil)

	t.Run("decodes base64 body", func(t *testing.T) {
		encoded := base64.StdEncoding.EncodeToString([]byte(`{"msg":"ok"}`))
		res, err := lambdaHandler(context.Background(), events.APIGatewayV2HTTPRequest{
			RawPath:         "/echo",
			Body:            encoded,
			IsBase64Encoded: true,
			RequestContext: events.APIGatewayV2HTTPRequestContext{
				HTTP: events.APIGatewayV2HTTPRequestContextHTTPDescription{Method: http.MethodPost},
			},
		})
		if err != nil {
			t.Fatalf("unexpected error: %v", err)
		}
		if res.StatusCode != http.StatusOK || res.Body != `{"msg":"ok"}` {
			t.Fatalf("unexpected response: status=%d body=%s", res.StatusCode, res.Body)
		}
	})

	t.Run("returns 400 on invalid base64", func(t *testing.T) {
		res, err := lambdaHandler(context.Background(), events.APIGatewayV2HTTPRequest{
			RawPath:         "/echo",
			Body:            "%%%not-base64%%%",
			IsBase64Encoded: true,
			RequestContext: events.APIGatewayV2HTTPRequestContext{
				HTTP: events.APIGatewayV2HTTPRequestContextHTTPDescription{Method: http.MethodPost},
			},
		})
		if err != nil {
			t.Fatalf("unexpected error: %v", err)
		}
		if res.StatusCode != http.StatusBadRequest {
			t.Fatalf("status = %d, want 400", res.StatusCode)
		}
	})

	t.Run("returns unified 404 json for unknown route", func(t *testing.T) {
		res, err := lambdaHandler(context.Background(), events.APIGatewayV2HTTPRequest{
			RawPath: "/unknown",
			RequestContext: events.APIGatewayV2HTTPRequestContext{
				HTTP: events.APIGatewayV2HTTPRequestContextHTTPDescription{Method: http.MethodGet},
			},
		})
		if err != nil {
			t.Fatalf("unexpected error: %v", err)
		}
		if res.StatusCode != http.StatusNotFound {
			t.Fatalf("status = %d, want 404", res.StatusCode)
		}
		var body ErrorBody
		if err := json.Unmarshal([]byte(res.Body), &body); err != nil {
			t.Fatalf("unmarshal error body: %v", err)
		}
		if body.Error != CodeNotFound || body.Message == "" {
			t.Fatalf("unexpected error body: %+v", body)
		}
	})
}

func TestRequireAuthMiddleware(t *testing.T) {
	mux := NewMux()
	mux.Handle("GET /private", RequireAuth(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		id, ok := IdentityFromContext(r.Context())
		if !ok {
			WriteInternalError(w, "")
			return
		}
		WriteJSON(w, http.StatusOK, map[string]string{"sub": id.Subject, "name": id.DisplayName})
	})))

	lambdaHandler := NewLambdaHandler(mux, nil)

	t.Run("rejects unauthenticated request with 401", func(t *testing.T) {
		res, err := lambdaHandler(context.Background(), events.APIGatewayV2HTTPRequest{
			RawPath: "/private",
			RequestContext: events.APIGatewayV2HTTPRequestContext{
				HTTP: events.APIGatewayV2HTTPRequestContextHTTPDescription{Method: http.MethodGet},
			},
		})
		if err != nil {
			t.Fatalf("unexpected error: %v", err)
		}
		if res.StatusCode != http.StatusUnauthorized {
			t.Fatalf("status = %d, want 401", res.StatusCode)
		}
		var body ErrorBody
		if err := json.Unmarshal([]byte(res.Body), &body); err != nil {
			t.Fatalf("unmarshal error body: %v", err)
		}
		if body.Error != CodeUnauthorized || body.Message == "" {
			t.Fatalf("unexpected error body: %+v", body)
		}
	})

	t.Run("attaches verified identity to context", func(t *testing.T) {
		res, err := lambdaHandler(context.Background(), events.APIGatewayV2HTTPRequest{
			RawPath: "/private",
			RequestContext: events.APIGatewayV2HTTPRequestContext{
				HTTP: events.APIGatewayV2HTTPRequestContextHTTPDescription{Method: http.MethodGet},
				Authorizer: &events.APIGatewayV2HTTPRequestContextAuthorizerDescription{
					JWT: &events.APIGatewayV2HTTPRequestContextAuthorizerJWTDescription{
						Claims: map[string]string{
							"sub":  "user_999",
							"name": "Pinzoro",
						},
					},
				},
			},
		})
		if err != nil {
			t.Fatalf("unexpected error: %v", err)
		}
		if res.StatusCode != http.StatusOK {
			t.Fatalf("status = %d, want 200", res.StatusCode)
		}
		var got map[string]string
		if err := json.Unmarshal([]byte(res.Body), &got); err != nil {
			t.Fatalf("unmarshal body: %v", err)
		}
		if got["sub"] != "user_999" || got["name"] != "Pinzoro" {
			t.Fatalf("unexpected body: %+v", got)
		}
	})
}

func TestErrorHelpersAndPanicRecovery(t *testing.T) {
	cases := []struct {
		name       string
		fn         func(w http.ResponseWriter)
		wantStatus int
		wantCode   string
	}{
		{"validation", func(w http.ResponseWriter) { WriteValidationError(w, "") }, http.StatusBadRequest, CodeValidationError},
		{"unauthorized", func(w http.ResponseWriter) { WriteUnauthorized(w, "") }, http.StatusUnauthorized, CodeUnauthorized},
		{"forbidden", func(w http.ResponseWriter) { WriteForbidden(w, "") }, http.StatusForbidden, CodeForbidden},
		{"not_found", func(w http.ResponseWriter) { WriteNotFound(w, "") }, http.StatusNotFound, CodeNotFound},
		{"conflict", func(w http.ResponseWriter) { WriteConflict(w, "") }, http.StatusConflict, CodeConflict},
		{"internal", func(w http.ResponseWriter) { WriteInternalError(w, "") }, http.StatusInternalServerError, CodeInternalError},
	}

	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			rec := newResponseRecorder()
			tc.fn(rec)
			res := rec.toAPIGatewayResponse()
			if res.StatusCode != tc.wantStatus {
				t.Fatalf("status = %d, want %d", res.StatusCode, tc.wantStatus)
			}
			var body ErrorBody
			if err := json.Unmarshal([]byte(res.Body), &body); err != nil {
				t.Fatalf("unmarshal body: %v", err)
			}
			if body.Error != tc.wantCode || body.Message == "" {
				t.Fatalf("unexpected error body: %+v", body)
			}
		})
	}

	t.Run("recovers panic without leaking details", func(t *testing.T) {
		mux := NewMux()
		mux.HandleFunc("GET /boom", func(http.ResponseWriter, *http.Request) {
			panic("postgres://user:secret@db.internal/app")
		})
		var logBuf bytes.Buffer
		logger := slog.New(slog.NewJSONHandler(&logBuf, nil))
		res, err := NewLambdaHandler(mux, logger)(context.Background(), events.APIGatewayV2HTTPRequest{
			RawPath: "/boom",
			RequestContext: events.APIGatewayV2HTTPRequestContext{
				RequestID: "req-panic",
				HTTP:      events.APIGatewayV2HTTPRequestContextHTTPDescription{Method: http.MethodGet},
			},
		})
		if err != nil {
			t.Fatalf("unexpected error: %v", err)
		}
		if res.StatusCode != http.StatusInternalServerError {
			t.Fatalf("status = %d, want 500", res.StatusCode)
		}
		if strings.Contains(res.Body, "secret") || strings.Contains(logBuf.String(), "secret") {
			t.Fatalf("leaked panic detail: body=%s log=%s", res.Body, logBuf.String())
		}
	})

	t.Run("resets partial body and headers when panic happens after write", func(t *testing.T) {
		mux := NewMux()
		mux.HandleFunc("GET /partial", func(w http.ResponseWriter, _ *http.Request) {
			w.Header().Set("X-Partial", "1")
			w.WriteHeader(http.StatusOK)
			_, _ = w.Write([]byte(`{"partial":`))
			panic("boom after write")
		})
		res, err := NewLambdaHandler(mux, nil)(context.Background(), events.APIGatewayV2HTTPRequest{
			RawPath: "/partial",
			RequestContext: events.APIGatewayV2HTTPRequestContext{
				HTTP: events.APIGatewayV2HTTPRequestContextHTTPDescription{Method: http.MethodGet},
			},
		})
		if err != nil {
			t.Fatalf("unexpected error: %v", err)
		}
		if res.StatusCode != http.StatusInternalServerError {
			t.Fatalf("status = %d, want 500", res.StatusCode)
		}
		if _, leakedHeader := res.Headers["x-partial"]; leakedHeader {
			t.Fatalf("expected partial header to be cleared: %+v", res.Headers)
		}
		var body ErrorBody
		if err := json.Unmarshal([]byte(res.Body), &body); err != nil {
			t.Fatalf("expected valid error json, got %q: %v", res.Body, err)
		}
		if body.Error != CodeInternalError {
			t.Fatalf("error = %q, want %q", body.Error, CodeInternalError)
		}
	})

	t.Run("preserves query when path contains hash or spaces", func(t *testing.T) {
		mux := NewMux()
		mux.HandleFunc("GET /items/{id}", func(w http.ResponseWriter, r *http.Request) {
			WriteJSON(w, http.StatusOK, map[string]string{
				"id": r.PathValue("id"),
				"q":  r.URL.Query().Get("q"),
			})
		})
		lambdaHandler := NewLambdaHandler(mux, nil)

		res, err := lambdaHandler(context.Background(), events.APIGatewayV2HTTPRequest{
			RawPath:        "/items/a#b",
			RawQueryString: "q=ok",
			RequestContext: events.APIGatewayV2HTTPRequestContext{
				HTTP: events.APIGatewayV2HTTPRequestContextHTTPDescription{Method: http.MethodGet},
			},
		})
		if err != nil || res.StatusCode != http.StatusOK {
			t.Fatalf("hash path failed: err=%v status=%d body=%s", err, res.StatusCode, res.Body)
		}
		var got map[string]string
		if err := json.Unmarshal([]byte(res.Body), &got); err != nil {
			t.Fatalf("unmarshal: %v", err)
		}
		if got["id"] != "a#b" || got["q"] != "ok" {
			t.Fatalf("unexpected hash path result: %+v", got)
		}

		res2, err := lambdaHandler(context.Background(), events.APIGatewayV2HTTPRequest{
			RawQueryString: "q=space",
			RequestContext: events.APIGatewayV2HTTPRequestContext{
				HTTP: events.APIGatewayV2HTTPRequestContextHTTPDescription{
					Method: http.MethodGet,
					Path:   "/items/hello world",
				},
			},
		})
		if err != nil || res2.StatusCode != http.StatusOK {
			t.Fatalf("fallback path failed: err=%v status=%d body=%s", err, res2.StatusCode, res2.Body)
		}
		var got2 map[string]string
		if err := json.Unmarshal([]byte(res2.Body), &got2); err != nil {
			t.Fatalf("unmarshal: %v", err)
		}
		if got2["id"] != "hello world" || got2["q"] != "space" {
			t.Fatalf("unexpected fallback path result: %+v", got2)
		}
	})

	t.Run("rejects json body larger than limit", func(t *testing.T) {
		oversized := `{"name":"` + strings.Repeat("a", maxJSONBodyBytes) + `"}`
		req, err := http.NewRequest(http.MethodPost, "http://lambda.local/me", strings.NewReader(oversized))
		if err != nil {
			t.Fatalf("new request: %v", err)
		}
		var dst map[string]string
		if err := DecodeJSON(req, &dst); err != ErrBodyTooLarge {
			t.Fatalf("err = %v, want ErrBodyTooLarge", err)
		}
	})
}
