package catalog

import (
	"context"
	"fmt"
	"math"
	"strings"
	"time"

	"github.com/AdamWentworth/BinderLedger/internal/market"
)

type SetPricingFilter struct {
	SetID     string
	Edition   string
	Condition string
	Period    market.Period
}

type SetPriceSummary struct {
	TotalValue       float64  `json:"totalValue"`
	AveragePrice     float64  `json:"averagePrice"`
	MinimumPrice     *float64 `json:"minimumPrice"`
	MaximumPrice     *float64 `json:"maximumPrice"`
	PricedCards      int      `json:"pricedCards"`
	CurrentCards     int      `json:"currentCards"`
	HistoricalCards  int      `json:"historicalCards"`
	EstimatedCards   int      `json:"estimatedCards"`
	WarningCards     int      `json:"warningCards"`
	UnavailableCards int      `json:"unavailableCards"`
	CardCount        int      `json:"cardCount"`
	Complete         bool     `json:"complete"`
}

type SetPriceCard struct {
	ID            string        `json:"id"`
	Name          string        `json:"name"`
	Number        *string       `json:"number"`
	Rarity        *string       `json:"rarity"`
	ImageURL      *string       `json:"imageUrl"`
	VariantID     *string       `json:"variantId"`
	Printing      *string       `json:"printing"`
	Finish        *string       `json:"finish"`
	CurrentPrice  *float64      `json:"currentPrice"`
	ValuationKind *string       `json:"valuationKind"`
	PriceQuality  *PriceQuality `json:"priceQuality"`
}

type SetPricePoint struct {
	Date  string  `json:"date"`
	Price float64 `json:"price"`
}

type SetPricing struct {
	Set       Set             `json:"set"`
	Edition   string          `json:"edition"`
	Condition string          `json:"condition"`
	Period    string          `json:"period"`
	Summary   SetPriceSummary `json:"summary"`
	Cards     []SetPriceCard  `json:"cards"`
	Points    []SetPricePoint `json:"points"`
}

func (repository *Repository) SetPricing(ctx context.Context, filter SetPricingFilter) (SetPricing, error) {
	filter.SetID = strings.TrimSpace(filter.SetID)
	filter.Edition = strings.TrimSpace(filter.Edition)
	filter.Condition = strings.TrimSpace(filter.Condition)

	pricing := SetPricing{
		Condition: filter.Condition,
		Period:    filter.Period.Key,
		Cards:     make([]SetPriceCard, 0),
		Points:    make([]SetPricePoint, 0),
	}
	if err := repository.db.QueryRow(ctx, `
		SELECT
			s.id,
			s.name,
			to_char(s.release_date, 'YYYY-MM-DD'),
			s.logo_url,
			s.symbol_url,
			s.declared_card_count,
			count(DISTINCT c.id)::integer,
			count(DISTINCT (c.id, v.edition, v.finish, v.language))
				FILTER (WHERE v.id IS NOT NULL)::integer,
			coalesce((
				SELECT count(DISTINCT membership.card_id)::integer
				FROM catalog_set_printing_memberships membership
				WHERE membership.set_id = s.id
			), 0),
			coalesce((
				SELECT count(DISTINCT (
					membership.card_id,
					variant.finish,
					variant.language
				))::integer
				FROM catalog_set_printing_memberships membership
				JOIN catalog_card_variants variant
				  ON variant.card_id = membership.card_id
				 AND variant.edition = membership.printing_edition
				WHERE membership.set_id = s.id
			), 0),
			count(v.id)::integer,
			min(v.current_price)::double precision,
			max(v.current_price)::double precision,
			coalesce(array_agg(DISTINCT v.edition) FILTER (WHERE v.edition IS NOT NULL), '{}')
		FROM catalog_sets s
		LEFT JOIN catalog_cards c ON c.set_id = s.id
		LEFT JOIN catalog_card_variants v ON v.card_id = c.id
		WHERE s.id = $1
		GROUP BY s.id
	`, filter.SetID).Scan(
		&pricing.Set.ID,
		&pricing.Set.Name,
		&pricing.Set.ReleaseDate,
		&pricing.Set.LogoURL,
		&pricing.Set.SymbolURL,
		&pricing.Set.DeclaredCardCount,
		&pricing.Set.CardCount,
		&pricing.Set.PrintingCount,
		&pricing.Set.SharedCardCount,
		&pricing.Set.SharedPrintingCount,
		&pricing.Set.VariantCount,
		&pricing.Set.MinimumPrice,
		&pricing.Set.MaximumPrice,
		&pricing.Set.Editions,
	); err != nil {
		return SetPricing{}, fmt.Errorf("query catalog set: %w", err)
	}
	sortEditions(pricing.Set.Editions)

	if filter.Edition == "" {
		filter.Edition = defaultEdition(pricing.Set.Editions)
	}
	if !contains(pricing.Set.Editions, filter.Edition) {
		return SetPricing{}, ErrEditionUnavailable
	}
	pricing.Edition = filter.Edition

	rows, err := repository.db.Query(ctx, `
		SELECT
			c.id,
			c.name,
			c.number,
			c.rarity,
			coalesce(selected.image_url, c.image_url),
			selected.id,
			selected.printing,
			selected.finish,
			selected.current_price::double precision,
			selected.valuation_kind,
			selected.price_status,
			selected.price_as_of,
			selected.price_reason
		FROM catalog_cards c
		LEFT JOIN LATERAL (
			SELECT
				variant.id,
				variant.printing,
				quality.finish,
				catalog_printing_image_url(
					quality.card_id,
					quality.edition,
					quality.finish,
					quality.language
				) AS image_url,
				CASE
					WHEN $3 = 'Near Mint' AND fallback.amount IS NOT NULL
						THEN greatest(
							coalesce(quality.near_mint_price, fallback.amount),
							fallback.amount
						)
					WHEN (quality.status = 'unavailable' OR quality.reason IS NOT NULL)
						AND fallback.amount IS NOT NULL
						THEN fallback.amount
					ELSE CASE $3
						WHEN 'Damaged' THEN quality.damaged_price
						WHEN 'Heavily Played' THEN quality.heavily_played_price
						WHEN 'Moderately Played' THEN quality.moderately_played_price
						WHEN 'Lightly Played' THEN quality.lightly_played_price
						WHEN 'Near Mint' THEN quality.near_mint_price
					END
				END AS current_price,
				CASE
					WHEN $3 = 'Near Mint'
						AND fallback.amount IS NOT NULL
						AND (quality.near_mint_price IS NULL OR fallback.amount > quality.near_mint_price)
						THEN 'ungraded_reference'
					WHEN $3 <> 'Near Mint'
						AND (quality.status = 'unavailable' OR quality.reason IS NOT NULL)
						AND fallback.amount IS NOT NULL
						THEN 'ungraded_reference'
					WHEN quality.status <> 'unavailable' THEN 'condition'
				END AS valuation_kind,
				quality.status AS price_status,
				to_char(quality.as_of, 'YYYY-MM-DD') AS price_as_of,
				quality.reason AS price_reason
			FROM catalog_price_quality quality
			LEFT JOIN LATERAL (
				SELECT v.id, v.printing
				FROM catalog_card_variants v
				WHERE v.card_id = quality.card_id
				  AND v.edition = quality.edition
				  AND v.finish = quality.finish
				  AND v.language = quality.language
				  AND v.condition = $3
				ORDER BY v.id
				LIMIT 1
				) variant ON true
				LEFT JOIN LATERAL (
					SELECT reference.amount
					FROM catalog_valuation_references reference
					WHERE reference.tcgplayer_product_id = c.tcgplayer_product_id
					  AND reference.edition = quality.edition
					  AND reference.finish = quality.finish
					  AND reference.language = quality.language
					  AND reference.kind = 'ungraded'
					  AND reference.is_primary
					ORDER BY reference.checked_on DESC, reference.sort_order, reference.id
					LIMIT 1
				) fallback ON true
			WHERE quality.card_id = c.id
			  AND (
				(c.set_id = $1 AND quality.edition = $2)
				OR EXISTS (
					SELECT 1
					FROM catalog_set_printing_memberships membership
					WHERE membership.set_id = $1
					  AND membership.card_id = c.id
					  AND membership.catalog_edition = $2
					  AND membership.printing_edition = quality.edition
				)
			  )
			ORDER BY
				CASE quality.finish
					WHEN 'Normal' THEN 1
					WHEN 'Holofoil' THEN 2
					WHEN 'Reverse Holofoil' THEN 3
					ELSE 4
				END,
				quality.language
			LIMIT 1
		) selected ON true
		WHERE c.set_id = $1
		   OR EXISTS (
			SELECT 1
			FROM catalog_set_printing_memberships membership
			WHERE membership.set_id = $1
			  AND membership.card_id = c.id
			  AND membership.catalog_edition = $2
		   )
		ORDER BY c.number_sort NULLS LAST, c.name
	`, filter.SetID, filter.Edition, filter.Condition)
	if err != nil {
		return SetPricing{}, fmt.Errorf("query set card prices: %w", err)
	}
	defer rows.Close()

	var total float64
	var minimum, maximum *float64
	for rows.Next() {
		var card SetPriceCard
		var qualityStatus *string
		var qualityAsOf *string
		var qualityReason *string
		if err := rows.Scan(
			&card.ID,
			&card.Name,
			&card.Number,
			&card.Rarity,
			&card.ImageURL,
			&card.VariantID,
			&card.Printing,
			&card.Finish,
			&card.CurrentPrice,
			&card.ValuationKind,
			&qualityStatus,
			&qualityAsOf,
			&qualityReason,
		); err != nil {
			return SetPricing{}, fmt.Errorf("scan set card price: %w", err)
		}
		// Quality covers all conditions. The selected condition can still lack a quote.
		if card.CurrentPrice == nil {
			card.ValuationKind = nil
			card.PriceQuality = &PriceQuality{Status: "unavailable"}
			pricing.Summary.UnavailableCards++
		} else if qualityStatus != nil {
			card.PriceQuality = &PriceQuality{
				Status: *qualityStatus,
				AsOf:   qualityAsOf,
				Reason: qualityReason,
			}
			if qualityReason != nil {
				pricing.Summary.WarningCards++
			}
			if card.ValuationKind != nil && *card.ValuationKind == ValuationKindUngradedReference {
				pricing.Summary.EstimatedCards++
			} else {
				switch *qualityStatus {
				case "current":
					pricing.Summary.CurrentCards++
				case "historical":
					pricing.Summary.HistoricalCards++
				case "unavailable":
					pricing.Summary.UnavailableCards++
				}
			}
		} else {
			pricing.Summary.UnavailableCards++
		}
		pricing.Cards = append(pricing.Cards, card)
		if card.CurrentPrice != nil {
			total += *card.CurrentPrice
			pricing.Summary.PricedCards++
			if minimum == nil || *card.CurrentPrice < *minimum {
				value := *card.CurrentPrice
				minimum = &value
			}
			if maximum == nil || *card.CurrentPrice > *maximum {
				value := *card.CurrentPrice
				maximum = &value
			}
		}
	}
	if err := rows.Err(); err != nil {
		return SetPricing{}, fmt.Errorf("read set card prices: %w", err)
	}

	pricing.Summary.CardCount = len(pricing.Cards)
	pricing.Summary.TotalValue = roundMoney(total)
	pricing.Summary.MinimumPrice = minimum
	pricing.Summary.MaximumPrice = maximum
	pricing.Summary.Complete = pricing.Summary.CardCount > 0 && pricing.Summary.PricedCards == pricing.Summary.CardCount
	if pricing.Summary.PricedCards > 0 {
		pricing.Summary.AveragePrice = roundMoney(total / float64(pricing.Summary.PricedCards))
	}

	if pricing.Summary.CardCount > 0 {
		points, err := repository.setPriceHistory(ctx, filter)
		if err != nil {
			return SetPricing{}, err
		}
		pricing.Points = points
	}

	return pricing, nil
}

func (repository *Repository) setPriceHistory(ctx context.Context, filter SetPricingFilter) ([]SetPricePoint, error) {
	rows, err := repository.db.Query(ctx, `
		WITH selected_printings AS (
			SELECT DISTINCT ON (quality.card_id)
				quality.card_id,
				quality.edition,
				quality.finish,
				quality.language
			FROM catalog_price_quality quality
			JOIN catalog_cards card ON card.id = quality.card_id
			WHERE (
				(card.set_id = $1 AND quality.edition = $2)
				OR EXISTS (
					SELECT 1
					FROM catalog_set_printing_memberships membership
					WHERE membership.set_id = $1
					  AND membership.card_id = card.id
					  AND membership.catalog_edition = $2
					  AND membership.printing_edition = quality.edition
				)
			)
			ORDER BY
				quality.card_id,
				CASE quality.finish
					WHEN 'Normal' THEN 1
					WHEN 'Holofoil' THEN 2
					WHEN 'Reverse Holofoil' THEN 3
					ELSE 4
				END,
				quality.language
		), daily_snapshots AS (
			SELECT
				selected.card_id,
				observation.observed_on,
				max(observation.price) FILTER (WHERE variant.condition = 'Damaged') AS damaged_price,
				max(observation.price) FILTER (WHERE variant.condition = 'Heavily Played') AS heavily_played_price,
				max(observation.price) FILTER (WHERE variant.condition = 'Moderately Played') AS moderately_played_price,
				max(observation.price) FILTER (WHERE variant.condition = 'Lightly Played') AS lightly_played_price,
				max(observation.price) FILTER (WHERE variant.condition = 'Near Mint') AS near_mint_price
			FROM selected_printings selected
			JOIN catalog_card_variants variant
			  ON variant.card_id = selected.card_id
			 AND variant.edition = selected.edition
			 AND variant.finish = selected.finish
			 AND variant.language = selected.language
			JOIN price_observations observation ON observation.variant_id = variant.id
			GROUP BY selected.card_id, observation.observed_on
		), selected_snapshots AS (
			SELECT
				card_id,
				observed_on,
				CASE $3
					WHEN 'Damaged' THEN damaged_price
					WHEN 'Heavily Played' THEN heavily_played_price
					WHEN 'Moderately Played' THEN moderately_played_price
					WHEN 'Lightly Played' THEN lightly_played_price
					WHEN 'Near Mint' THEN near_mint_price
				END AS selected_price
			FROM daily_snapshots
		), expected AS (
			SELECT count(*)::integer AS card_count
			FROM selected_printings selected
			WHERE EXISTS (
				SELECT 1
				FROM catalog_card_variants variant
				JOIN price_observations observation ON observation.variant_id = variant.id
				WHERE variant.card_id = selected.card_id
				  AND variant.edition = selected.edition
				  AND variant.finish = selected.finish
				  AND variant.language = selected.language
				  AND variant.condition = $3
			)
		), set_daily AS (
			SELECT
				selected.observed_on,
				sum(selected.selected_price)::double precision AS total_value
			FROM selected_snapshots selected
			WHERE selected.selected_price IS NOT NULL
			GROUP BY selected.observed_on
			HAVING count(*) = (SELECT card_count FROM expected)
		), bounds AS (
			SELECT min(observed_on) AS first_on, max(observed_on) AS as_of
			FROM set_daily
		)
		SELECT daily.observed_on, daily.total_value
		FROM set_daily daily
		CROSS JOIN bounds
		WHERE $4::integer = 0
		   OR daily.observed_on >= greatest(bounds.first_on, bounds.as_of - $4::integer)
		ORDER BY daily.observed_on
	`, filter.SetID, filter.Edition, filter.Condition, filter.Period.Days)
	if err != nil {
		return nil, fmt.Errorf("query set price history: %w", err)
	}
	defer rows.Close()

	points := make([]SetPricePoint, 0)
	for rows.Next() {
		var day time.Time
		var point SetPricePoint
		if err := rows.Scan(&day, &point.Price); err != nil {
			return nil, fmt.Errorf("scan set price history: %w", err)
		}
		point.Date = day.Format(time.DateOnly)
		point.Price = roundMoney(point.Price)
		points = append(points, point)
	}
	if err := rows.Err(); err != nil {
		return nil, fmt.Errorf("read set price history: %w", err)
	}
	return points, nil
}

func defaultEdition(editions []string) string {
	if contains(editions, "Unlimited") {
		return "Unlimited"
	}
	if len(editions) > 0 {
		return editions[0]
	}
	return ""
}

func contains(values []string, target string) bool {
	for _, value := range values {
		if value == target {
			return true
		}
	}
	return false
}

func roundMoney(value float64) float64 {
	return math.Round(value*100) / 100
}
