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

// Import resolves an export against the current database catalog. A positive
// expected quantity authorizes the matching rows only when that total agrees.
func (repository *Repository) Import(ctx context.Context, export Export, expectedCopies int) (ImportResult, error) {
	options := pgx.TxOptions{IsoLevel: pgx.RepeatableRead}
	if expectedCopies == 0 {
		options.AccessMode = pgx.ReadOnly
	}
	tx, err := repository.db.BeginTx(ctx, options)
	if err != nil {
		return ImportResult{}, err
	}
	defer tx.Rollback(ctx)

	catalog, err := readCatalog(ctx, tx)
	if err != nil {
		return ImportResult{}, err
	}
	matches, result := matchExport(export, catalog)
	if expectedCopies == 0 {
		return result, nil
	}
	if result.MatchedCopies != expectedCopies {
		return result, fmt.Errorf("matched %d copies, expected %d", result.MatchedCopies, expectedCopies)
	}

	tag, err := tx.Exec(ctx, `
		INSERT INTO collection_imports (digest)
		VALUES ($1)
		ON CONFLICT DO NOTHING
	`, export.digest)
	if err != nil {
		return result, fmt.Errorf("register collection import: %w", err)
	}
	folders := make([]string, 0, len(export.rows))
	for _, row := range export.rows {
		folders = append(folders, row.folder)
	}
	if _, err := tx.Exec(ctx, `
		INSERT INTO collection_folders (name)
		SELECT DISTINCT name FROM unnest($1::text[]) AS folders(name)
		ON CONFLICT (name) DO NOTHING
	`, folders); err != nil {
		return result, fmt.Errorf("save collection folders: %w", err)
	}

	newImport := tag.RowsAffected() != 0
	if newImport {
		batch := &pgx.Batch{}
		for _, match := range matches {
			batch.Queue(`
				INSERT INTO collection_entries (
					import_digest, source_row, folder, quantity, card_id, set_id, edition,
					finish, language, condition_label, market_condition, purchase_amount, purchased_on
				)
				VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10,
					nullif($11, ''), nullif($12, '')::numeric, nullif($13, '')::date)
			`, export.digest, match.row.line, match.row.folder, match.row.quantity,
				match.printing.cardID, match.printing.setID, match.printing.edition,
				match.printing.finish, match.printing.language, match.row.condition,
				match.row.marketCondition(), match.row.purchaseAmount, match.row.purchasedOn)
		}
		if err := tx.SendBatch(ctx, batch).Close(); err != nil {
			return result, fmt.Errorf("save collection entries: %w", err)
		}
	}
	if err := tx.Commit(ctx); err != nil {
		return result, fmt.Errorf("commit collection import: %w", err)
	}
	result.AlreadyImported = !newImport
	if newImport {
		result.ImportedCopies = result.MatchedCopies
	}
	return result, nil
}

func readCatalog(ctx context.Context, tx pgx.Tx) (map[catalogKey][]printing, error) {
	rows, err := tx.Query(ctx, `
		WITH catalog_memberships AS (
			SELECT id AS card_id, set_id FROM catalog_cards
			UNION
			SELECT card_id, set_id FROM catalog_set_printing_memberships
		)
		SELECT DISTINCT membership.set_id, card.id, card.name, coalesce(card.number, ''),
			coalesce(variant.edition, ''), coalesce(variant.finish, ''), coalesce(variant.language, '')
		FROM catalog_memberships membership
		JOIN catalog_cards card ON card.id = membership.card_id
		LEFT JOIN catalog_card_variants variant ON variant.card_id = membership.card_id
	`)
	if err != nil {
		return nil, fmt.Errorf("load catalog printings: %w", err)
	}
	defer rows.Close()

	catalog := make(map[catalogKey][]printing)
	for rows.Next() {
		var candidate printing
		if err := rows.Scan(&candidate.setID, &candidate.cardID, &candidate.name, &candidate.number,
			&candidate.edition, &candidate.finish, &candidate.language); err != nil {
			return nil, fmt.Errorf("read catalog printing: %w", err)
		}
		key := catalogKey{candidate.setID, normalizeNumber(candidate.number)}
		catalog[key] = append(catalog[key], candidate)
	}
	if err := rows.Err(); err != nil {
		return nil, fmt.Errorf("read catalog printings: %w", err)
	}
	return catalog, nil
}
