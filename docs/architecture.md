# BinderLedger Architecture

[Product tour](../README.md#product-tour) · [Case study](engineering.md) · [Developer guide](developer-guide.md)

![Client, API, database, collector and recognition worker](assets/readme/architecture.svg)

## Components

BinderLedger tracks English Pokémon cards from early Wizards of the Coast
sets through selected Diamond & Pearl releases. The deployed catalog is
curated. A new installation starts with an empty database.

- `apps/client`: Expo and React Native application for web, iOS, and Android
- `cmd/api`: Go JSON API
- `cmd/migrate`: embedded PostgreSQL migrations
- `services/vision`: Python/OpenCV/Tesseract image recognition worker
- `cmd/refresh-justtcg`: scheduled price and history updates for catalog cards
- `cmd/import-justtcg`: offline importer for archived set files
- PostgreSQL: cards, print variants, owned copies, folders, watchlists, scans and observations

## Boundaries

The Expo client owns presentation, device capabilities, local interaction
state, and API caching. The Go API owns catalog rules, portfolio calculations,
data-ingestion orchestration, and stable JSON contracts. PostgreSQL is the
source of truth.

The current private-LAN MVP has no authentication or account boundary.
Authentication and authorization become API responsibilities before any
external or multi-user deployment.

The vision worker receives queued scan images through PostgreSQL-backed jobs
and returns ranked candidates with confidence and evidence. It does not own
user catalogs or prices. Recognition results remain suggestions that a user
confirms or edits.

## What identifies a card?

- **Catalog** groups printings by card, edition, finish and language. A raw
  price history belongs to a specific condition of that printing.
- **Collection** adds ownership details such as quantity and folder. A copy
  can have a raw condition or a grader and grade. Collection value uses the
  matching price when available. Folder covers and order persist in the database.
- **Watchlist** saves a printing or set edition. The same item follows the
  collector's selected market condition without duplicating the saved entry.

See the [collection implementation](../internal/collection) and the
[owned market tests](../internal/httpapi/owned_market_integration_test.go).

## Data Collection

PostgreSQL holds the catalog and daily observations. HomeOps schedules one Go
worker to refresh known cards and fetch recent price history from JustTCG.
The worker prioritizes owned cards and uses the remaining budget for the
least recently refreshed catalog cards. It checks the persistent quota ledger
and the provider's reported usage before continuing.

Automatic set discovery and expansion are retired. The offline Go importer
can still read saved set files. Restore the database and the existing quota
ledger together when recovering a deployment.

Each batch commits a pending marker alongside its prices. After ingestion,
PostgreSQL publishes quality checks and market movement snapshots together.
The next run can finish an interrupted rebuild using stored observations.
Overviews aggregate snapshots. Card charts read the daily observations on demand.
The [case study](engineering.md) covers quote dates, rounding and recovery.

Set history uses the last recorded price for each matching printing and
condition on or before each day. The chart starts once every card with
history has a price and ends on the latest observation. Cards without any
history are excluded from the entire comparison. The chart shows how many
cards it covers and marks days that use older prices as estimates. Both
the chart and watchlist label a change as estimated if either endpoint
uses an older price. These calculations leave stored quotes and current
valuations unchanged.

## Deployment Posture

Production uses a dedicated PostgreSQL service controlled by the private
HomeOps repository. Storage locations are configured on the deployment host.
The optional root Compose file provides an isolated development database for
explicit backend work. The primary development machine normally runs only Expo
and targets the private-LAN production API.

The API, vision worker, and static Expo web export run as hardened containers.
Systemd timers launch the price refresh and backups. GitHub-hosted CI
builds and scans SHA-tagged GHCR images. An operator or configured dispatch
passes the approved commit SHA to private HomeOps. HomeOps checks `main`, verifies
the embedded image revisions, resolves immutable digests, and schedules its
private production runner to apply migrations and complete health checks before
recording the deployment.

Metro runs only on the primary frontend development machine, where hot reload
serves both the browser and the BinderLedger native development client.
Production serves the static web export through nginx and never runs Metro.
