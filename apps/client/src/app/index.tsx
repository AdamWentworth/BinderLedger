import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { BadgeCheck, ChevronLeft, ChevronRight, Layers3, Library } from 'lucide-react-native';
import { useState } from 'react';
import {
  ActivityIndicator,
  Platform,
  Pressable,
  StyleSheet,
  Switch,
  Text,
  View,
} from 'react-native';

import { CardDetailModal } from '@/components/card-detail-modal';
import { CatalogCardTile } from '@/components/catalog-card';
import {
  catalogEditionOptions,
  type CatalogFilterValues,
  CatalogFilterSheet,
  catalogFinishOptions,
  catalogSortOptions,
  type CatalogFinish,
} from '@/components/catalog-filter-sheet';
import {
  type ActiveCatalogFilter,
  ActiveFilterStrip,
  CatalogDensityControl,
  type CatalogMode,
  CatalogModeControl,
  MobileFilterButton,
} from '@/components/catalog-controls';
import { SetRail, SetStrip, SetViewStrip } from '@/components/catalog-set-navigation';
import { CatalogSetTile } from '@/components/catalog-set';
import { EmptyState } from '@/components/empty-state';
import {
  MarketConditionControl,
  shortCondition,
} from '@/components/market-condition-control';
import { Screen } from '@/components/screen';
import { SearchField } from '@/components/search-field';
import { SelectionMenu } from '@/components/selection-menu';
import { SetDetailModal } from '@/components/set-detail-modal';
import { colors, contentMaxWidth, getUsablePageWidth, spacing } from '@/constants/theme';
import { useHydratedWidth } from '@/hooks/use-hydrated-width';
import {
  buildCatalogSetGroups,
  type CatalogEdition,
  type CatalogSetView,
  selectedCatalogSetGroup,
  selectedCatalogSetView,
} from '@/lib/catalog-set-groups';
import {
  formatCatalogDate,
  getCatalogColumnCount,
  getCatalogItemWidth,
} from '@/lib/catalog-layout';
import {
  type CatalogListing,
  type CatalogListingSort,
  type CatalogSet,
  getCatalogListings,
  getCatalogSets,
} from '@/lib/api';
import { useCatalogPreferences } from '@/providers/catalog-preferences';

const pageSize = 24;

export default function CatalogScreen() {
  const { condition, density, setCondition, setDensity } = useCatalogPreferences();
  const width = useHydratedWidth();
  const pageWidth = getUsablePageWidth(width);
  const mobile = pageWidth < 760;
  const narrowPhone = pageWidth < 360;
  const condensedFilters = pageWidth < 1040;
  const desktop = pageWidth >= 1040;
  const showSetRail = desktop;
  const horizontalPadding = width < 720 ? spacing.md * 2 : spacing.xl * 2;
  const contentWidth = Math.max(0, Math.min(pageWidth, contentMaxWidth) - horizontalPadding);
  const layoutContentWidth = Math.max(
    0,
    contentWidth - (Platform.OS === 'web' ? spacing.md : 0),
  );
  const resultsWidth = Math.max(
    0,
    layoutContentWidth - (showSetRail ? 232 + spacing.lg : 0),
  );
  const gridGap = density === 'compact' ? spacing.sm : desktop ? spacing.lg : spacing.md;
  const columns = getCatalogColumnCount(resultsWidth, density, gridGap);
  const cardItemWidth = getCatalogItemWidth(resultsWidth, columns, gridGap);
  const setColumns = pageWidth >= 1040 ? 3 : pageWidth >= 620 ? 2 : 1;
  const [mode, setMode] = useState<CatalogMode>('cards');
  const [selectedSet, setSelectedSet] = useState('');
  const [cardSearch, setCardSearch] = useState('');
  const [setSearch, setSetSearch] = useState('');
  const [edition, setEdition] = useState<CatalogEdition>('');
  const [finish, setFinish] = useState<CatalogFinish>('');
  const [gradedOnly, setGradedOnly] = useState(false);
  const [sort, setSort] = useState<CatalogListingSort>('set_number');
  const [offset, setOffset] = useState(0);
  const [filterSheetOpen, setFilterSheetOpen] = useState(false);
  const [selectedListing, setSelectedListing] = useState<CatalogListing | null>(null);
  const [selectedPricingSet, setSelectedPricingSet] = useState<CatalogSet | null>(null);

  const setsQuery = useQuery({
    queryKey: ['catalog', 'sets'],
    queryFn: ({ signal }) => getCatalogSets(signal),
    staleTime: 5 * 60_000,
  });
  const listingsQuery = useQuery({
    queryKey: [
      'catalog',
      'listings',
      selectedSet,
      cardSearch,
      edition,
      finish,
      gradedOnly,
      condition,
      sort,
      offset,
    ],
    queryFn: ({ signal }) =>
      getCatalogListings({
        setId: selectedSet,
        query: cardSearch,
        edition,
        finish,
        gradedOnly,
        condition,
        sort,
        limit: pageSize,
        offset,
        signal,
      }),
    placeholderData: keepPreviousData,
    enabled: mode === 'cards',
    staleTime: 5 * 60_000,
  });

  const sets = setsQuery.data ?? [];
  const setGroups = buildCatalogSetGroups(sets);
  const selectedGroup = selectedCatalogSetGroup(setGroups, selectedSet, edition);
  const selectedView = selectedCatalogSetView(selectedGroup, selectedSet, edition);
  const totalPrintingCount = sets.reduce((sum, set) => sum + set.printingCount, 0);
  const filteredSets = sets.filter((set) =>
    set.name.toLocaleLowerCase().includes(setSearch.trim().toLocaleLowerCase()),
  );
  const listings = listingsQuery.data?.listings ?? [];
  const total = listingsQuery.data?.total ?? 0;
  const pageStart = total === 0 ? 0 : offset + 1;
  const pageEnd = Math.min(offset + pageSize, total);
  const hasPrevious = offset > 0;
  const hasNext = offset + pageSize < total;
  const pricingContext = listingsQuery.data?.pricing;
  const pricingContextLabel = pricingContext
    ? `${pricingContext.currency} prices${
        pricingContext.asOf ? ` / Latest data ${formatCatalogDate(pricingContext.asOf)}` : ''
      }`
    : null;
  const summary = setsQuery.isSuccess
    ? `${totalPrintingCount} printings across ${setGroups.length} collected set families.`
    : 'Browse collected legacy Pokemon printings and condition prices.';

  const selectAllPrintings = () => {
    setSelectedSet('');
    setEdition('');
    setOffset(0);
  };
  const selectSetView = (view: CatalogSetView) => {
    setSelectedSet(view.setId);
    setEdition(view.edition);
    setOffset(0);
  };
  const changeSearch = (value: string) => {
    if (mode === 'cards') {
      setCardSearch(value);
      setOffset(0);
    } else {
      setSetSearch(value);
    }
  };
  const changeCondition = (value: Parameters<typeof setCondition>[0]) => {
    setCondition(value);
    setOffset(0);
  };
  const resetFilters = () => {
    setCondition('Near Mint');
    if (!selectedSet) setEdition('');
    setFinish('');
    setGradedOnly(false);
    setSort('set_number');
    setOffset(0);
  };
  const applyFilters = (values: CatalogFilterValues) => {
    setCondition(values.condition);
    setEdition(values.edition);
    setFinish(values.finish);
    setGradedOnly(values.gradedOnly);
    setSort(values.sort);
    setOffset(0);
    setFilterSheetOpen(false);
  };

  const activeFilters: ActiveCatalogFilter[] = [];
  if (condition !== 'Near Mint') {
    activeFilters.push({
      key: 'condition',
      label: shortCondition(condition),
      onRemove: () => changeCondition('Near Mint'),
    });
  }
  if (!selectedSet && edition) {
    activeFilters.push({
      key: 'edition',
      label: edition,
      onRemove: () => {
        setEdition('');
        setOffset(0);
      },
    });
  }
  if (finish) {
    activeFilters.push({
      key: 'finish',
      label: finish,
      onRemove: () => {
        setFinish('');
        setOffset(0);
      },
    });
  }
  if (gradedOnly) {
    activeFilters.push({
      key: 'graded',
      label: 'Graded pricing',
      onRemove: () => {
        setGradedOnly(false);
        setOffset(0);
      },
    });
  }
  if (sort !== 'set_number') {
    activeFilters.push({
      key: 'sort',
      label: catalogSortOptions.find((option) => option.value === sort)?.label ?? sort,
      onRemove: () => {
        setSort('set_number');
        setOffset(0);
      },
    });
  }

  return (
    <Screen
      condensed={mobile}
      title="Card catalog"
      subtitle={summary}
      toolbar={
        <View
          style={[
            styles.toolbar,
            mobile && styles.toolbarCompact,
            mobile && !narrowPhone && styles.toolbarCompactRow,
          ]}>
          <View
            style={[
              styles.searchWrap,
              mobile && styles.searchWrapCompact,
              mobile && !narrowPhone && styles.searchWrapCompactRow,
            ]}>
            <SearchField
              onChangeText={changeSearch}
              placeholder={mode === 'cards' ? 'Search name or number' : 'Search sets'}
              value={mode === 'cards' ? cardSearch : setSearch}
            />
          </View>
          <CatalogModeControl
            condensed={mobile && !narrowPhone}
            mode={mode}
            onChange={setMode}
          />
        </View>
      }>
      {mode === 'sets' ? (
        <View style={styles.results}>
          <View style={styles.resultsHeader}>
            <View style={styles.resultCountWrap}>
              <Library color={colors.brass} size={17} />
              <Text style={styles.resultCount}>
                {setsQuery.isPending ? 'Loading sets' : `${filteredSets.length} print runs`}
              </Text>
            </View>
          </View>
          {setsQuery.isPending ? (
            <View style={styles.loading}>
              <ActivityIndicator color={colors.brand} size="large" />
            </View>
          ) : setsQuery.isError ? (
            <EmptyState message="The set catalog could not be reached." title="Sets unavailable" />
          ) : filteredSets.length === 0 ? (
            <EmptyState message="Try another set name." title="No matching sets" />
          ) : (
            <View style={[styles.grid, desktop && styles.gridDesktop]}>
              {filteredSets.map((set) => (
                <View
                  key={set.id}
                  style={[
                    styles.gridItem,
                    setColumns === 1 && styles.gridItemOne,
                    setColumns === 2 && styles.gridItemTwo,
                    setColumns === 3 && styles.gridItemThree,
                  ]}>
                  <CatalogSetTile onPress={setSelectedPricingSet} set={set} />
                </View>
              ))}
            </View>
          )}
        </View>
      ) : (
        <>
          {!showSetRail ? (
            <>
              <SetStrip
                groups={setGroups}
                onSelectAll={selectAllPrintings}
                onSelectView={selectSetView}
                selectedGroup={selectedGroup}
                totalPrintingCount={totalPrintingCount}
              />
              {selectedGroup ? (
                <SetViewStrip
                  group={selectedGroup}
                  onSelect={selectSetView}
                  selectedView={selectedView}
                />
              ) : null}
            </>
          ) : null}

          {condensedFilters ? (
            <MobileFilterButton
              activeCount={activeFilters.length}
              condition={condition}
              onPress={() => setFilterSheetOpen(true)}
              sort={sort}
            />
          ) : (
            <View style={styles.filterBar}>
              <View style={styles.conditionFilter}>
                <Text style={styles.filterLabel}>Price condition</Text>
                <MarketConditionControl condition={condition} onChange={changeCondition} />
              </View>
              <View style={styles.filterMenus}>
                {!selectedSet ? (
                  <View style={styles.filterMenu}>
                    <SelectionMenu
                      accessibilityLabel="Filter by edition"
                      label="Edition"
                      onChange={(value) => {
                        setEdition(value);
                        setOffset(0);
                      }}
                      options={catalogEditionOptions}
                      value={edition}
                    />
                  </View>
                ) : null}
                <View style={styles.filterMenu}>
                  <SelectionMenu
                    accessibilityLabel="Filter by finish"
                    label="Finish"
                    onChange={(value) => {
                      setFinish(value);
                      setOffset(0);
                    }}
                    options={catalogFinishOptions}
                    value={finish}
                  />
                </View>
                <View
                  style={[styles.gradedFilter, gradedOnly && styles.gradedFilterSelected]}>
                  <View style={styles.gradedFilterCopy}>
                    <Text style={styles.filterLabel}>Pricing</Text>
                    <View style={styles.gradedFilterValue}>
                      <BadgeCheck
                        color={gradedOnly ? colors.brand : colors.textMuted}
                        size={16}
                      />
                      <Text
                        style={[
                          styles.gradedFilterText,
                          gradedOnly && styles.gradedFilterTextSelected,
                        ]}>
                        Graded only
                      </Text>
                    </View>
                  </View>
                  <Switch
                    accessibilityLabel="Show only printings with graded prices"
                    onValueChange={(value) => {
                      setGradedOnly(value);
                      setOffset(0);
                    }}
                    thumbColor={gradedOnly ? colors.text : colors.textMuted}
                    trackColor={{ false: colors.surfaceQuiet, true: colors.brandPressed }}
                    value={gradedOnly}
                  />
                </View>
                <View style={styles.filterMenu}>
                  <SelectionMenu
                    accessibilityLabel="Sort catalog"
                    label="Sort"
                    onChange={(value) => {
                      setSort(value);
                      setOffset(0);
                    }}
                    options={catalogSortOptions}
                    value={sort}
                  />
                </View>
              </View>
            </View>
          )}

          {activeFilters.length > 0 ? (
            <ActiveFilterStrip filters={activeFilters} onReset={resetFilters} />
          ) : null}

          <View style={styles.catalogLayout}>
            {showSetRail ? (
              <SetRail
                groups={setGroups}
                onSelectAll={selectAllPrintings}
                onSelectView={selectSetView}
                selectedGroup={selectedGroup}
                selectedView={selectedView}
                totalPrintingCount={totalPrintingCount}
              />
            ) : null}

            <View style={styles.results}>
              <View style={[styles.resultsHeader, mobile && styles.resultsHeaderCompact]}>
                <View style={styles.resultSummary}>
                  <View style={styles.resultCountWrap}>
                    <Layers3 color={colors.brass} size={17} />
                    <Text style={styles.resultCount}>
                      {listingsQuery.isPending
                        ? 'Loading catalog'
                        : total === 0
                          ? '0 printings'
                          : `${pageStart}-${pageEnd} of ${total} printings`}
                    </Text>
                  </View>
                  {pricingContextLabel ? (
                    <Text style={styles.pricingContext}>{pricingContextLabel}</Text>
                  ) : null}
                </View>

                <View style={styles.resultsActions}>
                  <CatalogDensityControl
                    condensed={mobile}
                    density={density}
                    onChange={setDensity}
                  />
                  <View style={styles.pager}>
                    <Pressable
                      accessibilityLabel="Previous catalog page"
                      accessibilityRole="button"
                      disabled={!hasPrevious}
                      onPress={() => setOffset(Math.max(0, offset - pageSize))}
                      style={[styles.pageButton, !hasPrevious && styles.pageButtonDisabled]}>
                      <ChevronLeft color={colors.text} size={19} />
                    </Pressable>
                    <Pressable
                      accessibilityLabel="Next catalog page"
                      accessibilityRole="button"
                      disabled={!hasNext}
                      onPress={() => setOffset(offset + pageSize)}
                      style={[styles.pageButton, !hasNext && styles.pageButtonDisabled]}>
                      <ChevronRight color={colors.text} size={19} />
                    </Pressable>
                  </View>
                </View>
              </View>

              {listingsQuery.isPending ? (
                <View style={styles.loading}>
                  <ActivityIndicator color={colors.brand} size="large" />
                </View>
              ) : listingsQuery.isError ? (
                <EmptyState
                  message="The catalog API could not be reached. Check the API status and try again."
                  title="Catalog unavailable"
                />
              ) : listings.length === 0 ? (
                <EmptyState
                  message={
                    gradedOnly
                      ? 'Try another set or remove the graded-pricing filter.'
                      : 'Try another card name, number, or collected set.'
                  }
                  title="No matching cards"
                />
              ) : (
                <View
                  style={[
                    styles.grid,
                    desktop && styles.gridDesktop,
                    density === 'compact' && styles.gridCompact,
                  ]}>
                  {listings.map((listing) => (
                    <View
                      key={listing.id}
                      style={[styles.gridItem, { width: cardItemWidth }]}>
                      <CatalogCardTile
                        condition={condition}
                        density={density}
                        listing={listing}
                        onPress={setSelectedListing}
                      />
                    </View>
                  ))}
                </View>
              )}
            </View>
          </View>
        </>
      )}

      {condensedFilters && filterSheetOpen ? (
        <CatalogFilterSheet
          onApply={applyFilters}
          onClose={() => setFilterSheetOpen(false)}
          showEdition={!selectedSet}
          values={{ condition, edition, finish, gradedOnly, sort }}
        />
      ) : null}
      <CardDetailModal allowCollectionAdd listing={selectedListing} onClose={() => setSelectedListing(null)} />
      <SetDetailModal set={selectedPricingSet} onClose={() => setSelectedPricingSet(null)} />
    </Screen>
  );
}

const styles = StyleSheet.create({
  toolbar: {
    alignItems: 'center',
    flex: 1,
    flexDirection: 'row',
    gap: spacing.sm,
    justifyContent: 'flex-end',
    maxWidth: 560,
    minWidth: 440,
  },
  toolbarCompact: {
    alignItems: 'stretch',
    flexBasis: 'auto',
    flexDirection: 'column',
    flexGrow: 0,
    flexShrink: 0,
    maxWidth: '100%',
    minWidth: 0,
    width: '100%',
  },
  toolbarCompactRow: {
    alignItems: 'center',
    flexDirection: 'row',
  },
  searchWrap: {
    flex: 1,
    maxWidth: 360,
    minWidth: 260,
    width: '100%',
  },
  searchWrapCompact: {
    flexBasis: 'auto',
    flexGrow: 0,
    flexShrink: 0,
    maxWidth: '100%',
    minWidth: 0,
  },
  searchWrapCompactRow: {
    flexGrow: 1,
    flexShrink: 1,
  },
  filterBar: {
    alignItems: 'flex-end',
    borderBottomColor: colors.border,
    borderBottomWidth: 1,
    borderTopColor: colors.border,
    borderTopWidth: 1,
    flexDirection: 'row',
    gap: spacing.md,
    justifyContent: 'space-between',
    marginBottom: spacing.md,
    paddingVertical: spacing.md,
  },
  conditionFilter: {
    flexShrink: 0,
    gap: spacing.xs,
    width: 280,
  },
  filterLabel: {
    color: colors.textMuted,
    fontSize: 9,
    fontWeight: '800',
    textTransform: 'uppercase',
  },
  filterMenus: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    flexShrink: 1,
    gap: spacing.sm,
    justifyContent: 'flex-end',
    minWidth: 0,
  },
  filterMenu: {
    flexShrink: 1,
    minWidth: 0,
  },
  gradedFilter: {
    alignItems: 'center',
    backgroundColor: colors.surface,
    borderColor: colors.border,
    borderRadius: 6,
    borderWidth: 1,
    flexDirection: 'row',
    gap: spacing.sm,
    justifyContent: 'space-between',
    minHeight: 48,
    minWidth: 148,
    paddingHorizontal: 12,
  },
  gradedFilterSelected: {
    backgroundColor: colors.onlineSurface,
    borderColor: colors.onlineBorder,
  },
  gradedFilterCopy: {
    flex: 1,
    gap: 2,
    minWidth: 0,
  },
  gradedFilterValue: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: spacing.xs,
  },
  gradedFilterText: {
    color: colors.textMuted,
    fontSize: 12,
    fontWeight: '700',
  },
  gradedFilterTextSelected: {
    color: colors.text,
  },
  catalogLayout: {
    alignItems: 'flex-start',
    flexDirection: 'row',
    gap: spacing.lg,
  },
  results: {
    flex: 1,
    minWidth: 0,
  },
  resultsHeader: {
    alignItems: 'center',
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: spacing.sm,
    justifyContent: 'space-between',
    marginBottom: spacing.md,
    minHeight: 38,
  },
  resultsHeaderCompact: {
    marginBottom: spacing.sm,
  },
  resultSummary: {
    gap: 3,
  },
  resultCountWrap: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: spacing.sm,
  },
  resultCount: {
    color: colors.text,
    fontSize: 13,
    fontWeight: '700',
  },
  pricingContext: {
    color: colors.textMuted,
    fontSize: 10,
    paddingLeft: 25,
  },
  resultsActions: {
    alignItems: 'center',
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: spacing.sm,
    justifyContent: 'flex-end',
  },
  pager: {
    flexDirection: 'row',
    gap: spacing.xs,
  },
  pageButton: {
    alignItems: 'center',
    backgroundColor: colors.surfaceRaised,
    borderColor: colors.border,
    borderRadius: 4,
    borderWidth: 1,
    height: 36,
    justifyContent: 'center',
    width: 36,
  },
  pageButtonDisabled: {
    opacity: 0.34,
  },
  loading: {
    alignItems: 'center',
    minHeight: 360,
    justifyContent: 'center',
  },
  grid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: spacing.md,
  },
  gridDesktop: {
    gap: spacing.lg,
  },
  gridCompact: {
    gap: spacing.sm,
  },
  gridItem: {
    minWidth: 0,
  },
  gridItemOne: {
    width: '100%',
  },
  gridItemTwo: {
    width: '47.5%',
  },
  gridItemThree: {
    width: '30.5%',
  },
});
