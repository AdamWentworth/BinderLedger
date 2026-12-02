package httpapi

import (
	"context"
	"crypto/rand"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"testing"
	"time"

	"github.com/AdamWentworth/BinderLedger/internal/collection"
	"github.com/AdamWentworth/BinderLedger/internal/market"
	"github.com/jackc/pgx/v5/pgxpool"
)

func exerciseOwnedMarketMovements(t *testing.T, pool *pgxpool.Pool, handler http.Handler) {
	t.Helper()
	ctx := context.Background()
	fixture := "owned-movers-" + rand.Text()
	digest := fmt.Sprintf("%064x", rand.Text())
	t.Cleanup(func() {
		for _, cleanup := range []struct{ query, value string }{
			{`DELETE FROM collection_imports WHERE digest = $1`, digest},
			{`DELETE FROM collection_folders WHERE name LIKE $1`, fixture + "%"},
			{`DELETE FROM catalog_valuation_observations WHERE valuation_reference_id LIKE $1`, fixture + "%"},
			{`DELETE FROM catalog_valuation_references WHERE id LIKE $1`, fixture + "%"},
			{`DELETE FROM catalog_sets WHERE id = $1`, fixture},
		} {
			if _, err := pool.Exec(ctx, cleanup.query, cleanup.value); err != nil {
				t.Errorf("clean fixture: %v", err)
			}
		}
	})
	seed := func(query string, args ...any) {
		t.Helper()
		if _, err := pool.Exec(ctx, query, args...); err != nil {
			t.Fatal(err)
		}
	}
	product := time.Now().UnixNano()
	seed(`INSERT INTO catalog_sets (id, name, game, provider, source_file)
		VALUES ($1, 'Owned market fixture', 'Pokemon', 'JustTCG', 'test')`, fixture)
	seed(`INSERT INTO catalog_cards (id, set_id, name, tcgplayer_product_id)
		VALUES ($1, $1, 'Owned card', $2::bigint), ($1 || '-other', $1, 'Unowned card', $2::bigint + 1)`, fixture, product)
	seed(`INSERT INTO catalog_card_variants (id, card_id, printing, edition, finish, language, condition, current_price)
		VALUES ($1 || '-nm', $1, 'Holofoil', 'Unlimited', 'Holofoil', 'English', 'Near Mint', 20),
		       ($1 || '-lp', $1, 'Holofoil', 'Unlimited', 'Holofoil', 'English', 'Lightly Played', 15),
		       ($1 || '-mp', $1, 'Holofoil', 'Unlimited', 'Holofoil', 'English', 'Moderately Played', 10),
		       ($1 || '-hp', $1, 'Holofoil', 'Unlimited', 'Holofoil', 'English', 'Heavily Played', NULL),
		       ($1 || '-dmg', $1, 'Holofoil', 'Unlimited', 'Holofoil', 'English', 'Damaged', 3),
		       ($1 || '-other-nm', $1 || '-other', 'Holofoil', 'Unlimited', 'Holofoil', 'English', 'Near Mint', 500)`, fixture)
	seed(`INSERT INTO price_observations (variant_id, observed_on, price)
		SELECT $1 || suffix, (now() AT TIME ZONE 'UTC')::date - days, amount
		FROM (VALUES ('-nm',0,20), ('-nm',1,10), ('-nm',7,8), ('-nm',30,5), ('-nm',365,1),
			('-lp',10,15), ('-lp',365,1), ('-mp',0,10),
			('-dmg',0,3), ('-dmg',1,3), ('-dmg',365,3),
			('-other-nm',0,500), ('-other-nm',1,5)) samples(suffix, days, amount)`, fixture)
	seed(`INSERT INTO catalog_valuation_references
		(id, tcgplayer_product_id, edition, finish, language, kind, label, grader, grade, amount,
		 source_name, source_url, checked_on, is_primary)
		VALUES ($1 || '-psa7', $2, 'Unlimited', 'Holofoil', 'English', 'graded', 'PSA 7', 'PSA', '7', 50,
			'Fixture', 'https://example.com/fixture', (now() AT TIME ZONE 'UTC')::date, true),
		       ($1 || '-psa9', $2, 'Unlimited', 'Holofoil', 'English', 'graded', 'PSA 9', 'PSA', '9', 150,
			'Fixture', 'https://example.com/fixture', (now() AT TIME ZONE 'UTC')::date, true)`, fixture, product)
	seed(`INSERT INTO catalog_valuation_observations
		(valuation_reference_id, observed_on, amount, currency, collection_method)
		SELECT $1 || suffix, (now() AT TIME ZONE 'UTC')::date - days, amount, 'USD', 'manual'
		FROM (VALUES ('-psa7',0,50), ('-psa7',7,60), ('-psa7',30,80),
			('-psa9',0,150), ('-psa9',1,100)) samples(suffix, days, amount)`, fixture)
	seed(`INSERT INTO collection_imports (digest) VALUES ($1)`, digest)
	seed(`INSERT INTO collection_folders (name)
		VALUES ($1 || '-binder'), ($1 || '-trades'), ($1 || '-sparse'), ($1 || '-no-baseline')`, fixture)
	seed(`INSERT INTO collection_entries
		(import_digest, source_row, folder, quantity, card_id, set_id, edition, finish, language,
		 condition_label, market_condition, grader, grade)
		SELECT $2, row_num, $1 || suffix, copies, $1, $1, 'Unlimited', 'Holofoil', 'English',
			coalesce(condition, 'Graded'), condition, grader, grade
		FROM (VALUES (1,'-binder',1,'Near Mint',NULL,NULL), (2,'-trades',1,'Near Mint',NULL,NULL),
			(3,'-sparse',1,'Lightly Played',NULL,NULL), (4,'-binder',1,NULL,'PSA','7'),
			(5,'-binder',2,'Damaged',NULL,NULL), (6,'-binder',1,'Near Mint',NULL,NULL),
			(7,'-no-baseline',1,'Moderately Played',NULL,NULL), (8,'-no-baseline',1,'Heavily Played',NULL,NULL)) owned(row_num,suffix,copies,condition,grader,grade)`, fixture, digest)

	folderID := func(suffix string) int64 {
		var id int64
		if err := pool.QueryRow(ctx, `SELECT id FROM collection_folders WHERE name = $1`, fixture+suffix).Scan(&id); err != nil {
			t.Fatal(err)
		}
		return id
	}
	binderID, tradesID := folderID("-binder"), folderID("-trades")
	sparseID, noBaselineID := folderID("-sparse"), folderID("-no-baseline")
	assertValue := func(t *testing.T, scope string, got collection.ValueMovement, owned, compared int64, start, end, change, percent float64) {
		t.Helper()
		if got.OwnedCopies != owned || got.ComparedCopies != compared {
			t.Fatalf("%s coverage = %d of %d, want %d of %d", scope, got.ComparedCopies, got.OwnedCopies, compared, owned)
		}
		for _, value := range []struct {
			name string
			got  *float64
			want float64
		}{{"start", got.StartValue, start}, {"end", got.EndValue, end}, {"change", got.ChangeAmount, change}, {"percent", got.ChangePercent, percent}} {
			if compared == 0 {
				if value.got != nil {
					t.Fatalf("%s %s = %v with zero compared copies", scope, value.name, *value.got)
				}
			} else if value.got == nil || *value.got != value.want {
				t.Fatalf("%s %s = %v, want %v", scope, value.name, value.got, value.want)
			}
		}
	}

	path := "/api/market/owned-movements?period="
	read := func(period string) *httptest.ResponseRecorder {
		response := httptest.NewRecorder()
		handler.ServeHTTP(response, httptest.NewRequest(http.MethodGet, path+period, nil))
		return response
	}
	for _, tc := range []struct {
		period  string
		copies  int64
		carried int64
		raw     float64
		graded  float64
	}{
		{period: "1d", copies: 7, carried: 1, raw: 10, graded: -10},
		{period: "1w", copies: 6, raw: 12, graded: -10},
		{period: "1m", copies: 6, raw: 15, graded: -30},
		{period: "1y", copies: 5, raw: 19},
	} {
		t.Run(tc.period, func(t *testing.T) {
			response := read(tc.period)
			if response.Code != http.StatusOK {
				t.Fatalf("unexpected status %d: %s", response.Code, response.Body.String())
			}
			var data collection.Movements
			if err := json.Unmarshal(response.Body.Bytes(), &data); err != nil {
				t.Fatal(err)
			}
			if data.Period != tc.period || data.AsOf == nil || data.OwnedCopies != 9 || data.ComparedCopies != tc.copies || data.CarriedForwardCopies != tc.carried {
				t.Fatalf("unexpected coverage: %#v", data)
			}
			found := make(map[string]float64)
			for _, mover := range data.Movers {
				if mover.CardID != fixture || mover.Condition == "Near Mint" && mover.Quantity != 3 {
					t.Fatalf("the movement was not scoped to grouped owned printings: %#v", mover)
				}
				if tc.period == "1d" && mover.Condition == "PSA 7" {
					asOf, err := time.Parse(time.DateOnly, *data.AsOf)
					if err != nil || mover.StartDate != asOf.AddDate(0, 0, -7).Format(time.DateOnly) || mover.EndDate != *data.AsOf {
						t.Fatalf("daily mover did not retain its quote dates: %#v", mover)
					}
				}
				found[mover.Condition] = mover.ChangeAmount
			}
			wantCount := 1
			if tc.graded != 0 {
				wantCount++
			}
			if len(found) != wantCount || found["Near Mint"] != tc.raw || found["PSA 7"] != tc.graded {
				t.Fatalf("unexpected changes: %v", found)
			}
		})
	}
	if response := read("all"); response.Code != http.StatusBadRequest {
		t.Fatalf("unsupported period returned %d", response.Code)
	}
	t.Run("all-history holdings and exact graded chart", func(t *testing.T) {
		response := read("all&include=holdings")
		var report collection.Movements
		if response.Code != http.StatusOK || json.Unmarshal(response.Body.Bytes(), &report) != nil {
			t.Fatalf("GET owned holdings returned %d: %s", response.Code, response.Body.String())
		}
		if report.OwnedCopies != 9 || report.ComparedCopies != 7 || len(report.Holdings) != 6 {
			t.Fatalf("unexpected lifetime coverage: %+v", report)
		}
		var gradedEntry int64
		for _, holding := range report.Holdings {
			switch holding.Condition {
			case "PSA 7":
				gradedEntry = holding.EntryID
				if !holding.HasComparison || holding.StartPrice != 80 || holding.EndPrice != 50 {
					t.Fatalf("unexpected graded holding: %+v", holding)
				}
			case "Damaged":
				if !holding.HasComparison || holding.ChangeAmount != 0 || holding.Quantity != 2 {
					t.Fatalf("unchanged copies were dropped: %+v", holding)
				}
			case "Heavily Played":
				if holding.HasComparison {
					t.Fatalf("holding without prices was compared: %+v", holding)
				}
			}
		}
		chart := httptest.NewRecorder()
		handler.ServeHTTP(chart, httptest.NewRequest(http.MethodGet, fmt.Sprintf("/api/market/owned-entries/%d/graded-history?period=all", gradedEntry), nil))
		var history market.VariantHistory
		if chart.Code != http.StatusOK || json.Unmarshal(chart.Body.Bytes(), &history) != nil ||
			history.VariantID != fixture+"-psa7" || len(history.Points) != 3 || history.Points[0].Price != 80 || history.Points[2].Price != 50 {
			t.Fatalf("GET owned graded history returned %d: %s", chart.Code, chart.Body.String())
		}
	})

	for _, tc := range []struct {
		period                                string
		compared, carried                     int64
		allStart, allEnd, allPercent          float64
		binderStart, binderEnd, binderPercent float64
		tradesStart, tradesPercent            float64
	}{
		{period: "1d", compared: 7, carried: 1, allStart: 111, allEnd: 131, allPercent: 18.02, binderStart: 86, binderEnd: 96, binderPercent: 11.63, tradesStart: 10, tradesPercent: 100},
		{period: "1w", compared: 4, allStart: 84, allEnd: 110, allPercent: 30.95, binderStart: 76, binderEnd: 90, binderPercent: 18.42, tradesStart: 8, tradesPercent: 150},
		{period: "1m", compared: 4, allStart: 95, allEnd: 110, allPercent: 15.79, binderStart: 90, binderEnd: 90, binderPercent: 0, tradesStart: 5, tradesPercent: 300},
		{period: "1y", compared: 5, allStart: 9, allEnd: 66, allPercent: 633.33, binderStart: 8, binderEnd: 46, binderPercent: 475, tradesStart: 1, tradesPercent: 1900},
	} {
		t.Run("value/"+tc.period, func(t *testing.T) {
			response := httptest.NewRecorder()
			handler.ServeHTTP(response, httptest.NewRequest(http.MethodGet, "/api/collection/value-movements?period="+tc.period, nil))
			if response.Code != http.StatusOK || response.Header().Get("Cache-Control") != "private, no-store" {
				t.Fatalf("status %d, cache-control %q: %s", response.Code, response.Header().Get("Cache-Control"), response.Body.String())
			}
			var data collection.ValueMovements
			if err := json.Unmarshal(response.Body.Bytes(), &data); err != nil {
				t.Fatal(err)
			}
			if data.Period != tc.period || data.AsOf == nil || len(data.Folders) != 4 {
				t.Fatalf("unexpected report scope: %#v", data)
			}
			sparse := data.Folders[sparseID]
			if data.All.CarriedForwardCopies != tc.carried || sparse.CarriedForwardCopies != tc.carried {
				t.Fatalf("unexpected carry-forward coverage: all %d, sparse %d, want %d", data.All.CarriedForwardCopies, sparse.CarriedForwardCopies, tc.carried)
			}
			assertValue(t, "all", data.All, 9, tc.compared, tc.allStart, tc.allEnd, tc.allEnd-tc.allStart, tc.allPercent)
			assertValue(t, "binder", data.Folders[binderID], 5, tc.compared-1-tc.carried, tc.binderStart, tc.binderEnd, tc.binderEnd-tc.binderStart, tc.binderPercent)
			assertValue(t, "trades", data.Folders[tradesID], 1, 1, tc.tradesStart, 20, 20-tc.tradesStart, tc.tradesPercent)
			assertValue(t, "without a new quote", sparse, 1, tc.carried, 15, 15, 0, 0)
			assertValue(t, "without a baseline", data.Folders[noBaselineID], 2, 0, 0, 0, 0, 0)
		})
	}
	response := httptest.NewRecorder()
	handler.ServeHTTP(response, httptest.NewRequest(http.MethodGet, "/api/collection/value-movements?period=all", nil))
	if response.Code != http.StatusBadRequest {
		t.Fatalf("unsupported value period returned %d", response.Code)
	}

	t.Run("copies keep their assigned market set", func(t *testing.T) {
		alias := fixture + "-alias"
		t.Cleanup(func() {
			seed(`DELETE FROM collection_entries WHERE import_digest = $1 AND source_row = 99`, digest)
			seed(`DELETE FROM catalog_sets WHERE id = $1`, alias)
		})
		seed(`INSERT INTO catalog_sets (id, name, game, provider, source_file)
			VALUES ($1, 'Second set assignment', 'Pokemon', 'JustTCG', 'test')`, alias)
		seed(`INSERT INTO collection_entries
			(import_digest, source_row, folder, quantity, card_id, set_id, edition, finish, language,
			 condition_label, market_condition)
			SELECT import_digest, 99, folder, 4, card_id, $2, edition, finish, language,
			       condition_label, market_condition
			FROM collection_entries WHERE import_digest = $1 AND source_row = 1`, digest, alias)
		response := read("1m&include=holdings")
		var report collection.Movements
		if response.Code != http.StatusOK || json.Unmarshal(response.Body.Bytes(), &report) != nil {
			t.Fatalf("GET owned holdings returned %d: %s", response.Code, response.Body.String())
		}
		copies := make(map[string]int64)
		for _, holding := range report.Holdings {
			if holding.Condition == "Near Mint" {
				copies[holding.SetID] = holding.Quantity
			}
		}
		if copies[fixture] != 3 || copies[alias] != 4 {
			t.Fatalf("set ownership was combined: %v", copies)
		}
	})
}
