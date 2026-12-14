# Developer guide

[Overview](../README.md) · [Client setup](#frontend-development) · [Tests](#verification) · [Full stack](#optional-isolated-full-stack) · [API](#api-surface) · [Import](#my-collection) · [Deployment](#production-and-cicd)

Run commands from the repository root unless a section changes directories.
Use an isolated database for development that writes data. The API assumes a
trusted network and has no authentication.

## Technology Stack

<!-- markdownlint-disable MD013 -->

| Layer | Technology | Responsibility |
| --- | --- | --- |
| Client | Expo 57, React Native 0.86, React 19, TypeScript | Web, iOS, Android, camera capture, interaction state |
| Navigation and data | Expo Router, TanStack Query | Typed routes, API caching, loading and mutation state |
| API | Go 1.26, `net/http`, pgx | Catalog rules, market views, watchlists, scans, JSON contracts |
| Database | PostgreSQL 17 | Catalog, printings, observations, watchlists, scans |
| Vision | Python, OpenCV, Tesseract | Perspective correction, feature matching, OCR, candidate ranking |
| Pricing | Go workers | Offline imports, scheduled price refreshes, quota tracking, market summaries |
| Delivery | Docker Compose, GitHub Actions, systemd | Verification, CI image builds, migrations, timers, backups |

<!-- markdownlint-enable MD013 -->

## Repository Layout

```text
apps/client/                 Expo + React Native universal client
cmd/api/                     Go JSON API
cmd/migrate/                 Embedded PostgreSQL migration command
cmd/import-justtcg/          Idempotent catalog and history importer
cmd/import-collection/       Private CSV preview and owned-card import
cmd/refresh-justtcg/         Rotating current-price refresh worker
cmd/backfill-pkmnprices/     Controlled API fallback worker
internal/                    API, catalog, market, scan, and DB packages
services/vision/             OpenCV/Tesseract recognition worker
docs/                        Architecture, policy, and workflow notes
```

Credentials, raw provider responses, downloaded media, scans, caches, database
dumps, and production metadata are intentionally excluded from Git.

---

## Frontend Development

Frontend work needs no local Docker stack. Run Metro locally and point it at an
API available on your trusted network.

### Prerequisites

- Git and access to a BinderLedger API
- Node.js 24 LTS
- npm
- The BinderLedger Android development client on a phone connected to the same
  trusted network for device testing only

### Install and Configure

```bash
git clone git@github.com:AdamWentworth/BinderLedger.git
cd BinderLedger/apps/client
npm ci
```

Create the ignored `apps/client/.env.local` with your API origin.

```dotenv
EXPO_PUBLIC_API_URL=http://<trusted-api-host>:4000
```

### Run Web and the Native Development Client

```bash
npx expo start --lan --port 8082
```

One Metro process serves both targets.

- Press `w` or open `http://localhost:8082` for the web app.
- Open the installed BinderLedger development client and select the LAN server,
  or scan Metro's development-client QR code.
- Native builds call `EXPO_PUBLIC_API_URL` directly.
- Web requests remain same-origin and use the Metro development proxy.

The live card-outline detector uses custom native camera and OpenCV modules, so
it requires a development build. Build an Android development APK with EAS.

```bash
npx eas-cli@latest build --platform android --profile development
```

### Checkpoint Testing on Android

The `preview` profile creates a standalone internal APK. It embeds the current
frontend, targets the trusted production API through the EAS `preview`
environment, and does not require Metro or a development workstation after
installation. Its Android build explicitly permits the trusted LAN's current
HTTP API. Keep the build on that network.

```bash
npx eas-cli@latest build --platform android --profile preview
```

After a successful Ubuntu deployment, the private HomeOps workflow publishes
the Android frontend from the same commit to the Expo `preview` channel when
its runtime fingerprint matches the signed preview APK registered in HomeOps. To
publish a compatible checkpoint manually, run the following command.

```bash
npx eas-cli@latest update --platform android --channel preview --environment preview --message "Describe the checkpoint"
```

The app downloads a compatible update after launch and applies it on a later
cold start. A changed Android runtime fingerprint requires a new preview APK.
Increase the Android `versionCode` for each replacement APK.

> [!WARNING]
> When the configured API is production, collection edits, watchlist changes,
> scan uploads, and confirmations change production data. Use an isolated stack for backend,
> schema, authentication, or destructive workflow development.

See [the development handoff](development-handoff.md) for the complete
machine boundary.

---

## Verification

Run the complete repository check on Linux, macOS, or WSL.

```bash
make verify
```

Use the standalone client check to verify the frontend separately.

```bash
cd apps/client
npx playwright install chromium # one-time browser setup
npm run verify
```

### Individual client checks

```bash
cd apps/client
npm test
npm run typecheck
npm run lint
npm audit --omit=dev --audit-level=high
npm run doctor
npm run export:web
npm run test:e2e
```

Portfolio screenshots and walkthrough videos can be regenerated with
`npm run capture:demo:media`. See
[the showcase-media guide](showcase-media.md) for the read-only workflow
and Phlosion-compatible output layout.

### Backend and worker checks

```bash
go test ./cmd/... ./internal/...
go vet ./cmd/... ./internal/...
test -z "$(gofmt -l cmd internal)"
go run golang.org/x/vuln/cmd/govulncheck@v1.7.0 ./...
```

For database tests, set `BINDERLEDGER_INTEGRATION_DATABASE_URL` to a disposable,
migrated PostgreSQL database with permission to create schemas. The refresh
and import tests use local fixtures and a mock price provider. To measure Go
coverage including database and cross-package calls, run

```bash
go test ./cmd/... ./internal/... -count=1 -coverpkg=./cmd/...,./internal/... -coverprofile=combined.out
go tool cover -func=combined.out
```

GitHub Actions repeats these checks, builds every production image as a
deployment smoke test, scans it for high and critical vulnerabilities, and
publishes CycloneDX software bills of materials for the CI-approved image set.

---

## Optional Isolated Full Stack

Backend work should use an isolated development database. See the
[native Windows workflow](development-handoff.md#native-windows-development)
for local PostgreSQL, catalog refresh, and web development. The Compose setup
below also supports running the vision worker.

```bash
cp .env.example .env
docker compose up -d postgres
go run ./cmd/migrate
# Optional, when restoring archived set files into an empty catalog
go run ./cmd/import-justtcg -dir /path/to/archived/collections
docker compose up -d --build vision
go run ./cmd/api
```

| Service | Development endpoint |
| --- | --- |
| PostgreSQL | `127.0.0.1:55432` |
| Go API | `127.0.0.1:4001` |
| Expo / Metro | `8082` |
| Static web preview | `8083` |

---

## API Surface

<!-- markdownlint-disable MD013 -->

| Area | Routes |
| --- | --- |
| Health | `GET /api/health` |
| My Collection | `GET /api/collection`, `GET /api/collection/value-movements`, `POST /api/collection/entries`, `PATCH /api/collection/entries/{entryID}`, pricing and printing choices under `/api/collection/entries/{entryID}`, folder order and cover routes under `/api/collection/folders` |
| Catalog | `GET /api/catalog/sets`, `GET /api/catalog/cards`, `GET /api/catalog/listings` |
| Set pricing | `GET /api/catalog/sets/{setID}/pricing` |
| Images | `GET /api/catalog/images/{filename}` |
| Market | `GET /api/market/overview`, `GET /api/market/movements`, `GET /api/market/owned-movements`, `GET /api/market/variants/{variantID}/history`, `GET /api/market/owned-entries/{entryID}/graded-history` |
| Watchlists | overview, membership, card, and set routes under `/api/watchlists/{watchlistID}` |
| Scans | create, retrieve, and confirm routes under `/api/scans` |

<!-- markdownlint-enable MD013 -->

See the [Go router](../internal/httpapi/router.go) for every route.
Market periods are `1d`, `1w`, `1m`, `1y`, and `all`. Each price observation
belongs to one variant. The all-conditions market overview averages available
raw conditions per printing for its summary and set rankings. Individual movers
retain their condition.

---

## My Collection

My Collection opens on artwork banners with card counts and folder totals.
Open **All my cards** or a folder for an image gallery with set symbols,
quantities, and market prices per card. Search, sort, or filter by condition.
Open a card to compare catalog prices by condition and available grades for
its exact printing. Choose **Edit card** to change its folder, raw condition
or slab grade, quantity, catalog printing, or purchase details. In a folder,
you can also use a card's artwork as the cover.
The folder cover control also accepts an uploaded image. Drag the handle in a
folder’s upper-right corner, then use **Save order** to keep the arrangement. Collection values use
condition-specific prices or benchmarks for the exact grading company and grade
where they are available in BinderLedger's catalog.
Returns compare priced cards with recorded positive purchase costs using USD.

Against a migrated development database with catalog data, preview an export
before importing its matched cards.

```bash
go run ./cmd/import-collection -csv "/path/to/collection.csv"
go run ./cmd/import-collection -csv "/path/to/collection.csv" -apply-copies <matched-copy-count>
```

The default preview is read-only. Applying requires the preview's exact matched
copy count. It creates all folder names from the export and adds the cards
that resolve to a unique catalog printing. Reapplying the same file preserves
custom covers and avoids duplicate copies. Keep personal exports outside Git.

## Catalog and Pricing Data

BinderLedger normalizes approved provider responses into stable set, card,
printing, variant, and daily observation records. The scheduled Go worker refreshes known
cards, prioritizing the collection and using remaining requests for older
catalog prices. The offline Go importer can still read archived JustTCG set
files. Restore the existing catalog from a database backup on a new host.

The repository contains integration code and schemas, but not raw provider
payloads, private valuation ladders, downloaded card imagery, or credentials.
Review [the provider API policy](provider-api-policy.md) before adding a
source, increasing a schedule, or changing distribution plans.

---

## Recognition Workflow

1. The client uploads a required front image and optional back image.
2. The API stores private originals and records dimensions and checksums.
3. The vision worker corrects perspective and combines features with OCR.
4. Up to three verified exact-printing candidates are returned.
5. The user confirms or rejects the result.

Collectors enter condition and grade manually. See [the recognition pipeline](card-recognition-pipeline.md).

---

## Production and CI/CD

Production is a private-network Docker Compose deployment with a deliberately
small trust surface.

1. Pushes to `main` run GitHub-hosted CI.
2. CI builds and scans three private GHCR images for core, vision, and web.
3. An operator passes the approved full commit SHA to the private HomeOps
   workflow. Automated dispatch is optional and requires both the repository
   variable `HOMEOPS_AUTO_DEPLOY=true` and a configured dispatch token.
4. HomeOps validates current `main`, verifies every image revision, resolves
   immutable digests, and schedules its private production runner.
5. The runner validates private Compose controls, runs migrations, and recreates
   services.
6. API, web, vision, and container smoke checks must pass before the deployment
   is recorded.

The production host compiles no application images. GHCR packages are private
deployment artifacts rather than source repositories. Production Compose,
rollback logic, schedules, backup controls, and recovery instructions are held
in the private HomeOps repository.

---

## Security and Data Boundaries

Enable the repository's privacy checks once per clone with Python 3 installed.

```bash
git config --local core.hooksPath .githooks
```

The commit hook checks staged files. The push hook and CI check reachable
history, including files removed in later commits. Use reserved example
addresses in documentation and keep machine names, network shares and
credentials in private configuration. Review changes before committing as
pattern checks cannot identify every secret.

- Keep credentials in ignored environment files or private CI secrets.
- Production keeps PostgreSQL and the vision worker off public ports.
- Production data, media, scans, caches, and backups remain outside Git.
- Deployments never overwrite server-local secrets or persistent storage.
- The current unauthenticated API must remain on a trusted private network.
- Recognition results require human confirmation.
- Provider content is not redistributed as a raw dataset or substitute API.
- Media rights and provider plans must be reviewed before wider distribution.
