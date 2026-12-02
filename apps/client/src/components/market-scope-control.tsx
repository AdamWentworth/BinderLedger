import { Pressable, StyleSheet, Text, View } from 'react-native';

import { colors, spacing } from '@/constants/theme';

export function MarketScopeControl({ owned, onChange }: {
  owned: boolean;
  onChange: (owned: boolean) => void;
}) {
  return (
    <View accessibilityLabel="Market scope" accessibilityRole="tablist" style={styles.scope}>
      {(['All cards', 'My cards'] as const).map((label) => {
        const personal = label === 'My cards';
        const selected = owned === personal;
        return (
          <Pressable accessibilityRole="tab" aria-selected={selected} key={label} onPress={() => onChange(personal)}
            style={[styles.tab, selected && styles.selected]}>
            <Text style={[styles.label, selected && styles.selectedLabel]}>{label}</Text>
          </Pressable>
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  scope: {
    backgroundColor: colors.surfaceQuiet, borderRadius: 6, flexDirection: 'row',
    marginBottom: spacing.sm, maxWidth: 240, padding: 3, width: '100%',
  },
  tab: { alignItems: 'center', borderRadius: 4, flex: 1, justifyContent: 'center', minHeight: 38 },
  selected: { backgroundColor: colors.surface, borderColor: colors.border, borderWidth: 1 },
  label: { color: colors.textMuted, fontSize: 13, fontWeight: '700' },
  selectedLabel: { color: colors.text },
});
