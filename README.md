<p align="center">
  <img src="apps/client/assets/images/binderledger-mark-header.png" alt="BinderLedger card-back mark" width="88">
  <br>
  <img src="apps/client/assets/images/binderledger-wordmark-header.png" alt="BinderLedger" width="420">
</p>

<h1 align="center">Legacy Trading Card Collection &amp; Market Tracker</h1>

<p align="center">
  Exact-printing catalog intelligence, collection tools, market history, and
  assisted recognition for classic Pokémon cards—across web, iOS, and Android.
</p>

<p align="center">
  <a href="https://docs.expo.dev/"><img alt="Expo 57" src="https://img.shields.io/badge/Expo-57-000020?logo=expo&amp;logoColor=white"></a>
  <a href="https://reactnative.dev/"><img alt="React Native 0.86" src="https://img.shields.io/badge/React_Native-0.86-20232A?logo=react&amp;logoColor=61DAFB"></a>
  <a href="https://www.typescriptlang.org/"><img alt="TypeScript 6" src="https://img.shields.io/badge/TypeScript-6-3178C6?logo=typescript&amp;logoColor=white"></a>
  <a href="https://go.dev/"><img alt="Go 1.26" src="https://img.shields.io/badge/Go-1.26-00ADD8?logo=go&amp;logoColor=white"></a>
  <a href="https://www.postgresql.org/"><img alt="PostgreSQL 17" src="https://img.shields.io/badge/PostgreSQL-17-4169E1?logo=postgresql&amp;logoColor=white"></a>
  <a href="https://www.python.org/"><img alt="Python 3.12" src="https://img.shields.io/badge/Python-3.12-3776AB?logo=python&amp;logoColor=white"></a>
  <a href="https://www.docker.com/"><img alt="Docker Compose" src="https://img.shields.io/badge/Docker-Compose-2496ED?logo=docker&amp;logoColor=white"></a>
</p>

<p align="center">
  <a href="https://github.com/AdamWentworth/BinderLedger/actions/workflows/ci.yml"><img alt="CI status" src="https://github.com/AdamWentworth/BinderLedger/actions/workflows/ci.yml/badge.svg"></a>
</p>

BinderLedger is a condition-aware catalog, collection, and market tracker for
legacy trading cards. Its initial scope is English Pokémon cards from the
Wizards of the Coast era through the EX era, delivered through one Expo app for
web, iOS, and Android.

The project combines exact-printing catalog data, condition-specific prices,
watchlists, historical market views, and assisted card recognition in a
resource-conscious self-hosted deployment.

> [!IMPORTANT]
> BinderLedger is an active portfolio project. Its current API
> has no user authentication and is designed for a trusted private network, not
> public internet exposure.

---

## ✨ Highlights

- **Exact-printing catalog** — distinguish edition, finish, language, set, and
  market condition instead of collapsing cards by name.
- **Personal collection** — organize cards in folders, edit individual copies,
  and compare value changes by folder or across the collection.
- **Universal Expo client** — one responsive codebase for web, iOS, and
  Android, including native camera capture.
- **Condition-aware markets** — preserve NM, LP, MP, HP, and Damaged history,
  with precomputed movement snapshots plus stale and thin-data quality indicators.
- **Flexible watchlists** — follow individual printings or whole set editions
  at a selected condition.
- **Assisted recognition** — combine perspective correction, image features,
  and OCR to rank verified card candidates.
- **Quota-aware pricing** — prioritize owned cards, pace requests across the
  billing cycle, and recover interrupted market updates from saved prices.
- **Small-server operations** — constrained Docker services, health checks,
  scheduled backups, and commit-addressed deployments.

---

## 🖼️ Product Tour

These walkthroughs show the real Expo web client, captured with the app's
read-only Playwright showcase workflow. Click either animation to view it at
full size.

**Exact-printing catalog**

[![BinderLedger exact-printing catalog walkthrough](docs/assets/readme/catalog-exploration.gif)](docs/assets/readme/catalog-exploration.gif)

**Condition-aware market intelligence**

[![BinderLedger market overview with price history and dollar movement](docs/assets/readme/market-exploration.gif)](docs/assets/readme/market-exploration.gif)

The optimized animations are derived from the versioned Phlosion walkthrough
captures; the generated capture directory remains ignored. Regeneration
instructions live in the [showcase-media guide](docs/showcase-media.md).

---

## 🧰 Technology Stack

<!-- markdownlint-disable MD013 -->

| Layer | Technology | Responsibility |
| --- | --- | --- |
| Client | Expo 57, React Native 0.86, React 19, TypeScript | Web, iOS, Android, camera capture, interaction state |
| Navigation and data | Expo Router, TanStack Query | Typed routes, API caching, loading and mutation state |
| API | Go 1.26, `net/http`, pgx | Catalog rules, market views, watchlists, scans, JSON contracts |
| Database | PostgreSQL 17 | Catalog, printings, observations, watchlists, scans |
| Vision | Python, OpenCV, Tesseract | Perspective correction, feature matching, OCR, candidate ranking |
| Pricing | Go workers | Offline imports, scheduled price refreshes, quota tracking, market summaries |
| Delivery | Docker Compose, GitHub Actions, systemd | Verification, local image builds, migrations, timers, backups |

<!-- markdownlint-enable MD013 -->

---

## 🏗️ Architecture

```text
 Web / iOS / Android
          │
          ▼
   Expo universal client
          │ JSON + image uploads
          ▼
       Go API ─────────────── private card and scan media
          │
          ▼
     PostgreSQL ◀──────────── vision worker
          ▲                   OpenCV + OCR
          │
   import and refresh workers
```

The client owns presentation and device capabilities. The Go API owns domain
rules and contracts. PostgreSQL is the source of truth. Background workers
operate behind those boundaries rather than writing client state.

See [the architecture notes](docs/architecture.md) for the full system shape.

---

## 📦 Repository Layout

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

## 🚀 Frontend Development

Frontend work needs no local Docker stack. Run Metro locally and point it at an
API available on your trusted network.

### Prerequisites

- Git
- Node.js 24 LTS
- npm
- The BinderLedger Android development client on a phone connected to the same
  trusted network

### Install and Configure

```bash
git clone git@github.com:AdamWentworth/BinderLedger.git
cd BinderLedger/apps/client
npm ci
```

Create the ignored `apps/client/.env.local`:

```dotenv
EXPO_PUBLIC_API_URL=http://<trusted-api-host>:4000
```

### Run Web and the Native Development Client

```bash
npx expo start --lan --port 8082
```

One Metro process serves both targets:

- Press `w` or open `http://localhost:8082` for the web app.
- Open the installed BinderLedger development client and select the LAN server,
  or scan Metro's development-client QR code.
- Native builds call `EXPO_PUBLIC_API_URL` directly.
- Web requests remain same-origin and use the Metro development proxy.

The live card-outline detector uses custom native camera and OpenCV modules, so
it cannot run inside Expo Go. To create a replacement Android development APK:

```bash
npx eas-cli@latest build --platform android --profile development
```

### Checkpoint Testing on Android

The `preview` profile creates a standalone internal APK. It embeds the current
frontend, targets the trusted production API through the EAS `preview`
environment, and does not require Metro or a development workstation after
installation. Its Android build explicitly permits the trusted LAN's current
HTTP API; do not distribute it for use on untrusted networks.

```bash
npx eas-cli@latest build --platform android --profile preview
```

After a successful Ubuntu deployment, the private HomeOps workflow publishes
the Android frontend from the same commit to the Expo `preview` channel when
its runtime fingerprint matches the signed preview APK registered in HomeOps. To
publish a compatible checkpoint manually:

```bash
npx eas-cli@latest update --platform android --channel preview --environment preview --message "Describe the checkpoint"
```

The app downloads a compatible update after launch and applies it on a later
cold start. A changed Android runtime fingerprint requires a new preview APK.
Increase the Android `versionCode` for each replacement APK.

> [!WARNING]
> When the configured API is production, watchlist mutations, scan uploads,
> and confirmations change production data. Use an isolated stack for backend,
> schema, authentication, or destructive workflow development.

See [the development handoff](docs/development-handoff.md) for the complete
machine boundary.

---

## 🧪 Verification

Run the complete repository check on Linux, macOS, or WSL:

```bash
make verify
```

The client also exposes a standalone all-in-one check:

```bash
cd apps/client
npx playwright install chromium # one-time browser setup
npm run verify
```

Client checks:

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
`npm run capture:demo:media`; see
[the showcase-media guide](docs/showcase-media.md) for the read-only workflow
and Phlosion-compatible output layout.

Backend and worker checks:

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

## 🧱 Optional Isolated Full Stack

Backend work should use an isolated development database. See the
[native Windows workflow](docs/development-handoff.md#native-windows-development)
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

## 🔌 API Surface

<!-- markdownlint-disable MD013 -->

| Area | Routes |
| --- | --- |
| Health | `GET /api/health` |
| My Collection | `GET /api/collection`, `PATCH /api/collection/entries/{entryID}`, pricing and printing choices under `/api/collection/entries/{entryID}`, folder order and cover routes under `/api/collection/folders` |
| Catalog | `GET /api/catalog/sets`, `GET /api/catalog/cards`, `GET /api/catalog/listings` |
| Set pricing | `GET /api/catalog/sets/{setID}/pricing` |
| Images | `GET /api/catalog/images/{filename}` |
| Market | `GET /api/market/overview`, `GET /api/market/variants/{variantID}/history` |
| Watchlists | overview, membership, card, and set routes under `/api/watchlists/{watchlistID}` |
| Scans | create, retrieve, and confirm routes under `/api/scans` |

<!-- markdownlint-enable MD013 -->

Market periods are `1d`, `1w`, `1m`, `1y`, and `all`. Prices preserve market
condition instead of blending observations across conditions.

---

## My Collection

My Collection opens on artwork banners with card counts and folder totals.
Open **All my cards** or a folder for an image gallery with set symbols,
quantities, and market prices per card. Search, sort, or filter by condition.
Open a card to compare catalog prices by condition and available grades for
its exact printing. Choose **Edit card** to change its folder, raw condition
or slab grade, quantity, catalog printing, or purchase details. In a folder,
you can also use a card's artwork as the cover.
The folder cover control also accepts an uploaded image. Drag folders to a new
spot, then use **Save order** to keep the arrangement. Collection values use
condition-specific prices or benchmarks for the exact grading company and grade
where they are available in BinderLedger's catalog.
Returns compare priced cards with recorded positive purchase costs using USD.

Against a migrated development database with catalog data, preview an export
before importing its matched cards:

```bash
go run ./cmd/import-collection -csv "/path/to/collection.csv"
go run ./cmd/import-collection -csv "/path/to/collection.csv" -apply-copies <matched-copy-count>
```

The default preview is read-only. Applying requires the preview's exact matched
copy count. It creates all folder names from the export and adds the cards
that resolve to a unique catalog printing. Reapplying the same file preserves
custom covers and avoids duplicate copies. Keep personal exports outside Git.

## 📈 Catalog and Pricing Data

BinderLedger normalizes approved provider responses into stable set, card,
printing, variant, and daily observation records. The scheduled Go worker refreshes known
cards, prioritizing the collection and using remaining requests for older
catalog prices. The offline Go importer can still read archived JustTCG set
files. Restore the existing catalog from a database backup on a new host.

The repository contains integration code and schemas, but not raw provider
payloads, private valuation ladders, downloaded card imagery, or credentials.
Review [the provider API policy](docs/provider-api-policy.md) before adding a
source, increasing a schedule, or changing distribution plans.

---

## 📷 Recognition Workflow

1. The client uploads a required front image and optional back image.
2. The API stores private originals and records dimensions and checksums.
3. The vision worker corrects perspective and combines features with OCR.
4. Up to three verified exact-printing candidates are returned.
5. The user confirms or rejects the result.

Condition grading remains a suggestion boundary until a trustworthy labeled
photograph set exists. See [the recognition pipeline](docs/card-recognition-pipeline.md).

---

## 🌐 Production and CI/CD

Production is a private-network Docker Compose deployment with a deliberately
small trust surface:

1. Pushes to `main` run GitHub-hosted CI.
2. CI builds and scans three private GHCR images for core, vision, and web.
3. CI dispatches the approved full commit SHA to the private HomeOps repository.
4. HomeOps validates current `main`, verifies every image revision, resolves
   immutable digests, and schedules its private production runner.
5. The runner validates private Compose controls, runs migrations, and recreates
   services.
6. API, web, vision, and container smoke checks must pass before the deployment
   is recorded.

The production host compiles no application images. GHCR packages are private
deployment artifacts rather than source repositories. Production Compose,
rollback logic, schedules, backup controls, and recovery instructions are held
in the private HomeOps repository rather than this public application repo.

---

## 🔐 Security and Data Boundaries

Enable the repository's privacy checks once per clone with Python 3 installed.

```bash
git config --local core.hooksPath .githooks
```

The commit hook checks staged files. The push hook and CI check reachable
history, including files removed in later commits. Use reserved example
addresses in documentation and keep machine names, network shares and
credentials in private configuration. Review changes before committing as
pattern checks cannot identify every secret.

- Secrets live only in ignored machine-local environment files.
- PostgreSQL and the vision worker publish no network ports.
- Production data, media, scans, caches, and backups remain outside Git.
- Deployments never overwrite server-local secrets or persistent storage.
- The current unauthenticated API must remain on a trusted private network.
- Recognition results require human confirmation.
- Provider content is not redistributed as a raw dataset or substitute API.
- Media rights and provider plans must be reviewed before wider distribution.

---

## 📚 Documentation

| Document | Purpose |
| --- | --- |
| [Architecture](docs/architecture.md) | Components, ownership, ingestion, and deployment posture |
| [Development handoff](docs/development-handoff.md) | Frontend-only workstation setup and production boundary |
| [Provider API policy](docs/provider-api-policy.md) | Collection, quota, caching, and distribution rules |
| [Recognition pipeline](docs/card-recognition-pipeline.md) | Scan processing and candidate verification |
| [Condition assessment research](docs/condition-assessment-research.md) | Future photo dataset, labeling, model experiments, and evaluation |
---

## 🧭 Roadmap

- Add accounts and isolate each owner's collections.
- Introduce isolated staging before destructive or multi-user workflows.
- Expand recognition evaluation with trustworthy real-device photographs.
- Resolve provider-plan and image-rights requirements before wider release.
- Continue accessibility, responsive-layout, and device-camera refinement.

---

## ⚠️ Status and Disclaimer

BinderLedger is a personal, non-commercial project under active development.
It is not affiliated with, endorsed by, or sponsored by Nintendo, Creatures,
GAME FREAK, The Pokémon Company, or any data provider. Pokémon and related marks
belong to their respective owners.

Original source code and text documentation are licensed under the
[Apache License 2.0](LICENSE). Pokémon artwork, card imagery, catalog and market
data, project branding, and other third-party materials are excluded; see
[NOTICE.md](NOTICE.md).
