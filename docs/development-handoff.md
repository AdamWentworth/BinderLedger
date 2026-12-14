# Frontend Development Handoff

Frontend work runs on the development workstation with Expo and React Native.
Backend work can use an isolated local Go API and PostgreSQL. The trusted
authority host owns production services, provider jobs, media, and backups.

## 1. Prerequisites

Install Git, Node.js 24 LTS, and npm. Docker, Go, PostgreSQL, provider keys, and
collector output are not required for frontend-only development.

## 2. Clone and Configure

```bash
git clone git@github.com:AdamWentworth/BinderLedger.git
cd BinderLedger/apps/client
npm ci
```

Create the ignored `apps/client/.env.local`:

```dotenv
EXPO_PUBLIC_API_URL=http://<trusted-api-host>:4000
```

Do not copy production environment files, database dumps, provider caches,
credentials, scans, or downloaded media to the frontend workstation.

## 3. Start and Verify

```bash
cd apps/client
npx expo start --lan --port 8082
```

Open the installed BinderLedger Android development client and select the LAN
server, or scan Metro's development-client QR code. Press `w` for the browser
build. The native app uses `EXPO_PUBLIC_API_URL`; the web client uses Metro's
same-origin development proxy.

The development client is required for the native card-outline detector and
automatic capture because those features use custom camera and OpenCV modules
that Expo Go does not include. Build a replacement Android APK when native
dependencies change:

```bash
npx eas-cli@latest build --platform android --profile development
```

For checkpoint testing that must work while the development workstation is
offline, install the standalone `preview` APK:

```bash
npx eas-cli@latest build --platform android --profile preview
```

The preview build uses the Expo `preview` environment and update channel.
A local release can use Expo prebuild and the generated Android Gradle
wrapper. Sign the APK with the existing BinderLedger release key and register
its verified runtime fingerprint in HomeOps. HomeOps publishes the Android
bundle from the verified Ubuntu release when the fingerprint matches. Use a
fresh APK whenever the fingerprint changes, and increase its Android
`versionCode`.

The production host remains responsible for the API and application data; the
installed phone runs the native frontend bundle and checks Expo's update service
for compatible preview checkpoints.

Before pushing:

```bash
npm test
npm run typecheck
npm run lint
npm audit --omit=dev --audit-level=high
npm run doctor
npm run export:web
```

## 4. Production Boundary

- The authority host owns all stateful services, provider schedules, media,
  backups, and deployment automation.
- The development workstation owns source editing, local previews, and isolated
  development services.
- Never run provider collectors, valuation jobs, or backup timers from the
  frontend workstation.
- Never commit `.env`, `.env.local`, provider responses, scans, media, or
  deployment metadata.
- Pushes to `main` deploy only after GitHub CI succeeds and the authority host
  selects that exact verified commit.

Using a production API for read-oriented frontend work is acceptable for the
current trusted-network deployment. Use an isolated API and database before
testing schema changes, authentication, catalog editing, or destructive flows.

## Optional Backend Work

Use an isolated database for backend work. The Windows workflow below runs
Go and PostgreSQL natively. See the [isolated Compose setup](developer-guide.md#optional-isolated-full-stack)
for development that needs the vision worker.

### Native Windows development

Install PowerShell 7.4+, Go, Node.js, Python 3.11+, and the PostgreSQL 17
binaries. Run `npm ci` in `apps/client` on a fresh checkout. The launcher
finds PostgreSQL in the local state directory or on `PATH`. You can also pass
`-PostgresBin` with the path to the PostgreSQL `bin` directory.

Run these commands from the repository root in PowerShell.

```powershell
.\scripts\dev.ps1 start
.\scripts\dev.ps1 refresh -CatalogApiUrl 'http://<trusted-api-host>:4000'
.\scripts\dev.ps1 status
```

The preview is at <http://127.0.0.1:8087/collection>. For live editing, run
`.\scripts\dev.ps1 web` and open <http://localhost:8082/collection>. It points
Metro to the local API. Use `.\scripts\dev.ps1 start -BuildWeb` to rebuild the
static preview and restart the API after changes. `.\scripts\dev.ps1 stop`
stops the local API, preview, and PostgreSQL.

The refresh uses read-only requests to the configured BinderLedger API. It
updates local sets, cards, printings, condition prices, and grade benchmarks
while preserving local collection data. Run `.\scripts\dev.ps1 refresh` to
reuse the last configured origin. The local preview loads known printing
images through that API. When you first open history for a variant, the preview
copies its daily observations into local PostgreSQL, where all chart periods
can reuse them. A catalog refresh lets a previously mirrored variant update the
next time you open its history. Scan media uses separate development fixtures.

Run `.\scripts\dev.ps1 import -CsvPath '<path-to-export>'` to preview a local
collection import. Add `-ApplyCopies` with the exact preview count to save
the matches into the local database.

Use `.\scripts\dev.ps1 save-order` to back up the folder order by name to
`%LOCALAPPDATA%\BinderLedger\collection-folder-order.json`. Once the folders
are imported into a local database, use `.\scripts\dev.ps1 restore-order`
to apply that order. Both commands accept `-OrderFile` to specify a file.

PostgreSQL listens on `127.0.0.1:55433`. Local database files, credentials,
catalog image links, and logs live under
`%LOCALAPPDATA%\BinderLedger\collection-preview`. Production deployment,
migrations, and approved production imports go through HomeOps.

## Handoff Reading Order

Read `README.md`, this file, `docs/architecture.md`, and
`docs/provider-api-policy.md`. Treat the configured API host as production
infrastructure unless the project owner explicitly changes that boundary.

For a portfolio refresh, start with the [Phlosion handoff](showcase-media.md#phlosion-handoff).
It identifies the approved gallery, its local archive and the matching media keys.
