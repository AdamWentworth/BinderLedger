import { type ReactNode } from 'react';
import { StyleSheet, Text, View } from 'react-native';

import { MarketPeriodControl } from '@/components/market-period-control';
import { colors, spacing } from '@/constants/theme';
import { type CollectionValueMovement, type OwnedMarketPeriod } from '@/lib/api';
import { formatQualityDate } from '@/lib/card-detail-utils';
import { type CollectionTotals } from '@/lib/collection-totals';
import { formatCurrency, formatPercent, formatSignedCurrency } from '@/lib/formatters';

const periodLabels: Record<OwnedMarketPeriod, string> = {
  '1d': '1-day price change',
  '1w': '7-day price change',
  '1m': '30-day price change',
  '1y': '1-year price change',
};

export function CollectionValueRange({ period, onChange, asOf, loading, error, carriedForwardCopies = 0, children }: {
  period: OwnedMarketPeriod;
  onChange: (period: OwnedMarketPeriod) => void;
  asOf?: string | null;
  loading: boolean;
  error: boolean;
  carriedForwardCopies?: number;
  children?: ReactNode;
}) {
  const status = loading ? 'Comparing saved prices…' : error ? 'Value changes are unavailable.'
    : asOf ? `As of ${formatQualityDate(asOf)} · Copies you own today` : 'No saved prices yet';
  return (
    <View style={styles.panel}>
      <View style={styles.panelHeader}>
        <Text accessibilityRole="header" style={styles.heading}>Price change period</Text>
        <MarketPeriodControl includeAll={false} period={period} onChange={(next) => {
          if (next !== 'all') onChange(next);
        }} />
      </View>
      <Text accessibilityLiveRegion="polite" style={styles.meta}>{status}</Text>
      {!loading && !error && carriedForwardCopies > 0 ? (
        <Text style={styles.meta}>Previous prices kept for {carriedForwardCopies.toLocaleString()} {carriedForwardCopies === 1 ? 'copy' : 'copies'}</Text>
      ) : null}
      {children}
    </View>
  );
}

export type CollectionValueChangeProps = {
  period: OwnedMarketPeriod;
  copies: number;
  movement?: CollectionValueMovement;
  state: 'loading' | 'error' | 'ready';
  detailed?: boolean;
};

export function CollectionValueChange({ period, copies, movement, state, detailed = false }: CollectionValueChangeProps) {
  const change = movement?.changeAmount ?? null;
  const percent = movement?.changePercent ?? null;
  const percentLabel = percent === 0 && change ? `${change > 0 ? 'Up' : 'Down'} <0.01%` : formatPercent(percent);
  const color = change === null || change === 0 ? colors.textMuted : change > 0 ? colors.positive : colors.negative;
  const marketCopies = (movement?.ownedCopies ?? copies).toLocaleString();
  const coverage = copies === 0 ? 'No cards yet' : state === 'loading' ? 'Loading saved prices…' : state === 'error'
    ? 'Price history unavailable' : `${(movement?.comparedCopies ?? 0).toLocaleString()} of ${marketCopies} compared`;
  return (
    <View style={detailed ? styles.detail : styles.tile}>
      <View style={styles.row}>
        <View style={styles.rangeLabel}>
          <Text numberOfLines={1} style={styles.rangeTitle}>{periodLabels[period]}</Text>
          <Text numberOfLines={1} style={styles.meta}>{coverage}</Text>
        </View>
        <View style={styles.movementNumbers}>
          <Text adjustsFontSizeToFit minimumFontScale={0.75} numberOfLines={1} style={[styles.change, { color }]}>
            {change === null ? '—' : formatSignedCurrency(change)}
          </Text>
          {percent !== null ? (
            <Text numberOfLines={1} style={[styles.changePercent, { color }]}>{percentLabel}</Text>
          ) : null}
        </View>
      </View>
      {detailed && movement?.startValue != null && movement.endValue != null ? (
        <Text style={styles.meta}>{formatCurrency(movement.startValue)} → {formatCurrency(movement.endValue)} for compared copies</Text>
      ) : null}
    </View>
  );
}

export function CollectionValueFigures({ totals, inset = false }: { totals: CollectionTotals; inset?: boolean }) {
  const total = totals.copies.toLocaleString();
  const returnColor = totals.returnPercent === null || totals.returnPercent === 0 ? colors.textMuted
    : totals.returnPercent > 0 ? colors.positive : colors.negative;
  return (
    <View style={[styles.figures, inset && styles.insetFigures]}>
      <CollectionValueFigure label="Market value" value={totals.value === null ? '—' : formatCurrency(totals.value)}
        coverage={`${totals.priced.toLocaleString()} of ${total} priced`} primary />
      <CollectionValueFigure label="Amount paid" value={totals.paid === null ? '—' : formatCurrency(totals.paid)}
        coverage={`${totals.copiesWithCost.toLocaleString()} of ${total} with cost`} />
      <CollectionValueFigure label="Return vs. paid" value={totals.returnPercent === null ? '—' : formatPercent(totals.returnPercent)}
        coverage={`${totals.returnCopies.toLocaleString()} of ${total} with price & cost`} color={returnColor} />
    </View>
  );
}

function CollectionValueFigure({ label, value, coverage, color = colors.text, primary = false }: {
  label: string;
  value: string;
  coverage: string;
  color?: string;
  primary?: boolean;
}) {
  const fontSize = value.length > 10 ? 13 : primary && value.length <= 8 ? 18 : 15;
  return (
    <View style={[styles.figure, primary && styles.primaryFigure]}>
      <Text numberOfLines={1} style={styles.figureLabel}>{label}</Text>
      <Text adjustsFontSizeToFit minimumFontScale={0.72} numberOfLines={1}
        style={[styles.figureValue, { color, fontSize }]}>{value}</Text>
      <Text numberOfLines={2} style={styles.figureCoverage}>{coverage}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  panel: {
    backgroundColor: colors.surface, borderColor: colors.border, borderRadius: 8, borderWidth: 1, gap: spacing.xs,
    marginBottom: spacing.sm, paddingHorizontal: spacing.sm, paddingVertical: spacing.sm,
  },
  panelHeader: {
    alignItems: 'center', columnGap: spacing.md, flexDirection: 'row', flexWrap: 'wrap',
    justifyContent: 'space-between', rowGap: spacing.xs,
  },
  heading: { color: colors.text, fontSize: 14, fontWeight: '800' },
  meta: { color: colors.textMuted, fontSize: 11 },
  row: { alignItems: 'center', flexDirection: 'row', gap: spacing.sm, justifyContent: 'space-between', minHeight: 35 },
  tile: {
    backgroundColor: colors.cardBackdrop, borderColor: colors.border, borderTopWidth: 1,
    paddingHorizontal: 12, paddingVertical: spacing.sm,
  },
  detail: { borderColor: colors.border, borderTopWidth: StyleSheet.hairlineWidth, gap: spacing.xs, paddingTop: spacing.xs },
  rangeLabel: { flexShrink: 1, gap: 2, minWidth: 0 },
  rangeTitle: { color: colors.brand, fontSize: 12, fontWeight: '800', lineHeight: 16 },
  movementNumbers: { alignItems: 'flex-end', flexShrink: 1, minWidth: 0 },
  change: { fontSize: 15, fontVariant: ['tabular-nums'], fontWeight: '800', lineHeight: 19 },
  changePercent: { fontSize: 11, fontVariant: ['tabular-nums'], fontWeight: '700', lineHeight: 14 },
  figures: {
    backgroundColor: colors.surface,
    borderTopColor: colors.border,
    borderTopWidth: StyleSheet.hairlineWidth,
    flexDirection: 'row',
    gap: spacing.sm,
    paddingHorizontal: 12,
    paddingVertical: 9,
  },
  insetFigures: {
    borderColor: colors.border, borderRadius: 8, borderWidth: 1, marginBottom: spacing.xs,
  },
  figure: { flex: 1, gap: 2, minWidth: 0 },
  primaryFigure: { flex: 1.16 },
  figureLabel: { color: colors.paper, fontSize: 11, fontWeight: '700', lineHeight: 14 },
  figureCoverage: { color: colors.textMuted, fontSize: 10, lineHeight: 13, minHeight: 26 },
  figureValue: { fontVariant: ['tabular-nums'], fontWeight: '800', lineHeight: 22 },
});
