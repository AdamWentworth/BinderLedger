import { useQuery } from '@tanstack/react-query';
import { Image } from 'expo-image';
import { ArrowRight, ChevronLeft, ChevronRight, ImageOff } from 'lucide-react-native';
import { useRef, useState } from 'react';
import { ActivityIndicator, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';

import { CardDetailModal } from '@/components/card-detail-modal';
import { CollectionDialog } from '@/components/collection-actions';
import { MarketDirectionControl } from '@/components/market-direction-control';
import { MarketMovementValue } from '@/components/market-movement-value';
import { OwnedMarketCardDetail } from '@/components/owned-market-card-detail';
import { colors, spacing } from '@/constants/theme';
import {
  formatCurrency, formatPercent, formatSignedCurrency, getCatalogListingForVariant,
  getMarketMovements, getOwnedMarketMovements, type MarketMovementDirection,
  type MarketMover, type OwnedMarketMover, resolveImageURL,
} from '@/lib/api';
import { collectionKey } from '@/lib/collection-cache';
import { carriedForwardLabel, formatMarketDate, marketQuoteFreshness } from '@/lib/market-freshness';

type DailyMover = MarketMover | OwnedMarketMover;

export function DailyMoversPreview({ owned, direction, onChangeDirection, onSeeAll }: {
  owned: boolean;
  direction: Exclude<MarketMovementDirection, 'all'>;
  onChangeDirection: (direction: Exclude<MarketMovementDirection, 'all'>) => void;
  onSeeAll: () => void;
}) {
  const [selected, setSelected] = useState<DailyMover | null>(null);
  const market = useQuery({
    queryKey: ['market', 'daily', 'all', direction],
    queryFn: ({ signal }) => getMarketMovements({ period: '1d', condition: 'all', direction, limit: 6, signal }),
    enabled: !owned,
    staleTime: 5 * 60_000,
  });
  const collection = useQuery({
    queryKey: [...collectionKey, 'movements', '1d'],
    queryFn: ({ signal }) => getOwnedMarketMovements('1d', signal),
    enabled: owned,
  });
  const report = owned ? collection : market;
  const rising = direction === 'gainers';
  const movers = (owned
    ? (collection.data?.movers ?? [])
      .filter(({ changeAmount }) => rising ? changeAmount > 0 : changeAmount < 0)
      .sort((a, b) => rising ? b.changeAmount - a.changeAmount : a.changeAmount - b.changeAmount)
    : market.data?.movements ?? []).slice(0, 6);
  const asOf = owned ? collection.data?.asOf : market.data?.movements[0]?.endDate;
  const comparedThrough = formatMarketDate(asOf);
  const carried = owned ? collection.data?.carriedForwardCopies ?? 0 : 0;
  const context = owned ? (collection.data
    ? `${collection.data.comparedCopies.toLocaleString()} of ${collection.data.ownedCopies.toLocaleString()} copies compared` : '')
    : 'All raw conditions';
  const caption = [comparedThrough && `Compared through ${comparedThrough}`, context,
    carried > 0 && carriedForwardLabel(carried)].filter(Boolean).join(' · ');
  return (
    <View style={styles.panel} testID="daily-movers-preview">
      <View style={styles.header}>
        <Text accessibilityRole="header" style={styles.title}>Daily movers</Text>
        <Pressable accessibilityRole="button" accessibilityLabel="See all daily movers" onPress={onSeeAll} style={styles.seeAll}>
          <Text style={styles.link}>See all</Text>
          <ArrowRight color={colors.brand} size={16} />
        </Pressable>
      </View>
      <View style={styles.controls}>
        <MarketDirectionControl direction={direction} includeAll={false} onChange={(next) => {
          if (next !== 'all') onChangeDirection(next);
        }} />
      </View>
      {report.isPending ? (
        <View style={styles.feedback}><ActivityIndicator accessibilityLabel="Loading daily movers" color={colors.brand} /></View>
      ) : report.isError ? (
        <View style={styles.feedback}><Text style={styles.meta}>Daily price changes are unavailable.</Text></View>
      ) : movers.length ? (
        <DailyMoverRail key={`${owned}:${direction}`} caption={caption} comparedThrough={asOf} movers={movers} onOpen={setSelected} />
      ) : (
        <View style={styles.feedback}>
          <Text style={styles.meta}>{owned && collection.data?.ownedCopies === 0 ? 'Add cards to see your daily movers.'
            : `No daily ${direction} in ${owned ? 'your collection' : 'the tracked market'}.`}</Text>
        </View>
      )}
      {!movers.length && caption ? <Text accessibilityLiveRegion="polite" style={styles.meta}>{caption}</Text> : null}
      {selected ? ('entryId' in selected
        ? <OwnedMarketCardDetail mover={selected} period="1d" onClose={() => setSelected(null)} />
        : <DailyMoverDetail mover={selected} onClose={() => setSelected(null)} />) : null}
    </View>
  );
}

function DailyMoverRail({ caption, comparedThrough, movers, onOpen }: {
  caption: string;
  comparedThrough?: string | null;
  movers: DailyMover[];
  onOpen: (mover: DailyMover) => void;
}) {
  const scroll = useRef<ScrollView>(null);
  const [width, setWidth] = useState(0);
  const [offset, setOffset] = useState(0);
  const cardWidth = width && width < 560 ? Math.max(1, Math.min(270, width - 22)) : 270;
  const step = cardWidth + spacing.sm;
  const maxOffset = Math.max(0, movers.length * step - spacing.sm - width);
  return (
    <View onLayout={({ nativeEvent }) => setWidth(nativeEvent.layout.width)}>
      <ScrollView ref={scroll} horizontal keyboardShouldPersistTaps="handled" showsHorizontalScrollIndicator={false}
        contentContainerStyle={styles.track} scrollEventThrottle={32}
        onScroll={({ nativeEvent }) => setOffset(nativeEvent.contentOffset.x)}>
        {movers.map((mover) => (
          <DailyMoverTile key={mover.variantId} comparedThrough={comparedThrough} mover={mover} width={cardWidth} onPress={() => onOpen(mover)} />
        ))}
      </ScrollView>
      <View style={styles.footer}>
        {caption ? <Text accessibilityLiveRegion="polite" style={[styles.meta, styles.caption]}>{caption}</Text> : null}
        {width > 0 && maxOffset > 1 ? (
          <View style={styles.railActions}>
            <Pressable accessibilityRole="button" accessibilityLabel="Previous daily movers" disabled={offset <= 1}
              onPress={() => scroll.current?.scrollTo({ x: Math.max(0, offset - step), animated: true })} style={styles.railButton}>
              <ChevronLeft color={offset <= 1 ? colors.textMuted : colors.brand} size={18} />
            </Pressable>
            <Pressable accessibilityRole="button" accessibilityLabel="Next daily movers" disabled={offset >= maxOffset - 1}
              onPress={() => scroll.current?.scrollTo({ x: Math.min(maxOffset, offset + step), animated: true })} style={styles.railButton}>
              <ChevronRight color={offset >= maxOffset - 1 ? colors.textMuted : colors.brand} size={18} />
            </Pressable>
          </View>
        ) : null}
      </View>
    </View>
  );
}

function DailyMoverTile({ comparedThrough, mover, width, onPress }: {
  comparedThrough?: string | null;
  mover: DailyMover;
  width: number;
  onPress: () => void;
}) {
  const owned = 'entryId' in mover;
  const price = formatCurrency(mover.endPrice);
  const condition = owned ? `${mover.condition} · ${mover.quantity.toLocaleString()} owned` : mover.condition;
  const freshness = marketQuoteFreshness(mover.endDate, comparedThrough);
  const name = `${mover.cardName}, ${mover.setName}, ${condition}, ${mover.printing}, ${price}, ${formatSignedCurrency(mover.changeAmount)}, ${formatPercent(mover.changePercent)}`;
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={`View ${name}${freshness ? `, ${freshness}` : ''}`} onPress={onPress}
      style={({ pressed }) => [styles.tile, { width }, pressed && styles.pressed]}>
      <View style={styles.art}>
        {mover.imageUrl ? <Image accessible={false} contentFit="contain" source={resolveImageURL(mover.imageUrl)} style={styles.image} />
          : <ImageOff color={colors.textMuted} size={22} />}
      </View>
      <View style={styles.info}>
        <Text numberOfLines={1} style={styles.name}>{mover.cardName}</Text>
        <View style={styles.set}>
          {mover.setSymbolUrl ? <Image accessible={false} contentFit="contain" source={resolveImageURL(mover.setSymbolUrl)} style={styles.symbol} /> : null}
          <Text numberOfLines={1} style={styles.setName}>{mover.setName}</Text>
        </View>
        <Text numberOfLines={1} style={styles.meta}>{condition}{mover.edition ? ` · ${mover.edition}` : ''}</Text>
        <View style={styles.prices}>
          <Text numberOfLines={1} style={styles.price}>{price}</Text>
          <MarketMovementValue amount={mover.changeAmount} mode="amount" percent={mover.changePercent} />
        </View>
        {freshness ? <Text style={styles.meta}>{freshness}</Text> : null}
      </View>
    </Pressable>
  );
}

function DailyMoverDetail({ mover, onClose }: { mover: MarketMover; onClose: () => void }) {
  const catalog = useQuery({
    queryKey: ['catalog', 'listing', 'variant', mover.variantId, mover.condition],
    queryFn: ({ signal }) => getCatalogListingForVariant(mover.variantId, mover.condition, signal),
  });
  if (catalog.data) {
    return <CardDetailModal listing={catalog.data} initialPeriod="1d" onClose={onClose} />;
  }
  return (
    <CollectionDialog title={mover.cardName} onClose={onClose}>
      {catalog.isPending ? <ActivityIndicator accessibilityLabel="Loading card details" color={colors.brand} />
        : <Text style={styles.meta}>This card’s details are unavailable.</Text>}
    </CollectionDialog>
  );
}

const styles = StyleSheet.create({
  panel: {
    backgroundColor: colors.surface, borderColor: colors.border, borderRadius: 10, borderWidth: 1,
    gap: spacing.sm, marginBottom: spacing.md, padding: 10,
  },
  header: { alignItems: 'center', flexDirection: 'row', gap: spacing.sm, justifyContent: 'space-between' },
  title: { color: colors.text, fontSize: 18, fontWeight: '800' },
  seeAll: { alignItems: 'center', flexDirection: 'row', gap: spacing.xs, minHeight: 40, paddingHorizontal: spacing.xs },
  link: { color: colors.brand, fontSize: 13, fontWeight: '800' },
  controls: { alignSelf: 'flex-start' },
  track: { gap: spacing.sm },
  tile: {
    alignItems: 'center', backgroundColor: colors.cardBackdrop, borderColor: colors.border, borderRadius: 8,
    borderWidth: 1, flexDirection: 'row', gap: spacing.sm, minHeight: 96, padding: spacing.sm,
  },
  pressed: { backgroundColor: colors.surfaceRaised },
  art: { alignItems: 'center', aspectRatio: 0.714, borderRadius: 5, justifyContent: 'center', overflow: 'hidden', width: 55 },
  image: { height: '100%', width: '100%' },
  info: { flex: 1, gap: 2, minWidth: 0 },
  name: { color: colors.text, fontSize: 14, fontWeight: '800' },
  set: { alignItems: 'center', flexDirection: 'row', gap: spacing.xs },
  setName: { color: colors.paper, flexShrink: 1, fontSize: 11 },
  symbol: { height: 13, width: 16 },
  meta: { color: colors.textMuted, fontSize: 11, lineHeight: 15 },
  prices: { alignItems: 'center', flexDirection: 'row', gap: spacing.xs, justifyContent: 'space-between', marginTop: 2 },
  price: { color: colors.text, flexShrink: 1, fontSize: 13, fontVariant: ['tabular-nums'], fontWeight: '800' },
  footer: { alignItems: 'center', flexDirection: 'row', gap: spacing.sm, justifyContent: 'flex-end', marginTop: spacing.xs },
  caption: { flex: 1 },
  railActions: { flexDirection: 'row', gap: spacing.xs },
  railButton: { alignItems: 'center', backgroundColor: colors.surfaceRaised, borderRadius: 5, height: 40, justifyContent: 'center', width: 42 },
  feedback: { alignItems: 'center', justifyContent: 'center', minHeight: 84 },
});
