import { useMutation, useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { Pressable, StyleSheet, Text, TextInput, View } from 'react-native';

import { SelectionMenu } from '@/components/selection-menu';
import { colors, spacing } from '@/constants/theme';
import {
  type CollectionEntry,
  type CollectionEntryEdit,
  type CollectionFolder,
  type CollectionPrinting,
  getCollectionEntryPrintings,
  marketConditions,
} from '@/lib/api';

const conditionOptions = marketConditions.map((value) => ({ label: value, value }));

function printingKey(printing: CollectionPrinting) {
  return JSON.stringify([printing.edition, printing.finish, printing.language]);
}

export function CollectionEntryEditor({ entry, folders, onSave, onCancel, onSaved }: {
  entry: CollectionEntry;
  folders: CollectionFolder[];
  onSave: (edit: CollectionEntryEdit) => Promise<void>;
  onCancel: () => void;
  onSaved: () => void;
}) {
  const [folderId, setFolderId] = useState(String(folders.find((folder) => folder.name === entry.folder)?.id ?? ''));
  const [quantity, setQuantity] = useState(String(entry.quantity));
  const [condition, setCondition] = useState(entry.condition);
  const [grader, setGrader] = useState(entry.grader ?? '');
  const [grade, setGrade] = useState(entry.grade ?? '');
  const [purchaseAmount, setPurchaseAmount] = useState(entry.purchaseAmount ?? '');
  const [purchasedOn, setPurchasedOn] = useState(entry.purchasedOn ?? '');
  const [printing, setPrinting] = useState(() => printingKey(entry));
  const [validationError, setValidationError] = useState('');
  const printings = useQuery({
    queryKey: ['collection', 'printings', entry.id],
    queryFn: ({ signal }) => getCollectionEntryPrintings(entry.id, signal),
  });
  const save = useMutation({ mutationFn: onSave, onSuccess: onSaved });
  const folderOptions = folders.map((folder) => ({ label: folder.name, value: String(folder.id) }));
  const printingOptions = [...new Map([entry, ...(printings.data ?? [])]
    .map((option) => [printingKey(option), option])).values()];
  const error = validationError || save.error?.message;
  const gradingCompany = grader.trim().toUpperCase();
  const score = grade.trim();
  const hasGradingInput = Boolean(gradingCompany || score);

  function submit() {
    const copies = Number(quantity.trim());
    const cost = purchaseAmount.trim();
    const date = purchasedOn.trim();
    if (!folderId) {
      setValidationError('Choose a folder.');
      return;
    }
    if (Boolean(gradingCompany) !== Boolean(score)) {
      setValidationError('Enter both the grading company and grade.');
      return;
    }
    if (!/^\d+$/.test(quantity.trim()) || !Number.isSafeInteger(copies) || copies < 1 || copies > 2_147_483_647) {
      setValidationError('Enter a whole quantity of 1 or more.');
      return;
    }
    if (cost && !/^\d{1,10}(\.\d{1,2})?$/.test(cost)) {
      setValidationError('Enter a nonnegative purchase price with up to two decimal places.');
      return;
    }
    if (date && !/^\d{4}-\d{2}-\d{2}$/.test(date)) {
      setValidationError('Enter a purchase date in YYYY-MM-DD format.');
      return;
    }
    const selectedPrinting = printingOptions.find((option) => printingKey(option) === printing);
    setValidationError('');
    save.mutate({
      folderId: Number(folderId),
      quantity: copies,
      condition: hasGradingInput ? null : condition,
      ...(gradingCompany !== (entry.grader ?? '') || score !== (entry.grade ?? '')
        ? { grader: gradingCompany, grade: score }
        : {}),
      purchaseAmount: cost || null,
      purchasedOn: date || null,
      printing: printing !== printingKey(entry) && selectedPrinting ? {
        edition: selectedPrinting.edition,
        finish: selectedPrinting.finish,
        language: selectedPrinting.language,
      } : undefined,
    });
  }

  return (
    <View style={styles.form}>
      <SelectionMenu
        accessibilityLabel="Folder" disabled={save.isPending} inline label="Folder"
        onChange={setFolderId} options={folderOptions} value={folderId}
      />
      {hasGradingInput ? null : (
        <SelectionMenu
          accessibilityLabel="Condition" disabled={save.isPending} inline label="Condition"
          onChange={setCondition} options={conditionOptions} value={condition} placeholder="Choose condition"
        />
      )}
      <SelectionMenu
        accessibilityLabel="Printing" disabled={save.isPending || printingOptions.length < 2} inline label="Printing"
        onChange={setPrinting}
        options={printingOptions.map((option) => ({
          label: [option.edition, option.finish, option.language].filter(Boolean).join(' · '),
          value: printingKey(option),
        }))}
        value={printing}
      />
      {printings.isError ? <Text style={styles.hint}>Other catalog printings could not be loaded.</Text> : null}
      <View style={styles.fieldRow}>
        <EditField
          label="Grading company" value={grader} onChange={setGrader}
          disabled={save.isPending} placeholder="Optional" maxLength={24}
        />
        <EditField
          label="Grade" value={grade} onChange={setGrade}
          disabled={save.isPending} placeholder="Optional" maxLength={16}
        />
      </View>
      <View style={styles.fieldRow}>
        <EditField label="Quantity" value={quantity} onChange={setQuantity} disabled={save.isPending} inputMode="numeric" />
        <EditField
          label="Paid per card (USD)" value={purchaseAmount} onChange={setPurchaseAmount}
          disabled={save.isPending} inputMode="decimal" placeholder="Optional"
        />
      </View>
      <EditField
        label="Purchase date" value={purchasedOn} onChange={setPurchasedOn}
        disabled={save.isPending} placeholder="YYYY-MM-DD"
      />
      {error ? <Text accessibilityLiveRegion="polite" style={styles.error}>{error}</Text> : null}
      <View style={styles.fieldRow}>
        <Pressable accessibilityRole="button" disabled={save.isPending} onPress={onCancel} style={styles.button}>
          <Text style={styles.buttonText}>Cancel</Text>
        </Pressable>
        <Pressable accessibilityRole="button" disabled={save.isPending} onPress={submit} style={[styles.button, styles.save]}>
          <Text style={[styles.buttonText, styles.saveText]}>{save.isPending ? 'Saving…' : 'Save card'}</Text>
        </Pressable>
      </View>
    </View>
  );
}

function EditField({ label, value, onChange, disabled, inputMode, placeholder, maxLength }: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  disabled: boolean;
  inputMode?: 'numeric' | 'decimal';
  placeholder?: string;
  maxLength?: number;
}) {
  return (
    <View style={styles.field}>
      <Text style={styles.label}>{label}</Text>
      <TextInput
        accessibilityLabel={label}
        editable={!disabled}
        inputMode={inputMode}
        maxLength={maxLength}
        onChangeText={onChange}
        placeholder={placeholder}
        placeholderTextColor={colors.textMuted}
        style={styles.input}
        value={value}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  form: { gap: spacing.md },
  fieldRow: { flexDirection: 'row', gap: spacing.sm },
  field: { flex: 1, gap: spacing.xs, minWidth: 0 },
  label: { color: colors.textMuted, fontSize: 12, fontWeight: '700' },
  input: {
    backgroundColor: colors.surfaceRaised,
    borderColor: colors.border,
    borderRadius: 6,
    borderWidth: 1,
    color: colors.text,
    fontSize: 14,
    minHeight: 44,
    paddingHorizontal: 12,
  },
  button: {
    alignItems: 'center',
    backgroundColor: colors.surfaceRaised,
    borderColor: colors.border,
    borderRadius: 6,
    borderWidth: 1,
    flex: 1,
    justifyContent: 'center',
    minHeight: 44,
  },
  buttonText: { color: colors.text, fontWeight: '800' },
  save: { backgroundColor: colors.brand, borderColor: colors.brand },
  saveText: { color: colors.navigation },
  error: { color: colors.negative, fontSize: 13 },
  hint: { color: colors.textMuted, fontSize: 13 },
});
