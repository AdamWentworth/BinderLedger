-- +goose Up
-- A pending refresh must survive a worker crash and a change of UTC day.
CREATE TABLE market_snapshot_state (
    singleton boolean PRIMARY KEY DEFAULT true CHECK (singleton),
    pending_since timestamptz,
    rebuilt_at timestamptz
);

INSERT INTO market_snapshot_state (pending_since, rebuilt_at)
SELECT (SELECT min(v.imported_at) FROM catalog_card_variants v
        WHERE v.imported_at > coalesce(last_refresh, '-infinity'::timestamptz)),
       last_refresh
FROM (SELECT max(refreshed_at) AS last_refresh FROM market_snapshot_status) previous;

-- +goose Down
DROP TABLE market_snapshot_state;
