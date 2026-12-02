package collection

import (
	"context"
	"crypto/sha256"
	"fmt"

	"github.com/jackc/pgx/v5"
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
