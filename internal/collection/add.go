package collection

import (
	"context"
	"crypto/sha256"
	"errors"
	"fmt"
	"regexp"

	"github.com/jackc/pgx/v5"
)

var acquisitionRequestID = regexp.MustCompile(`^[a-zA-Z0-9-]{16,80}$`)

type EntryAddition struct {
	EntryEdit
	CardID    string `json:"cardId"`
	SetID     string `json:"setId"`
	RequestID string `json:"requestId"`
}

func (addition EntryAddition) Validate() error {
	if err := addition.EntryEdit.Validate(); err != nil {
		return err
	}
	if addition.Printing == nil || addition.CardID == "" || addition.SetID == "" {
		return ErrUnknownPrinting
	}
	grader, _ := addition.grading()
	if grader != nil && addition.Condition != nil {
		return ErrGradedCondition
	}
	if grader == nil && addition.Condition == nil {
		return ErrInvalidCondition
	}
	if !acquisitionRequestID.MatchString(addition.RequestID) {
		return errors.New("Reload the add-card form and try again.")
	}
	return nil
}

func (repository *Repository) AddEntry(ctx context.Context, addition EntryAddition) (int64, error) {
	tx, err := repository.db.Begin(ctx)
	if err != nil {
		return 0, err
	}
	defer tx.Rollback(ctx)

	// Each addition is a one-row acquisition in the existing import ledger.
	// The request ID gives a retry the same source without merging owned copies.
	digest := fmt.Sprintf("%x", sha256.Sum256([]byte("binderledger:add-entry:"+addition.RequestID)))
	record, err := tx.Exec(ctx, `INSERT INTO collection_imports (digest) VALUES ($1) ON CONFLICT DO NOTHING`, digest)
	if err != nil {
		return 0, err
	}
	var id int64
	if record.RowsAffected() == 0 {
		err := tx.QueryRow(ctx, `SELECT id FROM collection_entries WHERE import_digest = $1 AND source_row = 1`, digest).Scan(&id)
		return id, err
	}

	printing := addition.Printing
	var valid bool
	err = tx.QueryRow(ctx, `
		SELECT EXISTS (
			SELECT 1 FROM catalog_cards card
			WHERE card.id = $1
			  AND (card.set_id = $2 OR EXISTS (
				SELECT 1 FROM catalog_set_printing_memberships membership
				WHERE membership.card_id = card.id AND membership.set_id = $2 AND membership.printing_edition = $3
			  ))
			  AND (
				EXISTS (SELECT 1 FROM catalog_card_variants variant
					WHERE (variant.card_id, variant.edition, variant.finish, variant.language) = (card.id, $3, $4, $5))
				OR EXISTS (SELECT 1 FROM catalog_printing_images image
					WHERE (image.card_id, image.edition, image.finish, image.language) = (card.id, $3, $4, $5)
					  AND image.verified_at IS NOT NULL)
				OR EXISTS (SELECT 1 FROM catalog_valuation_references reference
					WHERE (reference.tcgplayer_product_id, reference.edition, reference.finish, reference.language) =
						  (card.tcgplayer_product_id, $3, $4, $5))
			  )
		)
	`, addition.CardID, addition.SetID, printing.Edition, printing.Finish, printing.Language).Scan(&valid)
	if err != nil {
		return 0, err
	}
	if !valid {
		return 0, ErrUnknownPrinting
	}
	grader, grade := addition.grading()
	err = tx.QueryRow(ctx, `
		INSERT INTO collection_entries
			(import_digest, source_row, folder, quantity, card_id, set_id, edition, finish, language,
			 condition_label, market_condition, grader, grade, purchase_amount, purchased_on)
		SELECT $1, 1, folder.name, $3, $4, $5, $6, $7, $8, coalesce($9, 'Graded'), $9, $10, $11,
			$12::text::numeric, $13::text::date
		FROM collection_folders folder WHERE folder.id = $2
		RETURNING id
	`, digest, addition.FolderID, addition.Quantity, addition.CardID, addition.SetID, printing.Edition, printing.Finish,
		printing.Language, addition.Condition, grader, grade, addition.PurchaseAmount, addition.PurchasedOn).Scan(&id)
	if errors.Is(err, pgx.ErrNoRows) {
		return 0, ErrUnknownFolder
	}
	if err != nil {
		return 0, err
	}
	return id, tx.Commit(ctx)
}
