![BinderLedger · Know the exact printing. Track its value over time.](docs/assets/readme/social-preview.png)

# BinderLedger

[![CI](https://github.com/AdamWentworth/BinderLedger/actions/workflows/ci.yml/badge.svg)](https://github.com/AdamWentworth/BinderLedger/actions/workflows/ci.yml)
[Product tour](#product-tour) · [Engineering case study](docs/engineering.md) · [Architecture](docs/architecture.md) · [Developer guide](docs/developer-guide.md)

Two Pokémon cards can share a name, number and artwork and still sell for
different prices. BinderLedger helps collectors identify the printing in
their hand, record the condition of each copy and see which cards moved
the value of a folder.

I built BinderLedger as a self-hosted app with one Expo client for web and
mobile, a Go API, PostgreSQL and a local OpenCV recognition worker.

> [!IMPORTANT]
> The source is public. The running app is private and has no authentication.
> Keep the API on a trusted network. No personal collection or provider
> dataset ships with this repository.

## Product tour

### From a scan to an owned copy

![Illustration of a scan, First Edition confirmation, and a PSA 7 copy saved to a folder](docs/assets/readme/workflow.svg)

*Illustrated example from the [scan-to-collection test](apps/client/e2e/scan-collection.spec.ts).*

1. **Scan.** Photograph the card front. The vision worker corrects perspective
   and uses image features and printed text to suggest up to three matches.
2. **Confirm.** Check the set, edition and finish. A copy enters the collection
   only after you confirm the printing and choose to add it.
3. **Organize.** Record the quantity, raw condition or slab grade, and optional
   purchase details. Pick a folder cover from its cards and drag folders into
   your preferred order. Open a folder to swipe through full-size cards.

### Which cards moved?

![Market overview with daily gainers, trend filters and a breakdown of rising, unchanged and falling prices](docs/assets/readme/market-trends-desktop.png)

Switch between **All cards** and **My cards** to see daily gainers and
decliners. Compare a day, week, month or year in Market trends. Collection
and folder totals account for quantity and show how many copies had enough
history to compare.

**Why did a price change disappear from Daily Movers?** A quote retrieved
after midnight can look like a second day at the same price.
[See the fix, recovery test and measured API timings](docs/engineering.md).

### Explore the catalog and market

<table>
  <tr><th width="50%">Catalog</th><th width="50%">Market</th></tr>
  <tr>
    <td align="center"><img width="310" src="docs/assets/readme/catalog-mobile.gif" alt="Mobile catalog walkthrough from printings to card details and sets"></td>
    <td align="center"><img width="310" src="docs/assets/readme/market-mobile.gif" alt="Mobile market walkthrough from set rankings to card movement and history"></td>
  </tr>
  <tr>
    <td>Find an exact printing, compare prices by condition and save cards or set editions to a watchlist.</td>
    <td>Start with a set, open a card movement and follow its price history back to the individual quotes.</td>
  </tr>
</table>

These recordings show an earlier Expo web build at phone width. Available
sets, prices and controls have changed since capture.
[Desktop catalog](docs/assets/readme/catalog-exploration.gif) ·
[Desktop market](docs/assets/readme/market-exploration.gif) ·
[Still images and capture notes](docs/showcase-media.md)

## How it works

![Architecture showing the app, Go API, PostgreSQL, scheduled collector and Python vision worker](docs/assets/readme/architecture.svg)

- **Limited requests.** The [price collector](cmd/refresh-justtcg) prioritizes
  owned cards and spends the remaining budget on the oldest catalog data.
  Browsing uses saved prices.
- **Recoverable updates.** Each price batch records pending work in the
  same database transaction. A [rebuild](internal/market/snapshots.go) can
  repair interrupted updates without another provider request.
- **Recognition with review.** The [matcher](services/vision/binderledger_vision/matcher.py)
  combines OpenCV features, OCR and targeted printing details. The collector
  makes the final identification and enters the condition.

[Architecture notes](docs/architecture.md) · [Provider policy](docs/provider-api-policy.md) ·
[Recognition pipeline](docs/card-recognition-pipeline.md) ·
[Condition research](docs/condition-assessment-research.md)

## Run and verify

The client tests run with Node.js 24 and npm, without a database or provider key.

```bash
git clone https://github.com/AdamWentworth/BinderLedger.git
cd BinderLedger/apps/client
npm ci
npm test
```

To run the app, [connect Expo to a trusted API](docs/developer-guide.md#frontend-development)
or [start an isolated stack](docs/developer-guide.md#optional-isolated-full-stack).
An empty database needs catalog data before you can match a collection.
[Windows setup](docs/development-handoff.md#native-windows-development) ·
[Import a collection](docs/developer-guide.md#my-collection) ·
[Full verification](docs/developer-guide.md#verification)

[CI](.github/workflows/ci.yml) runs client and browser tests, Go tests
against PostgreSQL 17, migration checks and vision tests. It builds and scans
the API, web and vision images. Deployment controls live in a private repository.

## Status and license

BinderLedger is a personal, non-commercial project. Priorities before a public
release include owner authentication, a visitor view that excludes private
fields, and review of data and image rights. Real-device recognition accuracy
still needs evaluation.

Original code and text documentation use the [Apache License 2.0](LICENSE).
Branding, screenshots, Pokémon imagery and provider data have separate rights.
See [NOTICE.md](NOTICE.md) for exclusions and attribution. BinderLedger has no
affiliation with The Pokémon Company or its partners.
