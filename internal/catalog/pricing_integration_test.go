package catalog_test

import (
	"errors"
	"slices"
	"testing"

	"github.com/AdamWentworth/BinderLedger/internal/catalog"
	"github.com/AdamWentworth/BinderLedger/internal/market"
	"github.com/AdamWentworth/BinderLedger/internal/testdb"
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
	// A day with only one price must not look like a crash in the whole set.
	want := []catalog.SetPricePoint{{Date: "2026-06-01", Price: 17}, {Date: "2026-06-14", Price: 45}}
	if !slices.Equal(prices.Points, want) {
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
