import { useQuery } from '@tanstack/react-query';
import { ActivityIndicator, StyleSheet, Text } from 'react-native';

import { OwnedCardDetailModal } from '@/components/card-detail-modal';
import { CollectionDialog } from '@/components/collection-actions';
import { colors } from '@/constants/theme';
import { getCollection, type MarketPeriod, type OwnedMarketMover } from '@/lib/api';
import { collectionKey } from '@/lib/collection-cache';

export function OwnedMarketCardDetail({ mover, period, onClose }: {
  mover: OwnedMarketMover;
  period: MarketPeriod;
  onClose: () => void;
}) {
  const collection = useQuery({ queryKey: collectionKey, queryFn: ({ signal }) => getCollection(signal) });
  const entry = collection.data?.entries.find(({ id }) => id === mover.entryId);
  if (entry) {
    return <OwnedCardDetailModal entry={entry} initialPeriod={period} onClose={onClose}
      summary={<Text style={styles.meta}>{mover.condition} · {entry.quantity.toLocaleString()} in {entry.folder}</Text>} />;
  }
  return (
    <CollectionDialog title={mover.cardName} onClose={onClose}>
      {collection.isPending ? <ActivityIndicator accessibilityLabel="Loading card details" color={colors.brand} />
        : <Text style={styles.meta}>This card’s details are unavailable.</Text>}
    </CollectionDialog>
  );
}

const styles = StyleSheet.create({ meta: { color: colors.textMuted, fontSize: 12 } });
