import { Image } from 'expo-image';
import { AlertTriangle, ChevronRight, ImageOff, LineChart } from 'lucide-react-native';
import type { ReactNode } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from 'react-native';

import { MarketMovementValue } from '@/components/market-movement-value';
import { PriceHistoryChart } from '@/components/price-history-chart';
import { colors, spacing } from '@/constants/theme';
import { formatCurrency, resolveImageURL, type MarketMovementMode, type MarketMover, type OwnedMarketMover, type VariantHistory } from '@/lib/api';
import { marketQuoteFreshness } from '@/lib/market-freshness';

import { marketSectionStyles } from './market-section-styles';

export type MarketHistoryPanelProps = {
  activeVariantID: string;
  cardPicker?: ReactNode;
  comparedThrough?: string | null;
  compact: boolean;
  emptyMessage?: string;
  fetching: boolean;
  history: VariantHistory | undefined;
  movementMode: MarketMovementMode;
  onOpenDetails: (variantID: string) => void;
  openingDetails: boolean;
  selectedMover?: MarketMover | OwnedMarketMover;
};

export function MarketHistoryPanel({
  activeVariantID,
  cardPicker,
  comparedThrough,
  compact,
  emptyMessage = 'Select a card to see its price history.',
  fetching,
  history,
  movementMode,
  onOpenDetails,
  openingDetails,
  selectedMover,
}: MarketHistoryPanelProps) {
  const identity = history ?? selectedMover;
  const quote = selectedMover ?? history;
  const quoteDate = selectedMover?.endDate ?? history?.points.at(-1)?.date;
  const freshness = marketQuoteFreshness(quoteDate, comparedThrough);
  return (
    <View style={styles.chartPanel}>
      <View style={[styles.chartHeader, compact && styles.chartHeaderCompact]}>
        <View style={styles.chartHeading}>
          <View style={styles.sectionTitleRow}>
            <LineChart color={colors.brand} size={18} />
            <Text accessibilityRole="header" style={styles.sectionTitle}>Price history</Text>
            {history && history.signal !== 'regular' ? (
              <View style={styles.historySignal}>
                <AlertTriangle color={colors.warning} size={13} />
                <Text style={styles.historySignalText}>
                  {history.signal === 'volatile' ? 'High volatility' : 'Limited history'}
                </Text>
              </View>
            ) : null}
          </View>
          {cardPicker ? <View style={styles.historyPicker}>{cardPicker}</View> : null}
          {identity ? (
            <Pressable
              accessibilityHint={selectedMover && 'entryId' in selectedMover ? 'Opens your owned card details' : 'Opens the full catalog card details'}
              accessibilityLabel={`Open ${identity.cardName} card details`}
              accessibilityRole="button"
              onPress={() => onOpenDetails(identity.variantId)}
              style={({ pressed }) => [
                styles.chartIdentity,
                pressed && styles.chartIdentityPressed,
              ]}>
              <View
                accessibilityElementsHidden
                style={styles.historyImageFrame}>
                {identity.imageUrl ? (
                  <Image
                    accessibilityElementsHidden
                    contentFit="contain"
                    source={resolveImageURL(identity.imageUrl)}
                    style={styles.historyImage}
                  />
                ) : (
                  <ImageOff color={colors.textMuted} size={22} />
                )}
              </View>
              <View style={styles.chartIdentityCopy}>
                <Text style={styles.chartTitle}>{identity.cardName}</Text>
                <Text style={styles.chartMeta}>
                  {identity.setName} / {identity.printing} / {identity.condition}
                </Text>
              </View>
              {openingDetails ? (
                <ActivityIndicator color={colors.brand} size="small" />
              ) : (
                <ChevronRight color={colors.brand} size={20} />
              )}
            </Pressable>
          ) : null}
        </View>
        {quote ? (
          <View style={[styles.chartValue, compact && styles.chartValueCompact]}>
            <Text style={styles.currentPrice}>{formatCurrency(quote.endPrice)}</Text>
            {freshness ? <Text style={styles.chartMeta}>{freshness}</Text> : null}
            <MarketMovementValue
              amount={quote.changeAmount}
              mode={movementMode}
              percent={quote.changePercent}
              prominent
            />
            {history ? <Text style={styles.observationCount}>{history.points.length} observations</Text> : null}
          </View>
        ) : null}
      </View>
      {activeVariantID === '' ? (
        <View style={styles.chartLoading}>
          <Text style={styles.loadingText}>{emptyMessage}</Text>
        </View>
      ) : !history ? (
        <View style={styles.chartLoading}>
          {fetching ? <ActivityIndicator accessibilityLabel="Loading price history" color={colors.brand} />
            : <Text style={styles.loadingText}>Price history is unavailable for this card.</Text>}
        </View>
      ) : (
        <PriceHistoryChart points={history.points} />
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  chartPanel: {
    backgroundColor: colors.surface,
    borderColor: colors.border,
    borderRadius: 8,
    borderWidth: 1,
    marginTop: spacing.md,
    overflow: 'hidden',
    padding: spacing.md,
  },
  chartHeader: {
    alignItems: 'flex-start',
    flexDirection: 'row',
    gap: spacing.md,
    justifyContent: 'space-between',
    marginBottom: spacing.sm,
  },
  chartHeaderCompact: {
    alignItems: 'stretch',
    flexDirection: 'column',
  },
  chartHeading: {
    flex: 1,
    gap: 3,
    minWidth: 0,
  },
  sectionTitleRow: marketSectionStyles.sectionTitleRow,
  sectionTitle: marketSectionStyles.sectionTitle,
  historySignal: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: spacing.xs,
  },
  historySignalText: {
    color: colors.warning,
    fontSize: 10,
    fontWeight: '800',
    textTransform: 'uppercase',
  },
  historyPicker: { marginVertical: spacing.xs, maxWidth: 440, width: '100%' },
  chartIdentity: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: spacing.sm,
    marginTop: spacing.xs,
    paddingRight: spacing.xs,
  },
  chartIdentityPressed: {
    opacity: 0.76,
  },
  historyImageFrame: {
    alignItems: 'center',
    aspectRatio: 0.714,
    backgroundColor: colors.cardBackdrop,
    borderRadius: 4,
    justifyContent: 'center',
    overflow: 'hidden',
    width: 52,
  },
  historyImage: {
    height: '100%',
    width: '100%',
  },
  chartIdentityCopy: {
    flex: 1,
    minWidth: 0,
  },
  chartTitle: {
    color: colors.text,
    fontSize: 22,
    fontWeight: '800',
    marginTop: spacing.xs,
  },
  chartMeta: {
    color: colors.textMuted,
    fontSize: 12,
  },
  chartValue: {
    alignItems: 'flex-end',
    flexShrink: 0,
  },
  chartValueCompact: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: spacing.sm,
  },
  currentPrice: {
    color: colors.text,
    fontSize: 24,
    fontWeight: '800',
  },
  observationCount: {
    color: colors.textMuted,
    fontSize: 10,
  },
  chartLoading: {
    alignItems: 'center',
    height: 250,
    justifyContent: 'center',
  },
  loadingText: marketSectionStyles.loadingText,
});
