import { normalizeMerchant, PlaidError, PAGE_TIME_BUDGET_MS } from './plaid';

/**
 * Plaid /transactions/sync, done the way Plaid asks:
 * - pages are collected in memory from the starting cursor;
 * - on TRANSACTIONS_SYNC_MUTATION_DURING_PAGINATION the pull starts again from
 *   the cursor the pagination began with, and the pages already read are dropped;
 * - the cursor is saved only in the same database request that writes the last rows.
 *
 * The function time limit (10 s) can end a long first pull before `has_more` is
 * false. Then the rows read so far are written with their cursor, and the start
 * cursor is kept in `sync_base_cursor`, so a later mutation error still restarts
 * from the true start. Every write is an upsert or delete by Plaid's id, so a
 * restart that reads the same pages again does not double anything.
 */

export type PlaidAccount = {
  account_id: string;
  balances: { available: number | null; current: number | null; iso_currency_code: string | null };
  mask: string | null;
  name: string;
  official_name: string | null;
  subtype: string | null;
  type: string;
};

export type PlaidTransaction = {
  account_id: string;
  amount: number;
  category: string[] | null;
  date: string;
  merchant_name: string | null;
  name: string;
  pending: boolean;
  pending_transaction_id?: string | null;
  transaction_id: string;
  personal_finance_category?: { primary: string; detailed: string; confidence_level?: string } | null;
};

export type SyncResponse = {
  accounts: PlaidAccount[];
  added: PlaidTransaction[];
  modified: PlaidTransaction[];
  removed: { transaction_id: string }[];
  next_cursor: string;
  has_more: boolean;
  transactions_update_status?: string;
};

export const MUTATION_DURING_PAGINATION = 'TRANSACTIONS_SYNC_MUTATION_DURING_PAGINATION';

/** A sync claim older than this belongs to a request the time limit already killed. */
export const SYNC_LOCK_STALE_MS = 30_000;

export type PulledChanges = {
  /** Final state of each added or modified transaction, by Plaid id. */
  upserts: Map<string, PlaidTransaction>;
  /** Plaid ids removed, after the last page that touched them. */
  removed: Set<string>;
  accounts: Map<string, PlaidAccount>;
  nextCursor: string;
  hasMore: boolean;
  updateStatus: string | null;
  restarts: number;
  counts: { added: number; modified: number; removed: number };
};

function emptyPull(cursor: string): PulledChanges {
  return {
    upserts: new Map(),
    removed: new Set(),
    accounts: new Map(),
    nextCursor: cursor,
    hasMore: true,
    updateStatus: null,
    restarts: 0,
    counts: { added: 0, modified: 0, removed: 0 },
  };
}

/** Folds one page into the running set. A later page wins over an earlier one. */
export function foldPage(pull: PulledChanges, page: SyncResponse) {
  for (const account of page.accounts ?? []) pull.accounts.set(account.account_id, account);
  for (const transaction of [...(page.added ?? []), ...(page.modified ?? [])]) {
    pull.upserts.set(transaction.transaction_id, transaction);
    pull.removed.delete(transaction.transaction_id);
  }
  for (const { transaction_id } of page.removed ?? []) {
    pull.upserts.delete(transaction_id);
    pull.removed.add(transaction_id);
  }
  pull.counts.added += page.added?.length ?? 0;
  pull.counts.modified += page.modified?.length ?? 0;
  pull.counts.removed += page.removed?.length ?? 0;
  pull.nextCursor = page.next_cursor;
  pull.hasMore = page.has_more;
  if (page.transactions_update_status) pull.updateStatus = page.transactions_update_status;
}

/**
 * Reads pages until Plaid has no more, or `shouldStop` says the time is used up.
 * `startCursor` is where this request picks up. `restartCursor` is where the
 * pagination began (the same unless an earlier request stopped part way).
 */
export async function pullChanges(
  fetchPage: (cursor: string) => Promise<SyncResponse>,
  startCursor: string,
  restartCursor: string,
  shouldStop: (hasMore: boolean) => boolean,
  maxRestarts = 3
): Promise<PulledChanges> {
  let pull = emptyPull(startCursor);
  let cursor = startCursor;
  let restarts = 0;
  for (;;) {
    let page: SyncResponse;
    try {
      page = await fetchPage(cursor);
    } catch (error) {
      if (error instanceof PlaidError && error.code === MUTATION_DURING_PAGINATION && restarts < maxRestarts) {
        restarts += 1;
        pull = emptyPull(restartCursor);
        cursor = restartCursor;
        continue;
      }
      throw error;
    }
    foldPage(pull, page);
    pull.restarts = restarts;
    cursor = page.next_cursor;
    if (!page.has_more || shouldStop(page.has_more)) return pull;
  }
}

export function pageBudgetSpent(startedAt: number, now = Date.now()) {
  return now - startedAt >= PAGE_TIME_BUDGET_MS;
}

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

function isTransfer(transaction: PlaidTransaction) {
  const detailed = transaction.personal_finance_category?.detailed;
  return Boolean(detailed && TRANSFER_DETAILED.has(detailed));
}

/**
 * Server review flag written on a new Plaid row.
 * Review runs on the phone (`buildBankTransactions` sets `needsReview`). This
 * flag stays false so the server review cards do not show the same charge twice.
 * Re-syncs leave `needs_review` out of the conflict columns, so a row someone
 * already marked reviewed on the server stays reviewed.
 */
export const SYNCED_ROW_NEEDS_REVIEW = false;

/** Columns a later sync may refresh. Review and category choices are not in this list. */
export const TRANSACTION_UPDATE_COLUMNS = [
  'account_id',
  'date',
  'merchant_name',
  'normalized_merchant',
  'original_description',
  'amount',
  'kind',
  'pending',
  'excluded_from_budget',
  'plaid_category',
  'raw_provider_payload',
  'updated_at',
] as const;

export function transactionRow(userId: string, accountId: string, transaction: PlaidTransaction, at: string) {
  const merchant = transaction.merchant_name ?? transaction.name;
  const pfc = transaction.personal_finance_category;
  return {
    user_id: userId,
    account_id: accountId,
    provider_transaction_id: transaction.transaction_id,
    date: transaction.date,
    merchant_name: merchant,
    normalized_merchant: normalizeMerchant(merchant),
    original_description: transaction.name,
    amount: Math.abs(transaction.amount),
    kind: transaction.amount < 0 ? 'income' : 'expense',
    category_confidence: 'none',
    needs_review: SYNCED_ROW_NEEDS_REVIEW,
    pending: transaction.pending,
    excluded_from_budget: isTransfer(transaction),
    plaid_category: pfc ? [pfc.primary, pfc.detailed] : (transaction.category ?? []),
    raw_provider_payload: transaction,
    updated_at: at,
  };
}

/** Posted rows that replace a pending row: [pendingId, postedId]. */
export function pendingPairs(upserts: Iterable<PlaidTransaction>): [string, string][] {
  const pairs: [string, string][] = [];
  for (const transaction of upserts) {
    if (!transaction.pending && transaction.pending_transaction_id) {
      pairs.push([transaction.pending_transaction_id, transaction.transaction_id]);
    }
  }
  return pairs;
}

/**
 * When a pending charge posts, Plaid removes the pending id and adds a new posted id.
 * Penny moves the stored pending row onto the posted id instead, so the row keeps its
 * database id, category and review state (the phone keys its edits by that id).
 * Only pairs whose pending row is stored and whose posted row is not yet stored move.
 */
export function pendingRenames(pairs: [string, string][], storedIds: Set<string>) {
  const taken = new Set<string>();
  const renames: { from: string; to: string }[] = [];
  for (const [pendingId, postedId] of pairs) {
    if (!storedIds.has(pendingId) || storedIds.has(postedId) || taken.has(pendingId)) continue;
    taken.add(pendingId);
    renames.push({ from: pendingId, to: postedId });
  }
  return renames;
}

export type GraphqlRequest = { query: string; variables: Record<string, unknown> };

const ROW_CHUNK = 500;

/**
 * Database writes for one pull, in order. Hasura runs every field of one mutation
 * in one transaction, so the pending renames go with the first rows, and the
 * deletes and the cursor go with the last rows. If an earlier chunk lands and a
 * later one fails, the cursor has not moved, and the next sync writes the same rows again.
 */
export function buildApplyRequests(input: {
  userId: string;
  rows: Record<string, unknown>[];
  renames: { from: string; to: string }[];
  removedIds: string[];
  itemId: string;
  lockId: string;
  itemSet: Record<string, unknown>;
}): GraphqlRequest[] {
  const chunks: Record<string, unknown>[][] = [];
  for (let start = 0; start < input.rows.length; start += ROW_CHUNK) {
    chunks.push(input.rows.slice(start, start + ROW_CHUNK));
  }
  if (chunks.length === 0) chunks.push([]);

  return chunks.map((chunk, index) => {
    const first = index === 0;
    const last = index === chunks.length - 1;
    const declarations: string[] = [];
    const fields: string[] = [];
    const variables: Record<string, unknown> = {};

    if (first && input.renames.length > 0) {
      declarations.push('$renames: [transactions_updates!]!');
      fields.push('renamed: update_transactions_many(updates: $renames) { affected_rows }');
      variables.renames = input.renames.map((rename) => ({
        where: { user_id: { _eq: input.userId }, provider_transaction_id: { _eq: rename.from } },
        _set: { provider_transaction_id: rename.to },
      }));
    }
    if (chunk.length > 0) {
      declarations.push('$rows: [transactions_insert_input!]!');
      fields.push(`upserted: insert_transactions(
        objects: $rows
        on_conflict: {
          constraint: transactions_user_id_provider_transaction_id_key
          update_columns: [${TRANSACTION_UPDATE_COLUMNS.join(', ')}]
        }
      ) { affected_rows }`);
      variables.rows = chunk;
    }
    if (last) {
      declarations.push('$userId: uuid!');
      variables.userId = input.userId;
      if (input.removedIds.length > 0) {
        declarations.push('$removed: [String!]!');
        fields.push(
          'deleted: delete_transactions(where: {user_id: {_eq: $userId}, provider_transaction_id: {_in: $removed}}) { affected_rows }'
        );
        variables.removed = input.removedIds;
      }
      declarations.push('$itemId: uuid!', '$lockId: uuid!', '$itemSet: plaid_items_set_input!');
      fields.push(`saved: update_plaid_items(
        where: {id: {_eq: $itemId}, user_id: {_eq: $userId}, sync_lock_id: {_eq: $lockId}}
        _set: $itemSet
      ) { affected_rows }`);
      variables.itemId = input.itemId;
      variables.lockId = input.lockId;
      variables.itemSet = input.itemSet;
    }
    return {
      query: `mutation ApplySync(${declarations.join(', ')}) {\n${fields.join('\n')}\n}`,
      variables,
    };
  });
}

export type Graphql = <T>(query: string, variables?: Record<string, unknown>) => Promise<T>;

export type LockedItem = {
  id: string;
  user_id: string;
  institution_name: string | null;
  access_token_ciphertext: string;
  cursor: string | null;
  sync_base_cursor: string | null;
  recurring_streams?: unknown;
  webhook_url: string | null;
  transactions_update_status: string | null;
};

const LOCKED_ITEM_FIELDS =
  'id user_id institution_name access_token_ciphertext cursor sync_base_cursor recurring_streams webhook_url transactions_update_status';

/**
 * Claims one Item for this sync. Only one sync per Item runs at a time, so a webhook
 * and an app sync cannot write the same pages twice or bring back a removed row.
 * Returns the Item as it is now (fresh cursor), or null when another sync holds it.
 */
export async function claimItem(
  gql: Graphql,
  itemId: string,
  lockId: string,
  now = Date.now()
): Promise<LockedItem | null> {
  const data = await gql<{ update_plaid_items: { returning: LockedItem[] } }>(
    `mutation Claim($id: uuid!, $lockId: uuid!, $now: timestamptz!, $staleBefore: timestamptz!) {
      update_plaid_items(
        where: {id: {_eq: $id}, _or: [{sync_started_at: {_is_null: true}}, {sync_started_at: {_lt: $staleBefore}}]}
        _set: {sync_started_at: $now, sync_lock_id: $lockId}
      ) { returning { ${LOCKED_ITEM_FIELDS} } }
    }`,
    {
      id: itemId,
      lockId,
      now: new Date(now).toISOString(),
      staleBefore: new Date(now - SYNC_LOCK_STALE_MS).toISOString(),
    }
  );
  return data.update_plaid_items.returning[0] ?? null;
}

/** Tries to claim the Item until `waitUntil`, half a second apart. */
export async function claimItemWithWait(
  gql: Graphql,
  itemId: string,
  lockId: string,
  waitUntil: number,
  sleep: (ms: number) => Promise<void> = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
) {
  for (;;) {
    const claimed = await claimItem(gql, itemId, lockId);
    if (claimed) return claimed;
    if (Date.now() + 500 > waitUntil) return null;
    await sleep(500);
  }
}

/** Frees the claim, but only if this sync still holds it. */
export async function releaseItem(gql: Graphql, itemId: string, lockId: string) {
  await gql(
    `mutation Release($id: uuid!, $lockId: uuid!) {
      update_plaid_items(where: {id: {_eq: $id}, sync_lock_id: {_eq: $lockId}}, _set: {sync_started_at: null, sync_lock_id: null}) {
        affected_rows
      }
    }`,
    { id: itemId, lockId }
  );
}
