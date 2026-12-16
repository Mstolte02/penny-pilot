import type { StoredTransaction, useFinance } from '@/services/finance-store';

function csvField(value: string) {
  // Quoting alone doesn't stop a spreadsheet evaluating a merchant as a formula.
  const safe = /^[\s\u0000-\u001f]*[=+@\-＝＋＠－]/u.test(value) || /^[\t\r\n]/.test(value)
    ? "'" + value : value;
  return '"' + safe.replace(/"/g, '""') + '"';
}

export function transactionsCsv(rows: StoredTransaction[]) {
  const lines = ['Date,Merchant,Amount,Type,Category,Budget line,Source,Pending,Split category,Split line,Split amount'];
  for (const row of rows) {
    if (row.source === 'sample') continue;
    lines.push([
      csvField(row.date), csvField(row.item), row.amount.toFixed(2), csvField(row.type),
      csvField(row.category), csvField(row.subcategory ?? ''), csvField(row.source),
      row.pending ? 'Yes' : 'No', csvField(row.split?.category ?? ''), csvField(row.split?.subcategory ?? ''),
      row.split?.amount.toFixed(2) ?? '',
    ].join(','));
  }
  return '\uFEFF' + lines.join('\r\n') + '\r\n';
}

type ExportData = Pick<ReturnType<typeof useFinance>, 'transactions' | 'planLines' | 'goals'
  | 'plannedExpenses' | 'adjustments' | 'lifeProfile' | 'bankAccounts' | 'cancelFlags'>;

export function financialJson(data: ExportData) {
  const { transactions, planLines, goals, plannedExpenses, adjustments, lifeProfile, bankAccounts, cancelFlags } = data;
  return JSON.stringify({
    version: 1, exportedAt: new Date().toISOString(),
    transactions: transactions.filter(row => row.source !== 'sample').map(row => ({
      date: row.date, merchant: row.item, amount: row.amount, type: row.type,
      category: row.category, subcategory: row.subcategory, source: row.source,
      split: row.split, pending: !!row.pending, needsReview: !!row.needsReview,
    })),
    planLines, goals, plannedExpenses, adjustments, lifeProfile, cancelFlags,
    accounts: bankAccounts.map(({ name, kind, currentBalance, availableBalance, isoCurrencyCode, hidden }) =>
      ({ name, kind, currentBalance, availableBalance, isoCurrencyCode, hidden })),
  }, null, 2);
}
