import { parseSplit, type SplitDraft } from '@/domain/allocations';
import { matchingPurchase, recentPurchases } from '@/domain/quick-entry';
import { useMemo, useState } from 'react';
import {
  Keyboard,
  KeyboardAvoidingView,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  TextInput,
  View,
} from 'react-native';

import { PennyBadge, Pill, PillButton, SpeechBubble, ToggleChip } from '@/components/penny-ui';
import { ThemedText } from '@/components/themed-text';
import { Radius, Spacing } from '@/constants/theme';
import type { Category, Subcategory, Transaction } from '@/domain/finance';
import { validDay } from '@/domain/daily-plan';
import { categorizationService } from '@/services';
import type { CategorizationSuggestion } from '@/services/contracts';
import type { StoredTransaction } from '@/services/finance-store';
import { useTheme } from '@/hooks/use-theme';

export type CategoryWithSubcategories = Category & { subcategories: Subcategory[] };

export function formatTransactionMoney(value: number) {
  return value.toLocaleString('en-US', { style: 'currency', currency: 'USD' });
}

function dayLabel(date: string) {
  return new Date(`${date}T12:00:00`).toLocaleDateString('en-US', {
    weekday: 'short',
    month: 'short',
    day: 'numeric',
  });
}

function getErrorMessage(error: unknown) {
  return error instanceof Error ? error.message : "Can't load transactions right now.";
}

const confidenceDisplay: Record<
  Transaction['categoryConfidence'],
  { label: string; tone: 'good' | 'info' | 'muted' }
> = {
  high: { label: 'High confidence', tone: 'good' },
  medium: { label: 'Medium confidence', tone: 'info' },
  low: { label: 'Low confidence', tone: 'muted' },
  none: { label: 'New merchant', tone: 'muted' },
};

export type TransactionEditorDraft = {
  split?: SplitDraft;
  reimbursement?: boolean;
  mode: 'manual' | 'feed';
  title: string;
  id?: string;
  sourceId?: string;
  subcategory?: string | null;
  date: string;
  merchantName: string;
  category: string;
  amount: string;
  kind: 'expense' | 'income' | 'transfer';
};

export type CategoryOption = {
  category: string;
  subcategories: string[];
};

type SimilarCandidate = {
  transaction: StoredTransaction;
  score: number;
};

export type SimilarReviewState = {
  base: StoredTransaction;
  category: string;
  subcategory: string | null;
  candidates: SimilarCandidate[];
} | null;

export function ReviewModal({
  visible,
  onClose,
  transactions,
  categories,
  suggestions,
  sortedCount,
  onResolved,
  onSkip,
  onError,
}: {
  visible: boolean;
  onClose: () => void;
  transactions: Transaction[];
  categories: CategoryWithSubcategories[];
  suggestions: Record<string, CategorizationSuggestion>;
  sortedCount: number;
  onResolved: (transactionId: string) => void;
  onSkip: (transactionId: string) => void;
  onError: (message: string) => void;
}) {
  const theme = useTheme();
  const current = transactions[0] ?? null;
  const total = transactions.length + sortedCount;

  return (
    <Modal visible={visible} transparent animationType="fade" onRequestClose={onClose}>
      <View style={styles.modalOverlay}>
        <View
          style={[
            styles.reviewSheet,
            { backgroundColor: theme.backgroundElement, borderColor: theme.borderStrong },
          ]}>
          <View style={styles.reviewHeader}>
            <ThemedText type="smallBold" themeColor="textSecondary">
              {current ? `Reviewing ${sortedCount + 1} of ${total}` : 'All sorted'}
            </ThemedText>
            <Pressable onPress={onClose} hitSlop={10}>
              <ThemedText type="smallBold" themeColor="textSecondary" style={styles.closeGlyph}>
                ✕
              </ThemedText>
            </Pressable>
          </View>

          {current ? (
            // Keyed by transaction so each card starts fresh from Penny's suggestion.
            <ReviewCard
              key={current.id}
              transaction={current}
              suggestion={suggestions[current.id]}
              categories={categories}
              canSkip={transactions.length > 1}
              onSkip={() => onSkip(current.id)}
              onResolved={() => onResolved(current.id)}
              onError={onError}
            />
          ) : (
            <>
              <View style={styles.doneBody}>
                <PennyBadge expression="celebrating" animated={false} />
                <ThemedText type="section" style={styles.doneTitle}>
                  Every transaction sorted
                </ThemedText>
                <ThemedText type="small" themeColor="textSecondary" style={styles.doneTitle}>
                  {sortedCount} reviewed this session. Penny remembers your corrections.
                </ThemedText>
              </View>
              <View style={styles.reviewControls}>
                <PillButton tone="primary" onPress={onClose}>
                  Done
                </PillButton>
              </View>
            </>
          )}
        </View>
      </View>
    </Modal>
  );
}

function ReviewCard({
  transaction,
  suggestion,
  categories,
  canSkip,
  onSkip,
  onResolved,
  onError,
}: {
  transaction: Transaction;
  suggestion: CategorizationSuggestion | undefined;
  categories: CategoryWithSubcategories[];
  canSkip: boolean;
  onSkip: () => void;
  onResolved: () => void;
  onError: (message: string) => void;
}) {
  const theme = useTheme();
  const [selectedCategoryId, setSelectedCategoryId] = useState<string | null>(
    suggestion?.categoryId ?? null
  );
  const [selectedSubcategoryId, setSelectedSubcategoryId] = useState<string | null>(
    suggestion?.subcategoryId ?? null
  );
  const [rememberMerchant, setRememberMerchant] = useState(true);
  const [saving, setSaving] = useState(false);

  const current = transaction;
  const selectedCategory =
    categories.find((category) => category.id === selectedCategoryId) ?? null;
  const confidence = confidenceDisplay[suggestion?.confidence ?? 'none'];

  const approve = async () => {
    if (!selectedCategoryId) return;
    setSaving(true);

    try {
      if (
        suggestion &&
        suggestion.categoryId === selectedCategoryId &&
        suggestion.subcategoryId === selectedSubcategoryId
      ) {
        await categorizationService.confirmCategory({
          ...suggestion,
          confidence: suggestion.confidence === 'none' ? 'medium' : suggestion.confidence,
        });
      } else {
        await categorizationService.overrideCategory({
          transactionId: current.id,
          categoryId: selectedCategoryId,
          subcategoryId: selectedSubcategoryId,
          rememberMerchant,
        });
      }
      onResolved();
    } catch (saveError) {
      onError(getErrorMessage(saveError));
    } finally {
      setSaving(false);
    }
  };

  return (
    <>
      <ScrollView style={styles.reviewScroll} showsVerticalScrollIndicator={false}>
        <View style={styles.reviewBody}>
          <View style={styles.reviewTop}>
            <View style={styles.reviewCopy}>
              <ThemedText type="small" themeColor="textSecondary" numberOfLines={1}>
                {dayLabel(current.date)}
              </ThemedText>
              <ThemedText type="section" numberOfLines={2}>
                {current.merchantName}
              </ThemedText>
              <ThemedText type="small" themeColor="textSecondary" numberOfLines={1}>
                {current.originalDescription}
              </ThemedText>
            </View>
            <ThemedText type="money" style={styles.reviewAmount}>
              {formatTransactionMoney(current.amount)}
            </ThemedText>
          </View>

          <View style={[styles.guessBox, { backgroundColor: theme.backgroundSelected }]}>
            <View style={styles.guessTop}>
              <ThemedText type="small" themeColor="textSecondary">
                Penny&apos;s guess
              </ThemedText>
              <Pill label={confidence.label} tone={confidence.tone} />
            </View>
            <ThemedText type="smallBold" numberOfLines={2}>
              {selectedCategory
                ? `${selectedCategory.name}${
                    selectedCategory.subcategories.find(
                      (entry) => entry.id === selectedSubcategoryId
                    )?.name
                      ? ` › ${
                          selectedCategory.subcategories.find(
                            (entry) => entry.id === selectedSubcategoryId
                          )?.name
                        }`
                      : ''
                  }`
                : 'Choose a category below'}
            </ThemedText>
          </View>

          <CategorySelector
            label="Category"
            options={categories.map((category) => category.name)}
            value={selectedCategory?.name ?? ''}
            onChange={(value) => {
              const next = categories.find((category) => category.name === value);
              setSelectedCategoryId(next?.id ?? null);
              setSelectedSubcategoryId(next?.subcategories[0]?.id ?? null);
            }}
          />

          {selectedCategory && selectedCategory.subcategories.length > 0 ? (
            <CategorySelector
              label="Subcategory"
              options={selectedCategory.subcategories.map((subcategory) => subcategory.name)}
              value={
                selectedCategory.subcategories.find((entry) => entry.id === selectedSubcategoryId)
                  ?.name ?? ''
              }
              onChange={(value) => {
                const next = selectedCategory.subcategories.find(
                  (subcategory) => subcategory.name === value
                );
                setSelectedSubcategoryId(next?.id ?? null);
              }}
            />
          ) : null}

          <View style={styles.rememberRow}>
            <View style={styles.rememberCopy}>
              <ThemedText type="smallBold">Remember this merchant</ThemedText>
              <ThemedText type="small" themeColor="textSecondary">
                Use this category automatically next time.
              </ThemedText>
            </View>
            <ToggleChip
              label={rememberMerchant ? 'On' : 'Off'}
              selected={rememberMerchant}
              onPress={() => setRememberMerchant((value) => !value)}
            />
          </View>
        </View>
      </ScrollView>

      <View style={styles.reviewControls}>
        <PillButton
          tone="primary"
          disabled={saving || !selectedCategoryId}
          onPress={() => void approve()}>
          {saving ? 'Saving…' : 'Looks right'}
        </PillButton>
        <PillButton disabled={saving || !canSkip} onPress={onSkip}>
          Skip
        </PillButton>
      </View>
    </>
  );
}

export function TransferReviewModal({
  queue,
  onAdvance,
  onConvert,
  onAddRelated,
}: {
  queue: StoredTransaction[];
  onAdvance: () => void;
  onConvert: (transaction: StoredTransaction, kind: 'expense' | 'income') => void;
  onAddRelated: (transaction: StoredTransaction) => void;
}) {
  const theme = useTheme();
  const current = queue[0] ?? null;

  return (
    <Modal visible={current !== null} transparent animationType="fade" onRequestClose={onAdvance}>
      <View style={styles.modalOverlay}>
        <View
          style={[
            styles.editorSheet,
            { backgroundColor: theme.backgroundElement, borderColor: theme.borderStrong },
          ]}>
          <View style={styles.editorHead}>
            <PennyBadge expression="thinking" size={54} animated={false} />
            <View style={styles.manualCopy}>
              <ThemedText type="section">Review transfer</ThemedText>
              <ThemedText type="small" themeColor="textSecondary">
                Transfers move money between accounts, so Penny keeps them out of spending unless
                you say otherwise.
              </ThemedText>
            </View>
          </View>

          {current ? (
            <View style={[styles.transferBox, { backgroundColor: theme.backgroundSelected }]}>
              <ThemedText type="smallBold" numberOfLines={2}>
                {current.item}
              </ThemedText>
              <ThemedText type="money">{formatTransactionMoney(current.amount)}</ThemedText>
              <ThemedText type="small" themeColor="textSecondary">
                {dayLabel(current.date)} · possible transfer {queue.length > 1 ? `· ${queue.length} left` : ''}
              </ThemedText>
            </View>
          ) : null}

          {current ? (
            <View style={styles.editorActions}>
              <PillButton tone="primary" onPress={onAdvance}>
                Keep as transfer
              </PillButton>
              <PillButton onPress={() => onConvert(current, 'expense')}>Make expense</PillButton>
              <PillButton onPress={() => onConvert(current, 'income')}>Make income</PillButton>
              <PillButton onPress={() => onAddRelated(current)}>Add related transaction</PillButton>
            </View>
          ) : null}
        </View>
      </View>
    </Modal>
  );
}

export function LocalReviewModal({
  visible,
  transactions,
  categoryOptions,
  onClose,
  onSave,
  onAddCategory,
  onSkip,
}: {
  visible: boolean;
  transactions: StoredTransaction[];
  categoryOptions: CategoryOption[];
  onClose: () => void;
  onSave: (transaction: StoredTransaction, category: string, subcategory: string | null) => void;
  onAddCategory: (category: string, subcategory: string | null) => void;
  onSkip: () => void;
}) {
  const theme = useTheme();
  const current = transactions[0] ?? null;
  const closeReview = () => {
    Keyboard.dismiss();
    onClose();
  };

  return (
    <Modal visible={visible} transparent animationType="fade" onRequestClose={closeReview}>
      <KeyboardAvoidingView
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
        style={styles.modalKeyboard}>
        <View style={styles.modalOverlay}>
        <View
          style={[
            styles.reviewSheet,
            { backgroundColor: theme.backgroundElement, borderColor: theme.borderStrong },
          ]}>
          <View style={styles.reviewHeader}>
            <ThemedText type="section">Review imported transaction</ThemedText>
            <Pressable onPress={closeReview} hitSlop={10}>
              <ThemedText type="smallBold" themeColor="textSecondary" style={styles.closeGlyph}>
                ✕
              </ThemedText>
            </Pressable>
          </View>
          {current ? (
            <LocalReviewBody
              key={current.id}
              transaction={current}
              count={transactions.length}
              categoryOptions={categoryOptions}
              onSave={onSave}
              onAddCategory={onAddCategory}
              onSkip={onSkip}
            />
          ) : (
            <>
              <SpeechBubble expression="celebrating">Radar is clear. Every import has a category.</SpeechBubble>
              <PillButton tone="primary" onPress={onClose}>Done</PillButton>
            </>
          )}
        </View>
      </View>
      </KeyboardAvoidingView>
    </Modal>
  );
}

function LocalReviewBody({
  transaction,
  count,
  categoryOptions,
  onSave,
  onAddCategory,
  onSkip,
}: {
  transaction: StoredTransaction;
  count: number;
  categoryOptions: CategoryOption[];
  onSave: (transaction: StoredTransaction, category: string, subcategory: string | null) => void;
  onAddCategory: (category: string, subcategory: string | null) => void;
  onSkip: () => void;
}) {
  const theme = useTheme();
  const first = categoryOptions.find((option) => option.category !== 'Income');
  const [category, setCategory] = useState(first?.category ?? '');
  const [subcategory, setSubcategory] = useState<string | null>(first?.subcategories[0] ?? null);
  const [addingCategory, setAddingCategory] = useState(false);
  const [newCategory, setNewCategory] = useState('');
  const [newSubcategory, setNewSubcategory] = useState('');
  const selectedOption = categoryOptions.find((option) => option.category === category);

  const saveNewCategory = () => {
    const cleanCategory = newCategory.trim();
    const cleanSubcategory = newSubcategory.trim();
    if (!cleanCategory) return;
    onAddCategory(cleanCategory, cleanSubcategory || null);
    setCategory(cleanCategory);
    setSubcategory(cleanSubcategory || 'General');
    setNewCategory('');
    setNewSubcategory('');
    setAddingCategory(false);
  };
  const pauseReview = () => {
    Keyboard.dismiss();
    onSkip();
  };

  return (
    <ScrollView
      keyboardShouldPersistTaps="handled"
      showsVerticalScrollIndicator={false}
      style={styles.reviewScroll}
      contentContainerStyle={styles.reviewBody}>
      <View style={[styles.transferBox, { backgroundColor: theme.backgroundSelected }]}>
        <ThemedText type="small" themeColor="textSecondary">
          {count} left on radar
        </ThemedText>
        <ThemedText type="smallBold" numberOfLines={2}>
          {transaction.item}
        </ThemedText>
        <ThemedText type="money">{formatTransactionMoney(transaction.amount)}</ThemedText>
        <ThemedText type="small" themeColor="textSecondary">
          {dayLabel(transaction.date)}
        </ThemedText>
      </View>

      <CategorySelector
        label="Category"
        options={categoryOptions.map((option) => option.category)}
        value={category}
        onChange={(value) => {
          const next = categoryOptions.find((option) => option.category === value);
          setCategory(value);
          setSubcategory(next?.subcategories[0] ?? null);
        }}
      />
      {selectedOption && selectedOption.subcategories.length > 0 ? (
        <CategorySelector
          label="Subcategory"
          options={selectedOption.subcategories}
          value={subcategory ?? ''}
          onChange={setSubcategory}
        />
      ) : null}

      {addingCategory ? (
        <View style={[styles.addCategoryBox, { borderColor: theme.border }]}>
          <EditorField
            label="New category"
            value={newCategory}
            onChangeText={setNewCategory}
            placeholder="Food, Kids, Pets..."
          />
          <EditorField
            label="New subcategory"
            value={newSubcategory}
            onChangeText={setNewSubcategory}
            placeholder="Groceries, Daycare, Vet..."
          />
          <View style={styles.editorActions}>
            <PillButton tone="primary" disabled={!newCategory.trim()} onPress={saveNewCategory}>
              Add and use
            </PillButton>
            <PillButton onPress={() => setAddingCategory(false)}>Cancel</PillButton>
          </View>
        </View>
      ) : (
        <PillButton onPress={() => setAddingCategory(true)}>Add category/subcategory</PillButton>
      )}

      <View style={styles.editorActions}>
        <PillButton
          tone="primary"
          disabled={!category}
          onPress={() => onSave(transaction, category, subcategory)}>
          Save category
        </PillButton>
        <PillButton onPress={pauseReview}>Pause review</PillButton>
      </View>
    </ScrollView>
  );
}

function CategorySelector({
  label,
  options,
  value,
  onChange,
}: {
  label: string;
  options: string[];
  value: string;
  onChange: (value: string) => void;
}) {
  const theme = useTheme();
  const [open, setOpen] = useState(false);

  return (
    <View style={styles.editorField}>
      <ThemedText type="smallBold">{label}</ThemedText>
      <Pressable
        accessibilityRole="button" accessibilityLabel={label} accessibilityValue={{ text: value || 'Choose' }} accessibilityState={{ expanded: open }}
        onPress={() => setOpen((current) => !current)}
        style={[
          styles.dropdownButton,
          { borderColor: theme.border, backgroundColor: theme.background },
        ]}>
        <ThemedText type="smallBold" numberOfLines={1} style={styles.dropdownValue}>
          {value || 'Choose...'}
        </ThemedText>
        <ThemedText type="smallBold" themeColor="textSecondary">
          {open ? '⌃' : '⌄'}
        </ThemedText>
      </Pressable>
      {open ? (
        <ScrollView
          nestedScrollEnabled
          style={[styles.dropdownList, { borderColor: theme.border, backgroundColor: theme.background }]}>
          {options.map((option) => (
            <Pressable
              key={option}
              accessibilityRole="button"
              accessibilityState={{ selected: option === value }}
              onPress={() => {
                onChange(option);
                setOpen(false);
              }}
              style={[
                styles.dropdownOption,
                option === value && { backgroundColor: theme.backgroundSelected },
              ]}>
              <ThemedText type="smallBold" numberOfLines={1}>
                {option}
              </ThemedText>
            </Pressable>
          ))}
        </ScrollView>
      ) : null}
    </View>
  );
}

export function SimilarReviewModal({
  state,
  onClose,
  onApply,
}: {
  state: SimilarReviewState;
  onClose: () => void;
  onApply: (ids: string[]) => void;
}) {
  const theme = useTheme();

  return (
    <Modal visible={state !== null} transparent animationType="fade" onRequestClose={onClose}>
      <View style={styles.modalOverlay}>
        <View
          style={[
            styles.reviewSheet,
            { backgroundColor: theme.backgroundElement, borderColor: theme.borderStrong },
          ]}>
          <ThemedText type="section">Apply to similar rows?</ThemedText>
          <ThemedText type="small" themeColor="textSecondary">
            Penny found other imports that look like the same merchant. The closest amounts are
            first. Tap to uncheck anything that isn&apos;t the same kind of purchase.
          </ThemedText>
          {state ? (
            <SimilarReviewBody
              key={state.base.id}
              state={state}
              onApply={onApply}
              onClose={onClose}
            />
          ) : null}
        </View>
      </View>
    </Modal>
  );
}

function SimilarReviewBody({
  state,
  onClose,
  onApply,
}: {
  state: NonNullable<SimilarReviewState>;
  onClose: () => void;
  onApply: (ids: string[]) => void;
}) {
  const theme = useTheme();
  const [selectedIds, setSelectedIds] = useState<Set<string>>(
    () => new Set(state.candidates.map((candidate) => candidate.transaction.id))
  );
  const toggle = (id: string) =>
    setSelectedIds((current) => {
      const next = new Set(current);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  return (
    <>
      <View style={[styles.transferBox, { backgroundColor: theme.backgroundSelected }]}>
        <ThemedText type="smallBold" numberOfLines={2}>{state.base.item}</ThemedText>
        <ThemedText type="small" themeColor="textSecondary">
          Categorized as {state.category}{state.subcategory ? ` · ${state.subcategory}` : ''}
        </ThemedText>
      </View>
      <ScrollView style={styles.similarList}>
        {state.candidates.map((candidate) => (
          <Pressable
            key={candidate.transaction.id}
            onPress={() => toggle(candidate.transaction.id)}
            style={[
              styles.similarRow,
              {
                borderTopColor: theme.border,
                opacity: selectedIds.has(candidate.transaction.id) ? 1 : 0.45,
              },
            ]}>
            <View style={styles.feedCopy}>
              <ThemedText type="smallBold" numberOfLines={1}>
                {candidate.transaction.item}
              </ThemedText>
              <ThemedText type="small" themeColor="textSecondary">
                {dayLabel(candidate.transaction.date)} · {Math.round(candidate.score * 100)}% match
              </ThemedText>
            </View>
            <ThemedText type="money">{formatTransactionMoney(candidate.transaction.amount)}</ThemedText>
          </Pressable>
        ))}
      </ScrollView>
      <View style={styles.editorActions}>
        <PillButton tone="primary" onPress={() => onApply(Array.from(selectedIds))}>
          Apply to {selectedIds.size}
        </PillButton>
        <PillButton
          onPress={() =>
            setSelectedIds(new Set(state.candidates.map((candidate) => candidate.transaction.id)))
          }>
          Select all
        </PillButton>
        <PillButton onPress={() => setSelectedIds(new Set())}>Select none</PillButton>
        <PillButton onPress={onClose}>Skip</PillButton>
      </View>
    </>
  );
}

export function TransactionEditorModal({
  draft,
  ledger,
  options,
  embedded = false,
  bank = false,
  refund = false,
  onChange,
  onClose,
  onSave,
  onDelete,
}: {
  draft: TransactionEditorDraft | null;
  ledger?: StoredTransaction[];
  embedded?: boolean;
  bank?: boolean;
  refund?: boolean;
  options: CategoryOption[];
  onChange: (draft: TransactionEditorDraft | null) => void;
  onClose: () => void;
  onSave: () => void;
  onDelete?: () => void;
}) {
  const theme = useTheme();
  const manual = draft?.mode === 'manual';
  const repeatDate = manual && !draft.id && draft.kind === 'expense' && !draft.reimbursement
    && !draft.split && !draft.amount && !draft.merchantName && draft.category === 'Uncategorized' ? draft.date : null;
  const recent = useMemo(() => ledger && repeatDate ? recentPurchases(ledger, repeatDate) : [], [ledger, repeatDate]);
  const duplicate = ledger && draft ? matchingPurchase(ledger, draft) : null;
  const split = draft?.kind === 'expense' ? draft.split : undefined;
  const allocation = parseSplit(split, Number(draft?.amount), draft?.category ?? '');
  const splitLines = options.find(item => item.category === split?.category)?.subcategories ?? [];
  const validAmount = /^\d*\.?\d{0,2}$/.test(draft?.amount.trim() ?? '') && Number.isSafeInteger(Math.round(Number(draft?.amount) * 100)) && Number(draft?.amount) > 0;
  const subcategories = options.find(item => item.category === draft?.category)?.subcategories ?? [];
  const update = (patch: Partial<TransactionEditorDraft>) => {
    if (!draft) return;
    onChange({ ...draft, ...patch });
  };

  const content = (
      <KeyboardAvoidingView
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
        style={styles.modalKeyboard}>
        <View style={styles.modalOverlay}>
          <View
            style={[
              styles.editorSheet,
              { backgroundColor: theme.backgroundElement, borderColor: theme.borderStrong },
            ]}>
            <ScrollView
              keyboardShouldPersistTaps="handled"
              showsVerticalScrollIndicator={false}
              contentContainerStyle={styles.editorScrollBody}>
              <View style={styles.editorHead}>
                <PennyBadge expression="thinking" size={54} animated={false} />
                <View style={styles.manualCopy}>
                  <ThemedText type="section">{draft?.title ?? 'Transaction'}</ThemedText>
                  <ThemedText type="small" themeColor="textSecondary">
                    {bank ? 'Change how Penny counts this transaction. Your bank supplies the amount, merchant and date.'
                      : embedded ? 'Changes apply only to this transaction.' : 'You can edit this again any time.'}
                  </ThemedText>
                </View>
              </View>

              {recent.length > 0 && <View style={{ gap: 6 }}>
                <ThemedText type="smallBold">Repeat a recent purchase</ThemedText>
                {recent.map(row => (
                  <Pressable key={row.id} accessibilityRole="button" onPress={() => update({
                    merchantName: row.item, category: row.category, subcategory: row.subcategory,
                    amount: row.moneyOut.toFixed(2),
                  })} style={{ flexDirection: 'row', alignItems: 'center', gap: 8, minHeight: 44,
                    paddingHorizontal: 12, borderRadius: 10, backgroundColor: theme.background }}>
                    <ThemedText type="smallBold" numberOfLines={1} style={{ flex: 1 }}>{row.item}</ThemedText>
                    <ThemedText type="smallBold" themeColor="primary">{formatTransactionMoney(row.moneyOut)}  →</ThemedText>
                  </Pressable>
                ))}
              </View>}
              {bank ? <View>
                <ThemedText type="smallBold">{draft?.merchantName}</ThemedText>
                <ThemedText type="small">{draft?.date} · {refund ? 'Refund ' : ''}{formatTransactionMoney(Number(draft?.amount))}</ThemedText>
              </View> : <>
              <EditorField
                label={refund ? 'Refund amount' : 'Amount'}
                value={draft?.amount ?? ''}
                onChangeText={(value) => update({ amount: value })}
                keyboardType="decimal-pad"
                placeholder="0.00"
              />
              <EditorField
                label="Merchant"
                value={draft?.merchantName ?? ''}
                onChangeText={(value) => update({ merchantName: value })}
              />
              <EditorField
                label="Date"
                value={draft?.date ?? ''}
                onChangeText={(value) => update({ date: value })}
                placeholder="YYYY-MM-DD"
              />
              </>}
              {manual && draft?.kind === 'expense' ? <>
                <CategorySelector label="Category" value={draft.category}
                  options={['Uncategorized', ...options.map(item => item.category).filter(name => !['Income', 'Transfers'].includes(name))]}
                  onChange={category => {
                    const choices = options.find(item => item.category === category)?.subcategories ?? [];
                    update({ category, subcategory: choices.length === 1 ? choices[0] : null });
                  }} />
                {(subcategories.length > 1 || (embedded && subcategories.length === 1)) && <CategorySelector label="Budget line" value={draft.subcategory ?? ''}
                  options={subcategories} onChange={subcategory => update({ subcategory })} />}
                {!refund && !draft.reimbursement && (
                  <ToggleChip label={split ? 'Remove split' : 'Split purchase'} selected={!!split}
                    onPress={() => update({ split: split ? undefined : { category: '', amount: '', subcategory: null } })} />
                )}
                {split && <>
                  <EditorField label="Amount for second category" value={split.amount} keyboardType="decimal-pad"
                    onChangeText={amount => update({ split: { ...split, amount } })} />
                  <CategorySelector label="Second category" value={split.category}
                    options={options.map(item => item.category).filter(name => ![draft.category, 'Income', 'Transfers', 'Uncategorized'].includes(name))}
                    onChange={category => {
                      const lines = options.find(item => item.category === category)?.subcategories ?? [];
                      update({ split: { ...split, category, subcategory: lines.length === 1 ? lines[0] : null } });
                    }} />
                  {splitLines.length > 1 && <CategorySelector label="Second budget line" value={split.subcategory ?? ''}
                    options={splitLines} onChange={subcategory => update({ split: { ...split, subcategory } })} />}
                  <ThemedText type="small" themeColor="textSecondary">
                    {allocation ? draft.category + ' keeps ' + formatTransactionMoney(Number(draft.amount) - allocation.amount)
                      : 'Choose a different category and enter an amount between zero and the purchase total.'}
                  </ThemedText>
                </>}
                {draft.reimbursement && <ThemedText type="small" themeColor="textSecondary">
                  Enter only money already received. This reduces spending in this category. Skip it if the credit is already recorded.
                </ThemedText>}
              </> : !manual ? <EditorField label="Category" value={draft?.category ?? ''}
                onChangeText={category => update({ category })} /> : null}
              {draft?.mode === 'manual' ? (
                <View style={styles.importActions}>
                  <ToggleChip
                    label={refund ? 'Refund' : 'Expense'}
                    selected={draft.kind === 'expense' && !draft.reimbursement}
                    onPress={() => update({ kind: 'expense', reimbursement: false, ...(draft.kind !== 'expense' ? { category: 'Uncategorized', subcategory: null } : {}) })}
                  />
                  {!embedded && !bank && <ToggleChip label="Reimbursement" selected={!!draft.reimbursement}
                    onPress={() => update({ reimbursement: true, kind: 'expense', split: undefined,
                      ...(draft.kind !== 'expense' ? { category: 'Uncategorized', subcategory: null } : {}) })} />}
                  {(!bank || refund) && <ToggleChip
                    label="Income"
                    selected={draft.kind === 'income'}
                    onPress={() => update({ kind: 'income', reimbursement: false, split: undefined })}
                  />}
                  <ToggleChip
                    label="Transfer"
                    selected={draft.kind === 'transfer'}
                    onPress={() => update({ kind: 'transfer', reimbursement: false, split: undefined, category: 'Transfers' })}
                  />
                </View>
              ) : null}

            </ScrollView>
              {duplicate && <View accessibilityRole="alert" style={{ gap: 4 }}>
                <ThemedText type="smallBold" themeColor="warning">Possible duplicate</ThemedText>
                <ThemedText type="small">
                  {formatTransactionMoney(duplicate.moneyOut)} at this merchant on {duplicate.date}
                  {duplicate.source === 'bank' ? ' from your bank' : ''}. Save again only for a separate purchase.
                </ThemedText>
              </View>}
              <View style={styles.editorActions}>
                {manual && (!validDay(draft.date) || (draft.amount !== '' && !validAmount)) &&
                  <ThemedText type="small" themeColor="danger">Use a valid date and a positive amount with up to two decimal places.</ThemedText>}
                <PillButton tone="primary" disabled={manual && ((!!split && !allocation) || !validAmount || !validDay(draft.date))}
                  onPress={onSave}>
                  {duplicate ? 'Save again' : 'Save'}
                </PillButton>
                <PillButton onPress={onClose}>Cancel</PillButton>
                {onDelete ? <PillButton onPress={onDelete}>Delete</PillButton> : null}
              </View>
            </View>
        </View>
      </KeyboardAvoidingView>
  );
  if (embedded) return content;
  return <Modal visible={draft !== null} transparent animationType="fade" onRequestClose={onClose}>
    {content}
  </Modal>;
}

function EditorField({
  label,
  value,
  onChangeText,
  placeholder,
  keyboardType,
}: {
  label: string;
  value: string;
  onChangeText: (value: string) => void;
  placeholder?: string;
  keyboardType?: 'default' | 'decimal-pad';
}) {
  const theme = useTheme();

  return (
    <View style={styles.editorField}>
      <ThemedText type="smallBold">{label}</ThemedText>
      <TextInput
        accessibilityLabel={label}
        value={value}
        onChangeText={onChangeText}
        placeholder={placeholder}
        placeholderTextColor={theme.textSecondary}
        keyboardType={keyboardType}
        style={[
          styles.editorInput,
          { borderColor: theme.border, color: theme.text, backgroundColor: theme.background },
        ]}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  addCategoryBox: {
    borderWidth: 1,
    borderRadius: Radius.control,
    padding: Spacing.three,
    gap: Spacing.two,
  },
  closeGlyph: {
    fontSize: 17,
  },
  doneBody: {
    alignItems: 'center',
    gap: Spacing.two,
    paddingVertical: Spacing.three,
  },
  doneTitle: {
    textAlign: 'center',
  },
  dropdownButton: {
    minHeight: 46,
    borderWidth: 1,
    borderRadius: Radius.control,
    paddingHorizontal: Spacing.three,
    paddingVertical: Spacing.two,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: Spacing.two,
  },
  dropdownList: {
    maxHeight: 180,
    borderWidth: 1,
    borderRadius: Radius.control,
  },
  dropdownOption: {
    minHeight: 42,
    justifyContent: 'center',
    paddingHorizontal: Spacing.three,
    paddingVertical: Spacing.two,
  },
  dropdownValue: {
    flex: 1,
    minWidth: 0,
  },
  editorActions: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: Spacing.two,
  },
  editorField: {
    gap: Spacing.one,
  },
  editorHead: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.two,
  },
  editorInput: {
    borderWidth: 1,
    borderRadius: Radius.control,
    paddingHorizontal: Spacing.three,
    paddingVertical: Spacing.two,
    fontSize: 15,
  },
  editorScrollBody: {
    gap: Spacing.three,
  },
  editorSheet: {
    width: '100%',
    maxWidth: 520,
    maxHeight: '88%',
    borderWidth: 1,
    borderRadius: Radius.card,
    padding: Spacing.four,
    gap: Spacing.three,
  },
  feedCopy: {
    flex: 1,
    minWidth: 0,
    gap: 3,
    alignItems: 'flex-start',
  },
  guessBox: {
    borderRadius: Radius.control,
    padding: Spacing.three,
    gap: Spacing.one,
  },
  guessTop: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: Spacing.two,
  },
  importActions: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: Spacing.two,
  },
  manualCopy: {
    flex: 1,
    minWidth: 0,
    gap: 2,
  },
  modalKeyboard: {
    flex: 1,
  },
  modalOverlay: {
    flex: 1,
    backgroundColor: 'rgba(30, 24, 18, 0.5)',
    alignItems: 'center',
    justifyContent: 'center',
    padding: Spacing.three,
  },
  rememberCopy: {
    flex: 1,
    gap: Spacing.half,
  },
  rememberRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.three,
  },
  reviewAmount: {
    fontSize: 18,
    flexShrink: 0,
  },
  reviewBody: {
    gap: Spacing.three,
  },
  reviewControls: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: Spacing.two,
  },
  reviewCopy: {
    flex: 1,
    minWidth: 0,
    gap: 2,
  },
  reviewHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: Spacing.two,
  },
  reviewScroll: {
    flexGrow: 0,
  },
  reviewSheet: {
    width: '100%',
    maxWidth: 520,
    maxHeight: '88%',
    borderWidth: 1,
    borderRadius: Radius.card,
    padding: Spacing.four,
    gap: Spacing.three,
  },
  reviewTop: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: Spacing.two,
  },
  similarList: {
    maxHeight: 280,
  },
  similarRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.two,
    borderTopWidth: 1,
    paddingVertical: Spacing.two,
  },
  transferBox: {
    borderRadius: Radius.control,
    padding: Spacing.three,
    gap: Spacing.one,
  },
});
