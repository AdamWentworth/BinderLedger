import { Layers3, LibraryBig, LineChart } from 'lucide-react-native';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { colors, spacing } from '@/constants/theme';

export type MarketCategory = 'highlights' | 'browse' | 'sets';

type MarketCategoryControlProps = {
  category: MarketCategory;
  compact?: boolean;
  owned?: boolean;
  onChange: (category: MarketCategory) => void;
};

const categories = [
  {
    description: 'Daily movers and market summary',
    Icon: LineChart,
    key: 'highlights' as const,
    label: 'Overview',
  },
  {
    description: 'Compare baskets, then drill into cards',
    Icon: Layers3,
    key: 'sets' as const,
    label: 'Sets',
  },
  {
    description: 'Search every card movement',
    Icon: LibraryBig,
    key: 'browse' as const,
    label: 'Cards',
  },
];

export function MarketCategoryControl({
  category,
  compact = false,
  owned = false,
  onChange,
}: MarketCategoryControlProps) {
  return (
    <View accessibilityLabel="Market category" accessibilityRole="tablist" style={styles.tabs}>
      {categories.map(({ description, Icon, key, label }) => {
        const selected = category === key;
        const detail = owned ? {
          highlights: 'Daily movers and trends for your cards', sets: 'Set and edition movements for your cards', browse: 'Search price moves for your cards',
        }[key] : description;
        return (
          <Pressable
            accessibilityLabel={`${label}. ${detail}`}
            accessibilityRole="tab"
            aria-selected={selected}
            key={key}
            onPress={() => onChange(key)}
            style={({ pressed }) => [
              styles.tab,
              compact && styles.tabCompact,
              selected && styles.tabSelected,
              pressed && styles.tabPressed,
            ]}>
            <Icon color={selected ? colors.brand : colors.textMuted} size={compact ? 17 : 19} />
            <View style={styles.copy}>
              <Text
                numberOfLines={compact ? 2 : 1}
                style={[styles.label, compact && styles.labelCompact, selected && styles.labelSelected]}>
                {label}
              </Text>
              {!compact ? (
                <Text numberOfLines={1} style={styles.description}>
                  {detail}
                </Text>
              ) : null}
            </View>
          </Pressable>
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  tabs: {
    backgroundColor: colors.surfaceQuiet,
    borderRadius: 8,
    flexDirection: 'row',
    gap: 3,
    marginBottom: spacing.md,
    padding: 3,
    width: '100%',
  },
  tab: {
    alignItems: 'center',
    borderRadius: 6,
    flex: 1,
    flexDirection: 'row',
    gap: spacing.sm,
    minHeight: 54,
    minWidth: 0,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
  },
  tabSelected: {
    backgroundColor: colors.surface,
    borderColor: colors.border,
    borderWidth: 1,
  },
  tabCompact: {
    gap: spacing.xs,
    minHeight: 48,
    paddingHorizontal: 7,
  },
  tabPressed: {
    opacity: 0.78,
  },
  copy: {
    flex: 1,
    minWidth: 0,
  },
  label: {
    color: colors.textMuted,
    fontSize: 13,
    fontWeight: '800',
  },
  labelSelected: {
    color: colors.text,
  },
  labelCompact: {
    fontSize: 11,
    lineHeight: 13,
  },
  description: {
    color: colors.textMuted,
    fontSize: 10,
    marginTop: 1,
  },
});
