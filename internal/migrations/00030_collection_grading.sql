-- +goose Up
ALTER TABLE collection_entries
    ADD COLUMN grader text,
    ADD COLUMN grade text,
    ADD CONSTRAINT collection_entries_grading_complete CHECK (
        (grader IS NULL AND grade IS NULL)
        OR (grader IS NOT NULL AND grade IS NOT NULL AND market_condition IS NULL
            AND length(btrim(grader)) BETWEEN 1 AND 24 AND length(btrim(grade)) BETWEEN 1 AND 16)
    );

-- +goose Down
ALTER TABLE collection_entries
    DROP CONSTRAINT collection_entries_grading_complete,
    DROP COLUMN grader,
    DROP COLUMN grade;
