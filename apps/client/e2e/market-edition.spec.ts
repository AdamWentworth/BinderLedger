import { expect, test } from '@playwright/test';

test.use({ viewport: { height: 844, width: 390 } });

const mover = {
  cardId: 'jungle-flareon',
  cardName: 'Flareon',
  cardNumber: '19/64',
  changeAmount: 18,
  changePercent: 12,
  condition: 'Near Mint',
  edition: 'First Edition',
  endDate: '2026-08-26',
  endPrice: 168,
  imageUrl: null,
  observationCount: 30,
  printing: 'First Edition Holofoil',
  setId: 'jungle-pokemon',
  setLogoUrl: null,
  setName: 'Jungle',
  setSymbolUrl: null,
  signal: 'regular',
  startDate: '2026-07-26',
  startPrice: 150,
  variantId: 'jungle-flareon-first-edition-nm',
};

const decline = {
  ...mover,
  cardId: 'jungle-vaporeon',
  cardName: 'Vaporeon',
  cardNumber: '12/64',
  changeAmount: -20,
  changePercent: -10,
  endPrice: 180,
  startPrice: 200,
  edition: 'Unlimited',
  printing: 'Unlimited Holofoil',
  variantId: 'jungle-vaporeon-unlimited-nm',
};

test('edition scope refreshes the complete market overview', async ({ page }) => {
  await page.route('**/api/**', async (route) => {
    const url = new URL(route.request().url());
    let body: unknown;

    if (url.pathname === '/api/health') {
      body = { buildSha: 'e2e', status: 'ok' };
    } else if (url.pathname === '/api/catalog/sets') {
      body = {
        sets: [
          {
            cardCount: 64,
            declaredCardCount: 64,
            editionPrintingCounts: { 'First Edition': 64, Unlimited: 64 },
            editions: ['First Edition', 'Unlimited'],
            id: 'jungle-pokemon',
            logoUrl: null,
            maximumPrice: 168,
            minimumPrice: 1,
            name: 'Jungle',
            printingCount: 128,
            releaseDate: '1999-06-16',
            sharedCardCount: 0,
            sharedPrintingCount: 0,
            symbolUrl: null,
            variantCount: 128,
          },
        ],
      };
    } else if (url.pathname === '/api/market/overview') {
      const firstEdition = url.searchParams.get('edition') === 'First Edition';
      const period = url.searchParams.get('period');
      const losers = firstEdition ? [] : [decline];
      body = {
        condition: 'Near Mint',
        gainers: [mover],
        losers,
        period,
        rank: 'amount',
        sets: [
          {
            changeAmount: 18,
            changePercent: 12,
            edition: 'First Edition',
            endValue: 168,
            logoUrl: null,
            setId: 'jungle-pokemon',
            setName: 'Jungle',
            startValue: 150,
            symbolUrl: null,
            variantCount: firstEdition ? 1 : 2,
          },
        ],
        summary: {
          asOf: '2026-08-26',
          evaluatedVariants: firstEdition ? 1 : 2,
          fallingVariants: losers.length,
          medianChangeAmount: 18,
          medianChangePercent: 12,
          risingVariants: 1,
          unchangedVariants: 0,
        },
      };
    } else if (url.pathname === '/api/market/movements') {
      body = {
        condition: 'Near Mint',
        direction: 'all',
        limit: 24,
        movements: [mover],
        offset: 0,
        period: '1m',
        rank: 'amount',
        total: 1,
      };
    } else if (url.pathname.includes('/api/market/variants/')) {
      const card = url.pathname.includes(decline.variantId) ? decline : mover;
      body = {
        ...card,
        points: [
          { date: card.startDate, price: card.startPrice },
          { date: card.endDate, price: card.endPrice },
        ],
        period: url.searchParams.get('period'),
      };
    } else {
      body = {};
    }

    await route.fulfill({ body: JSON.stringify(body), contentType: 'application/json' });
  });

  await page.goto('/market');
  const daily = page.getByTestId('daily-movers-preview');
  const trends = page.getByRole('heading', { name: 'Market trends' });
  await expect(daily.getByRole('heading', { name: 'Daily movers' })).toBeVisible();
  await expect(trends).toBeVisible();
  await expect(page.getByText(/Each printing counts once/)).toBeVisible();
  expect((await daily.boundingBox())!.y).toBeLessThan((await trends.boundingBox())!.y);
  await expect(page.getByRole('heading', { name: 'Market breadth' })).toBeVisible();
  await expect(page.getByText('Top gainers', { exact: true })).toHaveCount(0);
  await expect(page.getByText('Top decliners', { exact: true })).toHaveCount(0);

  await page.getByRole('button', { name: 'Choose a card for price history' }).click();
  const selectedHistory = page.waitForRequest((request) => request.url().includes(`/api/market/variants/${decline.variantId}/history?period=1m`));
  await page.getByRole('menuitem', { name: /Vaporeon · Jungle/ }).click();
  await selectedHistory;
  await expect(page.getByRole('button', { name: 'Open Vaporeon card details' })).toBeVisible();

  const filters = page.getByRole('button', { name: 'Market filters', exact: true });
  await expect(filters).toContainText('All editions');
  await expect(page.getByText('Edition scope', { exact: true })).toHaveCount(0);
  const priceChart = page.getByText('Price history', { exact: true });
  const metric = page.getByText('Compared through', { exact: true });
  await expect(priceChart).toBeVisible();
  expect((await priceChart.boundingBox())!.y).toBeLessThan((await metric.boundingBox())!.y);
  await filters.click();
  await expect(page.getByText('Edition scope')).toBeVisible();
  await page.getByRole('button', { name: 'Filter market analysis by condition' }).click();
  await page.getByRole('menuitem', { name: 'Near Mint', exact: true }).click();
  await expect(page.getByText('2 fresh variants / All editions')).toBeVisible();

  const firstEditionRequest = page.waitForRequest((request) => {
    const url = new URL(request.url());
    return (
      url.pathname === '/api/market/overview' &&
      url.searchParams.get('edition') === 'First Edition'
    );
  });
  await page.getByRole('tab', { name: 'First Edition only' }).click();
  await firstEditionRequest;

  await expect(page.getByText('1 fresh variant / First Edition')).toBeVisible();

  await page.getByRole('tab', { name: /^Sets\./ }).click();
  await expect(page.getByText(/First Edition \/ Near Mint \/ Past month/)).toBeVisible();
  await expect(page.getByText('64 catalog printings / 1 tracked')).toBeVisible();

  const setDrillRequest = page.waitForRequest((request) => {
    const url = new URL(request.url());
    return (
      url.pathname === '/api/market/movements' &&
      url.searchParams.get('set_id') === 'jungle-pokemon' &&
      url.searchParams.get('edition') === 'First Edition'
    );
  });
  await page.getByRole('button', { name: /^Jungle, First Edition\./ }).click();
  await setDrillRequest;
  await expect(page.getByText(/1 of 64 tracked printings/)).toBeVisible();
  await page.getByRole('button', { name: 'Return to all set rankings' }).click();

  const cardMovementRequest = page.waitForRequest((request) => {
    const url = new URL(request.url());
    return (
      url.pathname === '/api/market/movements' &&
      url.searchParams.get('edition') === 'First Edition'
    );
  });
  await page.getByRole('tab', { name: /^Cards\./ }).click();
  await cardMovementRequest;
  await expect(
    page.getByText('1 of 1 printings / First Edition / All sets'),
  ).toBeVisible();

  await page.getByRole('tab', { name: /^Overview\./ }).click();
  await expect(filters).toContainText('First Edition');
  await filters.click();
  await expect(page.getByText('Edition scope', { exact: true })).toHaveCount(0);
  await page.setViewportSize({ width: 1440, height: 900 });
  await expect(page.getByRole('tab', { name: 'First Edition only', selected: true })).toBeVisible();
});
