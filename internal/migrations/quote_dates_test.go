package migrations_test

import (
	"testing"

	"github.com/AdamWentworth/BinderLedger/internal/testdb"
)

func TestDatabaseQuoteDatesRoundTrip(t *testing.T) {
	db, provider := testdb.Open(t)
	ctx := t.Context()
	if _, err := provider.DownTo(ctx, 30); err != nil {
		t.Fatal(err)
	}
	// One delayed quote is already in history, one is missing, and one
	// fetch-day price has sales data that must survive the repair.
	_, err := db.Exec(ctx, `
		INSERT INTO catalog_sets (id, name, game, provider, source_file)
		VALUES ('s', 'Test', 'Pokemon', 'JustTCG', 'test');
		INSERT INTO catalog_cards (id, set_id, name)
		VALUES ('duplicate','s','A'), ('missing','s','B'), ('sales','s','C');
		INSERT INTO catalog_card_variants
		    (id, card_id, printing, condition, language, current_price, source_updated_at, imported_at)
		SELECT id, id, 'Normal', CASE WHEN id='sales' THEN 'Lightly Played' ELSE 'Near Mint' END,
		       'English', 12, '2026-06-13 22:00+00', '2026-06-14 00:30+00'
		FROM catalog_cards WHERE set_id='s';
		INSERT INTO price_observations (variant_id, observed_on, price, imported_at, sale_count)
		SELECT id, '2026-06-14', 12, imported_at, CASE WHEN id='sales' THEN 3 END
		FROM catalog_card_variants WHERE id IN ('duplicate','missing','sales');
		INSERT INTO price_observations (variant_id, observed_on, price)
		VALUES ('duplicate','2026-06-12',10), ('missing','2026-06-12',10),
		       ('duplicate','2026-06-13',12), ('sales','2026-06-13',12);
		CREATE TABLE original_points AS TABLE price_observations;
		SELECT refresh_catalog_price_quality();
	`)
	if err != nil {
		t.Fatal(err)
	}

	upgrade := func() {
		t.Helper()
		if _, err := provider.Up(ctx); err != nil {
			t.Fatal(err)
		}
		var archived, moved, sales int
		err := db.QueryRow(ctx, `SELECT
			(SELECT count(*) FROM justtcg_fetch_day_archive),
			(SELECT count(*) FROM market_variant_movements
			 WHERE period='1d' AND variant_id IN ('duplicate','missing')
			   AND end_date='2026-06-13' AND change_amount=2),
			(SELECT count(*) FROM price_observations
			 WHERE variant_id='sales' AND observed_on='2026-06-14' AND sale_count=3)`).Scan(&archived, &moved, &sales)
		if err != nil || archived != 2 || moved != 2 || sales != 1 {
			t.Fatalf("archived=%d, corrected movers=%d, retained sales=%d: %v", archived, moved, sales, err)
		}
	}
	upgrade()
	if _, err := provider.DownTo(ctx, 30); err != nil {
		t.Fatal(err)
	}
	var different bool
	err = db.QueryRow(ctx, `SELECT EXISTS (
		(TABLE original_points EXCEPT TABLE price_observations)
		UNION ALL (TABLE price_observations EXCEPT TABLE original_points)
	)`).Scan(&different)
	if err != nil || different {
		t.Fatalf("rollback changed price history: %v", err)
	}
	upgrade()

	// A worker on the previous version may have committed prices but
	// stopped before refreshing the summaries. Detect that on upgrade.
	if _, err := provider.DownTo(ctx, 31); err != nil {
		t.Fatal(err)
	}
	if _, err := db.Exec(ctx, `UPDATE catalog_card_variants SET current_price=13,
		imported_at=(SELECT max(refreshed_at) + interval '1 second' FROM market_snapshot_status)
		WHERE id='duplicate'`); err != nil {
		t.Fatal(err)
	}
	if _, err := provider.Up(ctx); err != nil {
		t.Fatal(err)
	}
	var pending bool
	err = db.QueryRow(ctx, `SELECT pending_since > rebuilt_at FROM market_snapshot_state`).Scan(&pending)
	if err != nil || !pending {
		t.Fatalf("upgrade missed a pending refresh: %v", err)
	}
}
