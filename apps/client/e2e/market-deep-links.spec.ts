import { expect, test } from '@playwright/test';

test('opens and refreshes saved Market URLs without rendering or fetching the wrong scope', async ({ page }) => {
  const pageErrors: string[] = [];
  const marketRequests: string[] = [];
  page.on('pageerror', (error) => pageErrors.push(error.message));
  await page.route('**/api/**', (route) => {
    const url = new URL(route.request().url());
    if (url.pathname.startsWith('/api/market/')) marketRequests.push(url.pathname + url.search);
    if (url.pathname === '/api/market/owned-movements') {
      return route.fulfill({ json: {
        period: '1w', asOf: null, ownedCopies: 0, comparedCopies: 0, carriedForwardCopies: 0, holdings: [], movers: [],
      } });
    }
    if (url.pathname === '/api/market/overview') {
      return route.fulfill({ json: {
        period: '1y', condition: 'Lightly Played', rank: 'amount', gainers: [], losers: [], sets: [],
        summary: { asOf: '', evaluatedVariants: 0, risingVariants: 0, fallingVariants: 0,
          unchangedVariants: 0, medianChangeAmount: 0, medianChangePercent: 0 },
      } });
    }
    return route.fulfill({ json: url.pathname === '/api/catalog/sets' ? { sets: [] } : { status: 'ok' } });
  });

  const ownedURL = '/market?scope=owned&view=browse&period=1w&q=Pikachu&condition=Lightly%20Played';
  for (const navigate of [() => page.goto(ownedURL), () => page.reload()]) {
    marketRequests.length = 0;
    await navigate();
    await expect(page.getByRole('tab', { name: 'My cards', exact: true, selected: true })).toBeVisible();
    await expect(page.getByRole('tab', { name: /^Cards\./, selected: true })).toBeVisible();
    await expect(page.getByRole('tab', { name: '1W', exact: true, selected: true })).toBeVisible();
    await expect(page.getByRole('textbox', { name: 'Search card, number, or set' })).toHaveValue('Pikachu');
    await expect(page.getByText('0 of 0 copies compared')).toBeVisible();
    expect(marketRequests).toEqual(['/api/market/owned-movements?period=1w&include=holdings']);
  }

  marketRequests.length = 0;
  await page.goto('/market?view=sets&period=1y&trendCondition=Lightly%20Played');
  await expect(page.getByRole('tab', { name: 'All cards', exact: true, selected: true })).toBeVisible();
  await expect(page.getByRole('tab', { name: /^Sets\./, selected: true })).toBeVisible();
  await expect(page.getByRole('tab', { name: '1Y', exact: true, selected: true })).toBeVisible();
  await expect(page.getByText('Set rankings', { exact: true })).toBeVisible();
  expect(marketRequests).toHaveLength(1);
  expect(marketRequests[0]).toMatch(/^\/api\/market\/overview\?period=1y&condition=Lightly\+Played/);
  expect(pageErrors).toEqual([]);
});
