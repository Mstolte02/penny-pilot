/**
 * A category the person picked for this merchant. Auto-categorized bank rows do not count,
 * so a wrong Plaid guess cannot teach itself. The phone keeps the rows they categorized
 * (and this lookup) in the account snapshot.
 */

export type MerchantChoice = {
  category: string;
  subcategory: string | null;
};

type MemoryRow = {
  item: string;
  type: string;
  source?: string;
  category: string;
  subcategory: string | null;
  categorySource?: string;
  needsReview?: boolean;
  singleEntry?: boolean;
};

export function normalizeMerchantKey(item: string) {
  return item
    .toLowerCase()
    .replace(/&/g, ' and ')
    .replace(/\b\d{1,2}\/\d{1,2}\b/g, ' ')
    .replace(/\b\d{4,}\b/g, ' ')
    .replace(/\b(ppd id|web id|transaction#):?\s*\S+/g, ' ')
    .replace(/[^a-z0-9]+/g, ' ')
    .replace(
      /\b(inc|llc|co|corp|company|store|market|mktpl|www|com|bill|payment|sent|money|online|transfer|to|from|the)\b/g,
      ' '
    )
    .replace(/\s+/g, ' ')
    .trim();
}

export function rememberedMerchantChoice(transactions: MemoryRow[], merchant: string): MerchantChoice | null {
  const key = normalizeMerchantKey(merchant);
  if (!key) return null;
  const counts = new Map<string, { category: string; subcategory: string | null; count: number }>();
  for (const transaction of transactions) {
    if (transaction.type !== 'expense' || transaction.source === 'sample') continue;
    if (transaction.needsReview || transaction.singleEntry) continue;
    if (!transaction.category || transaction.category === 'Uncategorized') continue;
    if (transaction.source === 'bank' && transaction.categorySource !== 'user') continue;
    if (normalizeMerchantKey(transaction.item) !== key) continue;
    const entryKey = `${transaction.category}::${transaction.subcategory ?? ''}`;
    const entry = counts.get(entryKey) ?? {
      category: transaction.category,
      subcategory: transaction.subcategory,
      count: 0,
    };
    entry.count += 1;
    counts.set(entryKey, entry);
  }
  const best = Array.from(counts.values()).sort((a, b) => b.count - a.count)[0];
  return best ? { category: best.category, subcategory: best.subcategory } : null;
}
