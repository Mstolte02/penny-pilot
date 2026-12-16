import { purchasePreview, checkingAvailable, dailyLimit, daysFrom, paydayPlan, upcomingCosts, validDay } from '@/domain/daily-plan';
import type { BankAccount } from '@/domain/finance';
import type { BillLine } from '@/domain/lifetime-utility';

const now = new Date(2026, 11, 29, 10);
test('a purchase can shift the tighter limit from month-end to payday', () => {
  const check = paydayPlan(now, '2026-12-30', 50, [], [], 0);
  expect(purchasePreview(120, 3, check, 0).daily).toBe(40);
  expect(purchasePreview(120, 3, check, 40)).toEqual({ daily: 10, balance: 10, window: 'until payday' });
  expect(purchasePreview(120, 3, check, 60)).toEqual({ daily: 0, balance: -10, window: 'until payday' });
  expect(purchasePreview(320, 10, null, 40)).toEqual({ daily: 28, balance: 280, window: 'this month' });
});

const rent: BillLine = { name: 'Rent', section: 'Home', amount: 800, type: 'fixed', dueDay: 1 };
const posted = { date: '2026-12-01', item: 'Rent', type: 'expense', category: 'Home', subcategory: null };

test('the week crosses New Year and skips paid bills', () => {
  const bills = upcomingCosts([rent], [posted], now, daysFrom(now, 6));
  expect(bills.map(b => b.date)).toEqual(['2027-01-01']);
});

test('protect bills on payday, set-asides and unknown dates before a purchase', () => {
  const unknown = { ...rent, name: 'Phone', amount: 20, dueDay: null };
  const check = paydayPlan(now, '2027-01-01', 950, [rent, unknown], [posted], 50);
  expect(check?.due).toBe(840);
  expect(check?.days).toBe(3);
  expect(dailyLimit(300, 3, check)).toBe(20);
  expect(dailyLimit(300, 3, check, 35)).toBe(8.33);
  expect(dailyLimit(30, 3, check)).toBe(10);
  expect(dailyLimit(300, 3, check, 61)).toBe(0);
});

test('invalid or expired payday cannot override the plan', () => {
  expect(validDay('2026-02-29')).toBe(false);
  expect(validDay('2028-02-29')).toBe(true);
  expect(paydayPlan(now, '2026-12-29', 100, [], [], 0)).toBeNull();
  expect(dailyLimit(150, 3, paydayPlan(now, '2027-01-02', null, [], [], 0))).toBe(50);
});

test('checking excludes credit, savings, missing and stale balances', () => {
  const account = { kind: 'checking', availableBalance: 0, isoCurrencyCode: 'USD' } as BankAccount;
  const recent = now.toISOString();
  expect(checkingAvailable([account, { ...account, kind: 'credit', availableBalance: 5000 },
    { ...account, kind: 'savings', availableBalance: 4000 }], recent, now)).toBe(0);
  expect(checkingAvailable([{ ...account, availableBalance: null }], recent, now)).toBeNull();
  expect(checkingAvailable([account], '2026-12-27', now)).toBeNull();
});
