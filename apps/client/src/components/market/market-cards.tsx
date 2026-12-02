import { ListFilter } from 'lucide-react-native';
import { StyleSheet, Text, View } from 'react-native';

import { MarketDirectionControl } from '@/components/market-direction-control';
import { marketEditionLabel } from '@/components/market-edition-control';
import { SearchField } from '@/components/search-field';
import { SelectionMenu, type SelectionOption } from '@/components/selection-menu';
import { colors, spacing } from '@/constants/theme';
import type { MarketEdition, MarketMovementDirection } from '@/lib/api';

import { MovementResults, type MarketResults } from './market-movement-results';

import { marketSectionStyles } from './market-section-styles';

type MarketCardsProps = {
  abbreviateConditions: boolean;
  direction: MarketMovementDirection;
  edition: MarketEdition;
  onDirection: (value: MarketMovementDirection) => void;
  onSearch: (value: string) => void;
  onSet: (value: string) => void;
  results: MarketResults;
  search: string;
  selectedSetLabel: string;
  setID: string;
  setOptions: SelectionOption<string>[];
};

export function MarketCards({
  abbreviateConditions, direction, edition, onDirection, onSearch, onSet, results, search, selectedSetLabel, setID, setOptions,
}: MarketCardsProps) {
  return (
    <View style={styles.browseSection}>
      <View style={[styles.browseToolbar, abbreviateConditions && styles.browseToolbarCompact]}>
        <View style={styles.browseSearch}>
          <SearchField
            onChangeText={onSearch}
            placeholder="Search card, number, or set"
            value={search}
          />
        </View>
        <View
          style={[
            styles.browseFilters,
            abbreviateConditions && styles.browseFiltersCompact,
          ]}>
          <View style={styles.browseSetFilter}>
            <SelectionMenu
              accessibilityLabel="Filter market movement by set"
              label="Set"
              onChange={onSet}
              options={setOptions}
              value={setID}
            />
          </View>
          <MarketDirectionControl direction={direction} onChange={onDirection} />
        </View>
      </View>

      <View style={styles.browseHeader}>
        <View style={styles.sectionTitleRow}>
          <ListFilter color={colors.brass} size={18} />
          <Text style={styles.sectionTitle}>Card movement</Text>
        </View>
        <Text style={styles.sectionNote}>
          {results.isPending
            ? 'Loading ranked cards'
            : results.total === 0
              ? `0 matching ${results.resultUnit}`
              : `${results.movers.length} of ${results.total} ${results.resultUnit} / ${marketEditionLabel(edition)} / ${selectedSetLabel}`}
        </Text>
      </View>

      <MovementResults
        {...results}
        emptyMessage="Try a different search, set, direction, condition, or time range."
        emptyTitle="No matching card movement"
        errorMessage="The complete movement list could not be reached."
        errorTitle="Card movement unavailable"
      />
    </View>
  );
}

const styles = StyleSheet.create({
  browseSection: {
    marginTop: spacing.sm,
  },
  browseToolbar: marketSectionStyles.browseToolbar,
  browseToolbarCompact: marketSectionStyles.browseToolbarCompact,
  browseSearch: marketSectionStyles.browseSearch,
  browseFilters: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: spacing.md,
  },
  browseFiltersCompact: {
    alignItems: 'stretch',
    flexDirection: 'column',
  },
  browseSetFilter: {
    minWidth: 220,
  },
  browseHeader: marketSectionStyles.browseHeader,
  sectionTitleRow: marketSectionStyles.sectionTitleRow,
  sectionTitle: marketSectionStyles.sectionTitle,
  sectionNote: marketSectionStyles.sectionNote,
});
