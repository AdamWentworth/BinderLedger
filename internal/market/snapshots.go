package market

import (
	"context"
	"errors"
	"fmt"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
)

type SnapshotState struct {
	PendingSince *time.Time
	RebuiltAt    *time.Time
}

func ReadSnapshotState(ctx context.Context, db *pgxpool.Pool) (SnapshotState, error) {
	var state SnapshotState
	err := db.QueryRow(ctx, "SELECT pending_since, rebuilt_at FROM market_snapshot_state").
		Scan(&state.PendingSince, &state.RebuiltAt)
	return state, err
}

// CommitPrices records the need to rebuild in the same transaction as the prices.
func CommitPrices(ctx context.Context, tx pgx.Tx) error {
	if _, err := tx.Exec(ctx, `
		INSERT INTO market_snapshot_state (pending_since) VALUES (clock_timestamp())
		ON CONFLICT (singleton) DO UPDATE
		SET pending_since = coalesce(market_snapshot_state.pending_since, excluded.pending_since)
	`); err != nil {
		return fmt.Errorf("mark market snapshots pending: %w", err)
	}
	return tx.Commit(ctx)
}

// RebuildSnapshots publishes quality, movements and the completion marker together.
// A concurrent import waits on the same row and leaves a new pending marker.
func RebuildSnapshots(ctx context.Context, db *pgxpool.Pool, force bool) (bool, error) {
	var pending bool
	err := pgx.BeginFunc(ctx, db, func(tx pgx.Tx) error {
		if err := tx.QueryRow(ctx, "SELECT pending_since IS NOT NULL FROM market_snapshot_state FOR UPDATE").Scan(&pending); err != nil {
			return fmt.Errorf("lock market snapshot state: %w", err)
		}
		if !force && !pending {
			return nil
		}
		if _, err := tx.Exec(ctx, "SELECT refresh_catalog_price_quality()"); err != nil {
			return fmt.Errorf("refresh catalog price quality: %w", err)
		}
		if _, err := tx.Exec(ctx, "SELECT refresh_market_variant_movements()"); err != nil {
			return fmt.Errorf("refresh market movement snapshots: %w", err)
		}
		_, err := tx.Exec(ctx, "UPDATE market_snapshot_state SET pending_since = NULL, rebuilt_at = clock_timestamp()")
		return err
	})
	return err == nil && (pending || force), err
}

// RunPriceImport repairs interrupted runs before any provider calls, then publishes
// all committed batches even when a later request fails.
func RunPriceImport(ctx context.Context, db *pgxpool.Pool, ingest func() error) error {
	if _, err := RebuildSnapshots(ctx, db, false); err != nil {
		return err
	}
	importErr := ingest()
	_, rebuildErr := RebuildSnapshots(ctx, db, false)
	return errors.Join(importErr, rebuildErr)
}
