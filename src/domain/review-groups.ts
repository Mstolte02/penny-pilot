/**
 * Batch review: puts rows that wait for review into one group per merchant, and
 * picks one suggestion per group. The person accepts a whole group with one tap.
 *
 * Suggestion order: what the person picked before for this merchant, then the AI
 * guess, then the bank's own category. Only "sure" groups go into Accept all.
 */

import { normalizeMerchantKey, type MerchantChoice } from '@/services/merchant-memory';

export type ReviewRow = {
  id: string;
  date: string;
  item: string;
  moneyOut: number;
  category: string;
  subcategory: string | null;
};

export type AiGuess = {
  category: string;
  subcategory: string | null;
  confidence: 'high' | 'low';
};

export type SuggestionSource = 'you' | 'ai' | 'bank';

export type GroupSuggestion = MerchantChoice & {
  source: SuggestionSource;
  /** True when Accept all may apply it without a look. */
  sure: boolean;
};

export type ReviewGroup = {
  key: string;
  /** The name the bank uses most for this merchant. */
  merchant: string;
  ids: string[];
  total: number;
  latestDate: string;
  suggestion: GroupSuggestion | null;
};

export type ReviewGroupInput = {
  remembered: (merchant: string) => MerchantChoice | null;
  /** AI guesses saved on the phone, by merchant key. */
  aiGuesses: Record<string, AiGuess>;
  /** False for a category or subcategory that is not in the budget any more. */
  isKnownCategory: (category: string, subcategory: string | null) => boolean;
};

/** Money sent to people or taken as cash can be anything, so each row is asked alone. */
const ONE_AT_A_TIME = /\b(venmo|zelle|cash ?app|square cash|paypal|apple cash|atm|cash withdrawal|withdrawal|check \d*|cheque)\b/i;

/** Merchant key without store numbers, so "KROGER #123" and "Kroger 4567" share a group. */
export function groupKey(item: string) {
  const key = normalizeMerchantKey(item);
  return key.replace(/\b\d+\b/g, ' ').replace(/\s+/g, ' ').trim() || key;
}

export function needsOneAtATime(item: string) {
  return ONE_AT_A_TIME.test(item) || normalizeMerchantKey(item) === '';
}

function pickSuggestion(merchant: string, key: string, rows: ReviewRow[], input: ReviewGroupInput) {
  const mine = input.remembered(merchant);
  if (mine && input.isKnownCategory(mine.category, mine.subcategory)) {
    return { ...mine, source: 'you', sure: true } satisfies GroupSuggestion;
  }
  const guess = input.aiGuesses[key];
  if (guess && input.isKnownCategory(guess.category, guess.subcategory)) {
    return {
      category: guess.category,
      subcategory: guess.subcategory,
      source: 'ai',
      sure: guess.confidence === 'high',
    } satisfies GroupSuggestion;
  }
  const bank = rows.find(
    (row) => row.category && row.category !== 'Uncategorized' && input.isKnownCategory(row.category, row.subcategory)
  );
  if (bank) {
    return { category: bank.category, subcategory: bank.subcategory, source: 'bank', sure: false } satisfies GroupSuggestion;
  }
  return null;
}

function mostUsedName(rows: ReviewRow[]) {
  const counts = new Map<string, number>();
  for (const row of rows) {
    const name = row.item.trim();
    counts.set(name, (counts.get(name) ?? 0) + 1);
  }
  return [...counts.entries()].sort((a, b) => b[1] - a[1] || a[0].length - b[0].length)[0]?.[0] ?? '';
}

export function buildReviewGroups(rows: ReviewRow[], input: ReviewGroupInput) {
  const oneAtATime: ReviewRow[] = [];
  const byKey = new Map<string, ReviewRow[]>();
  for (const row of rows) {
    if (needsOneAtATime(row.item)) {
      oneAtATime.push(row);
      continue;
    }
    const key = groupKey(row.item);
    const list = byKey.get(key) ?? [];
    list.push(row);
    byKey.set(key, list);
  }

  const groups: ReviewGroup[] = [];
  for (const [key, list] of byKey) {
    const merchant = mostUsedName(list);
    groups.push({
      key,
      merchant,
      ids: list.map((row) => row.id),
      total: Math.round(list.reduce((sum, row) => sum + Math.abs(row.moneyOut || 0), 0) * 100) / 100,
      latestDate: list.reduce((latest, row) => (row.date > latest ? row.date : latest), ''),
      suggestion: pickSuggestion(merchant, key, list, input),
    });
  }
  groups.sort((a, b) => b.ids.length - a.ids.length || b.total - a.total || a.merchant.localeCompare(b.merchant));
  return { groups, oneAtATime };
}

/** Groups Accept all may apply: every sure one. */
export function sureGroups(groups: ReviewGroup[]) {
  return groups.filter((group) => group.suggestion?.sure);
}

/** Merchant names worth asking the AI about: no choice of the person's and no saved guess. */
export function merchantsToAsk(groups: ReviewGroup[], limit = 60) {
  return groups
    .filter((group) => !group.suggestion || group.suggestion.source === 'bank')
    .slice(0, limit)
    .map((group) => ({ key: group.key, merchant: group.merchant }));
}
