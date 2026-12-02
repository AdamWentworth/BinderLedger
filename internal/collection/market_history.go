package collection

import (
	"context"
	"fmt"

	"github.com/AdamWentworth/BinderLedger/internal/market"
	"github.com/jackc/pgx/v5"
)

const ownedGradedReferenceJoin = `LEFT JOIN LATERAL (
	SELECT r.id
	FROM catalog_valuation_references r
	WHERE owned.grader IS NOT NULL AND r.kind = 'graded' AND r.is_primary AND r.currency = 'USD'
	  AND r.amount IS NOT NULL
	  AND (r.tcgplayer_product_id, r.edition, r.finish, r.language, upper(r.grader), r.grade) =
	      (card.tcgplayer_product_id, owned.edition, owned.finish, owned.language, owned.grader, owned.grade)
	ORDER BY r.checked_on DESC, r.sort_order, r.id
	LIMIT 1
) graded ON true`

func (repository *Repository) GradedMarketHistory(ctx context.Context, entryID int64, period market.Period) (market.VariantHistory, error) {
	history := market.VariantHistory{Period: period.Key, Signal: "limited", Points: []market.PricePoint{}}
	err := repository.db.QueryRow(ctx, `
		SELECT graded.id, card.id, card.name, card.number, sets.id, sets.name,
			coalesce(catalog_printing_image_url(card.id, owned.edition, owned.finish, owned.language), card.image_url),
			concat_ws(' / ', owned.edition, owned.finish, owned.language), owned.grader || ' ' || owned.grade
		FROM collection_entries owned
		JOIN catalog_cards card ON card.id = owned.card_id
		JOIN catalog_sets sets ON sets.id = owned.set_id
		`+ownedGradedReferenceJoin+`
		WHERE owned.id = $1 AND graded.id IS NOT NULL
	`, entryID).Scan(&history.VariantID, &history.CardID, &history.CardName, &history.CardNumber,
		&history.SetID, &history.SetName, &history.ImageURL, &history.Printing, &history.Condition)
	if err != nil {
		return market.VariantHistory{}, fmt.Errorf("read graded market reference: %w", err)
	}
	rows, err := repository.db.Query(ctx, `
		WITH observations AS (
			SELECT observed_on, amount FROM catalog_valuation_observations
			WHERE valuation_reference_id = $1 AND currency = 'USD' AND amount IS NOT NULL
			  AND observed_on <= (now() AT TIME ZONE 'UTC')::date
		)
		SELECT observed_on::text, amount::double precision FROM observations
		WHERE $2 = 0 OR observed_on >= coalesce((SELECT max(observed_on) FROM observations
			WHERE observed_on <= (SELECT max(observed_on) FROM observations) - $2::integer), '-infinity'::date)
		ORDER BY observed_on
	`, history.VariantID, period.Days)
	if err != nil {
		return market.VariantHistory{}, fmt.Errorf("query graded market history: %w", err)
	}
	points, err := pgx.CollectRows(rows, pgx.RowToStructByPos[market.PricePoint])
	if err != nil {
		return market.VariantHistory{}, fmt.Errorf("read graded market history: %w", err)
	}
	if len(points) != 0 {
		history.Points = points
		start, end := points[0].Price, points[len(points)-1].Price
		history.StartPrice, history.EndPrice = &start, &end
		if len(points) > 1 && start > 0 {
			movement := market.CalculateMovement(period, start, end, len(points))
			history.ChangeAmount, history.ChangePercent, history.Signal = &movement.Amount, &movement.Percent, movement.Signal
		}
	}
	return history, nil
}
