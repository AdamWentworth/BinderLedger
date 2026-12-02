import { Fragment, type ReactNode } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from 'react-native';

import { EmptyState } from '@/components/empty-state';
import { MarketMoverRow } from '@/components/market-mover-row';
import { colors, spacing } from '@/constants/theme';
import type { MarketMovementMode, MarketMover, OwnedMarketMover } from '@/lib/api';
import { marketMoverKey } from '@/lib/owned-market';

import { marketSectionStyles } from './market-section-styles';

export type MarketResults = {
  comparedThrough?: string | null;
  fetchingNextPage: boolean;
  hasNextPage: boolean;
  historyPanel: ReactNode;
  isError: boolean;
  isPending: boolean;
  movers: (MarketMover | OwnedMarketMover)[];
  movementMode: MarketMovementMode;
  resultUnit?: string;
  onLoadMore: () => void;
  onSelect: (variantID: string) => void;
  selectedVariantID: string;
  total: number;
};

type MovementResultsProps = MarketResults & {
  emptyMessage: string;
  emptyTitle: string;
  errorMessage: string;
  errorTitle: string;
};

export function MovementResults({
  comparedThrough,
  emptyMessage,
  emptyTitle,
  errorMessage,
  errorTitle,
  fetchingNextPage,
  hasNextPage,
  historyPanel,
  isError,
  isPending,
  movers,
  movementMode,
  resultUnit = 'printings',
  onLoadMore,
  onSelect,
  selectedVariantID,
  total,
}: MovementResultsProps) {
  if (isPending) {
    return (
      <View style={styles.browseLoading}>
        <ActivityIndicator color={colors.brand} size="large" />
        <Text style={styles.loadingText}>Loading card movement</Text>
      </View>
    );
  }
  if (isError) return <EmptyState message={errorMessage} title={errorTitle} />;
  if (movers.length === 0) return <EmptyState message={emptyMessage} title={emptyTitle} />;

  return (
    <>
      <View style={styles.browseList}>
        {movers.map((mover, index) => {
          const key = marketMoverKey(mover);
          return (
            <Fragment key={key}>
              <MarketMoverRow
                comparedThrough={comparedThrough}
                mover={mover}
                movementMode={movementMode}
                onPress={() => onSelect(selectedVariantID === key ? '' : key)}
                rank={index + 1}
                selected={selectedVariantID === key}
              />
              {selectedVariantID === key ? historyPanel : null}
            </Fragment>
          );
        })}
      </View>
      {hasNextPage ? (
        <Pressable
          accessibilityLabel="Load more card movement"
          accessibilityRole="button"
          disabled={fetchingNextPage}
          onPress={onLoadMore}
          style={({ pressed }) => [
            styles.loadMore,
            pressed && styles.loadMorePressed,
            fetchingNextPage && styles.loadMoreDisabled,
          ]}>
          {fetchingNextPage ? <ActivityIndicator color={colors.brand} size="small" /> : null}
          <Text style={styles.loadMoreText}>
            {fetchingNextPage ? 'Loading more' : 'Load 24 more'}
          </Text>
        </Pressable>
      ) : (
        <Text style={styles.endOfResults}>All {total} matching {resultUnit} shown</Text>
      )}
    </>
  );
}

const styles = StyleSheet.create({
  browseLoading: {
    alignItems: 'center',
    borderColor: colors.border,
    borderRadius: 8,
    borderWidth: 1,
    gap: spacing.sm,
    justifyContent: 'center',
    minHeight: 220,
  },
  loadingText: marketSectionStyles.loadingText,
  browseList: {
    gap: spacing.sm,
  },
  loadMore: {
    alignItems: 'center',
    alignSelf: 'center',
    backgroundColor: colors.surfaceRaised,
    borderColor: colors.border,
    borderRadius: 6,
    borderWidth: 1,
    flexDirection: 'row',
    gap: spacing.sm,
    justifyContent: 'center',
    marginTop: spacing.lg,
    minHeight: 44,
    minWidth: 180,
    paddingHorizontal: spacing.lg,
  },
  loadMorePressed: {
    backgroundColor: colors.surfaceQuiet,
  },
  loadMoreDisabled: {
    opacity: 0.72,
  },
  loadMoreText: {
    color: colors.text,
    fontSize: 12,
    fontWeight: '800',
  },
  endOfResults: {
    color: colors.textMuted,
    fontSize: 11,
    marginTop: spacing.lg,
    textAlign: 'center',
  },
});
