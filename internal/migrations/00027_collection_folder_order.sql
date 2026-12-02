-- +goose Up
ALTER TABLE collection_folders
    ADD COLUMN sort_position bigint CHECK (sort_position > 0);

-- +goose Down
ALTER TABLE collection_folders DROP COLUMN sort_position;
