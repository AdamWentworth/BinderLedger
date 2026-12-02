-- +goose Up
CREATE TABLE collection_imports (
    digest text PRIMARY KEY CHECK (length(digest) = 64),
    imported_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE collection_entries (
    id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    import_digest text NOT NULL REFERENCES collection_imports(digest) ON DELETE CASCADE,
    source_row integer NOT NULL CHECK (source_row > 0),
    folder text NOT NULL CHECK (folder <> ''),
    quantity integer NOT NULL CHECK (quantity > 0),
    card_id text NOT NULL REFERENCES catalog_cards(id),
    set_id text NOT NULL REFERENCES catalog_sets(id),
    edition text NOT NULL,
    finish text NOT NULL,
    language text NOT NULL,
    condition_label text NOT NULL,
    market_condition text CHECK (market_condition IN ('Near Mint', 'Lightly Played')),
    purchase_amount numeric(12, 2) CHECK (purchase_amount >= 0),
    purchased_on date,
    UNIQUE (import_digest, source_row)
);

-- +goose Down
DROP TABLE collection_entries;
DROP TABLE collection_imports;
