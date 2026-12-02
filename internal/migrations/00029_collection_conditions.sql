-- +goose Up
ALTER TABLE collection_entries DROP CONSTRAINT collection_entries_market_condition_check;
ALTER TABLE collection_entries ADD CONSTRAINT collection_entries_market_condition_check
    CHECK (market_condition IN ('Near Mint', 'Lightly Played', 'Moderately Played', 'Heavily Played', 'Damaged'));

-- +goose Down
UPDATE collection_entries
SET condition_label = market_condition, market_condition = NULL
WHERE market_condition NOT IN ('Near Mint', 'Lightly Played');
ALTER TABLE collection_entries DROP CONSTRAINT collection_entries_market_condition_check;
ALTER TABLE collection_entries ADD CONSTRAINT collection_entries_market_condition_check
    CHECK (market_condition IN ('Near Mint', 'Lightly Played'));
