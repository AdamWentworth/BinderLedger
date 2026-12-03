import AsyncStorage from '@react-native-async-storage/async-storage';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Image } from 'expo-image';
import { launchImageLibraryAsync, type ImagePickerAsset } from 'expo-image-picker';
import { router, useLocalSearchParams } from 'expo-router';
import {
  Folder,
  FolderPlus,
  Image as ImageIcon,
  ImagePlus,
  ListOrdered,
  TrendingUp,
} from 'lucide-react-native';
import { useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Pressable, type ScrollView, StyleSheet, Text, View } from 'react-native';
import { GestureHandlerRootView } from 'react-native-gesture-handler';

import { CollectionFolderNameEditor } from '@/components/collection-actions';
import {
  CollectionCardGallery,
  type CollectionGalleryFilters,
  matchesCollectionCard,
  normalizeCollectionGalleryFilters,
} from '@/components/collection-card-gallery';
import { CollectionFolderGrid, CollectionInventorySummary } from '@/components/collection-folder-grid';
import { CollectionValueChange, CollectionValueFigures, CollectionValueRange } from '@/components/collection-value-change';
import { EmptyState } from '@/components/empty-state';
import { Screen } from '@/components/screen';
import { SearchField } from '@/components/search-field';
import { colors, contentMaxWidth, getUsablePageWidth, spacing } from '@/constants/theme';
import { useHydratedWidth } from '@/hooks/use-hydrated-width';
import {
  createCollectionFolder,
  getCollection,
  getCollectionValueMovements,
  moveCollectionEntries,
  renameCollectionFolder,
  resolveImageURL,
  saveCollectionFolderOrder,
  setCollectionEntryCondition,
  setCollectionFolderCover,
  updateCollectionEntry,
  type CollectionEntry,
  type CollectionFolder,
  type OwnedMarketPeriod,
} from '@/lib/api';
import { getCatalogItemWidth } from '@/lib/catalog-layout';
import { collectionKey, refreshCollection } from '@/lib/collection-cache';
import { summarizeCollection } from '@/lib/collection-totals';

const galleryStorageKey = 'binderledger.collection.gallery-filters.v1';
type CollectionView = 'folders' | 'all' | number;

export default function CollectionScreen() {
  const queryClient = useQueryClient();
  const windowWidth = useHydratedWidth();
  const pageWidth = getUsablePageWidth(windowWidth);
  const horizontalPadding = (windowWidth < 720 ? spacing.md : spacing.xl) * 2;
  const contentWidth = Math.max(0, Math.min(pageWidth - horizontalPadding, contentMaxWidth));
  const columns = contentWidth >= 760 ? 2 : 1;
  const tileWidth = getCatalogItemWidth(contentWidth, columns, spacing.md);
  const [query, setQuery] = useState('');
  const { folder: folderParam } = useLocalSearchParams<{ folder?: string }>();
  const folderID = Number(folderParam);
  const view: CollectionView = folderParam === 'all' ? 'all'
    : Number.isSafeInteger(folderID) && folderID > 0 ? folderID : 'folders';
  const [galleryFilters, setGalleryFilters] = useState<Record<string, CollectionGalleryFilters>>({});
  const [expandedGalleryValues, setExpandedGalleryValues] = useState<Partial<Record<CollectionView, boolean>>>({});
  const [filtersRestored, setFiltersRestored] = useState(false);
  const galleryOffsets = useRef<Record<string, number>>({});
  const [folderNameEdit, setFolderNameEdit] = useState<CollectionFolder | 'new' | null>(null);
  const [pickerError, setPickerError] = useState('');
  const [orderDraft, setOrderDraft] = useState<CollectionFolder[] | null>(null);
  const [valuePeriod, setValuePeriod] = useState<OwnedMarketPeriod>('1m');
  const scrollRef = useRef<ScrollView>(null);
  const scrollOffset = useRef(0);
  const resumeFolderOffset = useRef(0);

  useEffect(() => {
    let active = true;
    void AsyncStorage.getItem(galleryStorageKey).then((saved) => {
      const restored = saved ? JSON.parse(saved) : null;
      if (active && restored && typeof restored === 'object' && !Array.isArray(restored)) {
        setGalleryFilters((current) => ({ ...restored, ...current }));
      }
    }).catch(() => undefined).finally(() => {
      if (active) setFiltersRestored(true);
    });
    return () => { active = false; };
  }, []);

  useEffect(() => {
    if (filtersRestored) {
      void AsyncStorage.setItem(galleryStorageKey, JSON.stringify(galleryFilters)).catch(() => undefined);
    }
  }, [filtersRestored, galleryFilters]);

  const collection = useQuery({
    queryKey: collectionKey,
    queryFn: ({ signal }) => getCollection(signal),
  });
  const valueMovements = useQuery({
    queryKey: [...collectionKey, 'value-movements', valuePeriod],
    queryFn: ({ signal }) => getCollectionValueMovements(valuePeriod, signal),
    enabled: collection.isSuccess && (collection.data.entries.length > 0 || collection.data.folders.length > 0),
  });
  const cover = useMutation({
    mutationFn: ({ id, source }: { id: number; source: ImagePickerAsset | number | null }) =>
      setCollectionFolderCover(id, source),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: collectionKey, exact: true }),
  });

  const order = useMutation({
    mutationFn: saveCollectionFolderOrder,
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: collectionKey, exact: true });
      setOrderDraft(null);
    },
  });

  const folders = collection.data?.folders ?? [];
  const entries = collection.data?.entries ?? [];
  const entriesByFolder = new Map<string, CollectionEntry[]>();
  for (const entry of entries) {
    const owned = entriesByFolder.get(entry.folder);
    if (owned) {
      owned.push(entry);
    } else {
      entriesByFolder.set(entry.folder, [entry]);
    }
  }

  const folder = folders.find((item) => item.id === view);
  const owned = folder ? (entriesByFolder.get(folder.name) ?? []) : entries;
  const valueReport = valueMovements.data;
  const scopedValue = folder ? valueReport?.folders[folder.id] : valueReport?.all;
  const valueState = valueMovements.isPending ? 'loading' : valueMovements.isError ? 'error' : 'ready';
  const valueRange = {
    period: valuePeriod,
    onChange: setValuePeriod,
    asOf: valueReport?.asOf,
    loading: valueMovements.isPending,
    error: valueMovements.isError,
  };
  const search = query.trim().toLocaleLowerCase();
  const visibleFolders = (orderDraft ?? folders).filter((item) =>
    item.name.toLocaleLowerCase().includes(search) ||
    entriesByFolder.get(item.name)?.some((entry) => matchesCollectionCard(entry, search)),
  );

  function openView(selection: CollectionView) {
    if (selection !== 'folders' && view === 'folders') {
      resumeFolderOffset.current = scrollOffset.current;
      const target = folders.find(({ id }) => id === selection);
      const carrySearch = search && (selection === 'all'
        || (target && entriesByFolder.get(target.name)?.some((entry) => matchesCollectionCard(entry, search))));
      if (carrySearch) {
        const pendingFilters = normalizeCollectionGalleryFilters(galleryFilters[selection]);
        if (pendingFilters.query !== query.trim()) {
          galleryOffsets.current[selection] = 0;
          setGalleryFilters((current) => ({
            ...current,
            [selection]: { ...pendingFilters, query: query.trim() },
          }));
        }
      }
    }
    router.setParams({ folder: selection === 'folders' ? undefined : String(selection) });
    setPickerError('');
    cover.reset();
  }

  async function pickCover(id: number) {
    setPickerError('');
    cover.reset();
    try {
      const result = await launchImageLibraryAsync({
        mediaTypes: ['images'],
        allowsEditing: false,
        exif: false,
        quality: 0.85,
      });
      if (!result.canceled) cover.mutate({ id, source: result.assets[0] });
    } catch (error) {
      setPickerError(error instanceof Error ? error.message : 'The cover image could not be selected.');
    }
  }

  function moveFolder(id: number, destination: number) {
    order.reset();
    setOrderDraft((current) => {
      const next = [...(current ?? folders)];
      const index = next.findIndex((item) => item.id === id);
      if (index < 0 || index === destination) return current;
      const [moved] = next.splice(index, 1);
      next.splice(destination, 0, moved);
      return next;
    });
  }
  const orderChanged = orderDraft?.some((item, index) => item.id !== folders[index]?.id);

  const coverError = pickerError || cover.error?.message;
  const coverFeedback = cover.isPending ? (
    <Text accessibilityLiveRegion="polite" style={styles.meta}>Saving cover…</Text>
  ) : coverError ? <Text accessibilityLiveRegion="polite" style={styles.error}>{coverError}</Text> : null;

  const reloadCollection = () => refreshCollection(queryClient);
  const folderNameDialog = folderNameEdit ? (
    <CollectionFolderNameEditor
      key={folderNameEdit === 'new' ? 'new' : folderNameEdit.id}
      name={folderNameEdit === 'new' ? undefined : folderNameEdit.name}
      onClose={() => setFolderNameEdit(null)}
      onSave={async (name) => {
        if (folderNameEdit === 'new') {
          const created = await createCollectionFolder(name);
          await reloadCollection();
          setQuery('');
          openView(created.id);
        } else {
          await renameCollectionFolder(folderNameEdit.id, name);
          await reloadCollection();
        }
      }}
    />
  ) : null;

  if (collection.data && filtersRestored && (view === 'all' || folder)) {
    const totals = summarizeCollection(owned);
    return (
      <>
        <CollectionCardGallery
          key={view}
          title={folder?.name ?? 'All my cards'}
          entries={owned}
          folders={folders}
          contentWidth={contentWidth}
          compact={windowWidth < 720}
          filters={normalizeCollectionGalleryFilters(galleryFilters[view])}
          onFiltersChange={(filters) => setGalleryFilters((current) => ({ ...current, [view]: filters }))}
          getScrollOffset={() => galleryOffsets.current[view] ?? 0}
          onScrollOffset={(offset) => { galleryOffsets.current[view] = offset; }}
          onBack={() => openView('folders')}
          valuation={{
            marketValue: totals.value,
            expanded: expandedGalleryValues[view] ?? false,
            onToggle: () => setExpandedGalleryValues((current) => ({ ...current, [view]: !current[view] })),
            details: (
              <>
                <CollectionValueFigures totals={totals} inset />
                <CollectionValueRange {...valueRange} carriedForwardCopies={scopedValue?.carriedForwardCopies}>
                  <CollectionValueChange detailed period={valuePeriod} copies={totals.copies} movement={scopedValue} state={valueState} />
                </CollectionValueRange>
              </>
            ),
          }}
          onSave={async (id, edit) => {
            await updateCollectionEntry(id, edit);
            await reloadCollection();
          }}
          onMove={async (ids, targetID) => {
            await moveCollectionEntries(ids, targetID);
            await reloadCollection();
          }}
          onSetCondition={async (id, condition) => {
            await setCollectionEntryCondition(id, condition);
            await reloadCollection();
          }}
          onRename={folder ? () => setFolderNameEdit(folder) : undefined}
          coverEditor={folder ? (
            <>
              <View style={styles.coverPreview}>
                <FolderCover folder={folder} entries={owned} />
              </View>
              <View style={styles.coverActions}>
                <Pressable
                  accessibilityRole="button"
                  disabled={cover.isPending}
                  onPress={() => void pickCover(folder.id)}
                  style={[styles.action, cover.isPending && styles.disabled]}>
                  <ImagePlus color={colors.brand} size={16} />
                  <Text style={styles.actionText}>{folder.coverUrl ? 'Change cover' : 'Upload cover'}</Text>
                </Pressable>
                {folder.coverUrl || folder.coverEntryId ? (
                  <Pressable
                    accessibilityRole="button"
                    disabled={cover.isPending}
                    onPress={() => {
                      setPickerError('');
                      cover.mutate({ id: folder.id, source: null });
                    }}
                    style={[styles.action, cover.isPending && styles.disabled]}>
                    <Text style={styles.actionText}>Remove cover</Text>
                  </Pressable>
                ) : null}
              </View>
              <Text style={styles.meta}>Upload a JPEG or PNG up to 5 MB, or open a card to use its artwork.</Text>
              {coverFeedback}
            </>
          ) : undefined}
          renderCardAction={folder ? (entry) => (
            <>
              {folder.coverEntryId === entry.id ? (
                <Text style={styles.coverSelected}>Folder cover</Text>
              ) : entry.imageUrl || entry.artworkUrl ? (
                <Pressable
                  accessibilityRole="button"
                  disabled={cover.isPending}
                  onPress={() => {
                    setPickerError('');
                    cover.mutate({ id: folder.id, source: entry.id });
                  }}
                  style={[styles.action, cover.isPending && styles.disabled]}>
                  <ImageIcon color={colors.brand} size={16} />
                  <Text style={styles.actionText}>Use as folder cover</Text>
                </Pressable>
              ) : null}
              {coverFeedback}
            </>
          ) : undefined}
        />
        {folderNameDialog}
      </>
    );
  }

  return (
    <GestureHandlerRootView style={styles.gestureRoot}>
      <Screen
        title="My collection"
        subtitle={orderDraft ? 'Drag folders by their top-right handles, then save your order.' : undefined}
        condensed
        scrollRef={scrollRef}
        onScroll={({ nativeEvent }) => { scrollOffset.current = nativeEvent.contentOffset.y; }}
        onContentSizeChange={(_width, height) => {
          if (!height || resumeFolderOffset.current <= 0) return;
          const offset = resumeFolderOffset.current;
          resumeFolderOffset.current = 0;
          scrollRef.current?.scrollTo({ animated: false, y: offset });
        }}
        toolbar={
          <View style={styles.filters}>
            {orderDraft ? (
              <>
                <Pressable
                  accessibilityRole="button"
                  disabled={order.isPending}
                  onPress={() => setOrderDraft(null)}
                  style={[styles.action, order.isPending && styles.disabled]}>
                  <Text style={styles.actionText}>Cancel</Text>
                </Pressable>
                <Pressable
                  accessibilityRole="button"
                  disabled={!orderChanged || order.isPending}
                  onPress={() => order.mutate(orderDraft.map((item) => item.id))}
                  style={[styles.action, (!orderChanged || order.isPending) && styles.disabled]}>
                  <Text style={styles.actionText}>{order.isPending ? 'Saving…' : 'Save order'}</Text>
                </Pressable>
              </>
            ) : (
              <>
                <View style={[styles.search, windowWidth < 720 && styles.searchCompact]}>
                  <SearchField
                    onChangeText={setQuery}
                    placeholder="Search folders or cards"
                    value={query}
                  />
                </View>
                {collection.isSuccess ? (
                  <Pressable
                    accessibilityRole="button"
                    onPress={() => setFolderNameEdit('new')}
                    style={[styles.action, windowWidth < 720 && styles.compactAction, styles.primaryAction]}>
                    <FolderPlus color={colors.canvas} size={17} />
                    <Text style={styles.primaryActionText}>New folder</Text>
                  </Pressable>
                ) : null}
                {folders.length > 1 ? (
                  <Pressable
                    accessibilityRole="button"
                    onPress={() => {
                      setQuery('');
                      order.reset();
                      setOrderDraft(folders);
                    }}
                    style={[styles.action, windowWidth < 720 && styles.compactAction]}>
                    <ListOrdered color={colors.brand} size={16} />
                    <Text style={styles.actionText}>Reorder folders</Text>
                  </Pressable>
                ) : null}
              </>
            )}
          </View>
        }>
        {collection.isPending || !filtersRestored ? (
          <ActivityIndicator accessibilityLabel="Loading your collection" color={colors.brand} size="large" />
        ) : collection.isError ? (
          <EmptyState message="The collection API could not be reached." title="Collection unavailable" />
        ) : folders.length === 0 && entries.length === 0 ? (
          <EmptyState message="Create a folder to start organizing your cards." title="Your collection is empty" />
        ) : (
          <>
            {!orderDraft ? <CollectionValueRange {...valueRange} carriedForwardCopies={valueReport?.all.carriedForwardCopies} /> : null}
            <CollectionInventorySummary
              totals={summarizeCollection(entries)}
              folderCount={folders.length}
              onOpen={orderDraft ? undefined : () => openView('all')}
              movement={orderDraft ? undefined : { period: valuePeriod, movement: valueReport?.all, state: valueState }}
            />
            {entries.length > 0 && !orderDraft ? (
              <Pressable
                accessibilityRole="button"
                onPress={() => router.navigate({ pathname: '/market', params: { scope: 'owned', view: 'browse' } })}
                style={[styles.action, styles.moverShortcut]}>
                <TrendingUp color={colors.brand} size={17} />
                <Text style={styles.actionText}>My price movers</Text>
              </Pressable>
            ) : null}
            {order.error ? (
              <Text accessibilityLiveRegion="polite" style={styles.error}>{order.error.message}</Text>
            ) : null}
            {visibleFolders.length === 0 ? (
              <EmptyState message="Search for another folder or card." title="No matching folders" />
            ) : (
              <CollectionFolderGrid
                folders={visibleFolders.map((item) => {
                  const cards = entriesByFolder.get(item.name) ?? [];
                  return {
                    id: item.id,
                    name: item.name,
                    totals: summarizeCollection(cards),
                    cover: <FolderCover folder={item} entries={cards} banner />,
                    movement: orderDraft ? undefined : { period: valuePeriod, movement: valueReport?.folders[item.id], state: valueState },
                  };
                })}
                columns={columns}
                tileWidth={tileWidth}
                dragEnabled={!search && folders.length > 1 && !order.isPending}
                editing={orderDraft !== null}
                scrollRef={scrollRef}
                scrollOffset={scrollOffset}
                onMove={moveFolder}
                onOpen={openView}
              />
            )}
          </>
        )}
      </Screen>
      {folderNameDialog}
    </GestureHandlerRootView>
  );
}

function FolderCover({ folder, entries, banner = false }: {
  folder: CollectionFolder;
  entries: CollectionEntry[];
  banner?: boolean;
}) {
  const nominated = entries.find((entry) => entry.id === folder.coverEntryId);
  const fallback = entries.find((entry) => entry.imageUrl || entry.artworkUrl);
  const image = resolveImageURL(nominated
    ? nominated.imageUrl ?? nominated.artworkUrl
    : folder.coverUrl ?? fallback?.imageUrl ?? fallback?.artworkUrl ?? null);
  const artworkCard = nominated ?? (banner && !folder.coverUrl ? fallback : undefined);
  return (
    <View style={[styles.folderArt, banner ? StyleSheet.absoluteFill : styles.detailArt]}>
      {image && artworkCard ? (
        <CardArtwork key={image} uri={image} name={artworkCard.cardName} />
      ) : image ? (
        <Image
          accessibilityLabel={`Cover for ${folder.name}`}
          contentFit={folder.coverUrl ? 'cover' : 'contain'}
          source={image}
          style={folder.coverUrl ? styles.image : styles.defaultCover}
        />
      ) : (
        <Folder color={colors.brand} size={36} strokeWidth={1.4} />
      )}
    </View>
  );
}

function CardArtwork({ uri, name }: { uri: string; name: string }) {
  const [frame, setFrame] = useState({ width: 0, height: 0 });
  const [ratio, setRatio] = useState(5 / 7);
  // The illustration window on the standard Pokémon card sits above the rules text.
  const width = Math.max(frame.width / 0.76, (frame.height / 0.34) * ratio);
  const height = width / ratio;

  return (
    <View
      style={StyleSheet.absoluteFill}
      onLayout={({ nativeEvent }) => {
        const { width, height } = nativeEvent.layout;
        setFrame({ width, height });
      }}>
      {width > 0 ? (
        <Image
          accessibilityLabel={`Artwork from ${name}`}
          contentFit="fill"
          source={uri}
          onLoad={({ source }) => {
            if (source.width > 0 && source.height > 0) setRatio(source.width / source.height);
          }}
          style={{
            position: 'absolute', width, height,
            left: (frame.width - width) / 2,
            top: frame.height / 2 - height * 0.322,
          }}
        />
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  filters: {
    alignItems: 'center',
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: spacing.sm,
  },
  search: {
    flexGrow: 1,
    minWidth: 176,
  },
  searchCompact: { flexBasis: '100%' },
  gestureRoot: {
    flex: 1,
  },
  folderArt: {
    alignItems: 'center',
    backgroundColor: colors.cardBackdrop,
    justifyContent: 'center',
    overflow: 'hidden',
    width: '100%',
  },
  detailArt: {
    aspectRatio: 1.8,
  },
  defaultCover: {
    height: '84%',
    width: '84%',
  },
  coverPreview: {
    borderRadius: 6,
    overflow: 'hidden',
  },
  coverActions: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: spacing.sm,
  },
  disabled: {
    opacity: 0.55,
  },
  error: {
    color: colors.negative,
    fontSize: 13,
  },
  image: {
    height: '100%',
    width: '100%',
  },
  meta: {
    color: colors.textMuted,
    fontSize: 12,
    lineHeight: 16,
  },
  coverSelected: {
    color: colors.positive,
    fontSize: 12,
    fontWeight: '700',
    paddingVertical: spacing.sm,
  },
  action: {
    alignItems: 'center',
    backgroundColor: colors.surface,
    borderColor: colors.border,
    borderRadius: 6,
    borderWidth: 1,
    flexDirection: 'row',
    gap: spacing.sm,
    justifyContent: 'center',
    minHeight: 44,
    paddingHorizontal: spacing.md,
  },
  actionText: {
    color: colors.text,
    fontWeight: '700',
  },
  primaryAction: { backgroundColor: colors.brand, borderColor: colors.brand },
  primaryActionText: { color: colors.canvas, fontWeight: '800' },
  compactAction: { paddingHorizontal: 10 },
  moverShortcut: { alignSelf: 'flex-start', marginBottom: spacing.md },
});
