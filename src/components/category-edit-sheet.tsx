import { useMemo, useState } from 'react';
import { Modal, Pressable, ScrollView, StyleSheet, Switch, View } from 'react-native';

import { PillButton } from '@/components/penny-ui';
import { ThemedText } from '@/components/themed-text';
import { reportDraft, reportCorrection } from '@/domain/report-edit';
import { useFinance } from '@/services/finance-store';
import { TransactionEditorModal, type TransactionEditorDraft, formatTransactionMoney, type CategoryOption } from '@/components/transaction-review';
import { Radius, Spacing } from '@/constants/theme';
import { choiceLabel, groupKey } from '@/domain/review-groups';
import { useTheme } from '@/hooks/use-theme';
import type { PlanLine, StoredTransaction } from '@/services/finance-store';
import type { MerchantChoice } from '@/services/merchant-memory';

/** Every category the person can pick: budget lines, categories in use, Income and Transfers. */
export function buildCategoryOptions(planLines: PlanLine[], transactions: StoredTransaction[]): CategoryOption[] {
  const groups = new Map<string, Set<string>>();
  const add = (category: string, subcategory?: string | null) => {
    if (!category || category === 'Uncategorized') return;
    const entry = groups.get(category) ?? new Set<string>();
    if (subcategory) entry.add(subcategory);
    groups.set(category, entry);
  };

  for (const line of planLines) add(line.section, line.name);
  for (const transaction of transactions) add(transaction.category, transaction.subcategory);
  add('Income');
  add('Transfers', 'Transfers');

  return Array.from(groups.entries())
    .map(([category, subcategories]) => ({
      category,
      subcategories: Array.from(subcategories).sort((a, b) => a.localeCompare(b)),
    }))
    .sort((a, b) => a.category.localeCompare(b.category));
}

/** The patch that moves one row to a category, keeping its money direction sensible. */
export function categoryPatch(row: StoredTransaction, choice: MerchantChoice): Partial<StoredTransaction> {
  const type =
    choice.category === 'Transfers'
      ? 'transfer'
      : choice.category === 'Income'
        ? 'income'
        : row.type === 'income' && row.moneyOut === 0
          ? 'income'
          : 'expense';
  return { category: choice.category, subcategory: choice.subcategory, needsReview: false, type };
}

/** Other rows from the same merchant, for "change all of them". */
export function sameMerchantRows(row: StoredTransaction, transactions: StoredTransaction[]) {
  const key = groupKey(row.item);
  return transactions.filter(
    (candidate) => candidate.id !== row.id && !candidate.split && candidate.source !== 'sample' && groupKey(candidate.item) === key
  );
}

export function CategoryEditSheet({
  transaction,
  transactions,
  categoryOptions,
  onClose,
  onSave,
}: {
  transaction: StoredTransaction | null;
  transactions: StoredTransaction[];
  categoryOptions: CategoryOption[];
  onClose: () => void;
  /** Rows to change, and the category they move to. */
  onSave: (rows: StoredTransaction[], choice: MerchantChoice) => void;
}) {
  return (
    <Modal visible={transaction != null} transparent animationType="fade" onRequestClose={onClose}>
      {transaction ? (
        <CategoryEditBody
          key={transaction.id}
          transaction={transaction}
          transactions={transactions}
          categoryOptions={categoryOptions}
          onClose={onClose}
          onSave={onSave}
        />
      ) : null}
    </Modal>
  );
}

function CategoryEditBody({
  transaction,
  transactions,
  categoryOptions,
  onClose,
  onSave,
}: {
  transaction: StoredTransaction;
  transactions: StoredTransaction[];
  categoryOptions: CategoryOption[];
  onClose: () => void;
  onSave: (rows: StoredTransaction[], choice: MerchantChoice) => void;
}) {
  const theme = useTheme();
  const { updateTransaction, transactions: ledger } = useFinance();
  const original = ledger.find(row => row.id === transaction.id) ?? transaction;
  const [draft, setDraft] = useState<TransactionEditorDraft | null>(() => original.split ? reportDraft(original) : null);
  const [choice, setChoice] = useState<MerchantChoice>({
    category: transaction.category,
    subcategory: transaction.subcategory,
  });
  const others = useMemo(() => sameMerchantRows(transaction, transactions), [transaction, transactions]);
  const [allOfThem, setAllOfThem] = useState(others.length > 0);

  const choices = useMemo(
    () =>
      categoryOptions.flatMap((option): MerchantChoice[] =>
        option.subcategories.length > 0
          ? option.subcategories.map((sub) => ({ category: option.category, subcategory: sub }))
          : [{ category: option.category, subcategory: null }]
      ),
    [categoryOptions]
  );
  const current = choiceLabel(choice);
  const credit = original.amount > 0;
  if (draft) return <TransactionEditorModal embedded bank={original.source === 'bank'} refund={credit}
    draft={draft} options={categoryOptions} onClose={onClose} onChange={setDraft}
    onSave={() => {
      const patch = reportCorrection(original, draft);
      if (!patch) return;
      updateTransaction(original.id, patch);
      onClose();
    }} />;

  return (
    <View style={styles.overlay}>
      <View style={[styles.sheet, { backgroundColor: theme.backgroundElement, borderColor: theme.borderStrong }]}>
        <View style={styles.header}>
          <View style={styles.flex}>
            <ThemedText type="section">Change category</ThemedText>
            <ThemedText type="small" themeColor="textSecondary" numberOfLines={1}>
              {transaction.item} · {formatTransactionMoney(transaction.amount)}
            </ThemedText>
          </View>
          <Pressable onPress={onClose} hitSlop={10} accessibilityLabel="Close">
            <ThemedText type="smallBold" themeColor="textSecondary" style={styles.close}>
              ✕
            </ThemedText>
          </Pressable>
        </View>

        {(original.type === 'expense' || (original.source === 'bank' && credit)) &&
          <PillButton onPress={() => setDraft({
            ...reportDraft(original), kind: 'expense',
            ...(original.type !== 'expense' && { category: 'Uncategorized', subcategory: null }),
            ...(!credit && !original.split && { split: { amount: '', category: '', subcategory: null } }),
          })}>
            {credit ? 'Review as reimbursement' : 'Split purchase'}
          </PillButton>}
        <ScrollView style={[styles.list, { borderColor: theme.border }]} nestedScrollEnabled>
          {choices.map((option) => {
            const label = choiceLabel(option);
            const selected = label === current;
            return (
              <Pressable
                key={label}
                onPress={() => setChoice(option)}
                style={[styles.option, selected && { backgroundColor: theme.backgroundSelected }]}>
                <ThemedText type={selected ? 'smallBold' : 'small'} style={styles.flex}>
                  {label}
                </ThemedText>
                {selected ? (
                  <ThemedText type="smallBold" style={{ color: theme.success }}>
                    ✓
                  </ThemedText>
                ) : null}
              </Pressable>
            );
          })}
        </ScrollView>

        {others.length > 0 ? (
          <View style={styles.allRow}>
            <View style={styles.flex}>
              <ThemedText type="smallBold">Change all from this merchant</ThemedText>
              <ThemedText type="small" themeColor="textSecondary">
                {others.length} more, and Penny remembers it for new ones
              </ThemedText>
            </View>
            <Switch
              value={allOfThem}
              onValueChange={setAllOfThem}
              trackColor={{ true: theme.success, false: theme.border }}
            />
          </View>
        ) : null}

        <View style={styles.actions}>
          <PillButton
            tone="primary"
            onPress={() => onSave(allOfThem ? [transaction, ...others] : [transaction], choice)}>
            {allOfThem && others.length > 0 ? `Save ${others.length + 1}` : 'Save'}
          </PillButton>
          <PillButton onPress={onClose}>Cancel</PillButton>
        </View>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  overlay: {
    flex: 1,
    backgroundColor: 'rgba(30, 24, 18, 0.5)',
    alignItems: 'center',
    justifyContent: 'center',
    padding: Spacing.three,
  },
  sheet: {
    width: '100%',
    maxWidth: 520,
    maxHeight: '85%',
    borderWidth: 1,
    borderRadius: Radius.card,
    padding: Spacing.four,
    gap: Spacing.three,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.two,
  },
  flex: {
    flex: 1,
  },
  close: {
    fontSize: 17,
  },
  list: {
    maxHeight: 320,
    borderWidth: 1,
    borderRadius: Radius.card,
  },
  option: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: Spacing.three,
    paddingVertical: Spacing.two,
  },
  allRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.three,
  },
  actions: {
    flexDirection: 'row',
    gap: Spacing.two,
  },
});
