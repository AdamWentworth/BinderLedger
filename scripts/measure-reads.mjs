// A single client reading existing data. This script never invokes a price provider.
import { performance } from 'node:perf_hooks';

const base = new URL(process.env.EXPO_PUBLIC_API_URL);
if (!['http:', 'https:'].includes(base.protocol) || base.username || base.password ||
    base.pathname !== '/' || base.search || base.hash) {
  throw new Error('Set EXPO_PUBLIC_API_URL to a trusted BinderLedger API origin.');
}

const routes = [
  ['/api/catalog/listings?condition=Near+Mint&sort=set_number&limit=24', 'listings'],
  ['/api/market/movements?period=1d&condition=all&limit=24', 'movements'],
  ['/api/market/overview?period=1w&condition=all&limit=8', 'sets'],
];
const samples = 30;
for (const [path, key] of routes) {
  const timings = [];
  let rows;
  for (let i = 0; i <= samples; i++) {
    const start = performance.now();
    const response = await fetch(new URL(path, base), {
      redirect: 'error',
      signal: AbortSignal.timeout(10000),
    });
    if (!response.ok) throw new Error(`${key} returned HTTP ${response.status}`);
    const result = await response.json();
    const elapsed = performance.now() - start;
    if (!Array.isArray(result[key]) || !result[key].length) {
      throw new Error(`Expected a nonempty ${key} array. Use a populated database.`);
    }
    rows = result[key].length;
    if (i > 0) timings.push(elapsed);
    await new Promise((resolve) => setTimeout(resolve, 150));
  }
  timings.sort((a, b) => a - b);
  const middle = samples / 2;
  const median = (timings[middle - 1] + timings[middle]) / 2;
  const p95 = timings[Math.ceil(0.95 * samples) - 1];
  console.log(`${path} | ${rows} ${key} | n=${samples} | median ${median.toFixed(1)} ms | p95 ${p95.toFixed(1)} ms`);
}
