package friend

import (
	"errors"
	"strings"
	"testing"

	"github.com/jackc/pgx/v5/pgconn"
)

func TestClassifyCreateError(t *testing.T) {
	if err := classifyCreateError(&pgconn.PgError{Code: "23505", Detail: "secret-detail"}); !errors.Is(err, ErrFriendshipAlreadyExists) {
		t.Fatalf("23505 err = %v, want ErrFriendshipAlreadyExists", err)
	}

	raw := &pgconn.PgError{Code: "42P01", Message: "postgres://user:secret@internal/db"}
	got := classifyCreateError(raw)
	if !errors.Is(got, ErrFriendCreate) {
		t.Fatalf("other pg error = %v, want ErrFriendCreate", got)
	}
	if strings.Contains(got.Error(), "secret") {
		t.Fatalf("classified error leaked raw db message: %v", got)
	}
}
