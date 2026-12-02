import { expect, test } from '@playwright/test';

import type { CollectionEntryAddition, ScanSession } from '../src/lib/api';

test('adds the exact printing to Collection after confirming a scan', async ({ page }) => {
  const session: ScanSession = {
    id: 'test-scan',
    status: 'complete',
    purpose: 'identify',
    clientPlatform: 'web',
    recognizerVersion: 'fixture',
    failureReason: null,
    processingStartedAt: null,
    completedAt: null,
    createdAt: '2026-12-01T21:00:00Z',
    updatedAt: '2026-12-01T21:00:00Z',
    images: [],
    candidates: [{
      rank: 1, cardId: 'scanned-card', cardName: 'Scyther', number: '10/64',
      setId: 'jungle', setName: 'Jungle', edition: 'First Edition', finish: 'Holofoil',
      language: 'English', imageUrl: '/fixture-image.png', score: 0.96, signals: {},
    }],
    confirmation: null,
  };
  let addition: CollectionEntryAddition | undefined;
  const folder = { id: 9, name: 'New cards', coverUrl: null, coverEntryId: null };
  let folderCreated = false;
  await page.route('**/api/scans', (route) => route.fulfill({ status: 201, json: session }));
  await page.route('**/api/scans/test-scan/confirmation', (route) => {
    expect(route.request().postDataJSON()).toEqual({ decision: 'confirmed', candidateRank: 1 });
    return route.fulfill({ json: { ...session, confirmation: {
      decision: 'confirmed', candidateRank: 1, cardId: 'scanned-card',
      edition: 'First Edition', finish: 'Holofoil', language: 'English', confirmedAt: session.updatedAt,
    } } });
  });
  await page.route('**/api/collection', (route) => route.fulfill({
    json: { folders: folderCreated ? [folder] : [], entries: [] },
  }));
  await page.route('**/api/collection/folders', (route) => {
    expect(route.request().postDataJSON()).toEqual({ name: folder.name });
    folderCreated = true;
    return route.fulfill({ status: 201, json: folder });
  });
  await page.route('**/api/collection/entries', (route) => {
    addition = route.request().postDataJSON();
    return route.fulfill({ status: 201, json: { id: 1 } });
  });

  await page.goto('/scan');
  const choose = page.waitForEvent('filechooser');
  await page.getByRole('button', { name: 'Choose card front photo' }).click();
  await (await choose).setFiles({
    name: 'fixture.png',
    mimeType: 'image/png',
    buffer: Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9WlMWB0AAAAASUVORK5CYII=', 'base64'),
  });
  await page.getByRole('button', { name: 'Match card', exact: true }).click();
  const add = page.getByRole('button', { name: 'Add to Collection', exact: true });
  await expect(add).toHaveCount(0);
  await page.getByRole('button', { name: 'Confirm Scyther, First Edition, Holofoil' }).click();
  await add.click();
  await expect(page.getByText('0 already owned')).toBeVisible();
  await page.getByRole('textbox', { name: 'Folder name' }).fill(folder.name);
  await page.getByRole('button', { name: 'Create folder', exact: true }).click();
  await page.getByRole('tab', { name: 'Graded', exact: true }).click();
  await page.getByRole('textbox', { name: 'Grading company' }).fill('psa');
  await page.getByRole('textbox', { name: 'Grade', exact: true }).fill('7');
  await add.click();
  await expect(page.getByText('Added 1 card to New cards.')).toBeVisible();
  await expect(add).toHaveCount(0);
  expect(addition).toMatchObject({
    cardId: 'scanned-card', setId: 'jungle', folderId: 9, quantity: 1,
    printing: { edition: 'First Edition', finish: 'Holofoil', language: 'English' },
    condition: null, grader: 'PSA', grade: '7',
  });
});
