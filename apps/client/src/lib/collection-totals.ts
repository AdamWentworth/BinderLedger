import type { CollectionEntry } from './api';

export type CollectionTotals = {
  copies: number;
  priced: number;
  copiesWithCost: number;
  returnCopies: number;
  paid: number | null;
  value: number | null;
  returnPercent: number | null;
};

export function summarizeCollection(
  entries: Pick<CollectionEntry, 'quantity' | 'purchaseAmount' | 'unitPrice'>[],
): CollectionTotals {
  let copies = 0;
  let priced = 0;
  let copiesWithCost = 0;
  let paid: number | null = null;
  let value: number | null = null;
  let comparablePaid = 0;
  let comparableValue = 0;
  let returnCopies = 0;

  for (const entry of entries) {
    copies += entry.quantity;
    const cost = entry.purchaseAmount === null ? null : Number(entry.purchaseAmount) * entry.quantity;
    if (cost !== null) {
      paid = (paid ?? 0) + cost;
      copiesWithCost += entry.quantity;
    }
    if (entry.unitPrice === null) continue;

    const market = entry.unitPrice * entry.quantity;
    priced += entry.quantity;
    value = (value ?? 0) + market;
    if (cost !== null && cost > 0) {
      returnCopies += entry.quantity;
      comparablePaid += cost;
      comparableValue += market;
    }
  }

  return {
    copies,
    priced,
    copiesWithCost,
    returnCopies,
    paid,
    value,
    returnPercent: comparablePaid > 0 ? (comparableValue - comparablePaid) / comparablePaid * 100 : null,
  };
}
