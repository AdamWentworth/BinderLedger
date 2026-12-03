import { queryOptions, useQuery, useQueryClient } from '@tanstack/react-query';
import { Image } from 'expo-image';
import {
  AlertTriangle,
  BadgeDollarSign,
  ChevronRight,
  CircleAlert,
  ExternalLink,
  History,
  LineChart,
  Pencil,
  Plus,
  X,
} from 'lucide-react-native';
import { type ReactNode, useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Linking,
  type LayoutChangeEvent,
  Modal,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  useWindowDimensions,
  View,
} from 'react-native';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import { SafeAreaView } from 'react-native-safe-area-context';

import { CollectionAddPanel } from '@/components/collection-add-panel';
import { CollectionCardViewer, type CollectionCardNavigation } from '@/components/collection-card-viewer';
import { MarketMovementValue } from '@/components/market-movement-value';
import { MarketPeriodControl } from '@/components/market-period-control';
import { PriceHistoryChart } from '@/components/price-history-chart';
import { WatchButton } from '@/components/watch-button';
import { colors, spacing } from '@/constants/theme';
import { useWatchlistCardMembership } from '@/hooks/use-watchlist-membership';
import {
  formatQualityDate,
  groupValuationReferences,
  priceQualityMessage,
} from '@/lib/card-detail-utils';
import {
  type CatalogListing,
  type CollectionEntry,
  formatCurrency,
  getCollectionEntryPricing,
  getVariantHistory,
  marketConditions,
  type MarketPeriod,
  resolveImageURL,
  type WatchlistCardTarget,
} from '@/lib/api';

type CardDetailModalProps = {
  listing: CatalogListing | null;
  allowCollectionAdd?: boolean;
  initialPeriod?: MarketPeriod;
  onClose: () => void;
};

export function CardDetailModal({ listing, allowCollectionAdd, initialPeriod, onClose }: CardDetailModalProps) {
  if (!listing) return null;
  return <CardDetailContent key={listing.id} listing={listing} allowCollectionAdd={allowCollectionAdd} initialPeriod={initialPeriod} onClose={onClose} />;
}

type OwnedCardDetail = {
  entry: CollectionEntry;
  summary: ReactNode;
  editor?: ReactNode;
  onEdit?: () => void;
  initialPeriod?: MarketPeriod;
  navigation?: CollectionCardNavigation;
  onClose: () => void;
};

export function OwnedCardDetailModal({ entry, ...owned }: OwnedCardDetail) {
  const pricing = useQuery(ownedPricingQuery(entry));
  const queryClient = useQueryClient();
  const { previous, next } = owned.navigation ?? {};
  const browsing = !owned.editor && !pricing.isPending;
  useEffect(() => {
    if (!browsing) return;
    if (previous) void queryClient.prefetchQuery(ownedPricingQuery(previous));
    if (next) void queryClient.prefetchQuery(ownedPricingQuery(next));
  }, [browsing, next, previous, queryClient]);

  const listing: CatalogListing = pricing.data ?? {
    id: String(entry.id),
    cardId: entry.cardId,
    name: entry.cardName,
    number: entry.number,
    rarity: null,
    tcgplayerProductId: null,
    imageUrl: null,
    setId: '',
    setName: entry.setName,
    edition: entry.edition,
    finish: entry.finish,
    language: entry.language,
    selectedVariantId: null,
    currentPrice: null,
    valuationKind: null,
    priceQuality: { status: 'unavailable', asOf: null, reason: null },
    variants: [],
    valuationReferences: [],
  };

  return (
    <CardDetailContent
      listing={listing}
      onClose={owned.onClose}
      owned={{
        ...owned,
        entry,
        pricingStatus: pricing.isPending ? 'loading' : !pricing.data ? 'unavailable' : undefined,
      }}
    />
  );
}

function ownedPricingQuery(entry: CollectionEntry) {
  return queryOptions({
    queryKey: ['collection', 'pricing', entry.id, entry.edition, entry.finish, entry.language, entry.condition],
    queryFn: ({ signal }) => getCollectionEntryPricing(entry.id, signal),
    staleTime: 30_000,
  });
}

type CardDetailContentProps = {
  listing: CatalogListing;
  onClose: () => void;
  allowCollectionAdd?: boolean;
  initialPeriod?: MarketPeriod;
  owned?: OwnedCardDetail & { pricingStatus?: 'loading' | 'unavailable' };
};

type PriceView = 'conditions' | 'graded';

function CardDetailContent(props: CardDetailContentProps) {
  const { width } = useWindowDimensions();
  const compact = width < 680;
  return (
    <Modal animationType={compact ? 'none' : 'fade'} onRequestClose={props.onClose} transparent visible>
      <CardDetailPanel
        key={props.owned?.navigation ? 'collection-gallery' : props.owned?.entry.id ?? props.listing.id}
        {...props}
        compact={compact}
      />
    </Modal>
  );
}

function CardDetailPanel({
  listing, onClose, allowCollectionAdd = false, initialPeriod, owned, compact,
}: CardDetailContentProps & { compact: boolean }) {
  const initialVariant =
    listing.variants.find(
      (variant) => variant.id === listing.selectedVariantId && variant.currentPrice !== null,
    ) ?? listing.variants.find((variant) => variant.currentPrice !== null);
  const cardID = owned?.entry.id ?? listing.id;
  const defaultPricing: { cardID: string | number; historyVariantID?: string; period: MarketPeriod; priceView: PriceView } = {
    cardID,
    period: owned?.initialPeriod ?? initialPeriod ?? '1m',
    priceView: owned?.entry.grader ? 'graded' : 'conditions',
  };
  const [pricing, setPricing] = useState(defaultPricing);
  if (pricing.cardID !== cardID) setPricing(defaultPricing);
  const { historyVariantID, period, priceView } = pricing;
  const [adding, setAdding] = useState(false);
  const [collectionNotice, setCollectionNotice] = useState('');
  const scrollViewRef = useRef<ScrollView>(null);
  const historyOffset = useRef<number | null>(null);
  const pendingHistoryScroll = useRef<typeof cardID | null>(null);
  const selectedVariant = listing.variants.find((variant) => variant.id === historyVariantID) ?? initialVariant;
  const selectedVariantID = selectedVariant?.id ?? '';
  const conditionRows = owned ? marketConditions.map((condition) =>
    listing.variants.find((variant) => variant.condition === condition) ?? { id: condition, condition, currentPrice: null },
  ) : listing.variants;
  const gallery = !!owned?.navigation;
  const loadingPrices = gallery && owned?.pricingStatus === 'loading';
  const image = owned?.entry.imageUrl ?? listing.imageUrl ?? owned?.entry.artworkUrl ?? null;
  const viewer = owned?.navigation ? (
    <CollectionCardViewer entry={owned.entry} catalogImage={listing.imageUrl} navigation={owned.navigation} compact={compact} />
  ) : null;
  const ungradedReference = listing.valuationReferences.find(
    (reference) => reference.kind === 'ungraded' && reference.isPrimary,
  );
  const valuationGroups = groupValuationReferences(listing.valuationReferences);
  const estimatedPricing = listing.valuationKind === 'ungraded_reference';
  const hasGradedPricing = valuationGroups.some((group) => group.graded.length > 0);
  const conditionSource = listing.variants[0]?.sourceProvider;
  const hasQualityWarning = !owned?.pricingStatus &&
    (listing.priceQuality.status !== 'current' || listing.priceQuality.reason !== null);
  const priceNotice = owned?.pricingStatus ? (
    !loadingPrices ? (
      <View accessibilityLiveRegion="polite" style={styles.pricingStatus}>
        {owned.pricingStatus === 'loading' ? <ActivityIndicator color={colors.brand} /> : null}
        <Text style={styles.cardMeta}>
          {owned.pricingStatus === 'loading' ? 'Loading pricing…' : 'Catalog pricing is unavailable for this printing.'}
        </Text>
      </View>
    ) : null
  ) : hasQualityWarning ? (
    <View style={styles.qualityNotice}>
      {estimatedPricing ? (
        <BadgeDollarSign color={colors.brass} size={18} />
      ) : listing.priceQuality.status === 'historical' ? (
        <History color={colors.warning} size={18} />
      ) : (
        <CircleAlert color={colors.warning} size={18} />
      )}
      <Text style={styles.qualityNoticeText}>{priceQualityMessage(listing)}</Text>
    </View>
  ) : null;

  const historyQuery = useQuery({
    queryKey: ['market', 'history', selectedVariantID, period],
    queryFn: ({ signal }) => getVariantHistory(selectedVariantID, period, signal),
    enabled: !owned?.editor && !adding && priceView === 'conditions' && selectedVariantID !== '',
    placeholderData: gallery ? undefined : (previous, query) => query?.queryKey[2] === selectedVariantID ? previous : undefined,
  });
  const history = historyQuery.data;

  const scrollToHistory = () => {
    if (historyOffset.current === null) return;
    scrollViewRef.current?.scrollTo({
      animated: true,
      y: Math.max(0, historyOffset.current - spacing.md),
    });
  };

  const selectVariant = (variantID: string) => {
    pendingHistoryScroll.current = cardID;
    setPricing((current) => ({ ...current, historyVariantID: variantID }));
    if (historyOffset.current !== null) {
      requestAnimationFrame(scrollToHistory);
      pendingHistoryScroll.current = null;
    }
  };

  const placeHistory = (event: LayoutChangeEvent) => {
    historyOffset.current = event.nativeEvent.layout.y;
    if (pendingHistoryScroll.current === cardID) {
      pendingHistoryScroll.current = null;
      requestAnimationFrame(scrollToHistory);
    }
  };

  return (
    <GestureHandlerRootView>
      <SafeAreaView style={[styles.overlay, compact && styles.overlayCompact]}>
        <View style={[styles.dialog, compact && styles.dialogCompact]}>
          <View style={styles.modalHeader}>
            <View style={styles.modalHeading}>
              <Text accessibilityRole="header" numberOfLines={gallery ? 1 : undefined}
                adjustsFontSizeToFit={gallery} minimumFontScale={0.8} style={[styles.cardName, gallery && styles.galleryName]}>{listing.name}</Text>
              <Text numberOfLines={gallery ? 1 : undefined} style={[styles.cardMeta, gallery && styles.galleryMeta]}>
                {owned
                  ? [owned.entry.setName, owned.entry.number, listing.rarity].filter(Boolean).join(' / ')
                  : `${listing.setName} / ${listing.number} / ${listing.rarity ?? 'Unknown rarity'}`}
              </Text>
            </View>
            <View style={styles.headerActions}>
              {owned ? !owned.editor && owned.onEdit && (
                <Pressable accessibilityRole="button" onPress={owned.onEdit} style={styles.editButton}>
                  <Pencil color={colors.brand} size={14} />
                  <Text style={styles.editText}>Edit card</Text>
                </Pressable>
              ) : adding ? null : <CardWatchButton listing={listing} />}
              <Pressable
                accessibilityLabel="Close card details"
                accessibilityRole="button"
                hitSlop={8}
                onPress={onClose}
                style={({ pressed }) => [styles.closeButton, pressed && styles.closePressed]}>
                <X color={colors.text} size={21} />
              </Pressable>
            </View>
          </View>

          <ScrollView
            key={owned?.editor ? 'edit' : adding ? 'add' : 'details'}
            contentContainerStyle={[styles.modalBody, compact && viewer && styles.modalBodyWithViewer]}
            keyboardShouldPersistTaps="handled"
            ref={scrollViewRef}>
            {owned?.editor ?? (adding ? (
              <CollectionAddPanel
                target={listing}
                onCancel={() => setAdding(false)}
                onAdded={(message) => {
                  setAdding(false);
                  setCollectionNotice(message);
                }}
              />
            ) : (
              <>
                {compact ? viewer : null}
                {owned?.summary}
                {allowCollectionAdd ? (
                  <View style={styles.collectionActions}>
                    <Pressable
                      accessibilityRole="button"
                      onPress={() => {
                        setCollectionNotice('');
                        setAdding(true);
                      }}
                      style={[styles.editButton, styles.collectionAddButton]}>
                      <Plus color={colors.brand} size={16} />
                      <Text style={styles.editText}>Add to Collection</Text>
                    </Pressable>
                    {collectionNotice ? (
                      <Text accessibilityLiveRegion="polite" style={styles.collectionNotice}>{collectionNotice}</Text>
                    ) : null}
                  </View>
                ) : null}
                {!gallery ? priceNotice : null}

                <View style={[styles.cardOverview, compact && styles.cardOverviewCompact]}>
                  {!compact ? viewer : null}
                  {!viewer ? (
                    <View style={[
                      styles.detailImageFrame,
                      compact && styles.detailImageFrameCompact,
                      owned && compact && styles.detailImageFrameOwnedCompact,
                    ]}>
                      {image ? (
                        <Image
                          contentFit="contain"
                          source={resolveImageURL(image)}
                          style={styles.detailImage}
                        />
                      ) : null}
                    </View>
                  ) : null}

                  <View style={styles.variantGroups}>
                    <View aria-busy={loadingPrices || undefined} style={styles.variantGroup}>
                      <Text style={styles.printing}>
                        {listing.edition} / {listing.finish} / {listing.language}
                      </Text>
                      {hasGradedPricing || owned ? (
                        <View accessibilityRole="tablist" style={styles.priceTabs}>
                          {(['conditions', 'graded'] as const).map((view) => {
                            const selected = priceView === view;
                            return (
                              <Pressable
                                accessibilityRole="tab"
                                aria-selected={selected}
                                key={view}
                                onPress={() => setPricing((current) => ({ ...current, priceView: view }))}
                                style={({ pressed }) => [
                                  styles.priceTab,
                                  selected && styles.priceTabSelected,
                                  pressed && styles.priceTabPressed,
                                ]}>
                                <Text
                                  style={[
                                    styles.priceTabText,
                                    selected && styles.priceTabTextSelected,
                                  ]}>
                                  {view === 'conditions' ? 'Conditions' : 'Graded'}
                                </Text>
                              </Pressable>
                            );
                          })}
                        </View>
                      ) : null}

                      {priceView === 'graded' ? (
                        <>
                          {loadingPrices ? (
                            <View style={styles.variantRow}>
                              <Text accessibilityLiveRegion="polite" style={styles.cardMeta}>Loading grade benchmarks…</Text>
                              <View style={styles.pricePlaceholder} />
                            </View>
                          ) : !hasGradedPricing && owned?.pricingStatus !== 'loading' ? (
                            <Text style={styles.cardMeta}>No grade benchmarks are available for this printing.</Text>
                          ) : null}
                          {valuationGroups.map((group, groupIndex) => (
                            <View
                              key={group.key}
                              style={[
                                styles.valuationGroup,
                                groupIndex > 0 && styles.valuationGroupDivider,
                              ]}>
                              {group.variant ? (
                                <Text style={styles.valuationVariant}>{group.variant}</Text>
                              ) : null}
                              {group.ungraded ? (
                                <View style={[styles.variantRow, styles.estimateRow]}>
                                  <View>
                                    <Text style={styles.estimateLabel}>Ungraded benchmark</Text>
                                    <Text style={styles.estimateMeta}>Exact printing</Text>
                                  </View>
                                  <Text style={styles.estimateAmount}>
                                    {formatCurrency(group.ungraded.amount)}
                                  </Text>
                                </View>
                              ) : null}
                              <Text style={styles.gradeHeading}>Grade benchmarks</Text>
                              {group.graded.map((reference) => (
                                <View key={reference.id} style={styles.variantRow}>
                                  <Text style={styles.condition}>{reference.label}</Text>
                                  <Text
                                    style={[
                                      styles.variantPrice,
                                      reference.amount === null && styles.variantPriceUnavailable,
                                    ]}>
                                    {reference.amount === null
                                      ? 'Unavailable'
                                      : formatCurrency(reference.amount)}
                                  </Text>
                                </View>
                              ))}
                              <View style={styles.sourceAttribution}>
                                <Pressable
                                  accessibilityLabel={`Open this ${group.sourceName} valuation source`}
                                  accessibilityRole="link"
                                  onPress={() => void Linking.openURL(group.sourceUrl)}
                                  style={({ pressed }) => [
                                    styles.sourceLink,
                                    pressed && styles.sourceLinkPressed,
                                  ]}>
                                  <Text style={styles.sourceLinkText}>{group.sourceName}</Text>
                                  <ExternalLink color={colors.brand} size={13} strokeWidth={2} />
                                </Pressable>
                                <Text style={styles.estimateFootnote}>
                                  Snapshot from {formatQualityDate(group.checkedOn)}. Values are
                                  independent of the raw-card condition prices.
                                </Text>
                              </View>
                            </View>
                          ))}
                        </>
                      ) : (
                        <>
                          {conditionRows.map((variant) => {
                            const selected = variant.id === selectedVariantID;
                            const historyAvailable = variant.currentPrice !== null;
                            return (
                              <Pressable
                                accessibilityLabel={loadingPrices ? `${variant.condition} price loading`
                                  : `View ${listing.edition} ${listing.finish} ${variant.condition} price history`}
                                accessibilityRole="button"
                                accessibilityState={{ disabled: !historyAvailable, selected }}
                                disabled={!historyAvailable}
                                key={owned ? variant.condition : variant.id}
                                onPress={() => selectVariant(variant.id)}
                                style={({ pressed }) => [
                                  styles.variantRow,
                                  selected && styles.variantRowSelected,
                                  pressed && styles.variantRowPressed,
                                ]}>
                                <Text style={[styles.condition, selected && styles.conditionSelected]}>
                                  {variant.condition}
                                </Text>
                                {loadingPrices ? <View style={styles.pricePlaceholder} /> : (
                                  <View style={styles.variantValue}>
                                    <Text
                                      style={[
                                        styles.variantPrice,
                                        selected && styles.variantPriceSelected,
                                        !historyAvailable && styles.variantPriceUnavailable,
                                      ]}>
                                      {historyAvailable
                                        ? formatCurrency(variant.currentPrice)
                                        : 'Unavailable'}
                                    </Text>
                                    {historyAvailable ? (
                                      <ChevronRight
                                        color={selected ? colors.brand : colors.textMuted}
                                        size={17}
                                      />
                                    ) : null}
                                  </View>
                                )}
                              </Pressable>
                            );
                          })}
                          {conditionSource && conditionSource !== 'JustTCG' ? (
                            <Text style={styles.estimateFootnote}>
                              Condition prices supplied by {conditionSource} for this exact printing.
                            </Text>
                          ) : null}
                          {estimatedPricing && ungradedReference ? (
                            <Text style={styles.estimateFootnote}>
                              Catalog sorting uses the {formatCurrency(ungradedReference.amount)} ungraded
                              benchmark because these condition values carry a provider warning.
                            </Text>
                          ) : null}
                        </>
                      )}
                      {gallery ? priceNotice : null}
                    </View>
                  </View>
                </View>

                {priceView === 'conditions' && (selectedVariant || loadingPrices) ? (
                  <View onLayout={placeHistory} style={styles.historySection}>
                    <View style={[styles.historyHeader, compact && styles.historyHeaderCompact]}>
                      <View style={styles.historyHeading}>
                        <View style={styles.historyTitleRow}>
                          <LineChart color={colors.brand} size={18} />
                          <Text style={styles.historyTitle}>Market history</Text>
                          {history && history.signal !== 'regular' ? (
                            <View style={styles.historySignal}>
                              <AlertTriangle color={colors.warning} size={13} />
                              <Text style={styles.historySignalText}>
                                {history.signal === 'volatile' ? 'High volatility' : 'Limited history'}
                              </Text>
                            </View>
                          ) : null}
                        </View>
                        <Text style={styles.historyVariant}>
                          {listing.edition} / {listing.finish} / {selectedVariant?.condition ?? owned?.entry.condition ?? 'Condition pending'}
                        </Text>
                      </View>
                      {history || gallery ? (
                        <View style={[
                          styles.historyStats, compact && styles.historyStatsCompact,
                          gallery && (compact ? styles.galleryHistoryStatsCompact : styles.galleryHistoryStats),
                        ]}>
                          {history ? (
                            <>
                              <Text style={styles.historyPrice}>{formatCurrency(history.endPrice)}</Text>
                              <MarketMovementValue
                                amount={history.changeAmount}
                                mode="amount"
                                percent={history.changePercent}
                                prominent
                              />
                              <Text style={styles.observationCount}>
                                {history.points.length} observations
                              </Text>
                            </>
                          ) : <View style={styles.pricePlaceholder} />}
                        </View>
                      ) : null}
                    </View>

                    <View style={styles.periodControl}>
                      <MarketPeriodControl onChange={(value) => setPricing((current) => ({ ...current, period: value }))} period={period} />
                    </View>

                    {historyQuery.isError ? (
                      <View style={styles.historyStatus}>
                        <Text style={styles.historyStatusText}>Price history is unavailable.</Text>
                      </View>
                    ) : !history || (!gallery && historyQuery.isFetching) ? (
                      <View style={styles.historyStatus}>
                        <ActivityIndicator accessibilityLabel="Loading market history" color={colors.brand} />
                      </View>
                    ) : (
                      <PriceHistoryChart points={history.points} />
                    )}
                  </View>
                ) : null}
              </>
            ))}
          </ScrollView>
        </View>
      </SafeAreaView>
    </GestureHandlerRootView>
  );
}

function CardWatchButton({ listing }: { listing: WatchlistCardTarget }) {
  const watchlist = useWatchlistCardMembership(listing);
  return (
    <WatchButton
      error={watchlist.error}
      loading={watchlist.loading}
      noun="card"
      onPress={watchlist.toggle}
      watched={watchlist.watched}
    />
  );
}

const styles = StyleSheet.create({
  overlay: {
    alignItems: 'center',
    backgroundColor: colors.overlay,
    flex: 1,
    justifyContent: 'center',
    padding: spacing.lg,
  },
  overlayCompact: {
    padding: 0,
  },
  dialog: {
    backgroundColor: colors.surface,
    borderColor: colors.border,
    borderRadius: 8,
    borderWidth: 1,
    maxHeight: '92%',
    maxWidth: 980,
    overflow: 'hidden',
    width: '100%',
  },
  dialogCompact: {
    borderRadius: 0,
    borderWidth: 0,
    height: '100%',
    maxHeight: '100%',
  },
  modalHeader: {
    alignItems: 'flex-start',
    backgroundColor: colors.surface,
    borderBottomColor: colors.border,
    borderBottomWidth: 1,
    flexDirection: 'row',
    flexShrink: 0,
    gap: spacing.md,
    justifyContent: 'space-between',
    padding: spacing.md,
    position: 'relative',
    zIndex: 1,
  },
  modalHeading: {
    flex: 1,
    gap: spacing.xs,
    minWidth: 0,
  },
  headerActions: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: spacing.sm,
  },
  editButton: {
    alignItems: 'center',
    backgroundColor: colors.surfaceRaised,
    borderColor: colors.border,
    borderRadius: 6,
    borderWidth: 1,
    flexDirection: 'row',
    gap: spacing.xs,
    minHeight: 36,
    paddingHorizontal: spacing.sm,
  },
  editText: { color: colors.text, fontSize: 12, fontWeight: '800' },
  collectionActions: { alignItems: 'center', flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm },
  collectionAddButton: { minHeight: 44 },
  collectionNotice: { color: colors.positive, flexShrink: 1, fontSize: 13 },
  cardName: {
    color: colors.text,
    fontSize: 22,
    fontWeight: '800',
  },
  cardMeta: {
    color: colors.textMuted,
    fontSize: 12,
  },
  galleryName: { lineHeight: 27 },
  galleryMeta: { lineHeight: 16 },
  closeButton: {
    alignItems: 'center',
    borderRadius: 4,
    height: 36,
    justifyContent: 'center',
    width: 36,
  },
  closePressed: {
    backgroundColor: colors.surfaceQuiet,
  },
  modalBody: {
    gap: spacing.lg,
    padding: spacing.lg,
  },
  modalBodyWithViewer: { gap: spacing.md, padding: spacing.md },
  pricingStatus: { alignItems: 'center', flexDirection: 'row', gap: spacing.sm },
  qualityNotice: {
    alignItems: 'flex-start',
    backgroundColor: colors.warningSurface,
    borderColor: colors.warningBorder,
    borderRadius: 6,
    borderWidth: 1,
    flexDirection: 'row',
    gap: spacing.sm,
    padding: spacing.md,
  },
  qualityNoticeText: {
    color: colors.warning,
    flex: 1,
    fontSize: 12,
    lineHeight: 18,
  },
  cardOverview: {
    alignItems: 'flex-start',
    flexDirection: 'row',
    gap: spacing.lg,
  },
  cardOverviewCompact: {
    alignItems: 'stretch',
    flexDirection: 'column',
  },
  detailImageFrame: {
    alignSelf: 'flex-start',
    aspectRatio: 0.714,
    backgroundColor: colors.cardBackdrop,
    borderRadius: 6,
    overflow: 'hidden',
    width: 280,
  },
  detailImageFrameCompact: {
    alignSelf: 'center',
    maxWidth: 280,
    width: '76%',
  },
  detailImageFrameOwnedCompact: { width: 152 },
  detailImage: {
    height: '100%',
    width: '100%',
  },
  variantGroups: {
    flex: 1,
    gap: spacing.lg,
    minWidth: 0,
  },
  variantGroup: {
    gap: spacing.xs,
  },
  priceTabs: {
    backgroundColor: colors.surfaceQuiet,
    borderColor: colors.border,
    borderRadius: 6,
    borderWidth: 1,
    flexDirection: 'row',
    marginBottom: spacing.sm,
    minHeight: 42,
    overflow: 'hidden',
  },
  priceTab: {
    alignItems: 'center',
    borderBottomColor: 'transparent',
    borderBottomWidth: 2,
    flex: 1,
    justifyContent: 'center',
    minHeight: 40,
    paddingHorizontal: spacing.sm,
  },
  priceTabSelected: {
    backgroundColor: colors.surfaceRaised,
    borderBottomColor: colors.brand,
  },
  priceTabPressed: {
    backgroundColor: colors.surface,
  },
  priceTabText: {
    color: colors.textMuted,
    fontSize: 12,
    fontWeight: '700',
  },
  priceTabTextSelected: {
    color: colors.text,
    fontWeight: '800',
  },
  printing: {
    color: colors.brass,
    fontSize: 13,
    fontWeight: '800',
    paddingBottom: spacing.xs,
    textTransform: 'uppercase',
  },
  variantRow: {
    alignItems: 'center',
    borderBottomColor: colors.border,
    borderBottomWidth: 1,
    borderLeftColor: 'transparent',
    borderLeftWidth: 2,
    flexDirection: 'row',
    justifyContent: 'space-between',
    minHeight: 42,
    paddingHorizontal: spacing.sm,
  },
  variantRowSelected: {
    backgroundColor: colors.surfaceRaised,
    borderLeftColor: colors.brand,
  },
  variantRowPressed: {
    backgroundColor: colors.surfaceQuiet,
  },
  condition: {
    color: colors.textMuted,
    fontSize: 13,
  },
  conditionSelected: {
    color: colors.text,
    fontWeight: '700',
  },
  variantValue: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: spacing.xs,
  },
  pricePlaceholder: { backgroundColor: colors.surfaceRaised, borderRadius: 4, height: 12, width: 54 },
  variantPrice: {
    color: colors.text,
    fontSize: 14,
    fontWeight: '700',
  },
  variantPriceSelected: {
    color: colors.brand,
  },
  variantPriceUnavailable: {
    color: colors.textMuted,
    fontSize: 12,
  },
  estimateRow: {
    backgroundColor: colors.onlineSurface,
    borderLeftColor: colors.brand,
    borderLeftWidth: 3,
    minHeight: 58,
  },
  estimateLabel: {
    color: colors.brand,
    fontSize: 12,
    fontWeight: '800',
  },
  estimateMeta: {
    color: colors.textMuted,
    fontSize: 10,
    marginTop: 2,
  },
  estimateAmount: {
    color: colors.brand,
    fontSize: 20,
    fontWeight: '800',
  },
  gradeHeading: {
    color: colors.brass,
    fontSize: 11,
    fontWeight: '800',
    paddingHorizontal: spacing.sm,
    paddingTop: spacing.md,
    textTransform: 'uppercase',
  },
  valuationGroup: {
    gap: spacing.xs,
  },
  valuationGroupDivider: {
    borderTopColor: colors.border,
    borderTopWidth: 1,
    marginTop: spacing.md,
    paddingTop: spacing.md,
  },
  valuationVariant: {
    color: colors.text,
    fontSize: 13,
    fontWeight: '800',
    paddingHorizontal: spacing.sm,
    paddingBottom: spacing.xs,
  },
  estimateFootnote: {
    color: colors.textMuted,
    fontSize: 10,
    lineHeight: 15,
  },
  sourceAttribution: {
    gap: spacing.xs,
    paddingHorizontal: spacing.sm,
    paddingTop: spacing.sm,
  },
  sourceLink: {
    alignItems: 'center',
    alignSelf: 'flex-start',
    flexDirection: 'row',
    gap: spacing.xs,
    minHeight: 24,
  },
  sourceLinkPressed: {
    opacity: 0.7,
  },
  sourceLinkText: {
    color: colors.brand,
    fontSize: 11,
    fontWeight: '800',
  },
  historySection: {
    borderTopColor: colors.border,
    borderTopWidth: 1,
    paddingTop: spacing.lg,
  },
  historyHeader: {
    alignItems: 'flex-start',
    flexDirection: 'row',
    gap: spacing.md,
    justifyContent: 'space-between',
  },
  historyHeaderCompact: {
    flexDirection: 'column',
  },
  historyHeading: {
    flex: 1,
    gap: spacing.xs,
    minWidth: 0,
  },
  historyTitleRow: {
    alignItems: 'center',
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: spacing.sm,
  },
  historyTitle: {
    color: colors.text,
    fontSize: 16,
    fontWeight: '800',
  },
  historyVariant: {
    color: colors.textMuted,
    fontSize: 12,
  },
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
  historyStats: {
    alignItems: 'flex-end',
    flexShrink: 0,
  },
  historyStatsCompact: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: spacing.sm,
  },
  galleryHistoryStats: { justifyContent: 'center', minHeight: 60 },
  galleryHistoryStatsCompact: { minHeight: 30 },
  historyPrice: {
    color: colors.text,
    fontSize: 24,
    fontWeight: '800',
  },
  observationCount: {
    color: colors.textMuted,
    fontSize: 10,
  },
  periodControl: {
    alignSelf: 'flex-end',
    marginTop: spacing.md,
    maxWidth: 300,
    width: '100%',
  },
  historyStatus: {
    alignItems: 'center',
    height: 250,
    justifyContent: 'center',
  },
  historyStatusText: {
    color: colors.textMuted,
    fontSize: 13,
  },
});
