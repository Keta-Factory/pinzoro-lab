package httpx

import (
	"bytes"
	"context"
	"encoding/base64"
	"io"
	"log/slog"
	"net/http"
	"net/url"
	"strings"
	"time"

	"github.com/aws/aws-lambda-go/events"
)

func NewMux() *http.ServeMux {
	mux := http.NewServeMux()
	mux.HandleFunc("/", func(w http.ResponseWriter, _ *http.Request) {
		WriteNotFound(w, "エンドポイントが見つかりません")
	})
	return mux
}

func NewLambdaHandler(
	handler http.Handler,
	logger *slog.Logger,
) func(context.Context, events.APIGatewayV2HTTPRequest) (events.APIGatewayV2HTTPResponse, error) {
	return func(ctx context.Context, req events.APIGatewayV2HTTPRequest) (events.APIGatewayV2HTTPResponse, error) {
		start := time.Now()
		rec := newResponseRecorder()

		httpReq, err := buildHTTPRequest(ctx, req)
		if err != nil {
			WriteValidationError(rec, "リクエスト形式が不正です")
			res := rec.toAPIGatewayResponse()
			logRequest(ctx, logger, req.RequestContext.RequestID, requestMethod(req), requestPath(req), res.StatusCode, start)
			return res, nil
		}

		serveSafely(handler, rec, httpReq, logger, req.RequestContext.RequestID)
		res := rec.toAPIGatewayResponse()
		logRequest(ctx, logger, req.RequestContext.RequestID, httpReq.Method, httpReq.URL.Path, res.StatusCode, start)
		return res, nil
	}
}

func serveSafely(handler http.Handler, rec *responseRecorder, r *http.Request, logger *slog.Logger, requestID string) {
	defer func() {
		if recover() != nil {
			if logger != nil {
				logger.ErrorContext(
					r.Context(),
					"http_panic",
					"requestId", requestID,
					"method", r.Method,
					"path", r.URL.Path,
				)
			}
			rec.reset()
			WriteInternalError(rec, "")
		}
	}()
	handler.ServeHTTP(rec, r)
}

func logRequest(ctx context.Context, logger *slog.Logger, requestID, method, path string, status int, start time.Time) {
	if logger == nil {
		return
	}
	logger.InfoContext(
		ctx,
		"http_request",
		"requestId", requestID,
		"method", method,
		"path", path,
		"status", status,
		"latencyMs", time.Since(start).Milliseconds(),
	)
}

func buildHTTPRequest(ctx context.Context, req events.APIGatewayV2HTTPRequest) (*http.Request, error) {
	method := requestMethod(req)
	rawQuery := req.RawQueryString
	if rawQuery == "" && len(req.QueryStringParameters) > 0 {
		values := url.Values{}
		for k, v := range req.QueryStringParameters {
			values.Set(k, v)
		}
		rawQuery = values.Encode()
	}

	var bodyReader io.Reader
	if req.IsBase64Encoded {
		decoded, err := base64.StdEncoding.DecodeString(req.Body)
		if err != nil {
			return nil, err
		}
		bodyReader = bytes.NewReader(decoded)
	} else {
		bodyReader = strings.NewReader(req.Body)
	}

	httpReq, err := http.NewRequestWithContext(withAPIGatewayRequest(ctx, req), method, "http://lambda.local/", bodyReader)
	if err != nil {
		return nil, err
	}

	if req.RawPath != "" {
		rawPath := normalizePath(req.RawPath)
		unescaped, err := url.PathUnescape(rawPath)
		if err != nil {
			return nil, err
		}
		httpReq.URL.Path = unescaped
		httpReq.URL.RawPath = rawPath
	} else {
		httpReq.URL.Path = normalizePath(req.RequestContext.HTTP.Path)
		httpReq.URL.RawPath = ""
	}
	httpReq.URL.RawQuery = rawQuery
	httpReq.RequestURI = httpReq.URL.RequestURI()

	for k, v := range req.Headers {
		httpReq.Header.Add(k, v)
	}
	if host := httpReq.Header.Get("Host"); host != "" {
		httpReq.Host = host
	}
	if len(req.Cookies) > 0 && httpReq.Header.Get("Cookie") == "" {
		httpReq.Header.Set("Cookie", strings.Join(req.Cookies, "; "))
	}
	for k, v := range req.PathParameters {
		httpReq.SetPathValue(k, v)
	}

	return httpReq, nil
}

func requestMethod(req events.APIGatewayV2HTTPRequest) string {
	if req.RequestContext.HTTP.Method != "" {
		return req.RequestContext.HTTP.Method
	}
	return http.MethodGet
}

func requestPath(req events.APIGatewayV2HTTPRequest) string {
	if req.RawPath != "" {
		return normalizePath(req.RawPath)
	}
	return normalizePath(req.RequestContext.HTTP.Path)
}

func normalizePath(path string) string {
	if path == "" {
		return "/"
	}
	if !strings.HasPrefix(path, "/") {
		return "/" + path
	}
	return path
}

type responseRecorder struct {
	header      http.Header
	statusCode  int
	wroteHeader bool
	body        bytes.Buffer
}

func newResponseRecorder() *responseRecorder {
	return &responseRecorder{
		header: make(http.Header),
	}
}

func (r *responseRecorder) reset() {
	r.header = make(http.Header)
	r.statusCode = 0
	r.wroteHeader = false
	r.body.Reset()
}

func (r *responseRecorder) Header() http.Header {
	return r.header
}

func (r *responseRecorder) WriteHeader(statusCode int) {
	if r.wroteHeader {
		return
	}
	r.statusCode = statusCode
	r.wroteHeader = true
}

func (r *responseRecorder) Write(b []byte) (int, error) {
	if !r.wroteHeader {
		r.WriteHeader(http.StatusOK)
	}
	return r.body.Write(b)
}

func (r *responseRecorder) toAPIGatewayResponse() events.APIGatewayV2HTTPResponse {
	status := r.statusCode
	if status == 0 {
		status = http.StatusOK
	}

	headers := make(map[string]string, len(r.header))
	var cookies []string
	for k, vals := range r.header {
		if len(vals) == 0 {
			continue
		}
		lk := strings.ToLower(k)
		if lk == "set-cookie" {
			cookies = append(cookies, vals...)
			continue
		}
		headers[lk] = strings.Join(vals, ",")
	}

	return events.APIGatewayV2HTTPResponse{
		StatusCode: status,
		Headers:    headers,
		Cookies:    cookies,
		Body:       r.body.String(),
	}
}
