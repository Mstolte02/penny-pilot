import type { ConsentMethod, ConsentType } from '@/constants/consent';
import type { RecurringStream } from '@/domain/suggested-budget';
import type { BankFeedRow } from '@/services/bank-feed';
import type {
  BankAccount,
  BankInstitution,
  Budget,
  BudgetLine,
  Category,
  Entitlement,
  ForecastSnapshot,
  Goal,
  Id,
  MerchantRule,
  SetupPreferences,
  Subcategory,
  Transaction,
  UserProfile,
} from '@/domain/finance';

export interface AuthService {
  getCurrentUser(): Promise<UserProfile | null>;
  signInWithApple(): Promise<UserProfile>;
  signInWithGoogle(): Promise<UserProfile>;
  signOut(): Promise<void>;
  /**
   * Permanently deletes the signed-in user's account and every dependent record
   * (transactions, accounts, budgets, goals, bank connections), revokes any active
   * Plaid connection, and ends the session. Irreversible.
   */
  deleteAccount(): Promise<void>;
}

export interface ConsentService {
  /**
   * Persists a consent record server-side for the signed-in user. No-op (resolves)
   * when there is no active session — local consent still governs app access, and
   * this is retried after sign-in.
   */
  recordConsent(input: {
    types: ConsentType[];
    version: string;
    method: ConsentMethod;
  }): Promise<void>;
}

export interface BankSyncService {
  /** A new connection, or with itemId, update mode to repair one that needs a re-login. */
  createLinkToken(options?: { itemId?: Id }): Promise<{ linkToken: string }>;
  /** `duplicate` means this bank was already connected; the new link was dropped. */
  exchangePublicToken(publicToken: string): Promise<BankInstitution & { duplicate?: boolean }>;
  /** Every bank this user has connected, with its health. */
  listInstitutions(): Promise<BankInstitution[]>;
  /** Revokes the bank at Plaid, then deletes it with its accounts and transactions. */
  removeInstitution(institutionId: Id): Promise<void>;
  syncTransactions(institutionId: Id): Promise<{
    added: number;
    modified: number;
    removed: number;
    partial?: boolean;
    historicalComplete?: boolean;
    updateStatus?: string | null;
  }>;
  listAccounts(): Promise<BankAccount[]>;
  /** Pulls new transactions for every connected bank, including history Plaid finished after the link. */
  syncAll(): Promise<{
    added: number;
    modified: number;
    removed: number;
    partial?: boolean;
    historicalComplete?: boolean;
    updateStatus?: string | null;
  }>;
  /** Recurring inflow and outflow streams saved by the last sync, when Plaid has them. */
  listRecurring(): Promise<RecurringStream[]>;
  /** Every synced bank transaction, with Plaid's category and any server-side review. */
  listBankFeed(): Promise<BankFeedRow[]>;
  /** The phone now owns review, so clear the server-side review flags. */
  clearServerReviewQueue(): Promise<void>;
}

export interface FinanceDataService {
  getSetupPreferences(): Promise<SetupPreferences | null>;
  saveSetupPreferences(preferences: SetupPreferences): Promise<void>;
  listCategories(): Promise<(Category & { subcategories: Subcategory[] })[]>;
  listTransactionsNeedingReview(): Promise<Transaction[]>;
  listBudgets(): Promise<(Budget & { lines: BudgetLine[] })[]>;
  listGoals(): Promise<Goal[]>;
  listEntitlements(): Promise<Entitlement[]>;
}

export interface CategorizationSuggestion {
  transactionId: Id;
  categoryId: Id;
  subcategoryId: Id | null;
  confidence: Transaction['categoryConfidence'];
  source: 'merchant-rule' | 'normalized-merchant' | 'plaid' | 'ai' | 'user-default';
  rationale: string;
}

/** An AI guess for one merchant name, in one of the person's own categories. */
export type MerchantGuessPart = {
  category: string;
  subcategory: string | null;
  confidence: 'high' | 'low';
};

/** What the phone sends per merchant. Amounts are rounded dollars, with no dates. */
export type MerchantToGuess = {
  merchant: string;
  amounts: number[];
  bankCategory: string | null;
  yourPick: string | null;
};

/** An AI guess for one merchant. With splitAt, `over` covers amounts at or above it and `under` the rest. */
export type MerchantGuess = {
  merchant: string;
  splitAt: number | null;
  over: MerchantGuessPart;
  under: MerchantGuessPart | null;
};

export interface CategorizationService {
  /**
   * Asks the AI to place merchant names in the given categories. Only the names and
   * the category list leave the phone. Merchants it cannot place are left out.
   */
  guessMerchants(
    merchants: MerchantToGuess[],
    categories: { category: string; subcategories: string[] }[],
    /** Merchants the person already sorted, so the AI can follow their habits. */
    examples?: { merchant: string; choice: string }[]
  ): Promise<MerchantGuess[]>;
  suggestCategory(transaction: Transaction): Promise<CategorizationSuggestion>;
  confirmCategory(suggestion: CategorizationSuggestion): Promise<MerchantRule | null>;
  overrideCategory(input: {
    transactionId: Id;
    categoryId: Id;
    subcategoryId: Id | null;
    rememberMerchant: boolean;
  }): Promise<MerchantRule | null>;
}

export interface ForecastService {
  createGoalForecast(goalId: Id): Promise<ForecastSnapshot>;
  chooseBestModel(subjectId: Id): Promise<ForecastSnapshot['model']>;
}

/** The user's plan, goals and categories, saved to their account (one JSON snapshot). */
export interface AppStateService {
  /** The signed-in user's id from the saved session, or null. No network call. */
  currentUserId(): Promise<string | null>;
  /** Calls back with the user id on every sign-in and sign-out. Returns an unsubscribe. */
  onAuthChange(callback: (userId: string | null) => void): () => void;
  load(): Promise<{ state: unknown; updatedAt: string; version: number } | null>;
  /**
   * Saves the snapshot only when `expectedVersion` is still the server row.
   * Pass null to insert the first snapshot. A conflict returns the row that won.
   */
  save(state: unknown, expectedVersion: number | null): Promise<
    | { status: 'saved'; updatedAt: string; version: number }
    | { status: 'conflict'; state: unknown; updatedAt: string; version: number }
  >;
}
