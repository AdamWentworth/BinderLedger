import { expect, test } from '@playwright/test';

import type { CollectionEntryAddition } from '../src/lib/api';

const listing = {
  cardId: 'base-charizard',
  currentPrice: 6599.99,
  edition: 'First Edition',
  finish: 'Holofoil',
  id: 'base-charizard:first-edition:holofoil:english',
  imageUrl: null,
  language: 'English',
  name: 'Charizard',
  number: '4/102',
  priceQuality: { asOf: '2026-08-26', reason: null, status: 'current' },
  rarity: 'Rare Holo',
  selectedVariantId: 'base-charizard-nm',
  setId: 'base-set',
  setName: 'Base Set',
  tcgplayerProductId: null,
  valuationKind: 'ungraded_reference',
  valuationReferences: [],
  variants: [
    {
      condition: 'Near Mint',
      currentPrice: 699.99,
      edition: 'First Edition',
      finish: 'Holofoil',
      id: 'base-charizard-nm',
      language: 'English',
      printing: 'First Edition Holofoil',
      sourceProvider: 'CI fixture',
    },
  ],
};

test('browses the catalog and opens the shared card detail overlay', async ({ page }) => {
  const pageErrors: string[] = [];
  const attempts: CollectionEntryAddition[] = [];
  page.on('pageerror', (error) => pageErrors.push(error.message));

  await page.route('**/api/**', async (route) => {
    const path = new URL(route.request().url()).pathname;
    let body: unknown;

    if (path === '/api/catalog/sets') {
      body = {
        sets: [
          {
            cardCount: 1,
            declaredCardCount: 102,
            editions: ['First Edition'],
            id: 'base-set',
            logoUrl: null,
            maximumPrice: 699.99,
            minimumPrice: 699.99,
            name: 'Base Set',
            printingCount: 1,
            releaseDate: '1999-01-09',
            sharedCardCount: 0,
            sharedPrintingCount: 0,
            symbolUrl: null,
            variantCount: 1,
          },
        ],
      };
    } else if (path === '/api/catalog/listings') {
      body = {
        limit: 24,
        listings: [listing],
        offset: 0,
        pricing: { asOf: '2026-08-26', currency: 'USD' },
        total: 1,
      };
    } else if (path === '/api/collection') {
      body = {
        folders: [{ id: 1, name: 'Binder', coverUrl: null, coverEntryId: null }],
        entries: [
          { ...listing, folder: 'Binder', quantity: 2 },
          { ...listing, folder: 'Binder', quantity: 5, edition: 'Unlimited' },
        ],
      };
    } else if (path === '/api/collection/entries') {
      attempts.push(route.request().postDataJSON());
      if (attempts.length === 1) {
        await route.fulfill({ status: 503, json: { error: 'Try again shortly.' } });
      } else {
        await route.fulfill({ status: 201, json: { id: 47 } });
      }
      return;
    } else if (path === '/api/watchlists/default/items') {
      body = { cards: [], id: 'default', sets: [] };
    } else if (path === '/api/market/variants/base-charizard-nm/history') {
      body = {
        cardId: 'base-charizard',
        cardName: 'Charizard',
        cardNumber: '4/102',
        changeAmount: 13.99,
        changePercent: 2.04,
        condition: 'Near Mint',
        endPrice: 699.99,
        imageUrl: null,
        period: '1m',
        points: [
          { date: '2026-07-26', price: 686 },
          { date: '2026-08-26', price: 699.99 },
        ],
        printing: 'First Edition Holofoil',
        setId: 'base-set',
        setName: 'Base Set',
        signal: 'regular',
        startPrice: 686,
        variantId: 'base-charizard-nm',
      };
    } else {
      body = {};
    }

    await route.fulfill({ body: JSON.stringify(body), contentType: 'application/json' });
  });

  // Exercise Expo Router's query parser so the pinned query-string security
  // override cannot drift into a runtime-incompatible release unnoticed.
  await page.goto('/?source=security%20check');
  expect(pageErrors).toEqual([]);
  await expect(page).toHaveTitle('Catalog · BinderLedger');
  await expect(page.locator('link[rel~="icon"]')).toHaveAttribute(
    'href',
    '/favicon.ico?v=20260826-brand-2',
  );
  await expect(page.getByText('Card catalog')).toBeVisible();
  await expect(page.getByText('1-1 of 1 printings')).toBeVisible();
  await page.setViewportSize({ width: 390, height: 844 });

  const card = page.getByRole('button', { name: /Open Charizard/ });
  await expect(card).toBeVisible();
  await expect.poll(() => card.getByText('$6,599.99', { exact: true }).evaluate((price) => {
    const range = document.createRange();
    range.selectNodeContents(price);
    const bounds = price.closest('button,[role="button"]')!.getBoundingClientRect();
    const text = range.getBoundingClientRect();
    return text.right <= bounds.right && text.bottom <= bounds.bottom;
  })).toBe(true);
  await expect(card.getByTestId('catalog-card-image-frame')).toHaveCSS(
    'background-color',
    'rgb(8, 33, 63)',
  );
  await card.click();

  await expect(page.getByText('Base Set / 4/102 / Rare Holo')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Close card details' })).toBeVisible();
  const add = page.getByRole('button', { name: 'Add to Collection', exact: true });
  await add.click();
  await expect(page.getByText('2 already owned')).toBeVisible();
  await expect(page.getByText('First Edition · Holofoil · English', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Condition', exact: true }).click();
  await page.getByRole('menuitem', { name: 'Lightly Played', exact: true }).click();
  await page.getByRole('textbox', { name: 'Quantity', exact: true }).fill('3');
  await page.getByRole('button', { name: 'Add purchase details', exact: true }).click();
  await page.getByRole('textbox', { name: 'Paid per card (USD)' }).fill('24.00');
  await add.click();
  await expect(page.getByText('Try again shortly.')).toBeVisible();
  await add.click();
  await expect(page.getByText('Added 3 cards to Binder.')).toBeVisible();
  expect(attempts).toHaveLength(2);
  expect(attempts[1]).toEqual(attempts[0]);
  expect(attempts[0]).toMatchObject({
    cardId: 'base-charizard', setId: 'base-set', folderId: 1, quantity: 3,
    printing: { edition: 'First Edition', finish: 'Holofoil', language: 'English' },
    condition: 'Lightly Played', purchaseAmount: '24.00', purchasedOn: null,
  });
});

test('keeps the selected set and edition when switching between mobile and desktop', async ({ page }) => {
  const fossil = {
    cardCount: 62, declaredCardCount: 62, editions: ['First Edition', 'Unlimited'],
    id: 'fossil-pokemon', name: 'Fossil', printingCount: 124, sharedPrintingCount: 0,
    sharedCardCount: 0, releaseDate: '1999-10-10', logoUrl: null, symbolUrl: null,
    maximumPrice: 100, minimumPrice: 1, variantCount: 620,
  };
  await page.route('**/api/**', async (route) => {
    const url = new URL(route.request().url());
    if (url.pathname === '/api/catalog/sets') {
      await route.fulfill({ json: { sets: [fossil] } });
    } else if (url.pathname === '/api/catalog/listings') {
      const edition = url.searchParams.get('edition');
      const name = edition ? `${edition} Aerodactyl` : 'Aerodactyl';
      await route.fulfill({ json: {
        listings: [{ ...listing, name, edition: edition ?? 'Unlimited', setName: fossil.name, setId: fossil.id }],
        offset: 0, limit: 24, total: 1, pricing: null,
      } });
    } else {
      await route.fulfill({ json: { cards: [], sets: [], entries: [], folders: [] } });
    }
  });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/');
  await page.getByRole('tab', { name: /Fossil/ }).click();
  const edition = page.getByRole('tab', { name: /First Edition/ });
  const request = page.waitForRequest((r) => {
    const url = new URL(r.url());
    return url.pathname === '/api/catalog/listings' && url.searchParams.get('edition') === 'First Edition';
  });
  await edition.click();
  expect(new URL((await request).url()).searchParams.get('set_id')).toBe(fossil.id);
  await expect(page.getByRole('button', { name: /Open First Edition Aerodactyl/ })).toBeVisible();
  await page.getByRole('tab', { name: 'Compact card size' }).click();
  await page.setViewportSize({ width: 1440, height: 960 });
  await expect(page.getByRole('tab', { name: /First Edition, 62 printings/, selected: true })).toBeVisible();
  await expect(page.getByRole('tab', { name: 'Near Mint', selected: true })).toBeVisible();
  await expect(page.getByRole('tab', { name: 'Compact card size', selected: true })).toBeVisible();
  await page.getByRole('tab', { name: /Unlimited, 62 printings/ }).click();
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(page.getByRole('tab', { name: /Unlimited/, selected: true })).toBeVisible();
  await expect(page.getByRole('button', { name: /Open Unlimited Aerodactyl/ })).toBeVisible();
});

test('explains carried prices and distinguishes recorded days in set history', async ({ page }) => {
  const set = {
    id: 'example', name: 'Example', editions: ['Unlimited'], cardCount: 3, sharedCardCount: 0,
    printingCount: 3, variantCount: 15, sharedPrintingCount: 0, minimumPrice: 5, maximumPrice: 20,
  };
  const points = [
    { date: '2026-06-09', price: 25, cardCount: 2, carriedCards: 0, oldestPriceDays: 0 },
    { date: '2026-06-10', price: 25, cardCount: 2, carriedCards: 2, oldestPriceDays: 1 },
    { date: '2026-06-11', price: 28, cardCount: 2, carriedCards: 1, oldestPriceDays: 2 },
  ];
  await page.route('**/api/**', async (route) => {
    const url = new URL(route.request().url());
    if (url.pathname === '/api/catalog/sets/example/pricing') {
      const period = url.searchParams.get('period');
      await route.fulfill({ json: {
        set, edition: 'Unlimited', condition: 'Near Mint', period, cards: [],
        summary: {
          totalValue: 28, averagePrice: 14, minimumPrice: 8, maximumPrice: 20,
          currentCards: 2, historicalCards: 0, estimatedCards: 0, warningCards: 0,
          unavailableCards: 1, pricedCards: 2, cardCount: 3, complete: false,
        },
        points: period === '1d' ? points.slice(-2) : points,
      } });
    } else {
      await route.fulfill({ json: {
        sets: url.pathname === '/api/catalog/sets' ? [set] : [], listings: [], cards: [], total: 0,
      } });
    }
  });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/');
  await page.getByRole('tab', { name: 'Sets', exact: true }).click();
  await page.getByRole('button', { name: 'Open Example set pricing' }).click();
  await expect(page.getByText('Estimated $28.00')).toBeVisible();
  await expect(page.getByText('Estimated change over 2 days')).toBeVisible();
  await expect(page.getByText(/History covers 2 of 3 cards/)).toBeVisible();
  await expect(page.getByText(/1 of 2 prices carried forward.*2 days old/)).toBeVisible();
  const chart = page.getByLabel('Price chart with 3 daily values, 2 estimated');
  await chart.click({ position: { x: 10, y: 100 } });
  await expect(page.getByText('All prices were recorded on this day.')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Previous day' })).toBeDisabled();
  await page.getByRole('button', { name: 'Next day' }).click();
  await expect(page.getByText(/2 of 2 prices carried forward.*1 day old/)).toBeVisible();
  await page.setViewportSize({ width: 1440, height: 960 });
  await page.getByRole('tab', { name: '1D', exact: true }).click();
  await expect(page.getByText('Estimated change over 1 day')).toBeVisible();
  await expect(page.getByText('Estimated $28.00')).toBeVisible();
  await page.getByRole('button', { name: 'Previous day' }).click();
  await expect(page.getByText('Estimated $25.00')).toBeVisible();
});
