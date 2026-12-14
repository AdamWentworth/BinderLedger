# Showcase media

[README tour](../README.md#product-tour) · [Existing Phlosion showcase](https://phlosion.com/?demo=binderledger#demos)

## Phlosion handoff

**Use the approved December 14, 2026 gallery for the next Phlosion update.**
It contains 35 PNGs and eight trimmed WebMs. A fresh capture will pick up
new prices and produce videos that still need trimming.

- Open `apps/client/.artifacts/demo-media/binderledger-review-20261214/index.html`
  in the original checkout to review the selection.
- For a fresh checkout, extract the local archive
  `%LOCALAPPDATA%\BinderLedger\showcase\binderledger-review-20261214.zip`
  and open `index.html`. Both copies are outside Git. The README contains
  selected stills and shorter GIFs.
- The archive SHA-256 is
  `949eb1fff8026df71b83cbbf345208370475fdf64ccebb4d0178eeab690b2475`.

When updating Phlosion, copy `manifest.json`, `screenshots/` and `videos/`
into `public/products/binderledger/demo/`. Keep `index.html` for local review.
The existing Catalog and Market paths match. Add the new scenes to
`src/components/productShowcaseMedia.ts` and update the description in
`src/lib/projects/binderledger.ts`.

| Scene | Video key | Poster key | Caption guidance |
| --- | --- | --- | --- |
| Catalog | `catalog-exploration` | `catalog` | Compare Pikachu printings and conditions. |
| Market | `market-exploration` | `market-overview` | Follow a Charizard price change from one month to one year. |
| Collection | `collection-exploration` | `collection-card` | Swipe through a sample folder and open Venusaur’s editor. |
| Scan | `scan-review` | `scan-match` | Confirm a simulated Pikachu match. |

Use `condition-comparison-desktop` for the standalone Charizard lead image.
The four video and poster pairs each have desktop and mobile versions.
Check both sizes in Phlosion before publishing and label prices as recorded
observations. The gallery uses sample holdings and a simulated scan.

## Shot list

The December 14, 2026 tour follows four English Base Set Unlimited cards.
The overview and search results also show other printings. The script selects
the featured printing by name, set, edition and finish, independent of rank.

| Scene | What to look for | Desktop | Phone |
| --- | --- | --- | --- |
| Catalog | Find Pikachu #58, then compare Near Mint and Lightly Played | [Search](assets/readme/catalog-desktop.png) · [Walkthrough](assets/readme/catalog-exploration.gif) | [Details](assets/readme/catalog-card-details-mobile.png) · [Walkthrough](assets/readme/catalog-mobile.gif) |
| Market | Compare five conditions of Charizard #4, then inspect the month and year | [Prices](assets/readme/condition-comparison.png) · [Dashboard](assets/readme/market-overview-desktop.png) · [Walkthrough](assets/readme/market-exploration.gif) | [Year](assets/readme/market-year-mobile.png) · [Walkthrough](assets/readme/market-mobile.gif) |
| Collection | Open Charizard, swipe to Blastoise #2 and Venusaur #15, then open the editor | [Card](assets/readme/collection-card-desktop.png) | [Card](assets/readme/collection-card-mobile.png) · [Walkthrough](assets/readme/collection-mobile.gif) |
| Scan | Review a suggested Pikachu and confirm the printing | [Match](assets/readme/scan-match-desktop.png) | [Match](assets/readme/scan-match-mobile.png) · [Walkthrough](assets/readme/scan-mobile.gif) |

The [collection fixture](../apps/client/e2e/demo-media-examples.ts) uses
three sample entries with real catalog observations and no purchase details.
The scan uses a catalog image and a simulated result.
It demonstrates the review controls. The [recognition pipeline](card-recognition-pipeline.md)
describes how to evaluate real photos separately.

The [social preview](assets/readme/social-preview.png) uses the project's
branding. The [earlier workflow illustration](assets/readme/workflow.svg)
and [December 2 dashboard](assets/readme/market-trends-desktop.png) remain
available for reference.

## Capture workflow

The [Playwright task](../apps/client/e2e/demo-media.capture.ts) exports the
Expo web client and serves it locally. Its [proxy](../apps/client/src/lib/demo-media-proxy.mts)
reads approved catalog and market routes from the trusted API in
`apps/client/.env.local`. Use a populated catalog with local images and
history for all four printings. Desktop captures use 1440 × 1000 and phone
captures use 390 × 844.

## Capture Everything

From a fresh checkout, install the client and Chromium, then run the capture.

```bash
cd apps/client
npm ci
npx playwright install chromium
npm run capture:demo:media
```

The default output directory contains PNG screenshots, WebM recordings
and a manifest. Each run replaces matching filenames. For a partial run,
use a fresh directory and consult its manifest for the files it produced.

```text
apps/client/.artifacts/demo-media/binderledger/
├── manifest.json
├── screenshots/
└── videos/
```

The output directory is intentionally ignored by Git. Review the generated
media before copying selected assets into either versioned showcase location.

```text
docs/assets/readme/                         # public repository README
Phlosion/public/products/binderledger/demo/ # portfolio product page
```

The task preserves the existing Catalog and Market filenames. Collection and
Scan add separate recordings. Review the videos, trim loading frames, then
encode short GIF excerpts for GitHub. Keep each tracked file below 5 MiB.
The task leaves both publishing destinations untouched.

## Capture Selection

The defaults produce desktop and mobile PNG screenshots plus WebM videos. A
smaller pass can be selected with environment variables:

```powershell
$env:BINDERLEDGER_DEMO_MEDIA_OUT = ".artifacts/demo-media/review"
$env:BINDERLEDGER_DEMO_MEDIA_KINDS = "screenshots"
$env:BINDERLEDGER_DEMO_MEDIA_VIEWPORTS = "desktop"
npm run capture:demo:media
```

Accepted kinds are `screenshots` and `videos`. Accepted viewports are `desktop`
and `mobile`.

To use a different API without changing `.env.local`, set an override.

```powershell
$env:BINDERLEDGER_DEMO_MEDIA_API_URL = "http://<trusted-api-host>:4000"
npm run capture:demo:media
```

To capture an already-running web build, provide its URL and skip the managed
server as follows.

```powershell
$env:BINDERLEDGER_DEMO_MEDIA_BASE_URL = "http://127.0.0.1:8082"
$env:BINDERLEDGER_DEMO_MEDIA_SKIP_SERVER = "1"
npm run capture:demo:media
```

## Safety boundary

Playwright intercepts collection, watchlist and scan requests before navigation.
The simulated scan and confirmation stay inside the test. The editor opens
without saving. The managed proxy also rejects write requests and excludes
private routes. Keep the originals and any failure traces in ignored storage.
Check the frames for private details before publishing media.
