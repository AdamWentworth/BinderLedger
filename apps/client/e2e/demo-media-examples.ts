import type { APIRequestContext, Page } from '@playwright/test';

import type { CatalogListingPage, CollectionEntry, ScanSession, VariantHistory } from '../src/lib/api';

export async function loadExamples(request: APIRequestContext) {
  const response = await request.get('/api/catalog/listings', {
    params: { condition: 'Near Mint', set_id: 'base-set-pokemon', sort: 'set_number', limit: 60 },
  });
  if (!response.ok()) throw new Error(`Catalog unavailable (${response.status()})`);
  const { listings }: CatalogListingPage = await response.json();

  function card(name: string, number: string, finish = 'Holofoil') {
    const printing = listings.find((item) => item.name === name && item.number === number
      && item.edition === 'Unlimited' && item.finish === finish && item.language === 'English');
    if (!printing?.imageUrl?.startsWith('/api/catalog/images/')) {
      throw new Error(`Missing local image or exact Base Set printing for ${name} ${number}`);
    }
    return { ...printing, imageUrl: printing.imageUrl };
  }

  const pikachu = card('Pikachu', '058/102', 'Normal');
  const starters = [card('Charizard', '004/102'), card('Blastoise', '002/102'), card('Venusaur', '015/102')];
  // Use the same 30-day cutoff for all three copies, even if their last quote dates differ.
  const histories = await Promise.all(starters.map(async (item) => {
    if (!item.selectedVariantId) throw new Error(`No Near Mint variant for ${item.name}`);
    const response = await request.get(`/api/market/variants/${encodeURIComponent(item.selectedVariantId)}/history?period=1y`);
    if (!response.ok()) throw new Error(`Missing history for ${item.name}`);
    const history: VariantHistory = await response.json();
    if (!history.points.length) throw new Error(`Empty history for ${item.name}`);
    return history.points;
  }));
  const asOf = histories.map((points) => points.at(-1)!.date).sort().at(-1)!;
  const cutoff = new Date(Date.parse(asOf) - 30 * 86_400_000).toISOString().slice(0, 10);
  const startValue = histories.reduce((sum, points) => {
    const baseline = points.findLast((point) => point.date <= cutoff);
    if (!baseline) throw new Error('The sample collection needs 30 days of price history.');
    return sum + baseline.price;
  }, 0);
  const endValue = histories.reduce((sum, points) => sum + points.at(-1)!.price, 0);
  const totals = {
    ownedCopies: starters.length, comparedCopies: starters.length, carriedForwardCopies: 0,
    startValue, endValue, changeAmount: endValue - startValue,
    changePercent: startValue ? 100 * (endValue - startValue) / startValue : null,
  };
  const folder = { name: 'Kanto starters', id: 1, coverUrl: null, coverEntryId: 1 };
  const entries: CollectionEntry[] = starters.map((item, index) => ({
    id: index + 1, cardId: item.cardId, cardName: item.name, number: item.number,
    setName: item.setName, setSymbolUrl: null, imageUrl: item.imageUrl, artworkUrl: null,
    folder: folder.name, quantity: 1, edition: item.edition, finish: item.finish,
    language: item.language, condition: 'Near Mint', grader: null, grade: null,
    purchaseAmount: null, purchasedOn: null, unitPrice: histories[index].at(-1)!.price, priceDate: histories[index].at(-1)!.date,
  }));

  // A review fixture exercises the web flow without uploading a photo or invoking recognition.
  const now = new Date().toISOString();
  const { cardId, setId, setName, edition, finish, language, imageUrl, number } = pikachu;
  const scan: ScanSession = {
    id: 'demo-pikachu', status: 'complete', purpose: 'identify', clientPlatform: 'web',
    recognizerVersion: 'demo', failureReason: null, processingStartedAt: null, completedAt: now,
    createdAt: now, updatedAt: now, images: [], confirmation: null,
    candidates: [{
      rank: 1, cardId, setId, setName, edition, finish, language, imageUrl, number,
      cardName: pikachu.name, score: 0.96, signals: {},
    }],
  };

  async function isolate(page: Page) {
    await page.route('**/api/**', async (route) => {
      const { pathname } = new URL(route.request().url());
      const method = route.request().method();
      if (pathname === '/api/scans' && method === 'POST') {
        return route.fulfill({ status: 201, json: scan });
      }
      if (pathname === '/api/scans/demo-pikachu/confirmation' && method === 'POST') {
        return route.fulfill({ json: { ...scan, confirmation: {
          decision: 'confirmed', candidateRank: 1, cardId, edition, finish, language, confirmedAt: now,
        } } });
      }
      if (method !== 'GET' && method !== 'HEAD') return route.abort('blockedbyclient');
      if (pathname === '/api/collection') return route.fulfill({ json: { folders: [folder], entries } });
      if (pathname === '/api/collection/value-movements') {
        return route.fulfill({ json: { period: '1m', asOf, all: totals, folders: { 1: totals } } });
      }
      const entry = /^\/api\/collection\/entries\/(\d+)\/(pricing|printings)$/.exec(pathname);
      if (entry) {
        const listing = starters[Number(entry[1]) - 1];
        return route.fulfill({ json: entry[2] === 'pricing' ? listing : [listing] });
      }
      if (pathname === '/api/watchlists/default/items') {
        return route.fulfill({ json: { id: 'default', cards: [], sets: [] } });
      }
      if (/^\/api\/(health$|catalog\/|market\/(overview$|movements$|variants\/))/.test(pathname)) {
        return route.continue();
      }
      return route.abort('blockedbyclient');
    });
  }
  return { isolate, pikachu };
}
