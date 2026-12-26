package health

import (
	"context"
	"errors"
	"net/http"
	"strings"
	"testing"
)

type stubPinger struct {
	err error
}

func (s stubPinger) Ping(context.Context) error {
	return s.err
}

func TestHandleDBHealthOK(t *testing.T) {
	h := NewHandler(stubPinger{}, nil)
	res := h.HandleDBHealth(context.Background())

	if res.StatusCode != http.StatusOK {
		t.Fatalf("expected status 200, got %d", res.StatusCode)
	}
	if res.Body != `{"db":"ok"}` {
		t.Fatalf("unexpected body: %s", res.Body)
	}
	if res.Headers["content-type"] != "application/json" {
		t.Fatalf("unexpected content-type: %s", res.Headers["content-type"])
	}
}

func TestHandleDBHealthErrorHidesDetails(t *testing.T) {
	secret := "postgres://user:super-secret-pass@example.neon.tech/neondb"
	var logged error
	h := NewHandler(stubPinger{err: errors.New(secret)}, func(err error) {
		logged = err
	})

	res := h.HandleDBHealth(context.Background())

	if res.StatusCode != http.StatusServiceUnavailable {
		t.Fatalf("expected status 503, got %d", res.StatusCode)
	}
	if res.Body != `{"db":"error"}` {
		t.Fatalf("unexpected body: %s", res.Body)
	}
	if strings.Contains(res.Body, "super-secret-pass") {
		t.Fatal("response body leaked secret")
	}
	if logged == nil {
		t.Fatal("expected error callback to be invoked")
	}
}
