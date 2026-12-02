import { useInfiniteQuery } from '@tanstack/react-query';

import { getMarketMovements } from '@/lib/api';

type MovementFilters = Omit<Parameters<typeof getMarketMovements>[0], 'limit' | 'offset' | 'signal'>;

export function useMarketMovementPages(
  view: 'movements' | 'set-cards',
  enabled: boolean,
  filters: MovementFilters,
  basketEdition?: string,
) {
  return useInfiniteQuery({
    queryKey: ['market', view, filters, basketEdition],
    queryFn: ({ pageParam, signal }) => getMarketMovements({ ...filters, limit: 24, offset: pageParam, signal }),
    initialPageParam: 0,
    getNextPageParam: (lastPage) => {
      const nextOffset = lastPage.offset + lastPage.movements.length;
      return nextOffset < lastPage.total ? nextOffset : undefined;
    },
    enabled,
    staleTime: 5 * 60_000,
  });
}
