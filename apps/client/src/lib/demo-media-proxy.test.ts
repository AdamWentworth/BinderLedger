import { describe, expect, it } from 'vitest';

import { parseCaptureAPIOrigin, resolveCaptureProxyRequest } from './demo-media-proxy.mts';

const apiOrigin = parseCaptureAPIOrigin('http://192.0.2.10:4000');
const captureOrigin = 'http://127.0.0.1:8084';

describe('parseCaptureAPIOrigin', () => {
  it('accepts a bare HTTP or HTTPS origin', () => {
    expect(parseCaptureAPIOrigin('https://api.example.test').href).toBe(
      'https://api.example.test/',
    );
  });

  it.each([
    'file:///tmp/catalog.json',
    'http://user:password@api.example.test',
    'https://api.example.test/internal',
    'https://api.example.test/?target=internal',
    'https://api.example.test/#internal',
  ])('rejects unsafe API origin %s', (value) => {
    expect(() => parseCaptureAPIOrigin(value)).toThrow();
  });
});

describe('resolveCaptureProxyRequest', () => {
  it('rebuilds an approved read request against the configured origin', () => {
    const result = resolveCaptureProxyRequest(
      'GET',
      new URL('/api/catalog/listings?condition=Near+Mint&limit=24&offset=0', captureOrigin),
      apiOrigin,
    );

    expect(result.status).toBe('ok');
    if (result.status !== 'ok') return;
    expect(result.method).toBe('GET');
    expect(result.target.origin).toBe(apiOrigin.origin);
    expect(result.target.pathname).toBe('/api/catalog/listings');
    expect(result.target.searchParams.get('condition')).toBe('Near Mint');
  });

  it('keeps URL-like search text in the query and leaves the configured origin unchanged', () => {
    const api = parseCaptureAPIOrigin('https://api.example.test:8443');
    const request = new URL('/api/catalog/cards', captureOrigin);
    const search = 'https://reference.example.test/cards?q=Sun & Moon#1';
    request.searchParams.set('q', search);

    const result = resolveCaptureProxyRequest('GET', request, api);

    expect(result.status).toBe('ok');
    if (result.status !== 'ok') return;
    expect(result.target.origin).toBe('https://api.example.test:8443');
    expect(result.target.pathname).toBe('/api/catalog/cards');
    expect([...result.target.searchParams]).toEqual([['q', search]]);
    expect(api.href).toBe('https://api.example.test:8443/');
  });

  it.each([
    ['HEAD', '/api/catalog/images/card--unlimited--normal--english.jpg'],
    ['GET', '/api/market/variants/variant_123/history?period=1m'],
    ['GET', '/api/catalog/sets/base1/pricing?period=1m'],
  ])('keeps %s %s on the configured API', (method, path) => {
    const result = resolveCaptureProxyRequest(method, new URL(path, captureOrigin), apiOrigin);

    expect(result.status).toBe('ok');
    if (result.status !== 'ok') return;
    expect(result.method).toBe(method);
    expect(result.target.href).toBe(apiOrigin.origin + path);
  });

  it.each(['POST', 'PUT', 'PATCH', 'DELETE'])('rejects the mutation method %s', (method) => {
    expect(
      resolveCaptureProxyRequest(method, new URL('/api/catalog/cards', captureOrigin), apiOrigin),
    ).toEqual({ status: 'method-not-allowed' });
  });

  it.each([
    '/api/watchlists/default/cards',
    '/api/scans',
    '/api/catalog/images/..%2Fsecret.jpg',
    '/api/market/variants/..%2Fwatchlists/history',
    '/api//attacker.example.test',
  ])('rejects the unapproved or malformed path %s', (pathname) => {
    expect(
      resolveCaptureProxyRequest('GET', new URL(pathname, captureOrigin), apiOrigin),
    ).toEqual({ status: 'not-found' });
  });

  it('rejects unexpected, duplicate, and oversized query parameters', () => {
    const requests = [
      '/api/catalog/cards?target=http://169.254.169.254/',
      '/api/catalog/cards?limit=24&limit=100',
      `/api/catalog/cards?q=${'a'.repeat(513)}`,
    ];

    for (const request of requests) {
      expect(
        resolveCaptureProxyRequest('GET', new URL(request, captureOrigin), apiOrigin),
      ).toEqual({ status: 'not-found' });
    }
  });
});
