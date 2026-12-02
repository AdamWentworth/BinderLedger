import { StyleSheet } from 'react-native';

import { colors, spacing } from '@/constants/theme';

export const marketSectionStyles = StyleSheet.create({
  sectionTitleRow: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: spacing.sm,
  },
  sectionTitle: {
    color: colors.text,
    fontSize: 15,
    fontWeight: '800',
  },
  sectionNote: {
    color: colors.textMuted,
    fontSize: 11,
  },
  browseToolbar: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: spacing.md,
    justifyContent: 'space-between',
    marginBottom: spacing.md,
  },
  browseToolbarCompact: {
    alignItems: 'stretch',
    flexDirection: 'column',
  },
  browseSearch: {
    flex: 1,
    maxWidth: 520,
    minWidth: 220,
  },
  browseHeader: {
    alignItems: 'center',
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: spacing.sm,
    justifyContent: 'space-between',
    marginBottom: spacing.sm,
  },
  loadingText: {
    color: colors.textMuted,
    fontSize: 13,
  },
});
