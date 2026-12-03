import { Image } from 'expo-image';
import { ArrowLeft, Check, ChevronDown, ChevronUp, FolderInput, ImageOff, ImagePlus, Layers, ListChecks, Pencil, X } from 'lucide-react-native';
import { type ReactNode, useMemo, useRef, useState } from 'react';
import { FlatList, Pressable, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { OwnedCardDetailModal } from '@/components/card-detail-modal';
import { CollectionConditionForm, CollectionDialog, CollectionMoveForm } from '@/components/collection-actions';
import { CollectionEntryEditor } from '@/components/collection-entry-editor';
import { EmptyState } from '@/components/empty-state';
import { SearchField } from '@/components/search-field';
import { SelectionMenu, type SelectionOption } from '@/components/selection-menu';
import { colors, contentMaxWidth, spacing } from '@/constants/theme';
import { type CollectionEntry, type CollectionEntryEdit, type CollectionFolder, formatCurrency, type MarketCondition, marketConditions, resolveImageURL } from '@/lib/api';
import { getCatalogItemWidth } from '@/lib/catalog-layout';

type CardSort = 'price' | 'name' | 'number';

export type CollectionGalleryFilters = {
  query: string;
  sort: CardSort;
  condition: MarketCondition | '';
};

const defaultCollectionGalleryFilters: CollectionGalleryFilters = { query: '', sort: 'price', condition: '' };

const cardAspectRatio = 5 / 7;
const sortOptions: SelectionOption<CardSort>[] = [
  { label: 'Market price', value: 'price' },
  { label: 'Card name', value: 'name' },
  { label: 'Set and number', value: 'number' },
];
const conditionOptions: SelectionOption<CollectionGalleryFilters['condition']>[] = [
  { label: 'All conditions', value: '' },
  ...marketConditions.map((value) => ({ label: value, value })),
];
const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' });
const byName = (a: CollectionEntry, b: CollectionEntry) => collator.compare(a.cardName, b.cardName);
const sortEntries: Record<CardSort, (a: CollectionEntry, b: CollectionEntry) => number> = {
  price: (a, b) => a.unitPrice === b.unitPrice
    ? byName(a, b)
    : (b.unitPrice ?? -Infinity) - (a.unitPrice ?? -Infinity),
  name: byName,
  number: (a, b) => collator.compare(a.setName, b.setName) || collator.compare(a.number ?? '', b.number ?? ''),
};

export function matchesCollectionCard(entry: CollectionEntry, query: string): boolean {
  return [entry.cardName, entry.number, entry.setName, entry.edition, entry.finish, entry.language,
    entry.condition, entry.grader, entry.grade]
    .join(' ')
    .toLocaleLowerCase()
    .includes(query);
}

export function normalizeCollectionGalleryFilters(filters?: CollectionGalleryFilters): CollectionGalleryFilters {
  if (!filters) return defaultCollectionGalleryFilters;
  return {
    query: typeof filters.query === 'string' ? filters.query : '',
    sort: sortOptions.some(({ value }) => value === filters.sort) ? filters.sort : 'price',
    condition: conditionOptions.some(({ value }) => value === filters.condition) ? filters.condition : '',
  };
}

export function CollectionCardGallery({
  title, entries, folders, contentWidth, compact, filters, onFiltersChange, getScrollOffset, onScrollOffset,
  onBack, onSave, onMove, onSetCondition, onRename, coverEditor, renderCardAction, valuation,
}: {
  title: string;
  entries: CollectionEntry[];
  folders: CollectionFolder[];
  contentWidth: number;
  compact: boolean;
  filters: CollectionGalleryFilters;
  onFiltersChange: (filters: CollectionGalleryFilters) => void;
  getScrollOffset: () => number;
  onScrollOffset: (offset: number) => void;
  onBack: () => void;
  onSave: (entryId: number, edit: CollectionEntryEdit) => Promise<void>;
  onMove: (entryIds: number[], folderId: number) => Promise<void>;
  onSetCondition: (entryId: number, condition: MarketCondition) => Promise<void>;
  onRename?: () => void;
  coverEditor?: ReactNode;
  renderCardAction?: (entry: CollectionEntry) => ReactNode;
  valuation: { marketValue: number | null; details: ReactNode; expanded: boolean; onToggle: () => void };
}) {
  const { query, sort, condition } = filters;
  const [dialog, setDialog] = useState<number | 'cover' | 'move' | null>(null);
  const [editing, setEditing] = useState(false);
  const [quickAction, setQuickAction] = useState<'condition' | 'move' | null>(null);
  const [selection, setSelection] = useState<Set<number> | null>(null);
  const [notice, setNotice] = useState('');
  const [listWidth, setListWidth] = useState(0);
  const [listHeaderHeight, setListHeaderHeight] = useState(0);
  const list = useRef<FlatList<CollectionEntry>>(null);
  const restoringOffset = useRef(true);
  // The measured content excludes a classic scrollbar. Leave room for overlay indicators too.
  const availableWidth = Math.max(0, (listWidth || contentWidth) - spacing.md);
  const columns = availableWidth < 560 ? 3 : availableWidth < 760 ? 4 : availableWidth < 960 ? 5 : 6;
  const tileWidth = getCatalogItemWidth(availableWidth, columns, spacing.sm);
  const rowHeight = tileWidth / cardAspectRatio + spacing.sm;
  const search = query.trim().toLocaleLowerCase();
  const visible = useMemo(() => entries
    .filter((entry) => (!condition || entry.condition === condition) && matchesCollectionCard(entry, search))
    .sort(sortEntries[sort]), [entries, condition, search, sort]);
  const copies = visible.reduce((sum, entry) => sum + entry.quantity, 0);
  const selected = typeof dialog === 'number' ? entries.find((entry) => entry.id === dialog) : undefined;
  const selectedIndex = selected ? visible.findIndex((entry) => entry.id === selected.id) : -1;
  const selectedEntries = selection ? entries.filter((entry) => selection.has(entry.id)) : [];
  const selectedCopies = selectedEntries.reduce((sum, entry) => sum + entry.quantity, 0);
  const hiddenCopies = selection
    ? selectedCopies - visible.reduce((sum, entry) => sum + (selection.has(entry.id) ? entry.quantity : 0), 0)
    : 0;
  const canSelectShown = !!selection && visible.some((entry) => !selection.has(entry.id));

  function closeDialog() {
    setDialog(null);
    setEditing(false);
    setQuickAction(null);
  }

  function updateFilters(patch: Partial<CollectionGalleryFilters>) {
    onScrollOffset(0);
    list.current?.scrollToOffset({ animated: false, offset: 0 });
    onFiltersChange({ ...filters, ...patch });
  }

  function toggleSelected(id: number) {
    setSelection((current) => {
      if (!current) return current;
      const next = new Set(current);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  function reportMove(count: number, folder: string) {
    setSelection(null);
    closeDialog();
    setNotice(`Moved ${count.toLocaleString()} ${count === 1 ? 'card' : 'cards'} to ${folder}.`);
  }

  const filterControls = (
    <View style={styles.controls}>
      <View style={[styles.search, compact && styles.searchCompact]}>
        <SearchField onChangeText={(value) => updateFilters({ query: value })} value={query} />
      </View>
      <View style={styles.selection}>
        <SelectionMenu accessibilityLabel="Sort cards" label="Sort" onChange={(value) => updateFilters({ sort: value })} options={sortOptions} value={sort} />
      </View>
      <View style={styles.selection}>
        <SelectionMenu
          accessibilityLabel="Filter by condition"
          label="Condition"
          onChange={(value) => updateFilters({ condition: value })}
          options={conditionOptions}
          value={condition}
        />
      </View>
    </View>
  );

  return (
    <SafeAreaView edges={['top']} style={styles.screen}>
      <View style={[styles.container, compact ? styles.compact : styles.wide]}>
        <View style={[styles.header, compact && styles.headerCompact]}>
          <Pressable accessibilityLabel="All folders" accessibilityRole="button" onPress={onBack} style={styles.iconButton}>
            <ArrowLeft color={colors.brand} size={22} />
          </Pressable>
          <View style={styles.heading}>
            <Text accessibilityRole="header" numberOfLines={2} style={[styles.title, compact && styles.titleCompact]}>{title}</Text>
            <Text accessibilityLiveRegion="polite" style={styles.count}>
              {copies.toLocaleString()} {copies === 1 ? 'card' : 'cards'}
            </Text>
          </View>
          <Pressable
            accessibilityLabel={selection ? 'Cancel selection' : 'Select cards'}
            accessibilityRole="button"
            accessibilityState={{ selected: selection !== null }}
            onPress={() => {
              setNotice('');
              setSelection(selection ? null : new Set());
            }}
            style={styles.iconButton}>
            {selection ? <X color={colors.brand} size={20} /> : <ListChecks color={colors.brand} size={20} />}
          </Pressable>
          {onRename && !selection ? (
            <Pressable accessibilityLabel="Rename folder" accessibilityRole="button" onPress={onRename} style={styles.iconButton}>
              <Pencil color={colors.brand} size={18} />
            </Pressable>
          ) : null}
          {coverEditor && !selection ? (
            <Pressable
              accessibilityLabel="Manage folder cover"
              accessibilityRole="button"
              onPress={() => setDialog('cover')}
              style={styles.iconButton}>
              <ImagePlus color={colors.brand} size={20} />
            </Pressable>
          ) : null}
        </View>
        {!compact && !selection ? valuation.details : null}
        {!compact ? filterControls : null}
        {selection ? (
          <View style={styles.bulkToolbar}>
            <Text accessibilityLiveRegion="polite" style={styles.bulkCount}>
              {selectedCopies.toLocaleString()} selected{hiddenCopies ? ` · ${hiddenCopies.toLocaleString()} hidden by filters` : ''}
            </Text>
            <Pressable
              accessibilityRole="button"
              disabled={!canSelectShown}
              onPress={() => setSelection(new Set([...selection, ...visible.map((entry) => entry.id)]))}
              style={[styles.quickButton, !canSelectShown && styles.disabled]}>
              <Text style={styles.quickLabel}>Select shown</Text>
            </Pressable>
            <Pressable
              accessibilityRole="button"
              disabled={!selectedEntries.length}
              onPress={() => setDialog('move')}
              style={[styles.quickButton, styles.primaryButton, !selectedEntries.length && styles.disabled]}>
              <Text style={styles.primaryLabel}>Move selected</Text>
            </Pressable>
          </View>
        ) : notice && !selected ? <Text accessibilityLiveRegion="polite" style={styles.notice}>{notice}</Text> : null}
        <FlatList
          key={columns}
          ref={list}
          data={visible}
          numColumns={columns}
          keyExtractor={(entry) => String(entry.id)}
          initialNumToRender={5}
          windowSize={5}
          getItemLayout={(_, index) => ({ length: rowHeight, offset: (compact ? listHeaderHeight : 0) + rowHeight * index, index })}
          ListHeaderComponent={compact ? (
            <View onLayout={({ nativeEvent }) => setListHeaderHeight(nativeEvent.layout.height)}>
              {filterControls}
              <Pressable
                accessibilityRole="button"
                aria-expanded={valuation.expanded}
                onPress={valuation.onToggle}
                style={({ pressed }) => [styles.valueToggle, pressed && styles.valueTogglePressed]}>
                <Text style={styles.valueLabel}>Value overview</Text>
                {!valuation.expanded && valuation.marketValue !== null ? (
                  <Text numberOfLines={1} style={styles.valueAmount}>{formatCurrency(valuation.marketValue)}</Text>
                ) : null}
                {valuation.expanded
                  ? <ChevronUp color={colors.textMuted} size={18} />
                  : <ChevronDown color={colors.textMuted} size={18} />}
              </Pressable>
              {valuation.expanded ? valuation.details : null}
            </View>
          ) : null}
          columnWrapperStyle={styles.row}
          contentContainerStyle={styles.list}
          keyboardShouldPersistTaps="handled"
          onContentSizeChange={(width, height) => {
            setListWidth(width);
            if (!restoringOffset.current || height <= 0) return;
            restoringOffset.current = false;
            const offset = getScrollOffset();
            if (offset > 0) list.current?.scrollToOffset({ animated: false, offset });
          }}
          onScroll={({ nativeEvent }) => {
            if (!restoringOffset.current) onScrollOffset(nativeEvent.contentOffset.y);
          }}
          scrollEventThrottle={32}
          testID="collection-card-list"
          extraData={selection}
          renderItem={({ item }) => (
            <CollectionCardTile
              entry={item}
              width={tileWidth}
              checked={selection ? selection.has(item.id) : undefined}
              onOpen={() => {
                if (selection) toggleSelected(item.id);
                else {
                  setNotice('');
                  setDialog(item.id);
                }
              }}
            />
          )}
          ListEmptyComponent={entries.length === 0 ? (
            <EmptyState message="Cataloged cards will appear here." title="No cards yet" />
          ) : (
            <EmptyState message="Try another search or condition." title="No matching cards" />
          )}
        />
      </View>
      {selected ? (
        <OwnedCardDetailModal
          entry={selected}
          navigation={{
            previous: selectedIndex > 0 ? visible[selectedIndex - 1] : undefined,
            next: selectedIndex >= 0 ? visible[selectedIndex + 1] : undefined,
            index: selectedIndex,
            total: visible.length,
            onSelect: (id) => {
              setNotice('');
              setDialog((current) => current === selected.id ? id : current);
            },
          }}
          onEdit={() => setEditing(true)}
          onClose={closeDialog}
          editor={editing ? (
            <CollectionEntryEditor
              entry={selected}
              folders={folders}
              onSave={(edit) => onSave(selected.id, edit)}
              onCancel={() => setEditing(false)}
              onSaved={closeDialog}
            />
          ) : quickAction === 'condition' ? (
            <CollectionConditionForm
              entry={selected}
              onSave={onSetCondition}
              onSaved={(value) => {
                setQuickAction(null);
                setNotice(`Condition set to ${value}.`);
              }}
              onCancel={() => setQuickAction(null)}
            />
          ) : quickAction === 'move' ? (
            <CollectionMoveForm
              entries={[selected]}
              folders={folders}
              onMove={onMove}
              onMoved={reportMove}
              onCancel={() => setQuickAction(null)}
            />
          ) : undefined}
          summary={(
            <View style={styles.ownership}>
              <Text style={styles.ownershipTitle}>In my collection</Text>
              <Text style={styles.detailMeta}>{selected.folder} · {selected.quantity} owned</Text>
              <Text style={styles.detailMeta}>
                {selected.grader ? `Graded · ${selected.grader} ${selected.grade}` : selected.condition
                  ? `Condition · ${selected.condition}` : 'Condition not set'}
              </Text>
              <Text style={styles.detailPrice}>
                {selected.grader
                  ? selected.unitPrice === null
                    ? `${selected.grader} ${selected.grade} benchmark unavailable`
                    : `${formatCurrency(selected.unitPrice)} graded benchmark per card`
                  : selected.unitPrice === null ? 'Market price unavailable' : `${formatCurrency(selected.unitPrice)} market price per card`}
              </Text>
              {selected.unitPrice !== null && selected.priceDate ? (
                <Text style={styles.detailMeta}>Price as of {selected.priceDate}</Text>
              ) : null}
              {selected.purchaseAmount !== null || selected.purchasedOn ? (
                <Text style={styles.detailMeta}>
                  {[
                    selected.purchaseAmount !== null ? `Paid ${formatCurrency(Number(selected.purchaseAmount))} per card` : null,
                    selected.purchasedOn,
                  ].filter(Boolean).join(' · ')}
                </Text>
              ) : null}
              <View style={styles.quickActions}>
                {!selected.grader ? (
                  <Pressable accessibilityRole="button" onPress={() => setQuickAction('condition')} style={styles.quickButton}>
                    <Text style={styles.quickLabel}>Change condition</Text>
                  </Pressable>
                ) : null}
                <Pressable accessibilityRole="button" onPress={() => setQuickAction('move')} style={styles.quickButton}>
                  <FolderInput color={colors.brand} size={16} />
                  <Text style={styles.quickLabel}>Move</Text>
                </Pressable>
              </View>
              {notice ? <Text accessibilityLiveRegion="polite" style={styles.notice}>{notice}</Text> : null}
              {renderCardAction?.(selected)}
            </View>
          )}
        />
      ) : dialog === 'cover' ? (
        <CollectionDialog title="Folder cover" onClose={() => setDialog(null)}>
          {coverEditor}
        </CollectionDialog>
      ) : dialog === 'move' ? (
        <CollectionDialog title="Move selected cards" onClose={closeDialog}>
          <CollectionMoveForm
            entries={selectedEntries}
            folders={folders}
            onMove={onMove}
            onMoved={reportMove}
            onCancel={closeDialog}
          />
        </CollectionDialog>
      ) : null}
    </SafeAreaView>
  );
}

function CollectionCardTile({ entry, width, checked, onOpen }: {
  entry: CollectionEntry;
  width: number;
  checked?: boolean;
  onOpen: () => void;
}) {
  const price = formatCurrency(entry.unitPrice);
  const grading = entry.grader ? `${entry.grader} ${entry.grade}` : null;
  return (
    <Pressable
      accessibilityLabel={`${entry.cardName}, ${entry.setName}${entry.number ? `, ${entry.number}` : ''}${grading ? `, ${grading}` : ''}, ${entry.quantity} owned, ${entry.unitPrice === null ? 'price unavailable' : `${price} per card`}`}
      accessibilityRole={checked === undefined ? 'button' : 'checkbox'}
      accessibilityState={checked === undefined ? undefined : { checked }}
      onPress={onOpen}
      style={({ pressed }) => [styles.cardTile, { width }, pressed && styles.cardPressed, checked && styles.selectedCard]}>
      <CollectionCardImage entry={entry} />
      {grading ? <Text numberOfLines={1} style={styles.gradeBadge}>{grading}</Text> : null}
      {checked !== undefined ? (
        <View style={[styles.selectionBadge, checked && styles.checkedBadge]}>
          {checked ? <Check color={colors.canvas} size={15} /> : null}
        </View>
      ) : null}
      <View style={styles.cardBar}>
        <Text numberOfLines={1} style={styles.cardQuantity}>×{entry.quantity}</Text>
        <Text adjustsFontSizeToFit numberOfLines={1} style={styles.cardPrice}>{price}</Text>
        <SetSymbol url={entry.setSymbolUrl} />
      </View>
    </Pressable>
  );
}

function SetSymbol({ url }: { url: string | null }) {
  const source = resolveImageURL(url);
  const [failedSource, setFailedSource] = useState<string | null>(null);
  return source && failedSource !== source ? (
    <Image
      accessible={false}
      contentFit="contain"
      onError={() => setFailedSource(source)}
      recyclingKey={source}
      source={source}
      style={styles.setSymbol}
    />
  ) : <Layers color={colors.textMuted} size={12} />;
}

function CollectionCardImage({ entry }: { entry: CollectionEntry }) {
  const source = resolveImageURL(entry.imageUrl ?? entry.artworkUrl);
  const [failedSource, setFailedSource] = useState<string | null>(null);
  return source && source !== failedSource ? (
    <Image
      accessible={false}
      contentFit="contain"
      onError={() => setFailedSource(source)}
      recyclingKey={source}
      source={source}
      style={styles.image}
    />
  ) : (
    <View style={styles.missingImage}>
      <ImageOff color={colors.textMuted} size={20} />
      <Text numberOfLines={2} style={styles.missingName}>{entry.cardName}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { backgroundColor: colors.canvas, flex: 1 },
  container: { alignSelf: 'center', flex: 1, maxWidth: contentMaxWidth, width: '100%' },
  compact: { paddingHorizontal: spacing.md },
  wide: { paddingHorizontal: spacing.xl },
  header: { alignItems: 'center', flexDirection: 'row', gap: spacing.sm, paddingVertical: spacing.md },
  headerCompact: { paddingVertical: spacing.sm },
  heading: { flex: 1, gap: spacing.xs, minWidth: 0 },
  title: { color: colors.text, fontSize: 24, fontWeight: '800' },
  titleCompact: { fontSize: 20, lineHeight: 24 },
  count: { color: colors.textMuted, fontSize: 13, fontVariant: ['tabular-nums'] },
  iconButton: {
    alignItems: 'center', backgroundColor: colors.surface, borderColor: colors.border,
    borderRadius: 8, borderWidth: 1, height: 44, justifyContent: 'center', width: 44,
  },
  controls: { alignItems: 'center', flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm, paddingBottom: spacing.md },
  search: { flexGrow: 2, minWidth: 200 },
  searchCompact: { flexBasis: '100%' },
  selection: { flexBasis: 148, flexGrow: 1 },
  valueToggle: {
    alignItems: 'center', backgroundColor: colors.surface, borderColor: colors.border, borderRadius: 8,
    borderWidth: 1, flexDirection: 'row', gap: spacing.sm, marginBottom: spacing.sm, minHeight: 44,
    paddingHorizontal: spacing.sm + spacing.xs,
  },
  valueTogglePressed: { backgroundColor: colors.surfaceRaised, borderColor: colors.brand },
  valueLabel: { color: colors.text, flex: 1, fontSize: 13, fontWeight: '700' },
  valueAmount: { color: colors.brand, flexShrink: 1, fontSize: 13, fontVariant: ['tabular-nums'], fontWeight: '800' },
  bulkToolbar: {
    alignItems: 'center', flexDirection: 'row', flexWrap: 'wrap',
    gap: spacing.sm, paddingBottom: spacing.sm,
  },
  bulkCount: { color: colors.textMuted, flexGrow: 1, fontSize: 13 },
  quickActions: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm, marginTop: spacing.xs },
  quickButton: {
    alignItems: 'center', backgroundColor: colors.surface, borderColor: colors.border, borderRadius: 6,
    borderWidth: 1, flexDirection: 'row', gap: spacing.xs, justifyContent: 'center',
    minHeight: 44, paddingHorizontal: spacing.sm,
  },
  quickLabel: { color: colors.text, fontSize: 12, fontWeight: '700' },
  primaryButton: { backgroundColor: colors.brand, borderColor: colors.brand },
  primaryLabel: { color: colors.canvas, fontSize: 12, fontWeight: '800' },
  disabled: { opacity: 0.55 },
  notice: { color: colors.positive, fontSize: 13, paddingBottom: spacing.xs },
  list: { paddingBottom: spacing.md },
  row: { gap: spacing.sm, marginBottom: spacing.sm },
  cardTile: {
    aspectRatio: cardAspectRatio, backgroundColor: colors.cardBackdrop, borderColor: colors.border,
    borderRadius: 7, borderWidth: 1, overflow: 'hidden',
  },
  cardPressed: { opacity: 0.82 },
  selectedCard: { borderColor: colors.brand, borderWidth: 2 },
  selectionBadge: {
    alignItems: 'center', backgroundColor: colors.navigation, borderColor: colors.paper, borderRadius: 4,
    borderWidth: 1, height: 22, justifyContent: 'center', position: 'absolute', right: 4, top: 4, width: 22,
  },
  checkedBadge: { backgroundColor: colors.brand, borderColor: colors.brand },
  gradeBadge: {
    backgroundColor: colors.navigation,
    borderColor: colors.border,
    borderRadius: 4,
    borderWidth: 1,
    color: colors.paper,
    fontSize: 11,
    fontWeight: '800',
    left: 4,
    maxWidth: '72%',
    paddingHorizontal: 5,
    paddingVertical: 2,
    position: 'absolute',
    top: 4,
  },
  cardBar: {
    alignItems: 'center', backgroundColor: 'rgba(3, 17, 35, 0.9)', borderTopColor: colors.border,
    borderTopWidth: 1, bottom: 0, flexDirection: 'row', gap: spacing.xs, left: 0, minHeight: 24,
    paddingHorizontal: 5, position: 'absolute', right: 0,
  },
  cardQuantity: { color: colors.paper, fontSize: 11, fontVariant: ['tabular-nums'], fontWeight: '700' },
  cardPrice: {
    color: colors.text, flex: 1, fontSize: 12, fontVariant: ['tabular-nums'], fontWeight: '800', textAlign: 'right',
  },
  setSymbol: { height: 15, width: 15 },
  image: { height: '100%', width: '100%' },
  missingImage: { alignItems: 'center', flex: 1, gap: spacing.xs, justifyContent: 'center', padding: spacing.xs },
  missingName: { color: colors.paper, fontSize: 12, fontWeight: '700', textAlign: 'center' },
  ownership: {
    backgroundColor: colors.cardBackdrop,
    borderColor: colors.border,
    borderRadius: 6,
    borderWidth: 1,
    gap: spacing.xs,
    padding: spacing.md,
  },
  ownershipTitle: { color: colors.text, fontSize: 14, fontWeight: '800' },
  detailMeta: { color: colors.textMuted, fontSize: 13, lineHeight: 18 },
  detailPrice: { color: colors.brand, fontSize: 15, fontWeight: '800' },
});
