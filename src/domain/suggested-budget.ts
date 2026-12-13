import { mapPlaidCategory } from '@/services/plaid-category-map';

/**
 * A budget drafted from real history: paycheck-sized income, recurring bills as
 * fixed lines, and everything else as the average month of spending.
 * The current (partial) month is left out once an earlier full month exists.
 */

export type RecurringStream = {
  direction: 'inflow' | 'outflow';
  merchant: string;
  frequency: string;
  averageAmount: number;
  pfcPrimary: string | null;
  pfcDetailed: string | null;
  isActive: boolean;
};

export type SuggestedLine = {
  section: string;
  name: string;
  type: 'fixed' | 'flexible';
  amount: number;
};

export type SuggestedBudget = {
  incomeMonthly: number;
  lines: SuggestedLine[];
};

type SpendRow = {
  date: string;
  item: string;
  type: string;
  category: string;
  subcategory: string | null;
  moneyIn?: number;
  moneyOut: number;
  pending?: boolean;
};

const PAYROLL = /\b(payroll|salary|paycheck|direct deposit|adp|gusto|paychex|wage)\b/i;

export function monthlyFromFrequency(amount: number, frequency: string) {
  switch (frequency.toUpperCase()) {
    case 'WEEKLY':
      return (amount * 52) / 12;
    case 'BIWEEKLY':
      return (amount * 26) / 12;
    case 'SEMI_MONTHLY':
      return amount * 2;
    case 'ANNUALLY':
    case 'ANNUAL':
      return amount / 12;
    default:
      return amount;
  }
}

export function readRecurringStreams(value: unknown): RecurringStream[] {
  let body = value;
  if (typeof body === 'string') {
    try {
      body = JSON.parse(body) as unknown;
    } catch {
      return [];
    }
  }
  const list = Array.isArray(body)
    ? body
    : body && typeof body === 'object' && Array.isArray((body as { streams?: unknown }).streams)
      ? (body as { streams: unknown[] }).streams
      : [];
  return list.filter(isStream);
}

function isStream(value: unknown): value is RecurringStream {
  if (!value || typeof value !== 'object') return false;
  const stream = value as Partial<RecurringStream>;
  return (
    (stream.direction === 'inflow' || stream.direction === 'outflow') &&
    typeof stream.merchant === 'string' &&
    typeof stream.frequency === 'string' &&
    typeof stream.averageAmount === 'number'
  );
}

function monthOf(date: string) {
  return date.slice(0, 7);
}

function currentMonth(now: Date) {
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
}

/** Full months only, once any exist. A brand-new link with one partial month still counts. */
export function closedMonths(dates: string[], now: Date) {
  const months = [...new Set(dates.map(monthOf))].filter((month) => /^\d{4}-\d{2}$/.test(month)).sort();
  const closed = months.filter((month) => month < currentMonth(now));
  return closed.length > 0 ? closed : months;
}

function median(values: number[]) {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  if (sorted.length % 2 === 0) return (sorted[mid - 1] + sorted[mid]) / 2;
  return sorted[mid];
}

function merchantKey(value: string) {
  return value
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

type Bucket = {
  section: string;
  name: string;
  byMonth: Map<string, number>;
};

function recurringMerchants(rows: SpendRow[], months: string[]) {
  const monthSet = new Set(months);
  const groups = new Map<string, { amounts: number[]; dates: string[] }>();
  for (const row of rows) {
    if (row.type !== 'expense' || row.pending || row.moneyOut <= 0) continue;
    if (!monthSet.has(monthOf(row.date))) continue;
    const key = merchantKey(row.item);
    if (!key) continue;
    const group = groups.get(key) ?? { amounts: [], dates: [] };
    group.amounts.push(row.moneyOut);
    group.dates.push(row.date);
    groups.set(key, group);
  }

  const found = new Set<string>();
  for (const [key, group] of groups) {
    const distinctMonths = new Set(group.dates.map(monthOf));
    if (distinctMonths.size < 2 || group.amounts.length < 2) continue;
    const mean = group.amounts.reduce((sum, amount) => sum + amount, 0) / group.amounts.length;
    if (mean <= 0) continue;
    const spread = Math.max(...group.amounts) - Math.min(...group.amounts);
    if (spread / mean > 0.15) continue;
    const sorted = [...group.dates].sort();
    const gaps: number[] = [];
    for (let index = 1; index < sorted.length; index += 1) {
      const previous = Date.parse(`${sorted[index - 1]}T00:00:00Z`);
      const next = Date.parse(`${sorted[index]}T00:00:00Z`);
      if (Number.isFinite(previous) && Number.isFinite(next)) gaps.push((next - previous) / 86_400_000);
    }
    const typical = median(gaps);
    const monthly = typical >= 20 && typical <= 40;
    const weekly = typical >= 5 && typical <= 9;
    if (monthly || weekly) found.add(key);
  }
  return found;
}

function lineKey(section: string, name: string) {
  return `${section}::${name}`;
}

/**
 * Drafts income and category limits from transactions, using Plaid recurring streams
 * when the server has them and the transaction pattern otherwise.
 */
export function suggestBudget(
  transactions: SpendRow[],
  streams: RecurringStream[] = [],
  now: Date = new Date()
): SuggestedBudget {
  const active = streams.filter((stream) => stream.isActive !== false);
  const dated = transactions.filter((row) => !row.pending && row.date);
  const months = closedMonths(
    dated.map((row) => row.date),
    now
  );
  const monthSet = new Set(months);
  const inWindow = (row: SpendRow) => monthSet.has(monthOf(row.date));

  const incomeByMonth = new Map<string, number>();
  const payrollByMonth = new Map<string, number>();
  for (const row of dated) {
    if (row.type !== 'income' || !inWindow(row)) continue;
    const value = typeof row.moneyIn === 'number' && row.moneyIn > 0 ? row.moneyIn : 0;
    if (value <= 0) continue;
    const month = monthOf(row.date);
    incomeByMonth.set(month, (incomeByMonth.get(month) ?? 0) + value);
    if (PAYROLL.test(row.item)) payrollByMonth.set(month, (payrollByMonth.get(month) ?? 0) + value);
  }

  const payrollMonths = [...payrollByMonth.values()];
  const incomeMonths = [...incomeByMonth.values()];
  const streamIncome = active
    .filter((stream) => stream.direction === 'inflow')
    .filter((stream) => stream.pfcPrimary === 'INCOME' || PAYROLL.test(stream.merchant))
    .reduce((sum, stream) => sum + monthlyFromFrequency(stream.averageAmount, stream.frequency), 0);
  const incomeMonthly = Math.round(
    streamIncome > 0 ? streamIncome : median(payrollMonths.length > 0 ? payrollMonths : incomeMonths)
  );

  const recurringKeys = recurringMerchants(dated, months);
  for (const stream of active) {
    if (stream.direction === 'outflow') recurringKeys.add(merchantKey(stream.merchant));
  }

  const buckets = new Map<string, Bucket>();
  const fixedKeys = new Set<string>();

  const addSpend = (section: string, name: string, month: string, amount: number, fixed: boolean) => {
    if (!section || section === 'Uncategorized' || section === 'Transfers' || section === 'Income') return;
    const key = lineKey(section, name || 'General');
    const bucket = buckets.get(key) ?? { section, name: name || 'General', byMonth: new Map() };
    bucket.byMonth.set(month, (bucket.byMonth.get(month) ?? 0) + amount);
    buckets.set(key, bucket);
    if (fixed) fixedKeys.add(key);
  };

  for (const row of dated) {
    if (row.type !== 'expense' || !inWindow(row)) continue;
    if (!row.category || row.category === 'Uncategorized' || row.category === 'Transfers') continue;
    const fixed = recurringKeys.has(merchantKey(row.item));
    addSpend(row.category, row.subcategory ?? 'General', monthOf(row.date), row.moneyOut, fixed);
  }

  for (const stream of active) {
    if (stream.direction !== 'outflow') continue;
    const mapped = mapPlaidCategory(stream.pfcDetailed, stream.pfcPrimary);
    if (!mapped?.category) continue;
    const key = lineKey(mapped.category, mapped.subcategory ?? 'General');
    fixedKeys.add(key);
    if (!buckets.has(key)) {
      const bucket: Bucket = { section: mapped.category, name: mapped.subcategory ?? 'General', byMonth: new Map() };
      const monthly = monthlyFromFrequency(stream.averageAmount, stream.frequency);
      for (const month of months) bucket.byMonth.set(month, monthly);
      buckets.set(key, bucket);
    }
  }

  const divisor = Math.max(months.length, 1);
  const lines: SuggestedLine[] = [];
  for (const [key, bucket] of buckets) {
    let total = 0;
    for (const month of months) total += bucket.byMonth.get(month) ?? 0;
    const amount = Math.round(total / divisor);
    if (amount <= 0) continue;
    lines.push({
      section: bucket.section,
      name: bucket.name,
      type: fixedKeys.has(key) ? 'fixed' : 'flexible',
      amount,
    });
  }

  lines.sort((a, b) => {
    if (a.type !== b.type) return a.type === 'fixed' ? -1 : 1;
    return b.amount - a.amount;
  });

  return { incomeMonthly, lines };
}

export type AmountLine = { id: string; amount: number };

/**
 * Blank plans (including the untouched $0 template) take the draft as-is.
 * A draft Penny already applied keeps updating lines the person has not changed.
 * A plan they built themselves only fills a matching $0 line.
 */
export function applySuggestedPlan<T extends AmountLine>(
  current: T[],
  next: T[],
  previousAuto: AmountLine[] | null,
  options: { addLines: boolean }
): T[] {
  const blank = current.length === 0 || current.every((line) => line.amount === 0);
  if (blank) return next;
  if (!previousAuto) {
    const nextById = new Map(next.map((line) => [line.id, line]));
    return current.map((line) => (line.amount === 0 && nextById.has(line.id) ? (nextById.get(line.id) as T) : line));
  }
  const auto = new Map(previousAuto.map((line) => [line.id, line.amount]));
  const nextById = new Map(next.map((line) => [line.id, line]));
  const seen = new Set<string>();
  const merged = current.map((line) => {
    seen.add(line.id);
    const updated = nextById.get(line.id);
    const autoAmount = auto.get(line.id);
    if (updated && autoAmount !== undefined && line.amount === autoAmount) return updated;
    return line;
  });
  if (options.addLines) {
    for (const line of next) {
      if (!seen.has(line.id)) merged.push(line);
    }
  }
  return merged;
}

/**
 * Which amounts Penny still owns after a draft.
 * An edited line keeps its previous auto amount, so the next draft can see that
 * the person changed it. Recording the edited amount would make the following
 * draft treat that edit as Penny's and replace it.
 */
export function rememberAutoPlan(
  drafted: readonly AmountLine[],
  suggestion: readonly AmountLine[],
  previousAuto: readonly AmountLine[] | null
): AmountLine[] {
  const suggested = new Map(suggestion.map((line) => [line.id, line.amount]));
  const prior = new Map((previousAuto ?? []).map((line) => [line.id, line.amount]));
  const remembered: AmountLine[] = [];
  for (const line of drafted) {
    const autoAmount = prior.get(line.id);
    const suggestedAmount = suggested.get(line.id);
    // The draft applied this suggestion, including a line the person has not changed.
    if (suggestedAmount !== undefined && line.amount === suggestedAmount) {
      remembered.push({ id: line.id, amount: suggestedAmount });
      continue;
    }
    // The amount is neither the old draft nor the new one, so the person set it.
    // Keep the old draft amount so the next pass can still tell those apart.
    if (autoAmount !== undefined && line.amount !== autoAmount) {
      remembered.push({ id: line.id, amount: autoAmount });
      continue;
    }
    if (autoAmount !== undefined) remembered.push({ id: line.id, amount: autoAmount });
  }
  return remembered;
}
