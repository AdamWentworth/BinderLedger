package collection

import (
	"context"
	"crypto/sha256"
	"errors"
	"fmt"
	"strings"
	"unicode"
	"unicode/utf8"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgconn"
)

var (
	ErrFolderNameTaken   = errors.New("A folder with that name already exists.")
	ErrInvalidFolderName = errors.New("Enter a folder name between 1 and 80 characters.")
)

type Folder struct {
	ID           int64   `json:"id"`
	Name         string  `json:"name"`
	CoverURL     *string `json:"coverUrl"`
	CoverEntryID *int64  `json:"coverEntryId"`
}

type Overview struct {
	Folders []Folder `json:"folders"`
	Entries []Entry  `json:"entries"`
}

func (repository *Repository) CreateFolder(ctx context.Context, name string) (Folder, error) {
	name, err := folderName(name)
	if err != nil {
		return Folder{}, err
	}
	folder := Folder{Name: name}
	err = repository.db.QueryRow(ctx, `
		INSERT INTO collection_folders (name) VALUES ($1)
		ON CONFLICT (name) DO NOTHING
		RETURNING id
	`, name).Scan(&folder.ID)
	if errors.Is(err, pgx.ErrNoRows) {
		return Folder{}, ErrFolderNameTaken
	}
	return folder, err
}

func (repository *Repository) RenameFolder(ctx context.Context, id int64, name string) error {
	name, err := folderName(name)
	if err != nil {
		return err
	}
	tx, err := repository.db.Begin(ctx)
	if err != nil {
		return err
	}
	defer tx.Rollback(ctx)

	// The foreign key cascades the name to contained cards. Let card edits
	// finish before taking the folder row lock so both use the same lock order.
	if _, err := tx.Exec(ctx, `LOCK TABLE collection_entries IN EXCLUSIVE MODE`); err != nil {
		return err
	}
	tag, err := tx.Exec(ctx, `UPDATE collection_folders SET name = $2 WHERE id = $1`, id, name)
	var conflict *pgconn.PgError
	if errors.As(err, &conflict) && conflict.Code == "23505" {
		return ErrFolderNameTaken
	}
	if err != nil {
		return err
	}
	if tag.RowsAffected() == 0 {
		return pgx.ErrNoRows
	}
	return tx.Commit(ctx)
}

func folderName(name string) (string, error) {
	name = strings.TrimSpace(name)
	if name == "" || utf8.RuneCountInString(name) > 80 || strings.ContainsFunc(name, unicode.IsControl) {
		return "", ErrInvalidFolderName
	}
	return name, nil
}

func (repository *Repository) Overview(ctx context.Context) (Overview, error) {
	tx, err := repository.db.BeginTx(ctx, pgx.TxOptions{IsoLevel: pgx.RepeatableRead, AccessMode: pgx.ReadOnly})
	if err != nil {
		return Overview{}, err
	}
	defer tx.Rollback(ctx)

	rows, err := tx.Query(ctx, `
		SELECT id, name, cover_digest, cover_entry_id
		FROM collection_folders
		ORDER BY sort_position NULLS LAST, lower(name), name
	`)
	if err != nil {
		return Overview{}, fmt.Errorf("list collection folders: %w", err)
	}
	folders, err := pgx.CollectRows(rows, func(row pgx.CollectableRow) (Folder, error) {
		var folder Folder
		var digest *string
		if err := row.Scan(&folder.ID, &folder.Name, &digest, &folder.CoverEntryID); err != nil {
			return Folder{}, err
		}
		if digest != nil {
			url := fmt.Sprintf("/api/collection/folders/%d/cover?v=%s", folder.ID, *digest)
			folder.CoverURL = &url
		}
		return folder, nil
	})
	if err != nil {
		return Overview{}, fmt.Errorf("read collection folders: %w", err)
	}

	entries, err := listEntries(ctx, tx)
	if err != nil {
		return Overview{}, err
	}
	if err := tx.Commit(ctx); err != nil {
		return Overview{}, err
	}
	return Overview{Folders: folders, Entries: entries}, nil
}

func (repository *Repository) FolderCover(ctx context.Context, id int64) (data []byte, contentType string, err error) {
	err = repository.db.QueryRow(ctx, `
		SELECT cover_image, cover_content_type
		FROM collection_folders
		WHERE id = $1 AND cover_image IS NOT NULL
	`, id).Scan(&data, &contentType)
	return data, contentType, err
}

func (repository *Repository) SetFolderCover(ctx context.Context, id int64, data []byte, contentType string) (bool, error) {
	var digest *string
	if data != nil {
		value := fmt.Sprintf("%x", sha256.Sum256(data))
		digest = &value
	}
	tag, err := repository.db.Exec(ctx, `
		UPDATE collection_folders
		SET cover_image = $2, cover_content_type = nullif($3, ''), cover_digest = $4, cover_entry_id = NULL
		WHERE id = $1
	`, id, data, contentType, digest)
	return tag.RowsAffected() != 0, err
}

func (repository *Repository) NominateCover(ctx context.Context, folderID, entryID int64) (bool, error) {
	tag, err := repository.db.Exec(ctx, `
		WITH owned AS MATERIALIZED (
			SELECT id, folder FROM collection_entries WHERE id = $2 FOR UPDATE
		)
		UPDATE collection_folders folder
		SET cover_entry_id = entry.id, cover_image = NULL, cover_content_type = NULL, cover_digest = NULL
		FROM owned entry
		WHERE folder.id = $1 AND entry.folder = folder.name
	`, folderID, entryID)
	return tag.RowsAffected() != 0, err
}

func (repository *Repository) ReorderFolders(ctx context.Context, ids []int64) (bool, error) {
	tag, err := repository.db.Exec(ctx, `
		UPDATE collection_folders folder
		SET sort_position = requested.sort_position
		FROM unnest($1::bigint[]) WITH ORDINALITY AS requested(id, sort_position)
		WHERE folder.id = requested.id
		  AND (SELECT count(*) FROM collection_folders) = cardinality($1::bigint[])
		  AND (SELECT count(*) FROM collection_folders WHERE id = ANY($1::bigint[])) = cardinality($1::bigint[])
	`, ids)
	return tag.RowsAffected() == int64(len(ids)), err
}
