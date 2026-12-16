import { aiAllowed } from '@/services/ai-preference';
import { generatePKCEPair } from '@nhost/nhost-js/auth';
import * as WebBrowser from 'expo-web-browser';
import { Platform } from 'react-native';

import type {
  BankAccount,
  BankInstitution,
  Budget,
  BudgetLine,
  Category,
  Entitlement,
  ForecastSnapshot,
  Goal,
  MerchantRule,
  SetupPreferences,
  Subcategory,
  Transaction,
  UserProfile,
} from '@/domain/finance';
import type {
  AppStateService,
  AuthService,
  BankSyncService,
  CategorizationService,
  MerchantGuess,
  CategorizationSuggestion,
  ConsentService,
  FinanceDataService,
  ForecastService,
} from '@/services/contracts';
import { readRecurringStreams, type RecurringStream } from '@/domain/suggested-budget';
import type { BankFeedRow } from '@/services/bank-feed';
import { guessFromRules } from '@/services/category-rules';
import {
  chooseCategory,
  counterpartiesFromPayload,
  mapPlaidCategory,
  pfcFromPayload,
  textForCategorization,
} from '@/services/plaid-category-map';
import {
  currentNhostUserId,
  graphql,
  nhost,
  onNhostUser,
  requireNhost,
  savePkceVerifier,
  takePkceVerifier,
} from '@/services/nhost-client';
import {
  INSERT_APP_STATE,
  isUniqueViolation,
  LOAD_APP_STATE,
  resultFromUpdate,
  SAVE_APP_STATE,
  versionFrom,
  type SaveResult,
} from '@/services/cloud-sync';
import { authRedirectUrl, readAuthRedirect } from '@/services/oauth-redirect';
import { NHOST_FUNCTIONS, nhostFunctionPath } from '@/services/nhost-function-url';
import { drainSync, type SyncPage } from '@/services/sync-pages';
import { userFacingError } from '@/services/user-facing-error';

WebBrowser.maybeCompleteAuthSession();

function messageFrom(error: unknown, fallback: string) {
  return userFacingError(error, fallback);
}

async function callFunction<T>(name: string, body: unknown, fallback: string): Promise<T> {
  try {
    const response = await requireNhost().functions.post<T>(nhostFunctionPath(name), body);
    return response.body;
  } catch (error) {
    throw new Error(messageFrom(error, fallback));
  }
}

function asNumber(value: unknown) {
  return typeof value === 'number' ? value : Number(value ?? 0);
}

async function startOAuth(provider: 'apple' | 'google') {
  const client = requireNhost();
  const { verifier, challenge } = await generatePKCEPair();
  await savePkceVerifier(verifier);
  const redirectTo = authRedirectUrl({
    os: Platform.OS,
    origin: Platform.OS === 'web' && typeof window !== 'undefined' ? window.location.origin : null,
  });
  const url = client.auth.signInProviderURL(provider, { redirectTo, codeChallenge: challenge });
  if (Platform.OS === 'web' && typeof window !== 'undefined') {
    window.location.assign(url);
    return new Promise(() => undefined);
  }
  let result: Awaited<ReturnType<typeof WebBrowser.openAuthSessionAsync>>;
  try {
    result = await WebBrowser.openAuthSessionAsync(url, redirectTo);
  } catch (error) {
    throw new Error(userFacingError(error, `${provider} sign-in couldn't be opened.`));
  }
  if (result.type !== 'success' || !('url' in result) || !result.url) {
    throw new Error(`${provider} sign-in was cancelled or could not complete.`);
  }
  const parsed = readAuthRedirect(result.url);
  if (parsed.error) {
    throw new Error(userFacingError(new Error(parsed.error), `${provider} sign-in didn't go through.`));
  }
  if (!parsed.code) throw new Error(`${provider} sign-in did not return an authorization code.`);
  await completeNhostOAuthCallback(parsed.code);
}

/** One exchange shared by the auth session and the /auth/callback route. */
let pendingExchange: Promise<void> | null = null;

export function completeNhostOAuthCallback(code: string) {
  if (!pendingExchange) {
    pendingExchange = exchangeAuthorizationCode(code).finally(() => {
      pendingExchange = null;
    });
  }
  return pendingExchange;
}

async function exchangeAuthorizationCode(code: string) {
  const verifier = await takePkceVerifier();
  if (!verifier) {
    // The auth session and the deep link can both arrive. The first exchange wins.
    if (currentNhostUserId()) return;
    throw new Error('Sign-in could not be verified. Start it again from this device.');
  }
  try {
    await requireNhost().auth.tokenExchange({ code, codeVerifier: verifier });
  } catch (error) {
    throw new Error(userFacingError(error, 'Sign-in could not be completed.'));
  }
}

async function loadProfile(userId: string): Promise<UserProfile> {
  const data = await graphql<{ profiles: Record<string, unknown>[] }>(
    `query Profile($id: uuid!) {
      profiles(where: {id: {_eq: $id}}, limit: 1) {
        id display_name email plan_tier onboarding_completed_at created_at updated_at
      }
    }`,
    { id: userId }
  );
  const row = data.profiles[0];
  if (row) return mapProfile(row);
  const session = nhost?.sessionStorage.get();
  const created = await graphql<{ insert_profiles_one: Record<string, unknown> }>(
    `mutation CreateProfile($object: profiles_insert_input!) {
      insert_profiles_one(object: $object) {
        id display_name email plan_tier onboarding_completed_at created_at updated_at
      }
    }`,
    {
      object: {
        id: userId,
        email: null,
        display_name: session?.decodedToken?.['name'] ?? null,
      },
    }
  );
  return mapProfile(created.insert_profiles_one);
}

function mapProfile(row: Record<string, unknown>): UserProfile {
  return {
    id: row.id as string,
    displayName: (row.display_name as string | null) ?? null,
    email: (row.email as string | null) ?? null,
    authProviders: [],
    planTier: row.plan_tier as UserProfile['planTier'],
    onboardingCompletedAt: (row.onboarding_completed_at as string | null) ?? null,
    createdAt: row.created_at as string,
    updatedAt: row.updated_at as string,
  };
}

const starterCategoryTemplates: { name: string; kind: Category['kind']; subcategories: string[] }[] = [
  { name: 'Housing', kind: 'fixed', subcategories: ['Rent', 'Utilities', 'Internet', 'Repairs'] },
  { name: 'Food', kind: 'variable', subcategories: ['Groceries', 'Dining out', 'Coffee'] },
  { name: 'Transportation', kind: 'variable', subcategories: ['Gas', 'Car payment', 'Insurance', 'Maintenance'] },
  { name: 'Shopping', kind: 'variable', subcategories: ['Household', 'Clothing', 'Personal care'] },
  { name: 'Goals', kind: 'savings', subcategories: ['Home fund', 'Car fund', 'Loan payoff'] },
];

export const nhostAuthService: AuthService = {
  async getCurrentUser() {
    const userId = currentNhostUserId();
    if (!userId) return null;
    return loadProfile(userId);
  },
  async signInWithApple() {
    await startOAuth('apple');
    const user = await this.getCurrentUser();
    if (!user) throw new Error("You're signed in with Apple, but your profile didn't load.");
    return user;
  },
  async signInWithGoogle() {
    await startOAuth('google');
    const user = await this.getCurrentUser();
    if (!user) throw new Error("You're signed in with Google, but your profile didn't load.");
    return user;
  },
  async signOut() {
    const client = requireNhost();
    const refreshToken = client.sessionStorage.get()?.refreshToken;
    await client.auth.signOut({ refreshToken, all: false });
    client.sessionStorage.remove();
  },
  async deleteAccount() {
    await callFunction(NHOST_FUNCTIONS.deleteAccount, {}, 'Could not delete your account.');
    requireNhost().sessionStorage.remove();
  },
};

export const nhostConsentService: ConsentService = {
  async recordConsent({ types, method }) {
    if (!currentNhostUserId()) return;
    await graphql(
      `mutation Consent($objects: [user_consents_insert_input!]!) {
        insert_user_consents(objects: $objects) { affected_rows }
      }`,
      {
        objects: types.map((consent_type) => ({
          consent_type,
          method,
          app_version: '1.0.0',
        })),
      }
    );
  },
};

async function syncFunction(body: Record<string, unknown>) {
  return drainSync(() =>
    callFunction<SyncPage>(NHOST_FUNCTIONS.syncTransactions, body, 'Could not sync your banks.')
  );
}

export const nhostBankSyncService: BankSyncService = {
  async createLinkToken(options = {}) {
    return callFunction(
      NHOST_FUNCTIONS.createLinkToken,
      {
        itemId: options.itemId ?? null,
        platform: Platform.OS,
      },
      'Could not create Plaid Link token.'
    );
  },
  async exchangePublicToken(publicToken) {
    return callFunction(
      NHOST_FUNCTIONS.exchangePublicToken,
      { publicToken },
      'Could not finish bank connection.'
    );
  },
  async listInstitutions() {
    const data = await graphql<{ plaid_items: Record<string, unknown>[] }>(
      `query Institutions {
        plaid_items(order_by: {created_at: asc}) {
          id user_id institution_id institution_name status last_synced_at
          transactions_update_status days_requested
        }
      }`
    );
    return data.plaid_items.map((row) => ({
      id: row.id as string,
      userId: row.user_id as string,
      provider: 'plaid' as const,
      providerInstitutionId: row.institution_id as string,
      name: (row.institution_name as string) ?? 'Connected bank',
      logoUrl: null,
      status: row.status as BankInstitution['status'],
      lastSyncedAt: (row.last_synced_at as string | null) ?? null,
      transactionsUpdateStatus: (row.transactions_update_status as string | null) ?? null,
      daysRequested: row.days_requested == null ? null : asNumber(row.days_requested),
    }));
  },
  async removeInstitution(institutionId) {
    await callFunction(NHOST_FUNCTIONS.removeItem, { itemId: institutionId }, 'Could not disconnect that bank.');
  },
  async syncTransactions(institutionId) {
    return syncFunction({ institutionId });
  },
  async listAccounts() {
    const data = await graphql<{ bank_accounts: Record<string, unknown>[] }>(
      `query Accounts {
        bank_accounts(where: {hidden: {_eq: false}}) {
          id user_id plaid_item_id provider_account_id name official_name mask kind
          current_balance available_balance iso_currency_code hidden
        }
      }`
    );
    return data.bank_accounts.map((row) => ({
      id: row.id as string,
      userId: row.user_id as string,
      institutionId: row.plaid_item_id as string,
      providerAccountId: row.provider_account_id as string,
      name: row.name as string,
      officialName: (row.official_name as string | null) ?? null,
      mask: (row.mask as string | null) ?? null,
      kind: row.kind as BankAccount['kind'],
      currentBalance: row.current_balance == null ? null : asNumber(row.current_balance),
      availableBalance: row.available_balance == null ? null : asNumber(row.available_balance),
      isoCurrencyCode: row.iso_currency_code as string,
      hidden: Boolean(row.hidden),
    }));
  },
  async syncAll() {
    return syncFunction({});
  },
  async listBankFeed() {
    const rows: Record<string, unknown>[] = [];
    for (let offset = 0; ; offset += 1000) {
      const data = await graphql<{ transactions: Record<string, unknown>[] }>(
        `query Feed($limit: Int!, $offset: Int!) {
          transactions(order_by: [{date: desc}, {id: asc}], limit: $limit, offset: $offset) {
            id provider_transaction_id date merchant_name original_description amount kind pending excluded_from_budget
            raw_provider_payload plaid_category
            account { mask }
            category { name }
            subcategory { name }
          }
        }`,
        { limit: 1000, offset }
      );
      rows.push(...data.transactions);
      if (data.transactions.length < 1000) break;
    }
    return rows.map((row) => {
      const payload = row.raw_provider_payload ?? {};
      const pfc = pfcFromPayload(payload, row.plaid_category);
      const category = row.category as { name?: string } | null;
      const subcategory = row.subcategory as { name?: string } | null;
      const account = row.account as { mask?: string | null } | null;
      const pendingId = (payload as { pending_transaction_id?: unknown }).pending_transaction_id;
      return {
        id: row.id as string,
        date: row.date as string,
        merchantName: (row.merchant_name as string) ?? '',
        originalDescription: (row.original_description as string) ?? '',
        amount: asNumber(row.amount),
        kind: row.kind as BankFeedRow['kind'],
        pending: Boolean(row.pending),
        excludedFromBudget: Boolean(row.excluded_from_budget),
        serverCategory: category?.name ?? null,
        serverSubcategory: subcategory?.name ?? null,
        pfcPrimary: pfc.primary,
        pfcDetailed: pfc.detailed,
        pfcConfidence: pfc.confidence,
        counterpartyNames: counterpartiesFromPayload(payload),
        providerTransactionId: (row.provider_transaction_id as string | null) ?? null,
        pendingTransactionId: typeof pendingId === 'string' ? pendingId : null,
        accountMask: account?.mask ?? null,
      };
    });
  },
  async listRecurring() {
    const data = await graphql<{ plaid_items: { recurring_streams: unknown }[] }>(
      `query Recurring { plaid_items { recurring_streams } }`
    );
    const streams: RecurringStream[] = [];
    for (const item of data.plaid_items) streams.push(...readRecurringStreams(item.recurring_streams));
    return streams;
  },
  async clearServerReviewQueue() {
    await graphql(
      `mutation Clear {
        update_transactions(where: {needs_review: {_eq: true}}, _set: {needs_review: false}) { affected_rows }
      }`
    );
  },
};

const categorySelection = `
  id user_id name kind sort_order archived_at
  subcategories(order_by: {sort_order: asc}) { id user_id category_id name sort_order archived_at }
`;

function mapCategory(row: Record<string, unknown>): Category & { subcategories: Subcategory[] } {
  return {
    id: row.id as string,
    userId: row.user_id as string,
    name: row.name as string,
    kind: row.kind as Category['kind'],
    sortOrder: row.sort_order as number,
    archivedAt: (row.archived_at as string | null) ?? null,
    subcategories: ((row.subcategories as Record<string, unknown>[] | null) ?? []).map((subcategory) => ({
      id: subcategory.id as string,
      userId: subcategory.user_id as string,
      categoryId: subcategory.category_id as string,
      name: subcategory.name as string,
      sortOrder: subcategory.sort_order as number,
      archivedAt: (subcategory.archived_at as string | null) ?? null,
    })),
  };
}

async function createStarterCategories() {
  const created = await graphql<{ insert_categories: { returning: { id: string; name: string }[] } }>(
    `mutation Categories($objects: [categories_insert_input!]!) {
      insert_categories(objects: $objects) { returning { id name } }
    }`,
    {
      objects: starterCategoryTemplates.map((category, index) => ({
        name: category.name,
        kind: category.kind,
        sort_order: index,
      })),
    }
  );
  const subcategoryRows = created.insert_categories.returning.flatMap((category) => {
    const template = starterCategoryTemplates.find((item) => item.name === category.name);
    return (template?.subcategories ?? []).map((name, index) => ({
      category_id: category.id,
      name,
      sort_order: index,
    }));
  });
  if (subcategoryRows.length === 0) return;
  await graphql(
    `mutation Subs($objects: [subcategories_insert_input!]!) {
      insert_subcategories(objects: $objects) { affected_rows }
    }`,
    { objects: subcategoryRows }
  );
}

export const nhostFinanceDataService: FinanceDataService = {
  async getSetupPreferences() {
    const data = await graphql<{ setup_preferences: Record<string, unknown>[] }>(
      `query Prefs { setup_preferences(limit: 1) {
        user_id budget_style selected_category_template_ids selected_goal_kinds guidance_tone bank_sync_intent completed_at
      } }`
    );
    const row = data.setup_preferences[0];
    if (!row) return null;
    return {
      userId: row.user_id,
      budgetStyle: row.budget_style,
      selectedCategoryTemplateIds: row.selected_category_template_ids,
      selectedGoalKinds: row.selected_goal_kinds,
      guidanceTone: row.guidance_tone,
      bankSyncIntent: row.bank_sync_intent,
      completedAt: row.completed_at,
    } as SetupPreferences;
  },
  async saveSetupPreferences(preferences) {
    await graphql(
      `mutation SavePrefs($object: setup_preferences_insert_input!) {
        insert_setup_preferences_one(
          object: $object
          on_conflict: {
            constraint: setup_preferences_pkey
            update_columns: [budget_style, selected_category_template_ids, selected_goal_kinds, guidance_tone, bank_sync_intent, completed_at, updated_at]
          }
        ) { user_id }
      }`,
      {
        object: {
          budget_style: preferences.budgetStyle,
          selected_category_template_ids: preferences.selectedCategoryTemplateIds,
          selected_goal_kinds: preferences.selectedGoalKinds,
          guidance_tone: preferences.guidanceTone,
          bank_sync_intent: preferences.bankSyncIntent,
          completed_at: preferences.completedAt,
          updated_at: new Date().toISOString(),
        },
      }
    );
  },
  async listCategories() {
    const load = () =>
      graphql<{ categories: Record<string, unknown>[] }>(
        `query Categories { categories(where: {archived_at: {_is_null: true}}, order_by: {sort_order: asc}) { ${categorySelection} } }`
      );
    let data = await load();
    if (data.categories.length === 0) {
      await createStarterCategories();
      data = await load();
    }
    return data.categories.map(mapCategory);
  },
  async listTransactionsNeedingReview() {
    const data = await graphql<{ transactions: Record<string, unknown>[] }>(
      `query Review {
        transactions(where: {needs_review: {_eq: true}}, order_by: {date: desc}) {
          id user_id account_id provider_transaction_id date merchant_name original_description amount kind
          category_id subcategory_id category_confidence needs_review pending excluded_from_budget created_at updated_at
        }
      }`
    );
    return data.transactions.map(mapTransaction);
  },
  async listBudgets() {
    const data = await graphql<{ budgets: Record<string, unknown>[] }>(
      `query Budgets {
        budgets(order_by: {month: desc}) {
          id user_id name month style income_target savings_target created_at updated_at
          budget_lines { id user_id budget_id category_id subcategory_id kind name planned_amount actual_amount sort_order }
        }
      }`
    );
    return data.budgets.map((row) => ({
      id: row.id,
      userId: row.user_id,
      name: row.name,
      month: row.month,
      style: row.style,
      incomeTarget: asNumber(row.income_target),
      savingsTarget: asNumber(row.savings_target),
      createdAt: row.created_at,
      updatedAt: row.updated_at,
      lines: ((row.budget_lines as Record<string, unknown>[]) ?? []).map((line) => ({
        id: line.id,
        userId: line.user_id,
        budgetId: line.budget_id,
        categoryId: line.category_id,
        subcategoryId: line.subcategory_id,
        kind: line.kind,
        name: line.name,
        plannedAmount: asNumber(line.planned_amount),
        actualAmount: asNumber(line.actual_amount),
        sortOrder: line.sort_order,
      })),
    })) as (Budget & { lines: BudgetLine[] })[];
  },
  async listGoals() {
    const data = await graphql<{ goals: Record<string, unknown>[] }>(
      `query Goals {
        goals(where: {status: {_eq: active}}, order_by: {created_at: asc}) {
          id user_id kind name target_amount current_amount target_date monthly_contribution_target
          linked_account_id status created_at updated_at
        }
      }`
    );
    return data.goals.map((row) => ({
      ...row,
      userId: row.user_id,
      targetAmount: asNumber(row.target_amount),
      currentAmount: asNumber(row.current_amount),
      monthlyContributionTarget:
        row.monthly_contribution_target == null ? null : asNumber(row.monthly_contribution_target),
    })) as Goal[];
  },
  async listEntitlements() {
    const data = await graphql<{ entitlements: Record<string, unknown>[] }>(
      `query Entitlements { entitlements(where: {active: {_eq: true}}) { user_id key active source expires_at } }`
    );
    return data.entitlements.map((row) => ({
      userId: row.user_id,
      key: row.key,
      active: row.active,
      source: row.source,
      expiresAt: row.expires_at,
    })) as Entitlement[];
  },
};

function mapTransaction(row: Record<string, unknown>): Transaction {
  return {
    id: row.id as string,
    userId: row.user_id as string,
    accountId: row.account_id as string,
    providerTransactionId: (row.provider_transaction_id as string | null) ?? null,
    date: row.date as string,
    merchantName: row.merchant_name as string,
    originalDescription: row.original_description as string,
    amount: asNumber(row.amount),
    kind: row.kind as Transaction['kind'],
    categoryId: (row.category_id as string | null) ?? null,
    subcategoryId: (row.subcategory_id as string | null) ?? null,
    categoryConfidence: row.category_confidence as Transaction['categoryConfidence'],
    needsReview: Boolean(row.needs_review),
    pending: Boolean(row.pending),
    excludedFromBudget: Boolean(row.excluded_from_budget),
    createdAt: row.created_at as string,
    updatedAt: row.updated_at as string,
  };
}

function normalizeMerchantName(value: string) {
  return value.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
}

async function markTransactionReviewed(input: {
  transactionId: string;
  categoryId: string;
  subcategoryId: string | null;
  confidence: Transaction['categoryConfidence'];
  rememberMerchant: boolean;
}) {
  const loaded = await graphql<{ transactions: { merchant_name: string; normalized_merchant: string }[] }>(
    `query Tx($id: uuid!) { transactions(where: {id: {_eq: $id}}, limit: 1) { merchant_name normalized_merchant } }`,
    { id: input.transactionId }
  );
  const transaction = loaded.transactions[0];
  if (!transaction) throw new Error('That transaction was not found.');
  await graphql(
    `mutation Review($id: uuid!, $categoryId: uuid!, $subcategoryId: uuid, $confidence: category_confidence!, $updatedAt: timestamptz!) {
      update_transactions(
        where: {id: {_eq: $id}}
        _set: {category_id: $categoryId, subcategory_id: $subcategoryId, category_confidence: $confidence, needs_review: false, updated_at: $updatedAt}
      ) { affected_rows }
    }`,
    {
      id: input.transactionId,
      categoryId: input.categoryId,
      subcategoryId: input.subcategoryId,
      confidence: input.confidence,
      updatedAt: new Date().toISOString(),
    }
  );
  if (!input.rememberMerchant) return null;
  const normalized = transaction.normalized_merchant || normalizeMerchantName(transaction.merchant_name);
  const saved = await graphql<{ insert_merchant_rules_one: Record<string, unknown> }>(
    `mutation Rule($object: merchant_rules_insert_input!) {
      insert_merchant_rules_one(
        object: $object
        on_conflict: {
          constraint: merchant_rules_user_id_normalized_merchant_key
          update_columns: [category_id, subcategory_id, confidence, times_applied, last_applied_at, updated_at]
        }
      ) { id user_id normalized_merchant category_id subcategory_id confidence times_applied last_applied_at }
    }`,
    {
      object: {
        normalized_merchant: normalized,
        category_id: input.categoryId,
        subcategory_id: input.subcategoryId,
        confidence: 'high',
        times_applied: 1,
        last_applied_at: new Date().toISOString(),
      },
    }
  );
  return mapMerchantRule(saved.insert_merchant_rules_one);
}

function mapMerchantRule(row: Record<string, unknown>): MerchantRule {
  return {
    id: row.id as string,
    userId: row.user_id as string,
    normalizedMerchant: row.normalized_merchant as string,
    categoryId: row.category_id as string,
    subcategoryId: (row.subcategory_id as string | null) ?? null,
    confidence: row.confidence as MerchantRule['confidence'],
    timesApplied: row.times_applied as number,
    lastAppliedAt: (row.last_applied_at as string | null) ?? null,
  };
}

function findStoredCategory(
  categories: (Category & { subcategories: Subcategory[] })[],
  categoryName: string,
  subcategoryName: string | null
) {
  const wantedSub = (subcategoryName ?? '').toLowerCase();
  const wantedCat = categoryName.toLowerCase();
  if (wantedSub) {
    for (const category of categories) {
      const sub = category.subcategories.find((item) => item.name.toLowerCase() === wantedSub);
      if (sub) return { categoryId: category.id, subcategoryId: sub.id };
    }
  }
  const ranked = [...categories].sort((a, b) => b.name.length - a.name.length);
  const category = ranked.find((item) => {
    const name = item.name.toLowerCase();
    return name === wantedCat || wantedCat.includes(name) || name.includes(wantedCat);
  });
  if (!category) return null;
  const sub = wantedSub
    ? category.subcategories.find((item) => item.name.toLowerCase() === wantedSub)
    : category.subcategories[0];
  return { categoryId: category.id, subcategoryId: sub?.id ?? null };
}

export const nhostCategorizationService: CategorizationService = {
  async guessMerchants(merchants, categories, examples = []) {
    const userId = currentNhostUserId();
    if (!(await aiAllowed(userId)) || currentNhostUserId() !== userId) return [];
    const result = await callFunction<{ guesses: MerchantGuess[] }>(
      NHOST_FUNCTIONS.categorizeMerchants,
      { merchants, categories, examples },
      'AI sorting failed.'
    );
    return Array.isArray(result?.guesses) ? result.guesses : [];
  },
  async suggestCategory(transaction): Promise<CategorizationSuggestion> {
    const categories = await nhostFinanceDataService.listCategories();
    const firstVariable = categories.find((category) => category.kind === 'variable') ?? categories[0];
    if (!firstVariable) throw new Error('Add at least one category before reviewing transactions.');
    const normalized = normalizeMerchantName(transaction.merchantName);
    const rules = await graphql<{ merchant_rules: Record<string, unknown>[] }>(
      `query Rule($merchant: String!) {
        merchant_rules(where: {normalized_merchant: {_eq: $merchant}}, limit: 1) {
          category_id subcategory_id
        }
      }`,
      { merchant: normalized }
    );
    const rule = rules.merchant_rules[0];
    if (rule) {
      return {
        transactionId: transaction.id,
        categoryId: rule.category_id as string,
        subcategoryId: (rule.subcategory_id as string | null) ?? null,
        confidence: 'high',
        source: 'merchant-rule',
        rationale: 'Matched a merchant rule you previously approved.',
      };
    }
    const detail = await graphql<{ transactions: { raw_provider_payload: unknown; plaid_category: unknown }[] }>(
      `query Pfc($id: uuid!) {
        transactions(where: {id: {_eq: $id}}, limit: 1) { raw_provider_payload plaid_category }
      }`,
      { id: transaction.id }
    ).catch(() => ({ transactions: [] }));
    const stored = detail.transactions[0];
    const pfc = pfcFromPayload(stored?.raw_provider_payload, stored?.plaid_category);
    const signaled = chooseCategory({
      planChoice: null,
      canonical: mapPlaidCategory(pfc.detailed, pfc.primary),
      rules: guessFromRules(
        textForCategorization([
          transaction.merchantName,
          transaction.originalDescription,
          ...counterpartiesFromPayload(stored?.raw_provider_payload),
        ])
      ),
      confidence: pfc.confidence,
    });
    if (signaled) {
      const match = findStoredCategory(categories, signaled.choice.category, signaled.choice.subcategory);
      if (match) {
        const weak = pfc.confidence ? /LOW|UNKNOWN/i.test(pfc.confidence) : signaled.source !== 'plaid';
        return {
          transactionId: transaction.id,
          ...match,
          confidence: weak ? 'medium' : 'high',
          source: signaled.source === 'plaid' ? 'plaid' : 'normalized-merchant',
          rationale:
            signaled.source === 'plaid'
              ? `Plaid filed this as ${signaled.choice.category}${signaled.choice.subcategory ? ` / ${signaled.choice.subcategory}` : ''}.`
              : 'Matched a keyword on the merchant name.',
        };
      }
    }
    return {
      transactionId: transaction.id,
      categoryId: transaction.categoryId ?? firstVariable.id,
      subcategoryId: transaction.subcategoryId ?? firstVariable.subcategories[0]?.id ?? null,
      confidence: transaction.categoryConfidence === 'none' ? 'low' : transaction.categoryConfidence,
      source: 'user-default',
      rationale: 'Starter guess until Penny has enough merchant history for this user.',
    };
  },
  async confirmCategory(suggestion) {
    return markTransactionReviewed({
      transactionId: suggestion.transactionId,
      categoryId: suggestion.categoryId,
      subcategoryId: suggestion.subcategoryId,
      confidence: suggestion.confidence === 'none' ? 'medium' : suggestion.confidence,
      rememberMerchant: true,
    });
  },
  async overrideCategory(input) {
    return markTransactionReviewed({
      transactionId: input.transactionId,
      categoryId: input.categoryId,
      subcategoryId: input.subcategoryId,
      confidence: 'high',
      rememberMerchant: input.rememberMerchant,
    });
  },
};

export const nhostForecastService: ForecastService = {
  async createGoalForecast(_goalId: string): Promise<ForecastSnapshot> {
    throw new Error('Forecasts are calculated on this device. There is no separate forecast service.');
  },
  async chooseBestModel(_subjectId: string) {
    return 'simple-moving-average' as const;
  },
};

export const nhostAppStateService: AppStateService = {
  async currentUserId() {
    return currentNhostUserId();
  },
  onAuthChange(callback) {
    callback(currentNhostUserId());
    return onNhostUser(callback);
  },
  async load() {
    const data = await graphql<{ user_app_state: { state: unknown; updated_at: string; version: unknown }[] }>(
      LOAD_APP_STATE
    );
    const row = data.user_app_state[0];
    if (!row) return null;
    return { state: row.state, updatedAt: row.updated_at, version: versionFrom(row.version) };
  },
  async save(state, expectedVersion) {
    if (expectedVersion == null) return insertAppState(state);
    const data = await graphql<{
      update_user_app_state: { affected_rows: number; returning: { updated_at: string; version: unknown }[] };
    }>(SAVE_APP_STATE, { state, expectedVersion });
    const updated = data.update_user_app_state;
    if (updated.affected_rows === 1) {
      const row = updated.returning[0];
      if (row) {
        return { status: 'saved' as const, updatedAt: row.updated_at, version: versionFrom(row.version) };
      }
      const reread = await this.load();
      if (!reread) throw new Error('Could not save your plan.');
      return { status: 'saved' as const, updatedAt: reread.updatedAt, version: reread.version };
    }
    const current = await this.load();
    const missed = resultFromUpdate(0, undefined, current);
    if (missed.status === 'missing') return insertAppState(state);
    return missed;
  },
};

async function insertAppState(state: unknown): Promise<SaveResult> {
  const existing = await nhostAppStateService.load();
  if (existing) return { status: 'conflict', ...existing };
  try {
    const data = await graphql<{ insert_user_app_state_one: { updated_at: string; version: unknown } | null }>(
      INSERT_APP_STATE,
      { state }
    );
    const row = data.insert_user_app_state_one;
    if (!row) throw new Error('Could not save your plan.');
    return { status: 'saved', updatedAt: row.updated_at, version: versionFrom(row.version) };
  } catch (error) {
    if (!isUniqueViolation(error)) throw error;
    const current = await nhostAppStateService.load();
    if (!current) throw error;
    return { status: 'conflict', ...current };
  }
}
