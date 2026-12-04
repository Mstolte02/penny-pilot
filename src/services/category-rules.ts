/**
 * Keyword guesses for imported transactions. These are suggestions only: the importer
 * keeps them on the review radar until the user confirms that merchant.
 * Patterns stay specific on purpose. "Discover", "e-payment", "Venmo", and a bare
 * "deposit" match too many real purchases to file themselves.
 */

export type RuleGuess = {
  category: string;
  subcategory: string | null;
};

const categoryRules: {
  pattern: RegExp;
  category: string;
  subcategory: string | null;
}[] = [
  {
    pattern: /\b(payroll|salary|direct deposit|ach credit)\b/i,
    category: 'Income',
    subcategory: null,
  },
  {
    pattern: /\b(aldi|kroger|meijer|walmart|costco|sam'?s club|grocery)\b/i,
    category: 'Food',
    subcategory: 'Groceries',
  },
  {
    pattern: /\b(wendy|mcdonald|pizza|restaurant|pancake|texas roadhouse|china wok|tst\*)\b/i,
    category: 'Food',
    subcategory: 'Dining Out',
  },
  {
    pattern: /\b(vending|365 market|coffee|snack)\b/i,
    category: 'Food',
    subcategory: 'Snacks',
  },
  {
    pattern: /\b(shell|speedway|bp|caseys|family express|gas|fuel)\b/i,
    category: 'Essentials',
    subcategory: 'Transportation: Gas',
  },
  {
    pattern: /\b(progressive|auto insurance|car insurance)\b/i,
    category: 'Essentials',
    subcategory: 'Auto Insurance',
  },
  {
    pattern: /\b(student loan)\b/i,
    category: 'Debt',
    subcategory: 'Student Loans',
  },
  {
    pattern: /\b(roku|netflix|hulu|spotify|apple\.com\/bill|apple com bill|fandango)\b/i,
    category: 'Subscriptions & Fun',
    subcategory: 'Streaming',
  },
  {
    pattern: /\b(openai|chatgpt|vercel|squarespace|domain|cloud storage|icloud|google storage)\b/i,
    category: 'Subscriptions & Fun',
    subcategory: 'Software',
  },
  {
    pattern: /\b(amazon|target|household)\b/i,
    category: 'Daily Living',
    subcategory: 'Household Consumables',
  },
  {
    pattern: /\b(acct xfer|account transfer|online transfer)\b/i,
    category: 'Transfers',
    subcategory: 'Transfers',
  },
];

export function guessFromRules(item: string): RuleGuess | null {
  const rule = categoryRules.find((candidate) => candidate.pattern.test(item));
  return rule ? { category: rule.category, subcategory: rule.subcategory } : null;
}
