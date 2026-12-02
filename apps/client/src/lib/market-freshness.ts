const dateFormat = new Intl.DateTimeFormat('en-US', {
  month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC',
});

export function formatMarketDate(date: string | null | undefined): string | null {
  if (!date) return null;
  const observedOn = new Date(`${date}T00:00:00Z`);
  return Number.isNaN(observedOn.getTime()) ? null : dateFormat.format(observedOn);
}

export function isCarriedForward(quoteDate: string, comparedThrough: string | null | undefined): boolean {
  return Boolean(quoteDate && comparedThrough && quoteDate < comparedThrough);
}

export function marketQuoteFreshness(quoteDate: string | undefined, comparedThrough?: string | null): string | null {
  const label = formatMarketDate(quoteDate);
  if (!quoteDate || !label) return null;
  return `${isCarriedForward(quoteDate, comparedThrough) ? 'Carried forward from' : 'Price from'} ${label}`;
}

export function carriedForwardLabel(copies: number): string {
  return `Previous prices kept for ${copies.toLocaleString()} ${copies === 1 ? 'copy' : 'copies'}`;
}
