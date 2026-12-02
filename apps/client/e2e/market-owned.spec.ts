import { expect, test } from '@playwright/test';

import type { CollectionEntry, OwnedMarketMover } from '../src/lib/api';

test.use({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });

test('opens owned price movers from Collection and keeps the range when switching Market scopes', async ({ page }) => {
  const entry: CollectionEntry = {
    id: 1, cardId: 'pikachu', cardName: 'Pikachu', number: '58/102', setName: 'Base Set', setSymbolUrl: null,
    imageUrl: null, artworkUrl: null, folder: 'Binder', quantity: 3,
    edition: 'Unlimited', finish: 'Normal', language: 'English', condition: 'Lightly Played',
    grader: null, grade: null, purchaseAmount: null, purchasedOn: null, unitPrice: 12, priceDate: null,
  };
  const positive: OwnedMarketMover = {
    entryId: entry.id, quantity: entry.quantity, cardId: entry.cardId, cardName: entry.cardName, cardNumber: entry.number,
    setId: 'base', setName: entry.setName, setLogoUrl: null, setSymbolUrl: null, imageUrl: null,
    variantId: 'pikachu-lp', edition: 'Unlimited', printing: 'Unlimited / Normal / English', condition: 'Lightly Played',
    startPrice: 9, endPrice: 12, changeAmount: 3, changePercent: 33.33, startDate: '2026-11-01', endDate: '2026-12-01',
    observationCount: 2, signal: 'regular',
  };
  const negative: OwnedMarketMover = {
    ...positive, entryId: 2, variantId: 'charizard-psa7', cardId: 'charizard', cardName: 'Charizard',
    setId: 'jungle', setName: 'Jungle', quantity: 1, condition: 'PSA 7', startPrice: 105, endPrice: 90,
    endDate: '2026-11-30', changeAmount: -15, changePercent: -14.29,
  };
  const unchanged: OwnedMarketMover = { ...positive, entryId: 3, cardId: 'eevee', cardName: 'Eevee', variantId: 'eevee-lp',
    quantity: 2, startPrice: 10, endPrice: 10, endDate: '2026-11-30', changeAmount: 0, changePercent: 0 };
  let allMarketRequests = 0;
  const periods = new Set<string>();
  await page.route('**/api/collection', (route) => route.fulfill({
    json: { folders: [{ id: 1, name: 'Binder', coverUrl: null, coverEntryId: null }], entries: [entry] },
  }));
  await page.route('**/api/collection/entries/1/pricing', (route) => route.fulfill({ json: null }));
  await page.route('**/api/catalog/sets', (route) => route.fulfill({ json: { sets: [] } }));
  await page.route('**/api/market/owned-movements?*', (route) => {
    const period = new URL(route.request().url()).searchParams.get('period')!;
    periods.add(period);
    return route.fulfill({ json: {
      period, asOf: '2026-12-01', ownedCopies: 6, comparedCopies: 4, carriedForwardCopies: period === '1d' ? 2 : 0,
      movers: period === '1d' ? [positive] : [positive, negative],
      holdings: [
        { ...positive, hasComparison: true, carriedForward: false },
        { ...negative, hasComparison: period !== '1d', carriedForward: false },
        { ...unchanged, hasComparison: period === '1d', carriedForward: period === '1d' },
      ],
    } });
  });
  await page.route('**/api/market/variants/pikachu-lp/history?*', (route) => route.fulfill({ json: {
    ...positive, period: '1y', points: [{ date: '2026-11-01', price: 9 }, { date: '2026-12-01', price: 12 }],
  } }));
  await page.route('**/api/market/owned-entries/2/graded-history?*', (route) => route.fulfill({ json: {
    ...negative, period: '1y', points: [{ date: '2026-11-01', price: 105 }, { date: negative.endDate, price: 90 }],
  } }));
  await page.route('**/api/market/movements?*', (route) => {
    allMarketRequests++;
    const period = new URL(route.request().url()).searchParams.get('period');
    return route.fulfill({ json: { period, rank: 'amount', condition: 'Near Mint', movements: [], total: 0, offset: 0, limit: 24 } });
  });

  await page.goto('/collection');
  await page.getByRole('button', { name: 'My price movers', exact: true }).tap();
  const myCards = page.getByRole('tab', { name: 'My cards', exact: true });
  await expect(myCards).toHaveAttribute('aria-selected', 'true');
  await expect(page.getByRole('tab', { name: /^Cards\./, selected: true })).toBeVisible();
  await expect(page.getByTestId('daily-movers-preview')).toHaveCount(0);
  await expect(page.getByText('4 of 6 copies compared')).toBeVisible();
  await expect(page.getByText('Compared through Dec 1, 2026')).toBeVisible();
  expect(allMarketRequests).toBe(0);
  const card = page.getByRole('button', { name: /Pikachu.*Lightly Played.*3 owned/ });
  await expect(card).toBeVisible();
  const charizard = page.getByRole('button', { name: /Charizard.*PSA 7.*1 owned/ });
  await expect(charizard).toBeVisible();
  await expect(charizard.getByText('Carried forward from Nov 30, 2026')).toBeVisible();
  await expect(card.getByText('Price from Dec 1, 2026')).toBeVisible();

  await page.getByRole('tab', { name: '1D', exact: true }).tap();
  await expect(charizard).toHaveCount(0);
  await expect(page.getByText('Previous prices kept for 2 copies')).toBeVisible();
  await page.getByRole('tab', { name: '1W', exact: true }).tap();
  await expect(charizard).toBeVisible();
  const search = page.getByRole('textbox', { name: 'Search card, number, or set' });
  await search.fill('Pikachu');
  await expect(charizard).toHaveCount(0);
  await search.clear();
  await page.getByRole('tab', { name: '1Y', exact: true }).tap();
  await expect(page.getByRole('tab', { name: '1Y', exact: true, selected: true })).toBeVisible();
  await page.getByRole('tab', { name: 'Decliners', exact: true }).tap();
  await expect(card).toHaveCount(0);
  await expect(charizard).toBeVisible();
  await page.getByRole('tab', { name: 'Gainers', exact: true }).tap();
  await expect(charizard).toHaveCount(0);
  await card.tap();
  await page.getByRole('button', { name: 'Open Pikachu card details', exact: true }).tap();
  await expect(page.getByRole('heading', { name: 'Pikachu', exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Close card details', exact: true }).tap();
  expect([...periods]).toEqual(['1m', '1d', '1w', '1y']);

  await page.getByRole('tab', { name: /^Overview\./ }).tap();
  await expect(page.getByRole('heading', { name: 'Market trends', exact: true })).toBeVisible();
  await expect(page.getByText('2 owned versions / All editions')).toBeVisible();
  const allHistory = page.waitForRequest((request) => request.url().includes('/api/market/owned-movements?period=all&include=holdings'));
  await page.getByRole('tab', { name: 'All', exact: true }).tap();
  await allHistory;
  await page.getByRole('tab', { name: '1Y', exact: true }).tap();
  await page.getByRole('tab', { name: /^Sets\./ }).tap();
  await expect(page.getByText('Set rankings', { exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: /^Base Set, Unlimited\. 3 of 5 owned copies compared/ })).toBeVisible();
  const jungleBasket = page.getByRole('button', { name: /^Jungle, Unlimited\. 1 of 1 owned copies compared/ });
  await expect(jungleBasket.getByText('Previous prices kept for 1 copy')).toBeVisible();
  await jungleBasket.tap();
  await expect(page.getByText('Cards in Jungle', { exact: true })).toBeVisible();
  const gradeHistory = page.waitForRequest((request) => request.url().includes('/api/market/owned-entries/2/graded-history?period=1y'));
  await charizard.tap();
  await gradeHistory;
  await expect(page.getByText('Carried forward from Nov 30, 2026', { exact: true })).toHaveCount(2);
  await expect(page.getByRole('button', { name: 'Open Charizard card details', exact: true })).toBeVisible();
  await page.getByRole('tab', { name: /^Cards\./ }).tap();

  const allCards = page.getByRole('tab', { name: 'All cards', exact: true });
  const globalRequest = page.waitForRequest((request) => request.url().includes('/api/market/movements?period=1y'));
  await allCards.tap();
  await globalRequest;
  await expect(allCards).toHaveAttribute('aria-selected', 'true');
  await expect(page.getByRole('tab', { name: /^Overview/ })).toBeVisible();
  await expect(page.getByRole('tab', { name: '1Y', exact: true, selected: true })).toBeVisible();
});
