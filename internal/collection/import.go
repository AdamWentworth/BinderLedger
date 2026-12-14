package collection

import (
	"context"
	"fmt"

	"github.com/jackc/pgx/v5"
)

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
	if tag.RowsAffected() == 0 {
		result.AlreadyImported = true
		return result, nil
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
	if err := tx.Commit(ctx); err != nil {
		return result, fmt.Errorf("commit collection import: %w", err)
	}
	result.ImportedCopies = result.MatchedCopies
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
