<p align="center">
  <img src="apps/client/assets/images/binderledger-mark-header.png" alt="BinderLedger card-back mark" width="88">
  <br>
  <img src="apps/client/assets/images/binderledger-wordmark-header.png" alt="BinderLedger" width="420">
</p>

<h1 align="center">Legacy Trading Card Collection &amp; Market Tracker</h1>

<p align="center">
  Identify a Pokémon card, compare prices by condition, and track the value of your collection across web, iOS, and Android.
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

<p align="center">
  <a href="#product-tour">Product tour</a> ·
  <a href="docs/engineering.md">Engineering case study</a> ·
  <a href="docs/architecture.md">Architecture</a> ·
  <a href="docs/developer-guide.md">Developer guide</a>
</p>

---

<a id="product-tour"></a>

## 🖼️ Product Tour

**What is this Charizard worth?** Even when the artwork, set and edition
match, the condition of a single card can make a big difference. BinderLedger
shows all five prices side by side.

[![Base Set Charizard with five prices from Near Mint to Damaged](docs/assets/readme/condition-comparison.png)](docs/assets/readme/condition-comparison.png)

<p align="center">
  <em>One Base Set Charizard, five conditions. Prices captured December 14, 2026.</em><br>
  <a href="https://phlosion.com/?demo=binderledger#demos"><strong>Explore the BinderLedger showcase on Phlosion →</strong></a>
</p>

### Find the right Pikachu

Search the catalog, compare editions, then open Base Set Pikachu and
switch from Near Mint to Lightly Played to see its price history.

[![Pikachu search results and condition-specific price history](docs/assets/readme/catalog-exploration.gif)](docs/assets/readme/catalog-exploration.gif)

### Follow a price change

This Near Mint Charizard fell in price over the month and gained value
over the year. Switch between the two periods to see how the trend changes
for the same printing and condition.

[![Open the Base Set Charizard market result and switch from monthly to yearly price history](docs/assets/readme/market-exploration.gif)](docs/assets/readme/market-exploration.gif)

### Take a closer look on mobile

| Browse a folder | Review a scan |
| :---: | :---: |
| <img src="docs/assets/readme/collection-mobile.gif" width="305" alt="Swipe from Charizard to Blastoise and Venusaur and open the card editor"> | <img src="docs/assets/readme/scan-mobile.gif" width="305" alt="Confirm a suggested printing for Pikachu before adding it to a collection"> |
| Swipe through three cards, then edit a copy. | Check the set, number and edition before adding a card. |

The Expo web recordings use a sample folder and a simulated scan result.
The prices come from saved catalog observations. [More screenshots and recording notes](docs/showcase-media.md)

---

## ✨ Highlights

- **Collection** — organize copies by folder, choose cover art and compare changes
  across a day, week, month or year. Track raw condition or a grading company and grade.
- **Market** — compare daily movers across the catalog or just your cards. See
  how many copies had enough history to compare and which used an earlier quote.
- **Watchlist** — follow a printing or set edition and change the condition
  without saving the same card twice.
- **Recognition** — review up to three suggested printings. The collector
  confirms the match and records the condition.

[Why did a price change disappear from Daily Movers?](docs/engineering.md)
Walk through the bug, the recovery test and the measured API response times.

---

## 🧰 Technology Stack

| Layer | Tools | What they do |
| --- | --- | --- |
| Web and mobile | Expo, React Native, TypeScript | Share the catalog, collection, chart and camera screens |
| Client data | Expo Router, TanStack Query | Handle navigation, caching and updates |
| API and pricing | Go, pgx | Match printings, calculate values and schedule price requests within quota |
| Storage | PostgreSQL | Keep owned copies, daily observations, market summaries and scan jobs |
| Recognition | Python, OpenCV, Tesseract | Correct perspective, read printed text and rank candidates |
| Delivery | GitHub Actions, Docker Compose, systemd | Test and scan images, deploy revisions and schedule jobs |

---

## 🏗️ Architecture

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

---

## 🚀 Run and Verify

> [!IMPORTANT]
> The running app is private and has no authentication. Keep the API on a
> trusted network. The repository excludes personal collections and provider datasets.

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

---

## 📄 Status and License

BinderLedger is a personal, non-commercial project. Priorities before a public
release include owner authentication, a visitor view that excludes private
fields, and review of data and image rights. Real-device recognition accuracy
still needs evaluation.

Original code and text documentation use the [Apache License 2.0](LICENSE).
Branding, screenshots, Pokémon imagery and provider data have separate rights.
See [NOTICE.md](NOTICE.md) for exclusions and attribution. BinderLedger has no
affiliation with The Pokémon Company or its partners.
