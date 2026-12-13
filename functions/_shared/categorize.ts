/**
 * Input checks and answer checks for categorize-merchants. Kept apart from the
 * handler so they can be tested without calling the model.
 *
 * Only merchant names and the person's own category list go to the model. No
 * amounts, dates, account names or user ids.
 */

export const MAX_MERCHANTS = 60;
export const MAX_CATEGORIES = 80;
const MAX_TEXT = 80;

export type CategoryList = { category: string; subcategories: string[] }[];

export type MerchantGuess = {
  merchant: string;
  category: string;
  subcategory: string | null;
  confidence: 'high' | 'low';
};

function cleanText(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.replace(/\s+/g, ' ').trim().slice(0, MAX_TEXT);
  return trimmed || null;
}

/** The request body, checked and trimmed. Throws a message the caller may show. */
export function readCategorizeRequest(body: unknown): { merchants: string[]; categories: CategoryList } {
  const input = (body ?? {}) as { merchants?: unknown; categories?: unknown };
  if (!Array.isArray(input.merchants) || !Array.isArray(input.categories)) {
    throw new Error('Send merchants and categories.');
  }
  const merchants = [...new Set(input.merchants.map(cleanText).filter((name): name is string => name != null))];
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
  return { merchants, categories };
}

export const CATEGORIZE_SYSTEM = [
  'You sort bank transaction merchant names into a household budget.',
  'For each merchant, pick the one category (and subcategory, when the category has any) from the list that the spending most likely belongs to.',
  'Use only categories and subcategories from the list, spelled exactly as given.',
  'Say confidence "high" only when the merchant name alone makes the category clear, like a grocery chain or a gas station.',
  'Say "low" for anything a person would have to think about: marketplaces, payment apps, names you do not recognize, or merchants that sell many kinds of things.',
].join(' ');

export function categorizePrompt(merchants: string[], categories: CategoryList) {
  const list = categories
    .map((entry) =>
      entry.subcategories.length > 0 ? `- ${entry.category}: ${entry.subcategories.join(', ')}` : `- ${entry.category}`
    )
    .join('\n');
  return `Categories:\n${list}\n\nMerchants:\n${merchants.map((name) => `- ${name}`).join('\n')}`;
}

export const CATEGORIZE_SCHEMA = {
  type: 'object',
  properties: {
    guesses: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          merchant: { type: 'string' },
          category: { type: 'string' },
          subcategory: { type: ['string', 'null'] },
          confidence: { type: 'string', enum: ['high', 'low'] },
        },
        required: ['merchant', 'category', 'subcategory', 'confidence'],
        additionalProperties: false,
      },
    },
  },
  required: ['guesses'],
  additionalProperties: false,
} as const;

/**
 * Keeps only answers for merchants that were asked about, in categories that exist.
 * A subcategory the category does not have is dropped rather than trusted.
 */
export function checkGuesses(raw: unknown, merchants: string[], categories: CategoryList): MerchantGuess[] {
  const asked = new Map(merchants.map((name) => [name.toLowerCase(), name]));
  const byCategory = new Map(categories.map((entry) => [entry.category.toLowerCase(), entry]));
  const guesses = ((raw ?? {}) as { guesses?: unknown }).guesses;
  if (!Array.isArray(guesses)) return [];

  const kept = new Map<string, MerchantGuess>();
  for (const item of guesses) {
    const guess = (item ?? {}) as Record<string, unknown>;
    const merchant = typeof guess.merchant === 'string' ? asked.get(guess.merchant.trim().toLowerCase()) : undefined;
    const entry = typeof guess.category === 'string' ? byCategory.get(guess.category.trim().toLowerCase()) : undefined;
    if (!merchant || !entry || kept.has(merchant)) continue;
    const wanted = typeof guess.subcategory === 'string' ? guess.subcategory.trim().toLowerCase() : null;
    const subcategory = wanted ? entry.subcategories.find((name) => name.toLowerCase() === wanted) ?? null : null;
    kept.set(merchant, {
      merchant,
      category: entry.category,
      subcategory,
      confidence: guess.confidence === 'high' ? 'high' : 'low',
    });
  }
  return [...kept.values()];
}
