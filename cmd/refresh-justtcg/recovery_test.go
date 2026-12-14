package main

import (
	"bytes"
	"encoding/json"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"sync/atomic"
	"testing"
	"time"

	"github.com/AdamWentworth/BinderLedger/internal/catalog"
	"github.com/AdamWentworth/BinderLedger/internal/collection"
	"github.com/AdamWentworth/BinderLedger/internal/market"
	"github.com/AdamWentworth/BinderLedger/internal/providerquota"
	"github.com/AdamWentworth/BinderLedger/internal/testdb"
)

func TestDatabaseRefreshKeepsExistingQuota(t *testing.T) {
	db, _ := testdb.Open(t)
	ctx := t.Context()
	if _, err := db.Exec(ctx, `INSERT INTO catalog_sets (id,name,game,provider,source_file)
		VALUES ('s','Test','Pokemon','JustTCG','test')`); err != nil {
		t.Fatal(err)
	}
	if _, err := db.Exec(ctx, `INSERT INTO catalog_cards (id,set_id,name,tcgplayer_product_id)
		VALUES ($1,'s','Ancient Mew',123)`, ancientMewCardID); err != nil {
		t.Fatal(err)
	}
	// Use the retired downloader's version-1 file format, one call short of the reserve.
	file := filepath.Join(t.TempDir(), "justtcg-quota.json")
	start, end := providerquota.QuotaCycle(time.Now().UTC(), 23)
	contents, err := json.Marshal(map[string]any{
		"version": 1, "provider": "JustTCG", "requestAttempts": 974,
		"cycleStart": start, "cycleEnd": end, "updatedAt": start,
	})
	if err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(file, contents, 0600); err != nil {
		t.Fatal(err)
	}
	var calls atomic.Int32
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		calls.Add(1)
		q := r.URL.Query()
		if r.Method != "GET" || q.Get("tcgplayerId") != "123" || q.Get("priceHistoryDuration") != "1y" || q.Get("include_price_history") != "true" {
			t.Errorf("unexpected history request: %s %s", r.Method, r.URL)
		}
		// A lower provider count must not undo the reservation.
		_, _ = w.Write([]byte(`{"data":[],"_metadata":{"apiRequestsUsed":10}}`))
	}))
	defer server.Close()
	t.Setenv("JUSTTCG_API_KEY", "test")
	t.Setenv("JUSTTCG_BASE_URL", server.URL)
	t.Setenv("JUSTTCG_QUOTA_STATE_FILE", file)
	t.Setenv("JUSTTCG_QUOTA_BLOCKED_UNTIL", "")
	t.Setenv("JUSTTCG_MONTHLY_REQUEST_LIMIT", "1000")
	t.Setenv("JUSTTCG_MONTHLY_REQUEST_RESERVE", "25")
	t.Setenv("JUSTTCG_MONTHLY_RESET_DAY", "23")
	t.Setenv("JUSTTCG_DAILY_REFRESH_REQUEST_BUDGET", "28")
	var log bytes.Buffer
	logger := slog.New(slog.NewJSONHandler(&log, nil))
	for _, args := range [][]string{nil, nil, {"-status"}} {
		if err := run(ctx, logger, args); err != nil {
			t.Fatal(err)
		}
	}
	if calls.Load() != 1 || !strings.Contains(log.String(), `"monthly_request_attempts":975`) ||
		!strings.Contains(log.String(), `"monthly_requests_remaining":0`) {
		t.Fatalf("unexpected quota after restart: %d requests, %s", calls.Load(), log.String())
	}
}

func TestDatabaseRefreshAfterPartialFailure(t *testing.T) {
	db, _ := testdb.Open(t)
	ctx := t.Context()
	_, err := db.Exec(ctx, `
		INSERT INTO catalog_sets (id, name, game, provider, source_file)
		VALUES ('test', 'Test', 'Pokemon', 'JustTCG', 'test');
		INSERT INTO catalog_cards (id, uuid, set_id, name, imported_at)
		SELECT 'c'||n, 'uuid'||n, 'test', 'Card '||n, now()-interval '10 days'
		FROM generate_series(0,20) AS n;
		INSERT INTO catalog_card_variants (id, card_id, printing, edition, finish, language, condition, current_price)
		SELECT 'v'||n, 'c0', 'Normal', 'Unlimited', 'Normal', 'English', cond, 10
		FROM (VALUES (0,'Near Mint'),(1,'Lightly Played'),(2,'Moderately Played'),(3,'Heavily Played'),(4,'Damaged')) sample(n,cond);
		INSERT INTO price_observations (variant_id, observed_on, price)
		SELECT 'v'||n, (now() AT TIME ZONE 'UTC')::date - 2, 10 FROM generate_series(0,4) AS n;
		INSERT INTO collection_imports (digest) VALUES (repeat('a',64));
		INSERT INTO collection_folders (name) VALUES ('Test');
		INSERT INTO collection_entries (import_digest,source_row,folder,quantity,card_id,set_id,edition,finish,language,condition_label,market_condition)
		VALUES (repeat('a',64),1,'Test',2,'c0','test','Unlimited','Normal','English','Near Mint','Near Mint');
	`)
	if err != nil {
		t.Fatal(err)
	}

	day := dayStart(time.Now()).AddDate(0, 0, -1)
	card := providerCard{UUID: "uuid0"}
	for i, id := range []string{"v0", "v1", "v2", "v3", "v4"} {
		price := 10.0
		if i == 0 {
			price = 10.01
		}
		card.Variants = append(card.Variants, providerVariant{ID: id, Price: &price, LastUpdated: day.Unix()})
	}
	var calls atomic.Int32
	api := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if calls.Add(1) > 1 {
			http.Error(w, "later batch failed", http.StatusServiceUnavailable)
			return
		}
		var lookups []batchLookup
		if err := json.NewDecoder(r.Body).Decode(&lookups); err != nil || len(lookups) != freeTierBatchSize || lookups[0].CardID != "uuid0" {
			t.Errorf("expected owned card first in a full batch, got %v: %v", lookups, err)
		}
		if err := json.NewEncoder(w).Encode(batchResponse{Data: []providerCard{card}}); err != nil {
			t.Error(err)
		}
	}))
	defer api.Close()
	ledger := filepath.Join(t.TempDir(), "ledger.json")
	t.Setenv("JUSTTCG_API_KEY", "test")
	t.Setenv("JUSTTCG_BASE_URL", api.URL)
	t.Setenv("JUSTTCG_QUOTA_STATE_FILE", ledger)
	t.Setenv("JUSTTCG_QUOTA_BLOCKED_UNTIL", "")
	t.Setenv("JUSTTCG_DAILY_REFRESH_REQUEST_BUDGET", "2")
	var log bytes.Buffer
	logger := slog.New(slog.NewJSONHandler(&log, nil))
	if err := run(ctx, logger, nil); err == nil || !strings.Contains(err.Error(), "503") || calls.Load() != 2 {
		t.Fatalf("expected the second request to fail: %v, %s", err, log.String())
	}

	period, _ := market.ParsePeriod("1d")
	check := func(want, change float64) {
		t.Helper()
		state, err := market.ReadSnapshotState(ctx, db)
		if err != nil || state.PendingSince != nil || state.RebuiltAt == nil {
			t.Fatalf("market state: %+v, %v", state, err)
		}
		list, err := catalog.NewRepository(db).ListListings(ctx, catalog.ListingFilter{SetID: "test", Condition: "Near Mint", Limit: 10})
		if err != nil || len(list.Listings) != 1 || list.Listings[0].CurrentPrice == nil || *list.Listings[0].CurrentPrice != want {
			t.Fatalf("catalog price: %+v, %v", list, err)
		}
		owned := collection.New(db)
		entries, err := owned.Overview(ctx)
		if err != nil || len(entries.Entries) != 1 || entries.Entries[0].UnitPrice == nil || *entries.Entries[0].UnitPrice != want {
			t.Fatalf("owned price: %+v, %v", entries, err)
		}
		values, err := owned.ValueMovements(ctx, period)
		if err != nil || values.All.ChangeAmount == nil || *values.All.ChangeAmount != 2*change || len(values.Folders) != 1 {
			t.Fatalf("owned totals: %+v, %v", values, err)
		}
		for _, folder := range values.Folders {
			if folder.ChangeAmount == nil || *folder.ChangeAmount != 2*change {
				t.Fatalf("folder totals: %+v", folder)
			}
		}
		movers, err := owned.Movements(ctx, period, false)
		if err != nil || len(movers.Movers) != 1 || movers.Movers[0].ChangeAmount != change || movers.Movers[0].EndPrice != want {
			t.Fatalf("owned movements: %+v, %v", movers, err)
		}
		repo := market.NewRepository(db)
		overview, err := repo.Overview(ctx, market.OverviewFilter{Condition: market.AllConditions, SetID: "test", Period: period, Limit: 6})
		if err != nil || overview.Summary.AsOf != day.Format(time.DateOnly) || overview.Summary.RisingVariants != 1 || overview.Summary.MedianChangeAmount != 0 || len(overview.Gainers) != 1 || overview.Gainers[0].ChangeAmount != change {
			t.Fatalf("market overview: %+v, %v", overview, err)
		}
		page, err := repo.Movements(ctx, market.MovementFilter{Period: period, Condition: market.AllConditions, Direction: "gainers", Limit: 6})
		if err != nil || len(page.Movements) != 1 || page.Movements[0].EndPrice != want || page.Movements[0].ChangeAmount != change {
			t.Fatalf("market movers: %+v, %v", page, err)
		}
	}
	check(10.01, 0.01)

	// Simulate a worker killed immediately after committing a revised quote on the same day.
	*card.Variants[0].Price = 10.02
	if _, err := saveBatch(ctx, db, []batchLookup{{CardID: card.UUID}}, []providerCard{card}, time.Now()); err != nil {
		t.Fatal(err)
	}
	log.Reset()
	if err := run(ctx, logger, []string{"-status"}); err != nil || !strings.Contains(log.String(), `"market_refresh_pending":true`) {
		t.Fatalf("pending change missing from status: %v, %s", err, log.String())
	}
	before, err := os.ReadFile(ledger)
	if err != nil {
		t.Fatal(err)
	}
	// Both daily requests are spent. Recovery must still run.
	if err := run(ctx, logger, nil); err != nil {
		t.Fatal(err)
	}
	check(10.02, 0.02)

	t.Setenv("JUSTTCG_API_KEY", "")
	if _, err := db.Exec(ctx, "DELETE FROM market_variant_movements"); err != nil {
		t.Fatal(err)
	}
	if err := run(ctx, logger, []string{"-rebuild-market"}); err != nil {
		t.Fatal(err)
	}
	check(10.02, 0.02)
	after, err := os.ReadFile(ledger)
	if err != nil || !bytes.Equal(before, after) || calls.Load() != 2 {
		t.Fatalf("recovery changed quota or contacted the provider: %v, %d requests", err, calls.Load())
	}
}
