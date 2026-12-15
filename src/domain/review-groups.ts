/**
 * Batch review: puts rows that wait for review into groups by merchant, and picks
 * one suggestion per group. The person accepts a whole group with one tap.
 *
 * The AI sees every signal for a merchant at once (amounts, the bank's category,
 * the person's earlier pick) and may split a merchant by amount, so a gas station
 * can be gas over $15 and snacks under. A group is "sure", and goes into Accept
 * all, when the AI agrees with the person's earlier pick, or is confident and the
 * person never picked. Before the AI answers, the person's earlier pick stands.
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

export type AiGuessPart = MerchantChoice & { confidence: 'high' | 'low' };

export type AiGuess = {
  splitAt: number | null;
  over: AiGuessPart;
  under: AiGuessPart | null;
};

export type GroupSuggestion = MerchantChoice & {
  /** True when Accept all may apply it without a look. */
  sure: boolean;
  /** True when the AI matches the person's earlier pick: Penny files these by itself. */
  agreed: boolean;
};

export type ReviewGroup = {
  key: string;
  /** The key of the whole merchant, shared by both halves of a split. */
  merchantKey: string;
  /** The name the bank uses most for this merchant. */
  merchant: string;
  /** "$15 and up" or "under $15" when the merchant is split by amount. */
  band: string | null;
  ids: string[];
  total: number;
  latestDate: string;
  suggestion: GroupSuggestion | null;
};

/** One merchant to send to the AI, with every signal the phone has. */
export type MerchantToAsk = {
  key: string;
  merchant: string;
  amounts: number[];
  bankCategory: string | null;
  yourPick: string | null;
};

export type ReviewGroupInput = {
  remembered: (merchant: string) => MerchantChoice | null;
  /** AI guesses saved on the phone, by merchant key. */
  aiGuesses: Record<string, AiGuess>;
  /** False for a category or subcategory that is not in the budget any more. */
  isKnownCategory: (category: string, subcategory: string | null) => boolean;
};

const MAX_ASK = 60;
const MAX_AMOUNTS = 25;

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

export function choiceLabel(choice: MerchantChoice) {
  return choice.subcategory ? `${choice.category} › ${choice.subcategory}` : choice.category;
}

function sameChoice(a: MerchantChoice, b: MerchantChoice) {
  return a.category === b.category && (a.subcategory ?? null) === (b.subcategory ?? null);
}

function suggest(
  part: AiGuessPart | null,
  mine: MerchantChoice | null,
  bank: MerchantChoice | null,
  input: ReviewGroupInput
): GroupSuggestion | null {
  const known = (choice: MerchantChoice | null) =>
    choice != null && input.isKnownCategory(choice.category, choice.subcategory) ? choice : null;
  const ai = known(part);
  const yours = known(mine);
  if (ai) {
    const agrees = yours != null && sameChoice(ai, yours);
    return {
      category: ai.category,
      subcategory: ai.subcategory,
      sure: agrees || (yours == null && part?.confidence === 'high'),
      agreed: agrees,
    };
  }
  if (yours) return { ...yours, sure: true, agreed: false };
  const fromBank = known(bank);
  return fromBank ? { ...fromBank, sure: false, agreed: false } : null;
}

function mostUsedName(rows: ReviewRow[]) {
  const counts = new Map<string, number>();
  for (const row of rows) {
    const name = row.item.trim();
    counts.set(name, (counts.get(name) ?? 0) + 1);
  }
  return [...counts.entries()].sort((a, b) => b[1] - a[1] || a[0].length - b[0].length)[0]?.[0] ?? '';
}

function bankChoice(rows: ReviewRow[]): MerchantChoice | null {
  const row = rows.find((candidate) => candidate.category && candidate.category !== 'Uncategorized');
  return row ? { category: row.category, subcategory: row.subcategory } : null;
}

function makeGroup(
  key: string,
  merchantKey: string,
  merchant: string,
  band: string | null,
  rows: ReviewRow[],
  suggestion: GroupSuggestion | null
): ReviewGroup {
  return {
    key,
    merchantKey,
    merchant,
    band,
    ids: rows.map((row) => row.id),
    total: Math.round(rows.reduce((sum, row) => sum + Math.abs(row.moneyOut || 0), 0) * 100) / 100,
    latestDate: rows.reduce((latest, row) => (row.date > latest ? row.date : latest), ''),
    suggestion,
  };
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
  const toAsk: (MerchantToAsk & { count: number })[] = [];
  for (const [key, list] of byKey) {
    const merchant = mostUsedName(list);
    const mine = input.remembered(merchant);
    const bank = bankChoice(list);
    const guess = input.aiGuesses[key];

    if (!guess) {
      toAsk.push({
        key,
        merchant,
        count: list.length,
        amounts: list.slice(0, MAX_AMOUNTS).map((row) => Math.round(Math.abs(row.moneyOut || 0))),
        bankCategory: bank ? choiceLabel(bank) : null,
        yourPick: mine ? choiceLabel(mine) : null,
      });
    }

    if (guess?.splitAt != null && guess.under) {
      const cut = guess.splitAt;
      const over = list.filter((row) => Math.abs(row.moneyOut || 0) >= cut);
      const under = list.filter((row) => Math.abs(row.moneyOut || 0) < cut);
      if (over.length > 0 && under.length > 0) {
        groups.push(
          makeGroup(`${key}|over`, key, merchant, `$${cut} and up`, over, suggest(guess.over, mine, bank, input)),
          makeGroup(`${key}|under`, key, merchant, `under $${cut}`, under, suggest(guess.under, mine, bank, input))
        );
        continue;
      }
      const part = over.length > 0 ? guess.over : guess.under;
      groups.push(makeGroup(key, key, merchant, null, list, suggest(part, mine, bank, input)));
      continue;
    }
    groups.push(makeGroup(key, key, merchant, null, list, suggest(guess?.over ?? null, mine, bank, input)));
  }

  groups.sort((a, b) => b.ids.length - a.ids.length || b.total - a.total || a.merchant.localeCompare(b.merchant));
  const ask = toAsk
    .sort((a, b) => b.count - a.count)
    .slice(0, MAX_ASK)
    .map(({ count: _count, ...entry }) => entry);
  return { groups, oneAtATime, toAsk: ask };
}

type SortedRow = {
  item: string;
  type: string;
  source?: string;
  category: string;
  subcategory: string | null;
  categorySource?: string;
  singleEntry?: boolean;
  needsReview?: boolean;
};

/**
 * Merchants the person sorted themselves, with the category they use most for each,
 * most-used first. The AI follows these habits for similar merchants.
 */
export function sortingExamples(transactions: SortedRow[], limit = 40) {
  const byKey = new Map<string, { merchant: string; count: number; choices: Map<string, number> }>();
  for (const row of transactions) {
    if (row.type !== 'expense' || row.source === 'sample' || row.singleEntry || row.needsReview) continue;
    if (!row.category || row.category === 'Uncategorized') continue;
    if (row.source === 'bank' && row.categorySource !== 'user') continue;
    if (needsOneAtATime(row.item)) continue;
    const key = groupKey(row.item);
    const entry = byKey.get(key) ?? { merchant: row.item.trim(), count: 0, choices: new Map<string, number>() };
    const label = choiceLabel({ category: row.category, subcategory: row.subcategory });
    entry.count += 1;
    entry.choices.set(label, (entry.choices.get(label) ?? 0) + 1);
    byKey.set(key, entry);
  }
  return [...byKey.values()]
    .sort((a, b) => b.count - a.count || a.merchant.localeCompare(b.merchant))
    .slice(0, limit)
    .map((entry) => ({
      merchant: entry.merchant,
      choice: [...entry.choices.entries()].sort((a, b) => b[1] - a[1])[0][0],
    }));
}

/** Groups Penny files by itself: the AI and the person's earlier pick agree. */
export function agreedGroups(groups: ReviewGroup[]) {
  return groups.filter((group) => group.suggestion?.agreed);
}

/** Groups Accept all may apply: every sure one. */
export function sureGroups(groups: ReviewGroup[]) {
  return groups.filter((group) => group.suggestion?.sure);
}
