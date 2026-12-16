import { parseSplit, splitDraft } from '@/domain/allocations';
import type { TransactionEditorDraft } from '@/components/transaction-review';
import type { StoredTransaction } from '@/services/finance-store';
import { validDay } from '@/domain/daily-plan';

export function reportDraft(row: StoredTransaction): TransactionEditorDraft {
  return {
    id: row.id, split: splitDraft(row.split), mode: 'manual', title: 'Edit transaction', kind: row.type,
    date: row.date, merchantName: row.item, amount: Math.abs(row.amount).toFixed(2),
    category: row.category || 'Uncategorized', subcategory: row.subcategory,
  };
}

/** Reports start from expenses, including refunds. Never overwrite a bank's ledger fields. */
export function reportCorrection(row: StoredTransaction, draft: TransactionEditorDraft): Partial<StoredTransaction> | null {
  if (row.id !== draft.id || (row.type !== 'expense' && !(row.source === 'bank' && row.amount > 0))) return null;
  const bank = row.source === 'bank';
  const refund = row.moneyOut < 0 || (bank && row.amount > 0);
  const amount = bank ? Math.abs(row.amount) : Number(draft.amount);
  if (!bank && !/^\d*\.?\d{0,2}$/.test(draft.amount.trim())) return null;
  const kind = draft.kind;
  if (bank && !refund && kind === 'income') return null;
  if (!Number.isFinite(amount) || amount <= 0 || (!bank && !validDay(draft.date))) return null;
  const split = kind === 'expense' && !refund ? parseSplit(draft.split, amount, draft.category) : undefined;
  if (draft.split && kind === 'expense' && !split) return null;
  const inflow = kind === 'income' || refund;
  return {
    ...(!bank && { date: draft.date, item: draft.merchantName.trim() || row.item }),
    amount: inflow ? amount : -amount,
    moneyOut: kind === 'expense' && refund ? -amount : inflow ? 0 : amount,
    moneyIn: kind !== 'expense' && inflow ? amount : 0,
    type: kind,
    category: kind === 'transfer' ? 'Transfers' : kind === 'income' ? 'Income' : draft.category,
    subcategory: kind === 'transfer' ? 'Transfers' : kind === 'income' ? null : draft.subcategory ?? null,
    split,
    categorySource: 'user',
    singleEntry: true,
    needsReview: kind === 'expense' && draft.category === 'Uncategorized',
  };
}
