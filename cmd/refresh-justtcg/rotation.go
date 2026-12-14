package main

import (
	"context"
	"errors"
	"fmt"
	"strings"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
)

type refreshTarget struct {
	CardID               string
	ProviderUUID         *string
	TCGPlayerProductID   *string
	NeedsHistoryBackfill bool
	Owned                bool
}

func estimatedRotationDays(targetCount int, dailyRequestBudget int) int {
	if targetCount <= 0 || dailyRequestBudget <= 0 {
		return 0
	}
	dailyCardCapacity := dailyRequestBudget * freeTierBatchSize
	return (targetCount + dailyCardCapacity - 1) / dailyCardCapacity
}

func pacedRefreshRequests(dailyBudget, usedToday, monthlyRemaining int, now, cycleEnd time.Time) int {
	const day = 24 * time.Hour
	daysLeft := max(1, int((cycleEnd.Sub(dayStart(now))+day-1)/day))
	// Count today's completed refresh requests back into today's share on a retry.
	dailyShare := (monthlyRemaining + usedToday + daysLeft - 1) / daysLeft
	return max(0, min(dailyBudget-usedToday, dailyShare-usedToday, monthlyRemaining))
}

func dueTargets(ctx context.Context, db *pgxpool.Pool, limit int, ownedCutoff *time.Time) ([]refreshTarget, error) {
	rows, err := db.Query(ctx, `
		WITH owned_cards AS (
			SELECT DISTINCT card.id, card.tcgplayer_product_id
			FROM collection_entries entry JOIN catalog_cards card ON card.id = entry.card_id
		), owned_products AS (
			SELECT DISTINCT tcgplayer_product_id FROM owned_cards WHERE tcgplayer_product_id IS NOT NULL
		), products AS (
			SELECT tcgplayer_product_id, max(imported_at) AS refreshed_at,
				bool_or(nullif(uuid, '') IS NOT NULL) AS has_provider_uuid
			FROM catalog_cards
			WHERE tcgplayer_product_id IS NOT NULL
			GROUP BY tcgplayer_product_id
		), eligible AS (
			SELECT c.id AS card_id, nullif(c.uuid, '') AS provider_uuid,
				c.tcgplayer_product_id::text AS tcgplayer_product_id,
				CASE WHEN nullif(c.uuid, '') IS NOT NULL THEN c.imported_at
					ELSE coalesce(products.refreshed_at, c.imported_at) END AS refreshed_at,
				owned_cards.id IS NOT NULL OR owned_products.tcgplayer_product_id IS NOT NULL AS owned,
				coalesce('uuid:' || nullif(c.uuid, ''), 'product:' || c.tcgplayer_product_id::text) AS lookup_id
			FROM catalog_cards c
			LEFT JOIN products USING (tcgplayer_product_id)
			LEFT JOIN owned_cards ON owned_cards.id = c.id
			LEFT JOIN owned_products ON owned_products.tcgplayer_product_id = c.tcgplayer_product_id
			WHERE nullif(c.uuid, '') IS NOT NULL OR (c.tcgplayer_product_id > 0 AND (
				c.id = ANY($1) OR (NOT products.has_provider_uuid AND (
					owned_products.tcgplayer_product_id IS NOT NULL OR EXISTS (
						SELECT 1 FROM catalog_card_variants variant
						WHERE variant.card_id = c.id AND variant.source_provider = $4
					)
				))
			))
		), freshness AS (
			SELECT DISTINCT ON (lookup_id) * FROM eligible
			ORDER BY lookup_id, owned DESC, (card_id = ANY($1)) DESC, card_id
		)
		SELECT card_id, provider_uuid, tcgplayer_product_id,
			card_id = $3 AND tcgplayer_product_id IS NOT NULL AND NOT EXISTS (
				SELECT 1
				FROM catalog_card_variants variant
				JOIN price_observations observation ON observation.variant_id = variant.id
				WHERE variant.card_id = freshness.card_id
					AND observation.source_provider = $4
					AND observation.observed_on < (now() AT TIME ZONE 'UTC')::date - 30
			) AS needs_history_backfill, owned
		FROM freshness
		WHERE $5::timestamptz IS NULL OR NOT owned OR refreshed_at < $5
		ORDER BY owned DESC, refreshed_at NULLS FIRST, card_id
		LIMIT $2
	`, specialCardIDs, limit, ancientMewCardID, providerName, ownedCutoff)
	if err != nil {
		return nil, fmt.Errorf("select JustTCG refresh targets: %w", err)
	}
	defer rows.Close()

	targets := make([]refreshTarget, 0, min(limit, freeTierBatchSize*maximumDailyRequestBudget))
	for rows.Next() {
		var target refreshTarget
		if err := rows.Scan(
			&target.CardID,
			&target.ProviderUUID,
			&target.TCGPlayerProductID,
			&target.NeedsHistoryBackfill,
			&target.Owned,
		); err != nil {
			return nil, fmt.Errorf("scan JustTCG refresh target: %w", err)
		}
		targets = append(targets, target)
	}
	if err := rows.Err(); err != nil {
		return nil, fmt.Errorf("read JustTCG refresh targets: %w", err)
	}
	return targets, nil
}

func targetLookups(targets []refreshTarget) []batchLookup {
	lookups := make([]batchLookup, 0, len(targets))
	for _, target := range targets {
		lookup := batchLookup{}
		if target.ProviderUUID != nil && strings.TrimSpace(*target.ProviderUUID) != "" {
			lookup.CardID = strings.TrimSpace(*target.ProviderUUID)
		} else if target.TCGPlayerProductID != nil {
			lookup.TCGPlayerID = strings.TrimSpace(*target.TCGPlayerProductID)
		}
		if lookup.CardID != "" || lookup.TCGPlayerID != "" {
			lookups = append(lookups, lookup)
		}
	}
	return lookups
}

func dailyRequests(ctx context.Context, db *pgxpool.Pool, usageDay string) (int, error) {
	var requests int
	err := db.QueryRow(ctx, `
		SELECT requests
		FROM provider_api_usage
		WHERE provider = $1 AND usage_on = $2
	`, providerName, usageDay).Scan(&requests)
	if errors.Is(err, pgx.ErrNoRows) {
		return 0, nil
	}
	if err != nil {
		return 0, fmt.Errorf("read JustTCG usage: %w", err)
	}
	return requests, nil
}

func recordRequest(ctx context.Context, db *pgxpool.Pool, usageDay string) error {
	_, err := db.Exec(ctx, `
		INSERT INTO provider_api_usage (provider, usage_on, requests, credits)
		VALUES ($1, $2, 1, 0)
		ON CONFLICT (provider, usage_on) DO UPDATE SET
			requests = provider_api_usage.requests + 1,
			updated_at = now()
	`, providerName, usageDay)
	if err != nil {
		return fmt.Errorf("record JustTCG request: %w", err)
	}
	return nil
}
