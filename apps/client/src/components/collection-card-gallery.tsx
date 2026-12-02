import { Image } from 'expo-image';
import { ArrowLeft, ImageOff, ImagePlus, Layers, X } from 'lucide-react-native';
import { type ReactNode, useEffect, useMemo, useRef, useState } from 'react';
import { FlatList, Modal, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { OwnedCardDetailModal } from '@/components/card-detail-modal';
import { CollectionEntryEditor } from '@/components/collection-entry-editor';
import { EmptyState } from '@/components/empty-state';
import { SearchField } from '@/components/search-field';
import { SelectionMenu, type SelectionOption } from '@/components/selection-menu';
import { colors, contentMaxWidth, spacing } from '@/constants/theme';
import { type CollectionEntry, type CollectionEntryEdit, type CollectionFolder, formatCurrency, marketConditions, resolveImageURL } from '@/lib/api';
import { getCatalogItemWidth } from '@/lib/catalog-layout';

type CardSort = 'price' | 'name' | 'number';

const cardAspectRatio = 5 / 7;
const sortOptions: SelectionOption<CardSort>[] = [
  { label: 'Market price', value: 'price' },
  { label: 'Card name', value: 'name' },
  { label: 'Set and number', value: 'number' },
];
const conditionOptions = [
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

export function CollectionCardGallery({
  title, entries, folders, contentWidth, compact, onBack, onSave, coverEditor, renderCardAction,
}: {
  title: string;
  entries: CollectionEntry[];
  folders: CollectionFolder[];
  contentWidth: number;
  compact: boolean;
  onBack: () => void;
  onSave: (entryId: number, edit: CollectionEntryEdit) => Promise<void>;
  coverEditor?: ReactNode;
  renderCardAction?: (entry: CollectionEntry) => ReactNode;
}) {
  const [query, setQuery] = useState('');
  const [sort, setSort] = useState<CardSort>('price');
  const [condition, setCondition] = useState('');
  const [dialog, setDialog] = useState<number | 'cover' | null>(null);
  const [editing, setEditing] = useState(false);
  const [listWidth, setListWidth] = useState(0);
  const list = useRef<FlatList<CollectionEntry>>(null);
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

  function closeDialog() {
    setDialog(null);
    setEditing(false);
  }

  useEffect(() => {
    list.current?.scrollToOffset({ animated: false, offset: 0 });
  }, [condition, search, sort]);

  return (
    <SafeAreaView edges={['top']} style={styles.screen}>
      <View style={[styles.container, compact ? styles.compact : styles.wide]}>
        <View style={styles.header}>
          <Pressable accessibilityLabel="All folders" accessibilityRole="button" onPress={onBack} style={styles.iconButton}>
            <ArrowLeft color={colors.brand} size={22} />
          </Pressable>
          <View style={styles.heading}>
            <Text accessibilityRole="header" style={styles.title}>{title}</Text>
            <Text accessibilityLiveRegion="polite" style={styles.count}>
              {copies.toLocaleString()} {copies === 1 ? 'card' : 'cards'}
            </Text>
          </View>
          {coverEditor ? (
            <Pressable
              accessibilityLabel="Manage folder cover"
              accessibilityRole="button"
              onPress={() => setDialog('cover')}
              style={styles.iconButton}>
              <ImagePlus color={colors.brand} size={20} />
            </Pressable>
          ) : null}
        </View>
        <View style={styles.controls}>
          <View style={[styles.search, compact && styles.searchCompact]}>
            <SearchField onChangeText={setQuery} value={query} />
          </View>
          <View style={styles.selection}>
            <SelectionMenu accessibilityLabel="Sort cards" label="Sort" onChange={setSort} options={sortOptions} value={sort} />
          </View>
          <View style={styles.selection}>
            <SelectionMenu
              accessibilityLabel="Filter by condition"
              label="Condition"
              onChange={setCondition}
              options={conditionOptions}
              value={condition}
            />
          </View>
        </View>
        <FlatList
          key={columns}
          ref={list}
          data={visible}
          numColumns={columns}
          keyExtractor={(entry) => String(entry.id)}
          initialNumToRender={5}
          windowSize={5}
          getItemLayout={(_, index) => ({ length: rowHeight, offset: rowHeight * index, index })}
          columnWrapperStyle={styles.row}
          contentContainerStyle={styles.list}
          keyboardShouldPersistTaps="handled"
          onContentSizeChange={(width) => setListWidth(width)}
          renderItem={({ item }) => (
            <CollectionCardTile entry={item} width={tileWidth} onOpen={() => setDialog(item.id)} />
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
              {renderCardAction?.(selected)}
            </View>
          )}
        />
      ) : dialog === 'cover' ? (
        <CollectionDialog title="Folder cover" onClose={() => setDialog(null)}>
          {coverEditor}
        </CollectionDialog>
      ) : null}
    </SafeAreaView>
  );
}

function CollectionCardTile({ entry, width, onOpen }: {
  entry: CollectionEntry;
  width: number;
  onOpen: () => void;
}) {
  const price = formatCurrency(entry.unitPrice);
  const grading = entry.grader ? `${entry.grader} ${entry.grade}` : null;
  return (
    <Pressable
      accessibilityLabel={`${entry.cardName}, ${entry.setName}${entry.number ? `, ${entry.number}` : ''}${grading ? `, ${grading}` : ''}, ${entry.quantity} owned, ${entry.unitPrice === null ? 'price unavailable' : `${price} per card`}`}
      accessibilityRole="button"
      onPress={onOpen}
      style={({ pressed }) => [styles.cardTile, { width }, pressed && styles.cardPressed]}>
      <CollectionCardImage entry={entry} />
      {grading ? <Text numberOfLines={1} style={styles.gradeBadge}>{grading}</Text> : null}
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

function CollectionDialog({ title, onClose, children }: {
  title: string;
  onClose: () => void;
  children: ReactNode;
}) {
  return (
    <Modal animationType="fade" onRequestClose={onClose} transparent visible>
      <SafeAreaView style={styles.overlay}>
        <View accessibilityViewIsModal style={styles.dialog}>
          <View style={styles.dialogHeader}>
            <Text accessibilityRole="header" style={styles.dialogTitle}>{title}</Text>
            <Pressable accessibilityLabel="Close" accessibilityRole="button" onPress={onClose} style={styles.iconButton}>
              <X color={colors.text} size={21} />
            </Pressable>
          </View>
          <ScrollView contentContainerStyle={styles.dialogContent} keyboardShouldPersistTaps="handled">
            {children}
          </ScrollView>
        </View>
      </SafeAreaView>
    </Modal>
  );
}

const styles = StyleSheet.create({
  screen: { backgroundColor: colors.canvas, flex: 1 },
  container: { alignSelf: 'center', flex: 1, maxWidth: contentMaxWidth, width: '100%' },
  compact: { paddingHorizontal: spacing.md },
  wide: { paddingHorizontal: spacing.xl },
  header: { alignItems: 'center', flexDirection: 'row', gap: spacing.sm, paddingVertical: spacing.md },
  heading: { flex: 1, gap: spacing.xs, minWidth: 0 },
  title: { color: colors.text, fontSize: 24, fontWeight: '800' },
  count: { color: colors.textMuted, fontSize: 13, fontVariant: ['tabular-nums'] },
  iconButton: {
    alignItems: 'center', backgroundColor: colors.surface, borderColor: colors.border,
    borderRadius: 8, borderWidth: 1, height: 44, justifyContent: 'center', width: 44,
  },
  controls: { alignItems: 'center', flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm, paddingBottom: spacing.md },
  search: { flexGrow: 2, minWidth: 200 },
  searchCompact: { flexBasis: '100%' },
  selection: { flexBasis: 148, flexGrow: 1 },
  list: { paddingBottom: spacing.md },
  row: { gap: spacing.sm, marginBottom: spacing.sm },
  cardTile: {
    aspectRatio: cardAspectRatio, backgroundColor: colors.cardBackdrop, borderColor: colors.border,
    borderRadius: 7, borderWidth: 1, overflow: 'hidden',
  },
  cardPressed: { opacity: 0.82 },
  gradeBadge: {
    backgroundColor: colors.navigation,
    borderColor: colors.border,
    borderRadius: 4,
    borderWidth: 1,
    color: colors.paper,
    fontSize: 11,
    fontWeight: '800',
    left: 4,
    maxWidth: '90%',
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
  overlay: { alignItems: 'center', backgroundColor: colors.overlay, flex: 1, justifyContent: 'center', padding: spacing.md },
  dialog: {
    backgroundColor: colors.surface, borderColor: colors.border, borderRadius: 10, borderWidth: 1,
    maxHeight: '95%', maxWidth: 460, overflow: 'hidden', width: '100%',
  },
  dialogHeader: {
    alignItems: 'center', borderBottomColor: colors.border, borderBottomWidth: 1, flexDirection: 'row',
    gap: spacing.sm, justifyContent: 'space-between', paddingHorizontal: spacing.md, paddingVertical: spacing.sm,
  },
  dialogTitle: { color: colors.text, flexShrink: 1, fontSize: 20, fontWeight: '800' },
  dialogContent: { gap: spacing.sm, padding: spacing.md },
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
