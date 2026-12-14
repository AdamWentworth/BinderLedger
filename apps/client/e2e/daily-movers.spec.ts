import { expect, test } from '@playwright/test';

import type { CatalogListing, CollectionEntry, MarketMover, OwnedMarketMover } from '../src/lib/api';

test.use({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });

test('previews both scopes from Market Overview and opens the matching daily list', async ({ page }) => {
  const flareon: MarketMover = {
    cardId: 'flareon', variantId: 'flareon-lp', cardName: 'Flareon', cardNumber: '3/64',
    setId: 'jungle', setName: 'Jungle', setLogoUrl: null, setSymbolUrl: null, imageUrl: null,
    edition: 'First Edition', printing: 'First Edition Holofoil', condition: 'Lightly Played',
    startPrice: 120, endPrice: 150, changeAmount: 30, changePercent: 25,
    startDate: '2026-12-01', endDate: '2026-12-02', observationCount: 2, signal: 'regular',
  };
  const jolteon: MarketMover = { ...flareon, cardId: 'jolteon', variantId: 'jolteon-dmg', cardName: 'Jolteon', condition: 'Damaged', changeAmount: 10 };
  const marketDrop: MarketMover = { ...flareon, variantId: 'vaporeon-mp', cardName: 'Vaporeon', condition: 'Moderately Played', changeAmount: -12, changePercent: -10 };
  const ownedDrop: OwnedMarketMover = {
    ...flareon, cardId: 'mewtwo', variantId: 'mewtwo-lp', cardName: 'Shining Mewtwo', setName: 'Neo Destiny',
    entryId: 7, quantity: 2, condition: 'Lightly Played', startPrice: 240, endPrice: 180, changeAmount: -60, changePercent: -25,
  };
  const entry: CollectionEntry = {
    id: ownedDrop.entryId, quantity: ownedDrop.quantity, cardId: ownedDrop.cardId, cardName: ownedDrop.cardName,
    number: ownedDrop.cardNumber, setName: ownedDrop.setName, setSymbolUrl: null, imageUrl: null, artworkUrl: null,
    folder: 'Binder', edition: 'First Edition', finish: 'Holofoil', language: 'English', condition: 'Lightly Played',
    grader: null, grade: null, unitPrice: 180, purchaseAmount: null, purchasedOn: null, priceDate: null,
  };
  const listing: CatalogListing = {
    id: 'flareon-printing', cardId: 'flareon', name: 'Flareon', number: flareon.cardNumber, rarity: null,
    setId: 'jungle', setName: 'Jungle', edition: 'First Edition', finish: 'Holofoil', language: 'English',
    tcgplayerProductId: null, imageUrl: null, currentPrice: 150, selectedVariantId: flareon.variantId,
    valuationKind: null, valuationReferences: [], priceQuality: { status: 'current', reason: null, asOf: '2026-12-02' },
    variants: [{ id: flareon.variantId, condition: flareon.condition, currentPrice: 150, sourceProvider: 'Test',
      edition: 'First Edition', printing: 'First Edition Holofoil', finish: 'Holofoil', language: 'English' }],
  };
  let ownedRequests = 0;
  let imported = false;
  await page.clock.install();
  await page.route('**/api/**', async (route) => {
    const url = new URL(route.request().url());
    const period = url.searchParams.get('period');
    let json: unknown = {};
    if (url.pathname === '/api/market/overview') {
      json = { period, condition: url.searchParams.get('condition'), rank: 'amount', gainers: [], losers: [], sets: [],
        summary: { asOf: '2026-12-02', evaluatedVariants: 50, risingVariants: 0, fallingVariants: 0,
          unchangedVariants: 50, medianChangeAmount: 0, medianChangePercent: 0 } };
    } else if (url.pathname === '/api/market/owned-movements') {
      ownedRequests++;
      json = { period, asOf: '2026-12-02', ownedCopies: 10, comparedCopies: 8, carriedForwardCopies: 6, movers: [ownedDrop],
        holdings: [{ ...ownedDrop, hasComparison: true, carriedForward: false }] };
    } else if (url.pathname === '/api/market/movements') {
      const condition = url.searchParams.get('condition');
      const direction = url.searchParams.get('direction');
      const movements = !imported ? [] : condition === 'Damaged' ? [jolteon] : direction === 'decliners' ? [marketDrop] : [flareon, jolteon];
      json = { period, condition, direction, rank: 'amount', movements, total: movements.length, offset: 0, limit: Number(url.searchParams.get('limit')) };
    } else if (url.pathname.startsWith('/api/market/variants/')) {
      return route.fulfill({ status: 404 });
    } else if (url.pathname === '/api/catalog/sets') {
      json = { sets: [] };
    } else if (url.pathname === '/api/catalog/listings') {
      const listings = url.searchParams.has('variant_id') ? [listing] : [];
      json = { listings, total: listings.length, offset: 0, limit: 24 };
    } else if (url.pathname === '/api/collection/entries/7/pricing') {
      json = null;
    } else if (url.pathname === '/api/collection') {
      json = { folders: [], entries: [entry] };
    } else if (url.pathname === '/api/watchlists/default/items') {
      json = { id: 'default', cards: [], sets: [] };
    }
    await route.fulfill({ body: JSON.stringify(json), contentType: 'application/json' });
  });
  await page.goto('/');
  const widget = page.getByTestId('daily-movers-preview');
  await expect(widget).toHaveCount(0);
  const marketTab = page.getByRole('tab', { name: 'Market', exact: true });
  await marketTab.tap();
  const scope = page.getByRole('tablist', { name: 'Market scope' });
  const category = page.getByRole('tablist', { name: 'Market category' });
  await expect(scope).toHaveCount(1);
  await expect(category.getByRole('tab', { name: /^Overview/, selected: true })).toBeVisible();
  await expect(widget.getByRole('heading', { name: 'Daily movers' })).toBeVisible();
  await expect(widget.getByText('No daily gainers in the tracked market.')).toBeVisible();
  await page.getByRole('tab', { name: 'Catalog', exact: true }).tap();
  imported = true;
  await page.clock.fastForward(6 * 60_000);
  await marketTab.tap();
  const leading = widget.getByRole('button', { name: /View Flareon, Jungle, Lightly Played/ });
  await expect(widget.getByText(/All raw conditions/)).toBeVisible();
  await expect(leading.getByText('$150.00', { exact: true })).toBeVisible();
  await expect(leading.getByText('Price from Dec 2, 2026')).toBeVisible();
  await expect(leading.getByText('+$30.00', { exact: true })).toBeVisible();
  await expect(leading.getByText('+25.00%', { exact: true })).toBeVisible();
  expect(ownedRequests).toBe(0);

  await widget.getByRole('button', { name: 'Next daily movers' }).tap();
  await expect(widget.getByRole('button', { name: 'Previous daily movers' })).toBeEnabled();
  await widget.getByRole('button', { name: 'Previous daily movers' }).tap();
  const detailRequest = page.waitForRequest((request) => {
    const url = new URL(request.url());
    return url.pathname === '/api/catalog/listings' && url.searchParams.get('variant_id') === flareon.variantId && url.searchParams.get('condition') === flareon.condition;
  });
  await leading.tap();
  await detailRequest;
  await expect(page.getByRole('heading', { name: 'Flareon', exact: true })).toBeVisible();
  await expect(page.getByRole('tab', { name: '1D', exact: true, selected: true })).toBeVisible();
  await page.getByRole('button', { name: 'Close card details' }).tap();

  const marketFilters = page.getByRole('button', { name: 'Market filters' });
  await marketFilters.tap();
  const trendsRequest = page.waitForRequest((request) => {
    const url = new URL(request.url());
    return url.pathname === '/api/market/overview' && url.searchParams.get('condition') === 'Moderately Played';
  });
  await page.getByRole('button', { name: 'Filter market analysis by condition' }).tap();
  await page.getByRole('menuitem', { name: 'Moderately Played', exact: true }).tap();
  await trendsRequest;
  await expect(leading).toBeVisible();

  await scope.getByRole('tab', { name: 'My cards', exact: true }).tap();
  await expect(scope).toHaveCount(1);
  await expect(widget.getByText('No daily gainers in your collection.')).toBeVisible();
  await widget.getByRole('tab', { name: 'Decliners', exact: true }).tap();
  const ownedCard = widget.getByRole('button', { name: /View Shining Mewtwo, Neo Destiny, Lightly Played.*2 owned/ });
  await expect(ownedCard.getByText('-$60.00', { exact: true })).toBeVisible();
  await expect(widget.getByText(/8 of 10 copies compared/)).toBeVisible();
  await expect(widget.getByText(/Previous prices kept for 6 copies/)).toBeVisible();
  await ownedCard.tap();
  await expect(page.getByText('Lightly Played · 2 in Binder')).toBeVisible();
  await page.getByRole('button', { name: 'Close card details' }).tap();

  await widget.getByRole('button', { name: 'See all daily movers' }).tap();
  await expect(widget).toHaveCount(0);
  await expect(page.getByRole('tab', { name: 'My cards', exact: true, selected: true })).toBeVisible();
  await expect(page.getByRole('tab', { name: '1D', exact: true, selected: true })).toBeVisible();
  await expect(page.getByRole('tab', { name: 'Decliners', exact: true, selected: true })).toBeVisible();
  await expect(page.getByRole('button', { name: /Shining Mewtwo.*2 owned/ })).toBeVisible();

  await category.getByRole('tab', { name: /^Overview/ }).tap();
  await expect(widget.getByRole('tab', { name: 'Decliners', exact: true, selected: true })).toBeVisible();
  await scope.getByRole('tab', { name: 'All cards', exact: true }).tap();
  await expect(widget.getByText('Vaporeon', { exact: true })).toBeVisible();
  await widget.getByRole('tab', { name: 'Gainers', exact: true }).tap();
  const results = page.waitForRequest((request) => {
    const url = new URL(request.url());
    return url.pathname === '/api/market/movements' && url.searchParams.get('period') === '1d'
      && url.searchParams.get('direction') === 'gainers' && url.searchParams.get('condition') === 'all' && url.searchParams.get('limit') === '24';
  });
  await widget.getByRole('button', { name: 'See all daily movers' }).tap();
  await results;
  await expect(page.getByRole('tab', { name: 'All cards', exact: true, selected: true })).toBeVisible();
  await expect(page.getByText('Card movement', { exact: true })).toBeVisible();
  await expect(marketFilters).toContainText('All conditions');
  await expect(page.getByRole('button', { name: /^Flareon, Jungle.*Lightly Played/ })).toBeVisible();
  await page.getByRole('button', { name: 'Filter card movement by condition' }).tap();
  const damagedRequest = page.waitForRequest((request) => {
    const url = new URL(request.url());
    return url.pathname === '/api/market/movements' && url.searchParams.get('condition') === 'Damaged';
  });
  await page.getByRole('menuitem', { name: 'Damaged', exact: true }).tap();
  await damagedRequest;
  await expect(page.getByRole('button', { name: /^Jolteon, Jungle.*Damaged/ })).toBeVisible();

  await page.getByRole('tab', { name: 'Catalog', exact: true }).tap();
  await expect(widget).toHaveCount(0);
  await marketTab.tap();
  await expect(category.getByRole('tab', { name: /^Overview/, selected: true })).toBeVisible();
  await expect(widget.getByRole('heading', { name: 'Daily movers' })).toBeVisible();
  await expect(marketFilters).toContainText('Moderately Played');
});
