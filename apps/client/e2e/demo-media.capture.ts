/// <reference types="node" />

import { expect, test, type Locator, type Page } from '@playwright/test';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, relative, resolve } from 'node:path';

import { loadExamples } from './demo-media-examples';

type DemoViewport = {
  height: number;
  isMobile: boolean;
  key: 'desktop' | 'mobile';
  width: number;
};

type CapturedMedia = {
  name: string;
  path: string;
  viewport: DemoViewport['key'];
};

const outputRoot = resolve(
  process.env.BINDERLEDGER_DEMO_MEDIA_OUT ?? '.artifacts/demo-media/binderledger',
);
const screenshotsDirectory = resolve(outputRoot, 'screenshots');
const videosDirectory = resolve(outputRoot, 'videos');
const manifestPath = resolve(outputRoot, 'manifest.json');
const captureKinds = selectedValues(
  process.env.BINDERLEDGER_DEMO_MEDIA_KINDS,
  ['screenshots', 'videos'] as const,
);
const selectedViewportKeys = selectedValues(
  process.env.BINDERLEDGER_DEMO_MEDIA_VIEWPORTS,
  ['desktop', 'mobile'] as const,
);
const availableViewports = [
  { height: 1000, isMobile: false, key: 'desktop', width: 1440 },
  { height: 844, isMobile: true, key: 'mobile', width: 390 },
] satisfies DemoViewport[];
const viewports = availableViewports.filter((viewport) =>
  selectedViewportKeys.has(viewport.key),
);
const captured: { generatedAt: string; screenshots: CapturedMedia[]; videos: CapturedMedia[] } = {
  generatedAt: new Date().toISOString(),
  screenshots: [],
  videos: [],
};

type Examples = Awaited<ReturnType<typeof loadExamples>>;
type Tour = {
  page: Page;
  viewport: DemoViewport;
  examples: Examples;
  click: (locator: Locator) => Promise<void>;
  shot: (name: string) => Promise<void>;
};

let examples: Examples;
test.describe.configure({ mode: 'serial' });

test.beforeAll(async ({ request }) => {
  examples = await loadExamples(request);
  mkdirSync(screenshotsDirectory, { recursive: true });
  mkdirSync(videosDirectory, { recursive: true });
});

test.afterAll(() => {
  mkdirSync(dirname(manifestPath), { recursive: true });
  writeFileSync(manifestPath, `${JSON.stringify(captured, null, 2)}\n`);
});

for (const viewport of viewports) {
  for (const [name, walkthrough] of Object.entries({
    'catalog-exploration': catalog,
    'market-exploration': market,
    'collection-exploration': collection,
    'scan-review': scan,
  })) {
    test(`${name} (${viewport.key})`, async ({ browser, baseURL }) => {
      const record = captureKinds.has('videos');
      const context = await browser.newContext({
        ...contextOptions(viewport), baseURL,
        recordVideo: record ? { dir: videosDirectory, size: { height: viewport.height, width: viewport.width } } : undefined,
      });
      const page = await context.newPage();
      await examples.isolate(page);
      const video = page.video();
      try {
        await walkthrough({
          page, viewport, examples,
          click: (target) => clickWithPointer(page, viewport, target),
          shot: async (label) => {
            await hidePointer(page);
            await waitForVisualReady(page);
            if (captureKinds.has('screenshots')) {
              const path = resolve(screenshotsDirectory, `binderledger-${label}-${viewport.key}.png`);
              await page.screenshot({ path });
              captured.screenshots.push({ name: label, path: artifactPath(path), viewport: viewport.key });
            }
            if (record) await pause(page, 950);
          },
        });
      } catch (error) {
        await page.screenshot({ path: test.info().outputPath('capture-failure.png') });
        throw error;
      } finally {
        await context.close();
      }
      if (video) {
        const path = resolve(videosDirectory, `binderledger-${name}-${viewport.key}.webm`);
        await video.saveAs(path);
        await video.delete();
        captured.videos.push({ name, path: artifactPath(path), viewport: viewport.key });
      }
    });
  }
}

async function catalog({ page, click, shot }: Tour) {
  await page.goto('/');
  const search = page.getByPlaceholder('Search name or number');
  await expect(page.getByRole('button', { name: /^Open .+, .+, .+, / }).first()).toBeVisible();
  await click(search);
  await search.fill('Pikachu');
  await search.blur();
  const pikachu = page.getByRole('button', { name: /^Open Pikachu, Base Set, Unlimited, Normal/ });
  await expect(pikachu).toBeVisible();
  await shot('catalog');
  await click(page.getByRole('tab', { name: 'Compact card size' }));
  await click(pikachu);
  await expect(page.getByRole('heading', { name: 'Pikachu', exact: true })).toBeVisible();
  await shot('catalog-card-details');
  await click(page.getByRole('button', { name: /Lightly Played price history/ }));
  await expect(page.getByLabel(/Price chart with \d+ daily observations/).first()).toBeVisible();
  await shot('catalog-condition');
  await click(page.getByRole('button', { name: 'Close card details' }));
  await click(page.getByRole('tab', { name: 'Sets', exact: true }));
  await expect(page.getByText(/\d+ print runs/)).toBeVisible();
  await shot('catalog-sets');
}

// A clipped screenshot can briefly resize a Chromium recording. Give the still its own page.
test('condition comparison (desktop)', async ({ page }) => {
  test.skip(!captureKinds.has('screenshots') || !selectedViewportKeys.has('desktop'));
  await page.setViewportSize({ width: 1440, height: 1000 });
  await examples.isolate(page);
  await page.goto('/market?view=browse&q=Charizard&condition=Near%20Mint');
  await charizardMover(page).click();
  await page.getByRole('button', { name: 'Open Charizard card details', exact: true }).click();
  await expect(page.getByRole('button', { name: /Damaged price history/ })).toBeVisible();
  await waitForVisualReady(page);
  // Capture the card and its five prices before the history section starts.
  const heading = (await page.getByRole('heading', { name: 'Charizard', exact: true }).boundingBox())!;
  const history = (await page.getByText('Market history', { exact: true }).boundingBox())!;
  const close = (await page.getByRole('button', { name: 'Close card details' }).boundingBox())!;
  const path = resolve(screenshotsDirectory, 'binderledger-condition-comparison-desktop.png');
  await page.screenshot({ path, clip: {
    x: heading.x - 16, y: heading.y - 16,
    width: close.x + close.width - heading.x + 32, height: history.y - heading.y - 10,
  } });
  captured.screenshots.push({ name: 'condition-comparison', path: artifactPath(path), viewport: 'desktop' });
});

function charizardMover(page: Page) {
  return page.getByRole('button', { name: /^Charizard, Base Set, Holofoil\. Near Mint\./ });
}

async function market({ page, click, shot }: Tour) {
  await page.goto('/market?period=1m&condition=Near%20Mint');
  await expect(page.getByRole('heading', { name: 'Market breadth' })).toBeVisible();
  await shot('market-overview');
  await click(page.getByRole('tab', { name: /^Sets\./ }));
  await expect(page.getByText('Set rankings', { exact: true })).toBeVisible();
  await shot('market-set-rankings');
  await click(page.getByRole('tab', { name: /^Cards\./ }));
  const search = page.getByPlaceholder('Search card, number, or set');
  await click(search);
  await search.fill('Charizard');
  await search.blur();
  await expect(page.getByText('Card movement', { exact: true })).toBeVisible();
  await click(charizardMover(page));
  const open = page.getByRole('button', { name: 'Open Charizard card details', exact: true });
  await expect(open).toBeVisible();
  await expect(page.getByLabel(/Price chart with \d+ daily observations/).first()).toBeVisible();
  await open.evaluate((element) => element.scrollIntoView({ block: 'center', behavior: 'smooth' }));
  await shot('market-card-movers');
  await click(open);
  await expect(page.getByRole('heading', { name: 'Charizard', exact: true })).toBeVisible();
  await shot('market-card-details');
  const year = page.getByRole('dialog').getByRole('tab', { name: '1Y', exact: true });
  await click(year);
  await expect(page.getByRole('dialog').getByLabel(/Price chart with \d{3,} daily observations/)).toBeVisible();
  await page.getByText('Market history', { exact: true }).evaluate((element) =>
    element.scrollIntoView({ block: 'start', behavior: 'smooth' }));
  await shot('market-year');
}

async function collection({ page, viewport, click, shot }: Tour) {
  await page.goto('/collection?folder=1');
  const charizard = page.getByRole('button', { name: /^Charizard, / });
  await expect(charizard).toBeVisible();
  await shot('collection');
  await click(charizard);
  const viewer = page.getByTestId('collection-card-viewer');
  await expect(viewer).toBeVisible();
  await shot('collection-card');
  const touch = viewport.isMobile ? await page.context().newCDPSession(page) : null;
  for (const card of ['Blastoise', 'Venusaur']) {
    if (touch) {
      const box = (await viewer.boundingBox())!;
      const start = { x: box.x + box.width * 0.76, y: box.y + box.height / 2 };
      await touch.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [start] });
      for (let step = 1; step <= 12; step++) {
        const point = { ...start, x: start.x - step * box.width / 23 };
        await touch.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [point] });
        await pause(page, 18);
      }
      await touch.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    } else {
      await click(page.getByRole('button', { name: 'Next card' }));
    }
    await expect(page.getByRole('heading', { name: card, exact: true })).toBeVisible();
    await shot(`collection-${card.toLowerCase()}`);
  }
  await click(page.getByRole('button', { name: 'Edit card' }));
  await expect(page.getByRole('textbox', { name: 'Quantity' })).toBeVisible();
  await shot('collection-editor');
}

async function scan({ page, click, shot, examples }: Tour) {
  const file = await page.request.get(examples.pikachu.imageUrl);
  if (!file.ok()) throw new Error('Missing Pikachu scan example');
  await page.goto('/scan');
  const choose = page.waitForEvent('filechooser');
  await click(page.getByRole('button', { name: 'Choose card front photo' }));
  await (await choose).setFiles({ name: 'Pikachu.jpg', mimeType: 'image/jpeg', buffer: await file.body() });
  await shot('scan-front');
  await click(page.getByRole('button', { name: 'Match card', exact: true }));
  const confirm = page.getByRole('button', { name: 'Confirm Pikachu, Unlimited, Normal' });
  await expect(confirm).toBeVisible();
  await shot('scan-match');
  await click(confirm);
  await expect(page.getByRole('button', { name: 'Add to Collection', exact: true })).toBeVisible();
  await shot('scan-review');
}

function contextOptions(viewport: DemoViewport) {
  return {
    serviceWorkers: 'block' as const,
    deviceScaleFactor: 1,
    hasTouch: viewport.isMobile,
    isMobile: viewport.isMobile,
    viewport: { height: viewport.height, width: viewport.width },
  };
}

async function waitForVisualReady(page: Page) {
  await page.waitForLoadState('networkidle', { timeout: 10_000 }).catch(() => undefined);
  await page.evaluate(() => document.fonts?.ready).catch(() => undefined);
  await page
    .waitForFunction(
      () =>
        [...document.images]
          .filter((image) => {
            const bounds = image.getBoundingClientRect();
            return (
              bounds.width > 8 &&
              bounds.height > 8 &&
              bounds.bottom > 0 &&
              bounds.right > 0 &&
              bounds.top < window.innerHeight &&
              bounds.left < window.innerWidth
            );
          })
          .every((image) => image.complete && image.naturalWidth > 0),
      undefined,
      { timeout: 8_000 },
    )
    .catch(() => undefined);
  await pause(page, 350);
}

async function clickWithPointer(
  page: Page,
  viewport: DemoViewport,
  locator: Locator,
  pauseMilliseconds = 450,
) {
  const target = locator.first();
  await target.scrollIntoViewIfNeeded({ timeout: 15_000 }).catch(() => undefined);
  await expect(target).toBeVisible();
  const box = await target.boundingBox();
  if (!box) throw new Error('Could not measure a demo interaction target.');
  const point = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
  await showPointer(page, viewport, point.x, point.y);
  if (!viewport.isMobile) await page.mouse.move(point.x, point.y, { steps: 8 });
  await target.click({ timeout: 15_000 });
  await pulsePointer(page);
  await waitForVisualReady(page);
  await pause(page, pauseMilliseconds);
}

async function showPointer(page: Page, viewport: DemoViewport, x: number, y: number) {
  await installPointer(page, viewport);
  await page.evaluate(
    ({ isMobile, x, y }) => {
      const pointer = document.querySelector<HTMLElement>('[data-demo-pointer]');
      if (!pointer) return;
      const left = isMobile ? x - 17 : x - 2;
      const top = isMobile ? y - 17 : y - 2;
      pointer.style.opacity = '1';
      pointer.style.transform = `translate(${left}px, ${top}px)`;
    },
    { isMobile: viewport.isMobile, x, y },
  );
  await pause(page, 180);
}

async function pulsePointer(page: Page) {
  await page.evaluate(() => {
    const pointer = document.querySelector<HTMLElement>('[data-demo-pointer]');
    if (!pointer) return;
    pointer.classList.remove('demo-pointer-tap');
    void pointer.getBoundingClientRect();
    pointer.classList.add('demo-pointer-tap');
    window.setTimeout(() => pointer.classList.remove('demo-pointer-tap'), 420);
  });
}

async function hidePointer(page: Page) {
  await page.evaluate(() => {
    const pointer = document.querySelector<HTMLElement>('[data-demo-pointer]');
    if (pointer) pointer.style.opacity = '0';
  });
  await pause(page, 180);
}

async function installPointer(page: Page, viewport: DemoViewport) {
  await page.evaluate((isMobile) => {
    if (!document.querySelector('[data-demo-pointer-style]')) {
      const style = document.createElement('style');
      style.dataset.demoPointerStyle = 'true';
      style.textContent = `
        [data-demo-pointer] {
          position: fixed;
          inset: 0 auto auto 0;
          z-index: 2147483647;
          pointer-events: none;
          opacity: 0;
          transition: transform 220ms cubic-bezier(.2,.8,.2,1), opacity 140ms ease;
        }
        [data-demo-pointer].desktop {
          width: 24px;
          height: 28px;
          filter: drop-shadow(0 2px 2px rgba(0,0,0,.72));
        }
        [data-demo-pointer].mobile {
          width: 34px;
          height: 34px;
          border: 2px solid rgba(255,255,255,.96);
          border-radius: 999px;
          background: rgba(34,211,238,.25);
          box-shadow: 0 0 0 4px rgba(3,16,34,.38), 0 8px 24px rgba(0,0,0,.3);
        }
        [data-demo-pointer].demo-pointer-tap::after {
          content: '';
          position: absolute;
          inset: -7px;
          border: 2px solid rgba(255,255,255,.8);
          border-radius: 999px;
          animation: binderledger-demo-pointer-pulse 420ms ease-out;
        }
        @keyframes binderledger-demo-pointer-pulse {
          from { opacity: .95; transform: scale(.45); }
          to { opacity: 0; transform: scale(1.7); }
        }
      `;
      document.head.append(style);
    }

    let pointer = document.querySelector<HTMLElement>('[data-demo-pointer]');
    if (!pointer) {
      pointer = document.createElement('div');
      pointer.dataset.demoPointer = 'true';
      pointer.setAttribute('aria-hidden', 'true');
      document.body.append(pointer);
    }
    pointer.className = isMobile ? 'mobile' : 'desktop';
    pointer.innerHTML = isMobile
      ? ''
      : '<svg viewBox="0 0 24 28" aria-hidden="true"><path d="M3 2.75v19.2l5.58-5.23 3 7.17 3.18-1.34-2.88-6.9h7.87L3 2.75Z" fill="#fff" stroke="#050505" stroke-width="1.65" stroke-linejoin="round"/></svg>';
  }, viewport.isMobile);
}

async function pause(page: Page, milliseconds: number) {
  await page.waitForTimeout(milliseconds);
}

function artifactPath(path: string) {
  return relative(outputRoot, path).replaceAll('\\', '/');
}

function selectedValues<const Value extends string>(
  raw: string | undefined,
  allowed: readonly Value[],
) {
  const selected = new Set(
    (raw ?? allowed.join(','))
      .split(',')
      .map((value) => value.trim())
      .filter(Boolean),
  );
  const invalid = [...selected].filter((value) => !allowed.includes(value as Value));
  if (invalid.length > 0 || selected.size === 0) {
    throw new Error(
      `Expected one or more of ${allowed.join(', ')}; received ${raw ?? 'an empty value'}.`,
    );
  }
  return selected as Set<Value>;
}
