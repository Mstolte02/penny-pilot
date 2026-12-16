import { milestone, spendingChange } from './progress';
import { annualIncrease, detectSubscriptions } from './subscriptions';

function charge(date: string, moneyOut = 30) {
  return { id: date, date, amount: -moneyOut, moneyIn: 0, moneyOut, type: 'expense' as const,
    item: 'Movie Club', category: 'Entertainment', subcategory: null };
}

test('milestones use cents and never announce completion early', () => {
  expect(milestone(0, 0)).toBeNull();
  expect(milestone(24.99, 100)?.next).toEqual({ percent: 25, reached: false, left: 0.01 });
  expect(milestone(490, 1200)?.next?.left).toBe(110);
  expect(milestone(99.99, 100)?.percent).toBe(99);
  expect(milestone(101, 100)?.next).toBeUndefined();
  expect(milestone(101, 100)?.percent).toBe(100);
});

test('month comparisons include credits, match elapsed days, and skip missing history', () => {
  const now = new Date(2026, 2, 31, 12);
  const rows = [charge('2026-03-01', 100), charge('2026-03-02', -10), charge('2026-03-30', 300),
    charge('2026-02-15', 40), charge('2026-01-29', 999)];
  expect(spendingChange(rows, now)).toBeNull();
  expect(spendingChange([...rows, charge('2026-01-05', 60)], now)).toEqual({
    category: 'Entertainment', through: 28, months: 2, current: 90, usual: 50, delta: 40,
  });
});

const detect = (dates: string[], today?: string) =>
  detectSubscriptions(dates.map(date => charge(date)), [], () => false, today);

test('quarterly renewals and price changes use four charges per year', () => {
  const [sub] = detect(['2026-03-31', '2026-06-30', '2026-09-30']);
  expect(sub).toMatchObject({ cycle: 'quarterly', nextExpected: '2026-12-31', monthly: 10 });
  expect(annualIncrease({ ...sub, priceRise: { from: 25, to: 30 } })).toBe(20);
});

test('one missing month with corroborating charges is allowed but a misleading median is rejected', () => {
  expect(detect(['2026-01-31', '2026-02-28', '2026-04-30', '2026-05-31'])[0].cycle).toBe('monthly');
  expect(detect(['2026-01-01', '2026-01-03', '2026-03-01'])).toHaveLength(0);
  expect(detect(['2026-01-01', '2026-01-01', '2026-02-01', '2026-03-01'])).toHaveLength(0);
});

test('estimates handle month ends and stale feeds without claiming future payments', () => {
  const dates = ['2025-12-31', '2026-01-31', '2026-02-28'];
  expect(detect(dates)[0].nextExpected).toBe('2026-03-31');
  expect(detect(dates, '2026-05-30')[0]).toMatchObject({ active: false, nextExpected: undefined });
  expect(detect(dates, '2026-02-01')).toHaveLength(0);
  expect(detect(['2025-11-30', '2025-12-31', '2026-01-31'])[0].nextExpected).toBe('2026-02-28');
});
