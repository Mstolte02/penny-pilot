import { todayLocal, type MobileTransaction } from '@/domain/mobile-finance';

export function milestone(current: number, target: number) {
  const cents = Math.max(0, Math.round(current * 100));
  const total = Math.round(target * 100);
  if (!Number.isSafeInteger(total) || total <= 0 || !Number.isSafeInteger(cents)) return null;
  const stops = [25, 50, 75, 100].map(percent => {
    const amount = Math.ceil(total * percent / 100);
    return { percent, reached: cents >= amount, left: Math.max(0, amount - cents) / 100 };
  });
  const next = stops.find(stop => !stop.reached);
  return { stops, next, percent: Math.min(100, Math.floor(cents * 100 / total)) };
}

// Compare equal calendar windows. A missing category is not evidence of zero spending.
export function spendingChange(rows: MobileTransaction[], now: Date) {
  const periods = Array.from({ length: 4 }, (_, offset) =>
    new Date(now.getFullYear(), now.getMonth() - offset, 1, 12));
  const keys = periods.map(date => todayLocal(date).slice(0, 7));
  const through = Math.min(now.getDate(), ...periods.map(date =>
    new Date(date.getFullYear(), date.getMonth() + 1, 0).getDate()));
  const groups = new Map<string, Map<string, number>>();
  for (const row of rows) {
    const month = row.date.slice(0, 7);
    if (row.type !== 'expense' || !keys.includes(month) || Number(row.date.slice(8)) > through ||
        !row.category || ['Income', 'Transfers', 'Uncategorized'].includes(row.category)) continue;
    const totals = groups.get(row.category) ?? new Map<string, number>();
    totals.set(month, (totals.get(month) ?? 0) + Math.round(row.moneyOut * 100));
    groups.set(row.category, totals);
  }
  let best: { category: string; current: number; usual: number; delta: number; months: number; through: number } | null = null;
  for (const [category, totals] of groups) {
    const current = totals.get(keys[0]);
    if (current == null || current < 0) continue;
    const prior = keys.slice(1).flatMap(key => totals.has(key) ? [totals.get(key)!] : []);
    if (prior.length < 2) continue;
    const usual = Math.round(prior.reduce((sum, amount) => sum + amount, 0) / prior.length);
    const delta = current - usual;
    if (usual <= 0 || Math.abs(delta) < Math.max(1000, usual * 0.1)) continue;
    if (!best || Math.abs(delta) > Math.abs(best.delta * 100)) {
      best = { category, current: current / 100, usual: usual / 100, delta: delta / 100, months: prior.length, through };
    }
  }
  return best;
}
