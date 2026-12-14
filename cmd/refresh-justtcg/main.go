package main

import (
	"context"
	"errors"
	"flag"
	"fmt"
	"log/slog"
	"net/http"
	"os"
	"slices"
	"strconv"
	"strings"
	"time"

	"github.com/AdamWentworth/BinderLedger/internal/config"
	"github.com/AdamWentworth/BinderLedger/internal/database"
	"github.com/AdamWentworth/BinderLedger/internal/market"
	"github.com/AdamWentworth/BinderLedger/internal/providerquota"
	"github.com/jackc/pgx/v5/pgxpool"
)

const (
	providerName                 = "JustTCG"
	ancientMewCardID             = "curated-wotc-promo-ancient-mew-2000-international"
	defaultBaseURL               = "https://api.justtcg.com/v1"
	defaultDailyRequestBudget    = 28
	maximumDailyRequestBudget    = 95
	defaultDailyRequestReserve   = 5
	defaultMonthlyRequestReserve = 100
	defaultMonthlyRequestLimit   = 1000
	defaultMonthlyResetDay       = 23
	defaultRequestDelay          = 6500 * time.Millisecond
	defaultRefreshHistoryWindow  = "30d"
	minimumRequestDelay          = 6000 * time.Millisecond
	defaultOwnedRefreshDays      = 2
	freeTierBatchSize            = 20
	maximumResponseBytes         = 16 << 20
)

var (
	errRateLimited = errors.New("JustTCG rate limit reached")
	specialCardIDs = []string{
		"pokemon-base-set-shadowless-machamp-holo-rare",
		"pokemon-base-set-machamp-first-edition-holo-rare",
		ancientMewCardID,
	}
)

func main() {
	logger := slog.New(slog.NewJSONHandler(os.Stdout, nil))
	if err := run(context.Background(), logger, os.Args[1:]); err != nil {
		logger.Error("JustTCG refresh failed", "error", err)
		os.Exit(1)
	}
}

func run(ctx context.Context, logger *slog.Logger, args []string) error {
	flags := flag.NewFlagSet("refresh-justtcg", flag.ContinueOnError)
	statusOnly := flags.Bool("status", false, "show production refresh status without calling JustTCG")
	rebuild := flags.Bool("rebuild-market", false, "rebuild market summaries from PostgreSQL without calling JustTCG")
	if err := flags.Parse(args); err != nil {
		return err
	}
	if flags.NArg() != 0 || (*statusOnly && *rebuild) {
		return errors.New("expected at most one of -status or -rebuild-market")
	}
	appConfig, err := config.Load()
	if err != nil {
		return err
	}
	db, err := database.Open(ctx, appConfig.DatabaseURL)
	if err != nil {
		return err
	}
	defer db.Close()

	if *rebuild {
		if _, err := market.RebuildSnapshots(ctx, db, true); err != nil {
			return err
		}
		logger.Info("rebuilt market summaries from stored prices")
		return nil
	}
	if *statusOnly {
		return refresh(ctx, logger, db, true)
	}
	return market.RunPriceImport(ctx, db, func() error {
		return refresh(ctx, logger, db, false)
	})
}

func refresh(ctx context.Context, logger *slog.Logger, db *pgxpool.Pool, statusOnly bool) error {
	apiKey := strings.TrimSpace(os.Getenv("JUSTTCG_API_KEY"))
	if apiKey == "" && !statusOnly {
		return errors.New("JUSTTCG_API_KEY must be set")
	}
	baseURL := strings.TrimRight(valueOrDefault("JUSTTCG_BASE_URL", defaultBaseURL), "/")
	delay, err := durationFromMilliseconds("JUSTTCG_REQUEST_INTERVAL_MS", defaultRequestDelay)
	if err != nil {
		return err
	}
	if delay < minimumRequestDelay {
		return fmt.Errorf(
			"JUSTTCG_REQUEST_INTERVAL_MS must be at least %d",
			minimumRequestDelay.Milliseconds(),
		)
	}
	dailyBudget, err := positiveInteger(
		"JUSTTCG_DAILY_REFRESH_REQUEST_BUDGET",
		defaultDailyRequestBudget,
	)
	if err != nil {
		return err
	}
	if dailyBudget > maximumDailyRequestBudget {
		return fmt.Errorf(
			"JUSTTCG_DAILY_REFRESH_REQUEST_BUDGET must not exceed %d",
			maximumDailyRequestBudget,
		)
	}
	dailyReserve, err := nonnegativeInteger(
		"JUSTTCG_DAILY_REQUEST_RESERVE",
		defaultDailyRequestReserve,
	)
	if err != nil {
		return err
	}
	monthlyReserve, err := nonnegativeInteger(
		"JUSTTCG_MONTHLY_REQUEST_RESERVE",
		defaultMonthlyRequestReserve,
	)
	if err != nil {
		return err
	}
	monthlyLimit, err := positiveInteger(
		"JUSTTCG_MONTHLY_REQUEST_LIMIT",
		defaultMonthlyRequestLimit,
	)
	if err != nil {
		return err
	}
	if monthlyReserve >= monthlyLimit {
		return errors.New("JUSTTCG_MONTHLY_REQUEST_RESERVE must be lower than JUSTTCG_MONTHLY_REQUEST_LIMIT")
	}
	monthlyResetDay, err := positiveInteger(
		"JUSTTCG_MONTHLY_RESET_DAY",
		defaultMonthlyResetDay,
	)
	if err != nil {
		return err
	}
	if monthlyResetDay > 28 {
		return errors.New("JUSTTCG_MONTHLY_RESET_DAY must be between 1 and 28")
	}
	configuredBlockedUntil, err := optionalTimestamp("JUSTTCG_QUOTA_BLOCKED_UNTIL")
	if err != nil {
		return err
	}
	quotaStateFile := valueOrDefault(
		"JUSTTCG_QUOTA_STATE_FILE",
		"data/justtcg-quota.json",
	)
	quotaLedger, err := providerquota.New(providerquota.Config{
		Filename:        quotaStateFile,
		Provider:        providerName,
		MonthlyLimit:    monthlyLimit,
		MonthlyReserve:  monthlyReserve,
		MonthlyResetDay: monthlyResetDay,
		BlockedUntil:    configuredBlockedUntil,
	})
	if err != nil {
		return fmt.Errorf("configure JustTCG quota ledger: %w", err)
	}
	historyWindow, err := priceHistoryWindow(
		"JUSTTCG_REFRESH_HISTORY_DURATION",
		defaultRefreshHistoryWindow,
	)
	if err != nil {
		return err
	}

	ownedRefreshDays, err := positiveInteger("JUSTTCG_OWNED_REFRESH_INTERVAL_DAYS", defaultOwnedRefreshDays)
	if err != nil {
		return err
	}
	now := time.Now().UTC()
	usageDay := now.Format(time.DateOnly)
	requestsUsed, err := dailyRequests(ctx, db, usageDay)
	if err != nil {
		return err
	}
	quotaStatus, err := quotaLedger.Status()
	if err != nil {
		return fmt.Errorf("read JustTCG monthly quota: %w", err)
	}
	requestsAvailable := pacedRefreshRequests(dailyBudget, requestsUsed, quotaStatus.RequestsRemaining, now, quotaStatus.CycleEnd)
	if statusOnly {
		state, err := market.ReadSnapshotState(ctx, db)
		if err != nil {
			return fmt.Errorf("read market snapshot state: %w", err)
		}
		targets, err := dueTargets(ctx, db, 1_000_000, nil)
		if err != nil {
			return err
		}
		ownedTargets := 0
		for _, target := range targets {
			if target.Owned {
				ownedTargets++
			}
		}
		logger.Info(
			"JustTCG production refresh status",
			"market_refresh_pending", state.PendingSince != nil,
			"market_pending_since", state.PendingSince,
			"market_rebuilt_at", state.RebuiltAt,
			"refresh_targets", len(targets),
			"owned_refresh_targets", ownedTargets,
			"owned_refresh_interval_days", ownedRefreshDays,
			"minimum_owned_requests_per_pass", (ownedTargets+freeTierBatchSize-1)/freeTierBatchSize,
			"requests_used_today", requestsUsed,
			"automation_budget", dailyBudget,
			"refresh_requests_available_today", requestsAvailable,
			"minimum_rotation_days_at_daily_cap", estimatedRotationDays(len(targets), dailyBudget),
			"history_duration", historyWindow,
			"cards_per_request", freeTierBatchSize,
			"monthly_request_limit", quotaStatus.RequestLimit,
			"monthly_request_reserve", quotaStatus.RequestReserve,
			"monthly_request_attempts", quotaStatus.RequestAttempts,
			"monthly_requests_remaining", quotaStatus.RequestsRemaining,
			"quota_cycle_ends_at", quotaStatus.CycleEnd,
			"quota_blocked", quotaStatus.Blocked,
			"quota_blocked_until", quotaStatus.BlockedUntil,
		)
		return nil
	}
	if quotaStatus.Blocked {
		logger.Info(
			"JustTCG requests paused by the quota ledger",
			"blocked_until", quotaStatus.BlockedUntil,
			"reason", quotaStatus.BlockReason,
			"monthly_request_attempts", quotaStatus.RequestAttempts,
			"monthly_request_limit", quotaStatus.RequestLimit,
		)
		return nil
	}
	if quotaStatus.RequestsRemaining <= 0 {
		logger.Info(
			"JustTCG local monthly budget exhausted",
			"cycle_ends_at", quotaStatus.CycleEnd,
			"monthly_request_attempts", quotaStatus.RequestAttempts,
			"monthly_request_limit", quotaStatus.RequestLimit,
			"monthly_request_reserve", quotaStatus.RequestReserve,
		)
		return nil
	}
	if requestsAvailable <= 0 {
		logger.Info(
			"JustTCG refresh budget for today already used",
			"requests_used_today", requestsUsed,
			"automation_budget", dailyBudget,
		)
		return nil
	}

	ownedCutoff := dayStart(now).AddDate(0, 0, 1-ownedRefreshDays)
	targets, err := dueTargets(ctx, db, requestsAvailable*freeTierBatchSize, &ownedCutoff)
	if err != nil {
		return err
	}
	if len(targets) == 0 {
		logger.Info("no JustTCG catalog targets are due")
		return nil
	}

	client := &justTCGClient{
		apiKey:        apiKey,
		baseURL:       baseURL,
		httpClient:    &http.Client{Timeout: 45 * time.Second},
		delay:         delay,
		historyWindow: historyWindow,
	}
	total := importStats{}
	requestsMade := 0
	for len(targets) > 0 && requestsMade < requestsAvailable {
		batchSize := min(len(targets), freeTierBatchSize)
		backfillIndex := slices.IndexFunc(targets[:batchSize], func(target refreshTarget) bool {
			return target.NeedsHistoryBackfill
		})
		var lookups []batchLookup
		if backfillIndex >= 0 {
			lookups = []batchLookup{{TCGPlayerID: *targets[backfillIndex].TCGPlayerProductID}}
			targets = slices.Delete(targets, backfillIndex, backfillIndex+1)
		} else {
			lookups = targetLookups(targets[:batchSize])
			targets = targets[batchSize:]
		}

		if _, err := quotaLedger.ReserveRequest(); err != nil {
			if errors.Is(err, providerquota.ErrBlocked) || errors.Is(err, providerquota.ErrExhausted) {
				logger.Info("JustTCG quota stopped the refresh", "reason", err)
				break
			}
			return fmt.Errorf("reserve JustTCG request: %w", err)
		}
		if err := recordRequest(ctx, db, usageDay); err != nil {
			return err
		}
		requestsMade++
		var response batchResponse
		if backfillIndex >= 0 {
			response, err = client.fullHistory(ctx, lookups[0].TCGPlayerID)
		} else {
			response, err = client.batch(ctx, lookups)
		}
		if errors.Is(err, errRateLimited) {
			var rateLimit *providerRateLimitError
			if errors.As(err, &rateLimit) {
				if _, blockErr := quotaLedger.BlockFromProviderResponse(rateLimit.detail, rateLimit.retryAfter); blockErr != nil {
					return fmt.Errorf("record JustTCG provider quota block: %w", blockErr)
				}
			}
			logger.Warn("JustTCG stopped the refresh at its provider rate limit", "error", err)
			break
		}
		if err != nil {
			return err
		}
		if _, err := quotaLedger.ReconcileProviderUsage(response.Metadata.APIRequestsUsed); err != nil {
			return fmt.Errorf("reconcile JustTCG provider usage: %w", err)
		}

		stats, err := saveBatch(ctx, db, lookups, response.Data, time.Now().UTC())
		if err != nil {
			return err
		}
		total.Cards += stats.Cards
		total.Variants += stats.Variants
		total.Observations += stats.Observations
		total.HistoricalObservations += stats.HistoricalObservations
		total.Skipped += stats.Skipped

		logger.Info(
			"saved JustTCG current-price batch",
			"request", requestsMade,
			"requested_cards", len(lookups),
			"returned_cards", len(response.Data),
			"updated_variants", stats.Variants,
			"observations", stats.Observations,
			"historical_observations", stats.HistoricalObservations,
			"skipped_variants", stats.Skipped,
			"provider_monthly_remaining", response.Metadata.APIRequestsRemaining,
			"provider_daily_remaining", response.Metadata.APIDailyRequestsRemaining,
		)

		if quotaReserveReached(response.Metadata, dailyReserve, monthlyReserve) {
			logger.Warn(
				"JustTCG provider reserve reached; stopping safely",
				"monthly_remaining", response.Metadata.APIRequestsRemaining,
				"monthly_reserve", monthlyReserve,
				"daily_remaining", response.Metadata.APIDailyRequestsRemaining,
				"daily_reserve", dailyReserve,
			)
			break
		}
	}

	logger.Info(
		"JustTCG price batches complete",
		"requests", requestsMade,
		"cards", total.Cards,
		"variants", total.Variants,
		"observations", total.Observations,
		"historical_observations", total.HistoricalObservations,
		"skipped_variants", total.Skipped,
		"automation_budget", dailyBudget,
	)
	return nil
}

func durationFromMilliseconds(name string, fallback time.Duration) (time.Duration, error) {
	value := strings.TrimSpace(os.Getenv(name))
	if value == "" {
		return fallback, nil
	}
	milliseconds, err := strconv.Atoi(value)
	if err != nil || milliseconds < 0 {
		return 0, fmt.Errorf("%s must be a nonnegative integer", name)
	}
	return time.Duration(milliseconds) * time.Millisecond, nil
}

func positiveInteger(name string, fallback int) (int, error) {
	value := strings.TrimSpace(os.Getenv(name))
	if value == "" {
		return fallback, nil
	}
	parsed, err := strconv.Atoi(value)
	if err != nil || parsed <= 0 {
		return 0, fmt.Errorf("%s must be a positive integer", name)
	}
	return parsed, nil
}

func nonnegativeInteger(name string, fallback int) (int, error) {
	value := strings.TrimSpace(os.Getenv(name))
	if value == "" {
		return fallback, nil
	}
	parsed, err := strconv.Atoi(value)
	if err != nil || parsed < 0 {
		return 0, fmt.Errorf("%s must be a nonnegative integer", name)
	}
	return parsed, nil
}

func optionalTimestamp(name string) (*time.Time, error) {
	value := strings.TrimSpace(os.Getenv(name))
	if value == "" {
		return nil, nil
	}
	parsed, err := time.Parse(time.RFC3339, value)
	if err != nil {
		return nil, fmt.Errorf("%s must be an RFC3339 timestamp: %w", name, err)
	}
	return &parsed, nil
}

func priceHistoryWindow(name string, fallback string) (string, error) {
	value := strings.TrimSpace(os.Getenv(name))
	if value == "" {
		value = fallback
	}
	allowed := map[string]struct{}{
		"7d": {}, "30d": {}, "90d": {}, "180d": {}, "1y": {},
	}
	if _, ok := allowed[value]; !ok {
		return "", fmt.Errorf("%s must be one of 7d, 30d, 90d, 180d, or 1y", name)
	}
	return value, nil
}

func valueOrDefault(name string, fallback string) string {
	if value := strings.TrimSpace(os.Getenv(name)); value != "" {
		return value
	}
	return fallback
}
