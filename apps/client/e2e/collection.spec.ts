import { expect, test } from '@playwright/test';

import type { CollectionEntry } from '../src/lib/api';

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
