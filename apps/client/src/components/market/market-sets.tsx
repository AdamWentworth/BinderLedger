import { Image } from 'expo-image';
import { ArrowLeft, ChevronRight, Layers3, ListFilter } from 'lucide-react-native';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { EmptyState } from '@/components/empty-state';
import { MarketDirectionControl } from '@/components/market-direction-control';
import { marketEditionLabel } from '@/components/market-edition-control';
import { MarketMovementValue } from '@/components/market-movement-value';
import { SearchField } from '@/components/search-field';
import { colors, spacing } from '@/constants/theme';
import {
  formatCurrency, formatPercent, formatSignedCurrency, resolveImageURL,
  type MarketEdition, type MarketMovementDirection, type MarketMovementMode, type MarketPeriod,
} from '@/lib/api';
import { carriedForwardLabel, formatMarketDate } from '@/lib/market-freshness';
import type { MarketSetBasket, MarketSetMovementGroup } from '@/lib/market-set-groups';

import { MovementResults, type MarketResults } from './market-movement-results';

import { marketSectionStyles } from './market-section-styles';

type MarketSetsProps = {
  abbreviateConditions: boolean;
  compactSets: boolean;
  comparedThrough: string;
  displayedMovementMode: MarketMovementMode;
  edition: MarketEdition;
  filterConditionLabel: string;
  onBack: () => void;
  onCardDirection: (value: MarketMovementDirection) => void;
  onCardSearch: (value: string) => void;
  onRankingDirection: (value: MarketMovementDirection) => void;
  onSelectSet: (basket: MarketSetBasket) => void;
  owned: boolean;
  period: MarketPeriod;
  results: MarketResults;
  selectedSetMovement: MarketSetBasket | null;
  setCardDirection: MarketMovementDirection;
  setCardSearch: string;
  setGroups: MarketSetMovementGroup[];
  setRankingDirection: MarketMovementDirection;
};

export function MarketSets({
  abbreviateConditions, compactSets, comparedThrough, displayedMovementMode, edition, filterConditionLabel, onBack, onCardDirection,
  onCardSearch, onRankingDirection, onSelectSet, owned, period, results, selectedSetMovement, setCardDirection,
  setCardSearch, setGroups, setRankingDirection,
}: MarketSetsProps) {
  const comparedDate = formatMarketDate(comparedThrough);
  const selectedSetDisplayName = selectedSetMovement?.setName ?? '';
  const rankedSetGroups = setGroups.filter((group) => {
    if (setRankingDirection === 'gainers') return group.changeAmount > 0;
    if (setRankingDirection === 'decliners') return group.changeAmount < 0;
    return true;
  });

  return (
    <View style={styles.setSection}>
      {selectedSetMovement ? (
        <>
          <Pressable
            accessibilityLabel="Return to all set rankings"
            accessibilityRole="button"
            onPress={onBack}
            style={({ pressed }) => [
              styles.backButton,
              pressed && styles.backButtonPressed,
            ]}>
            <ArrowLeft color={colors.brand} size={17} />
            <Text style={styles.backButtonText}>All set rankings</Text>
          </Pressable>

          <View style={[styles.setDrillSummary, compactSets && styles.setDrillSummaryCompact]}>
            <View style={styles.setDrillIdentity}>
              <View style={styles.setDrillArtwork}>
                {selectedSetMovement.symbolUrl ?? selectedSetMovement.logoUrl ? (
                  <Image
                    accessibilityElementsHidden
                    contentFit="contain"
                    source={resolveImageURL(
                      selectedSetMovement.symbolUrl ?? selectedSetMovement.logoUrl,
                    )}
                    style={styles.setDrillImage}
                  />
                ) : (
                  <Layers3 color={colors.textMuted} size={30} />
                )}
              </View>
              <View style={styles.setDrillCopy}>
                <Text style={styles.setDrillEyebrow}>Set performance</Text>
                <Text style={styles.setDrillTitle}>{selectedSetDisplayName}</Text>
                <Text style={styles.setDrillMeta}>
                  {selectedSetMovement.edition || 'All printings'} /{' '}
                  {selectedSetMovement.variantCount} of{' '}
                  {selectedSetMovement.expectedPrintingCount} {owned ? 'owned copies compared' : 'tracked printings'} /{' '}
                  {filterConditionLabel}
                </Text>
              </View>
            </View>
            <View style={[styles.setDrillValue, compactSets && styles.setDrillValueCompact]}>
              <View>
                <Text style={styles.setDrillValueLabel}>Current basket</Text>
                <Text style={styles.setDrillValueAmount}>
                  {formatCurrency(selectedSetMovement.endValue)}
                </Text>
                <Text style={styles.setPrevious}>
                  from {formatCurrency(selectedSetMovement.startValue)}
                </Text>
                {comparedDate ? <Text style={styles.setPrevious}>Compared through {comparedDate}</Text> : null}
                {selectedSetMovement.carriedForwardCopies ? (
                  <Text style={styles.setPrevious}>{carriedForwardLabel(selectedSetMovement.carriedForwardCopies)}</Text>
                ) : null}
              </View>
              <MarketMovementValue
                amount={selectedSetMovement.changeAmount}
                mode={displayedMovementMode}
                percent={selectedSetMovement.changePercent}
                prominent
              />
            </View>
          </View>

          <View
            style={[
              styles.browseToolbar,
              abbreviateConditions && styles.browseToolbarCompact,
            ]}>
            <View style={styles.browseSearch}>
              <SearchField
                onChangeText={onCardSearch}
                placeholder={`Search ${selectedSetDisplayName} cards`}
                value={setCardSearch}
              />
            </View>
            <MarketDirectionControl
              direction={setCardDirection}
              onChange={onCardDirection}
            />
          </View>

          <View style={styles.browseHeader}>
            <View style={styles.sectionTitleRow}>
              <ListFilter color={colors.brass} size={18} />
              <Text style={styles.sectionTitle}>
                Cards in {selectedSetDisplayName}
              </Text>
            </View>
            <Text style={styles.sectionNote}>
              {results.isPending
                ? 'Loading ranked cards'
                : results.total === 0
                  ? '0 matching printings'
                  : `${results.movers.length} of ${results.total} ${selectedSetMovement.edition || 'set'} printings`}
            </Text>
          </View>

          <MovementResults
            {...results}
            emptyMessage="Try a different search, direction, or time range."
            emptyTitle="No matching set cards"
            errorMessage="The set movement list could not be reached."
            errorTitle="Set cards unavailable"
          />
        </>
      ) : (
        <>
          <View style={styles.sectionHeader}>
            <View>
              <View style={styles.sectionTitleRow}>
                <Layers3 color={colors.brass} size={18} />
                <Text style={styles.sectionTitle}>Set rankings</Text>
              </View>
              <Text style={styles.sectionIntro}>
                {owned ? 'Compare the copies you own within each set and edition.' : 'Compare set families, then choose an edition basket to inspect its cards.'}
              </Text>
            </View>
            <View style={styles.setRankingControls}>
              <Text style={styles.controlLabel}>Show</Text>
              <MarketDirectionControl
                direction={setRankingDirection}
                onChange={onRankingDirection}
              />
            </View>
          </View>
          <Text style={styles.setContext}>
            {marketEditionLabel(edition)} / {filterConditionLabel} / {periodLabel(period)} / ranked by{' '}
            {displayedMovementMode === 'amount' ? 'dollar movement' : 'percentage movement'}
            {comparedDate ? ` · Compared through ${comparedDate}` : ''}
          </Text>
          {setGroups.length === 0 ? (
            <View style={styles.emptySets}>
              <Layers3 color={colors.textMuted} size={26} />
              <Text style={styles.loadingText}>{owned ? 'No owned sets match these filters' : 'No catalog sets are available'}</Text>
            </View>
          ) : rankedSetGroups.length === 0 ? (
            <EmptyState
              message="Choose another direction or time range."
              title="No matching set movement"
            />
          ) : (
            <View style={styles.setList}>
              {rankedSetGroups.map((group) => {
                const artworkURL = resolveImageURL(group.symbolUrl ?? group.logoUrl);
                return (
                  <View key={group.key} style={styles.setGroup}>
                    <View style={[styles.setGroupHeader, compactSets && styles.setGroupHeaderCompact]}>
                      <View style={styles.setArtwork}>
                        {artworkURL ? (
                          <Image
                            accessibilityElementsHidden
                            contentFit="contain"
                            source={artworkURL}
                            style={styles.setImage}
                          />
                        ) : (
                          <Layers3 color={colors.textMuted} size={22} />
                        )}
                      </View>
                      <View style={styles.setCopy}>
                        <Text style={styles.setName}>{group.name}</Text>
                        <Text style={styles.setMeta}>
                          {group.expectedPrintingCount} {owned ? 'owned copies' : 'catalog printings'} /{' '}
                          {group.variantCount} {owned ? 'compared' : 'tracked'}
                        </Text>
                      </View>
                      {group.hasMovement ? (
                        <>
                          {!compactSets ? (
                            <View style={styles.setValue}>
                              <Text style={styles.setTotal}>
                                {formatCurrency(group.endValue)}
                              </Text>
                              <Text style={styles.setPrevious}>
                                from {formatCurrency(group.startValue)}
                              </Text>
                            </View>
                          ) : null}
                          <MarketMovementValue
                            amount={group.changeAmount}
                            mode={displayedMovementMode}
                            percent={group.changePercent}
                          />
                        </>
                      ) : (
                        <Text style={styles.setUnavailable}>Awaiting price history</Text>
                      )}
                    </View>
                    <View style={styles.setBasketList}>
                      {group.baskets.map((basket) => (
                        <Pressable
                          accessibilityHint="Shows the cards driving this edition basket"
                          accessibilityLabel={`${group.name}, ${basket.edition}. ${basket.variantCount} of ${basket.expectedPrintingCount} ${owned ? 'owned copies compared' : 'tracked printings'}.${basket.hasMovement ? ` ${formatCurrency(basket.endValue)} basket value, from ${formatCurrency(basket.startValue)}. Change ${formatSignedCurrency(basket.changeAmount)}, ${formatPercent(basket.changePercent)}.` : ' Price history unavailable.'}${basket.carriedForwardCopies ? ` ${carriedForwardLabel(basket.carriedForwardCopies)}.` : ''}`}
                          accessibilityRole="button"
                          disabled={!owned && !basket.hasMovement}
                          key={basket.key}
                          onPress={() => onSelectSet(basket)}
                          style={({ pressed }) => [
                            styles.setBasketRow,
                            compactSets && styles.setBasketRowCompact,
                            !basket.hasMovement && styles.setBasketRowDisabled,
                            pressed && styles.setRowPressed,
                          ]}>
                          <View style={styles.setBasketCopy}>
                            <Text style={styles.setBasketEdition}>{basket.edition}</Text>
                            <Text style={styles.setMeta}>
                              {basket.variantCount} of {basket.expectedPrintingCount} {owned ? 'copies compared' : 'tracked'}
                            </Text>
                            {basket.carriedForwardCopies ? (
                              <Text style={styles.setMeta}>{carriedForwardLabel(basket.carriedForwardCopies)}</Text>
                            ) : null}
                          </View>
                          {basket.hasMovement ? (
                            <>
                              <View style={styles.setValue}>
                                <Text style={styles.setTotal}>
                                  {formatCurrency(basket.endValue)}
                                </Text>
                                {!compactSets ? (
                                  <Text style={styles.setPrevious}>
                                    from {formatCurrency(basket.startValue)}
                                  </Text>
                                ) : null}
                              </View>
                              <MarketMovementValue
                                amount={basket.changeAmount}
                                mode={displayedMovementMode}
                                percent={basket.changePercent}
                              />
                              <ChevronRight color={colors.brand} size={19} />
                            </>
                          ) : (
                            <Text style={styles.setUnavailable}>No comparison</Text>
                          )}
                        </Pressable>
                      ))}
                    </View>
                  </View>
                );
              })}
            </View>
          )}
        </>
      )}
    </View>
  );
}

function periodLabel(period: MarketPeriod): string {
  return {
    '1d': 'Past day',
    '1w': 'Past week',
    '1m': 'Past month',
    '1y': 'Past year',
    all: 'All history',
  }[period];
}

const styles = StyleSheet.create({
  setSection: {
    marginTop: spacing.sm,
  },
  backButton: {
    alignItems: 'center',
    alignSelf: 'flex-start',
    flexDirection: 'row',
    gap: spacing.xs,
    marginBottom: spacing.sm,
    minHeight: 36,
    paddingHorizontal: spacing.xs,
  },
  backButtonPressed: {
    opacity: 0.72,
  },
  backButtonText: {
    color: colors.brand,
    fontSize: 12,
    fontWeight: '800',
  },
  setDrillSummary: {
    alignItems: 'center',
    backgroundColor: colors.surface,
    borderColor: colors.border,
    borderRadius: 8,
    borderWidth: 1,
    flexDirection: 'row',
    gap: spacing.lg,
    justifyContent: 'space-between',
    marginBottom: spacing.md,
    padding: spacing.md,
  },
  setDrillSummaryCompact: {
    alignItems: 'stretch',
    flexDirection: 'column',
    gap: spacing.md,
  },
  setDrillIdentity: {
    alignItems: 'center',
    flex: 1,
    flexDirection: 'row',
    gap: spacing.md,
    minWidth: 0,
  },
  setDrillArtwork: {
    alignItems: 'center',
    backgroundColor: colors.surfaceQuiet,
    borderRadius: 8,
    height: 72,
    justifyContent: 'center',
    overflow: 'hidden',
    width: 84,
  },
  setDrillImage: {
    height: 54,
    width: 66,
  },
  setDrillCopy: {
    flex: 1,
    minWidth: 0,
  },
  setDrillEyebrow: {
    color: colors.brass,
    fontSize: 10,
    fontWeight: '800',
    letterSpacing: 0.4,
    textTransform: 'uppercase',
  },
  setDrillTitle: {
    color: colors.text,
    fontSize: 22,
    fontWeight: '800',
    marginTop: 2,
  },
  setDrillMeta: {
    color: colors.textMuted,
    fontSize: 11,
    marginTop: 3,
  },
  setDrillValue: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: spacing.lg,
  },
  setDrillValueCompact: {
    justifyContent: 'space-between',
  },
  setDrillValueLabel: {
    color: colors.textMuted,
    fontSize: 9,
    fontWeight: '800',
    textTransform: 'uppercase',
  },
  setDrillValueAmount: {
    color: colors.text,
    fontSize: 22,
    fontWeight: '800',
  },
  setPrevious: {
    color: colors.textMuted,
    fontSize: 10,
  },
  browseToolbar: marketSectionStyles.browseToolbar,
  browseToolbarCompact: marketSectionStyles.browseToolbarCompact,
  browseSearch: marketSectionStyles.browseSearch,
  browseHeader: marketSectionStyles.browseHeader,
  sectionTitleRow: marketSectionStyles.sectionTitleRow,
  sectionTitle: marketSectionStyles.sectionTitle,
  sectionNote: marketSectionStyles.sectionNote,
  sectionHeader: {
    alignItems: 'center',
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: spacing.sm,
    justifyContent: 'space-between',
    marginBottom: spacing.sm,
  },
  sectionIntro: {
    color: colors.textMuted,
    fontSize: 12,
    lineHeight: 17,
    marginTop: spacing.xs,
  },
  setRankingControls: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: spacing.sm,
  },
  controlLabel: {
    color: colors.textMuted,
    fontSize: 10,
    fontWeight: '800',
    textTransform: 'uppercase',
  },
  setContext: {
    color: colors.textMuted,
    fontSize: 11,
    marginBottom: spacing.md,
  },
  emptySets: {
    alignItems: 'center',
    borderColor: colors.border,
    borderRadius: 8,
    borderWidth: 1,
    gap: spacing.sm,
    justifyContent: 'center',
    minHeight: 180,
  },
  loadingText: marketSectionStyles.loadingText,
  setList: {
    gap: spacing.md,
  },
  setGroup: {
    backgroundColor: colors.surface,
    borderColor: colors.border,
    borderRadius: 8,
    borderWidth: 1,
    overflow: 'hidden',
  },
  setGroupHeader: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: spacing.md,
    minHeight: 76,
    padding: spacing.md,
  },
  setGroupHeaderCompact: {
    flexWrap: 'wrap',
  },
  setArtwork: {
    alignItems: 'center',
    backgroundColor: colors.surfaceQuiet,
    borderRadius: 6,
    height: 44,
    justifyContent: 'center',
    overflow: 'hidden',
    width: 52,
  },
  setImage: {
    height: 32,
    width: 42,
  },
  setCopy: {
    flex: 1,
    minWidth: 0,
  },
  setName: {
    color: colors.text,
    fontSize: 14,
    fontWeight: '800',
  },
  setMeta: {
    color: colors.textMuted,
    fontSize: 11,
  },
  setValue: {
    alignItems: 'flex-end',
  },
  setTotal: {
    color: colors.text,
    fontSize: 14,
    fontWeight: '700',
  },
  setUnavailable: {
    color: colors.textMuted,
    fontSize: 10,
    fontWeight: '700',
  },
  setBasketList: {
    borderTopColor: colors.border,
    borderTopWidth: 1,
  },
  setBasketRow: {
    alignItems: 'center',
    borderBottomColor: colors.border,
    borderBottomWidth: 1,
    flexDirection: 'row',
    gap: spacing.md,
    minHeight: 62,
    paddingHorizontal: spacing.md,
    paddingLeft: 80,
    paddingVertical: spacing.sm,
  },
  setBasketRowCompact: {
    paddingLeft: spacing.md,
  },
  setBasketRowDisabled: {
    opacity: 0.62,
  },
  setRowPressed: {
    backgroundColor: colors.surfaceRaised,
  },
  setBasketCopy: {
    flex: 1,
    minWidth: 0,
  },
  setBasketEdition: {
    color: colors.text,
    fontSize: 12,
    fontWeight: '800',
  },
});
