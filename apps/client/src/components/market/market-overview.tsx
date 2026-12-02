import { Activity, CalendarDays } from 'lucide-react-native';
import { StyleSheet, Text, View } from 'react-native';

import { marketEditionLabel } from '@/components/market-edition-control';
import { Metric } from '@/components/metric';
import { SelectionMenu } from '@/components/selection-menu';
import { colors, spacing } from '@/constants/theme';
import {
  formatPercent, formatSignedCurrency, type MarketEdition, type MarketMovementCondition, type MarketMover,
  type MarketOverview as MarketOverviewData, type OwnedMarketMover,
} from '@/lib/api';
import { formatMarketDate } from '@/lib/market-freshness';
import { marketMoverKey } from '@/lib/owned-market';

import { MarketHistoryPanel, type MarketHistoryPanelProps } from './market-history-panel';

import { marketSectionStyles } from './market-section-styles';

type MarketOverviewProps = {
  edition: MarketEdition;
  filterConditionLabel: string;
  history: MarketHistoryPanelProps;
  movers: (MarketMover | OwnedMarketMover)[];
  onSelect: (variantID: string) => void;
  owned: boolean;
  summary: MarketOverviewData['summary'];
  trendCondition: MarketMovementCondition;
};

export function MarketOverview({ edition, filterConditionLabel, history, movers, onSelect, owned, summary, trendCondition }: MarketOverviewProps) {
  const overviewHistory = (
    <MarketHistoryPanel
      {...history}
      cardPicker={movers.length > 1 ? (
        <SelectionMenu
          accessibilityLabel="Choose a card for price history"
          label="Chart card"
          onChange={onSelect}
          options={movers.map((mover) => ({
            label: `${mover.cardName} · ${mover.setName}${mover.cardNumber ? ` #${mover.cardNumber}` : ''} · ${mover.printing} · ${mover.condition}`,
            value: marketMoverKey(mover),
          }))}
          value={history.activeVariantID}
        />
      ) : null}
      emptyMessage="No priced movement in this range."
    />
  );

  return (
    <>
      {history.compact ? overviewHistory : null}
      <MarketBreadth rising={summary.risingVariants} unchanged={summary.unchangedVariants}
        falling={summary.fallingVariants} />
      <View style={styles.metrics}>
        <Metric
          icon={<CalendarDays color={colors.brass} size={18} />}
          label="Compared through"
          note={`${owned ? `${summary.evaluatedVariants.toLocaleString()} owned versions`
            : trendCondition === 'all' ? `${summary.evaluatedVariants.toLocaleString()} printings averaged`
            : formatVariantCount(summary.evaluatedVariants)} / ${marketEditionLabel(edition)}`}
          value={formatMarketDate(summary.asOf) ?? 'No data'}
        />
        <Metric
          icon={<Activity color={colors.burgundy} size={18} />}
          label="Median move"
          note={`${formatPercent(summary.medianChangePercent)} / ${filterConditionLabel}`}
          value={formatSignedCurrency(summary.medianChangeAmount)}
        />
      </View>

      {!history.compact ? overviewHistory : null}
    </>
  );
}

function MarketBreadth({ rising, unchanged, falling }: { rising: number; unchanged: number; falling: number }) {
  const counts = [
    { label: 'Rising', value: rising, color: colors.positive },
    { label: 'Unchanged', value: unchanged, color: colors.textMuted },
    { label: 'Falling', value: falling, color: colors.negative },
  ];
  const segments = counts.filter(({ value }) => value > 0);
  return (
    <View style={styles.breadth}>
      <Text accessibilityRole="header" style={styles.sectionTitle}>Market breadth</Text>
      {segments.length ? (
        <View aria-hidden style={styles.breadthBar}>
          {segments.map(({ label, value, color }) => (
            <View key={label} style={{ flexBasis: 0, flexGrow: value, backgroundColor: color }} />
          ))}
        </View>
      ) : null}
      <View style={styles.breadthTotals}>
        {counts.map(({ label, value, color }) => (
          <View key={label} style={styles.breadthTotal}>
            <Text style={[styles.breadthNumber, { color }]}>{value.toLocaleString()}</Text>
            <Text style={styles.chartMeta}>{label}</Text>
          </View>
        ))}
      </View>
    </View>
  );
}

function formatVariantCount(count: number): string {
  return `${count} fresh ${count === 1 ? 'variant' : 'variants'}`;
}

const styles = StyleSheet.create({
  metrics: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: spacing.md,
  },
  breadth: {
    backgroundColor: colors.surface, borderColor: colors.border, borderRadius: 8, borderWidth: 1,
    gap: spacing.sm, marginVertical: spacing.md, padding: spacing.md,
  },
  sectionTitle: marketSectionStyles.sectionTitle,
  breadthBar: {
    backgroundColor: colors.cardBackdrop, borderRadius: 4, flexDirection: 'row', height: 8, overflow: 'hidden',
  },
  breadthTotals: { flexDirection: 'row', gap: spacing.sm },
  breadthTotal: { flex: 1, gap: 2, minWidth: 0 },
  breadthNumber: { fontSize: 19, fontVariant: ['tabular-nums'], fontWeight: '800' },
  chartMeta: {
    color: colors.textMuted,
    fontSize: 12,
  },
});
