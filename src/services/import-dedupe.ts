import type { StoredTransaction } from '@/services/finance-store';

/**
 * Matches imported (CSV/XLS) rows against rows Penny already has, so one purchase
 * is never counted twice when a person imports a file and also links the bank,
 * or imports the same file again.
 *
 * Two rows are the same purchase when all of these are true:
 *   - the same direction (money out or money in),
 *   - the same amount to the cent,
 *   - dates no more than 2 days apart against a bank row (posting lag), or the
 *     same date against an earlier import (the same bank export has no lag),
 *   - merchant text that loosely agrees (a shared word such as "starbucks").
 * Matching is one-to-one: one existing row absorbs at most one imported row, so
 * two $5 coffees on the same day stay two unless the other side also has two.
 *
 * Which copy wins: the bank (Plaid) row always wins. It carries Plaid's category,
 * pending state and a stable id that later syncs update. The imported copy is
 * dropped, in both orders:
 *   - import after the bank is linked: dropRowsAlreadyPresent() drops the import
 *     before it is added;
 *   - bank rows that arrive after an import: mergeBankRowsOverImports() drops the
 *     imported copies when the new bank rows are merged in.
 */

export type DedupeRow = Pick<
  StoredTransaction,
  'id' | 'date' | 'item' | 'amount' | 'moneyIn' | 'moneyOut' | 'type' | 'source'
> & { pending?: boolean };

export type DedupeMatch = {
  /** The imported row that was dropped. */
  droppedId: string;
  /** The row that already covers it. */
  matchedId: string;
  matchedSource: StoredTransaction['source'];
};

export type DedupeResult<T> = {
  kept: T[];
  dropped: T[];
  matches: DedupeMatch[];
  /** Dropped because a bank row already covers them ("12 already in your bank feed"). */
  alreadyInBank: number;
  /** Dropped because an earlier import already has them. */
  alreadyImported: number;
};

/** Posting lag between a card swipe and the date a bank (or its export) shows. */
export const BANK_MATCH_WINDOW_DAYS = 2;

const DAY_MS = 86400000;

function dayNumber(date: string): number | null {
  const match = date.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (!match) return null;
  return Math.round(Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3])) / DAY_MS);
}

function cents(row: DedupeRow) {
  const value = row.amount !== 0 ? row.amount : row.moneyOut !== 0 ? row.moneyOut : row.moneyIn;
  return Math.round(Math.abs(value) * 100);
}

/** Money out or money in. A refund has a positive amount (money back), like the bank path. */
function direction(row: DedupeRow): 'in' | 'out' {
  if (row.amount < 0) return 'out';
  if (row.amount > 0) return 'in';
  return row.moneyOut > 0 ? 'out' : 'in';
}

/** Card and bank noise that says nothing about who was paid. */
const NOISE = new Set([
  'pos', 'purchase', 'debit', 'credit', 'card', 'checkcard', 'visa', 'mastercard', 'ach', 'ppd', 'web', 'id',
  'sq', 'tst', 'sp', 'pp', 'www', 'com', 'net', 'org', 'inc', 'llc', 'ltd', 'co', 'corp', 'the', 'and',
  'store', 'stores', 'mkt', 'mktp', 'mktplace', 'marketplace', 'recurring', 'online', 'mobile', 'pending',
  'transaction', 'trans', 'des', 'indn', 'ref', 'conf', 'usa', 'us',
]);
/** Words that only say "a payment or transfer happened". Matched only when neither side names a payee. */
const WEAK = new Set(['payment', 'pmt', 'autopay', 'automatic', 'thank', 'you', 'transfer', 'xfer', 'epay', 'epayment', 'received']);
const ALIASES: Record<string, string> = { amzn: 'amazon', wal: 'walmart', wm: 'walmart', mcdonalds: 'mcdonald' };

function words(text: string) {
  const strong: string[] = [];
  const weak: string[] = [];
  const cleaned = text
    .toLowerCase()
    .replace(/'/g, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
  for (const raw of cleaned.split(' ')) {
    if (!raw || /^\d+$/.test(raw)) continue;
    const word = ALIASES[raw] ?? raw;
    if (NOISE.has(word)) continue;
    if (WEAK.has(word)) weak.push(word);
    else if (word.length >= 3) strong.push(word);
  }
  return { strong, weak };
}

function sameWord(a: string, b: string) {
  if (a === b) return true;
  // "starbuck" vs "starbucks", "walgreen" vs "walgreens".
  return a.length >= 5 && b.length >= 5 && (a.startsWith(b) || b.startsWith(a));
}

/** Loose merchant match: one shared payee word, or two payee-less payment rows. */
export function merchantsAgree(a: string, b: string) {
  const left = words(a);
  const right = words(b);
  if (left.strong.some((word) => right.strong.some((other) => sameWord(word, other)))) return true;
  if (left.strong.length === 0 && right.strong.length === 0) {
    if (left.weak.some((word) => right.weak.includes(word))) return true;
    return left.weak.length === 0 && right.weak.length === 0 && a.trim().toLowerCase() === b.trim().toLowerCase();
  }
  return false;
}

/**
 * Pairs incoming rows with existing rows one-to-one. Closest dates pair first, so
 * a lag of 0 days beats a lag of 2 when two candidates exist.
 */
function pairRows(
  incoming: DedupeRow[],
  existing: DedupeRow[],
  windowFor: (existing: DedupeRow) => number | null
): Map<number, number> {
  const byKey = new Map<string, number[]>();
  existing.forEach((row, index) => {
    if (windowFor(row) === null) return;
    const key = `${direction(row)}|${cents(row)}`;
    const list = byKey.get(key);
    if (list) list.push(index);
    else byKey.set(key, [index]);
  });

  const candidates: { incoming: number; existing: number; gap: number }[] = [];
  incoming.forEach((row, incomingIndex) => {
    const day = dayNumber(row.date);
    if (day === null || cents(row) === 0) return;
    for (const existingIndex of byKey.get(`${direction(row)}|${cents(row)}`) ?? []) {
      const other = existing[existingIndex];
      const otherDay = dayNumber(other.date);
      const window = windowFor(other);
      if (otherDay === null || window === null) continue;
      const gap = Math.abs(day - otherDay);
      if (gap > window) continue;
      if (!merchantsAgree(row.item, other.item)) continue;
      candidates.push({ incoming: incomingIndex, existing: existingIndex, gap });
    }
  });

  candidates.sort((a, b) => a.gap - b.gap || a.incoming - b.incoming || a.existing - b.existing);
  const pairs = new Map<number, number>();
  const used = new Set<number>();
  for (const candidate of candidates) {
    if (pairs.has(candidate.incoming) || used.has(candidate.existing)) continue;
    pairs.set(candidate.incoming, candidate.existing);
    used.add(candidate.existing);
  }
  return pairs;
}

function splitByPairs<T extends DedupeRow>(
  incoming: T[],
  existing: DedupeRow[],
  pairs: Map<number, number>
): DedupeResult<T> {
  const kept: T[] = [];
  const dropped: T[] = [];
  const matches: DedupeMatch[] = [];
  let alreadyInBank = 0;
  let alreadyImported = 0;
  incoming.forEach((row, index) => {
    const match = pairs.get(index);
    if (match === undefined) {
      kept.push(row);
      return;
    }
    const other = existing[match];
    dropped.push(row);
    matches.push({ droppedId: row.id, matchedId: other.id, matchedSource: other.source });
    if (other.source === 'bank') alreadyInBank += 1;
    else alreadyImported += 1;
  });
  return { kept, dropped, matches, alreadyInBank, alreadyImported };
}

/**
 * Import direction: drops the imported rows that a bank row or an earlier import
 * already covers. Manual and sample rows never absorb an import.
 * Call it on the parsed file before the rows are added to the store.
 */
export function dropRowsAlreadyPresent<T extends DedupeRow>(
  imported: T[],
  existing: DedupeRow[]
): DedupeResult<T> {
  const pairs = pairRows(imported, existing, (row) =>
    row.source === 'bank' ? BANK_MATCH_WINDOW_DAYS : row.source === 'import' ? 0 : null
  );
  return splitByPairs(imported, existing, pairs);
}

/**
 * Bank direction: merges a fresh set of bank rows into the store and drops the
 * imported rows that the NEW bank rows cover. The bank copy wins.
 *
 * Only bank rows that were not in the store before can absorb an import. Without
 * that rule, a bank row that already absorbed one of two same-day coffees would
 * absorb the second one on the next sync. A posted row that replaces a pending row
 * the store already had is not new either: the pending row had its chance.
 *
 * Returns the full next transaction list: every non-bank row that survives, then
 * the bank rows (the same shape finance-store already builds).
 */
export function mergeBankRowsOverImports<T extends DedupeRow>(
  previous: T[],
  bankRows: T[]
): DedupeResult<T> & { transactions: T[] } {
  const previousBank = previous.filter((row) => row.source === 'bank');
  const previousIds = new Set(previousBank.map((row) => row.id));
  const nextIds = new Set(bankRows.map((row) => row.id));
  const arrived = bankRows.filter((row) => !previousIds.has(row.id));

  // Pending rows that left this sync were most likely posted as one of the arrived rows.
  const settledPending = previousBank.filter((row) => row.pending && !nextIds.has(row.id));
  const settledPairs = pairRows(settledPending, arrived, () => BANK_MATCH_WINDOW_DAYS);
  const replacing = new Set(settledPairs.values());
  const absorbers = arrived.filter((_, index) => !replacing.has(index));

  const others = previous.filter((row) => row.source !== 'bank');
  const imports = others.filter((row) => row.source === 'import');
  const pairs = pairRows(imports, absorbers, () => BANK_MATCH_WINDOW_DAYS);
  const result = splitByPairs(imports, absorbers, pairs);
  const droppedIds = new Set(result.dropped.map((row) => row.id));

  return {
    ...result,
    kept: others.filter((row) => !droppedIds.has(row.id)),
    transactions: [...others.filter((row) => !droppedIds.has(row.id)), ...bankRows],
  };
}
