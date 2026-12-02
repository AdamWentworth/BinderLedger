import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Image } from 'expo-image';
import { launchImageLibraryAsync, type ImagePickerAsset } from 'expo-image-picker';
import {
  Folder,
  Image as ImageIcon,
  ImagePlus,
  ListOrdered,
} from 'lucide-react-native';
import { useRef, useState } from 'react';
import { ActivityIndicator, Pressable, type ScrollView, StyleSheet, Text, View } from 'react-native';
import { GestureHandlerRootView } from 'react-native-gesture-handler';

import { CollectionCardGallery, matchesCollectionCard } from '@/components/collection-card-gallery';
import { CollectionFolderGrid, CollectionInventorySummary } from '@/components/collection-folder-grid';
import { EmptyState } from '@/components/empty-state';
import { Screen } from '@/components/screen';
import { SearchField } from '@/components/search-field';
import { colors, contentMaxWidth, getUsablePageWidth, spacing } from '@/constants/theme';
import { useHydratedWidth } from '@/hooks/use-hydrated-width';
import {
  getCollection,
  resolveImageURL,
  saveCollectionFolderOrder,
  setCollectionFolderCover,
  updateCollectionEntry,
  type CollectionEntry,
  type CollectionFolder,
} from '@/lib/api';
import { getCatalogItemWidth } from '@/lib/catalog-layout';
import { summarizeCollection } from '@/lib/collection-totals';

const collectionKey = ['collection'] as const;

export default function CollectionScreen() {
  const queryClient = useQueryClient();
  const windowWidth = useHydratedWidth();
  const pageWidth = getUsablePageWidth(windowWidth);
  const horizontalPadding = (windowWidth < 720 ? spacing.md : spacing.xl) * 2;
  const contentWidth = Math.max(0, Math.min(pageWidth - horizontalPadding, contentMaxWidth));
  const columns = contentWidth >= 760 ? 2 : 1;
  const tileWidth = getCatalogItemWidth(contentWidth, columns, spacing.md);
  const [query, setQuery] = useState('');
  const [view, setView] = useState<'folders' | 'all' | number>('folders');
  const [pickerError, setPickerError] = useState('');
  const [orderDraft, setOrderDraft] = useState<CollectionFolder[] | null>(null);
  const scrollRef = useRef<ScrollView>(null);
  const scrollOffset = useRef(0);

  const collection = useQuery({
    queryKey: collectionKey,
    queryFn: ({ signal }) => getCollection(signal),
  });
  const cover = useMutation({
    mutationFn: ({ id, source }: { id: number; source: ImagePickerAsset | number | null }) =>
      setCollectionFolderCover(id, source),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: collectionKey }),
  });

  const order = useMutation({
    mutationFn: saveCollectionFolderOrder,
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: collectionKey });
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
  const search = query.trim().toLocaleLowerCase();
  const visibleFolders = (orderDraft ?? folders).filter((item) =>
    item.name.toLocaleLowerCase().includes(search) ||
    entriesByFolder.get(item.name)?.some((entry) => matchesCollectionCard(entry, search)),
  );

  function openView(selection: typeof view) {
    setView(selection);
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

  if (view === 'all' || folder) {
    return (
      <CollectionCardGallery
        key={view}
        title={folder?.name ?? 'All my cards'}
        entries={owned}
        folders={folders}
        contentWidth={contentWidth}
        compact={windowWidth < 720}
        onBack={() => openView('folders')}
        onSave={async (id, edit) => {
          await updateCollectionEntry(id, edit);
          await queryClient.invalidateQueries({ queryKey: collectionKey, exact: true });
        }}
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
    );
  }

  return (
    <GestureHandlerRootView style={styles.gestureRoot}>
      <Screen
        title="My collection"
        subtitle={orderDraft ? 'Drag folders into place, then save your order.' : undefined}
        condensed
        scrollRef={scrollRef}
        onScroll={({ nativeEvent }) => { scrollOffset.current = nativeEvent.contentOffset.y; }}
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
                <View style={styles.search}>
                  <SearchField
                    onChangeText={setQuery}
                    placeholder="Search folders or cards"
                    value={query}
                  />
                </View>
                {folders.length > 1 ? (
                  <Pressable
                    accessibilityRole="button"
                    onPress={() => {
                      setQuery('');
                      order.reset();
                      setOrderDraft(folders);
                    }}
                    style={styles.action}>
                    <ListOrdered color={colors.brand} size={16} />
                    <Text style={styles.actionText}>Reorder folders</Text>
                  </Pressable>
                ) : null}
              </>
            )}
          </View>
        }>
        {collection.isPending ? (
          <ActivityIndicator accessibilityLabel="Loading your collection" color={colors.brand} size="large" />
        ) : collection.isError ? (
          <EmptyState message="The collection API could not be reached." title="Collection unavailable" />
        ) : folders.length === 0 && entries.length === 0 ? (
          <EmptyState message="Folders from your collection import will appear here." title="Your collection is empty" />
        ) : (
          <>
            <CollectionInventorySummary
              totals={summarizeCollection(entries)}
              folderCount={folders.length}
              onOpen={orderDraft ? undefined : () => openView('all')}
            />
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
});
