import type { RecurringStream } from '@/domain/suggested-budget';

export type SetAsideKind = 'yearly' | 'planned';

export type SetAsideItem = {
  id: string;
  name: string;
  monthlyAmount: number;
  annualAmount: number;
  kind: SetAsideKind;
  /** YYYY-MM-DD for a planned cost. Absent for a yearly charge. */
  date?: string;
};

/** Ids the person turned off. Kept off the plan snapshot so save and conflict logic stay as they are. */
export const SET_ASIDE_OFF_KEY = 'penny:setAsideOff';

const YEARLY_FREQUENCY = new Set(['ANNUALLY', 'ANNUAL', 'YEARLY']);

function merchantKey(value: string) {
  return value
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function localDay(now: Date) {
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
}

function roundMoney(value: number) {
  return Math.round(value * 100) / 100;
}

export function isYearlyFrequency(frequency: string) {
  return YEARLY_FREQUENCY.has(frequency.toUpperCase());
}

/** Plaid streams already marked yearly. The monthly amount is the annual charge divided by 12. */
export function yearlyFromStreams(streams: RecurringStream[]): SetAsideItem[] {
  const items: SetAsideItem[] = [];
  for (const stream of streams) {
    if (stream.direction !== 'outflow' || stream.isActive === false) continue;
    if (!isYearlyFrequency(stream.frequency) || !(stream.averageAmount > 0)) continue;
    const name = stream.merchant.trim() || 'Yearly charge';
    items.push({
      id: `yearly:${merchantKey(name)}`,
      name,
      annualAmount: roundMoney(stream.averageAmount),
      monthlyAmount: roundMoney(stream.averageAmount / 12),
      kind: 'yearly',
    });
  }
  return items;
}

type Charge = { date: string; item: string; type: string; moneyOut: number };

/**
 * The same merchant about a year apart, with a similar amount, is a yearly charge
 * even when Plaid did not label the frequency.
 */
export function yearlyFromCharges(transactions: Charge[], now: Date = new Date()): SetAsideItem[] {
  const groups = new Map<string, { name: string; charges: { date: string; amount: number }[] }>();
  for (const row of transactions) {
    if (row.type !== 'expense' || !(row.moneyOut > 0)) continue;
    const key = merchantKey(row.item);
    if (!key) continue;
    const group = groups.get(key) ?? { name: row.item.trim(), charges: [] };
    group.charges.push({ date: row.date, amount: row.moneyOut });
    groups.set(key, group);
  }

  const items: SetAsideItem[] = [];
  const today = localDay(now);
  for (const [key, group] of groups) {
    const charges = [...group.charges].sort((a, b) => a.date.localeCompare(b.date));
    // A merchant you also pay more often (a store, a monthly plan) is not a yearly charge.
    const days = charges.map((charge) => Date.parse(`${charge.date}T00:00:00Z`));
    const frequent = days.some((day, index) => index > 0 && Number.isFinite(day) && day - days[index - 1] < 200 * 86_400_000);
    if (frequent) continue;
    let matched: { date: string; amount: number } | null = null;
    for (let index = 1; index < charges.length; index += 1) {
      const previous = Date.parse(`${charges[index - 1].date}T00:00:00Z`);
      const next = Date.parse(`${charges[index].date}T00:00:00Z`);
      if (!Number.isFinite(previous) || !Number.isFinite(next)) continue;
      const days = (next - previous) / 86_400_000;
      const amountGap = Math.abs(charges[index].amount - charges[index - 1].amount);
      const typical = Math.max(charges[index].amount, charges[index - 1].amount);
      if (days >= 300 && days <= 430 && amountGap <= Math.max(5, typical * 0.15)) {
        matched = charges[index];
      }
    }
    if (!matched || matched.date > today) continue;
    items.push({
      id: `year-apart:${key}`,
      name: group.name,
      annualAmount: roundMoney(matched.amount),
      monthlyAmount: roundMoney(matched.amount / 12),
      kind: 'yearly',
    });
  }
  return items;
}

// Count this month, but don't rely on income arriving in the month a bill is due.
export function fundingMonths(date: string, month: string) {
  const [year, due] = date.split('-').map(Number);
  const [currentYear, current] = month.split('-').map(Number);
  return Math.max(1, (year - currentYear) * 12 + due - current);
}

export function plannedSetAsides(
  expenses: { id: string; name: string; date: string; amount: number; saved?: number; startMonth?: string }[],
  now: Date = new Date()
): SetAsideItem[] {
  const month = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
  const today = localDay(now);
  const items: SetAsideItem[] = [];
  for (const expense of expenses) {
    if (!(expense.amount > 0) || !expense.date) continue;
    // Once the day has come, the purchase itself counts as spending. Holding the
    // money back as well would count it twice.
    if (expense.date.slice(0, 10) < today) continue;
    // Legacy plans have no savings history. Keep their original installments.
    // Updated plans only credit savings the person has confirmed.
    const start = expense.startMonth && expense.startMonth <= month ? expense.startMonth : month;
    const [nowYear, nowMonth] = start.split('-').map(Number);
    const [year, monthNumber] = expense.date.split('-').map(Number);
    const months = Math.max(1, (year - nowYear) * 12 + monthNumber - nowMonth + 1);
    const cents = Math.max(0, Math.round(expense.amount * 100) - Math.round(Math.max(0, expense.saved ?? 0) * 100));
    const monthlyAmount = expense.saved == null
      ? roundMoney(expense.amount / months)
      : Math.ceil(cents / fundingMonths(expense.date, month)) / 100;
    items.push({
      id: expense.id,
      name: expense.name,
      annualAmount: roundMoney(expense.amount),
      monthlyAmount,
      kind: 'planned',
      date: expense.date,
    });
  }
  return items;
}

/** Streams win when the same merchant was also spotted a year apart. */
export function mergeSetAsides(streams: SetAsideItem[], charges: SetAsideItem[], planned: SetAsideItem[]) {
  const seen = new Set<string>();
  const merged: SetAsideItem[] = [];
  for (const item of [...streams, ...charges, ...planned]) {
    const key = item.kind === 'planned' ? item.id : merchantKey(item.name);
    if (seen.has(key)) continue;
    seen.add(key);
    merged.push(item);
  }
  return merged;
}

/** Merchants of the yearly costs that are turned on. Their charges come out of the set-aside. */
export function setAsideMerchants(items: SetAsideItem[], disabledIds: ReadonlySet<string> = new Set()) {
  return items.filter((item) => item.kind === 'yearly' && !disabledIds.has(item.id)).map((item) => item.name);
}

export function monthlySetAsideTotal(items: SetAsideItem[], disabledIds: ReadonlySet<string> = new Set()) {
  return items.reduce((sum, item) => (disabledIds.has(item.id) ? sum : sum + item.monthlyAmount), 0);
}

/**
 * Drop a fixed draft line that is the monthly slice of a yearly charge, so the
 * set-aside is not also counted as a bill.
 */
export function omitYearlyBillLines<T extends { name: string; type: string; amount: number }>(
  lines: T[],
  yearly: SetAsideItem[]
): T[] {
  const remaining = yearly.filter((item) => item.kind === 'yearly');
  const used = new Set<string>();
  return lines.filter((line) => {
    if (line.type !== 'fixed') return true;
    const match = remaining.find((item) => {
      if (used.has(item.id)) return false;
      const close = Math.abs(line.amount - item.monthlyAmount) <= Math.max(1, item.monthlyAmount * 0.15);
      const named =
        merchantKey(line.name) === merchantKey(item.name) ||
        merchantKey(line.name).includes(merchantKey(item.name)) ||
        merchantKey(item.name).includes(merchantKey(line.name));
      return close && (named || Math.abs(line.amount - item.monthlyAmount) <= 1);
    });
    if (!match) return true;
    used.add(match.id);
    return false;
  });
}
