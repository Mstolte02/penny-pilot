import type { PlanLine, StoredTransaction } from '@/services/finance-store';
import { guessFromRules } from '@/services/category-rules';
import {
  chooseCategory,
  mapPlaidCategory,
  textForCategorization,
  type CategoryChoice,
} from '@/services/plaid-category-map';

/**
 * Bank feed: turns the rows Plaid synced to the server into the phone's own
 * transactions, categorized against the user's budget lines.
 *
 * Category order, strongest first:
 *   1. the user's own choice for this transaction (kept across every re-sync),
 *   2. a category the user approved on the server review queue,
 *   3. what the user picked before for the same merchant,
 *   4. Plaid's personal finance category (a matching budget line, otherwise Penny's own categories),
 *   5. keyword rules on the merchant, description, and counterparties,
 *   6. otherwise "Uncategorized", which puts it on the review radar.
 * A Plaid category at high or very high confidence is filed without review. A less
 * sure Plaid guess, a keyword guess, or no category waits for the person, the same
 * way a CSV keyword guess does. Transfers and income do not.
 * Transfers between the user's own accounts and card payments never count as spending.
 * Person-to-person payments and ATM cash skip steps 2 to 4 and always go on the radar.
 * Money back from a person (Venmo, Zelle) may be a friend paying back a share, or a
 * gift or wages: it waits for the person to say which, and is not counted as income.
 * Money back under a spending category is a refund and lowers that category's spend.
 *
 * The person's own category for a bank row follows the charge when its server id
 * changes: by Plaid's transaction id, by the pending id when a pending charge posts,
 * and, after a bank is linked again (new ids everywhere), by account mask + date +
 * amount + merchant when exactly one old and one new row share them.
 */

export type BankFeedRow = {
  id: string;
  date: string;
  merchantName: string;
  originalDescription: string;
  amount: number;
  kind: 'income' | 'expense' | 'transfer';
  pending: boolean;
  excludedFromBudget: boolean;
  serverCategory: string | null;
  serverSubcategory: string | null;
  pfcPrimary: string | null;
  pfcDetailed: string | null;
  pfcConfidence: string | null;
  /** Merchant names Plaid put on counterparties, when the description itself is generic. */
  counterpartyNames?: string[];
  /** Plaid's transaction id. Stable while the bank stays linked. */
  providerTransactionId?: string | null;
  /** On a posted charge: the Plaid id of the pending charge it replaces. */
  pendingTransactionId?: string | null;
  /** Last digits of the account, which survive linking the bank again. */
  accountMask?: string | null;
};

export type CategorySource = 'user' | 'server' | 'history' | 'plaid' | 'rules' | 'none';

export type BankTransaction = StoredTransaction & {
  source: 'bank';
  categorySource: CategorySource;
  /** Stable keys for the person's edits. Absent on rows saved before they existed. */
  providerTransactionId?: string | null;
  accountMask?: string | null;
};

export const BANK_ID_PREFIX = 'bank-';

type Choice = { category: string; subcategory: string | null };

/** Keyword hints per Plaid category, most specific first. Line names win over sections. */
const PFC_HINTS: Record<string, { lines: string[]; sections: string[] }> = {
  FOOD_AND_DRINK_GROCERIES: { lines: ['grocer'], sections: ['food'] },
  FOOD_AND_DRINK_FAST_FOOD: { lines: ['dining', 'restaurant', 'eating out', 'fast food', 'takeout'], sections: ['food', 'dining'] },
  FOOD_AND_DRINK_RESTAURANT: { lines: ['dining', 'restaurant', 'eating out'], sections: ['food', 'dining'] },
  FOOD_AND_DRINK_COFFEE: { lines: ['coffee', 'snack', 'dining'], sections: ['food'] },
  FOOD_AND_DRINK_BEER_WINE_AND_LIQUOR: { lines: ['alcohol', 'liquor', 'dining', 'fun'], sections: ['food', 'fun'] },
  FOOD_AND_DRINK_VENDING_MACHINES: { lines: ['snack', 'coffee'], sections: ['food'] },
  FOOD_AND_DRINK_OTHER_FOOD_AND_DRINK: { lines: ['dining', 'snack', 'grocer'], sections: ['food'] },
  RENT_AND_UTILITIES_RENT: { lines: ['rent', 'mortgage', 'housing'], sections: ['housing', 'essentials', 'home'] },
  RENT_AND_UTILITIES_GAS_AND_ELECTRICITY: { lines: ['electric', 'utilit', 'power', 'energy'], sections: ['housing', 'utilit', 'essentials'] },
  RENT_AND_UTILITIES_WATER: { lines: ['water', 'utilit'], sections: ['housing', 'utilit', 'essentials'] },
  RENT_AND_UTILITIES_SEWAGE_AND_WASTE_MANAGEMENT: { lines: ['trash', 'waste', 'sewer', 'utilit'], sections: ['housing', 'utilit', 'essentials'] },
  RENT_AND_UTILITIES_INTERNET_AND_CABLE: { lines: ['internet', 'wifi', 'cable'], sections: ['housing', 'utilit', 'essentials'] },
  RENT_AND_UTILITIES_TELEPHONE: { lines: ['phone', 'cell', 'mobile'], sections: ['utilit', 'essentials'] },
  RENT_AND_UTILITIES_OTHER_UTILITIES: { lines: ['utilit'], sections: ['housing', 'utilit', 'essentials'] },
  TRANSPORTATION_GAS: { lines: ['gas', 'fuel'], sections: ['transport', 'auto', 'car', 'essentials'] },
  TRANSPORTATION_PARKING: { lines: ['parking'], sections: ['transport', 'auto', 'car'] },
  TRANSPORTATION_PUBLIC_TRANSIT: { lines: ['transit', 'bus', 'train'], sections: ['transport'] },
  TRANSPORTATION_TAXIS_AND_RIDE_SHARES: { lines: ['ride', 'uber', 'lyft', 'taxi'], sections: ['transport'] },
  TRANSPORTATION_TOLLS: { lines: ['toll'], sections: ['transport', 'auto', 'car'] },
  TRANSPORTATION_OTHER_TRANSPORTATION: { lines: ['transport'], sections: ['transport', 'auto', 'car'] },
  GENERAL_SERVICES_AUTOMOTIVE: { lines: ['maintenance', 'repair', 'auto service'], sections: ['transport', 'auto', 'car', 'essentials'] },
  GENERAL_SERVICES_INSURANCE: { lines: ['insurance'], sections: ['insurance', 'essentials', 'housing', 'transport'] },
  GENERAL_SERVICES_CHILDCARE: { lines: ['childcare', 'daycare', 'kids'], sections: ['kids', 'family'] },
  GENERAL_SERVICES_EDUCATION: { lines: ['education', 'tuition', 'school'], sections: ['education'] },
  GENERAL_MERCHANDISE_CLOTHING_AND_ACCESSORIES: { lines: ['cloth', 'apparel'], sections: ['daily', 'shopping', 'personal'] },
  GENERAL_MERCHANDISE_SUPERSTORES: { lines: ['household', 'consumable', 'shopping', 'grocer'], sections: ['daily', 'shopping', 'food'] },
  GENERAL_MERCHANDISE_DISCOUNT_STORES: { lines: ['household', 'consumable', 'shopping'], sections: ['daily', 'shopping'] },
  GENERAL_MERCHANDISE_CONVENIENCE_STORES: { lines: ['snack', 'convenience', 'household'], sections: ['food', 'daily'] },
  GENERAL_MERCHANDISE_ONLINE_MARKETPLACES: { lines: ['household', 'shopping', 'online'], sections: ['daily', 'shopping'] },
  GENERAL_MERCHANDISE_PET_SUPPLIES: { lines: ['pet'], sections: ['pet'] },
  GENERAL_MERCHANDISE_OFFICE_SUPPLIES: { lines: ['office', 'household'], sections: ['daily', 'shopping'] },
  GENERAL_MERCHANDISE_ELECTRONICS: { lines: ['electronic', 'tech', 'shopping'], sections: ['shopping', 'fun'] },
  GENERAL_MERCHANDISE_GIFTS_AND_NOVELTIES: { lines: ['gift'], sections: ['giving', 'gift', 'fun'] },
  HOME_IMPROVEMENT_FURNITURE: { lines: ['furnish', 'furniture', 'home'], sections: ['home'] },
  HOME_IMPROVEMENT_HARDWARE: { lines: ['home', 'repair', 'maintenance'], sections: ['home', 'housing'] },
  HOME_IMPROVEMENT_REPAIR_AND_MAINTENANCE: { lines: ['repair', 'maintenance', 'home'], sections: ['home', 'housing'] },
  MEDICAL_PHARMACIES_AND_SUPPLEMENTS: { lines: ['rx', 'pharm', 'medical'], sections: ['health', 'medical'] },
  MEDICAL_PRIMARY_CARE: { lines: ['medical', 'doctor', 'health'], sections: ['health', 'medical'] },
  MEDICAL_DENTAL_CARE: { lines: ['dental', 'medical'], sections: ['health', 'medical'] },
  MEDICAL_EYE_CARE: { lines: ['eye', 'vision', 'medical'], sections: ['health', 'medical'] },
  PERSONAL_CARE_HAIR_AND_BEAUTY: { lines: ['hair', 'appearance', 'beauty'], sections: ['daily', 'personal'] },
  PERSONAL_CARE_GYMS_AND_FITNESS_CENTERS: { lines: ['gym', 'fitness', 'membership'], sections: ['subscription', 'health', 'fun'] },
  PERSONAL_CARE_LAUNDRY_AND_DRY_CLEANING: { lines: ['laundry', 'household'], sections: ['daily'] },
  ENTERTAINMENT_TV_AND_MOVIES: { lines: ['streaming', 'movie', 'tv'], sections: ['subscription', 'fun', 'entertainment'] },
  ENTERTAINMENT_MUSIC_AND_AUDIO: { lines: ['streaming', 'music'], sections: ['subscription', 'fun', 'entertainment'] },
  ENTERTAINMENT_VIDEO_GAMES: { lines: ['game', 'fun'], sections: ['fun', 'entertainment', 'subscription'] },
  ENTERTAINMENT_SPORTING_EVENTS_AMUSEMENT_PARKS_AND_MUSEUMS: { lines: ['fun', 'entertainment', 'event'], sections: ['fun', 'entertainment'] },
  ENTERTAINMENT_CASINOS_AND_GAMBLING: { lines: ['fun'], sections: ['fun', 'entertainment'] },
  LOAN_PAYMENTS_STUDENT_LOAN_PAYMENT: { lines: ['student'], sections: ['debt', 'loan'] },
  LOAN_PAYMENTS_PERSONAL_LOAN_PAYMENT: { lines: ['personal loan', 'loan'], sections: ['debt', 'loan'] },
  LOAN_PAYMENTS_CAR_PAYMENT: { lines: ['car payment', 'auto loan', 'car loan'], sections: ['debt', 'transport', 'auto'] },
  LOAN_PAYMENTS_MORTGAGE_PAYMENT: { lines: ['mortgage', 'rent'], sections: ['housing', 'essentials'] },
  GOVERNMENT_AND_NON_PROFIT_DONATIONS: { lines: ['giving', 'donation', 'charity', 'tithe'], sections: ['giving'] },
  GOVERNMENT_AND_NON_PROFIT_TAX_PAYMENT: { lines: ['tax'], sections: ['tax'] },
};

const PRIMARY_HINTS: Record<string, { lines: string[]; sections: string[] }> = {
  FOOD_AND_DRINK: { lines: ['dining', 'grocer'], sections: ['food'] },
  RENT_AND_UTILITIES: { lines: ['utilit', 'rent'], sections: ['housing', 'utilit', 'essentials'] },
  TRANSPORTATION: { lines: ['gas', 'transport'], sections: ['transport', 'auto', 'car'] },
  GENERAL_MERCHANDISE: { lines: ['household', 'shopping'], sections: ['daily', 'shopping'] },
  HOME_IMPROVEMENT: { lines: ['home', 'furnish'], sections: ['home'] },
  MEDICAL: { lines: ['medical', 'rx', 'health'], sections: ['health', 'medical'] },
  PERSONAL_CARE: { lines: ['appearance', 'hair', 'personal'], sections: ['daily', 'personal'] },
  ENTERTAINMENT: { lines: ['fun', 'streaming', 'entertainment'], sections: ['fun', 'entertainment', 'subscription'] },
  TRAVEL: { lines: ['travel', 'vacation', 'trip'], sections: ['travel', 'fun'] },
  LOAN_PAYMENTS: { lines: ['loan'], sections: ['debt'] },
  GENERAL_SERVICES: { lines: ['service'], sections: ['essentials'] },
  GOVERNMENT_AND_NON_PROFIT: { lines: ['giving', 'tax'], sections: ['giving'] },
};

const TRANSFER_PRIMARIES = new Set(['TRANSFER_IN', 'TRANSFER_OUT', 'BANK_FEES_TRANSFER']);
/**
 * Only money between the user's own accounts (and loan money coming in) is a transfer.
 * Venmo, Zelle, Cash App and ATM cash are TRANSFER_OUT to Plaid, but they pay for rent,
 * dinner and the like, so they stay spending and go on the review radar.
 */
const TRANSFER_DETAILED = new Set([
  'LOAN_PAYMENTS_CREDIT_CARD_PAYMENT',
  'TRANSFER_IN_ACCOUNT_TRANSFER',
  'TRANSFER_OUT_ACCOUNT_TRANSFER',
  'TRANSFER_IN_SAVINGS',
  'TRANSFER_OUT_SAVINGS',
  'TRANSFER_IN_INVESTMENT_AND_RETIREMENT_FUNDS',
  'TRANSFER_OUT_INVESTMENT_AND_RETIREMENT_FUNDS',
  'TRANSFER_IN_CASH_ADVANCES_AND_LOANS',
]);
/** Person-to-person payments and cash: one merchant, many purposes. Always ask. */
const ASK_EACH_TIME_DETAILED = new Set(['TRANSFER_OUT_OTHER_TRANSFER_OUT', 'TRANSFER_OUT_WITHDRAWAL']);
/**
 * Money in from a person (Venmo, Zelle, Cash App). Often a friend paying back their
 * share, so it is not income by default. It goes on the radar uncategorized.
 */
const POSSIBLE_REPAYMENT_DETAILED = new Set(['TRANSFER_IN_OTHER_TRANSFER_IN']);

const lower = (value: string) => value.toLowerCase();

/** The [category, subcategory] pair a budget line counts transactions under. */
function lineTarget(line: PlanLine): Choice {
  const match = line.match?.[0];
  return match
    ? { category: match[0], subcategory: match[1] }
    : { category: line.section, subcategory: line.name };
}

/** Finds the budget line Plaid's category belongs to, by keyword on the user's own line names. */
export function lineForPlaidCategory(
  detailed: string | null,
  primary: string | null,
  planLines: PlanLine[]
): Choice | null {
  const hints = (detailed && PFC_HINTS[detailed]) || (primary && PRIMARY_HINTS[primary]);
  if (!hints || planLines.length === 0) return null;

  for (const keyword of hints.lines) {
    const line = planLines.find((candidate) => lower(candidate.name).includes(keyword));
    if (line) return lineTarget(line);
  }
  for (const keyword of hints.sections) {
    const sectionLines = planLines.filter((candidate) => lower(candidate.section).includes(keyword));
    if (sectionLines.length > 0) {
      const flexible = sectionLines.find((candidate) => candidate.type === 'flexible');
      return lineTarget(flexible ?? sectionLines[0]);
    }
  }
  return null;
}

/** Prefer the person's own line when its name is the category we just picked, so the budget still counts it. */
function alignToPlan(choice: CategoryChoice, planLines: PlanLine[]): Choice {
  const sub = choice.subcategory ? lower(choice.subcategory) : '';
  const cat = lower(choice.category);
  const exact = planLines.find((line) => lower(line.section) === cat && lower(line.name) === sub);
  if (exact) return lineTarget(exact);
  const byName =
    sub.length >= 5
      ? planLines.find((line) => {
          const name = lower(line.name);
          return name === sub || (name.length >= 5 && (name.includes(sub) || sub.includes(name)));
        })
      : undefined;
  if (byName) return lineTarget(byName);
  return choice;
}

/** Maps a category the user approved on the server onto the matching budget line. */
function lineForServerCategory(
  category: string | null,
  subcategory: string | null,
  planLines: PlanLine[]
): Choice | null {
  if (!category) return null;
  const sub = subcategory ? lower(subcategory) : null;
  const cat = lower(category);
  const byName =
    (sub && planLines.find((line) => lower(line.name) === sub)) ||
    (sub && planLines.find((line) => lower(line.name).includes(sub) || sub.includes(lower(line.name))));
  if (byName) return lineTarget(byName);
  const bySection = planLines.find((line) => lower(line.section) === cat);
  if (bySection) return lineTarget(bySection);
  return { category, subcategory };
}

export function isTransferRow(row: BankFeedRow) {
  // Plaid's detailed category is the best signal. Older server rows flagged every
  // TRANSFER_* as excluded, so that flag only counts when there is no detailed category.
  if (row.pfcDetailed) return TRANSFER_DETAILED.has(row.pfcDetailed);
  return (
    row.kind === 'transfer' ||
    row.excludedFromBudget ||
    (row.pfcPrimary !== null && TRANSFER_PRIMARIES.has(row.pfcPrimary))
  );
}

/** Plaid confidence levels Penny files without asking. */
const TRUSTED_PLAID_CONFIDENCE = new Set(['VERY_HIGH', 'HIGH']);

/**
 * Phone review radar for a bank row. Only real unknowns wait for a confirmation:
 * no category, a keyword guess, or a Plaid category Plaid itself is unsure of.
 * A Plaid category at high confidence is filed, and the person can still change it.
 * A category the person already chose, including one remembered for this merchant,
 * never waits.
 */
export function bankRowNeedsReview(
  type: 'income' | 'expense' | 'transfer',
  categorySource: CategorySource,
  plaidConfidence: string | null = null
): boolean {
  if (type !== 'expense') return false;
  if (categorySource === 'plaid') return !TRUSTED_PLAID_CONFIDENCE.has((plaidConfidence ?? '').toUpperCase());
  return categorySource === 'rules' || categorySource === 'none';
}

function isPossibleRepayment(row: BankFeedRow) {
  return row.kind === 'income' && row.pfcDetailed !== null && POSSIBLE_REPAYMENT_DETAILED.has(row.pfcDetailed);
}

/** Money in that is real income. Money in under a spending category is a refund. */
function isIncomeRow(row: BankFeedRow) {
  if (row.kind !== 'income' || isPossibleRepayment(row)) return false;
  return !row.pfcPrimary || row.pfcPrimary === 'INCOME' || row.pfcPrimary === 'TRANSFER_IN';
}

const cents = (amount: number) => Math.round(Math.abs(amount) * 100);
const merchantKey = (value: string) => lower(value).replace(/[^a-z0-9]+/g, ' ').trim();

/** Mask + date + amount + merchant. Used only to carry edits across a re-link. */
function fingerprint(mask: string | null | undefined, date: string, amount: number, merchant: string) {
  return `${mask ?? ''}|${date}|${cents(amount)}|${merchantKey(merchant)}`;
}

function rowMerchant(row: BankFeedRow) {
  return row.merchantName || row.originalDescription;
}

/**
 * Finds the person's earlier edit for each feed row, strongest key first:
 * the server row id, Plaid's transaction id, the pending id a posted charge
 * replaces, then (only for rows whose ids are all gone) a unique fingerprint.
 * Rows saved before the stable keys existed still match by server row id, and
 * the rebuilt rows carry the new keys from then on.
 */
export function matchUserEdits(rows: BankFeedRow[], existing: StoredTransaction[]) {
  const edited = existing.filter(
    (transaction): transaction is BankTransaction => transaction.source === 'bank' && transaction.categorySource === 'user'
  );
  const byId = new Map(edited.map((transaction) => [transaction.id, transaction]));
  const byProvider = new Map<string, BankTransaction>();
  for (const transaction of edited) {
    if (transaction.providerTransactionId) byProvider.set(transaction.providerTransactionId, transaction);
  }

  const matches = new Map<string, BankTransaction>();
  const used = new Set<string>();
  const take = (row: BankFeedRow, kept: BankTransaction | undefined) => {
    if (!kept || used.has(kept.id)) return false;
    matches.set(row.id, kept);
    used.add(kept.id);
    return true;
  };
  // Own ids first, so a pending row still in the feed keeps its edit before the
  // posted row that replaces it looks for one.
  let unmatched = rows.filter(
    (row) =>
      !take(
        row,
        byId.get(`${BANK_ID_PREFIX}${row.id}`) ??
          (row.providerTransactionId ? byProvider.get(row.providerTransactionId) : undefined)
      )
  );
  unmatched = unmatched.filter(
    (row) => !take(row, row.pendingTransactionId ? byProvider.get(row.pendingTransactionId) : undefined)
  );

  // Re-link fallback. An old edit qualifies only when neither its server id nor its
  // Plaid id is in the feed any more, so a live row never lends its edit to another.
  const liveIds = new Set(rows.map((row) => `${BANK_ID_PREFIX}${row.id}`));
  const liveProviders = new Set(rows.flatMap((row) => (row.providerTransactionId ? [row.providerTransactionId] : [])));
  const orphans = edited.filter(
    (transaction) =>
      !used.has(transaction.id) &&
      !liveIds.has(transaction.id) &&
      !(transaction.providerTransactionId && liveProviders.has(transaction.providerTransactionId))
  );
  if (orphans.length === 0 || unmatched.length === 0) return matches;

  const group = <T>(items: T[], key: (item: T) => string) => {
    const groups = new Map<string, T[]>();
    for (const item of items) groups.set(key(item), [...(groups.get(key(item)) ?? []), item]);
    return groups;
  };
  // Rows saved before masks were stored match on date, amount and merchant alone.
  const orphansWithMask = group(
    orphans.filter((transaction) => transaction.accountMask),
    (transaction) => fingerprint(transaction.accountMask, transaction.date, transaction.amount, transaction.item)
  );
  const orphansWithoutMask = group(
    orphans.filter((transaction) => !transaction.accountMask),
    (transaction) => fingerprint(null, transaction.date, transaction.amount, transaction.item)
  );
  const rowsWithMask = group(unmatched, (row) => fingerprint(row.accountMask, row.date, row.amount, rowMerchant(row)));
  const rowsWithoutMask = group(unmatched, (row) => fingerprint(null, row.date, row.amount, rowMerchant(row)));

  for (const row of unmatched) {
    const withMask = fingerprint(row.accountMask, row.date, row.amount, rowMerchant(row));
    const bare = fingerprint(null, row.date, row.amount, rowMerchant(row));
    const candidates = row.accountMask ? orphansWithMask.get(withMask) : undefined;
    if (candidates?.length === 1 && rowsWithMask.get(withMask)?.length === 1) {
      take(row, candidates[0]);
      continue;
    }
    const legacy = orphansWithoutMask.get(bare);
    if (legacy?.length === 1 && rowsWithoutMask.get(bare)?.length === 1) take(row, legacy[0]);
  }
  return matches;
}

/**
 * The person's categorized bank rows that are no longer in the feed (the bank was
 * disconnected or is being linked again). The store should keep these aside and pass
 * them back in `existing`, so the re-link fallback in `matchUserEdits` can find them.
 * They must not be shown or counted as transactions.
 */
export function orphanedUserEdits(existing: StoredTransaction[], built: BankTransaction[]) {
  const builtIds = new Set(built.map((transaction) => transaction.id));
  return existing.filter(
    (transaction): transaction is BankTransaction =>
      transaction.source === 'bank' && transaction.categorySource === 'user' && !builtIds.has(transaction.id)
  );
}

/**
 * Rebuilds the bank rows of the local store from the server feed. Rows the user
 * categorized keep that category; everything else is recategorized from scratch so
 * a new merchant choice or a better Plaid category flows through on the next sync.
 */
export function buildBankTransactions(
  rows: BankFeedRow[],
  existing: StoredTransaction[],
  planLines: PlanLine[],
  merchantChoice: (merchant: string) => Choice | null
): BankTransaction[] {
  const kept = matchUserEdits(rows, existing);

  // Pending charges count: leaving them out made safe-to-spend too high until they posted.
  // When a charge posts, Plaid removes the pending row in the same sync, so nothing doubles.
  return rows.map((row) => {
    const id = `${BANK_ID_PREFIX}${row.id}`;
    const previous = kept.get(row.id);
    // The user's call on transfer / income / spending wins over Plaid's.
    const transfer = previous ? previous.type === 'transfer' : isTransferRow(row);
    const income = previous ? previous.type === 'income' : !transfer && isIncomeRow(row);
    const type = transfer ? 'transfer' : income ? 'income' : 'expense';
    const amount = Math.abs(row.amount);
    const askEachTime =
      (row.pfcDetailed !== null && ASK_EACH_TIME_DETAILED.has(row.pfcDetailed)) || isPossibleRepayment(row);

    let choice: Choice = { category: 'Uncategorized', subcategory: null };
    let categorySource: CategorySource = 'none';

    if (previous) {
      choice = { category: previous.category, subcategory: previous.subcategory };
      categorySource = 'user';
    } else if (transfer) {
      choice = { category: 'Transfers', subcategory: 'Transfers' };
      categorySource = 'plaid';
    } else if (income) {
      choice = { category: 'Income', subcategory: null };
      categorySource = 'plaid';
    } else if (!askEachTime) {
      const server = lineForServerCategory(row.serverCategory, row.serverSubcategory, planLines);
      const history = server ? null : merchantChoice(row.merchantName);
      if (server) {
        choice = server;
        categorySource = 'server';
      } else if (history) {
        choice = history;
        categorySource = 'history';
      } else {
        const signaled = chooseCategory({
          planChoice: lineForPlaidCategory(row.pfcDetailed, row.pfcPrimary, planLines),
          canonical: mapPlaidCategory(row.pfcDetailed, row.pfcPrimary),
          rules: guessFromRules(
            textForCategorization([row.merchantName, row.originalDescription, ...(row.counterpartyNames ?? [])])
          ),
          confidence: row.pfcConfidence,
        });
        if (signaled) {
          choice = alignToPlan(signaled.choice, planLines);
          categorySource = signaled.source;
        }
      }
    }

    // Direction comes from the server's sign-based kind, so a transfer keeps it too.
    const outflow = row.kind !== 'income';
    // A refund is spending in reverse: it lowers its category's spend, not raises income.
    const refund = type === 'expense' && !outflow;

    return {
      id,
      date: row.date,
      item: row.merchantName || row.originalDescription,
      moneyIn: outflow || refund ? 0 : amount,
      moneyOut: refund ? -amount : outflow ? amount : 0,
      amount: outflow ? -amount : amount,
      category: choice.category,
      subcategory: choice.subcategory,
      type,
      source: 'bank' as const,
      ...(previous?.singleEntry ? { singleEntry: true, split: previous.split } : {}),
      categorySource,
      needsReview: bankRowNeedsReview(type, categorySource, row.pfcConfidence),
      pending: row.pending || undefined,
      providerTransactionId: row.providerTransactionId ?? null,
      accountMask: row.accountMask ?? null,
    };
  });
}
