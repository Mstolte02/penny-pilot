import { groupKey } from '@/domain/review-groups';
import type { RecurringStream } from '@/domain/suggested-budget';

/**
 * What Penny calls a subscription: a charge that repeats on a regular cycle
 * (weekly, monthly or yearly) at a steady amount, for something you could cancel.
 *
 * - Plaid's own recurring list is consulted first. Our check of the charges adds
 *   monthly, quarterly and yearly ones Plaid missed.
 * - A weekly cycle counts only when Plaid agrees, so a steady coffee run is not a subscription.
 * - Bills are not subscriptions: anything that matches a fixed budget line, a bill
 *   category, or a bill word (rent, insurance, loan...) shows under Bills instead.
 * - A price rise does not drop a subscription. It is flagged.
 */

export type SubscriptionCycle = 'weekly' | 'biweekly' | 'twice-monthly' | 'monthly' | 'quarterly' | 'yearly';

export type SubscriptionRow = {
  date: string;
  item: string;
  type: string;
  category: string;
  subcategory: string | null;
  moneyOut: number;
};

export type Subscription = {
  id: string;
  name: string;
  category: string;
  subcategory: string | null;
  cycle: SubscriptionCycle;
  /** The latest charge. */
  amount: number;
  /** What it costs a month: a yearly charge is divided by 12. */
  monthly: number;
  firstSeen: string;
  lastSeen: string;
  nextExpected?: string;
  active: boolean;
  /** Plaid listed it, Penny's check found it, or both. */
  source: 'plaid' | 'penny' | 'both';
  /** Set when the latest price is higher than the earlier steady price. */
  priceRise: { from: number; to: number } | null;
};

const BILL_CATEGORIES = new Set(['Essentials', 'Debt', 'Income', 'Health', 'Home', 'Transfers']);
const BILL_WORDS = /rent|electric|water|sewer|internet|insurance|loan|utilit|mortgage|payment|tuition/i;
const BILL_PLAID = /^(RENT_AND_UTILITIES|LOAN_PAYMENTS|TRANSFER|INCOME|BANK_FEES)/;

const PLAID_CYCLE: Record<string, SubscriptionCycle> = {
  WEEKLY: 'weekly',
  BIWEEKLY: 'biweekly',
  SEMI_MONTHLY: 'twice-monthly',
  MONTHLY: 'monthly',
  QUARTERLY: 'quarterly',
  ANNUALLY: 'yearly',
  YEARLY: 'yearly',
};

const CYCLE_DAYS: Record<SubscriptionCycle, number> = {
  weekly: 7,
  biweekly: 14,
  'twice-monthly': 15.2,
  monthly: 30.4,
  quarterly: 91.3,
  yearly: 365,
};
const PER_MONTH: Record<SubscriptionCycle, number> = {
  weekly: 52 / 12,
  biweekly: 26 / 12,
  'twice-monthly': 2,
  monthly: 1,
  quarterly: 1 / 3,
  yearly: 1 / 12,
};

function dayNumber(date: string) {
  return Math.round(new Date(`${date}T12:00:00Z`).getTime() / 86400000);
}

function isSteady(amounts: number[]) {
  if (amounts.length === 0) return false;
  const mean = amounts.reduce((sum, value) => sum + value, 0) / amounts.length;
  return mean > 0 && (Math.max(...amounts) - Math.min(...amounts)) / mean < 0.1;
}

export function annualIncrease(subscription: Pick<Subscription, 'cycle' | 'priceRise'>) {
  const rise = subscription.priceRise;
  return rise ? Math.round((rise.to - rise.from) * PER_MONTH[subscription.cycle] * 1200) / 100 : 0;
}

/** Steady, or steady before and after one price rise. */
function readAmounts(amounts: number[]): { steady: boolean; priceRise: Subscription['priceRise'] } {
  // A small step can fit inside normal variation. Require two identical charges on both sides.
  for (let cut = amounts.length - 2; cut >= 2; cut--) {
    const from = amounts[cut - 1];
    const to = amounts[cut];
    if (to > from && to <= from * 1.6 && amounts[cut - 2] === from && amounts.slice(cut).every(n => n === to)) {
      return { steady: true, priceRise: { from, to } };
    }
  }
  if (isSteady(amounts)) return { steady: true, priceRise: null };
  for (let cut = 1; cut < amounts.length; cut += 1) {
    const before = amounts.slice(0, cut);
    const after = amounts.slice(cut);
    if (!isSteady(before) || !isSteady(after)) continue;
    const from = before[before.length - 1];
    const to = after[after.length - 1];
    if (to > from && to <= from * 1.6) return { steady: true, priceRise: { from, to } };
  }
  return { steady: false, priceRise: null };
}

function cycleFromGaps(days: number[]): SubscriptionCycle | null {
  if (days.length < 2) return null;
  const gaps = days.slice(1).map((day, index) => day - days[index]);
  const within = (min: number, max: number) => gaps.every(gap => gap >= min && gap <= max);
  if (within(5, 9)) return 'weekly';
  if (within(25, 35)) return 'monthly';
  // Tolerate one missing month when at least two regular intervals support the pattern.
  const regular = gaps.filter(gap => gap >= 25 && gap <= 35);
  if (regular.length >= 2 && regular.length === gaps.length - 1 &&
      gaps.some(gap => gap >= 55 && gap <= 66)) return 'monthly';
  if (within(85, 97)) return 'quarterly';
  if (within(330, 400)) return 'yearly';
  return null;
}

function nextCharge(dates: string[], cycle: SubscriptionCycle) {
  if (!dates.length) return;
  const last = new Date(dates[dates.length - 1] + 'T12:00:00Z');
  if (!Number.isFinite(last.getTime())) return;
  if (cycle === 'weekly' || cycle === 'biweekly' || cycle === 'twice-monthly') {
    last.setUTCDate(last.getUTCDate() + Math.round(CYCLE_DAYS[cycle]));
    return last.toISOString().slice(0, 10);
  }
  const months = cycle === 'monthly' ? 1 : cycle === 'quarterly' ? 3 : 12;
  const year = last.getUTCFullYear();
  const month = last.getUTCMonth() + months;
  const lastDay = new Date(Date.UTC(year, month + 1, 0)).getUTCDate();
  // A short February should not shift a recurring 31st to the 28th in March.
  const anchor = last.getUTCDate() >= 28
    ? Math.max(...dates.slice(-3).map(date => Number(date.slice(8, 10)))) : last.getUTCDate();
  return new Date(Date.UTC(year, month, Math.min(lastDay, anchor))).toISOString().slice(0, 10);
}

export function detectSubscriptions(
  rows: SubscriptionRow[],
  streams: RecurringStream[],
  isFixedBill: (row: SubscriptionRow) => boolean,
  asOf?: string
): Subscription[] {
  const latest = asOf ?? rows.reduce((max, row) => (row.date > max ? row.date : max), '');
  const latestDay = latest ? dayNumber(latest) : 0;

  const groups = new Map<string, SubscriptionRow[]>();
  for (const row of rows) {
    if (row.type !== 'expense' || !(row.moneyOut > 0) || row.date > latest || !Number.isFinite(dayNumber(row.date))) continue;
    const key = groupKey(row.item);
    if (!key) continue;
    const list = groups.get(key) ?? [];
    list.push(row);
    groups.set(key, list);
  }

  const plaidByKey = new Map<string, RecurringStream>();
  for (const stream of streams) {
    if (stream.direction !== 'outflow') continue;
    if (stream.pfcDetailed && BILL_PLAID.test(stream.pfcDetailed)) continue;
    if (!PLAID_CYCLE[stream.frequency.toUpperCase()]) continue;
    const key = groupKey(stream.merchant);
    if (key) plaidByKey.set(key, stream);
  }

  const isBill = (name: string, sample: SubscriptionRow | null) =>
    BILL_WORDS.test(name) || (sample != null && (BILL_CATEGORIES.has(sample.category) || isFixedBill(sample)));

  const found: Subscription[] = [];
  const keys = new Set([...groups.keys(), ...plaidByKey.keys()]);
  for (const key of keys) {
    const list = (groups.get(key) ?? []).sort((a, b) => a.date.localeCompare(b.date));
    const stream = plaidByKey.get(key) ?? null;
    const sample = list[list.length - 1] ?? null;
    const name = sample?.item ?? stream?.merchant ?? key;
    if (isBill(name, sample)) continue;

    // Penny's own check: a regular cycle at a steady amount.
    const days = Array.from(new Set(list.map((row) => dayNumber(row.date))));
    let ours = cycleFromGaps(days);
    const needed = ours === 'yearly' ? 2 : 3;
    if (ours && (days.length < needed || days.length !== list.length)) ours = null;
    const { steady, priceRise } = readAmounts(list.map((row) => row.moneyOut));
    if (!steady) ours = null;

    const plaidCycle = stream ? PLAID_CYCLE[stream.frequency.toUpperCase()] : null;
    if (ours === 'weekly' && plaidCycle !== 'weekly') ours = null;
    if (!ours && !plaidCycle) continue;

    const cycle = (plaidCycle ?? ours) as SubscriptionCycle;
    const amount = sample?.moneyOut ?? Math.abs(stream?.averageAmount ?? 0);
    if (!(amount > 0)) continue;
    const lastSeen = sample?.date ?? latest;
    // A Plaid stream with no charge in the window yet: trust Plaid's own active flag.
    const sinceSeen = lastSeen ? latestDay - dayNumber(lastSeen) : 0;
    const recent = Number.isFinite(sinceSeen) && sinceSeen <= CYCLE_DAYS[cycle] * 1.5;
    const active = stream ? stream.isActive && (!sample || recent) : recent;

    found.push({
      id: key,
      name,
      category: sample?.category ?? 'Subscriptions',
      subcategory: sample?.subcategory ?? null,
      cycle,
      amount,
      monthly: amount * PER_MONTH[cycle],
      firstSeen: list[0]?.date ?? lastSeen,
      lastSeen,
      nextExpected: active ? nextCharge(list.map(row => row.date), cycle) : undefined,
      active,
      source: stream && ours ? 'both' : stream ? 'plaid' : 'penny',
      priceRise,
    });
  }

  return found.sort((a, b) => b.monthly - a.monthly);
}
