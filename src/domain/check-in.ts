import { dailyLimit, daysFrom, type paydayPlan } from '@/domain/daily-plan';
import { formatMoney, type MobileTransaction, type SafeToSpend } from '@/domain/mobile-finance';

export function dailyReason(safe: SafeToSpend, check: ReturnType<typeof paydayPlan>) {
  const { remaining, daysLeft, todaySpent } = safe;
  const before = dailyLimit(remaining + todaySpent, daysLeft, null);
  const after = dailyLimit(remaining, daysLeft, null);
  const daily = dailyLimit(remaining, daysLeft, check);
  const money = (n: number) => formatMoney(n, 2);
  const activity = Math.abs(todaySpent) < 0.005 ? 'No flexible spending recorded today.'
    : money(Math.abs(todaySpent)) + (todaySpent > 0 ? ' in net purchases' : ' in net credits')
      + ' today ' + (before === after ? 'left the plan at ' + money(after)
        : 'moved the plan from ' + money(before) + ' to ' + money(after)) + ' a day.';
  const reserveImpact = dailyLimit(remaining + safe.appliedSetAside, daysLeft, null) - after;
  const reserve = reserveImpact > 0 ? ' Set-asides reduce the plan by ' + money(reserveImpact) + ' per day.' : '';
  return activity + reserve + (daily < after ? ' Checking after bills and reserves limits you to ' + money(daily) + ' a day until payday.'
    : ' The remaining plan covers ' + daysLeft + (daysLeft === 1 ? ' day.' : ' days.'));
}

type Entry = Pick<MobileTransaction, 'type' | 'category' | 'moneyOut' | 'date'>;

export function categoryTotals(rows: Entry[]) {
  const amounts = new Map<string, number>();
  for (const row of rows) {
    if (row.type !== 'expense') continue;
    const name = row.category || 'Uncategorized';
    amounts.set(name, (amounts.get(name) ?? 0) + Math.round(row.moneyOut * 100));
  }
  return [...amounts].map(([name, cents]) => ({ name, value: cents / 100 })).sort((a, b) => b.value - a.value);
}

export function weekReview(rows: Entry[], now: Date) {
  const today = daysFrom(now, 0);
  const start = daysFrom(now, -6);
  const prior = daysFrom(now, -13);
  const current = categoryTotals(rows.filter(row => row.date >= start && row.date <= today));
  const previous = categoryTotals(rows.filter(row => row.date >= prior && row.date < start));
  const total = current.reduce((sum, row) => sum + row.value, 0);
  const difference = previous.length ? total - previous.reduce((sum, row) => sum + row.value, 0) : null;
  return { current, total, difference };
}

export function biggestChange(current: { name: string; value: number }[], prior: Entry[]) {
  const before = categoryTotals(prior);
  if (!before.length) return null;
  const changes = new Map(before.map(row => [row.name, -row.value]));
  for (const row of current) changes.set(row.name, (changes.get(row.name) ?? 0) + row.value);
  return [...changes].map(([name, delta]) => ({ name, delta }))
    .filter(row => Math.abs(row.delta) >= 0.005)
    .sort((a, b) => Math.abs(b.delta) - Math.abs(a.delta))[0] ?? null;
}
