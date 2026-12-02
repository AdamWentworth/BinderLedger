package collection

import (
	"context"
	"fmt"
	"math"
	"time"

	"github.com/AdamWentworth/BinderLedger/internal/market"
)

type Mover struct {
	market.Mover
	EntryID  int64 `json:"entryId"`
	Quantity int64 `json:"quantity"`
}

type Movements struct {
	Period               string          `json:"period"`
	AsOf                 *string         `json:"asOf"`
	OwnedCopies          int64           `json:"ownedCopies"`
	ComparedCopies       int64           `json:"comparedCopies"`
	CarriedForwardCopies int64           `json:"carriedForwardCopies"`
	Movers               []Mover         `json:"movers"`
	Holdings             []MarketHolding `json:"holdings,omitempty"`
}

type MarketHolding struct {
	Mover
	HasComparison  bool `json:"hasComparison"`
	CarriedForward bool `json:"carriedForward"`
}

type ValueMovement struct {
	OwnedCopies          int64    `json:"ownedCopies"`
	ComparedCopies       int64    `json:"comparedCopies"`
	CarriedForwardCopies int64    `json:"carriedForwardCopies"`
	StartValue           *float64 `json:"startValue"`
	EndValue             *float64 `json:"endValue"`
	ChangeAmount         *float64 `json:"changeAmount"`
	ChangePercent        *float64 `json:"changePercent"`
}

type ValueMovements struct {
	Period  string                  `json:"period"`
	AsOf    *string                 `json:"asOf"`
	All     ValueMovement           `json:"all"`
	Folders map[int64]ValueMovement `json:"folders"`
}

func (repository *Repository) ValueMovements(ctx context.Context, period market.Period) (ValueMovements, error) {
	comparisons, asOf, err := repository.priceComparisons(ctx, period, true, false)
	if err != nil {
		return ValueMovements{}, err
	}
	var all valueTotals
	byFolder := make(map[int64]*valueTotals)
	for _, comparison := range comparisons {
		all.add(comparison, comparison.mover.Quantity)
		for id, quantity := range comparison.folderQuantities {
			if byFolder[id] == nil {
				byFolder[id] = &valueTotals{}
			}
			byFolder[id].add(comparison, quantity)
		}
	}
	folders := make(map[int64]ValueMovement, len(byFolder))
	for id, totals := range byFolder {
		folders[id] = totals.movement(period)
	}
	return ValueMovements{Period: period.Key, AsOf: asOf, All: all.movement(period), Folders: folders}, nil
}

type valueTotals struct {
	owned, compared, carriedForward, startCents, endCents int64
}

func (totals *valueTotals) add(comparison priceComparison, quantity int64) {
	totals.owned += quantity
	if comparison.start == nil || comparison.end == nil {
		return
	}
	totals.compared += quantity
	if comparison.carriedForward {
		totals.carriedForward += quantity
	}
	totals.startCents += int64(math.Round(*comparison.start*100)) * quantity
	totals.endCents += int64(math.Round(*comparison.end*100)) * quantity
}

func (totals valueTotals) movement(period market.Period) ValueMovement {
	result := ValueMovement{OwnedCopies: totals.owned, ComparedCopies: totals.compared, CarriedForwardCopies: totals.carriedForward}
	if totals.compared == 0 {
		return result
	}
	start := float64(totals.startCents) / 100
	end := float64(totals.endCents) / 100
	change := market.CalculateMovement(period, start, end, 0)
	result.StartValue, result.EndValue = &start, &end
	result.ChangeAmount, result.ChangePercent = &change.Amount, &change.Percent
	return result
}

func (repository *Repository) Movements(ctx context.Context, period market.Period, includeHoldings bool) (Movements, error) {
	comparisons, asOf, err := repository.priceComparisons(ctx, period, false, includeHoldings)
	if err != nil {
		return Movements{}, err
	}
	result := Movements{Period: period.Key, AsOf: asOf, Movers: []Mover{}}
	for _, comparison := range comparisons {
		mover := comparison.mover
		result.OwnedCopies += mover.Quantity
		if comparison.start == nil || comparison.end == nil {
			if includeHoldings {
				result.Holdings = append(result.Holdings, MarketHolding{Mover: mover})
			}
			continue
		}
		result.ComparedCopies += mover.Quantity
		if comparison.carriedForward {
			result.CarriedForwardCopies += mover.Quantity
		}
		movement := market.CalculateMovement(period, *comparison.start, *comparison.end, mover.ObservationCount)
		mover.StartPrice, mover.EndPrice = *comparison.start, *comparison.end
		mover.StartDate, mover.EndDate = comparison.startDate.Format(time.DateOnly), comparison.endDate.Format(time.DateOnly)
		mover.ChangeAmount, mover.ChangePercent, mover.Signal = movement.Amount, movement.Percent, movement.Signal
		if includeHoldings {
			result.Holdings = append(result.Holdings, MarketHolding{Mover: mover, HasComparison: true, CarriedForward: comparison.carriedForward})
		} else if movement.Amount != 0 {
			result.Movers = append(result.Movers, mover)
		}
	}
	return result, nil
}

type priceComparison struct {
	mover              Mover
	folderQuantities   map[int64]int64
	start, end         *float64
	startDate, endDate *time.Time
	carriedForward     bool
}

func (repository *Repository) priceComparisons(ctx context.Context, period market.Period, forValues, splitBySet bool) ([]priceComparison, *string, error) {
	rows, err := repository.db.Query(ctx, `
		WITH folder_holdings AS (
			SELECT min(entry.id) AS entry_id, folder.id AS folder_id, entry.card_id, entry.edition,
				entry.finish, entry.language, entry.market_condition, entry.grader, entry.grade,
				CASE WHEN $3 THEN entry.set_id END AS basket_set_id, sum(entry.quantity) AS quantity
			FROM collection_entries entry
			LEFT JOIN collection_folders folder ON $2 AND folder.name = entry.folder
			GROUP BY folder.id, entry.card_id, entry.edition, entry.finish, entry.language, entry.market_condition, entry.grader, entry.grade,
				CASE WHEN $3 THEN entry.set_id END
		), holdings AS (
			SELECT min(entry_id) AS entry_id, card_id, edition, finish, language, market_condition, grader, grade,
				sum(quantity)::bigint AS quantity,
				jsonb_object_agg(folder_id, quantity) FILTER (WHERE folder_id IS NOT NULL) AS folder_quantities
			FROM folder_holdings
			GROUP BY card_id, edition, finish, language, market_condition, grader, grade, basket_set_id
		), latest AS MATERIALIZED (
			SELECT owned.entry_id, owned.quantity, owned.folder_quantities, card.id AS card_id, card.name AS card_name, card.number,
				set_info.id AS set_id, set_info.name AS set_name, set_info.logo_url, set_info.symbol_url,
				CASE WHEN NOT $2 THEN coalesce(catalog_printing_image_url(card.id, owned.edition, owned.finish, owned.language), card.image_url) END AS image_url,
				owned.edition, concat_ws(' / ', owned.edition, owned.finish, owned.language) AS printing,
				coalesce(owned.market_condition, owned.grader || ' ' || owned.grade, '') AS condition,
				variant.id AS variant_id, graded.id AS reference_id, price.observed_on AS end_date, price.amount AS end_price
			FROM holdings owned
			JOIN collection_entries entry ON entry.id = owned.entry_id
			JOIN catalog_cards card ON card.id = owned.card_id
			JOIN catalog_sets set_info ON set_info.id = entry.set_id
			LEFT JOIN LATERAL (
				SELECT v.id
				FROM catalog_card_variants v
				WHERE owned.grader IS NULL
				  AND (v.card_id, v.edition, v.finish, v.language, v.condition) =
				      (card.id, owned.edition, owned.finish, owned.language, owned.market_condition)
				ORDER BY v.current_price DESC NULLS LAST, v.source_updated_at DESC NULLS LAST, v.id
				LIMIT 1
			) variant ON true
			`+ownedGradedReferenceJoin+`
			LEFT JOIN LATERAL (
				(SELECT o.observed_on, o.price AS amount FROM price_observations o
				 WHERE o.variant_id = variant.id AND o.observed_on <= (now() AT TIME ZONE 'UTC')::date
				 ORDER BY o.observed_on DESC LIMIT 1)
				UNION ALL
				(SELECT o.observed_on, o.amount FROM catalog_valuation_observations o
				 WHERE o.valuation_reference_id = graded.id AND o.observed_on <= (now() AT TIME ZONE 'UTC')::date
				   AND o.currency = 'USD' AND o.amount IS NOT NULL
				 ORDER BY o.observed_on DESC LIMIT 1)
			) price ON true
		), comparison AS (
			SELECT max(end_date) AS as_of, max(end_date) - $1::integer AS baseline FROM latest
		)
		SELECT latest.entry_id, latest.quantity, latest.folder_quantities, latest.card_id, latest.card_name, latest.number,
			latest.set_id, latest.set_name, latest.logo_url, latest.symbol_url, latest.image_url,
			latest.edition, latest.printing, latest.condition, coalesce(latest.variant_id, latest.reference_id, ''),
			comparison.as_of, latest.end_date, latest.end_price::double precision,
			start.observed_on, start.amount::double precision, coalesce(coverage.observations, 0),
			coalesce($1 = 1 AND latest.end_date < comparison.as_of, false)
		FROM latest
		CROSS JOIN comparison
		LEFT JOIN LATERAL (
			(SELECT o.observed_on, o.price AS amount FROM price_observations o
			 WHERE $1 > 0 AND o.variant_id = latest.variant_id AND o.observed_on <= comparison.baseline
			 ORDER BY o.observed_on DESC LIMIT 1)
			UNION ALL
			(SELECT o.observed_on, o.amount FROM catalog_valuation_observations o
			 WHERE $1 > 0 AND o.valuation_reference_id = latest.reference_id AND o.observed_on <= comparison.baseline
			   AND o.currency = 'USD' AND o.amount IS NOT NULL
			 ORDER BY o.observed_on DESC LIMIT 1)
			UNION ALL
			(SELECT o.observed_on, o.price FROM price_observations o
			 WHERE $1 = 0 AND o.variant_id = latest.variant_id ORDER BY o.observed_on LIMIT 1)
			UNION ALL
			(SELECT o.observed_on, o.amount FROM catalog_valuation_observations o
			 WHERE $1 = 0 AND o.valuation_reference_id = latest.reference_id AND o.currency = 'USD' AND o.amount IS NOT NULL
			 ORDER BY o.observed_on LIMIT 1)
		) start ON start.amount > 0 AND (
			$1 = 1 OR (latest.end_date > start.observed_on AND ($1 = 0 OR (
				latest.end_date >= comparison.as_of - CASE WHEN $2 AND $1 = 7 THEN 3 ELSE 7 END
				AND (NOT $2 OR start.observed_on >= comparison.baseline - CASE WHEN $1 = 7 THEN 3 ELSE 7 END)
			)))
		)
		LEFT JOIN LATERAL (
			SELECT (
				(SELECT count(*) FROM price_observations o
				 WHERE o.variant_id = latest.variant_id AND o.observed_on BETWEEN start.observed_on AND latest.end_date)
				+ (SELECT count(*) FROM catalog_valuation_observations o
				   WHERE o.valuation_reference_id = latest.reference_id AND o.observed_on BETWEEN start.observed_on AND latest.end_date
				     AND o.currency = 'USD' AND o.amount IS NOT NULL)
			)::integer AS observations
		) coverage ON NOT $2 AND start.observed_on IS NOT NULL
		ORDER BY latest.card_name, latest.entry_id
	`, period.Days, forValues, splitBySet)
	if err != nil {
		return nil, nil, fmt.Errorf("query owned price movements: %w", err)
	}
	defer rows.Close()

	var comparisons []priceComparison
	var asOf *string
	for rows.Next() {
		var comparison priceComparison
		mover := &comparison.mover
		var latestDate *time.Time
		err := rows.Scan(
			&mover.EntryID, &mover.Quantity, &comparison.folderQuantities, &mover.CardID, &mover.CardName, &mover.CardNumber,
			&mover.SetID, &mover.SetName, &mover.SetLogoURL, &mover.SetSymbolURL, &mover.ImageURL,
			&mover.Edition, &mover.Printing, &mover.Condition, &mover.VariantID,
			&latestDate, &comparison.endDate, &comparison.end, &comparison.startDate, &comparison.start, &mover.ObservationCount,
			&comparison.carriedForward,
		)
		if err != nil {
			return nil, nil, fmt.Errorf("read owned price movement: %w", err)
		}
		if asOf == nil && latestDate != nil {
			date := latestDate.Format(time.DateOnly)
			asOf = &date
		}
		comparisons = append(comparisons, comparison)
	}
	return comparisons, asOf, rows.Err()
}
