-- +goose Up
CREATE TABLE collection_folders (
    id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    name text NOT NULL UNIQUE CHECK (length(btrim(name)) > 0),
    cover_image bytea,
    cover_content_type text CHECK (cover_content_type IN ('image/jpeg', 'image/png')),
    cover_digest text CHECK (length(cover_digest) = 64),
    CONSTRAINT collection_folder_cover_complete CHECK (
        (cover_image IS NULL AND cover_content_type IS NULL AND cover_digest IS NULL)
        OR (cover_image IS NOT NULL AND cover_content_type IS NOT NULL AND cover_digest IS NOT NULL)
    )
);

INSERT INTO collection_folders (name)
SELECT DISTINCT folder FROM collection_entries;

ALTER TABLE collection_entries
    ADD CONSTRAINT collection_entries_folder_fk
    FOREIGN KEY (folder) REFERENCES collection_folders(name) ON UPDATE CASCADE;

-- +goose Down
ALTER TABLE collection_entries DROP CONSTRAINT collection_entries_folder_fk;
DROP TABLE collection_folders;
