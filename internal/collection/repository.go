package collection

import (
	"context"
	"fmt"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
)

type Repository struct {
	db *pgxpool.Pool
}

func New(db *pgxpool.Pool) *Repository {
	return &Repository{db: db}
}

type Entry struct {
	ID             int64    `json:"id"`
	CardID         string   `json:"cardId"`
	CardName       string   `json:"cardName"`
	Number         *string  `json:"number"`
	SetName        string   `json:"setName"`
	SetSymbolURL   *string  `json:"setSymbolUrl"`
	ImageURL       *string  `json:"imageUrl"`
	ArtworkURL     *string  `json:"artworkUrl"`
	Folder         string   `json:"folder"`
	Quantity       int      `json:"quantity"`
	Edition        string   `json:"edition"`
	Finish         string   `json:"finish"`
	Language       string   `json:"language"`
	Condition      *string  `json:"condition"`
	Grader         *string  `json:"grader"`
	Grade          *string  `json:"grade"`
	PurchaseAmount *string  `json:"purchaseAmount"`
	PurchasedOn    *string  `json:"purchasedOn"`
	UnitPrice      *float64 `json:"unitPrice"`
	PriceDate      *string  `json:"priceDate"`
}

type PricingTarget struct {
	CardID string
	Printing
	Condition string
}

func (repository *Repository) EntryPricingTarget(ctx context.Context, id int64) (PricingTarget, error) {
	var target PricingTarget
	err := repository.db.QueryRow(ctx, `
		SELECT card_id, edition, finish, language, coalesce(market_condition, 'Near Mint')
		FROM collection_entries WHERE id = $1
	`, id).Scan(&target.CardID, &target.Edition, &target.Finish, &target.Language, &target.Condition)
	return target, err
}

func listEntries(ctx context.Context, tx pgx.Tx) ([]Entry, error) {
	rows, err := tx.Query(ctx, `
		SELECT entry.id, card.id, card.name, card.number, catalog_set.name, catalog_set.symbol_url,
			catalog_printing_image_url(card.id, entry.edition, entry.finish, entry.language), card.image_url,
			entry.folder, entry.quantity, entry.edition, entry.finish, entry.language,
			entry.market_condition, entry.grader, entry.grade,
			entry.purchase_amount::text, entry.purchased_on::text,
			(CASE
				WHEN entry.grader IS NOT NULL THEN graded.amount
				ELSE CASE entry.market_condition
					WHEN 'Near Mint' THEN quality.near_mint_price
					WHEN 'Lightly Played' THEN quality.lightly_played_price
					WHEN 'Moderately Played' THEN quality.moderately_played_price
					WHEN 'Heavily Played' THEN quality.heavily_played_price
					WHEN 'Damaged' THEN quality.damaged_price
				END
			END)::double precision,
			(CASE WHEN entry.grader IS NOT NULL THEN graded.checked_on ELSE quality.as_of END)::text
		FROM collection_entries entry
		JOIN catalog_cards card ON card.id = entry.card_id
		JOIN catalog_sets catalog_set ON catalog_set.id = entry.set_id
		LEFT JOIN catalog_price_quality quality
			ON quality.card_id = entry.card_id
			AND quality.edition = entry.edition
			AND quality.finish = entry.finish
			AND quality.language = entry.language
		LEFT JOIN LATERAL (
			SELECT reference.amount, reference.checked_on
			FROM catalog_valuation_references reference
			WHERE reference.tcgplayer_product_id = card.tcgplayer_product_id
			  AND reference.edition = entry.edition AND reference.finish = entry.finish AND reference.language = entry.language
			  AND reference.kind = 'graded' AND reference.is_primary AND reference.currency = 'USD'
			  AND upper(reference.grader) = entry.grader AND reference.grade = entry.grade
			  AND reference.amount IS NOT NULL
			ORDER BY reference.checked_on DESC, reference.sort_order, reference.id
			LIMIT 1
		) graded ON entry.grader IS NOT NULL
		ORDER BY lower(entry.folder), catalog_set.release_date NULLS LAST, catalog_set.name,
			card.number_sort NULLS LAST, card.name, entry.id
	`)
	if err != nil {
		return nil, fmt.Errorf("list collection entries: %w", err)
	}
	entries, err := pgx.CollectRows(rows, pgx.RowToStructByPos[Entry])
	if err != nil {
		return nil, fmt.Errorf("read collection entries: %w", err)
	}
	return entries, nil
}
