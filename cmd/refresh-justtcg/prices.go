package main

import (
	"context"
	"errors"
	"fmt"
	"strconv"
	"strings"
	"time"

	"github.com/AdamWentworth/BinderLedger/internal/market"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
)

type importStats struct {
	Cards                  int
	Variants               int
	Observations           int
	HistoricalObservations int
	Skipped                int
}

type priceObservation struct {
	VariantID  string
	ObservedOn time.Time
	Price      float64
}

func saveBatch(
	ctx context.Context,
	db *pgxpool.Pool,
	lookups []batchLookup,
	cards []providerCard,
	observedAt time.Time,
) (importStats, error) {
	expectedUUIDs := make(map[string]struct{}, len(lookups))
	expectedProducts := make(map[string]struct{}, len(lookups))
	providerUUIDs := make([]string, 0, len(lookups))
	exactProducts := make([]string, 0, len(lookups))
	for _, lookup := range lookups {
		if lookup.CardID != "" {
			expectedUUIDs[lookup.CardID] = struct{}{}
			providerUUIDs = append(providerUUIDs, lookup.CardID)
		}
		if lookup.TCGPlayerID != "" {
			expectedProducts[lookup.TCGPlayerID] = struct{}{}
			exactProducts = append(exactProducts, lookup.TCGPlayerID)
		}
	}

	tx, err := db.Begin(ctx)
	if err != nil {
		return importStats{}, fmt.Errorf("begin JustTCG refresh import: %w", err)
	}
	defer tx.Rollback(ctx)

	stats := importStats{}
	observations := make(map[string]priceObservation)
	for _, card := range cards {
		if _, ok := expectedUUIDs[card.UUID]; !ok {
			if _, ok := expectedProducts[card.TCGPlayerID]; !ok {
				return importStats{}, fmt.Errorf(
					"JustTCG returned unrequested card %q (%s)",
					card.ID,
					card.UUID,
				)
			}
		}

		productID := parseInt64(card.TCGPlayerID)
		if _, err := tx.Exec(ctx, `
			UPDATE catalog_cards
			SET imported_at = now()
			WHERE ($1 <> '' AND uuid = $1)
				OR ($2::bigint IS NOT NULL AND tcgplayer_product_id = $2
					AND (nullif(uuid, '') IS NULL OR tcgplayer_product_id::text = ANY($3)))
		`, card.UUID, productID, exactProducts); err != nil {
			return importStats{}, fmt.Errorf("mark card %s refreshed: %w", card.ID, err)
		}
		stats.Cards++

		for _, variant := range card.Variants {
			if variant.Price != nil && *variant.Price < 0 {
				return importStats{}, fmt.Errorf("variant %s has a negative price", variant.ID)
			}
			storedID, err := findStoredVariant(ctx, tx, productID, variant)
			if errors.Is(err, pgx.ErrNoRows) {
				stats.Skipped++
				continue
			}
			if err != nil {
				return importStats{}, err
			}

			if _, err := tx.Exec(ctx, `
				UPDATE catalog_card_variants
				SET
					current_price = coalesce($2, current_price),
					price_change_24h = $3,
					source_updated_at = coalesce($4, source_updated_at),
					source_provider = $5,
					imported_at = now()
				WHERE id = $1
			`, storedID, variant.Price, variant.PriceChange24Hour,
				parseUnixTime(variant.LastUpdated), providerName); err != nil {
				return importStats{}, fmt.Errorf("update variant %s: %w", storedID, err)
			}
			stats.Variants++

			variantObservations, historicalCount, err := observationsForVariant(
				storedID,
				variant,
				observedAt,
			)
			if err != nil {
				return importStats{}, err
			}
			for key, observation := range variantObservations {
				observations[key] = observation
			}
			stats.HistoricalObservations += historicalCount
		}
	}

	// Successful responses may omit a lookup. Let those products move through
	// the rotation without overwriting their saved prices.
	if _, err := tx.Exec(ctx, `
		UPDATE catalog_cards
		SET imported_at = now()
		WHERE (uuid = ANY($1) OR tcgplayer_product_id::text = ANY($2))
			AND imported_at < now()
	`, providerUUIDs, exactProducts); err != nil {
		return importStats{}, fmt.Errorf("rotate completed JustTCG lookups: %w", err)
	}

	if err := saveObservations(ctx, tx, observations); err != nil {
		return importStats{}, err
	}
	stats.Observations = len(observations)

	if err := market.CommitPrices(ctx, tx); err != nil {
		return importStats{}, fmt.Errorf("commit JustTCG refresh import: %w", err)
	}
	return stats, nil
}

func observationsForVariant(
	storedID string,
	variant providerVariant,
	observedAt time.Time,
) (map[string]priceObservation, int, error) {
	observations := make(map[string]priceObservation, len(variant.PriceHistory)+1)
	historicalCount := 0
	var latest priceObservation
	fetchDay := dayStart(observedAt)
	for _, point := range variant.PriceHistory {
		if point.Price == nil {
			continue
		}
		if *point.Price < 0 {
			return nil, 0, fmt.Errorf("variant %s has a negative historical price", variant.ID)
		}
		pointTime := parseUnixTime(point.Timestamp)
		if pointTime == nil {
			continue
		}
		day := dayStart(*pointTime)
		if day.After(fetchDay) {
			continue
		}
		observation := priceObservation{VariantID: storedID, ObservedOn: day, Price: *point.Price}
		observations[storedID+"\x00"+day.Format(time.DateOnly)] = observation
		if !day.Before(latest.ObservedOn) {
			latest = observation
		}
		historicalCount++
	}
	if variant.Price != nil {
		// A refresh after midnight often repeats yesterday's closing quote.
		// Dating it by fetch time would make the next daily comparison flat.
		currentDay := fetchDay
		if updated := parseUnixTime(variant.LastUpdated); updated != nil && !updated.After(observedAt) {
			currentDay = dayStart(*updated)
		} else if !latest.ObservedOn.IsZero() && latest.Price == *variant.Price {
			currentDay = latest.ObservedOn
		}
		key := storedID + "\x00" + currentDay.Format(time.DateOnly)
		observations[key] = priceObservation{
			VariantID:  storedID,
			ObservedOn: currentDay,
			Price:      *variant.Price,
		}
	}
	return observations, historicalCount, nil
}

func dayStart(value time.Time) time.Time {
	utc := value.UTC()
	return time.Date(utc.Year(), utc.Month(), utc.Day(), 0, 0, 0, 0, time.UTC)
}

func saveObservations(
	ctx context.Context,
	tx pgx.Tx,
	observations map[string]priceObservation,
) error {
	if len(observations) == 0 {
		return nil
	}
	if _, err := tx.Exec(ctx, `
		CREATE TEMP TABLE justtcg_price_observation_import (
			variant_id text NOT NULL,
			observed_on date NOT NULL,
			price numeric NOT NULL
		) ON COMMIT DROP
	`); err != nil {
		return fmt.Errorf("create JustTCG observation staging table: %w", err)
	}

	rows := make([][]any, 0, len(observations))
	for _, observation := range observations {
		rows = append(rows, []any{
			observation.VariantID,
			observation.ObservedOn,
			observation.Price,
		})
	}
	if _, err := tx.CopyFrom(
		ctx,
		pgx.Identifier{"justtcg_price_observation_import"},
		[]string{"variant_id", "observed_on", "price"},
		pgx.CopyFromRows(rows),
	); err != nil {
		return fmt.Errorf("stage JustTCG observations: %w", err)
	}
	if _, err := tx.Exec(ctx, `
		INSERT INTO price_observations (
			variant_id, observed_on, price, source_provider, imported_at
		)
		SELECT variant_id, observed_on, price, $1, now()
		FROM justtcg_price_observation_import
		ON CONFLICT (variant_id, observed_on) DO UPDATE SET
			price = EXCLUDED.price,
			source_provider = EXCLUDED.source_provider,
			imported_at = now()
	`, providerName); err != nil {
		return fmt.Errorf("save JustTCG observations: %w", err)
	}
	return nil
}

func findStoredVariant(
	ctx context.Context,
	tx pgx.Tx,
	productID *int64,
	variant providerVariant,
) (string, error) {
	var storedID string
	err := tx.QueryRow(ctx, `
		SELECT v.id
		FROM catalog_card_variants v
		JOIN catalog_cards c ON c.id = v.card_id
		WHERE v.id = $1
			OR ($2 <> '' AND v.uuid = $2)
			OR (
				$3::bigint IS NOT NULL
				AND c.tcgplayer_product_id = $3
				AND v.condition = $4
				AND v.printing = $5
				AND ($6 = '' OR v.language = $6)
			)
		ORDER BY CASE
			WHEN v.id = $1 THEN 0
			WHEN $2 <> '' AND v.uuid = $2 THEN 1
			ELSE 2
		END
		LIMIT 1
	`, variant.ID, variant.UUID, productID, variant.Condition, variant.Printing, variant.Language).Scan(&storedID)
	if err != nil {
		return "", fmt.Errorf("find catalog variant for %s: %w", variant.ID, err)
	}
	return storedID, nil
}

func parseInt64(value string) *int64 {
	parsed, err := strconv.ParseInt(strings.TrimSpace(value), 10, 64)
	if err != nil {
		return nil
	}
	return &parsed
}

func parseUnixTime(value int64) *time.Time {
	if value <= 0 {
		return nil
	}
	parsed := time.Unix(value, 0).UTC()
	return &parsed
}
