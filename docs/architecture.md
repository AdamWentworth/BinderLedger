# BinderLedger Architecture

## Shape

BinderLedger is a universal application for cataloging and valuing legacy
trading cards. Its first scope is English Pokémon cards from the Wizards of the
Coast era through the EX era, before Diamond and Pearl.

- `apps/client`: Expo and React Native application for web, iOS, and Android
- `cmd/api`: Go JSON API
- `cmd/migrate`: embedded PostgreSQL migrations
- `services/vision`: Python/OpenCV/Tesseract image recognition worker
- `cmd/refresh-justtcg`: scheduled price and history updates for catalog cards
- `cmd/import-justtcg`: offline importer for archived set files
- PostgreSQL: cards, print variants, conditions, watchlists, and observations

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

The first personal feature is a local default watchlist. It stores exact card
printings and set editions rather than condition-specific variants, so the same
saved item follows the user's NM, LP, MP, HP, or Damaged market preference. The
watchlist overview composes these identities with existing catalog quality
rules and market history. Future account work will add ownership and named
lists without changing the saved-item identities.

## Data Collection

PostgreSQL holds the catalog and daily observations. HomeOps schedules one Go
worker to refresh known cards and fetch recent price history from JustTCG.
The worker prioritizes owned cards and uses the remaining budget for the
least recently refreshed catalog cards. It checks the persistent quota ledger
and the provider's reported usage before continuing.

Automatic set discovery and expansion are retired. The offline Go importer
can still read saved set files. Restore the database and the existing quota
ledger together when recovering a deployment.

After an import or current-price refresh, PostgreSQL atomically rebuilds compact
market-movement snapshots for each supported period and condition. Market
overview requests aggregate these snapshots instead of repeatedly scanning the
full observation history; detailed card charts continue to read their exact
daily observations on demand.

## Deployment Posture

Production uses a dedicated PostgreSQL service controlled by the private
HomeOps repository. Storage locations are configured on the deployment host.
The optional root Compose file provides an isolated development database for
explicit backend work. The primary development machine normally runs only Expo
and targets the private-LAN production API.

The API, vision worker, and static Expo web export run as hardened containers.
Systemd timers launch the price refresh and backups. GitHub-hosted CI
builds and scans immutable SHA-tagged GHCR images, then dispatches the approved
full commit SHA to private HomeOps. HomeOps validates current `main`, verifies
the embedded image revisions, resolves immutable digests, and schedules its
private production runner to apply migrations and complete health checks before
recording the deployment.

Metro runs only on the primary frontend development machine, where hot reload
serves both the browser and the BinderLedger native development client.
Production serves the static web export through nginx and never runs Metro.
