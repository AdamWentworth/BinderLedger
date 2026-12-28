import { expect, test } from '@playwright/test';

import type { WatchedCard, WatchlistOverview } from '../src/lib/api';

test.use({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });

test('puts watched cards before their chart on a phone and opens the selected history', async ({ page }) => {
  const first: WatchedCard = {
    itemId: 1, cardId: 'charizard', cardName: 'Charizard', cardNumber: '4/102',
    setId: 'base', setName: 'Base Set', imageUrl: null, edition: 'Unlimited', finish: 'Holofoil',
    language: 'English', condition: 'Near Mint', variantId: 'charizard-nm', printing: 'Holofoil',
    currentPrice: 300, valuationKind: 'condition', startPrice: 285, endPrice: 300,
    changeAmount: 15, changePercent: 5.26, startDate: '2026-11-01', endDate: '2026-12-01',
    observationCount: 31, signal: 'regular', priceQuality: { status: 'current', asOf: '2026-12-01', reason: null },
  };
  const second = { ...first, itemId: 2, cardId: 'blastoise', cardName: 'Blastoise', cardNumber: '2/102', variantId: 'blastoise-nm' };
  const overview: WatchlistOverview = {
    id: 'default', name: 'Watchlist', condition: 'Near Mint', period: '1m',
    summary: {
      asOf: '2026-12-01', cardCount: 2, setCount: 1, pricedCardCount: 2, currentCardValue: 600,
      risingItems: 3, fallingItems: 0, unchangedItems: 0,
    },
    cards: [first, second], sets: [{
      itemId: 3, setId: 'base', setName: 'Base Set', edition: 'Unlimited', symbolUrl: null,
      condition: 'Near Mint', currentValue: 600, cardCount: 3, pricedCards: 3, warningCards: 0,
      estimatedCards: 0, historyCardCount: 2, changeEstimated: true,
      startDate: '2026-11-01', endDate: '2026-12-01', startPrice: 500, endPrice: 550,
      changeAmount: 50, changePercent: 10, observationCount: 20, signal: 'regular',
    }],
  };
  await page.route('**/api/watchlists/default?*', (route) => route.fulfill({ json: overview }));
  await page.route('**/api/market/variants/*/history?*', (route) => {
    const card = route.request().url().includes('blastoise-nm') ? second : first;
    return route.fulfill({ json: {
      ...card, period: '1m', points: [{ date: '2026-11-01', price: 285 }, { date: '2026-12-01', price: 300 }],
    } });
  });

  await page.goto('/watchlist');
  await expect(page.getByText('Est. +10.00%')).toBeVisible();
  await expect(page.getByText('History covers 2 of 3 cards')).toBeVisible();
  const watched = page.getByText('Watched cards', { exact: true });
  const chart = page.getByText('Tracked history', { exact: true });
  await expect(watched).toBeInViewport();
  expect((await watched.boundingBox())!.y).toBeLessThan((await chart.boundingBox())!.y);
  await page.getByRole('button', { name: 'Show Blastoise price history' }).tap();
  await expect(chart).toBeInViewport();
  await expect(page.getByText('Blastoise', { exact: true })).toHaveCount(2);
});
