import { ChevronRight, ListFilter } from 'lucide-react-native';
import { useState } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from 'react-native';

import { MarketEditionControl, marketEditionLabel } from '@/components/market-edition-control';
import { MarketMovementControl } from '@/components/market-movement-control';
import { SelectionMenu, type SelectionOption } from '@/components/selection-menu';
import { colors, spacing } from '@/constants/theme';
import type { MarketEdition, MarketMovementMode } from '@/lib/api';

type MarketFiltersProps = {
  activeCondition: string;
  cards: boolean;
  changeCondition: (value: string) => void;
  changeEdition: (value: MarketEdition) => void;
  changeMovementMode: (value: MarketMovementMode) => void;
  compact: boolean;
  conditions: SelectionOption<string>[];
  edition: MarketEdition;
  filterConditionLabel: string;
  movementMode: MarketMovementMode;
  updating: boolean;
};

export function MarketFilters({
  activeCondition, cards, changeCondition, changeEdition, changeMovementMode, compact, conditions, edition,
  filterConditionLabel, movementMode, updating,
}: MarketFiltersProps) {
  const [showFilters, setShowFilters] = useState(false);
  return (
    <>
      {compact ? (
        <Pressable
          accessibilityLabel="Market filters"
          accessibilityRole="button"
          aria-expanded={showFilters}
          onPress={() => setShowFilters((open) => !open)}
          style={styles.mobileFilters}>
          <ListFilter color={colors.brass} size={17} />
          <Text style={styles.editionScopeLabel}>Filters</Text>
          <Text numberOfLines={1} style={styles.mobileFilterSummary}>
            {marketEditionLabel(edition)} · {filterConditionLabel} · {movementMode === 'amount' ? 'Dollars' : 'Percent'}
          </Text>
          <ChevronRight color={colors.textMuted} size={16} style={showFilters && styles.expandedFilterIcon} />
        </Pressable>
      ) : null}
      {!compact || showFilters ? <>
          <View
            style={[
              styles.editionScope,
              compact && styles.editionScopeCompact,
            ]}>
            <View style={styles.editionScopeCopy}>
              <Text style={styles.editionScopeLabel}>Edition scope</Text>
              <Text style={styles.editionScopeNote}>
                Applies to overview totals, set baskets, and card movement.
              </Text>
            </View>
            <View style={styles.editionScopeControl}>
              <MarketEditionControl edition={edition} onChange={changeEdition} />
              {updating ? (
                <ActivityIndicator
                  accessibilityLabel="Updating edition scope"
                  color={colors.brand}
                  size="small"
                />
              ) : null}
            </View>
          </View>
          <View style={[styles.marketControls, compact && styles.marketControlsCompact]}>
            <View style={styles.browseConditionFilter}>
              <SelectionMenu accessibilityLabel={cards ? 'Filter card movement by condition' : 'Filter market analysis by condition'}
                label="Condition" onChange={changeCondition} options={conditions} value={activeCondition} />
            </View>
            <MarketMovementControl
              loading={updating}
              mode={movementMode}
              onChange={changeMovementMode}
            />
          </View>
      </> : null}
    </>
  );
}

const styles = StyleSheet.create({
  mobileFilters: {
    alignItems: 'center', backgroundColor: colors.surface, borderColor: colors.border,
    borderRadius: 8, borderWidth: 1, flexDirection: 'row', gap: spacing.sm,
    marginBottom: spacing.sm, minHeight: 44, paddingHorizontal: spacing.sm,
  },
  editionScopeLabel: {
    color: colors.text,
    fontSize: 12,
    fontWeight: '800',
    textTransform: 'uppercase',
  },
  mobileFilterSummary: { color: colors.textMuted, flex: 1, fontSize: 11, textAlign: 'right' },
  expandedFilterIcon: { transform: [{ rotate: '90deg' }] },
  editionScope: {
    alignItems: 'center',
    backgroundColor: colors.surface,
    borderColor: colors.border,
    borderRadius: 8,
    borderWidth: 1,
    flexDirection: 'row',
    gap: spacing.lg,
    justifyContent: 'space-between',
    marginBottom: spacing.md,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
  },
  editionScopeCompact: {
    alignItems: 'stretch',
    flexDirection: 'column',
    gap: spacing.sm,
  },
  editionScopeCopy: {
    flex: 1,
    minWidth: 0,
  },
  editionScopeNote: {
    color: colors.textMuted,
    fontSize: 11,
    marginTop: 2,
  },
  editionScopeControl: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: spacing.sm,
  },
  marketControls: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: spacing.md,
    justifyContent: 'space-between',
    marginBottom: spacing.md,
    width: '100%',
  },
  marketControlsCompact: {
    alignItems: 'stretch',
    flexDirection: 'column',
  },
  browseConditionFilter: { minWidth: 185 },
});
