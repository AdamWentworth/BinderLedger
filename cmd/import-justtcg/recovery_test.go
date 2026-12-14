package main

import (
	"errors"
	"log/slog"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"github.com/AdamWentworth/BinderLedger/internal/market"
	"github.com/AdamWentworth/BinderLedger/internal/testdb"
)

func TestDatabasePartialHistoryImportAndRebuildFailure(t *testing.T) {
	db, _ := testdb.Open(t)
	ctx := t.Context()
	dir := t.TempDir()
	write := func(name, body string) {
		t.Helper()
		if err := os.WriteFile(filepath.Join(dir, name+"-pokemon.json"), []byte(body), 0600); err != nil {
			t.Fatal(err)
		}
	}
	write("a", `{"collectedAt":"2026-06-02T12:00:00Z","set":{"id":"s","name":"Test"},"cards":[{"id":"c","name":"Card","variants":[
		{"id":"v","condition":"Near Mint","printing":"Normal","language":"English","price":15,
		 "priceHistory":[{"t":1780272000,"p":10},{"t":1780358400,"p":15}]}]}]}`)
	write("b", "{")
	err := market.RunPriceImport(ctx, db, func() error { return importDirectory(ctx, slog.Default(), db, dir) })
	if err == nil || !strings.Contains(err.Error(), "b-pokemon.json") {
		t.Fatalf("missing file failure: %v", err)
	}
	check := func(want int, pending bool) {
		t.Helper()
		var catalog, movement int
		err := db.QueryRow(ctx, `SELECT q.near_mint_price::int,m.end_price::int
			FROM market_variant_movements m JOIN catalog_price_quality q ON q.card_id='c'
			WHERE m.period='1d' AND m.variant_id='v'`).Scan(&catalog, &movement)
		if err != nil || catalog != want || movement != want {
			t.Fatalf("catalog=%d, movement=%d, want %d: %v", catalog, movement, want, err)
		}
		state, err := market.ReadSnapshotState(ctx, db)
		if err != nil || (state.PendingSince != nil) != pending {
			t.Fatalf("unexpected state %+v: %v", state, err)
		}
	}
	check(15, false)

	// Fail the second half of the rebuild after quality has been refreshed.
	if _, err := db.Exec(ctx, `ALTER TABLE market_variant_movements ADD CONSTRAINT reject_new CHECK (end_price<>19)`); err != nil {
		t.Fatal(err)
	}
	ingestErr := errors.New("later file failed")
	err = market.RunPriceImport(ctx, db, func() error {
		tx, err := db.Begin(ctx)
		if err != nil {
			return err
		}
		defer tx.Rollback(ctx)
		if _, err := tx.Exec(ctx, `
			UPDATE catalog_card_variants SET current_price=19 WHERE id='v';
			UPDATE price_observations SET price=19 WHERE variant_id='v' AND observed_on='2026-06-02';
		`); err != nil {
			return err
		}
		if err := market.CommitPrices(ctx, tx); err != nil {
			return err
		}
		return ingestErr
	})
	if !errors.Is(err, ingestErr) || !strings.Contains(err.Error(), "reject_new") {
		t.Fatalf("expected both failures: %v", err)
	}
	check(15, true)
	if _, err := db.Exec(ctx, "ALTER TABLE market_variant_movements DROP CONSTRAINT reject_new"); err != nil {
		t.Fatal(err)
	}
	// The failed directory is retried after a newer quote has been saved.
	write("b", `{"set":{"id":"second","name":"Second"},"cards":[]}`)
	if err := market.RunPriceImport(ctx, db, func() error {
		check(19, false)
		if _, err := db.Exec(ctx, "DELETE FROM price_observations WHERE variant_id='v' AND observed_on='2026-06-01'"); err != nil {
			return err
		}
		return importDirectory(ctx, slog.Default(), db, dir)
	}); err != nil {
		t.Fatal(err)
	}
	check(19, false)
	var restored bool
	err = db.QueryRow(ctx, `SELECT EXISTS (SELECT FROM price_observations
		WHERE variant_id='v' AND observed_on='2026-06-01' AND price=10)`).Scan(&restored)
	if err != nil || !restored {
		t.Fatalf("retry did not restore the missing historical price: %v", err)
	}
	if changed, err := market.RebuildSnapshots(ctx, db, false); err != nil || changed {
		t.Fatalf("unnecessary second rebuild: %v, %v", changed, err)
	}
}
