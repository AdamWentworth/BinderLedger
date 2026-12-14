import { Image } from 'expo-image';
import { ChevronDown, ChevronRight, Layers3 } from 'lucide-react-native';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';

import { colors, spacing } from '@/constants/theme';
import { type CatalogSetGroup, type CatalogSetView } from '@/lib/catalog-set-groups';

type SetNavigationProps = {
  groups: CatalogSetGroup[];
  selectedGroup: CatalogSetGroup | undefined;
  totalPrintingCount: number;
  onSelectAll: () => void;
  onSelectView: (view: CatalogSetView) => void;
};

type SetRailProps = SetNavigationProps & {
  selectedView: CatalogSetView | undefined;
};

export function SetRail({
  groups,
  selectedGroup,
  selectedView,
  totalPrintingCount,
  onSelectAll,
  onSelectView,
}: SetRailProps) {
  return (
    <View style={styles.setRail}>
      <Text style={styles.setRailTitle}>Collected sets</Text>
      <SetButton
        countLabel={String(totalPrintingCount)}
        label="All printings"
        onPress={onSelectAll}
        selected={!selectedGroup}
      />
      {groups.map((group) => {
        const expanded = selectedGroup?.key === group.key;
        return (
          <View key={group.key}>
            <SetGroupButton
              expanded={expanded}
              group={group}
              onPress={() => onSelectView(group.defaultView)}
            />
            {expanded ? (
              <View accessibilityRole="tablist" style={styles.setViewList}>
                {group.views.map((view) => (
                  <SetViewButton
                    key={view.key}
                    onPress={() => onSelectView(view)}
                    selected={selectedView?.key === view.key}
                    view={view}
                  />
                ))}
              </View>
            ) : null}
          </View>
        );
      })}
    </View>
  );
}

export function SetStrip({
  groups,
  selectedGroup,
  totalPrintingCount,
  onSelectAll,
  onSelectView,
}: SetNavigationProps) {
  return (
    <ScrollView
      contentContainerStyle={styles.setStrip}
      horizontal
      showsHorizontalScrollIndicator={false}>
      <SetChip
        count={totalPrintingCount}
        label="All printings"
        onPress={onSelectAll}
        selected={!selectedGroup}
      />
      {groups.map((group) => (
        <SetChip
          key={group.key}
          label={group.label}
          onPress={() => onSelectView(group.defaultView)}
          selected={selectedGroup?.key === group.key}
          symbolURL={group.symbolUrl}
        />
      ))}
    </ScrollView>
  );
}

export function SetViewStrip({
  group,
  selectedView,
  onSelect,
}: {
  group: CatalogSetGroup;
  selectedView: CatalogSetView | undefined;
  onSelect: (view: CatalogSetView) => void;
}) {
  return (
    <View style={styles.setViewStripWrap}>
      <Text style={styles.setViewStripLabel}>{group.label} printing</Text>
      <ScrollView
        contentContainerStyle={styles.setViewStrip}
        horizontal
        showsHorizontalScrollIndicator={false}>
        {group.views.map((view) => (
          <SetChip
            count={view.printingCount}
            key={view.key}
            label={view.label}
            onPress={() => onSelect(view)}
            selected={selectedView?.key === view.key}
            showSymbol={false}
          />
        ))}
      </ScrollView>
    </View>
  );
}

type SetButtonProps = {
  label: string;
  countLabel: string;
  selected: boolean;
  symbolURL?: string | null;
  onPress: () => void;
};

function SetButton({ label, countLabel, selected, symbolURL, onPress }: SetButtonProps) {
  return (
    <Pressable
      accessibilityRole="tab"
      aria-selected={selected}
      onPress={onPress}
      style={({ pressed }) => [
        styles.setButton,
        selected && styles.setButtonSelected,
        pressed && styles.setButtonPressed,
      ]}>
      <SetSymbol label={label} symbolURL={symbolURL} />
      <Text style={[styles.setButtonText, selected && styles.setButtonTextSelected]}>{label}</Text>
      <Text style={styles.setButtonCount}>{countLabel}</Text>
    </Pressable>
  );
}

function SetGroupButton({
  expanded,
  group,
  onPress,
}: {
  expanded: boolean;
  group: CatalogSetGroup;
  onPress: () => void;
}) {
  return (
    <Pressable
      accessibilityLabel={`${group.label}, ${group.cardCountLabel} cards`}
      accessibilityRole="tab"
      aria-expanded={expanded}
      aria-selected={expanded}
      onPress={onPress}
      style={({ pressed }) => [
        styles.setButton,
        expanded && styles.setGroupButtonExpanded,
        pressed && styles.setButtonPressed,
      ]}>
      <SetSymbol label={group.label} symbolURL={group.symbolUrl} />
      <Text style={[styles.setButtonText, expanded && styles.setButtonTextSelected]}>
        {group.label}
      </Text>
      <Text style={styles.setButtonCount}>{group.cardCountLabel}</Text>
      {expanded ? (
        <ChevronDown color={colors.textMuted} size={15} />
      ) : (
        <ChevronRight color={colors.textMuted} size={15} />
      )}
    </Pressable>
  );
}

function SetViewButton({
  view,
  selected,
  onPress,
}: {
  view: CatalogSetView;
  selected: boolean;
  onPress: () => void;
}) {
  return (
    <Pressable
      accessibilityLabel={`${view.label}, ${view.printingCount} printings`}
      accessibilityRole="tab"
      aria-selected={selected}
      onPress={onPress}
      style={({ pressed }) => [
        styles.setViewButton,
        selected && styles.setViewButtonSelected,
        pressed && styles.setButtonPressed,
      ]}>
      <View style={[styles.setViewGuide, selected && styles.setViewGuideSelected]} />
      <Text style={[styles.setViewButtonText, selected && styles.setButtonTextSelected]}>
        {view.label}
      </Text>
      <Text style={styles.setButtonCount}>{view.printingCount}</Text>
    </Pressable>
  );
}

type SetChipProps = {
  label: string;
  selected: boolean;
  count?: number;
  showSymbol?: boolean;
  symbolURL?: string | null;
  onPress: () => void;
};

function SetChip({
  label,
  selected,
  count,
  showSymbol = true,
  symbolURL,
  onPress,
}: SetChipProps) {
  return (
    <Pressable
      accessibilityRole="tab"
      aria-selected={selected}
      onPress={onPress}
      style={[styles.setChip, selected && styles.setChipSelected]}>
      {showSymbol ? <SetSymbol label={label} symbolURL={symbolURL} /> : null}
      <Text style={[styles.setChipText, selected && styles.setChipTextSelected]}>{label}</Text>
      {count === undefined ? null : <Text style={styles.setChipCount}>{count}</Text>}
    </Pressable>
  );
}

function SetSymbol({ label, symbolURL }: { label: string; symbolURL?: string | null }) {
  return (
    <View accessibilityLabel={`${label} symbol`} style={styles.setSymbolFrame}>
      {symbolURL ? (
        <Image contentFit="contain" source={symbolURL} style={styles.setSymbol} />
      ) : (
        <Layers3 color={colors.brass} size={15} />
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  setRail: {
    borderRightColor: colors.border,
    borderRightWidth: 1,
    gap: spacing.xs,
    paddingRight: spacing.md,
    width: 232,
  },
  setRailTitle: {
    color: colors.brass,
    fontSize: 11,
    fontWeight: '800',
    paddingBottom: spacing.sm,
    paddingHorizontal: spacing.sm,
    textTransform: 'uppercase',
  },
  setButton: {
    alignItems: 'center',
    borderLeftColor: 'transparent',
    borderLeftWidth: 3,
    flexDirection: 'row',
    gap: spacing.sm,
    minHeight: 44,
    paddingHorizontal: spacing.sm,
  },
  setButtonSelected: {
    backgroundColor: colors.surfaceRaised,
    borderLeftColor: colors.brand,
  },
  setGroupButtonExpanded: {
    backgroundColor: colors.surfaceQuiet,
  },
  setButtonPressed: {
    backgroundColor: colors.surfaceQuiet,
  },
  setButtonText: {
    color: colors.textMuted,
    flex: 1,
    fontSize: 13,
    fontWeight: '600',
  },
  setButtonTextSelected: {
    color: colors.text,
  },
  setButtonCount: {
    color: colors.brass,
    flexShrink: 0,
    fontSize: 11,
    fontWeight: '700',
  },
  setViewList: {
    marginBottom: spacing.xs,
  },
  setViewButton: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: spacing.sm,
    minHeight: 38,
    paddingLeft: spacing.lg,
    paddingRight: spacing.sm,
  },
  setViewButtonSelected: {
    backgroundColor: colors.surfaceRaised,
  },
  setViewButtonText: {
    color: colors.textMuted,
    flex: 1,
    fontSize: 12,
    fontWeight: '600',
  },
  setViewGuide: {
    borderLeftColor: colors.border,
    borderLeftWidth: 1,
    height: 20,
    width: 5,
  },
  setViewGuideSelected: {
    borderLeftColor: colors.brand,
    borderLeftWidth: 3,
  },
  setStrip: {
    gap: spacing.sm,
    paddingBottom: 12,
  },
  setViewStripWrap: {
    gap: spacing.xs,
    paddingBottom: spacing.md,
  },
  setViewStripLabel: {
    color: colors.brass,
    fontSize: 9,
    fontWeight: '800',
    textTransform: 'uppercase',
  },
  setViewStrip: {
    gap: spacing.sm,
  },
  setChip: {
    alignItems: 'center',
    backgroundColor: colors.surface,
    borderColor: colors.border,
    borderRadius: 6,
    borderWidth: 1,
    flexDirection: 'row',
    gap: spacing.xs,
    justifyContent: 'center',
    minHeight: 38,
    paddingHorizontal: 13,
  },
  setChipSelected: {
    backgroundColor: colors.onlineSurface,
    borderColor: colors.brand,
  },
  setChipText: {
    color: colors.textMuted,
    fontSize: 12,
    fontWeight: '700',
  },
  setChipTextSelected: {
    color: colors.brand,
  },
  setChipCount: {
    color: colors.brass,
    fontSize: 10,
    fontWeight: '800',
  },
  setSymbolFrame: {
    alignItems: 'center',
    flexShrink: 0,
    height: 24,
    justifyContent: 'center',
    width: 24,
  },
  setSymbol: {
    height: 20,
    width: 20,
  },
});
