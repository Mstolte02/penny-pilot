import type { TransactionEditorDraft } from '@/components/transaction-review';
import { parseSplit } from '@/domain/allocations';
import { validDay } from '@/domain/daily-plan';
import type { StoredTransaction } from '@/services/finance-store';

function merchant(name: string) {
  return name.trim().toLowerCase().replace(/\s+/g, ' ');
}

export function recentPurchases(rows: StoredTransaction[], today: string) {
  const latest = new Map<string, StoredTransaction>();
  for (const row of rows) {
    const key = merchant(row.item);
    if (row.type !== 'expense' || row.moneyOut <= 0 || row.date > today || row.source === 'sample'
      || row.pending || row.split || row.needsReview || !key || key === 'untitled transaction') continue;
    const previous = latest.get(key);
    if (!previous || previous.date < row.date ||
      (previous.date === row.date && row.source === 'manual' && previous.source === 'manual')) latest.set(key, row);
  }
  return [...latest.values()].sort((a, b) => b.date.localeCompare(a.date)).slice(0, 3);
}

export function purchaseDraft(date: string, amount = '', merchantName = ''): TransactionEditorDraft {
  return { mode: 'manual', title: 'Log a purchase', kind: 'expense', date, amount, merchantName, category: 'Uncategorized' };
}

export function matchingPurchase(rows: StoredTransaction[], draft: TransactionEditorDraft) {
  if (draft.id || draft.kind !== 'expense' || draft.reimbursement || draft.mode !== 'manual') return;
  const name = merchant(draft.merchantName) || 'untitled transaction';
  return rows.find(row => row.source !== 'sample' && row.type === 'expense' && row.date === draft.date &&
    row.moneyOut > 0 && Math.round(row.moneyOut * 100) === Math.round(Number(draft.amount) * 100)
    && merchant(row.item) === name);
}

export function manualRow(editor: TransactionEditorDraft, id: string): StoredTransaction | null {
  const amount = Number(editor.amount);
  if (editor.mode !== 'manual' || !validDay(editor.date) || !/^\d*\.?\d{0,2}$/.test(editor.amount.trim())
    || !(amount > 0) || !Number.isSafeInteger(Math.round(amount * 100))) return null;
  const category = editor.category.trim() || 'Uncategorized';
  const expense = editor.kind === 'expense';
  const transfer = editor.kind === 'transfer';
  const credit = expense && editor.reimbursement;
  const split = expense && !credit ? parseSplit(editor.split, amount, category) : undefined;
  if (editor.split && !split) return null;
  return {
    id, date: editor.date, item: editor.merchantName.trim() || 'Untitled transaction',
    moneyIn: expense || transfer ? 0 : amount,
    moneyOut: credit ? -amount : expense || transfer ? amount : 0,
    amount: credit ? amount : expense || transfer ? -amount : amount,
    category: transfer ? 'Transfers' : expense ? category : 'Income',
    subcategory: transfer ? 'Transfers' : expense ? editor.subcategory ?? null : null,
    type: editor.kind, source: 'manual', needsReview: false, split,
    ...(split && { singleEntry: true, categorySource: 'user' as const }),
  };
}
