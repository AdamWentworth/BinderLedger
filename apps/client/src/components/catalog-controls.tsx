import {
  ChevronRight,
  CreditCard,
  Grid2X2,
  Grid3X3,
  Library,
  RotateCcw,
  SlidersHorizontal,
  Square,
  X,
} from 'lucide-react-native';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';

import {
  type CatalogFilterValues,
  catalogSortOptions,
} from '@/components/catalog-filter-sheet';
import { shortCondition } from '@/components/market-condition-control';
import { colors, spacing } from '@/constants/theme';
import { type CatalogListingSort } from '@/lib/api';
import { type CatalogDensity } from '@/providers/catalog-preferences';

export type CatalogMode = 'cards' | 'sets';

export type ActiveCatalogFilter = {
  key: string;
  label: string;
  onRemove: () => void;
};

export function MobileFilterButton({
  activeCount,
  condition,
  onPress,
  sort,
}: {
  activeCount: number;
  condition: CatalogFilterValues['condition'];
  onPress: () => void;
  sort: CatalogListingSort;
}) {
  const sortLabel = catalogSortOptions.find((option) => option.value === sort)?.label ?? sort;

  return (
    <Pressable
      accessibilityLabel={`Open catalog filters, ${activeCount} active`}
      accessibilityRole="button"
      onPress={onPress}
      style={({ pressed }) => [styles.mobileFilterButton, pressed && styles.mobileFilterPressed]}>
      <View style={styles.mobileFilterIdentity}>
        <SlidersHorizontal color={colors.brass} size={17} />
        <Text style={styles.mobileFilterTitle}>Filters</Text>
        {activeCount > 0 ? (
          <View style={styles.mobileFilterCount}>
            <Text style={styles.mobileFilterCountText}>{activeCount}</Text>
          </View>
        ) : null}
      </View>
      <Text numberOfLines={1} style={styles.mobileFilterSummary}>
        {shortCondition(condition)} / {sortLabel}
      </Text>
      <ChevronRight color={colors.textMuted} size={17} />
    </Pressable>
  );
}

export function ActiveFilterStrip({
  filters,
  onReset,
}: {
  filters: ActiveCatalogFilter[];
  onReset: () => void;
}) {
  return (
    <View style={styles.activeFilterRow}>
      <ScrollView
        accessibilityLabel="Active catalog filters"
        contentContainerStyle={styles.activeFilterStrip}
        horizontal
        showsHorizontalScrollIndicator={false}
        style={styles.activeFilterScroll}>
        {filters.map((filter) => (
          <Pressable
            accessibilityLabel={`Remove ${filter.label} filter`}
            accessibilityRole="button"
            key={filter.key}
            onPress={filter.onRemove}
            style={({ pressed }) => [
              styles.activeFilterChip,
              pressed && styles.activeFilterPressed,
            ]}>
            <Text numberOfLines={1} style={styles.activeFilterText}>
              {filter.label}
            </Text>
            <X color={colors.brand} size={13} />
          </Pressable>
        ))}
      </ScrollView>
      <Pressable
        accessibilityRole="button"
        onPress={onReset}
        style={({ pressed }) => [styles.resetFiltersButton, pressed && styles.activeFilterPressed]}>
        <RotateCcw color={colors.textMuted} size={13} />
        <Text style={styles.resetFiltersText}>Reset</Text>
      </Pressable>
    </View>
  );
}

export function CatalogDensityControl({
  condensed,
  density,
  onChange,
}: {
  condensed: boolean;
  density: CatalogDensity;
  onChange: (density: CatalogDensity) => void;
}) {
  return (
    <View accessibilityLabel="Card size" accessibilityRole="tablist" style={styles.densityControl}>
      <DensityButton
        icon={<Square color={density === 'large' ? colors.text : colors.textMuted} size={15} />}
        label="Large"
        onPress={() => onChange('large')}
        selected={density === 'large'}
        showLabel={!condensed}
      />
      <DensityButton
        icon={<Grid2X2 color={density === 'standard' ? colors.text : colors.textMuted} size={15} />}
        label="Standard"
        onPress={() => onChange('standard')}
        selected={density === 'standard'}
        showLabel={!condensed}
      />
      <DensityButton
        icon={<Grid3X3 color={density === 'compact' ? colors.text : colors.textMuted} size={15} />}
        label="Compact"
        onPress={() => onChange('compact')}
        selected={density === 'compact'}
        showLabel={!condensed}
      />
    </View>
  );
}

function DensityButton({
  icon,
  label,
  onPress,
  selected,
  showLabel,
}: {
  icon: React.ReactNode;
  label: string;
  onPress: () => void;
  selected: boolean;
  showLabel: boolean;
}) {
  return (
    <Pressable
      accessibilityLabel={`${label} card size`}
      accessibilityRole="tab"
      aria-selected={selected}
      onPress={onPress}
      style={[
        styles.densityButton,
        !showLabel && styles.densityButtonCompact,
        selected && styles.densityButtonSelected,
      ]}>
      {icon}
      {showLabel ? (
        <Text style={[styles.densityButtonText, selected && styles.densityButtonTextSelected]}>
          {label}
        </Text>
      ) : null}
    </Pressable>
  );
}

export function CatalogModeControl({
  condensed,
  mode,
  onChange,
}: {
  condensed: boolean;
  mode: CatalogMode;
  onChange: (mode: CatalogMode) => void;
}) {
  return (
    <View accessibilityRole="tablist" style={styles.modeControl}>
      <ModeButton
        icon={<CreditCard color={mode === 'cards' ? colors.text : colors.textMuted} size={16} />}
        label="Cards"
        onPress={() => onChange('cards')}
        selected={mode === 'cards'}
        condensed={condensed}
      />
      <ModeButton
        icon={<Library color={mode === 'sets' ? colors.text : colors.textMuted} size={16} />}
        label="Sets"
        onPress={() => onChange('sets')}
        selected={mode === 'sets'}
        condensed={condensed}
      />
    </View>
  );
}

function ModeButton({
  icon,
  label,
  selected,
  onPress,
  condensed,
}: {
  icon: React.ReactNode;
  label: string;
  selected: boolean;
  onPress: () => void;
  condensed: boolean;
}) {
  return (
    <Pressable
      accessibilityRole="tab"
      aria-selected={selected}
      onPress={onPress}
      style={[
        styles.modeButton,
        condensed && styles.modeButtonCompact,
        selected && styles.modeButtonSelected,
      ]}>
      {icon}
      <Text style={[styles.modeButtonText, selected && styles.modeButtonTextSelected]}>{label}</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  modeControl: {
    backgroundColor: colors.surfaceQuiet,
    borderRadius: 6,
    flexDirection: 'row',
    padding: 3,
  },
  modeButton: {
    alignItems: 'center',
    borderRadius: 4,
    flexDirection: 'row',
    gap: 6,
    justifyContent: 'center',
    minHeight: 36,
    minWidth: 84,
    paddingHorizontal: spacing.sm,
  },
  modeButtonCompact: {
    minWidth: 70,
    paddingHorizontal: 6,
  },
  modeButtonSelected: {
    backgroundColor: colors.surface,
    borderColor: colors.border,
    borderWidth: 1,
  },
  modeButtonText: {
    color: colors.textMuted,
    fontSize: 12,
    fontWeight: '700',
  },
  modeButtonTextSelected: {
    color: colors.text,
  },
  mobileFilterButton: {
    alignItems: 'center',
    backgroundColor: colors.surface,
    borderColor: colors.border,
    borderRadius: 6,
    borderWidth: 1,
    flexDirection: 'row',
    gap: spacing.sm,
    marginBottom: 12,
    minHeight: 42,
    paddingHorizontal: 12,
  },
  mobileFilterPressed: {
    backgroundColor: colors.surfaceRaised,
    borderColor: colors.brand,
  },
  mobileFilterIdentity: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: spacing.xs,
  },
  mobileFilterTitle: {
    color: colors.text,
    fontSize: 13,
    fontWeight: '800',
  },
  mobileFilterCount: {
    alignItems: 'center',
    backgroundColor: colors.onlineSurface,
    borderColor: colors.onlineBorder,
    borderRadius: 4,
    borderWidth: 1,
    height: 20,
    justifyContent: 'center',
    minWidth: 20,
    paddingHorizontal: 4,
  },
  mobileFilterCountText: {
    color: colors.brand,
    fontSize: 10,
    fontWeight: '800',
  },
  mobileFilterSummary: {
    color: colors.textMuted,
    flex: 1,
    fontSize: 11,
    textAlign: 'right',
  },
  activeFilterRow: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: spacing.sm,
    paddingBottom: spacing.lg,
  },
  activeFilterScroll: {
    flex: 1,
  },
  activeFilterStrip: {
    alignItems: 'center',
    gap: spacing.sm,
    paddingRight: spacing.xs,
  },
  activeFilterChip: {
    alignItems: 'center',
    backgroundColor: colors.onlineSurface,
    borderColor: colors.onlineBorder,
    borderRadius: 4,
    borderWidth: 1,
    flexDirection: 'row',
    gap: spacing.xs,
    minHeight: 32,
    paddingHorizontal: 9,
  },
  activeFilterPressed: {
    backgroundColor: colors.surfaceRaised,
  },
  activeFilterText: {
    color: colors.text,
    fontSize: 11,
    fontWeight: '700',
    maxWidth: 160,
  },
  resetFiltersButton: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: spacing.xs,
    minHeight: 32,
    paddingHorizontal: spacing.sm,
  },
  resetFiltersText: {
    color: colors.textMuted,
    fontSize: 11,
    fontWeight: '700',
  },
  densityControl: {
    backgroundColor: colors.surfaceQuiet,
    borderRadius: 6,
    flexDirection: 'row',
    padding: 3,
  },
  densityButton: {
    alignItems: 'center',
    borderRadius: 4,
    flexDirection: 'row',
    gap: spacing.xs,
    justifyContent: 'center',
    minHeight: 30,
    paddingHorizontal: 8,
  },
  densityButtonCompact: {
    minWidth: 30,
    paddingHorizontal: 6,
  },
  densityButtonSelected: {
    backgroundColor: colors.surface,
    borderColor: colors.border,
    borderWidth: 1,
  },
  densityButtonText: {
    color: colors.textMuted,
    fontSize: 10,
    fontWeight: '700',
  },
  densityButtonTextSelected: {
    color: colors.text,
  },
});
