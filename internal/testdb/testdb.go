// Package testdb gives database integration tests a private schema.
package testdb

import (
	"context"
	"crypto/rand"
	"net/url"
	"os"
	"strings"
	"testing"
	"time"

	"github.com/AdamWentworth/BinderLedger/internal/migrations"
	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/jackc/pgx/v5/stdlib"
	"github.com/pressly/goose/v3"
)

// Open creates a new schema, scopes the command's DATABASE_URL to it, and
// applies all migrations. Tests can run concurrently with other packages.
func Open(t *testing.T) (*pgxpool.Pool, *goose.Provider) {
	t.Helper()
	raw := os.Getenv("BINDERLEDGER_INTEGRATION_DATABASE_URL")
	if raw == "" {
		t.Skip("BINDERLEDGER_INTEGRATION_DATABASE_URL is not configured")
	}
	u, err := url.Parse(raw)
	if err != nil || (u.Scheme != "postgres" && u.Scheme != "postgresql") {
		t.Fatal("expected a PostgreSQL integration database URL")
	}
	schema := "test_" + strings.ToLower(rand.Text())
	query := u.Query()
	query.Set("search_path", schema)
	u.RawQuery = query.Encode()
	t.Setenv("DATABASE_URL", u.String())
	ctx := t.Context()
	pool, err := pgxpool.New(ctx, u.String())
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(pool.Close)
	if _, err := pool.Exec(ctx, "CREATE SCHEMA "+schema); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() {
		cleanup, cancel := context.WithTimeout(context.Background(), 10*time.Second)
		defer cancel()
		if _, err := pool.Exec(cleanup, "DROP SCHEMA "+schema+" CASCADE"); err != nil {
			t.Errorf("clean up test schema: %v", err)
		}
	})
	provider, err := goose.NewProvider(goose.DialectPostgres, stdlib.OpenDBFromPool(pool), migrations.Files)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = provider.Close() })
	if _, err := provider.Up(ctx); err != nil {
		t.Fatal(err)
	}
	return pool, provider
}
