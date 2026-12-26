package health

import (
	"context"
	"encoding/json"
	"net/http"
)

type DBPinger interface {
	Ping(ctx context.Context) error
}

type Response struct {
	StatusCode int
	Headers    map[string]string
	Body       string
}

type Handler struct {
	pinger DBPinger
	onErr  func(error)
}

func NewHandler(pinger DBPinger, onErr func(error)) *Handler {
	return &Handler{
		pinger: pinger,
		onErr:  onErr,
	}
}

func (h *Handler) HandleDBHealth(ctx context.Context) Response {
	if err := h.pinger.Ping(ctx); err != nil {
		if h.onErr != nil {
			h.onErr(err)
		}
		return jsonResponse(http.StatusServiceUnavailable, map[string]string{"db": "error"})
	}
	return jsonResponse(http.StatusOK, map[string]string{"db": "ok"})
}

func jsonResponse(status int, payload map[string]string) Response {
	b, _ := json.Marshal(payload)
	return Response{
		StatusCode: status,
		Headers: map[string]string{
			"content-type": "application/json",
		},
		Body: string(b),
	}
}
