import type {
  MarketMover, MarketMovementDirection, MarketMovementMode, MarketOverview, MarketSetMovement, OwnedMarketHolding, OwnedMarketMover,
} from './api';
import { isCarriedForward } from './market-freshness';

export function marketMoverKey(mover: MarketMover | OwnedMarketMover) {
  return 'entryId' in mover ? `owned:${mover.entryId}` : mover.variantId;
}

export function filterOwnedMarket(holdings: OwnedMarketHolding[], {
  condition = 'all', edition = '', setId = '', query = '',
}: { condition?: string; edition?: string; setId?: string; query?: string }) {
  const search = query.trim().toLocaleLowerCase();
  return holdings.filter((holding) => (condition === 'all' || condition === holding.condition)
    && (!edition || edition === holding.edition) && (!setId || setId === holding.setId)
    && (!search || [holding.cardName, holding.cardNumber, holding.setName, holding.printing, holding.condition]
      .join(' ').toLocaleLowerCase().includes(search)));
}

export function rankOwnedMarket(holdings: OwnedMarketHolding[], direction: MarketMovementDirection, rank: MarketMovementMode) {
  const value = (holding: OwnedMarketHolding) => rank === 'amount' ? holding.changeAmount : holding.changePercent;
  return holdings.filter((holding) => holding.hasComparison && (direction === 'all'
    || (direction === 'gainers' ? holding.changeAmount > 0 : holding.changeAmount < 0)))
    .sort((a, b) => direction === 'decliners' ? value(a) - value(b) : Math.abs(value(b)) - Math.abs(value(a)));
}

export function ownedMarketCoverage(holdings: OwnedMarketHolding[], comparedThrough: string | null | undefined) {
  let owned = 0;
  let compared = 0;
  let carried = 0;
  for (const holding of holdings) {
    owned += holding.quantity;
    if (holding.hasComparison) {
      compared += holding.quantity;
      if (holding.carriedForward || isCarriedForward(holding.endDate, comparedThrough)) carried += holding.quantity;
    }
  }
  return { owned, compared, carried };
}

export function summarizeOwnedMarket(holdings: OwnedMarketHolding[], asOf: string | null): MarketOverview['summary'] {
  const compared = [...new Map(holdings.filter((holding) => holding.hasComparison)
    .map((holding) => [holding.variantId, holding])).values()];
  const risingVariants = compared.filter((holding) => holding.changeAmount > 0).length;
  const fallingVariants = compared.filter((holding) => holding.changeAmount < 0).length;
  return {
    asOf: asOf ?? '', evaluatedVariants: compared.length, risingVariants, fallingVariants,
    unchangedVariants: compared.length - risingVariants - fallingVariants,
    medianChangeAmount: median(compared.map((holding) => holding.changeAmount)),
    medianChangePercent: median(compared.map((holding) => holding.changePercent)),
  };
}

function median(values: number[]) {
  if (!values.length) return 0;
  values.sort((a, b) => a - b);
  const middle = Math.floor(values.length / 2);
  return values.length % 2 ? values[middle] : (values[middle - 1] + values[middle]) / 2;
}

export function summarizeOwnedSets(holdings: OwnedMarketHolding[], comparedThrough: string | null | undefined): MarketSetMovement[] {
  const sets = new Map<string, MarketSetMovement>();
  for (const holding of holdings) {
    const { setId, setName, setLogoUrl, setSymbolUrl, edition, quantity, hasComparison, startPrice, endPrice } = holding;
    const key = JSON.stringify([setId, edition]);
    let set = sets.get(key);
    if (!set) {
      set = { setId, setName, logoUrl: setLogoUrl, symbolUrl: setSymbolUrl, edition, variantCount: 0,
        expectedPrintingCount: 0, carriedForwardCopies: 0, startValue: 0, endValue: 0, changeAmount: 0, changePercent: 0 };
      sets.set(key, set);
    }
    set.expectedPrintingCount = (set.expectedPrintingCount ?? 0) + quantity;
    if (hasComparison) {
      set.variantCount += quantity;
      if (holding.carriedForward || isCarriedForward(holding.endDate, comparedThrough)) {
        set.carriedForwardCopies = (set.carriedForwardCopies ?? 0) + quantity;
      }
      set.startValue += startPrice * quantity;
      set.endValue += endPrice * quantity;
    }
  }
  return [...sets.values()];
}
