package httpapi

import (
	"context"
	"crypto/rand"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"testing"
	"time"

	"github.com/AdamWentworth/BinderLedger/internal/market"
	"github.com/jackc/pgx/v5/pgxpool"
)

func TestMarketCondition(t *testing.T) {
	tests := []struct {
		value string
		want  string
		ok    bool
	}{
		{value: "", want: "Near Mint", ok: true},
		{value: "Lightly Played", want: "Lightly Played", ok: true},
		{value: "Mint", want: "Mint", ok: false},
	}

	for _, test := range tests {
		got, ok := marketCondition(test.value)
		if got != test.want || ok != test.ok {
			t.Fatalf("marketCondition(%q) = (%q, %v)", test.value, got, ok)
		}
	}
}

func TestMarketEdition(t *testing.T) {
	tests := []struct {
		value string
		want  string
		ok    bool
	}{
		{value: "", want: "", ok: true},
		{value: " First Edition ", want: "First Edition", ok: true},
		{value: "Unlimited", want: "Unlimited", ok: true},
		{value: "Shadowless", want: "Shadowless", ok: true},
		{value: "Second Edition", want: "Second Edition", ok: false},
	}

	for _, test := range tests {
		got, ok := marketEdition(test.value)
		if got != test.want || ok != test.ok {
			t.Fatalf("marketEdition(%q) = (%q, %v)", test.value, got, ok)
		}
	}
}

func exerciseAllConditionMovements(t *testing.T, pool *pgxpool.Pool, handler http.Handler) {
	t.Helper()
	ctx := context.Background()
	fixture := "all-condition-movers-" + rand.Text()
	refreshedAt := time.Now().UTC().Truncate(time.Microsecond)
	seed := func(query string, args ...any) {
		t.Helper()
		if _, err := pool.Exec(ctx, query, args...); err != nil {
			t.Fatal(err)
		}
	}
	t.Cleanup(func() {
		seed(`DELETE FROM market_snapshot_status WHERE refreshed_at = $1`, refreshedAt)
		seed(`DELETE FROM catalog_sets WHERE id = $1`, fixture)
	})
	seed(`INSERT INTO catalog_sets (id, name, game, provider, source_file)
		VALUES ($1, 'All conditions fixture', 'Pokemon', 'JustTCG', 'test')`, fixture)
	seed(`INSERT INTO catalog_cards (id, set_id, name) VALUES ($1, $1, 'Fixture card')`, fixture)
	seed(`INSERT INTO catalog_card_variants (id, card_id, printing, edition, finish, language, condition)
		SELECT $1 || '-' || condition, $1, 'Normal', 'Unlimited', 'Normal', 'English', condition
		FROM (VALUES ('Near Mint'), ('Lightly Played'), ('Moderately Played'), ('Heavily Played'), ('Damaged'), ('Excellent')) AS values_list(condition)`, fixture)
	seed(`INSERT INTO market_snapshot_status (condition, as_of, refreshed_at)
		VALUES ('Near Mint', CURRENT_DATE, $1), ('Lightly Played', CURRENT_DATE, $1),
		       ('Damaged', CURRENT_DATE - 1, $1), ('Excellent', CURRENT_DATE + 1, $1)
		ON CONFLICT (condition) DO NOTHING`, refreshedAt)
	seed(`INSERT INTO market_variant_movements
		(period, variant_id, condition, set_id, as_of, start_date, end_date, start_price, end_price,
		 change_amount, change_percent, observation_count, signal)
		SELECT '1d', $1 || '-' || condition, condition, $1, CURRENT_DATE - days, CURRENT_DATE - days - 1,
		       CURRENT_DATE - days, 100, 100 + change, change, change, 2, 'regular'
		FROM (VALUES ('Near Mint', 0, 5), ('Lightly Played', 0, 30), ('Moderately Played', 0, -8),
		             ('Heavily Played', 0, 2), ('Damaged', 1, 60), ('Excellent', -1, 500)) AS samples(condition, days, change)`, fixture)

	read := func(parameters string) market.MovementPage {
		t.Helper()
		response := httptest.NewRecorder()
		handler.ServeHTTP(response, httptest.NewRequest(http.MethodGet, "/api/market/movements?period=1d&set_id="+fixture+parameters, nil))
		var page market.MovementPage
		if response.Code != http.StatusOK || json.Unmarshal(response.Body.Bytes(), &page) != nil {
			t.Fatalf("GET movements returned %d: %s", response.Code, response.Body.String())
		}
		return page
	}
	page := read("&condition=all&direction=gainers&limit=2")
	if page.Condition != "all" || page.Total != 3 || len(page.Movements) != 2 ||
		page.Movements[0].Condition != "Lightly Played" || page.Movements[1].Condition != "Near Mint" ||
		page.Movements[0].EndDate != page.Movements[1].EndDate {
		t.Fatalf("unexpected all-condition gainers: %+v", page)
	}
	page = read("&condition=all&direction=decliners")
	if page.Total != 1 || len(page.Movements) != 1 || page.Movements[0].Condition != "Moderately Played" {
		t.Fatalf("unexpected all-condition decliners: %+v", page)
	}
	page = read("&condition=Damaged")
	if page.Total != 1 || len(page.Movements) != 1 || page.Movements[0].Condition != "Damaged" {
		t.Fatalf("single-condition results changed: %+v", page)
	}
	seed(`INSERT INTO catalog_card_variants (id, card_id, printing, edition, finish, language, condition)
		VALUES ($1 || '-holo', $1, 'Holofoil', 'Unlimited', 'Holofoil', 'English', 'Near Mint')`, fixture)
	seed(`INSERT INTO market_variant_movements
		(period, variant_id, condition, set_id, as_of, start_date, end_date, start_price, end_price,
		 change_amount, change_percent, observation_count, signal)
		VALUES ('1d', $1 || '-holo', 'Near Mint', $1, CURRENT_DATE, CURRENT_DATE - 1, CURRENT_DATE, 100, 78, -22, -22, 2, 'regular')`, fixture)
	response := httptest.NewRecorder()
	handler.ServeHTTP(response, httptest.NewRequest(http.MethodGet, "/api/market/overview?condition=all&period=1d&set_id="+fixture, nil))
	var overview market.Overview
	if response.Code != http.StatusOK || json.Unmarshal(response.Body.Bytes(), &overview) != nil {
		t.Fatalf("GET all-condition trends returned %d: %s", response.Code, response.Body.String())
	}
	if overview.Condition != "all" || overview.Summary.EvaluatedVariants != 2 || overview.Summary.RisingVariants != 1 ||
		overview.Summary.FallingVariants != 1 || overview.Summary.MedianChangeAmount != -7.38 || overview.Summary.MedianChangePercent != -7.38 {
		t.Fatalf("trends did not weight each printing equally: %+v", overview.Summary)
	}
	if len(overview.Sets) != 1 || overview.Sets[0].VariantCount != 2 || overview.Sets[0].EndValue != 185.25 ||
		len(overview.Gainers) == 0 || overview.Gainers[0].Condition != "Lightly Played" {
		t.Fatalf("set averages or exact chart choices are incorrect: %+v", overview)
	}

	// A cent on a $1,000 card rounds to 0.00% but is still a price move.
	seed(`UPDATE market_variant_movements
		SET start_price = 1000, end_price = 1000.01, change_amount = 0.01, change_percent = 0
		WHERE variant_id = $1 || '-holo'`, fixture)
	page = read("&condition=all&direction=gainers")
	if page.Total != 4 || len(page.Movements) != 4 || page.Movements[3].ChangeAmount != 0.01 {
		t.Fatalf("missing one-cent gainer: %+v", page)
	}
}
