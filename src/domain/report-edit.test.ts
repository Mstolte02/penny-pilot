import { reportCorrection, reportDraft } from '@/domain/report-edit';
import { actualMonthlyNet, monthlySpend } from '@/domain/mobile-finance';
import type { StoredTransaction } from '@/services/finance-store';

const expense: StoredTransaction = {
  id: 'one', source: 'manual', date: '2026-01-30', item: 'Dinner', type: 'expense',
  amount: -24, moneyIn: 0, moneyOut: 24, category: 'Food', subcategory: 'Dining',
};

test('editing a date, amount and category moves only that charge between monthly totals', () => {
  const other = { ...expense, id: 'two' };
  const patch = reportCorrection(expense, { ...reportDraft(expense),
    date: '2026-02-01', amount: '19.99', category: 'Travel', subcategory: 'Meals' });
  const after = [{ ...expense, ...patch }, other];
  expect(monthlySpend(after)).toEqual([
    { month: '2026-01', total: 24, byCategory: { Food: 24 } },
    { month: '2026-02', total: 19.99, byCategory: { Travel: 19.99 } },
  ]);
  expect(actualMonthlyNet(after)['2026-02']).toBe(-19.99);
});

test('an imported refund keeps its sign and source when reclassified', () => {
  const refund = { ...expense, source: 'import' as const, amount: 24, moneyOut: -24 };
  const patch = reportCorrection(refund, { ...reportDraft(refund), category: 'Other', subcategory: null });
  expect({ ...refund, ...patch }).toMatchObject({ source: 'import', moneyOut: -24, amount: 24, moneyIn: 0 });
  expect(actualMonthlyNet([expense, { ...refund, ...patch }])['2026-01']).toBe(0);
});

test('transfers leave spending and net, and invalid edits cannot change the ledger', () => {
  const draft = reportDraft(expense);
  const transfer = { ...expense, ...reportCorrection(expense, { ...draft, kind: 'transfer' }) };
  expect(monthlySpend([transfer])).toHaveLength(0);
  expect(actualMonthlyNet([transfer])['2026-01']).toBe(0);
  expect(reportCorrection(expense, { ...draft, date: '2026-02-31' })).toBeNull();
  expect(reportCorrection(expense, { ...draft, amount: '-30' })).toBeNull();
  expect(reportCorrection(expense, { ...draft, amount: '1.005' })).toBeNull();
});
