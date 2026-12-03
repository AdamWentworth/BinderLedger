import { type CDPSession, expect, test } from '@playwright/test';

import type { CollectionEntry, CollectionValueMovement } from '../src/lib/api';

test.use({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });

const common: Omit<CollectionEntry, 'id' | 'cardId' | 'cardName' | 'folder' | 'quantity' | 'unitPrice'> = {
  number: '4/102',
  setName: 'Base Set',
  setSymbolUrl: null,
  imageUrl: null,
  artworkUrl: null,
  edition: 'Unlimited',
  finish: 'Holofoil',
  language: 'English',
  condition: 'Near Mint',
  grader: null,
  grade: null,
  purchaseAmount: null,
  purchasedOn: null,
  priceDate: null,
};

type TouchPoint = { x: number; y: number };

async function touchDrag(touch: CDPSession, from: TouchPoint, to: TouchPoint) {
  await touch.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [from] });
  for (let step = 1; step <= 8; step++) {
    const fraction = step / 8;
    const point = { x: from.x + (to.x - from.x) * fraction, y: from.y + (to.y - from.y) * fraction };
    await touch.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [point] });
  }
  await touch.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
}

test('scrolls from a folder body and saves a reorder started on its handle', async ({ page }) => {
  const folders = ['Binder', 'Trades', 'Promos', 'Extras', 'Sealed', 'Archive'].map((name, index) => ({
    id: index + 1, name, coverUrl: null, coverEntryId: null,
  }));
  await page.route('**/api/collection', (route) => route.fulfill({ json: { folders, entries: [] } }));
  await page.route('**/api/collection/value-movements?*', (route) => route.fulfill({ json: null }));
  await page.route('**/api/collection/folders/order', async (route) => {
    const { folderIds } = route.request().postDataJSON() as { folderIds: number[] };
    const reordered = folderIds.map((id) => folders.find((folder) => folder.id === id)!);
    folders.splice(0, folders.length, ...reordered);
    await route.fulfill({ status: 204 });
  });

  const touch = await page.context().newCDPSession(page);
  await page.goto('/collection');
  const binder = page.getByRole('button', { name: 'Binder, 0 cards' });
  const trades = page.getByRole('button', { name: 'Trades, 0 cards' });
  const save = page.getByRole('button', { name: 'Save order' });
  await page.getByRole('button', { name: 'Reorder folders' }).tap();
  await expect(save).toBeDisabled();
  await binder.scrollIntoViewIfNeeded();

  const body = (await binder.boundingBox())!;
  const bodyPoint = { x: body.x + body.width / 2, y: body.y + body.height / 2 };
  await touchDrag(touch, bodyPoint, { ...bodyPoint, y: bodyPoint.y - 170 });
  await expect.poll(async () => (await binder.boundingBox())!.y).toBeLessThan(body.y - 60);
  await expect(save).toBeDisabled();

  const handle = page.getByTestId('folder-drag-handle-1');
  await handle.scrollIntoViewIfNeeded();
  const grip = (await handle.boundingBox())!;
  const target = (await trades.boundingBox())!;
  const gripPoint = { x: grip.x + grip.width / 2, y: grip.y + grip.height / 2 };
  await touchDrag(touch, gripPoint, { ...gripPoint, y: target.y + target.height / 2 });
  await expect(save).toBeEnabled();
  const [saved] = await Promise.all([
    page.waitForRequest((request) => request.method() === 'POST' && request.url().endsWith('/folders/order'), { timeout: 5_000 }),
    save.click(),
  ]);
  expect(saved.postDataJSON()).toEqual({ folderIds: [2, 1, 3, 4, 5, 6] });
  await expect(page.getByRole('button', { name: 'Reorder folders' })).toBeVisible();
  expect((await trades.boundingBox())!.y).toBeLessThan((await binder.boundingBox())!.y);
});

test('shows market value change for every folder and keeps the selected period when opening cards', async ({ page }) => {
  await page.route('**/api/collection', (route) => route.fulfill({ json: {
    folders: [
      { id: 1, name: 'Binder', coverUrl: null, coverEntryId: null },
      { id: 2, name: 'Trades', coverUrl: null, coverEntryId: null },
    ],
    entries: [
      { ...common, id: 1, cardId: 'pikachu', cardName: 'Pikachu', folder: 'Binder', quantity: 2, unitPrice: 50, purchaseAmount: '32.00' },
      { ...common, id: 2, cardId: 'charizard', cardName: 'Charizard', folder: 'Trades', quantity: 1, unitPrice: null, purchaseAmount: '20.00' },
    ],
  } }));
  const periods: Record<string, number> = { '1d': -5, '1w': 5, '1m': 10, '1y': 20 };
  await page.route('**/api/collection/value-movements?*', (route) => {
    const period = new URL(route.request().url()).searchParams.get('period')!;
    const changeAmount = periods[period];
    const binder: CollectionValueMovement = {
      ownedCopies: 2, comparedCopies: 2, carriedForwardCopies: period === '1d' ? 1 : 0,
      startValue: 100, endValue: 100 + changeAmount,
      changeAmount, changePercent: changeAmount,
    };
    const trades: CollectionValueMovement = {
      ownedCopies: 1, comparedCopies: 0, carriedForwardCopies: 0, startValue: null, endValue: null, changeAmount: null, changePercent: null,
    };
    return route.fulfill({ json: { period, asOf: '2026-12-02', all: { ...binder, ownedCopies: 3 }, folders: { 1: binder, 2: trades } } });
  });
  await page.goto('/collection');
  const all = page.getByRole('button', { name: 'All my cards', exact: true });
  const binder = page.getByRole('button', { name: 'Binder, 2 cards', exact: true });
  const trades = page.getByRole('button', { name: 'Trades, 1 card', exact: true });
  await expect(all).toHaveAccessibleDescription(/Market value.*Amount paid.*Return vs\. paid.*30-day price change/);
  await expect(all.getByText('$100.00', { exact: true })).toBeVisible();
  await expect(all.getByText('$84.00', { exact: true })).toBeVisible();
  await expect(all.getByText('+56.25%', { exact: true })).toBeVisible();
  await expect(all.getByText('+$10.00', { exact: true })).toBeVisible();
  await expect(all.getByText('+10.00%', { exact: true })).toBeVisible();
  await expect(all).toContainText('2 of 3 priced');
  await expect(all).toContainText('3 of 3 with cost');
  await expect(all).toContainText('2 of 3 with price & cost');
  await expect(all).toContainText('2 of 3 compared');
  await expect(binder).toContainText('2 of 2 compared');
  await expect(trades).toContainText('0 of 1 compared');
  await page.getByRole('tab', { name: '1D', exact: true }).tap();
  await expect(binder).toContainText('1-day price change');
  await expect(binder.getByText('-$5.00', { exact: true })).toBeVisible();
  await expect(binder.getByText('-5.00%', { exact: true })).toBeVisible();
  await expect(page.getByText('Previous prices kept for 1 copy')).toBeVisible();
  await page.getByRole('tab', { name: '1W', exact: true }).tap();
  await expect(binder).toContainText('7-day price change');
  await expect(binder.getByText('+$5.00', { exact: true })).toBeVisible();
  await binder.tap();
  const valueOverview = page.getByRole('button', { name: /Value overview/ });
  await expect(valueOverview).toHaveAttribute('aria-expanded', 'false');
  await expect(valueOverview).toContainText('$100.00');
  await expect(page.getByText('Price change period')).toHaveCount(0);
  await valueOverview.tap();
  await expect(valueOverview).toHaveAttribute('aria-expanded', 'true');
  await expect(page.getByRole('tab', { name: '1W', exact: true, selected: true })).toBeVisible();
  await expect(page.getByText('Market value', { exact: true })).toBeVisible();
  await expect(page.getByText('2 of 2 with price & cost', { exact: true })).toBeVisible();
  await expect(page.getByText('$100.00 → $105.00 for compared copies')).toBeVisible();
  await page.getByRole('textbox', { name: 'Search cards' }).fill('no match');
  await expect(page.getByText('2 of 2 compared')).toBeVisible();
  await page.getByRole('tab', { name: '1Y', exact: true }).tap();
  await expect(page.getByText('1-year price change')).toBeVisible();
  await expect(page.getByText('+$20.00', { exact: true })).toBeVisible();
  await valueOverview.tap();
  await expect(valueOverview).toHaveAttribute('aria-expanded', 'false');
  await expect(page.getByText('1-year price change')).toHaveCount(0);
  await page.getByRole('button', { name: 'All folders' }).tap();
  await all.tap();
  await expect(valueOverview).toHaveAttribute('aria-expanded', 'false');
  await valueOverview.tap();
  await expect(page.getByRole('tab', { name: '1Y', exact: true, selected: true })).toBeVisible();
  await expect(page.getByText('2 of 3 compared')).toBeVisible();
});

test('keeps folder navigation visible while mobile gallery controls scroll away', async ({ page }) => {
  const entries = Array.from({ length: 60 }, (_, index) => ({
    ...common, id: index + 1, cardId: `card-${index + 1}`, cardName: `Card ${index + 1}`,
    folder: 'Binder', quantity: 1, unitPrice: 60 - index,
  }));
  await page.route('**/api/collection', (route) => route.fulfill({ json: {
    folders: [{ id: 1, name: 'Binder', coverUrl: null, coverEntryId: null }],
    entries,
  } }));
  await page.route('**/api/collection/value-movements?*', (route) => route.fulfill({ json: null }));

  await page.setViewportSize({ width: 390, height: 680 });
  await page.goto('/collection?folder=1');
  const heading = page.getByRole('heading', { name: 'Binder', exact: true });
  const back = page.getByRole('button', { name: 'All folders' });
  const folder = page.getByRole('button', { name: 'Binder, 60 cards' });
  const search = page.getByRole('textbox', { name: 'Search cards' });
  const value = page.getByRole('button', { name: /Value overview/ });
  const list = page.getByTestId('collection-card-list');
  await expect(page.getByRole('button', { name: /^Card 1, / })).toBeInViewport();
  await expect(search).toBeInViewport();
  const headingTop = (await heading.boundingBox())!.y;

  await list.evaluate((element) => { element.scrollTop = 950; });
  await expect(search).not.toBeInViewport();
  await expect(value).not.toBeInViewport();
  await expect(back).toBeInViewport();
  expect((await heading.boundingBox())!.y).toBe(headingTop);

  await back.tap();
  await folder.tap();
  await expect.poll(() => list.evaluate((element) => element.scrollTop)).toBeCloseTo(950, 0);
  await list.evaluate((element) => { element.scrollTop = 0; });
  await expect(search).toBeInViewport();
  await expect(value).toBeInViewport();
});

test('slides full card images in filtered gallery order and opens the active card editor', async ({ page }) => {
  const names = ['Venusaur', 'Charizard', 'Blastoise', 'Pikachu', 'Dark Charizard'];
  const entries = names.map((name, index) => ({
    ...common, id: index + 1, cardId: `card-${index + 1}`, cardName: name,
    imageUrl: `/api/catalog/images/viewer-${index + 1}.png`,
    folder: index === 3 ? 'Trades' : 'Binder', quantity: index + 1, unitPrice: 100 - index,
    condition: index === 4 ? 'Lightly Played' : 'Near Mint',
  }));
  await page.route('**/api/collection', (route) => route.fulfill({ json: {
    folders: [
      { id: 1, name: 'Binder', coverUrl: null, coverEntryId: null },
      { id: 2, name: 'Trades', coverUrl: null, coverEntryId: null },
    ],
    entries,
  } }));
  await page.route('**/api/collection/value-movements?*', (route) => route.fulfill({ json: null }));
  await page.route('**/api/collection/entries/*/pricing', (route) => route.fulfill({ json: null }));
  await page.route('**/api/collection/entries/*/printings', (route) => route.fulfill({ json: [] }));
  await page.route('**/api/catalog/images/viewer-*.png', (route) => route.fulfill({
    path: 'assets/images/binderledger-mark-header.png',
  }));

  await page.emulateMedia({ reducedMotion: 'no-preference' });
  const touch = await page.context().newCDPSession(page);
  await page.goto('/collection?folder=1');
  await page.getByRole('button', { name: 'Sort cards' }).tap();
  await page.getByRole('menuitem', { name: 'Card name' }).tap();
  await page.getByRole('button', { name: 'Filter by condition' }).tap();
  await page.getByRole('menuitem', { name: 'Near Mint', exact: true }).tap();
  await page.getByRole('button', { name: /^Charizard, / }).tap();
  const viewer = page.getByTestId('collection-card-viewer');
  const current = page.getByRole('heading', { name: 'Charizard', exact: true });
  await expect(current).toBeVisible();
  await expect(page.getByText('2 of 3', { exact: true })).toBeVisible();
  await expect(viewer.getByAltText('Charizard card image')).toHaveAttribute('src', /\/api\/catalog\/images\/viewer-2\.png$/);
  const originalStage = await viewer.elementHandle();
  const bounds = (await viewer.boundingBox())!;
  expect(bounds.height).toBeGreaterThan(350);
  const center = { x: bounds.x + bounds.width / 2, y: bounds.y + bounds.height / 2 };
  await touchDrag(touch, center, { ...center, x: center.x - 125 });

  await expect(page.getByRole('heading', { name: 'Venusaur', exact: true })).toBeVisible();
  const activeImage = viewer.getByAltText('Venusaur card image');
  await expect(activeImage).toHaveAttribute('src', /\/api\/catalog\/images\/viewer-1\.png$/);
  const landed = (await activeImage.boundingBox())!;
  expect(landed.x + landed.width / 2).toBeCloseTo(center.x, 0);
  expect(await originalStage!.evaluate((element) => element.isConnected)).toBe(true);
  await expect(page.getByText('Binder · 1 owned', { exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Next card' })).toBeDisabled();
  await touchDrag(touch, center, { ...center, x: center.x + 125 });
  await expect(current).toBeVisible();
  const [didSlideRight] = await Promise.all([
    viewer.getByAltText('Charizard card image').evaluate((image) => {
      const start = image.getBoundingClientRect();
      const deadline = performance.now() + 2000;
      return new Promise<boolean>((resolve) => {
        function frame() {
          const distance = image.getBoundingClientRect().left - start.left;
          if (distance > 10 && distance < start.width) resolve(true);
          else if (!image.isConnected || performance.now() > deadline) resolve(false);
          else requestAnimationFrame(frame);
        }
        requestAnimationFrame(frame);
      });
    }),
    page.getByRole('button', { name: 'Previous card' }).click(),
  ]);
  expect(didSlideRight).toBe(true);
  await expect(page.getByRole('heading', { name: 'Blastoise', exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Previous card' })).toBeDisabled();
  await page.getByRole('button', { name: 'Next card' }).click();
  await expect(current).toBeVisible();
  const stage = (await viewer.boundingBox())!;
  const imagePoint = { x: stage.x + stage.width / 2, y: stage.y + stage.height / 2 };
  await touchDrag(touch, imagePoint, { ...imagePoint, y: imagePoint.y - 145 });
  await expect.poll(async () => (await viewer.boundingBox())!.y).toBeLessThan(stage.y - 40);
  await expect(current).toBeVisible();
  await page.getByRole('button', { name: 'Edit card' }).click();
  await expect(page.getByRole('textbox', { name: 'Quantity' })).toHaveValue('2');
  await expect(viewer).toHaveCount(0);
});

test('keeps the viewer and pricing layout steady while the next card loads', async ({ page }) => {
  const entries: CollectionEntry[] = [
    { ...common, id: 1, cardId: 'pikachu', cardName: 'Pikachu', folder: 'Binder', quantity: 1, unitPrice: 30 },
    {
      ...common, id: 2, cardId: 'gengar', cardName: 'Gengar', setName: 'EX Legend Maker Special Collection',
      folder: 'Binder', quantity: 1, unitPrice: 20,
    },
  ];
  await page.route('**/api/collection', (route) => route.fulfill({ json: {
    folders: [{ id: 1, name: 'Binder', coverUrl: null, coverEntryId: null }], entries,
  } }));
  await page.route('**/api/collection/value-movements?*', (route) => route.fulfill({ json: null }));
  const releasePricing = Promise.withResolvers<void>();
  const releaseHistory = Promise.withResolvers<void>();
  let nextPricingRequests = 0;
  await page.route('**/api/collection/entries/*/pricing', async (route) => {
    const id = Number(new URL(route.request().url()).pathname.split('/').at(-2));
    const entry = entries.find((card) => card.id === id)!;
    if (id === 2) {
      nextPricingRequests++;
      await releasePricing.promise;
    }
    const variant = `${entry.cardId}-nm`;
    return route.fulfill({ json: {
      ...entry, id: variant, name: entry.cardName, rarity: 'Rare Holo', selectedVariantId: variant,
      priceQuality: { status: 'current', asOf: null, reason: null },
      variants: [{ id: variant, condition: 'Near Mint', currentPrice: id === 1 ? 31.25 : 22.50, sourceProvider: 'JustTCG' }],
      valuationReferences: [],
    } });
  });
  await page.route('**/api/market/variants/*/history?*', async (route) => {
    const next = route.request().url().includes('/gengar-nm/');
    if (next) await releaseHistory.promise;
    const end = next ? 22.50 : 31.25;
    return route.fulfill({ json: {
      signal: 'regular', endPrice: end, changeAmount: 1, changePercent: 3,
      points: [{ date: '2026-12-01', price: end - 1 }, { date: '2026-12-02', price: end }],
    } });
  });

  const touch = await page.context().newCDPSession(page);
  await page.goto('/collection?folder=1');
  await page.getByRole('button', { name: /^Pikachu, / }).tap();
  const dialog = page.getByRole('dialog');
  const viewer = page.getByTestId('collection-card-viewer');
  const row = dialog.getByRole('button', { name: /Near Mint price history/ });
  const conditionsTab = dialog.getByRole('tab', { name: 'Conditions' });
  const history = dialog.getByText('Market history', { exact: true });
  const chart = dialog.getByLabel('Price chart with 2 daily observations');
  try {
    await expect(row).toContainText('$31.25');
    await expect(chart).toBeVisible();
    await expect.poll(() => nextPricingRequests).toBe(1);
    const stage = (await viewer.boundingBox())!;
    const tabsY = (await conditionsTab.boundingBox())!.y;
    const historyY = (await history.boundingBox())!.y;
    const center = { x: stage.x + stage.width / 2, y: stage.y + stage.height / 2 };
    await touchDrag(touch, center, { ...center, x: center.x - 125 });
    await expect(dialog.getByRole('heading', { name: 'Gengar' })).toBeVisible();
    await expect(dialog.getByRole('button', { name: 'Near Mint price loading' })).toBeDisabled();
    await expect(dialog.getByText('$31.25', { exact: true })).toHaveCount(0);
    expect((await conditionsTab.boundingBox())!.y).toBeCloseTo(tabsY, 0);
    expect((await history.boundingBox())!.y).toBeCloseTo(historyY, 0);

    releasePricing.resolve();
    await expect(row).toContainText('$22.50');
    await expect(dialog.getByLabel('Loading market history')).toBeVisible();
    expect((await viewer.boundingBox())!.y).toBeCloseTo(stage.y, 0);
    expect((await conditionsTab.boundingBox())!.y).toBeCloseTo(tabsY, 0);
    expect((await history.boundingBox())!.y).toBeCloseTo(historyY, 0);
    expect(nextPricingRequests).toBe(1);
    releaseHistory.resolve();
    await expect(chart).toBeVisible();
    expect((await viewer.boundingBox())!.y).toBeCloseTo(stage.y, 0);
  } finally {
    releasePricing.resolve();
    releaseHistory.resolve();
  }
});

test('opens a shared gallery and scopes its controls to the selected folder', async ({ page }) => {
  const overview = {
    folders: [
      { id: 1, name: 'Binder', coverUrl: null, coverEntryId: null },
      { id: 2, name: 'Trades', coverUrl: null, coverEntryId: null },
    ],
    entries: [
      { ...common, id: 1, cardId: 'pikachu', cardName: 'Pikachu', folder: 'Binder', quantity: 2, unitPrice: 5 },
      { ...common, id: 2, cardId: 'charizard', cardName: 'Charizard', folder: 'Trades', quantity: 1, unitPrice: 150 },
      {
        ...common, id: 3, cardId: 'blastoise', cardName: 'Blastoise', folder: 'Binder', quantity: 1,
        unitPrice: 40, condition: 'Lightly Played',
      },
    ],
  };
  await page.route('**/api/collection', (route) => route.fulfill({ json: overview }));
  await page.route('**/api/collection/entries/1/pricing', (route) => route.fulfill({
    json: {
      ...common, id: 'pikachu:Unlimited:Holofoil:English', cardId: 'pikachu', name: 'Pikachu',
      priceQuality: { status: 'current', asOf: '2025-01-20', reason: null },
      selectedVariantId: 'pikachu-nm',
      variants: [
        { id: 'pikachu-nm', condition: 'Near Mint', currentPrice: 5, sourceProvider: 'JustTCG' },
        { id: 'pikachu-lp', condition: 'Lightly Played', currentPrice: 4, sourceProvider: 'JustTCG' },
      ],
      valuationReferences: [{
        id: 'pikachu-psa9', kind: 'graded', label: 'PSA 9', amount: 42,
        printingVariant: '', sourceUrl: 'https://example.com/prices', sourceName: 'Fixture', checkedOn: '2025-01-20',
      }],
    },
  }));
  await page.route('**/api/market/variants/*/history?*', (route) => route.fulfill({ status: 404 }));
  await page.route('**/api/collection/entries/1/printings', (route) => route.fulfill({
    json: [{ edition: 'First Edition', finish: 'Holofoil', language: 'English' }],
  }));
  await page.route('**/api/collection/entries/1', async (route) => {
    const edit = route.request().postDataJSON();
    Object.assign(overview.entries[0], edit.printing, {
      folder: 'Trades', quantity: edit.quantity, condition: edit.condition, unitPrice: 3.5,
      purchaseAmount: edit.purchaseAmount, purchasedOn: edit.purchasedOn,
    });
    await route.fulfill({ status: 204 });
  });
  await page.goto('/collection');

  const cards = page.getByRole('button', { name: /, \d+ owned,/ });
  await page.getByRole('button', { name: 'All my cards', exact: true }).tap();
  await expect(page.getByRole('heading', { name: 'All my cards' })).toBeVisible();
  await expect(page.getByText('4 cards', { exact: true })).toBeVisible();
  await expect(cards).toHaveCount(3);
  await expect(cards.first()).toHaveAttribute('aria-label', /^Charizard,/);

  await page.getByRole('button', { name: 'Sort cards' }).tap();
  await page.getByRole('menuitem', { name: 'Card name' }).tap();
  await expect(cards.first()).toHaveAttribute('aria-label', /^Blastoise,/);

  await page.getByRole('button', { name: 'All folders' }).tap();
  await page.getByRole('button', { name: 'Binder, 3 cards' }).tap();
  await expect(page.getByRole('heading', { name: 'Binder', exact: true })).toBeVisible();
  await expect(cards).toHaveCount(2);
  await expect(page.getByText('3 cards', { exact: true })).toBeVisible();

  await page.getByRole('textbox', { name: 'Search cards' }).fill('Charizard');
  await expect(page.getByText('No matching cards', { exact: true })).toBeVisible();
  await page.getByRole('textbox', { name: 'Search cards' }).clear();

  await page.getByRole('button', { name: 'Filter by condition' }).tap();
  await page.getByRole('menuitem', { name: 'Near Mint' }).tap();
  await expect(cards).toHaveCount(1);
  await expect(page.getByText('2 cards', { exact: true })).toBeVisible();
  await cards.first().tap();
  await expect(page.getByRole('heading', { name: 'Pikachu' })).toBeVisible();
  await expect(page.getByText('Binder · 2 owned', { exact: true })).toBeVisible();

  const nearMint = page.getByRole('button', { name: /View .* Near Mint price history/ });
  await expect(nearMint).toContainText('$5.00');
  await expect(page.getByRole('button', { name: /View .* Lightly Played price history/ })).toContainText('$4.00');
  await expect(page.getByRole('button', { name: /View .* Damaged price history/ })).toBeDisabled();
  await page.getByRole('tab', { name: 'Graded' }).tap();
  await expect(page.getByRole('tab', { name: 'Graded', selected: true })).toBeVisible();
  await expect(page.getByText('PSA 9', { exact: true })).toBeVisible();
  await expect(page.getByText('$42.00', { exact: true })).toBeVisible();
  await expect(page.getByText('Condition · Near Mint', { exact: true })).toBeVisible();

  await page.getByRole('button', { name: 'Edit card' }).tap();
  await page.getByRole('button', { name: 'Folder', exact: true }).tap();
  await page.getByRole('menuitem', { name: 'Trades', exact: true }).tap();
  await page.getByRole('button', { name: 'Condition', exact: true }).tap();
  await expect(page.getByRole('menuitem')).toHaveText([
    'Near Mint', 'Lightly Played', 'Moderately Played', 'Heavily Played', 'Damaged',
  ]);
  await page.getByRole('menuitem', { name: 'Moderately Played', exact: true }).tap();
  await page.getByRole('button', { name: 'Printing', exact: true }).tap();
  await page.getByRole('menuitem', { name: 'First Edition · Holofoil · English' }).tap();
  await page.getByRole('textbox', { name: 'Quantity' }).fill('4');
  await page.getByRole('textbox', { name: 'Paid per card (USD)' }).fill('2.50');
  await page.getByRole('textbox', { name: 'Purchase date' }).fill('2025-01-20');
  const save = page.waitForRequest((request) => request.method() === 'PATCH');
  await page.getByRole('button', { name: 'Save card' }).tap();
  expect((await save).postDataJSON()).toEqual({
    folderId: 2,
    quantity: 4,
    condition: 'Moderately Played',
    purchaseAmount: '2.50',
    purchasedOn: '2025-01-20',
    printing: { edition: 'First Edition', finish: 'Holofoil', language: 'English' },
  });
  await expect(cards).toHaveCount(0);
  await page.getByRole('button', { name: 'All folders' }).tap();
  await page.getByRole('button', { name: 'Trades, 5 cards' }).tap();
  await expect(cards).toHaveCount(2);
  await expect(cards.last()).toHaveAttribute('aria-label', /^Pikachu, .*4 owned, \$3\.50 per card$/);
});

test('remembers the gallery and organizes owned cards with focused actions', async ({ page }) => {
  const folders = [
    { id: 1, name: 'Binder', coverUrl: null, coverEntryId: null },
    { id: 2, name: 'Trades', coverUrl: null, coverEntryId: null },
  ];
  const entries: CollectionEntry[] = [
    { ...common, id: 1, cardId: 'pikachu', cardName: 'Pikachu', folder: 'Binder', quantity: 2, unitPrice: 5, purchaseAmount: '2.00' },
    { ...common, id: 2, cardId: 'charizard', cardName: 'Charizard', folder: 'Trades', quantity: 1, unitPrice: 150 },
    { ...common, id: 3, cardId: 'blastoise', cardName: 'Blastoise', folder: 'Binder', quantity: 1, unitPrice: 40 },
  ];
  const moves: { entryIds: number[]; folderId: number }[] = [];
  let failBulkOnce = true;
  let delayValueReport = false;
  const delayedReport = Promise.withResolvers<void>();
  await page.route('**/api/collection', (route) => route.fulfill({ json: { folders, entries } }));
  await page.route('**/api/collection/value-movements?*', async (route) => {
    if (delayValueReport) await delayedReport.promise;
    const all: CollectionValueMovement = {
      ownedCopies: 4, comparedCopies: 0, carriedForwardCopies: 0, startValue: null, endValue: null, changeAmount: null, changePercent: null,
    };
    return route.fulfill({ json: { period: '1m', asOf: null, all, folders: {} } });
  });
  await page.route('**/api/collection/entries/*/pricing', (route) => route.fulfill({ json: null }));
  await page.route('**/api/collection/folders', (route) => {
    const folder = { ...route.request().postDataJSON(), id: 3, coverUrl: null, coverEntryId: null };
    folders.push(folder);
    return route.fulfill({ status: 201, json: folder });
  });
  await page.route('**/api/collection/folders/3', (route) => {
    folders[2].name = route.request().postDataJSON().name;
    return route.fulfill({ status: 204 });
  });
  await page.route('**/api/collection/entries/1/condition', (route) => {
    entries[0].condition = route.request().postDataJSON().condition;
    return route.fulfill({ status: 204 });
  });
  await page.route('**/api/collection/entries/move', (route) => {
    const move = route.request().postDataJSON();
    if (move.entryIds.length > 1 && failBulkOnce) {
      failBulkOnce = false;
      return route.fulfill({ status: 409, json: { error: 'A selected card is unavailable.' } });
    }
    moves.push(move);
    for (const entry of entries) {
      if (move.entryIds.includes(entry.id)) entry.folder = folders.find((folder) => folder.id === move.folderId)!.name;
    }
    return route.fulfill({ status: 204 });
  });

  await page.goto('/collection');
  await expect(page.getByText('2 of 4 with price & cost', { exact: true })).toBeVisible();
  await expect(page.getByText('2 of 3 with price & cost', { exact: true })).toBeVisible();
  const all = page.getByRole('button', { name: 'All my cards', exact: true });
  const search = page.getByRole('textbox', { name: 'Search cards', exact: true });
  const sort = page.getByRole('button', { name: 'Sort cards', exact: true });
  const back = page.getByRole('button', { name: 'All folders', exact: true });
  await page.getByRole('textbox', { name: 'Search folders or cards' }).fill('Charizard');
  await all.tap();
  await expect(search).toHaveValue('Charizard');
  await expect(page.getByText('1 card', { exact: true })).toBeVisible();
  await sort.tap();
  await page.getByRole('menuitem', { name: 'Card name', exact: true }).tap();
  await back.tap();
  await all.tap();
  await expect(sort).toContainText('Card name');
  await page.reload();
  await expect(search).toHaveValue('Charizard');
  await expect(sort).toContainText('Card name');
  await search.clear();

  await back.tap();
  await page.getByRole('button', { name: 'New folder', exact: true }).tap();
  await page.getByRole('textbox', { name: 'Folder name' }).fill('Vault');
  await page.getByRole('button', { name: 'Create folder', exact: true }).tap();
  await expect(page.getByRole('heading', { name: 'Vault', exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Rename folder', exact: true }).tap();
  await page.getByRole('textbox', { name: 'Folder name' }).fill('Top shelf');
  await page.getByRole('button', { name: 'Save name', exact: true }).tap();
  await expect(page.getByRole('heading', { name: 'Top shelf', exact: true })).toBeVisible();
  await back.tap();
  await page.getByRole('textbox', { name: 'Search folders or cards' }).clear();
  await all.tap();

  await page.getByRole('button', { name: /^Pikachu, .*2 owned,/ }).tap();
  await page.getByRole('button', { name: 'Change condition', exact: true }).tap();
  await page.getByRole('button', { name: 'Moderately Played', exact: true }).tap();
  await expect(page.getByText('Condition set to Moderately Played.')).toBeVisible();
  const destination = page.getByRole('button', { name: 'Destination folder', exact: true });
  const moveButton = page.getByRole('button', { name: 'Move cards', exact: true });
  await page.getByRole('button', { name: 'Move', exact: true }).tap();
  await destination.tap();
  await page.getByRole('menuitem', { name: 'Top shelf', exact: true }).tap();
  delayValueReport = true;
  try {
    await moveButton.tap();
    await expect(page.getByText('Moved 2 cards to Top shelf.')).toBeVisible();
  } finally {
    delayedReport.resolve();
  }

  await page.getByRole('button', { name: 'Select cards', exact: true }).tap();
  await page.getByRole('checkbox', { name: /^Blastoise,/ }).tap();
  await page.getByRole('checkbox', { name: /^Charizard,/ }).tap();
  await expect(page.getByText('2 selected', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Move selected', exact: true }).tap();
  await destination.tap();
  await page.getByRole('menuitem', { name: 'Top shelf', exact: true }).tap();
  await moveButton.tap();
  await expect(page.getByText('A selected card is unavailable.')).toBeVisible();
  await moveButton.tap();
  await expect(page.getByText('Moved 2 cards to Top shelf.')).toBeVisible();
  expect(moves).toEqual([{ entryIds: [1], folderId: 3 }, { entryIds: [2, 3], folderId: 3 }]);
  await back.tap();
  await expect(page.getByRole('button', { name: 'Top shelf, 4 cards' })).toBeVisible();
});
