/**
 * Input checks and answer checks for categorize-merchants. Kept apart from the
 * handler so they can be tested without calling the model.
 *
 * Per merchant, the phone sends the name, rounded amounts, the bank's category and
 * the person's earlier pick. No dates, account names or user ids.
 */

export const MAX_MERCHANTS = 60;
export const MAX_CATEGORIES = 80;
export const MAX_AMOUNTS = 25;
export const MAX_EXAMPLES = 40;
const MAX_TEXT = 80;

export type CategoryList = { category: string; subcategories: string[] }[];

export type MerchantInput = {
  merchant: string;
  amounts: number[];
  bankCategory: string | null;
  yourPick: string | null;
};

/** A merchant the person already sorted, and where they put it. */
export type SortingExample = { merchant: string; choice: string };

export type GuessPart = {
  category: string;
  subcategory: string | null;
  confidence: 'high' | 'low';
};

export type MerchantGuess = {
  merchant: string;
  /** Null: one category for every amount. Otherwise `over` is for amounts at or above it. */
  splitAt: number | null;
  over: GuessPart;
  under: GuessPart | null;
};

function cleanText(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.replace(/\s+/g, ' ').trim().slice(0, MAX_TEXT);
  return trimmed || null;
}

function cleanAmounts(value: unknown): number[] {
  if (!Array.isArray(value)) return [];
  return value
    .filter((amount): amount is number => typeof amount === 'number' && Number.isFinite(amount))
    .map((amount) => Math.round(Math.abs(amount)))
    .slice(0, MAX_AMOUNTS);
}

/** The request body, checked and trimmed. Throws a message the caller may show. */
export function readCategorizeRequest(body: unknown): {
  merchants: MerchantInput[];
  categories: CategoryList;
  examples: SortingExample[];
} {
  const input = (body ?? {}) as { merchants?: unknown; categories?: unknown; examples?: unknown };
  if (!Array.isArray(input.merchants) || !Array.isArray(input.categories)) {
    throw new Error('Send merchants and categories.');
  }
  const seen = new Set<string>();
  const merchants: MerchantInput[] = [];
  for (const raw of input.merchants) {
    const entry = (typeof raw === 'string' ? { merchant: raw } : raw ?? {}) as Record<string, unknown>;
    const merchant = cleanText(entry.merchant);
    if (!merchant || seen.has(merchant.toLowerCase())) continue;
    seen.add(merchant.toLowerCase());
    merchants.push({
      merchant,
      amounts: cleanAmounts(entry.amounts),
      bankCategory: cleanText(entry.bankCategory),
      yourPick: cleanText(entry.yourPick),
    });
  }
  if (merchants.length === 0) throw new Error('Send at least one merchant.');
  if (merchants.length > MAX_MERCHANTS) throw new Error(`Send at most ${MAX_MERCHANTS} merchants at a time.`);

  const categories: CategoryList = [];
  for (const raw of input.categories.slice(0, MAX_CATEGORIES)) {
    const entry = (raw ?? {}) as { category?: unknown; subcategories?: unknown };
    const category = cleanText(entry.category);
    if (!category) continue;
    const subcategories = Array.isArray(entry.subcategories)
      ? entry.subcategories.map(cleanText).filter((name): name is string => name != null)
      : [];
    categories.push({ category, subcategories });
  }
  if (categories.length === 0) throw new Error('Send at least one category.');

  const examples: SortingExample[] = [];
  if (Array.isArray(input.examples)) {
    for (const raw of input.examples.slice(0, MAX_EXAMPLES)) {
      const entry = (raw ?? {}) as Record<string, unknown>;
      const merchant = cleanText(entry.merchant);
      const choice = cleanText(entry.choice);
      if (merchant && choice) examples.push({ merchant, choice });
    }
  }
  return { merchants, categories, examples };
}

export const CATEGORIZE_SYSTEM = [
  'You sort bank transaction merchants into a household budget.',
  'For each merchant you get its purchase amounts in dollars, the bank\'s own category when there is one, and the category the person picked for it before when there is one.',
  'Weigh all of these together. The person\'s earlier pick is strong evidence; the bank\'s category is a weak hint.',
  'You may also get examples of how this person sorted other merchants. Follow their habits for similar merchants: if they put one fast food chain in a category, put other fast food chains there too.',
  'Use only categories and subcategories from the list, spelled exactly as given.',
  'When the amounts show two kinds of purchase at one merchant, split it: set splitAt to a dollar amount, "over" for purchases at or above it, and "under" for purchases below it. Example: a gas station with $4-$8 and $40-$60 purchases splits at about $15 into snacks under and gas over.',
  'Split only when the amounts clearly fall into two groups that belong in different categories. Otherwise set splitAt and under to null and put the one category in "over".',
  'Say confidence "high" only when the evidence makes the category clear, or when your answer matches the person\'s earlier pick.',
  'Say "low" for anything a person would have to think about: marketplaces, names you do not recognize, or merchants that sell many kinds of things.',
].join(' ');

export function categorizePrompt(merchants: MerchantInput[], categories: CategoryList, examples: SortingExample[] = []) {
  const list = categories
    .map((entry) =>
      entry.subcategories.length > 0 ? `- ${entry.category}: ${entry.subcategories.join(', ')}` : `- ${entry.category}`
    )
    .join('\n');
  const lines = merchants.map((entry) => {
    const parts = [`- ${entry.merchant}`];
    if (entry.amounts.length > 0) parts.push(`amounts: ${entry.amounts.map((amount) => `$${amount}`).join(', ')}`);
    if (entry.bankCategory) parts.push(`bank says: ${entry.bankCategory}`);
    if (entry.yourPick) parts.push(`person picked before: ${entry.yourPick}`);
    return parts.join(' | ');
  });
  const habits =
    examples.length > 0
      ? `How this person sorted other merchants:\n${examples.map((entry) => `- ${entry.merchant} → ${entry.choice}`).join('\n')}\n\n`
      : '';
  return `Categories:\n${list}\n\n${habits}Merchants:\n${lines.join('\n')}`;
}

const PART_SCHEMA = {
  type: 'object',
  properties: {
    category: { type: 'string' },
    subcategory: { type: ['string', 'null'] },
    confidence: { type: 'string', enum: ['high', 'low'] },
  },
  required: ['category', 'subcategory', 'confidence'],
  additionalProperties: false,
} as const;

export const CATEGORIZE_SCHEMA = {
  type: 'object',
  properties: {
    guesses: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          merchant: { type: 'string' },
          splitAt: { type: ['number', 'null'] },
          over: PART_SCHEMA,
          under: { anyOf: [PART_SCHEMA, { type: 'null' }] },
        },
        required: ['merchant', 'splitAt', 'over', 'under'],
        additionalProperties: false,
      },
    },
  },
  required: ['guesses'],
  additionalProperties: false,
} as const;

function checkPart(raw: unknown, byCategory: Map<string, CategoryList[number]>): GuessPart | null {
  const part = (raw ?? {}) as Record<string, unknown>;
  const entry = typeof part.category === 'string' ? byCategory.get(part.category.trim().toLowerCase()) : undefined;
  if (!entry) return null;
  const wanted = typeof part.subcategory === 'string' ? part.subcategory.trim().toLowerCase() : null;
  const subcategory = wanted ? entry.subcategories.find((name) => name.toLowerCase() === wanted) ?? null : null;
  return { category: entry.category, subcategory, confidence: part.confidence === 'high' ? 'high' : 'low' };
}

/**
 * Keeps only answers for merchants that were asked about, in categories that exist.
 * A subcategory the category does not have is dropped rather than trusted. A bad
 * split falls back to one category.
 */
export function checkGuesses(raw: unknown, merchants: MerchantInput[], categories: CategoryList): MerchantGuess[] {
  const asked = new Map(merchants.map((entry) => [entry.merchant.toLowerCase(), entry.merchant]));
  const byCategory = new Map(categories.map((entry) => [entry.category.toLowerCase(), entry]));
  const guesses = ((raw ?? {}) as { guesses?: unknown }).guesses;
  if (!Array.isArray(guesses)) return [];

  const kept = new Map<string, MerchantGuess>();
  for (const item of guesses) {
    const guess = (item ?? {}) as Record<string, unknown>;
    const merchant = typeof guess.merchant === 'string' ? asked.get(guess.merchant.trim().toLowerCase()) : undefined;
    if (!merchant || kept.has(merchant)) continue;
    const over = checkPart(guess.over, byCategory);
    if (!over) continue;
    const under = guess.under == null ? null : checkPart(guess.under, byCategory);
    const splitAt =
      typeof guess.splitAt === 'number' && Number.isFinite(guess.splitAt) && guess.splitAt > 0 && under
        ? Math.round(guess.splitAt)
        : null;
    kept.set(merchant, { merchant, splitAt, over, under: splitAt == null ? null : under });
  }
  return [...kept.values()];
}
