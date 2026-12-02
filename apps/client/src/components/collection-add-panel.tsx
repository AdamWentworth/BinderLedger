import AsyncStorage from '@react-native-async-storage/async-storage';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from 'react-native';

import { CollectionFolderNameEditor } from '@/components/collection-actions';
import { CollectionEntryEditor } from '@/components/collection-entry-editor';
import { colors, spacing } from '@/constants/theme';
import { addCollectionEntry, createCollectionFolder, getCollection, type CollectionPrinting } from '@/lib/api';
import { collectionKey, refreshCollection } from '@/lib/collection-cache';

export type CollectionAddTarget = CollectionPrinting & { cardId: string; setId: string; setName: string };

const lastFolderKey = 'binderledger.collection.last-add-folder.v1';

export function CollectionAddPanel({ target, onCancel, onAdded }: {
  target: CollectionAddTarget;
  onCancel: () => void;
  onAdded: (message: string) => void;
}) {
  const client = useQueryClient();
  const collection = useQuery({ queryKey: collectionKey, queryFn: ({ signal }) => getCollection(signal) });
  const [preferredFolderId, setPreferredFolderId] = useState<number | null>();
  const lastRequest = useRef<{ payload: string; id: string }>(null);
  useEffect(() => {
    let active = true;
    void AsyncStorage.getItem(lastFolderKey).then((saved) => {
      if (active) setPreferredFolderId(saved ? Number(saved) : null);
    }).catch(() => {
      if (active) setPreferredFolderId(null);
    });
    return () => { active = false; };
  }, []);

  if (collection.isError && !collection.data) {
    return (
      <View style={styles.panel}>
        <Text accessibilityLiveRegion="polite" style={styles.error}>Your collection could not be loaded.</Text>
        <Pressable accessibilityRole="button" onPress={() => void collection.refetch()} style={styles.action}>
          <Text style={styles.actionText}>Try again</Text>
        </Pressable>
        <Pressable accessibilityRole="button" onPress={onCancel} style={styles.action}><Text style={styles.actionText}>Cancel</Text></Pressable>
      </View>
    );
  }
  if (!collection.data || preferredFolderId === undefined) {
    return <ActivityIndicator accessibilityLabel="Loading collection folders" color={colors.brand} style={styles.loading} />;
  }

  const { folders, entries } = collection.data;
  const printing = { edition: target.edition, finish: target.finish, language: target.language };
  const ownedFolders = new Map<string, number>();
  let copiesOwned = 0;
  for (const entry of entries) {
    if (entry.cardId !== target.cardId || entry.edition !== printing.edition
      || entry.finish !== printing.finish || entry.language !== printing.language) continue;
    ownedFolders.set(entry.folder, (ownedFolders.get(entry.folder) ?? 0) + entry.quantity);
    copiesOwned += entry.quantity;
  }
  const initialFolder = folders.find((folder) => folder.id === preferredFolderId) ?? (folders.length === 1 ? folders[0] : undefined);

  return (
    <View style={styles.panel}>
      <View style={styles.printing}>
        <Text style={styles.printingText}>{[printing.edition, printing.finish, printing.language].filter(Boolean).join(' · ')}</Text>
        <Text style={styles.ownedText}>{target.setName}</Text>
        <Text style={styles.ownedCount}>{copiesOwned.toLocaleString()} already owned</Text>
        {copiesOwned > 0 ? (
          <Text style={styles.ownedText}>
            {[...ownedFolders].map(([folder, count]) => `${folder} (${count.toLocaleString()})`).join(' · ')}
          </Text>
        ) : null}
      </View>
      {folders.length === 0 ? (
        <>
          <Text style={styles.ownedText}>Create a folder for this card.</Text>
          <CollectionFolderNameEditor
            inline
            onClose={onCancel}
            onSave={async (name) => {
              const folder = await createCollectionFolder(name);
              setPreferredFolderId(folder.id);
              await refreshCollection(client);
            }}
          />
        </>
      ) : (
        <CollectionEntryEditor
          target={printing}
          folders={folders}
          initialFolderId={initialFolder?.id}
          onCancel={onCancel}
          onSave={async (edit) => {
            const payload = { ...edit, cardId: target.cardId, setId: target.setId, printing };
            const signature = JSON.stringify(payload);
            if (lastRequest.current?.payload !== signature) {
              lastRequest.current = { payload: signature, id: newRequestID() };
            }
            await addCollectionEntry({ ...payload, requestId: lastRequest.current.id });
            void AsyncStorage.setItem(lastFolderKey, String(edit.folderId)).catch(() => undefined);
            await refreshCollection(client);
            const folder = folders.find(({ id }) => id === edit.folderId);
            const copies = edit.quantity.toLocaleString();
            onAdded(`Added ${copies} ${edit.quantity === 1 ? 'card' : 'cards'} to ${folder?.name ?? 'your collection'}.`);
          }}
        />
      )}
    </View>
  );
}

function newRequestID(): string {
  return globalThis.crypto?.randomUUID?.()
    ?? `${Date.now().toString(36)}-${Math.random().toString(36).slice(2).padEnd(12, '0')}-${Math.random().toString(36).slice(2).padEnd(12, '0')}`;
}

const styles = StyleSheet.create({
  panel: { gap: spacing.md },
  printing: {
    backgroundColor: colors.cardBackdrop, borderColor: colors.border, borderRadius: 8, borderWidth: 1,
    gap: spacing.xs, padding: spacing.md,
  },
  printingText: { color: colors.text, fontSize: 14, fontWeight: '800' },
  ownedCount: { color: colors.brand, fontSize: 13, fontWeight: '800' },
  ownedText: { color: colors.textMuted, fontSize: 13, lineHeight: 18 },
  loading: { padding: spacing.lg },
  action: { alignSelf: 'flex-start', justifyContent: 'center', minHeight: 44 },
  actionText: { color: colors.brand, fontSize: 14, fontWeight: '800' },
  error: { color: colors.negative, fontSize: 13 },
});
