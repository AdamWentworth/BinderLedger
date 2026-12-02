import { describe, expect, it } from 'vitest';

import { summarizeCollection } from './collection-totals';

describe('summarizeCollection', () => {
  it('compares prices only where the same copies have a recorded positive cost', () => {
    const totals = summarizeCollection([
      { quantity: 2, purchaseAmount: '5.00', unitPrice: 8 },
      { quantity: 1, purchaseAmount: '20.00', unitPrice: null },
      { quantity: 1, purchaseAmount: '0.00', unitPrice: 4 },
      { quantity: 1, purchaseAmount: null, unitPrice: 3 },
    ]);

    expect(totals).toEqual({ copies: 5, priced: 4, copiesWithCost: 4, returnCopies: 2, paid: 30, value: 23, returnPercent: 60 });
  });

  it('keeps missing totals distinct from zero', () => {
    expect(summarizeCollection([])).toEqual({
      copies: 0, priced: 0, copiesWithCost: 0, returnCopies: 0, paid: null, value: null, returnPercent: null,
    });
    expect(summarizeCollection([{ quantity: 1, purchaseAmount: '0.00', unitPrice: 0 }])).toEqual({
      copies: 1, priced: 1, copiesWithCost: 1, returnCopies: 0, paid: 0, value: 0, returnPercent: null,
    });
  });
});
