-- +goose Up
-- The refresh worker used to append the current price on the fetch day,
-- even when JustTCG dated the quote earlier. Keep the exact rows for rollback.
CREATE TABLE justtcg_fetch_day_archive AS
SELECT o.variant_id, o.observed_on, o.price, o.imported_at,
       CASE WHEN prior.observed_on IS NULL OR prior.observed_on < (v.source_updated_at AT TIME ZONE 'UTC')::date
            THEN (v.source_updated_at AT TIME ZONE 'UTC')::date END AS inserted_on
FROM catalog_card_variants v
JOIN price_observations o
  ON o.variant_id = v.id
 AND o.observed_on = (v.imported_at AT TIME ZONE 'UTC')::date
 AND o.imported_at = v.imported_at
 AND o.price = v.current_price
LEFT JOIN LATERAL (
    SELECT observed_on, price
    FROM price_observations
    WHERE variant_id = v.id AND observed_on < o.observed_on
    ORDER BY observed_on DESC LIMIT 1
) prior ON true
WHERE v.source_provider = 'JustTCG' AND o.source_provider = 'JustTCG'
  AND o.low_price IS NULL AND o.high_price IS NULL AND o.sale_count IS NULL
  AND (v.source_updated_at AT TIME ZONE 'UTC')::date < o.observed_on
  AND (prior.price = o.price OR prior.observed_on IS NULL
       OR prior.observed_on < (v.source_updated_at AT TIME ZONE 'UTC')::date);

-- If history didn't include the quote, retain it on its actual date.
INSERT INTO price_observations (variant_id, observed_on, price, imported_at, source_provider)
SELECT variant_id, inserted_on, price, imported_at, 'JustTCG'
FROM justtcg_fetch_day_archive WHERE inserted_on IS NOT NULL;

DELETE FROM price_observations o
USING justtcg_fetch_day_archive a
WHERE o.variant_id = a.variant_id AND o.observed_on = a.observed_on
  AND o.imported_at = a.imported_at AND o.price = a.price AND o.source_provider = 'JustTCG';

SELECT refresh_market_variant_movements();

-- +goose Down
-- Leave later imports and any subsequently enriched observations intact.
DELETE FROM price_observations o
USING justtcg_fetch_day_archive a
WHERE o.variant_id = a.variant_id AND o.observed_on = a.inserted_on
  AND o.imported_at = a.imported_at AND o.price = a.price AND o.source_provider = 'JustTCG'
  AND o.low_price IS NULL AND o.high_price IS NULL AND o.sale_count IS NULL;

INSERT INTO price_observations (variant_id, observed_on, price, imported_at, source_provider)
SELECT a.variant_id, a.observed_on, a.price, a.imported_at, 'JustTCG'
FROM justtcg_fetch_day_archive a JOIN catalog_card_variants v ON v.id = a.variant_id
ON CONFLICT (variant_id, observed_on) DO NOTHING;

DROP TABLE justtcg_fetch_day_archive;
SELECT refresh_market_variant_movements();
