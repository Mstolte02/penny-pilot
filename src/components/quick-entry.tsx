import { useMemo, useRef, useState } from 'react';
import { View } from 'react-native';

import { buildCategoryOptions } from '@/components/category-edit-sheet';
import { Card, PillButton } from '@/components/penny-ui';
import { ThemedText } from '@/components/themed-text';
import { TransactionEditorModal, type TransactionEditorDraft } from '@/components/transaction-review';
import { formatMoney, todayLocal } from '@/domain/mobile-finance';
import { manualRow, purchaseDraft } from '@/domain/quick-entry';
import { useFinance, type StoredTransaction } from '@/services/finance-store';

export function useQuickEntry(onSaved?: () => void) {
  const { transactions, planLines, addTransactions, deleteTransaction } = useFinance();
  const [draft, setDraft] = useState<TransactionEditorDraft | null>(null);
  const [saved, setSaved] = useState<StoredTransaction | null>(null);
  const saving = useRef(false);
  const editing = !!draft;
  const options = useMemo(() => editing ? buildCategoryOptions(planLines, transactions) : [],
    [editing, planLines, transactions]);
  const open = (amount = '', name = '') => {
    saving.current = false;
    setDraft(purchaseDraft(todayLocal(), amount, name));
  };
  const save = () => {
    if (!draft || saving.current) return;
    const row = manualRow(draft, 'manual-' + Date.now());
    if (!row) return;
    saving.current = true;
    addTransactions([row]);
    setSaved(row);
    setDraft(null);
    onSaved?.();
  };
  const receipt = saved && transactions.includes(saved) ? (
    <Card>
      <ThemedText type="smallBold" accessibilityLiveRegion="polite">
        Saved {formatMoney(Math.abs(saved.amount), 2)} · {saved.item}
      </ThemedText>
      <View style={{ flexDirection: 'row', gap: 8 }}>
        <PillButton onPress={() => { deleteTransaction(saved.id); setSaved(null); }}>Undo</PillButton>
        <PillButton onPress={() => setSaved(null)}>Done</PillButton>
      </View>
    </Card>
  ) : null;
  const modal = draft && <TransactionEditorModal draft={draft} options={options} ledger={transactions}
    onChange={setDraft} onClose={() => setDraft(null)} onSave={save} />;
  return { open, receipt, modal };
}
