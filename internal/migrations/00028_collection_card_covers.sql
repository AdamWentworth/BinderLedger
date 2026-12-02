-- +goose Up
ALTER TABLE collection_folders
    ADD COLUMN cover_entry_id bigint REFERENCES collection_entries(id) ON DELETE SET NULL,
    ADD CONSTRAINT collection_folders_one_cover CHECK (cover_entry_id IS NULL OR cover_image IS NULL);

-- +goose Down
ALTER TABLE collection_folders DROP CONSTRAINT collection_folders_one_cover;
ALTER TABLE collection_folders DROP COLUMN cover_entry_id;
