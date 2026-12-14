import { keepPreviousData, useQuery, useQueryClient } from '@tanstack/react-query';
import { router, useFocusEffect, useLocalSearchParams } from 'expo-router';
import { useCallback, useDeferredValue, useState } from 'react';
import { ActivityIndicator, AppState, Platform, StyleSheet, Text, View } from 'react-native';

import { CardDetailModal } from '@/components/card-detail-modal';
import { DailyMoversPreview } from '@/components/daily-movers-preview';
import { EmptyState } from '@/components/empty-state';
import { MarketCategoryControl, type MarketCategory } from '@/components/market-category-control';
import { MarketPeriodControl } from '@/components/market-period-control';
import { MarketScopeControl } from '@/components/market-scope-control';
import { MarketCards } from '@/components/market/market-cards';
import { MarketFilters } from '@/components/market/market-filters';
import { MarketHistoryPanel, type MarketHistoryPanelProps } from '@/components/market/market-history-panel';
import type { MarketResults } from '@/components/market/market-movement-results';
import { MarketOverview } from '@/components/market/market-overview';
import { marketSectionStyles } from '@/components/market/market-section-styles';
import { MarketSets } from '@/components/market/market-sets';
import { OwnedMarketCardDetail } from '@/components/owned-market-card-detail';
import { Screen } from '@/components/screen';
import type { SelectionOption } from '@/components/selection-menu';
import { colors, getUsablePageWidth, spacing } from '@/constants/theme';
import { useHydrated } from '@/hooks/use-hydrated';
import { useHydratedWidth } from '@/hooks/use-hydrated-width';
import { useMarketMovementPages } from '@/hooks/use-market-movement-pages';
import {
  getCatalogListingForVariant, getCatalogSets, getMarketOverview, getOwnedGradedHistory, getOwnedMarketMovements,
  getVariantHistory, marketConditions, type MarketEdition, type MarketMovementCondition, type MarketMovementDirection,
  type MarketMovementMode, type MarketPeriod, type OwnedMarketMover,
} from '@/lib/api';
import { collectionKey } from '@/lib/collection-cache';
import { carriedForwardLabel, formatMarketDate } from '@/lib/market-freshness';
import { buildMarketSetMovementGroups, type MarketSetBasket } from '@/lib/market-set-groups';
import { buildMarketSetOptions } from '@/lib/market-set-options';
import { filterOwnedMarket, marketMoverKey, ownedMarketCoverage, rankOwnedMarket, summarizeOwnedMarket, summarizeOwnedSets } from '@/lib/owned-market';
import { useCatalogPreferences } from '@/providers/catalog-preferences';

const movementConditionOptions: SelectionOption<MarketMovementCondition>[] = [
  { label: 'All conditions', value: 'all' },
  ...marketConditions.map((value) => ({ label: value, value })),
];

export default function MarketScreen() {
  const hydrated = useHydrated();
  // The static web export has no request query string. Wait to show a scope or fetch its data.
  if (!hydrated) return <Screen condensed title="Market"><ActivityIndicator color={colors.brand} accessibilityLabel="Loading Market" /></Screen>;
  return <Market />;
}

function Market() {
  const client = useQueryClient();
  // Tabs stay mounted between visits, including across an overnight price import.
  useFocusEffect(useCallback(() => {
    function refreshStalePrices() {
      for (const queryKey of [['market'], [...collectionKey, 'movements']]) {
        void client.refetchQueries({ queryKey, type: 'active', stale: true }, { cancelRefetch: false });
      }
    }
    refreshStalePrices();
    if (Platform.OS === 'web') return;
    const subscription = AppState.addEventListener('change', (state) => {
      if (state === 'active') refreshStalePrices();
    });
    return () => subscription.remove();
  }, [client]));

  const params = useLocalSearchParams<{
    scope?: string; view?: string; period?: string; rank?: string; direction?: string;
    edition?: string; condition?: string; trendCondition?: string; set?: string; q?: string;
  }>();
  const owned = params.scope === 'owned';
  const category: MarketCategory = params.view === 'sets' ? 'sets'
    : params.view === 'browse' || (owned && !params.view) ? 'browse' : 'highlights';
  const period: MarketPeriod = params.period === '1d' || params.period === '1w' || params.period === '1y' || params.period === 'all'
    ? params.period : '1m';
  const movementMode: MarketMovementMode = params.rank === 'percent' ? 'percent' : 'amount';
  const direction: MarketMovementDirection = params.direction === 'gainers' || params.direction === 'decliners' ? params.direction : 'all';
  const edition: MarketEdition = params.edition === 'First Edition' || params.edition === 'Unlimited' ? params.edition : '';
  const setID = typeof params.set === 'string' ? params.set : '';
  const search = typeof params.q === 'string' ? params.q : '';
  const width = useHydratedWidth();
  const pageWidth = getUsablePageWidth(width);
  const abbreviateConditions = pageWidth < 620;
  const compactSets = pageWidth < 520;
  const [dailyDirection, setDailyDirection] = useState<Exclude<MarketMovementDirection, 'all'>>('gainers');
  const { condition } = useCatalogPreferences();
  const browseCondition: MarketMovementCondition = params.condition === 'all' ? 'all'
    : marketConditions.find((value) => value === params.condition) ?? condition;
  const trendCondition = marketConditions.find((value) => value === params.trendCondition) ?? 'all';
  const resultUnit = browseCondition === 'all' ? 'price changes' : 'printings';
  const [selectedVariantID, setSelectedVariantID] = useState('');
  const [detailVariantID, setDetailVariantID] = useState('');
  const [ownedDetail, setOwnedDetail] = useState<OwnedMarketMover | null>(null);
  const [ownedPage, setOwnedPage] = useState({ key: '', limit: 24 });
  const [setRankingDirection, setSetRankingDirection] =
    useState<MarketMovementDirection>('all');
  const [selectedSetKey, setSelectedSetKey] = useState('');
  const [setCardDirection, setSetCardDirection] = useState<MarketMovementDirection>('all');
  const [setCardSearch, setSetCardSearch] = useState('');
  const deferredSearch = useDeferredValue(search.trim());
  const deferredSetCardSearch = useDeferredValue(setCardSearch.trim());

  const ownedQuery = useQuery({
    queryKey: [...collectionKey, 'movements', period, 'holdings'],
    queryFn: ({ signal }) => getOwnedMarketMovements(period, signal, true),
    enabled: owned,
  });
  const holdings = ownedQuery.data?.holdings ?? [];
  const ownedConditionOptions: SelectionOption<string>[] = [
    ...movementConditionOptions,
    ...[...new Set(holdings.map((holding) => holding.condition))].sort()
      .filter((value) => value && !movementConditionOptions.some((option) => option.value === value))
      .map((value) => ({ label: value, value })),
  ];
  const requestedOwnedCondition = category === 'browse' ? params.condition : params.trendCondition;
  const ownedCondition = ownedConditionOptions.find((option) => option.value === requestedOwnedCondition)?.value ?? 'all';
  const activeCondition = owned ? ownedCondition : category === 'browse' ? browseCondition : trendCondition;
  const filterConditionLabel = activeCondition === 'all' ? 'All conditions' : activeCondition;
  const ownedAnalysis = filterOwnedMarket(holdings, { condition: ownedCondition, edition });
  const ownedBrowse = filterOwnedMarket(ownedAnalysis, { setId: setID, query: deferredSearch });
  const ownedAsOf = ownedQuery.data?.asOf;

  const setsQuery = useQuery({
    queryKey: ['catalog', 'sets'],
    queryFn: ({ signal }) => getCatalogSets(signal),
    enabled: !owned,
    staleTime: 15 * 60_000,
  });
  const setOptions = owned ? [{ label: 'All sets', value: '' }, ...[...new Map(holdings.map((holding) => [holding.setId, holding.setName]))]
    .map(([value, label]) => ({ label, value })).sort((a, b) => a.label.localeCompare(b.label))] : buildMarketSetOptions(setsQuery.data ?? []);
  const selectedSetLabel =
    setOptions.find((option) => option.value === setID)?.label ?? 'All sets';

  const overviewQuery = useQuery({
    queryKey: ['market', 'overview', period, trendCondition, edition, movementMode],
    queryFn: ({ signal }) =>
      getMarketOverview({ period, condition: trendCondition, edition, rank: movementMode, signal }),
    enabled: !owned && category !== 'browse',
    placeholderData: keepPreviousData,
    staleTime: 5 * 60_000,
  });
  const overview = owned ? (ownedQuery.data && {
    rank: movementMode,
    summary: summarizeOwnedMarket(ownedAnalysis, ownedQuery.data.asOf),
    sets: category === 'sets' ? summarizeOwnedSets(ownedAnalysis, ownedAsOf) : [],
    gainers: rankOwnedMarket(ownedAnalysis, 'gainers', movementMode).slice(0, 8),
    losers: rankOwnedMarket(ownedAnalysis, 'decliners', movementMode).slice(0, 8),
  }) : overviewQuery.data;
  const analysisQuery = owned ? ownedQuery : overviewQuery;
  const displayedMovementMode = category === 'browse' ? movementMode : overview?.rank ?? movementMode;
  const movers = overview ? [...overview.gainers, ...overview.losers] : [];
  const setGroups = category === 'sets' ? buildMarketSetMovementGroups(
    overview?.sets ?? [],
    owned ? [] : setsQuery.data ?? [],
    edition,
    displayedMovementMode,
  ) : [];
  const selectedSetMovement = setGroups.flatMap((group) => group.baskets).find((basket) => basket.key === selectedSetKey) ?? null;
  const ownedSetCards = selectedSetMovement ? filterOwnedMarket(ownedAnalysis, {
    edition: selectedSetMovement.queryEdition, setId: selectedSetMovement.setId, query: deferredSetCardSearch,
  }) : [];
  const coveredHoldings = category === 'browse' ? ownedBrowse : selectedSetMovement ? ownedSetCards : ownedAnalysis;
  const ownedCoverage = ownedMarketCoverage(coveredHoldings, ownedAsOf);
  const ownedMarketDate = formatMarketDate(ownedAsOf);
  const ownedListKey = JSON.stringify([category, period, ownedCondition, edition, movementMode, direction, setID, deferredSearch,
    selectedSetKey, setCardDirection, deferredSetCardSearch]);
  const ownedLimit = ownedPage.key === ownedListKey ? ownedPage.limit : 24;
  const loadMoreOwned = () => setOwnedPage({ key: ownedListKey, limit: ownedLimit + 24 });

  const browseQuery = useMarketMovementPages('movements', !owned && category === 'browse', {
    period, condition: browseCondition, rank: movementMode, direction, edition, setId: setID, query: deferredSearch,
  });
  const rankedOwnedBrowse = rankOwnedMarket(ownedBrowse, direction, movementMode);
  const browseMovers = owned ? rankedOwnedBrowse.slice(0, ownedLimit) : browseQuery.data?.pages.flatMap((page) => page.movements) ?? [];
  const browseTotal = owned ? rankedOwnedBrowse.length : browseQuery.data?.pages[0]?.total ?? 0;
  const browseStatus = owned ? ownedQuery : browseQuery;

  const setCardsQuery = useMarketMovementPages(
    'set-cards', !owned && category === 'sets' && selectedSetMovement !== null,
    {
      period, condition: trendCondition, rank: movementMode, direction: setCardDirection,
      edition: selectedSetMovement?.queryEdition, setId: selectedSetMovement?.setId, query: deferredSetCardSearch,
    },
    selectedSetMovement?.edition,
  );
  const rankedOwnedSet = rankOwnedMarket(ownedSetCards, setCardDirection, movementMode);
  const setCardMovers = owned ? rankedOwnedSet.slice(0, ownedLimit) : setCardsQuery.data?.pages.flatMap((page) => page.movements) ?? [];
  const setCardTotal = owned ? rankedOwnedSet.length : setCardsQuery.data?.pages[0]?.total ?? 0;
  const setCardStatus = owned ? ownedQuery : setCardsQuery;
  const activeMovers = category === 'browse' ? browseMovers : category === 'sets' ? setCardMovers : movers;
  const activeMover = activeMovers.find((mover) => marketMoverKey(mover) === selectedVariantID)
    ?? (category === 'highlights' ? movers[0] : undefined);
  const activeVariantID = activeMover ? marketMoverKey(activeMover) : '';
  const gradedEntry = activeMover && 'entryId' in activeMover && !marketConditions.some((value) => value === activeMover.condition)
    ? activeMover.entryId : undefined;
  const historyVariantID = activeMover?.variantId ?? '';

  const historyQuery = useQuery({
    queryKey: gradedEntry ? [...collectionKey, 'graded-market-history', gradedEntry, period] : ['market', 'history', historyVariantID, period],
    queryFn: ({ signal }) => gradedEntry ? getOwnedGradedHistory(gradedEntry, period, signal) : getVariantHistory(historyVariantID, period, signal),
    enabled: historyVariantID !== '',
    staleTime: 5 * 60_000,
  });
  const history = historyQuery.data;

  const detailCondition = marketConditions.find((value) => value === activeMovers.find((mover) => mover.variantId === detailVariantID)?.condition) ?? condition;
  const detailListingQuery = useQuery({
    queryKey: ['catalog', 'listing', 'variant', detailVariantID, detailCondition],
    queryFn: ({ signal }) =>
      getCatalogListingForVariant(detailVariantID, detailCondition, signal),
    enabled: !owned && detailVariantID !== '',
    staleTime: 5 * 60_000,
  });

  const openCardDetails = (variantID: string) => {
    if (activeMover && 'entryId' in activeMover) {
      setOwnedDetail(activeMover);
      return;
    }
    if (variantID === detailVariantID) {
      void detailListingQuery.refetch();
      return;
    }
    setDetailVariantID(variantID);
  };

  const changeCondition = (next: string) => {
    router.setParams(category === 'browse' ? { condition: next } : { trendCondition: next });
    setSelectedSetKey('');
    setSelectedVariantID('');
    setDetailVariantID('');
  };

  const changeMovementMode = (next: MarketMovementMode) => {
    router.setParams({ rank: next });
    setSelectedSetKey('');
    setSelectedVariantID('');
  };

  const changePeriod = (next: MarketPeriod) => {
    router.setParams({ period: next });
    setSelectedSetKey('');
    setSelectedVariantID('');
  };

  const changeEdition = (next: MarketEdition) => {
    router.setParams({ edition: next, set: '' });
    setSelectedSetKey('');
    setSelectedVariantID('');
    setDetailVariantID('');
  };

  const changeDirection = (next: MarketMovementDirection) => {
    router.setParams({ direction: next });
    setSelectedVariantID('');
  };

  const changeSet = (next: string) => {
    router.setParams({ set: next });
    setSelectedVariantID('');
  };

  const changeCategory = (next: MarketCategory) => {
    router.setParams({ view: next });
    setSelectedVariantID('');
  };

  const selectSetMovement = (set: MarketSetBasket) => {
    setSelectedSetKey(set.key);
    setSetCardDirection('all');
    setSetCardSearch('');
    setSelectedVariantID('');
  };

  const returnToSetRankings = () => {
    setSelectedSetKey('');
    setSelectedVariantID('');
  };

  const changeSetCardDirection = (next: MarketMovementDirection) => {
    setSetCardDirection(next);
    setSelectedVariantID('');
  };

  const openDailyMovers = () => {
    router.setParams({ view: 'browse', period: '1d', direction: dailyDirection, rank: 'amount', condition: 'all', edition: '', set: '', q: '' });
    setSelectedVariantID('');
  };

  const historyPanel: MarketHistoryPanelProps = {
    activeVariantID,
    comparedThrough: owned ? ownedAsOf : overview?.summary.asOf,
    selectedMover: activeMover,
    compact: abbreviateConditions,
    fetching: historyQuery.isFetching,
    history,
    movementMode: displayedMovementMode,
    onOpenDetails: openCardDetails,
    openingDetails: detailVariantID === history?.variantId && detailListingQuery.isFetching,
  };
  const sharedResults = {
    comparedThrough: historyPanel.comparedThrough,
    historyPanel: <MarketHistoryPanel {...historyPanel} />,
    movementMode: displayedMovementMode,
    onSelect: setSelectedVariantID,
    selectedVariantID,
  };
  const browseResults: MarketResults = {
    ...sharedResults,
    fetchingNextPage: !owned && browseQuery.isFetchingNextPage,
    hasNextPage: owned ? browseMovers.length < browseTotal : browseQuery.hasNextPage,
    isError: browseStatus.isError,
    isPending: browseStatus.isPending,
    movers: browseMovers,
    onLoadMore: owned ? loadMoreOwned : () => browseQuery.fetchNextPage(),
    resultUnit,
    total: browseTotal,
  };
  const setResults: MarketResults = {
    ...sharedResults,
    fetchingNextPage: !owned && setCardsQuery.isFetchingNextPage,
    hasNextPage: owned ? setCardMovers.length < setCardTotal : setCardsQuery.hasNextPage,
    isError: setCardStatus.isError,
    isPending: setCardStatus.isPending,
    movers: setCardMovers,
    onLoadMore: owned ? loadMoreOwned : () => setCardsQuery.fetchNextPage(),
    resultUnit: 'printings',
    total: setCardTotal,
  };

  return (
    <Screen
      condensed={owned || abbreviateConditions}
      scrollResetKey={`${owned}:${category}:${selectedSetMovement?.setId ?? ''}:${selectedSetMovement?.edition ?? ''}`}
      title="Market"
      subtitle={owned || abbreviateConditions ? undefined : 'Track the market, compare set editions, and inspect the cards driving each move.'}>
      <MarketScopeControl owned={owned} onChange={(personal) => {
        if (personal === owned) return;
        router.setParams({ scope: personal ? 'owned' : undefined, view: category });
        setSelectedSetKey('');
        setSelectedVariantID('');
        setDetailVariantID('');
      }} />
      <MarketCategoryControl category={category} compact={abbreviateConditions} owned={owned} onChange={changeCategory} />
      {category === 'highlights' ? (
        <DailyMoversPreview owned={owned} direction={dailyDirection}
          onChangeDirection={setDailyDirection} onSeeAll={openDailyMovers} />
      ) : null}
      {category === 'highlights' ? (
        <>
          <Text accessibilityRole="header" style={styles.trendsTitle}>Market trends</Text>
          {!owned && trendCondition === 'all' ? (
            <Text style={styles.trendsNote}>Each printing counts once, using its average change across available conditions.</Text>
          ) : null}
        </>
      ) : null}
      <View style={styles.analysisPeriod}>
        <Text style={styles.analysisPeriodLabel}>Analysis period</Text>
        <MarketPeriodControl period={period} onChange={changePeriod} />
      </View>
      <MarketFilters activeCondition={activeCondition} cards={category === 'browse'}
        changeCondition={changeCondition} changeEdition={changeEdition} changeMovementMode={changeMovementMode}
        compact={abbreviateConditions} conditions={owned ? ownedConditionOptions : movementConditionOptions}
        edition={edition} filterConditionLabel={filterConditionLabel} movementMode={movementMode}
        updating={analysisQuery.isFetching && overview !== undefined} />
      {owned && ownedQuery.isSuccess ? (
        <View style={styles.ownedCoverage}>
          <Text style={marketSectionStyles.sectionTitle}>{ownedCoverage.compared.toLocaleString()} of {ownedCoverage.owned.toLocaleString()} copies compared</Text>
          {ownedMarketDate ? <Text style={styles.coverageNote}>Compared through {ownedMarketDate}</Text> : null}
          {ownedCoverage.carried > 0 ? (
            <Text style={styles.coverageNote}>{carriedForwardLabel(ownedCoverage.carried)}</Text>
          ) : null}
        </View>
      ) : null}

      {category === 'browse' ? (
        <MarketCards abbreviateConditions={abbreviateConditions} direction={direction} edition={edition}
          onDirection={changeDirection} onSet={changeSet} onSearch={(value) => {
            router.setParams({ q: value });
            setSelectedVariantID('');
          }}
          results={browseResults} search={search} selectedSetLabel={selectedSetLabel} setID={setID} setOptions={setOptions} />
      ) : analysisQuery.isPending ? (
        <View style={styles.loading}>
          <ActivityIndicator color={colors.brand} size="large" />
          <Text style={marketSectionStyles.loadingText}>Calculating market movement</Text>
        </View>
      ) : analysisQuery.isError || !overview ? (
        <EmptyState message="The price service could not calculate this market range." title="Market data unavailable" />
      ) : category === 'highlights' ? (
        <MarketOverview edition={edition} filterConditionLabel={filterConditionLabel} history={historyPanel}
          movers={movers} onSelect={setSelectedVariantID} owned={owned} summary={overview.summary} trendCondition={trendCondition} />
      ) : (
        <MarketSets abbreviateConditions={abbreviateConditions} compactSets={compactSets} displayedMovementMode={displayedMovementMode}
          comparedThrough={overview.summary.asOf}
          edition={edition} filterConditionLabel={filterConditionLabel} onBack={returnToSetRankings}
          onCardDirection={changeSetCardDirection} onCardSearch={(value) => {
            setSetCardSearch(value);
            setSelectedVariantID('');
          }}
          onRankingDirection={setSetRankingDirection} onSelectSet={selectSetMovement} owned={owned} period={period}
          results={setResults} selectedSetMovement={selectedSetMovement} setCardDirection={setCardDirection}
          setCardSearch={setCardSearch} setGroups={setGroups} setRankingDirection={setRankingDirection} />
      )}
      <CardDetailModal listing={detailListingQuery.data ?? null} onClose={() => setDetailVariantID('')} />
      {ownedDetail ? <OwnedMarketCardDetail mover={ownedDetail} period={period} onClose={() => setOwnedDetail(null)} /> : null}
    </Screen>
  );
}

const styles = StyleSheet.create({
  analysisPeriod: {
    alignItems: 'center', alignSelf: 'flex-start', columnGap: spacing.sm, flexDirection: 'row',
    flexWrap: 'wrap', marginBottom: spacing.sm, rowGap: spacing.xs,
  },
  analysisPeriodLabel: { color: colors.textMuted, fontSize: 12, fontWeight: '700' },
  trendsTitle: { color: colors.text, fontSize: 18, fontWeight: '800', marginBottom: spacing.sm },
  trendsNote: { color: colors.textMuted, fontSize: 12, marginBottom: spacing.sm },
  ownedCoverage: { backgroundColor: colors.surface, borderRadius: 8, gap: spacing.xs, marginBottom: spacing.md, padding: spacing.md },
  loading: {
    alignItems: 'center',
    backgroundColor: colors.surface,
    borderColor: colors.border,
    borderRadius: 8,
    borderWidth: 1,
    gap: spacing.md,
    justifyContent: 'center',
    minHeight: 320,
  },
  coverageNote: {
    color: colors.textMuted,
    fontSize: 12,
  },
});
