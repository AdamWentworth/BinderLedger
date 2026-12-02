package collection

import (
	"context"
	"errors"
	"fmt"
	"math"
	"strings"
	"time"

	"github.com/jackc/pgx/v5"
)

var (
	ErrUnknownFolder    = errors.New("Choose an existing collection folder.")
	ErrUnknownPrinting  = errors.New("Choose a catalog printing for this card.")
	ErrGradedCondition  = errors.New("Clear the grader and grade before setting a raw-card condition.")
	ErrInvalidCondition = errors.New("Choose Near Mint, Lightly Played, Moderately Played, Heavily Played, or Damaged.")
)

type Printing struct {
	Edition  string `json:"edition"`
	Finish   string `json:"finish"`
	Language string `json:"language"`
}

type EntryEdit struct {
	FolderID       int64     `json:"folderId"`
	Quantity       int       `json:"quantity"`
	Condition      *string   `json:"condition"`
	Grader         *string   `json:"grader,omitempty"`
	Grade          *string   `json:"grade,omitempty"`
	PurchaseAmount *string   `json:"purchaseAmount"`
	PurchasedOn    *string   `json:"purchasedOn"`
	Printing       *Printing `json:"printing,omitempty"`
}

func (edit EntryEdit) Validate() error {
	if edit.FolderID <= 0 {
		return ErrUnknownFolder
	}
	if edit.Quantity < 1 || edit.Quantity > math.MaxInt32 {
		return errors.New("Enter a whole quantity between 1 and 2,147,483,647.")
	}
	if edit.Condition != nil && pricedCondition(*edit.Condition) == "" {
		return ErrInvalidCondition
	}
	if (edit.Grader == nil) != (edit.Grade == nil) {
		return errors.New("Enter both the grading company and grade.")
	}
	if edit.Grader != nil {
		grader, grade := strings.ToUpper(strings.TrimSpace(*edit.Grader)), strings.TrimSpace(*edit.Grade)
		if (grader == "") != (grade == "") || len(grader) > 24 || len(grade) > 16 ||
			strings.ContainsRune(grader, 0) || strings.ContainsRune(grade, 0) {
			return errors.New("Enter both the grading company and grade, or clear both fields.")
		}
	}
	if edit.PurchaseAmount != nil && !purchaseAmountPattern.MatchString(*edit.PurchaseAmount) {
		return errors.New("Enter a nonnegative purchase price with up to two decimal places.")
	}
	if edit.PurchasedOn != nil {
		if date, err := time.Parse(time.DateOnly, *edit.PurchasedOn); err != nil || date.Year() == 0 {
			return errors.New("Enter a valid purchase date as YYYY-MM-DD.")
		}
	}
	return nil
}

func (edit EntryEdit) grading() (grader, grade *string) {
	if edit.Grader == nil || edit.Grade == nil {
		return nil, nil
	}
	company := strings.ToUpper(strings.TrimSpace(*edit.Grader))
	if company == "" {
		return nil, nil
	}
	score := strings.TrimSpace(*edit.Grade)
	return &company, &score
}

// Shared listings can belong to another set only for a cataloged printing edition.
const entryPrintingSource = `
	FROM collection_entries entry
	JOIN catalog_cards card ON card.id = entry.card_id
	JOIN catalog_card_variants variant ON variant.card_id = card.id
	WHERE entry.id = $1 AND (entry.set_id = card.set_id OR EXISTS (
		SELECT 1 FROM catalog_set_printing_memberships membership
		WHERE membership.set_id = entry.set_id AND membership.card_id = card.id
		  AND membership.printing_edition = variant.edition
	))`

func (repository *Repository) EntryPrintings(ctx context.Context, id int64) ([]Printing, error) {
	rows, err := repository.db.Query(ctx, `
		SELECT DISTINCT variant.edition, variant.finish, variant.language `+entryPrintingSource+`
		ORDER BY variant.edition, variant.finish, variant.language
	`, id)
	if err != nil {
		return nil, err
	}
	return pgx.CollectRows(rows, pgx.RowToStructByPos[Printing])
}

func (repository *Repository) UpdateEntry(ctx context.Context, id int64, edit EntryEdit) error {
	tx, err := repository.db.Begin(ctx)
	if err != nil {
		return err
	}
	defer tx.Rollback(ctx)

	var oldFolder, newFolder string
	var printing Printing
	var grader, grade *string
	if err := tx.QueryRow(ctx, `
		SELECT folder, edition, finish, language, grader, grade FROM collection_entries WHERE id = $1 FOR UPDATE
	`, id).Scan(&oldFolder, &printing.Edition, &printing.Finish, &printing.Language, &grader, &grade); err != nil {
		return err
	}
	if edit.Grader != nil && edit.Grade != nil {
		grader, grade = edit.grading()
	}
	if grader != nil && edit.Condition != nil {
		return ErrGradedCondition
	}
	if err := tx.QueryRow(ctx, `SELECT name FROM collection_folders WHERE id = $1`, edit.FolderID).
		Scan(&newFolder); errors.Is(err, pgx.ErrNoRows) {
		return ErrUnknownFolder
	} else if err != nil {
		return err
	}
	if edit.Printing != nil && *edit.Printing != printing {
		var exists bool
		if err := tx.QueryRow(ctx, `SELECT EXISTS (SELECT 1 `+entryPrintingSource+`
			AND variant.edition = $2 AND variant.finish = $3 AND variant.language = $4)
		`, id, edit.Printing.Edition, edit.Printing.Finish, edit.Printing.Language).Scan(&exists); err != nil {
			return err
		}
		if !exists {
			return ErrUnknownPrinting
		}
		printing = *edit.Printing
	}
	if _, err := tx.Exec(ctx, `
		UPDATE collection_entries
		SET folder = $2, quantity = $3, condition_label = coalesce($4, condition_label),
		    market_condition = CASE WHEN $10::text IS NULL THEN coalesce($4, market_condition) END,
		    purchase_amount = $5::text::numeric, purchased_on = $6::text::date,
		    edition = $7, finish = $8, language = $9, grader = $10, grade = $11
		WHERE id = $1
	`, id, newFolder, edit.Quantity, edit.Condition, edit.PurchaseAmount,
		edit.PurchasedOn, printing.Edition, printing.Finish, printing.Language, grader, grade); err != nil {
		return fmt.Errorf("update collection entry: %w", err)
	}
	if oldFolder != newFolder {
		if _, err := tx.Exec(ctx, `
			UPDATE collection_folders SET cover_entry_id = NULL WHERE name = $1 AND cover_entry_id = $2
		`, oldFolder, id); err != nil {
			return fmt.Errorf("clear moved collection cover: %w", err)
		}
	}
	return tx.Commit(ctx)
}

func (repository *Repository) SetEntryCondition(ctx context.Context, id int64, condition string) error {
	if pricedCondition(condition) == "" {
		return ErrInvalidCondition
	}
	var grader *string
	err := repository.db.QueryRow(ctx, `
		WITH entry AS MATERIALIZED (
			SELECT id, grader FROM collection_entries WHERE id = $1 FOR UPDATE
		), updated AS (
			UPDATE collection_entries card SET market_condition = $2, condition_label = $2
			FROM entry WHERE card.id = entry.id AND entry.grader IS NULL
		)
		SELECT grader FROM entry
	`, id, condition).Scan(&grader)
	if err != nil {
		return err
	}
	if grader != nil {
		return ErrGradedCondition
	}
	return nil
}

func (repository *Repository) MoveEntries(ctx context.Context, ids []int64, folderID int64) error {
	tx, err := repository.db.Begin(ctx)
	if err != nil {
		return err
	}
	defer tx.Rollback(ctx)

	var found int
	if err := tx.QueryRow(ctx, `
		SELECT count(*) FROM (
			SELECT id FROM collection_entries WHERE id = ANY($1) ORDER BY id FOR UPDATE
		) entries
	`, ids).Scan(&found); err != nil {
		return err
	}
	if found != len(ids) {
		return pgx.ErrNoRows
	}
	var name string
	err = tx.QueryRow(ctx, `SELECT name FROM collection_folders WHERE id = $1 FOR KEY SHARE`, folderID).Scan(&name)
	if errors.Is(err, pgx.ErrNoRows) {
		return ErrUnknownFolder
	}
	if err != nil {
		return err
	}
	if _, err := tx.Exec(ctx, `
		UPDATE collection_entries SET folder = $2 WHERE id = ANY($1) AND folder <> $2
	`, ids, name); err != nil {
		return err
	}
	if _, err := tx.Exec(ctx, `
		UPDATE collection_folders SET cover_entry_id = NULL
		WHERE id <> $2 AND cover_entry_id = ANY($1)
	`, ids, folderID); err != nil {
		return err
	}
	return tx.Commit(ctx)
}

func pricedCondition(condition string) string {
	switch condition {
	case "Near Mint", "Lightly Played", "Moderately Played", "Heavily Played", "Damaged":
		return condition
	default:
		return ""
	}
}
