import { biggestChange, dailyReason, weekReview } from '@/domain/check-in';
import { spendingRows, parseSplit } from '@/domain/allocations';
import { paydayPlan } from '@/domain/daily-plan';
import { actualMonthlyNet, monthlySpend, safeToSpendToday } from '@/domain/mobile-finance';
import { reportDraft, reportCorrection } from '@/domain/report-edit';
import { annualIncrease, detectSubscriptions } from '@/domain/subscriptions';
import type { StoredTransaction } from '@/services/finance-store';

const row: StoredTransaction = { id: 'a', item: 'Cinema', type: 'expense', amount: -50, moneyOut: 50,
  moneyIn: 0, category: 'Fun', subcategory: null, date: '2026-12-22', source: 'bank' };
const now = new Date(2026, 11, 22, 12);
const split = { amount: '13.01', category: 'Food', subcategory: 'Snacks' };

test('both allocations edit the original charge and reimbursements reduce net spend', () => {
  const patch = reportCorrection(row, { ...reportDraft(row), split, amount: '99' });
  const rows = spendingRows([{ ...row, ...patch }]);
  expect(rows.map(r => r.id)).toEqual(['a', 'a']);
  const credit = { ...row, id: 'b', amount: 10, moneyOut: -10 };
  expect(monthlySpend([...rows, credit])[0].byCategory).toEqual({ Fun: 26.99, Food: 13.01 });
  expect(actualMonthlyNet([...rows, credit])['2026-12']).toBe(-40);
  expect(row.moneyOut).toBe(50);
  expect(reportCorrection(row, { ...reportDraft(row), split: { ...split, amount: '50' } })).toBeNull();
  expect(parseSplit(split, 50, 'Food')).toBeUndefined();
  expect(spendingRows([{ ...row, split: { ...split, amount: 60 } }])).toEqual([expect.objectContaining({ moneyOut: 50 })]);
});

test('rolling weeks ignore transfers and future entries and compare categories that disappeared', () => {
  const prior = { ...row, date: '2026-12-15', category: 'Travel', moneyOut: 100 };
  const review = weekReview([row, prior, { ...row, type: 'transfer' }, { ...row, date: '2026-12-23' }], now);
  expect(review.total).toBe(50);
  expect(review.difference).toBe(-50);
  expect(biggestChange(review.current, [prior])).toEqual({ name: 'Travel', delta: -100 });
  expect(weekReview([row], now).difference).toBeNull();
});

test('daily explanation distinguishes flexible spending from the cash limit', () => {
  const safe = safeToSpendToday({ income: [], sections: [] }, [row], now);
  expect(safe.todaySpent).toBe(50);
  const reason = dailyReason({ ...safe, remaining: 250 }, paydayPlan(now, '2026-12-24', 20, [], [], 0));
  expect(reason).toContain('$30.00 to $25.00');
  expect(reason).toContain('$10.00 a day until payday');
  expect(dailyReason({ ...safe, remaining: 250, appliedSetAside: 30 }, null)).toContain('$3.00 per day');
});

test('small repeated price steps count, isolated fluctuations do not', () => {
  const detect = (amounts: number[]) => detectSubscriptions(amounts.map((moneyOut, index) =>
    ({ ...row, date: '2026-' + String(9 + index).padStart(2, '0') + '-04', moneyOut })), [], () => false)[0];
  expect(annualIncrease(detect([20, 20, 21, 21]))).toBe(12);
  expect(annualIncrease(detect([20, 20, 20, 21]))).toBe(0);
  expect(annualIncrease({ cycle: 'yearly', priceRise: { from: 50, to: 60 } })).toBe(10);
});
