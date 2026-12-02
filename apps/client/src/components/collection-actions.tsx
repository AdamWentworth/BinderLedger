import { useMutation } from '@tanstack/react-query';
import { Check, X } from 'lucide-react-native';
import { type ReactNode, useState } from 'react';
import { Modal, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { SelectionMenu } from '@/components/selection-menu';
import { colors, spacing } from '@/constants/theme';
import { type CollectionEntry, type CollectionFolder, type MarketCondition, marketConditions } from '@/lib/api';

export function CollectionDialog({ title, onClose, children }: {
  title: string;
  onClose: () => void;
  children: ReactNode;
}) {
  return (
    <Modal animationType="fade" onRequestClose={onClose} transparent visible>
      <SafeAreaView style={styles.overlay}>
        <View accessibilityViewIsModal style={styles.dialog}>
          <View style={styles.dialogHeader}>
            <Text accessibilityRole="header" style={styles.title}>{title}</Text>
            <Pressable accessibilityLabel="Close" accessibilityRole="button" onPress={onClose} style={styles.close}>
              <X color={colors.text} size={21} />
            </Pressable>
          </View>
          <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
            {children}
          </ScrollView>
        </View>
      </SafeAreaView>
    </Modal>
  );
}

export function CollectionFolderNameEditor({ name, inline = false, onClose, onSave }: {
  name?: string;
  inline?: boolean;
  onClose: () => void;
  onSave: (name: string) => Promise<void>;
}) {
  const [draft, setDraft] = useState(name ?? '');
  const mutation = useMutation({ mutationFn: onSave, onSuccess: inline ? undefined : onClose });
  const title = name === undefined ? 'New folder' : 'Rename folder';
  const trimmed = draft.trim();
  const disabled = !trimmed || trimmed === name || mutation.isPending;
  const close = () => {
    if (!mutation.isPending) onClose();
  };
  const submit = () => {
    if (!disabled) mutation.mutate(trimmed);
  };

  const form = (
    <>
      <Text style={styles.label}>Folder name</Text>
      <TextInput
        accessibilityLabel="Folder name"
        autoFocus
        editable={!mutation.isPending}
        onChangeText={(value) => {
          mutation.reset();
          setDraft(value);
        }}
        onSubmitEditing={submit}
        placeholder="Name your folder"
        placeholderTextColor={colors.textMuted}
        returnKeyType="done"
        style={styles.input}
        value={draft}
      />
      <CollectionActionError error={mutation.error} />
      <CollectionActionButtons
        disabled={disabled}
        label={mutation.isPending ? 'Saving…' : name === undefined ? 'Create folder' : 'Save name'}
        onCancel={close}
        onSubmit={submit}
      />
    </>
  );
  return inline ? <View style={styles.form}>{form}</View>
    : <CollectionDialog title={title} onClose={close}>{form}</CollectionDialog>;
}

export function CollectionMoveForm({ entries, folders, onMove, onMoved, onCancel }: {
  entries: CollectionEntry[];
  folders: CollectionFolder[];
  onMove: (ids: number[], folderId: number) => Promise<void>;
  onMoved: (copies: number, folder: string) => void;
  onCancel: () => void;
}) {
  const [destinationID, setDestinationID] = useState('');
  const destinations = folders.filter((folder) => entries.some((entry) => entry.folder !== folder.name));
  const destination = destinations.find((folder) => String(folder.id) === destinationID);
  const selectedCopies = entries.reduce((sum, entry) => sum + entry.quantity, 0);
  const mutation = useMutation({
    mutationFn: async (folder: CollectionFolder) => {
      const moving = entries.filter((entry) => entry.folder !== folder.name);
      await onMove(moving.map((entry) => entry.id), folder.id);
      return { copies: moving.reduce((sum, entry) => sum + entry.quantity, 0), name: folder.name };
    },
    onSuccess: ({ copies, name }) => onMoved(copies, name),
  });

  return (
    <View style={styles.form}>
      <Text style={styles.label}>{selectedCopies.toLocaleString()} {selectedCopies === 1 ? 'card selected' : 'cards selected'}</Text>
      {destinations.length ? (
        <SelectionMenu
          accessibilityLabel="Destination folder"
          disabled={mutation.isPending}
          inline
          label="Destination folder"
          onChange={(value) => {
            mutation.reset();
            setDestinationID(value);
          }}
          options={destinations.map((folder) => ({ label: folder.name, value: String(folder.id) }))}
          placeholder="Choose a folder"
          value={destinationID || null}
        />
      ) : (
        <Text style={styles.hint}>Create another folder to move these cards.</Text>
      )}
      <CollectionActionError error={mutation.error} />
      <CollectionActionButtons
        disabled={!destination || mutation.isPending}
        label={mutation.isPending ? 'Moving…' : selectedCopies === 1 ? 'Move card' : 'Move cards'}
        onCancel={() => {
          if (!mutation.isPending) onCancel();
        }}
        onSubmit={() => {
          if (destination && !mutation.isPending) mutation.mutate(destination);
        }}
      />
    </View>
  );
}

export function CollectionConditionForm({ entry, onSave, onSaved, onCancel }: {
  entry: CollectionEntry;
  onSave: (id: number, condition: MarketCondition) => Promise<void>;
  onSaved: (condition: MarketCondition) => void;
  onCancel: () => void;
}) {
  const mutation = useMutation({
    mutationFn: (condition: MarketCondition) => onSave(entry.id, condition),
    onSuccess: (_, condition) => onSaved(condition),
  });
  return (
    <View style={styles.form}>
      <Text accessibilityRole="header" style={styles.title}>Change condition</Text>
      {marketConditions.map((condition) => {
        const selected = condition === entry.condition;
        return (
          <Pressable
            key={condition}
            accessibilityRole="button"
            accessibilityState={{ selected }}
            disabled={selected || mutation.isPending}
            onPress={() => mutation.mutate(condition)}
            style={[styles.choice, selected && styles.selectedChoice]}>
            <Text style={styles.label}>{condition}</Text>
            {selected ? <Check size={16} color={colors.brand} /> : null}
          </Pressable>
        );
      })}
      {mutation.isPending ? <Text accessibilityLiveRegion="polite" style={styles.hint}>Saving condition…</Text> : null}
      <CollectionActionError error={mutation.error} />
      <Pressable accessibilityRole="button" disabled={mutation.isPending} onPress={onCancel} style={styles.button}>
        <Text style={styles.label}>Cancel</Text>
      </Pressable>
    </View>
  );
}

function CollectionActionError({ error }: { error: Error | null }) {
  return error ? <Text accessibilityLiveRegion="polite" style={styles.error}>{error.message}</Text> : null;
}

function CollectionActionButtons({ disabled, label, onCancel, onSubmit }: {
  disabled: boolean;
  label: string;
  onCancel: () => void;
  onSubmit: () => void;
}) {
  return (
    <View style={styles.buttons}>
      <Pressable accessibilityRole="button" onPress={onCancel} style={[styles.button, styles.fill]}>
        <Text style={styles.label}>Cancel</Text>
      </Pressable>
      <Pressable
        accessibilityRole="button"
        disabled={disabled}
        onPress={onSubmit}
        style={[styles.button, styles.fill, styles.primary, disabled && styles.disabled]}>
        <Text style={styles.primaryText}>{label}</Text>
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  overlay: {
    alignItems: 'center', backgroundColor: colors.overlay, flex: 1,
    justifyContent: 'center', padding: spacing.md,
  },
  dialog: {
    backgroundColor: colors.surface, borderColor: colors.border, borderRadius: 10,
    borderWidth: 1, maxHeight: '90%', maxWidth: 480, width: '100%',
  },
  dialogHeader: {
    alignItems: 'center', borderBottomColor: colors.border, borderBottomWidth: 1,
    flexDirection: 'row', justifyContent: 'space-between', padding: spacing.md,
  },
  close: { alignItems: 'center', height: 44, justifyContent: 'center', width: 44 },
  title: { color: colors.text, flexShrink: 1, fontSize: 18, fontWeight: '800' },
  content: { gap: spacing.sm, padding: spacing.md },
  form: { gap: spacing.sm },
  label: { color: colors.text, fontSize: 14, fontWeight: '700' },
  hint: { color: colors.textMuted, fontSize: 13, lineHeight: 18 },
  input: {
    backgroundColor: colors.surfaceRaised, borderColor: colors.border, borderRadius: 6,
    borderWidth: 1, color: colors.text, minHeight: 44, paddingHorizontal: spacing.md,
  },
  buttons: { flexDirection: 'row', gap: spacing.sm },
  fill: { flex: 1 },
  button: {
    alignItems: 'center', backgroundColor: colors.surface, borderColor: colors.border, borderRadius: 6,
    borderWidth: 1, justifyContent: 'center', minHeight: 44, paddingHorizontal: spacing.sm,
  },
  primary: { backgroundColor: colors.brand, borderColor: colors.brand },
  primaryText: { color: colors.canvas, fontSize: 14, fontWeight: '800' },
  disabled: { opacity: 0.55 },
  choice: {
    alignItems: 'center', backgroundColor: colors.surface, borderColor: colors.border, borderRadius: 6,
    borderWidth: 1, flexDirection: 'row', justifyContent: 'space-between', minHeight: 44, paddingHorizontal: spacing.md,
  },
  selectedChoice: { borderColor: colors.brand },
  error: { color: colors.negative, fontSize: 13 },
});
