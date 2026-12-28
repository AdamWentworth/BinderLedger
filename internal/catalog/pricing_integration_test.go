package catalog_test

import (
	"errors"
	"slices"
	"testing"

	"github.com/AdamWentworth/BinderLedger/internal/catalog"
	"github.com/AdamWentworth/BinderLedger/internal/market"
	"github.com/AdamWentworth/BinderLedger/internal/testdb"
	"github.com/AdamWentworth/BinderLedger/internal/watchlist"
	"github.com/jackc/pgx/v5"
)

func TestDatabaseSetAndVariantPrices(t *testing.T) {
	db, _ := testdb.Open(t)
	ctx := t.Context()
	_, err := db.Exec(ctx, `
		INSERT INTO catalog_sets (id,name,game,provider,source_file)
		VALUES ('s','Example','Pokemon','JustTCG','test');
		INSERT INTO catalog_cards (id,set_id,name) VALUES ('a','s','A'),('b','s','B');
		INSERT INTO catalog_card_variants (id,card_id,printing,edition,condition,language,current_price)
		VALUES ('a-nm','a','Normal','Unlimited','Near Mint','English',15),
		       ('a-lp','a','Normal','Unlimited','Lightly Played','English',6),
		       ('a-first','a','1st Edition','First Edition','Near Mint','English',120),
		       ('b-nm','b','Normal','Unlimited','Near Mint','English',30),
		       ('b-lp','b','Normal','Unlimited','Lightly Played','English',NULL);
		INSERT INTO price_observations (variant_id,observed_on,price)
		VALUES ('a-nm','2026-06-01',5),('a-nm','2026-06-12',10),('a-nm','2026-06-14',15),
		       ('a-lp','2026-06-14',6),('a-first','2026-06-14',120),
		       ('b-nm','2026-06-01',12),('b-nm','2026-06-14',30);
		SELECT refresh_catalog_price_quality();
	`)
	if err != nil {
		t.Fatal(err)
	}
	sets := catalog.NewRepository(db)
	period, _ := market.ParsePeriod("all")
	filter := catalog.SetPricingFilter{SetID: "s", Condition: "Near Mint", Period: period}
	prices, err := sets.SetPricing(ctx, filter)
	if err != nil {
		t.Fatal(err)
	}
	s := prices.Summary
	if prices.Edition != "Unlimited" || !s.Complete || s.TotalValue != 45 || s.AveragePrice != 22.5 ||
		s.MinimumPrice == nil || *s.MinimumPrice != 15 || s.MaximumPrice == nil || *s.MaximumPrice != 30 {
		t.Fatalf("wrong edition or valuation: %+v", prices)
	}
	if len(prices.Points) != 14 ||
		prices.Points[0] != (catalog.SetPricePoint{Date: "2026-06-01", Price: 17, CardCount: 2}) ||
		prices.Points[11] != (catalog.SetPricePoint{Date: "2026-06-12", Price: 22, CardCount: 2, CarriedCards: 1, OldestPriceDays: 11}) ||
		prices.Points[13] != (catalog.SetPricePoint{Date: "2026-06-14", Price: 45, CardCount: 2}) {
		t.Fatalf("set history: %+v", prices.Points)
	}
	filter.Condition = "Lightly Played"
	prices, err = sets.SetPricing(ctx, filter)
	if err != nil || prices.Summary.Complete || prices.Summary.PricedCards != 1 || prices.Summary.TotalValue != 6 ||
		prices.Summary.CurrentCards != 1 || prices.Summary.UnavailableCards != 1 {
		t.Fatalf("missing LP quote counted as available: %+v, %v", prices.Summary, err)
	}
	if len(prices.Cards) != 2 || prices.Cards[1].ValuationKind != nil || prices.Cards[1].PriceQuality == nil || prices.Cards[1].PriceQuality.Status != "unavailable" {
		t.Fatalf("missing quote labeled as priced: %+v", prices.Cards)
	}
	if !slices.Equal(prices.Points, []catalog.SetPricePoint{{Date: "2026-06-14", Price: 6, CardCount: 1}}) {
		t.Fatalf("LP history should cover only the card with an LP quote: %+v", prices.Points)
	}
	filter.Edition = "Shadowless"
	if _, err := sets.SetPricing(ctx, filter); !errors.Is(err, catalog.ErrEditionUnavailable) {
		t.Fatalf("unavailable edition: %v", err)
	}

	repo := market.NewRepository(db)
	for _, tc := range []struct {
		period, start   string
		amount, percent float64
	}{
		{"1d", "2026-06-12", 5, 50}, {"1w", "2026-06-01", 10, 200}, {"all", "2026-06-01", 10, 200},
	} {
		p, _ := market.ParsePeriod(tc.period)
		h, err := repo.VariantHistory(ctx, "a-nm", p)
		if err != nil || len(h.Points) == 0 || h.Points[0].Date != tc.start ||
			h.ChangeAmount == nil || *h.ChangeAmount != tc.amount || h.ChangePercent == nil || *h.ChangePercent != tc.percent {
			t.Fatalf("%s history: %+v, %v", tc.period, h, err)
		}
	}
	empty, err := repo.VariantHistory(ctx, "b-lp", period)
	if err != nil || empty.Signal != "limited" || len(empty.Points) != 0 || empty.ChangeAmount != nil {
		t.Fatalf("missing price history: %+v, %v", empty, err)
	}
	if _, err := repo.VariantHistory(ctx, "unknown", period); !errors.Is(err, pgx.ErrNoRows) {
		t.Fatalf("unknown variant: %v", err)
	}
}

func TestDatabaseSetHistoryCarriesOnlyEarlierMatchingPrices(t *testing.T) {
	db, _ := testdb.Open(t)
	ctx := t.Context()
	_, err := db.Exec(ctx, `
		INSERT INTO catalog_sets (id,name,game,provider,source_file)
		VALUES ('s','Example','Pokemon','JustTCG','test');
		INSERT INTO catalog_cards (id,set_id,name) VALUES ('a','s','A'),('b','s','B');
		INSERT INTO catalog_card_variants (id,card_id,printing,finish,condition,language,current_price)
		VALUES ('a','a','Normal','Normal','Near Mint','English',8),
		       ('b','b','Normal','Normal','Near Mint','English',20),
		       ('foil','a','Holofoil','Holofoil','Near Mint','English',900),
		       ('lp','b','Normal','Normal','Lightly Played','English',400);
		INSERT INTO price_observations (variant_id,observed_on,price)
		VALUES ('a','2026-06-01',5),('b','2026-06-09',20),('a','2026-06-11',8),
		       ('foil','2026-06-10',900),('lp','2026-06-12',400);
		INSERT INTO watchlist_set_items (watchlist_id,set_id,edition) VALUES ('default','s','Unlimited');
		SELECT refresh_catalog_price_quality();
	`)
	if err != nil {
		t.Fatal(err)
	}
	repo := catalog.NewRepository(db)
	period, _ := market.ParsePeriod("all")
	filter := catalog.SetPricingFilter{SetID: "s", Edition: "Unlimited", Condition: "Near Mint", Period: period}
	want := []catalog.SetPricePoint{
		{Date: "2026-06-09", Price: 25, CardCount: 2, CarriedCards: 1, OldestPriceDays: 8},
		{Date: "2026-06-10", Price: 25, CardCount: 2, CarriedCards: 2, OldestPriceDays: 9},
		{Date: "2026-06-11", Price: 28, CardCount: 2, CarriedCards: 1, OldestPriceDays: 2},
	}
	prices, err := repo.SetPricing(ctx, filter)
	if err != nil || !slices.Equal(prices.Points, want) {
		t.Fatalf("staggered quotes: %+v, %v", prices.Points, err)
	}
	filter.Period, _ = market.ParsePeriod("1d")
	prices, err = repo.SetPricing(ctx, filter)
	if err != nil || !slices.Equal(prices.Points, want[1:]) {
		t.Fatalf("carry into the selected range: %+v, %v", prices.Points, err)
	}
	overview, err := watchlist.NewRepository(db).Overview(ctx, watchlist.Filter{
		WatchlistID: "default", Period: period, Condition: filter.Condition,
	})
	if err != nil || len(overview.Sets) != 1 {
		t.Fatalf("watchlist: %+v, %v", overview.Sets, err)
	}
	set := overview.Sets[0]
	if !set.ChangeEstimated || set.HistoryCardCount != 2 || set.ObservationCount != 2 ||
		set.ChangeAmount == nil || *set.ChangeAmount != 3 {
		t.Fatalf("estimated watchlist change: %+v", set)
	}
	filter.Condition = "Damaged"
	prices, err = repo.SetPricing(ctx, filter)
	if err != nil || len(prices.Points) != 0 {
		t.Fatalf("history without observations: %+v, %v", prices.Points, err)
	}
}
