import { type QueryClient } from '@tanstack/react-query';

export const collectionKey = ['collection'] as const;

export function refreshCollection(client: QueryClient) {
  void client.invalidateQueries({
    queryKey: collectionKey,
    predicate: ({ queryKey }) => queryKey.length > collectionKey.length,
  });
  return client.invalidateQueries({ queryKey: collectionKey, exact: true });
}
