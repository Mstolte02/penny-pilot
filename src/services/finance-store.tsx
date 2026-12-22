import { AI_KEYS } from '@/services/ai-preference';
import { clearReminders } from '@/services/local-reminders';
import AsyncStorage from '@react-native-async-storage/async-storage';
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type PropsWithChildren,
} from 'react';
import { router } from 'expo-router';
import { Alert, AppState, Platform } from 'react-native';

import { BUDGET_STYLE_KEY, SETUP_COMPLETE_KEY, WIZARD_STATE_KEY } from '@/constants/penny-voice';
import type { BankAccount } from '@/domain/finance';
import { mobileBudgetPlan } from '@/data/personal-finance-template';
import {
  defaultLifeProfile,
  lifeProfileIsCustomized,
  normalizeLifeProfile,
  type LifeProfile,
} from '@/domain/lifetime-utility';
import { normalizeDebtPlanLines } from '@/domain/obligations';
import {
  avgForecast,
  ewmaForecast,
  forecastMonths,
  monthKey,
  type BudgetPlan,
  type MobileTransaction,
} from '@/domain/mobile-finance';
import { env } from '@/config/env';
import {
  budgetIsBlank,
  canonicalJson,
  planConflictResolution,
  planSyncAction,
  resolveSaveConflict,
} from '@/services/cloud-sync';
import { currentNhostUserId } from '@/services/nhost-client';
import { userFacingError } from '@/services/user-facing-error';
import { appStateService, authService, bankSyncService } from '@/services';
import { suggestBudget, applySuggestedPlan, rememberAutoPlan, type RecurringStream } from '@/domain/suggested-budget';
import { buildBankTransactions, orphanedUserEdits, type CategorySource } from '@/services/bank-feed';
import { guessFromRules } from '@/services/category-rules';
import {
  HISTORY_PENDING_KEY,
  HISTORY_PENDING_UNTIL_KEY,
  HISTORY_PENDING_WINDOW_MS,
  shouldForceHistorySync,
} from '@/services/history-sync';
import { spendingRows, type Split } from '@/domain/allocations';
import { dropRowsAlreadyPresent, mergeBankRowsOverImports } from '@/services/import-dedupe';
import { normalizeMerchantKey, rememberedMerchantChoice } from '@/services/merchant-memory';

/**
 * Local persistence for everything the user touches. Backed by AsyncStorage today
 * (works identically on iOS/Android/web with zero config); the collection-based
 * API is deliberately shaped like a document store so SQLite can replace the
 * internals on native — when dev builds land for Plaid — without touching screens.
 */

const DB_PREFIX = 'penny:db:';

export type TransactionSource = 'sample' | 'import' | 'manual' | 'bank';

export type StoredTransaction = MobileTransaction & {
  split?: Split;
  source: TransactionSource;
  /** Bank rows only: where the category came from ("user" survives every re-sync). */
  categorySource?: CategorySource;
  /** Single-entry correction, excluded from merchant rules. */
  singleEntry?: boolean;
  /** Bank rows only: the charge has not posted yet. */
  pending?: boolean;
  /**
   * Keyword guesses and uncategorized imports stay on the radar until the user
   * confirms them. Absent on older saved rows, which fall back to the category.
   */
  needsReview?: boolean;
};

export type BankSyncState = {
  status: 'idle' | 'syncing' | 'done' | 'error' | 'signed-out';
  lastSyncedAt: string | null;
  message: string | null;
};

const BANK_LAST_SYNC_KEY = 'penny:bankLastSync';
/** The last budget Penny drafted, so a later history pull can update amounts the person has not changed. */
export const AUTO_PLAN_KEY = 'penny:autoPlan';
/** Set while a new bank is connected but its history has not arrived yet. */
const PLAN_WAITING_FOR_HISTORY_KEY = 'penny:planWaitingForHistory';
/** Don't hit Plaid more often than this on app open; "Sync now" ignores it. */
const AUTO_SYNC_EVERY_MS = 10 * 60 * 1000;

export type ForecastMethod = 'avg3' | 'avg6' | 'avg9' | 'avg12' | 'ewma';

export type PlanLine = {
  id: string;
  section: string;
  name: string;
  type: 'fixed' | 'flexible';
  amount: number;
  method: ForecastMethod;
  match?: [string, string][];
  /** Day of month for a fixed bill. Empty until a transaction or the person confirms one. */
  dueDay?: number | null;
  /** Outstanding balance on a debt line. Absent on snapshots saved before Wave 2. */
  balance?: number | null;
  /** APR as a percent (18.9 means 18.9%). Absent until the person sets one. */
  apr?: number | null;
};

export type GoalMode = 'track' | 'deadline';

export type GoalPlan = {
  id: string;
  name: string;
  target: number;
  current: number;
  monthlyTarget: number;
  mode: GoalMode;
  targetDate: string;
};

export type PlannedExpensePlan = {
  saved?: number;
  startMonth?: string;
  id: string;
  name: string;
  date: string;
  amount: number;
};

export type FeedTransactionPatch = {
  merchantName: string;
  category: string;
  amount: number;
};

type Collections = {
  transactions: StoredTransaction[];
  planLines: PlanLine[];
  adjustments: Record<string, number>;
  goals: GoalPlan[];
  plannedExpenses: PlannedExpensePlan[];
  cancelFlags: Record<string, boolean>;
  transactionEdits: Record<string, FeedTransactionPatch>;
  resolvedReviewIds: string[];
  lifeProfile: LifeProfile;
};

const COLLECTION_KEYS = Object.keys({
  transactions: null,
  planLines: null,
  adjustments: null,
  goals: null,
  plannedExpenses: null,
  cancelFlags: null,
  transactionEdits: null,
  resolvedReviewIds: null,
  lifeProfile: null,
} satisfies Record<keyof Collections, null>) as (keyof Collections)[];

async function readCollection<K extends keyof Collections>(key: K): Promise<Collections[K] | null> {
  try {
    const raw = await AsyncStorage.getItem(`${DB_PREFIX}${key}`);
    return raw ? (JSON.parse(raw) as Collections[K]) : null;
  } catch {
    return null;
  }
}

function persistCollection<K extends keyof Collections>(key: K, value: Collections[K]) {
  AsyncStorage.setItem(`${DB_PREFIX}${key}`, JSON.stringify(value)).catch(() => {});
}

/**
 * Categorized bank rows whose bank is no longer in the feed (disconnected or being
 * linked again). They are kept aside, never shown or counted, so a re-link can give
 * the new rows the person's categories back.
 */
const ORPHANED_EDITS_KEY = `${DB_PREFIX}orphanedBankEdits`;
const ORPHANED_EDITS_MAX = 3000;

async function readOrphanedEdits(): Promise<StoredTransaction[]> {
  try {
    const raw = await AsyncStorage.getItem(ORPHANED_EDITS_KEY);
    const parsed = raw ? (JSON.parse(raw) as unknown) : [];
    return Array.isArray(parsed) ? (parsed as StoredTransaction[]) : [];
  } catch {
    return [];
  }
}

/** Wipes every stored collection (used by "start fresh" in settings). */
export async function clearFinanceData() {
  await AsyncStorage.multiRemove([...COLLECTION_KEYS.map((key) => `${DB_PREFIX}${key}`), ORPHANED_EDITS_KEY]).catch(
    () => {}
  );
}

export function lineMatchesTransaction(transaction: MobileTransaction, line: PlanLine) {
  if (transaction.type !== 'expense') return false;

  if (line.match?.length) {
    return line.match.some(
      ([category, subcategory]) =>
        transaction.category === category &&
        ((transaction.subcategory ?? 'Uncategorized') === subcategory ||
          (transaction.subcategory ?? '').startsWith(`${subcategory}:`))
    );
  }

  return transaction.category === line.section && transaction.subcategory === line.name;
}

export function forecastLineAmount(
  line: PlanLine,
  method: ForecastMethod,
  transactions: MobileTransaction[]
) {
  const months = forecastMonths(transactions);
  const values = months.map((month) =>
    transactions
      .filter(
        (transaction) =>
          monthKey(transaction.date) === month && lineMatchesTransaction(transaction, line)
      )
      .reduce((sum, transaction) => sum + transaction.moneyOut, 0)
  );
  const amount =
    method === 'ewma' ? ewmaForecast(values) : avgForecast(values, Number(method.replace('avg', '')));
  return Math.round(amount);
}

/** Rebuilds a domain BudgetPlan from the editable plan lines, for the forecast helpers. */
export function planFromLines(lines: PlanLine[]): BudgetPlan {
  const sections = new Map<string, PlanLine[]>();
  for (const line of lines) {
    sections.set(line.section, [...(sections.get(line.section) ?? []), line]);
  }

  return {
    income: mobileBudgetPlan.income,
    sections: Array.from(sections.entries()).map(([title, sectionLines]) => ({
      title,
      lines: sectionLines.map((line) => ({
        name: line.name,
        type: line.type === 'fixed' ? ('fixed' as const) : ('variable' as const),
        monthly: line.amount,
        match: line.match,
      })),
    })),
  };
}

function seedTransactions(): StoredTransaction[] {
  return [];
}

const TEMPLATE_SECTIONS = new Set(mobileBudgetPlan.sections.map((section) => section.title));

/**
 * The $0 starter template is not a budget the person built. Matching Plaid categories
 * onto those line names would file groceries as "Food" instead of the app's categories.
 */
function matchingPlanLines(lines: PlanLine[]) {
  const untouched =
    lines.length === 0 || lines.every((line) => line.amount === 0 && TEMPLATE_SECTIONS.has(line.section));
  return untouched ? [] : lines;
}

function toSuggestedPlanLines(lines: { section: string; name: string; type: 'fixed' | 'flexible'; amount: number }[]): PlanLine[] {
  return lines.map((line) => ({
    id: `${line.section}::${line.name}`,
    section: line.section,
    name: line.name,
    type: line.type,
    amount: line.amount,
    method: 'avg6' as const,
    match: [[line.section, line.name]] as [string, string][],
  }));
}

function seedPlanLines(transactions: MobileTransaction[]): PlanLine[] {
  const hasHistory = transactions.some((transaction) => transaction.type === 'expense');
  return mobileBudgetPlan.sections.flatMap((section) =>
    section.lines.map<PlanLine>((line) => {
      const base: PlanLine = {
        id: `${section.title}::${line.name}`,
        section: section.title,
        name: line.name,
        type: line.type === 'fixed' ? 'fixed' : 'flexible',
        amount: 0,
        method: 'avg6',
        match: line.match,
      };
      if (hasHistory) {
        base.amount = forecastLineAmount(base, base.method, transactions);
      }
      return base;
    })
  );
}

function seedGoals(transactions: MobileTransaction[]): GoalPlan[] {
  void transactions;
  return [];
}

function seedPlannedExpenses(): PlannedExpensePlan[] {
  return [];
}

// ---- Saved-to-account helpers ---------------------------------------------------------

/** Whose data is on this phone. A different user signing in never sees it. */
export const DATA_OWNER_KEY = 'penny:dataOwner';
/** When this phone last saved to the account. */
const CLOUD_SAVED_AT_KEY = 'penny:cloudSavedAt';
/** Canonical snapshot of the last plan this phone successfully synced. */
const CLOUD_BASE_KEY = 'penny:cloudBase';
/** Set when the person edits the plan, and cleared when that edit is synced. */
const PLAN_DIRTY_KEY = 'penny:planDirty';
const CLOUD_SAVE_DELAY_MS = 3000;

/** Everything on the phone that belongs to one user, cleared on sign-out. */
const PER_USER_KEYS = [
  ...AI_KEYS,
  DATA_OWNER_KEY,
  CLOUD_SAVED_AT_KEY,
  CLOUD_BASE_KEY,
  PLAN_DIRTY_KEY,
  BANK_LAST_SYNC_KEY,
  'penny:setAsideOff',
  'penny:billReminders',
  AUTO_PLAN_KEY,
  PLAN_WAITING_FOR_HISTORY_KEY,
  HISTORY_PENDING_KEY,
  HISTORY_PENDING_UNTIL_KEY,
  SETUP_COMPLETE_KEY,
  BUDGET_STYLE_KEY,
  WIZARD_STATE_KEY,
];

type CloudSnapshot = {
  version: 1;
  collections: Partial<Collections>;
  prefs: { setupComplete: string | null; budgetStyle: string | null };
};

function emptyCollections(): Collections {
  return {
    transactions: [],
    planLines: [],
    adjustments: {},
    goals: [],
    plannedExpenses: [],
    cancelFlags: {},
    transactionEdits: {},
    resolvedReviewIds: [],
    lifeProfile: defaultLifeProfile(),
  };
}

/** Old account snapshots have no lifeProfile. Missing fields keep the defaults. */
function collectionsFromPartial(collections: Partial<Collections>): Collections {
  const merged: Collections = {
    ...emptyCollections(),
    ...collections,
    lifeProfile: normalizeLifeProfile(collections.lifeProfile),
  };
  merged.planLines = Array.isArray(merged.planLines) ? normalizeDebtPlanLines(merged.planLines) : [];
  return merged;
}

function seedCollections(): Collections {
  const transactions = seedTransactions();
  return {
    ...emptyCollections(),
    transactions,
    planLines: seedPlanLines(transactions),
    goals: seedGoals(transactions),
    plannedExpenses: seedPlannedExpenses(),
  };
}

async function buildSnapshot(collections: Collections): Promise<CloudSnapshot> {
  const [setupComplete, budgetStyle] = await Promise.all([
    AsyncStorage.getItem(SETUP_COMPLETE_KEY).catch(() => null),
    AsyncStorage.getItem(BUDGET_STYLE_KEY).catch(() => null),
  ]);
  return {
    version: 1,
    collections: {
      ...collections,
      // Bank rows come back from the server on every sync. Keep only the user's own
      // categories for them, which exist nowhere else.
      transactions: collections.transactions.filter(
        (transaction) => transaction.source !== 'bank' || transaction.categorySource === 'user'
      ),
    },
    prefs: { setupComplete, budgetStyle },
  };
}

function parseSnapshot(value: unknown): CloudSnapshot | null {
  if (!value || typeof value !== 'object') return null;
  const snapshot = value as Partial<CloudSnapshot>;
  if (snapshot.version !== 1 || !snapshot.collections || typeof snapshot.collections !== 'object') return null;
  return {
    version: 1,
    collections: snapshot.collections,
    prefs: snapshot.prefs ?? { setupComplete: null, budgetStyle: null },
  };
}

async function restorePrefs(prefs: CloudSnapshot['prefs']) {
  const writes: Promise<void>[] = [];
  if (prefs.setupComplete) writes.push(AsyncStorage.setItem(SETUP_COMPLETE_KEY, prefs.setupComplete));
  if (prefs.budgetStyle) writes.push(AsyncStorage.setItem(BUDGET_STYLE_KEY, prefs.budgetStyle));
  await Promise.all(writes).catch(() => undefined);
}

/** True when the collections hold something the user made, not just first-run seeds. */
function collectionsHaveUserWork(collections: Collections, setupComplete: string | null) {
  return Boolean(
    setupComplete ||
      collections.goals.length > 0 ||
      collections.plannedExpenses.length > 0 ||
      collections.planLines.some((line) => line.amount !== 0) ||
      collections.transactions.some(
        (transaction) =>
          (transaction.source !== 'bank' && transaction.source !== 'sample') ||
          transaction.categorySource === 'user'
      ) ||
      lifeProfileIsCustomized(collections.lifeProfile)
  );
}

/** True when the phone holds something the user made, not just first-run seeds. */
async function hasUserData(collections: Collections) {
  const setupComplete = await AsyncStorage.getItem(SETUP_COMPLETE_KEY).catch(() => null);
  return collectionsHaveUserWork(collections, setupComplete);
}

/** The shape that is compared and saved. Bank rows the user did not categorize stay out. */
function normalizeStoredSnapshot(snapshot: CloudSnapshot): CloudSnapshot {
  const collections = collectionsFromPartial(snapshot.collections);
  collections.transactions = collections.transactions.filter(
    (transaction) => transaction.source !== 'bank' || transaction.categorySource === 'user'
  );
  return {
    version: 1,
    collections,
    prefs: {
      setupComplete: snapshot.prefs?.setupComplete ?? null,
      budgetStyle: snapshot.prefs?.budgetStyle ?? null,
    },
  };
}

function storedSnapshotBody(snapshot: CloudSnapshot) {
  return canonicalJson(normalizeStoredSnapshot(snapshot));
}

function workOfSnapshot(snapshot: CloudSnapshot) {
  const collections = collectionsFromPartial(snapshot.collections);
  return {
    collections,
    hasUserWork: collectionsHaveUserWork(collections, snapshot.prefs?.setupComplete ?? null),
    budgetBlank: budgetIsBlank(collections.planLines.map((line) => line.amount)),
  };
}

/** This phone has its own plan and the account has another. Only the user can choose. */
function askRestoreOrKeep(savedAt: string): Promise<'restore' | 'push'> {
  const when = new Date(savedAt).toLocaleDateString('en-US', { month: 'long', day: 'numeric' });
  if (Platform.OS === 'web' && typeof window !== 'undefined' && typeof window.confirm === 'function') {
    const useSaved = window.confirm(
      `Your account has a plan saved on ${when}. This browser has a different one.\n\nOK keeps the saved plan. Cancel replaces it with this browser's plan.`
    );
    return Promise.resolve(useSaved ? 'restore' : 'push');
  }
  return new Promise((resolve) => {
    Alert.alert(
      'Use your saved plan?',
      `Your account has a plan saved on ${when}. This phone has a different one. Which should Penny keep?`,
      [
        { text: 'Keep this phone’s', onPress: () => resolve('push') },
        { text: 'Use saved plan', onPress: () => resolve('restore') },
      ],
      { cancelable: false }
    );
  });
}

type Updater<T> = T | ((previous: T) => T);

function resolveUpdater<T>(updater: Updater<T>, previous: T): T {
  return typeof updater === 'function' ? (updater as (value: T) => T)(previous) : updater;
}

type FinanceStore = {
  ready: boolean;
  spending: StoredTransaction[];
  transactions: StoredTransaction[];
  planLines: PlanLine[];
  adjustments: Record<string, number>;
  goals: GoalPlan[];
  plannedExpenses: PlannedExpensePlan[];
  lifeProfile: LifeProfile;
  cancelFlags: Record<string, boolean>;
  transactionEdits: Record<string, FeedTransactionPatch>;
  resolvedReviewIds: string[];
  addTransactions: (rows: StoredTransaction[]) => void;
  updateTransaction: (id: string, patch: Partial<StoredTransaction>) => void;
  deleteTransaction: (id: string) => void;
  setPlanLines: (updater: Updater<PlanLine[]>) => void;
  setAdjustments: (updater: Updater<Record<string, number>>) => void;
  setGoals: (updater: Updater<GoalPlan[]>) => void;
  setPlannedExpenses: (updater: Updater<PlannedExpensePlan[]>) => void;
  setLifeProfile: (updater: Updater<LifeProfile>) => void;
  setCancelFlags: (updater: Updater<Record<string, boolean>>) => void;
  setTransactionEdits: (updater: Updater<Record<string, FeedTransactionPatch>>) => void;
  markReviewResolved: (id: string) => void;
  /**
   * Best category for an imported row. `confirmed` is true only when it comes from a
   * category the user already chose for this merchant. Keyword guesses are not confirmed.
   */
  guessCategory: (
    item: string
  ) => { category: string; subcategory: string | null; confirmed: boolean } | null;
  /** Connected banks: sync state, and a manual "Sync now". */
  bankSync: BankSyncState;
  /** Balances from the last successful bank read. Empty until a bank is linked. */
  bankAccounts: BankAccount[];
  /** Plaid recurring streams from the last sync. The budget draft uses them for fixed bills. */
  recurringStreams: RecurringStream[];
  refreshBank: (options?: { sync?: boolean; fillEmptyLines?: boolean; historyPending?: boolean }) => Promise<void>;
  /** Saves to the account, signs out, and clears this user's data from the phone. */
  signOutAndClear: (options?: { skipSave?: boolean }) => Promise<void>;
  /** Clears this user's data from the phone (after the account itself is deleted). */
  clearLocal: () => Promise<void>;
  /** Wipes storage and returns the in-memory store to first-run seed data. */
  resetToSeeds: () => Promise<void>;
};

const FinanceContext = createContext<FinanceStore | null>(null);

export function FinanceProvider({ children }: PropsWithChildren) {
  const [ready, setReady] = useState(false);
  const [transactions, setTransactionsState] = useState<StoredTransaction[]>([]);
  const [planLines, setPlanLinesState] = useState<PlanLine[]>([]);
  const [adjustments, setAdjustmentsState] = useState<Record<string, number>>({});
  const [goals, setGoalsState] = useState<GoalPlan[]>([]);
  const [plannedExpenses, setPlannedExpensesState] = useState<PlannedExpensePlan[]>([]);
  const [lifeProfile, setLifeProfileState] = useState<LifeProfile>(defaultLifeProfile);
  const [cancelFlags, setCancelFlagsState] = useState<Record<string, boolean>>({});
  const [transactionEdits, setTransactionEditsState] = useState<Record<string, FeedTransactionPatch>>({});
  const [resolvedReviewIds, setResolvedReviewIdsState] = useState<string[]>([]);
  const [bankSync, setBankSync] = useState<BankSyncState>({
    status: 'idle',
    lastSyncedAt: null,
    message: null,
  });
  const [bankAccounts, setBankAccounts] = useState<BankAccount[]>([]);
  const [recurringStreams, setRecurringStreams] = useState<RecurringStream[]>([]);
  // The bank merge runs async, so it reads the latest plan from a ref, not a stale closure.
  const planLinesRef = useRef<PlanLine[]>([]);
  planLinesRef.current = planLines;
  const transactionsRef = useRef<StoredTransaction[]>([]);
  transactionsRef.current = transactions;
  const bankBusy = useRef(false);
  /** False until the account copy has been adopted. Derived drafts wait for that. */
  const syncReady = useRef(false);
  /** Starts the account sync again after a failed launch. No-op while one is running. */
  const retryAccount = useRef<() => void>(() => undefined);
  const bankFollowUp = useRef<{ sync?: boolean; fillEmptyLines?: boolean; historyPending?: boolean } | null>(null);
  const [syncEpoch, setSyncEpoch] = useState(0);

  const refreshBank = useCallback(async (incoming: { sync?: boolean; fillEmptyLines?: boolean; historyPending?: boolean } = {}) => {
    if (env.dataSource !== 'nhost') return;
    const options = {
      sync: Boolean(incoming.sync || bankFollowUp.current?.sync),
      fillEmptyLines: Boolean(incoming.fillEmptyLines || bankFollowUp.current?.fillEmptyLines),
      historyPending: incoming.historyPending ?? bankFollowUp.current?.historyPending,
    };
    bankFollowUp.current = null;
    // The launch draft used to run beside the account sync and mark the cache dirty
    // before the saved plan was adopted. Hold it until that adoption finishes.
    if (!syncReady.current || bankBusy.current) {
      bankFollowUp.current = options;
      // An asked-for sync used to stop here without a word when launch could not reach
      // the account. Try the account again; a success runs the waiting sync.
      if (!syncReady.current && options.sync) {
        setBankSync((previous) => ({ ...previous, status: 'syncing', message: null }));
        retryAccount.current();
      }
      return;
    }
    bankBusy.current = true;
    try {
      const user = await authService.getCurrentUser().catch(() => null);
      if (!user) {
        setBankAccounts([]);
        setBankSync((previous) => ({ ...previous, status: 'signed-out', message: null }));
        return;
      }
      setBankSync((previous) => ({ ...previous, status: 'syncing', message: null }));
      let syncNote: string | null = null;
      let historyPending = options.historyPending;
      if (options.sync) {
        try {
          const synced = await bankSyncService.syncAll();
          if (synced.historicalComplete === true) historyPending = false;
          else if (synced.historicalComplete === false) historyPending = true;
        } catch (error) {
          // Still show what the server already has; say why it may be stale.
          syncNote = error instanceof Error ? error.message : 'Could not reach your bank just now.';
        }
      }
      const [rows, accounts, rawRecurring] = await Promise.all([
        bankSyncService.listBankFeed(),
        bankSyncService.listAccounts().catch(() => [] as BankAccount[]),
        bankSyncService.listRecurring().catch(() => [] as RecurringStream[]),
      ]);
      setBankAccounts(accounts);
      setRecurringStreams(rawRecurring);
      const previous = transactionsRef.current;
      const merchantChoice = (merchant: string) => rememberedMerchantChoice(previous, merchant);
      const orphans = await readOrphanedEdits();
      // Recategorize every bank row that the person has not edited. Stored Plaid categories
      // are still on the server, so an improved map applies to history already downloaded.
      const bankRows = buildBankTransactions(
        rows,
        [...previous, ...orphans],
        matchingPlanLines(planLinesRef.current),
        merchantChoice
      );
      const stillOrphaned = orphanedUserEdits([...previous, ...orphans], bankRows);
      const orphanIds = new Set<string>();
      const nextOrphans = stillOrphaned
        .filter((row) => (orphanIds.has(row.id) ? false : (orphanIds.add(row.id), true)))
        .sort((a, b) => b.date.localeCompare(a.date))
        .slice(0, ORPHANED_EDITS_MAX);
      AsyncStorage.setItem(ORPHANED_EDITS_KEY, JSON.stringify(nextOrphans)).catch(() => {});
      // A bank row that arrives for a charge the person already imported from a file
      // replaces the imported copy, so it is not counted twice. A category the person
      // chose on the imported copy moves to the bank row.
      const merged = mergeBankRowsOverImports(previous, bankRows);
      const droppedById = new Map(merged.dropped.map((row) => [row.id, row]));
      const carried = new Map<string, StoredTransaction>();
      for (const match of merged.matches) {
        const imported = droppedById.get(match.droppedId);
        if (imported?.categorySource === 'user') carried.set(match.matchedId, imported);
      }
      const next = carried.size
        ? merged.transactions.map((row) => {
            const imported = carried.get(row.id);
            if (!imported || row.categorySource === 'user') return row;
            return {
              ...row,
              // A matched import has the same amount and direction. Preserve a
              // report correction even when the feed called it a different type.
              ...(imported.singleEntry && {
                singleEntry: true, type: imported.type, split: imported.split,
                moneyIn: imported.moneyIn, moneyOut: imported.moneyOut,
              }),
              category: imported.category,
              subcategory: imported.subcategory,
              categorySource: 'user' as const,
              needsReview: imported.singleEntry ? imported.needsReview : false,
            };
          })
        : merged.transactions;
      transactionsRef.current = next;
      setTransactionsState(next);
      persistCollection('transactions', next);
      const storedPending = (await AsyncStorage.getItem(HISTORY_PENDING_KEY).catch(() => null)) === '1';
      const pendingHistory = historyPending === true || (historyPending !== false && storedPending);
      if (historyPending === true) {
        const until = await AsyncStorage.getItem(HISTORY_PENDING_UNTIL_KEY).catch(() => null);
        const writes = [AsyncStorage.setItem(HISTORY_PENDING_KEY, '1')];
        if (!until) writes.push(AsyncStorage.setItem(HISTORY_PENDING_UNTIL_KEY, String(Date.now() + HISTORY_PENDING_WINDOW_MS)));
        await Promise.all(writes).catch(() => undefined);
      } else if (historyPending === false) {
        await AsyncStorage.multiRemove([HISTORY_PENDING_KEY, HISTORY_PENDING_UNTIL_KEY]).catch(() => undefined);
      }
      const suggestion = suggestBudget(next, rawRecurring);
      const previousAutoRaw = await AsyncStorage.getItem(AUTO_PLAN_KEY).catch(() => null);
      let previousAuto: { id: string; amount: number }[] | null = null;
      if (previousAutoRaw) {
        try {
          const parsed = JSON.parse(previousAutoRaw) as { id: string; amount: number }[];
          if (Array.isArray(parsed)) previousAuto = parsed;
        } catch {
          previousAuto = null;
        }
      }
      const blank = planLinesRef.current.length === 0 || planLinesRef.current.every((line) => line.amount === 0);
      if (suggestion.lines.length > 0 && (blank || previousAuto || pendingHistory || options.fillEmptyLines)) {
        const drafted = applySuggestedPlan(
          planLinesRef.current,
          toSuggestedPlanLines(suggestion.lines),
          previousAuto,
          { addLines: blank || pendingHistory || options.fillEmptyLines === true }
        );
        const changed =
          drafted.length !== planLinesRef.current.length ||
          drafted.some((line, index) => line.amount !== planLinesRef.current[index]?.amount || line.id !== planLinesRef.current[index]?.id);
        if (changed) {
          planLinesRef.current = drafted;
          setPlanLinesState(drafted);
          persistCollection('planLines', drafted);
        }
        await AsyncStorage.setItem(
          AUTO_PLAN_KEY,
          JSON.stringify(
            rememberAutoPlan(
              drafted,
              toSuggestedPlanLines(suggestion.lines),
              previousAuto
            )
          )
        ).catch(() => undefined);
      }
      // A new bank brings the history the plan was missing. This flag only tracks
      // whether any spending has arrived; the draft above sets the amounts.
      const waitingForHistory =
        options.fillEmptyLines ||
        (await AsyncStorage.getItem(PLAN_WAITING_FOR_HISTORY_KEY).catch(() => null)) === '1';
      if (waitingForHistory) {
        const hasHistory = bankRows.some((transaction) => transaction.type === 'expense');
        await (hasHistory && historyPending !== true
          ? AsyncStorage.removeItem(PLAN_WAITING_FOR_HISTORY_KEY)
          : AsyncStorage.setItem(PLAN_WAITING_FOR_HISTORY_KEY, '1')
        ).catch(() => undefined);
      }
      // Review now happens on the phone; empty the old server queue so nothing shows twice.
      await bankSyncService.clearServerReviewQueue().catch(() => undefined);
      const syncedAt = new Date().toISOString();
      // Only a real Plaid sync resets the 10-minute clock; a read of the server feed does not.
      if (!syncNote && options.sync) {
        await AsyncStorage.setItem(BANK_LAST_SYNC_KEY, syncedAt).catch(() => undefined);
      }
      setBankSync({
        status: syncNote ? 'error' : 'done',
        lastSyncedAt: !syncNote && options.sync
          ? syncedAt
          : await AsyncStorage.getItem(BANK_LAST_SYNC_KEY).catch(() => null),
        message: syncNote,
      });
    } catch (error) {
      setBankSync((previous) => ({
        ...previous,
        status: 'error',
        message: userFacingError(error, 'Bank sync failed.'),
      }));
    } finally {
      bankBusy.current = false;
      const next = bankFollowUp.current;
      if (next) {
        bankFollowUp.current = null;
        void refreshBank(next);
      }
    }
  }, []);

  // Sync on launch and whenever the app comes back to the foreground, at most every 10 minutes.
  // Launch waits until the account plan is in place, so a draft cannot replace it.
  useEffect(() => {
    if (!ready || syncEpoch === 0 || env.dataSource !== 'nhost') return;
    const maybeSync = async () => {
      const [last, pendingFlag, untilRaw] = await Promise.all([
        AsyncStorage.getItem(BANK_LAST_SYNC_KEY).catch(() => null),
        AsyncStorage.getItem(HISTORY_PENDING_KEY).catch(() => null),
        AsyncStorage.getItem(HISTORY_PENDING_UNTIL_KEY).catch(() => null),
      ]);
      const stale = !last || Date.now() - new Date(last).getTime() > AUTO_SYNC_EVERY_MS;
      const until = untilRaw ? Number(untilRaw) : null;
      const sync = shouldForceHistorySync({
        pending: pendingFlag === '1',
        pendingUntil: until != null && Number.isFinite(until) ? until : null,
        now: Date.now(),
        stale,
      });
      void refreshBank({ sync });
    };
    void maybeSync();
    const subscription = AppState.addEventListener('change', (state) => {
      if (state === 'active') void maybeSync();
    });
    return () => subscription.remove();
  }, [ready, syncEpoch, refreshBank]);

  // ---- Saved to the account -------------------------------------------------------------
  // The signed-in account is the source of truth. Local storage is a cache of the last
  // synced plan plus any edits that have not been saved yet. Edits save on their own.

  const latest = useRef<Collections>(emptyCollections());
  latest.current = {
    transactions,
    planLines,
    adjustments,
    goals,
    plannedExpenses,
    cancelFlags,
    transactionEdits,
    resolvedReviewIds,
    lifeProfile,
  };
  /** The user whose data is on screen now. Saving starts only once this is set. */
  const cloudUser = useRef<string | null>(null);
  const cloudTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const lastPushed = useRef<string | null>(null);
  /** Canonical snapshot of the last successful sync. Null until this phone has synced. */
  const baselineBody = useRef<string | null>(null);
  /** Version of the server row this phone last read or wrote. Null until the first insert. */
  const cloudVersion = useRef<number | null>(null);
  /** True after the person edits, until that edit is what the account has. */
  const userEdited = useRef(false);
  const conflictOpen = useRef(false);
  /** One save at a time. A second launch write used to lose the version check and ask. */
  const saveQueue = useRef(Promise.resolve());
  /** User id whose reconcile is in flight or finished. Stops the auth listener starting two. */
  const reconcileFor = useRef<string | null>(null);

  const markUserEdited = useCallback(() => {
    userEdited.current = true;
    AsyncStorage.setItem(PLAN_DIRTY_KEY, '1').catch(() => undefined);
  }, []);

  const applyCollections = useCallback((collections: Partial<Collections>) => {
    const next = collectionsFromPartial(collections);
    // Bank rows come back on the next sync; only the ones the user categorized are saved.
    latest.current = next;
    transactionsRef.current = next.transactions;
    planLinesRef.current = next.planLines;
    setTransactionsState(next.transactions);
    setPlanLinesState(next.planLines);
    setAdjustmentsState(next.adjustments);
    setGoalsState(next.goals);
    setPlannedExpensesState(next.plannedExpenses);
    setLifeProfileState(next.lifeProfile);
    setCancelFlagsState(next.cancelFlags);
    setTransactionEditsState(next.transactionEdits);
    setResolvedReviewIdsState(next.resolvedReviewIds);
    for (const key of COLLECTION_KEYS) persistCollection(key, next[key] as never);
  }, []);

  const rememberSync = useCallback(async (body: string, savedAt: string, version: number, clearDirty: boolean) => {
    lastPushed.current = body;
    baselineBody.current = body;
    cloudVersion.current = version;
    const writes: Promise<unknown>[] = [
      AsyncStorage.setItem(CLOUD_SAVED_AT_KEY, savedAt),
      AsyncStorage.setItem(CLOUD_BASE_KEY, body),
    ];
    if (clearDirty) {
      userEdited.current = false;
      writes.push(AsyncStorage.removeItem(PLAN_DIRTY_KEY));
    }
    await Promise.all(writes).catch(() => undefined);
  }, []);

  const restoreCloud = useCallback(async (snapshot: CloudSnapshot, savedAt: string, version: number) => {
    applyCollections(snapshot.collections ?? {});
    await restorePrefs(snapshot.prefs);
    // The phone's draft memory can describe a different budget than the one just
    // restored. Drop it so the next draft fills empty lines and leaves saved amounts.
    await AsyncStorage.removeItem(AUTO_PLAN_KEY).catch(() => undefined);
    await rememberSync(storedSnapshotBody(snapshot), savedAt, version, true);
    // The wizard may be on screen because this phone looked new. Go to the restored plan.
    if (snapshot.prefs?.setupComplete) router.navigate('/');
  }, [applyCollections, rememberSync]);

  const pushToCloud = useCallback(async () => {
    const run = async () => {
      if (cloudTimer.current) {
        clearTimeout(cloudTimer.current);
        cloudTimer.current = null;
      }
      if (!syncReady.current || !cloudUser.current) return;

      for (let attempt = 0; attempt < 4; attempt++) {
        const snapshot = normalizeStoredSnapshot(await buildSnapshot(latest.current));
        const body = canonicalJson(snapshot);
        if (body === lastPushed.current) return;

        const result = await appStateService.save(snapshot, cloudVersion.current);
        if (result.status === 'saved') {
          const latestBody = storedSnapshotBody(await buildSnapshot(latest.current));
          await rememberSync(body, result.updatedAt, result.version, latestBody === body);
          if (latestBody === body) return;
          continue;
        }

        const remoteSnapshot = parseSnapshot(result.state);
        const remoteBody = remoteSnapshot ? storedSnapshotBody(remoteSnapshot) : null;
        const localWork = workOfSnapshot(snapshot);
        let decision: 'adopt' | 'retry' | 'restore' | 'ask';
        if (!remoteSnapshot || !remoteBody) {
          decision = userEdited.current ? 'ask' : 'restore';
        } else {
          const remoteWork = workOfSnapshot(remoteSnapshot);
          decision = resolveSaveConflict({
            localSnapshot: body,
            remoteSnapshot: remoteBody,
            baselineSnapshot: baselineBody.current,
            localUserEdited: userEdited.current,
            localHasUserWork: localWork.hasUserWork,
            remoteHasUserWork: remoteWork.hasUserWork,
            localBudgetBlank: localWork.budgetBlank,
          });
        }

        if (decision === 'adopt' && remoteBody) {
          const latestBody = storedSnapshotBody(await buildSnapshot(latest.current));
          await rememberSync(remoteBody, result.updatedAt, result.version, latestBody === remoteBody);
          if (latestBody === remoteBody) return;
          continue;
        }
        if (decision === 'restore') {
          if (remoteSnapshot) await restoreCloud(remoteSnapshot, result.updatedAt, result.version);
          return;
        }
        if (decision === 'retry') {
          cloudVersion.current = result.version;
          continue;
        }
        if (conflictOpen.current) return;

        conflictOpen.current = true;
        try {
          const action = planConflictResolution(await askRestoreOrKeep(result.updatedAt), result);
          if (action.type === 'restore') {
            if (remoteSnapshot) await restoreCloud(remoteSnapshot, action.updatedAt, action.version);
            return;
          }
          cloudVersion.current = action.expectedVersion;
        } finally {
          conflictOpen.current = false;
        }
      }
    };

    const queued = saveQueue.current.then(run, run);
    saveQueue.current = queued.then(
      () => undefined,
      () => undefined
    );
    return queued;
  }, [rememberSync, restoreCloud]);

  /** Lines up local data with the account when a user signs in (or opens the app signed in). */
  const reconcileWithCloud = useCallback(
    async (userId: string) => {
      const owner = await AsyncStorage.getItem(DATA_OWNER_KEY).catch(() => null);
      if (owner && owner !== userId) {
        await clearReminders();
        setBankAccounts([]);
        setRecurringStreams([]);
        // Someone else's data is still on this phone. Never show it, never save it here.
        applyCollections(seedCollections());
        await AsyncStorage.multiRemove(PER_USER_KEYS).catch(() => undefined);
        userEdited.current = false;
        baselineBody.current = null;
        lastPushed.current = null;
      }
      const [localSavedAt, dirtyFlag, baseline] = await Promise.all([
        AsyncStorage.getItem(CLOUD_SAVED_AT_KEY).catch(() => null),
        AsyncStorage.getItem(PLAN_DIRTY_KEY).catch(() => null),
        AsyncStorage.getItem(CLOUD_BASE_KEY).catch(() => null),
      ]);
      userEdited.current = dirtyFlag === '1' || userEdited.current;
      baselineBody.current = baseline;

      const remote = await appStateService.load();
      const remoteSnapshot = remote ? parseSnapshot(remote.state) : null;
      const localSnapshot = normalizeStoredSnapshot(await buildSnapshot(latest.current));
      const localBody = canonicalJson(localSnapshot);
      const localWork = workOfSnapshot(localSnapshot);
      const remoteWork = remoteSnapshot ? workOfSnapshot(remoteSnapshot) : null;
      let action = planSyncAction({
        localSnapshot: localBody,
        remoteSnapshot: remoteSnapshot ? storedSnapshotBody(remoteSnapshot) : null,
        baselineSnapshot: baseline,
        sameOwner: owner === userId,
        localUserEdited: userEdited.current,
        localHasUserWork: localWork.hasUserWork,
        remoteHasUserWork: remoteWork?.hasUserWork ?? false,
        remoteIsNewer: Boolean(remote && (!localSavedAt || remote.updatedAt > localSavedAt)),
        localBudgetBlank: localWork.budgetBlank,
      });

      if (action === 'ask' && remote) {
        const choice = await askRestoreOrKeep(remote.updatedAt);
        action = choice === 'restore' ? 'restore' : 'push';
      }

      await AsyncStorage.setItem(DATA_OWNER_KEY, userId).catch(() => undefined);
      cloudUser.current = userId;
      cloudVersion.current = remote?.version ?? null;
      syncReady.current = true;

      try {
        if (action === 'restore' && remote && remoteSnapshot) {
          await restoreCloud(remoteSnapshot, remote.updatedAt, remote.version);
        } else if (action === 'push') {
          await pushToCloud();
      } else if (remote && remoteSnapshot) {
        // The first time this phone records a baseline, drop draft memory. An older
        // draft record stored edited amounts as if Penny had chosen them, and the
        // next open would replace those edits.
        if (!baseline) await AsyncStorage.removeItem(AUTO_PLAN_KEY).catch(() => undefined);
        const currentBody = storedSnapshotBody(await buildSnapshot(latest.current));
        await rememberSync(localBody, remote.updatedAt, remote.version, currentBody === localBody);
      }
      } catch {
        // The cache is still on the phone. The next edit, or the next launch, tries the save again.
      } finally {
        // Bank drafts and later edits wait until the account copy is adopted.
        setSyncEpoch((epoch) => epoch + 1);
      }
    },
    [applyCollections, pushToCloud, rememberSync, restoreCloud]
  );

  useEffect(() => {
    if (!ready || env.dataSource !== 'nhost') return;
    let cancelled = false;
    const start = (userId: string | null) => {
      if (cancelled) return;
      if (!userId) {
        cloudUser.current = null;
        cloudVersion.current = null;
        syncReady.current = false;
        reconcileFor.current = null;
        setBankSync((previous) => ({ ...previous, status: 'signed-out', message: null }));
        return;
      }
      // Already lined up, or a second auth callback arrived before the first reconcile finished.
      if (syncReady.current && cloudUser.current === userId) return;
      if (reconcileFor.current === userId) return;
      reconcileFor.current = userId;
      reconcileWithCloud(userId).catch((error) => {
        // Offline or the server is down: keep working locally and try again next time.
        if (cancelled || reconcileFor.current !== userId) return;
        reconcileFor.current = null;
        cloudUser.current = null;
        syncReady.current = false;
        setBankSync((previous) => ({
          ...previous,
          status: 'error',
          message: userFacingError(error, 'Could not reach your account. Check your connection and try again.'),
        }));
      });
    };
    retryAccount.current = () => start(currentNhostUserId());
    // Coming back to the app is a good time to retry a launch that failed.
    const foreground = AppState.addEventListener('change', (state) => {
      if (state === 'active' && !syncReady.current) retryAccount.current();
    });
    // onAuthChange reports the current user itself. Calling currentUserId() as well
    // started two reconciles, and the second save opened the plan prompt.
    const unsubscribe = appStateService.onAuthChange(start);
    return () => {
      cancelled = true;
      foreground.remove();
      retryAccount.current = () => undefined;
      unsubscribe();
    };
  }, [ready, reconcileWithCloud]);

  // Save a few seconds after the last change, so a burst of edits is one write.
  useEffect(() => {
    if (!ready || syncEpoch === 0 || !syncReady.current || !cloudUser.current) return;
    if (cloudTimer.current) clearTimeout(cloudTimer.current);
    cloudTimer.current = setTimeout(() => {
      pushToCloud().catch(() => undefined);
    }, CLOUD_SAVE_DELAY_MS);
  }, [
    ready,
    syncEpoch,
    pushToCloud,
    transactions,
    planLines,
    adjustments,
    goals,
    plannedExpenses,
    lifeProfile,
    cancelFlags,
    transactionEdits,
    resolvedReviewIds,
  ]);

  // Save right away when the app goes to the background; it may not come back.
  useEffect(() => {
    const subscription = AppState.addEventListener('change', (state) => {
      if (state !== 'active') pushToCloud().catch(() => undefined);
    });
    return () => subscription.remove();
  }, [pushToCloud]);

  const clearLocal = useCallback(async () => {
    cloudUser.current = null;
    cloudVersion.current = null;
    syncReady.current = false;
    reconcileFor.current = null;
    userEdited.current = false;
    baselineBody.current = null;
    await clearReminders();
    setBankAccounts([]);
    setRecurringStreams([]);
    setBankSync({ status: 'idle', lastSyncedAt: null, message: null });
    await clearFinanceData();
    await AsyncStorage.multiRemove(PER_USER_KEYS).catch(() => undefined);
    lastPushed.current = null;
    applyCollections(seedCollections());
  }, [applyCollections]);

  const signOutAndClear = useCallback(
    async (options: { skipSave?: boolean } = {}) => {
      if (!options.skipSave) {
        // Never lined up with the account (offline since sign-in): nothing has been saved yet.
        if (!cloudUser.current && (await hasUserData(latest.current))) {
          throw new Error('Your plan has not been saved to your account yet.');
        }
        await pushToCloud();
      }
      cloudUser.current = null;
      cloudVersion.current = null;
      await authService.signOut();
      await clearLocal();
    },
    [clearLocal, pushToCloud]
  );

  useEffect(() => {
    let mounted = true;

    async function load() {
      // Drop merchant suggestions from versions that did not record an account owner.
      void AsyncStorage.multiRemove(['penny:aiMerchantGuesses', 'penny:aiMerchantGuesses:v2']).catch(() => {});
      const [
        storedTransactions,
        storedPlanLines,
        storedAdjustments,
        storedGoals,
        storedPlannedExpenses,
        storedCancelFlags,
        storedEdits,
        storedResolved,
        storedLifeProfile,
      ] = await Promise.all([
        readCollection('transactions'),
        readCollection('planLines'),
        readCollection('adjustments'),
        readCollection('goals'),
        readCollection('plannedExpenses'),
        readCollection('cancelFlags'),
        readCollection('transactionEdits'),
        readCollection('resolvedReviewIds'),
        readCollection('lifeProfile'),
      ]);
      if (!mounted) return;

      const seededTransactions = (storedTransactions ?? seedTransactions()).filter(
        (transaction) => transaction.source !== 'sample'
      );
      const storedPersonalGoals =
        storedGoals?.filter((goal) => !(goal.id === 'home' && goal.name === 'First home fund')) ??
        null;
      const storedPersonalExpenses =
        storedPlannedExpenses?.filter((expense) => !expense.id.startsWith('expense-')) ?? null;
      setTransactionsState(seededTransactions);
      setPlanLinesState(
        storedPlanLines ? normalizeDebtPlanLines(storedPlanLines) : seedPlanLines(seededTransactions)
      );
      setAdjustmentsState(storedAdjustments ?? {});
      setGoalsState(storedPersonalGoals ?? seedGoals(seededTransactions));
      setPlannedExpensesState(storedPersonalExpenses ?? seedPlannedExpenses());
      setLifeProfileState(normalizeLifeProfile(storedLifeProfile));
      setCancelFlagsState(storedCancelFlags ?? {});
      setTransactionEditsState(storedEdits ?? {});
      setResolvedReviewIdsState(storedResolved ?? []);
      setReady(true);
    }

    load().catch(() => {
      if (!mounted) return;
      // Storage unavailable: run on seeds so the app still works this session.
      const seeded = seedTransactions();
      setTransactionsState(seeded);
      setPlanLinesState(seedPlanLines(seeded));
      setGoalsState(seedGoals(seeded));
      setPlannedExpensesState(seedPlannedExpenses());
      setLifeProfileState(defaultLifeProfile());
      setReady(true);
    });

    return () => {
      mounted = false;
    };
  }, []);

  const spending = useMemo(() => spendingRows(transactions), [transactions]);
  const value = useMemo<FinanceStore>(() => {
    const setTransactions = (updater: Updater<StoredTransaction[]>) => {
      markUserEdited();
      setTransactionsState((previous) => {
        const next = resolveUpdater(updater, previous);
        persistCollection('transactions', next);
        return next;
      });
    };

    const simpleSetter =
      <K extends keyof Collections>(
        key: K,
        set: (updater: (previous: Collections[K]) => Collections[K]) => void
      ) =>
      (updater: Updater<Collections[K]>) => {
        markUserEdited();
        set((previous) => {
          const next = resolveUpdater(updater, previous);
          persistCollection(key, next);
          return next;
        });
      };

    return {
      ready,
      spending,
      transactions,
      planLines,
      adjustments,
      goals,
      plannedExpenses,
      lifeProfile,
      cancelFlags,
      transactionEdits,
      resolvedReviewIds,
      addTransactions: (rows) =>
        setTransactions((previous) => {
          const hasUserData = previous.some((transaction) => transaction.source !== 'sample');
          const nextBase = hasUserData ? previous : previous.filter((transaction) => transaction.source !== 'sample');
          // The preview already drops file rows that are in the bank feed. Check again
          // here, because a sync can land between the preview and this tap.
          const imported = rows.filter((row) => row.source === 'import');
          const others = rows.filter((row) => row.source !== 'import');
          const fresh = imported.length ? dropRowsAlreadyPresent(imported, nextBase).kept : imported;
          return [...nextBase, ...others, ...fresh];
        }),
      updateTransaction: (id, patch) =>
        setTransactions((previous) => {
          const target = previous.find((transaction) => transaction.id === id);
          // Undo and report corrections supply their own source and apply only to this row.
          const singleRow = patch.categorySource !== undefined;
          const recategorized =
            !singleRow &&
            target?.source === 'bank' &&
            patch.category !== undefined &&
            patch.category !== 'Uncategorized';
          const merchantKey = recategorized && target ? normalizeMerchantKey(target.item) : null;
          return previous.map((transaction) => {
            if (transaction.id === id) {
              // A bank row stays a bank row (the editor writes source "manual"), or the
              // next sync would add it a second time.
              const sourcePatch = transaction.source === 'bank' ? { source: 'bank' as const } : {};
              return recategorized
                ? { ...transaction, ...patch, ...sourcePatch, singleEntry: false, categorySource: 'user' as const }
                : { ...transaction, ...patch, ...sourcePatch };
            }
            if (
              merchantKey &&
              transaction.source === 'bank' &&
              transaction.type === 'expense' &&
              transaction.categorySource !== 'user' &&
              normalizeMerchantKey(transaction.item) === merchantKey
            ) {
              return {
                ...transaction,
                category: patch.category ?? transaction.category,
                subcategory: patch.subcategory !== undefined ? patch.subcategory : transaction.subcategory,
                categorySource: 'history' as const,
              };
            }
            return transaction;
          });
        }),
      deleteTransaction: (id) =>
        setTransactions((previous) => previous.filter((transaction) => transaction.id !== id)),
      setPlanLines: simpleSetter('planLines', setPlanLinesState),
      setAdjustments: simpleSetter('adjustments', setAdjustmentsState),
      setGoals: simpleSetter('goals', setGoalsState),
      setPlannedExpenses: simpleSetter('plannedExpenses', setPlannedExpensesState),
      setLifeProfile: (updater) => {
        markUserEdited();
        setLifeProfileState((previous) => {
          const next = normalizeLifeProfile(resolveUpdater(updater, previous));
          persistCollection('lifeProfile', next);
          return next;
        });
      },
      setCancelFlags: simpleSetter('cancelFlags', setCancelFlagsState),
      setTransactionEdits: simpleSetter('transactionEdits', setTransactionEditsState),
      markReviewResolved: (id) => {
        setResolvedReviewIdsState((previous) => {
          if (previous.includes(id)) return previous;
          markUserEdited();
          const next = [...previous, id];
          persistCollection('resolvedReviewIds', next);
          return next;
        });
      },
      resetToSeeds: async () => {
        markUserEdited();
        await clearFinanceData();
        await AsyncStorage.multiRemove(AI_KEYS);
        const seeded = seedTransactions();
        setTransactionsState(seeded);
        setPlanLinesState(seedPlanLines(seeded));
        setAdjustmentsState({});
        setGoalsState(seedGoals(seeded));
        setPlannedExpensesState(seedPlannedExpenses());
        setLifeProfileState(defaultLifeProfile());
        setCancelFlagsState({});
        setTransactionEditsState({});
        setResolvedReviewIdsState([]);
      },
      bankSync,
      bankAccounts,
      recurringStreams,
      signOutAndClear,
      clearLocal,
      refreshBank,
      guessCategory: (item) => {
        const normalized = item.trim().toLowerCase();
        const merchantKey = normalizeMerchantKey(item);
        if (!normalized) return null;
        const counts = new Map<string, { category: string; subcategory: string | null; count: number }>();
        for (const transaction of transactions) {
          if (transaction.type !== 'expense' || transaction.needsReview || transaction.singleEntry) continue;
          const transactionKey = normalizeMerchantKey(transaction.item);
          if (
            transaction.item.trim().toLowerCase() !== normalized &&
            transactionKey !== merchantKey &&
            !transactionKey.includes(merchantKey) &&
            !merchantKey.includes(transactionKey)
          ) {
            continue;
          }
          const key = `${transaction.category}::${transaction.subcategory ?? ''}`;
          const entry =
            counts.get(key) ?? {
              category: transaction.category,
              subcategory: transaction.subcategory,
              count: 0,
            };
          entry.count += 1;
          counts.set(key, entry);
        }
        const best = Array.from(counts.values()).sort((a, b) => b.count - a.count)[0];
        if (best) return { category: best.category, subcategory: best.subcategory, confirmed: true };

        const rule = guessFromRules(item);
        return rule ? { category: rule.category, subcategory: rule.subcategory, confirmed: false } : null;
      },
    };
  }, [
    ready,
    spending,
    transactions,
    planLines,
    adjustments,
    goals,
    plannedExpenses,
    lifeProfile,
    cancelFlags,
    transactionEdits,
    resolvedReviewIds,
    bankSync,
    bankAccounts,
    recurringStreams,
    refreshBank,
    signOutAndClear,
    clearLocal,
    markUserEdited,
  ]);

  if (!ready) return null;

  return <FinanceContext.Provider value={value}>{children}</FinanceContext.Provider>;
}

export function useFinance() {
  const store = useContext(FinanceContext);
  if (!store) {
    throw new Error('useFinance must be used inside FinanceProvider');
  }
  return store;
}
