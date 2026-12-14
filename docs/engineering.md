# When a price changes but Daily Movers is empty

[Product tour](../README.md#product-tour) · [Architecture](architecture.md) · [Measurements](#measurements) · [Developer guide](developer-guide.md)

A collector could open a card, see a new price, then switch to **Daily movers**
and find nothing. The catalog and the movers list answered different questions.
One needed the latest price. The other needed two distinct observations of the
same printing and condition, assigned to the right days.

<img src="assets/readme/daily-movers.png" alt="Market shows the set, condition, edition, new price, and both absolute and percentage change for a daily mover" width="358">

## A quote has its own date

The refresh runs independently of the provider's update time. Consider the
[boundary case in the Go tests](../cmd/refresh-justtcg/main_test.go).
All times are UTC and the dollar amounts come from the test.

| Event | Observed price | Correct history |
| --- | ---: | --- |
| Dec 12, 22:31 | $172.87 | Record the earlier quote |
| Dec 13, 22:31 | $183.06 | Record the increase of $10.19 |
| Dec 14, 00:31 | $183.06 | Fetch the same Dec 13 quote |

Writing the last row as a new observation creates an artificial flat day.
The worker uses the provider's update date. If the timestamp is absent or in
the future, it tries the last matching history point before falling back to
the fetch date. A [database migration](../internal/migrations/00031_justtcg_quote_dates.sql)
repairs earlier records. Its [round-trip test](../internal/migrations/quote_dates_test.go)
also checks that the repair preserves sales data.

For the [owned collection](../internal/collection/movements.go), the baseline
is the last available quote on or before the comparison date. A daily view
can carry an older quote forward as unchanged and report that it did so.
A copy with no usable baseline stays outside the comparison. This lets the
interface distinguish **unchanged**, **carried forward** and **unknown**.

## Preserve the value of a single cent

The market overview can aggregate all five raw conditions. For each printing,
[the API](../internal/market/repository.go) chooses one comparison per available
condition before averaging. A one-cent increase in just one of five conditions
averages to $0.002. Rounding that to cents first would count the printing as
flat. The [regression test](../internal/market/repository_test.go) checks that
the printing counts as rising and that equal gains and losses cancel exactly.

A collector still sees which condition moved. An owned copy uses its recorded
condition or a matching grading company and grade. For two copies, a one-cent
increase in their price adds two cents to the folder regardless of the
market-wide average.

## Recover a failed refresh without buying the same data twice

The [Go collector](../cmd/refresh-justtcg/rotation.go) groups duplicate lookup
IDs and batches up to 20 cards. Owned cards become eligible first, by default
after two UTC dates. Older catalog entries use the remaining capacity. A
persistent ledger tracks attempts across restarts and reserves part of the
monthly allowance. Actual coverage depends on the budget and provider data.
[Quota policy and recovery commands](provider-api-policy.md)

Rebuilding every market summary after every batch would repeat expensive work.
Waiting for an entire run to succeed would hide good data whenever a later
request failed. The [snapshot code](../internal/market/snapshots.go) splits
the work into two transactions.

1. Commit each price batch **and a pending marker** together. A crash leaves
   enough information to finish later.
2. Lock that marker, rebuild price quality and market movements, then clear
   the marker in the same transaction. A concurrent writer waits and can
   mark the next rebuild pending.

A run checks for unfinished work before calling the provider and publishes
committed batches even after a subsequent batch fails. Between those commits
the catalog can briefly lead the market overview. Readers see the previous
complete summaries until the new ones commit.

The [PostgreSQL recovery test](../cmd/refresh-justtcg/recovery_test.go)
simulates a stopped worker after a revised $10.02 quote. Both allowed requests
are already spent. It checks the catalog, a two-copy folder, the collection
and market movers, then forces a local rebuild with the API key removed.
The mock provider still has exactly two requests and the ledger is byte-for-byte
unchanged.

## Measurements

**December 14, 2026 · [revision 9a3df86](https://github.com/AdamWentworth/BinderLedger/commit/9a3df8634880b94f6ba37e7b6cfbc1b07eb10b12)**

| Read against a populated database | Rows returned | Median | 95th percentile |
| --- | ---: | ---: | ---: |
| Catalog listings, Near Mint | 24 listings | 521.8 ms | 552.8 ms |
| Daily movements, all raw conditions | 24 movements | 728.6 ms | 849.9 ms |
| Weekly overview, all raw conditions | 62 sets | 851.5 ms | 1,026.5 ms |

One Node.js 24 client on a private LAN sent requests sequentially with a
150 ms pause. Each route had one discarded warm-up and 30 timed reads.
The timer includes the network, server work, body transfer and JSON parsing.
The 95th percentile is the 29th sorted sample. The overview's limit applies to
the leaders, so its set list can be longer.

These are end-to-end reads from one deployment. They exclude UI rendering,
image loading and concurrent traffic. The overview had the highest latency.
Profiling the SQL and in-memory aggregation separately would help locate the
cost before adding another cache.

To repeat the measurement, point `EXPO_PUBLIC_API_URL` in the ignored client
environment file at your own populated BinderLedger API. Run from the root.

```bash
node --env-file=apps/client/.env.local scripts/measure-reads.mjs
```

The [measurement script](../scripts/measure-reads.mjs) prints only routes,
counts and timing statistics. It reads saved data and never invokes the price
collector.

## What CI verified

[GitHub Actions run 49260221977](https://github.com/AdamWentworth/BinderLedger/actions/runs/49260221977)
tested the same revision.

| Check | Result |
| --- | --- |
| TypeScript client | 63 tests in 11 files passed |
| Chromium workflows | 15 Playwright tests passed |
| Python vision | 7 tests passed |
| Go with PostgreSQL 17 | 54.9% statement coverage across `cmd` and `internal` with cross-package instrumentation |
| Database | Applied all 32 migrations to an empty database, rolled back the latest, then reapplied it |

The [scan-to-collection test](../apps/client/e2e/scan-collection.spec.ts)
supplies a candidate, verifies the confirmation step and checks the saved
printing and grade. It exercises the UI contract. Measuring recognition
accuracy still requires a [held-out set of real photographs](card-recognition-pipeline.md).
