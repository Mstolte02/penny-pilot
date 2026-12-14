import { randomUUID } from 'node:crypto';

import type { Request, Response } from 'express';

import { adminGraphql } from './_shared/graphql';
import { fail, guardRequest, HttpError, json, requireUser } from './_shared/http';
import {
  accountKind,
  decryptAccessToken,
  historyReadyFromStatus,
  isItemGone,
  PAGE_TIME_BUDGET_MS,
  PENDING_REMOVAL_CURSOR,
  plaidErrorCode,
  plaidFetch,
  RELOGIN_ERROR_CODES,
  removePlaidItem,
  SYNC_PAGE_SIZE,
  webhookField,
} from './_shared/plaid';
import { normalizeRecurringStreams, recurringIsFresh, type StoredRecurringStream } from './_shared/recurring';
import {
  buildApplyRequests,
  claimItemWithWait,
  pageBudgetSpent,
  pendingPairs,
  pendingRenames,
  pullChanges,
  releaseItem,
  transactionRow,
  type LockedItem,
  type PlaidAccount,
  type SyncResponse,
} from './_shared/transactions-sync';

export { SYNCED_ROW_NEEDS_REVIEW, TRANSACTION_UPDATE_COLUMNS } from './_shared/transactions-sync';

const RECURRING_MAX_AGE_MS = 12 * 60 * 60 * 1000;
/** How long a sync waits for another sync of the same Item to finish. */
const CLAIM_WAIT_MS = 2500;

type Counts = {
  added: number;
  modified: number;
  removed: number;
  partial: boolean;
  historicalComplete: boolean;
  updateStatus: string | null;
  /** Another sync of this Item was running, so this one did nothing. */
  busy?: boolean;
};

const emptyCounts = (historicalComplete: boolean, updateStatus: string | null = null): Counts => ({
  added: 0,
  modified: 0,
  removed: 0,
  partial: false,
  historicalComplete,
  updateStatus,
});

/** Saves the webhook URL on an Item once. Returns the URL now stored at Plaid, or null. */
async function rememberWebhook(accessToken: string, current: string | null) {
  const webhook = webhookField(process.env.PLAID_WEBHOOK_URL);
  if (!('webhook' in webhook) || webhook.webhook === current) return null;
  try {
    await plaidFetch('/item/webhook/update', { access_token: accessToken, webhook: webhook.webhook });
    return webhook.webhook;
  } catch (error) {
    // A missing or rejected URL must not block the transaction pull.
    console.error(error);
    return null;
  }
}

async function rememberRecurring(userId: string, item: LockedItem, accessToken: string, force: boolean) {
  if (!force && recurringIsFresh(item.recurring_streams, Date.now(), RECURRING_MAX_AGE_MS)) return;
  try {
    const payload = await plaidFetch<{ inflow_streams?: unknown[]; outflow_streams?: unknown[] }>(
      '/transactions/recurring/get',
      { access_token: accessToken }
    );
    const streams: StoredRecurringStream[] = normalizeRecurringStreams(payload);
    await adminGraphql(
      `mutation Recurring($id: uuid!, $userId: uuid!, $streams: jsonb!, $at: timestamptz!) {
        update_plaid_items(
          where: {id: {_eq: $id}, user_id: {_eq: $userId}}
          _set: {recurring_streams: $streams, updated_at: $at}
        ) { affected_rows }
      }`,
      {
        id: item.id,
        userId,
        streams: { fetchedAt: new Date().toISOString(), streams },
        at: new Date().toISOString(),
      }
    );
  } catch (error) {
    // Recurring is optional. PRODUCT_NOT_READY and institutions without it fall back to the phone.
    console.error(error);
  }
}

async function saveAccounts(userId: string, itemId: string, accounts: PlaidAccount[]) {
  if (accounts.length === 0) return [];
  const at = new Date().toISOString();
  const saved = await adminGraphql<{
    insert_bank_accounts: { returning: { id: string; provider_account_id: string }[] };
  }>(
    `mutation Accounts($objects: [bank_accounts_insert_input!]!) {
      insert_bank_accounts(
        objects: $objects
        on_conflict: {
          constraint: bank_accounts_user_id_provider_account_id_key
          update_columns: [name, official_name, mask, kind, current_balance, available_balance, iso_currency_code, updated_at]
        }
      ) { returning { id provider_account_id } }
    }`,
    {
      objects: accounts.map((account) => ({
        user_id: userId,
        plaid_item_id: itemId,
        provider_account_id: account.account_id,
        name: account.name,
        official_name: account.official_name,
        mask: account.mask,
        kind: accountKind(account.type, account.subtype ?? undefined),
        current_balance: account.balances.current,
        available_balance: account.balances.available,
        iso_currency_code: account.balances.iso_currency_code ?? 'USD',
        hidden: false,
        updated_at: at,
      })),
    }
  );
  return saved.insert_bank_accounts.returning;
}

async function storedProviderIds(userId: string, ids: string[]) {
  if (ids.length === 0) return new Set<string>();
  const data = await adminGraphql<{ transactions: { provider_transaction_id: string }[] }>(
    `query Stored($userId: uuid!, $ids: [String!]!) {
      transactions(where: {user_id: {_eq: $userId}, provider_transaction_id: {_in: $ids}}) { provider_transaction_id }
    }`,
    { userId, ids }
  );
  return new Set(data.transactions.map((row) => row.provider_transaction_id));
}

/** Pulls and writes one Item. The caller holds the Item's sync claim. */
async function syncLockedItem(
  item: LockedItem,
  lockId: string,
  startedAt: number,
  options?: { forceRecurring?: boolean }
): Promise<Counts> {
  const userId = item.user_id;
  if (item.cursor === PENDING_REMOVAL_CURSOR) {
    await removePlaidItem(item.access_token_ciphertext);
    await adminGraphql(
      `mutation Drop($id: uuid!, $userId: uuid!) {
        delete_plaid_items(where: {id: {_eq: $id}, user_id: {_eq: $userId}}) { affected_rows }
      }`,
      { id: item.id, userId }
    );
    return emptyCounts(true);
  }

  const accessToken = await decryptAccessToken(item.access_token_ciphertext);
  const existingAccounts = adminGraphql<{ bank_accounts: { id: string; provider_account_id: string }[] }>(
    `query Existing($userId: uuid!, $itemId: uuid!) {
      bank_accounts(where: {user_id: {_eq: $userId}, plaid_item_id: {_eq: $itemId}}) { id provider_account_id }
    }`,
    { userId, itemId: item.id }
  );
  const [webhookUrl, existing] = await Promise.all([rememberWebhook(accessToken, item.webhook_url), existingAccounts]);

  // '' is Plaid's "from the beginning" cursor. sync_base_cursor is set only while a
  // pagination that the time limit cut short is still unfinished.
  const startCursor = item.cursor ?? '';
  const restartCursor = item.sync_base_cursor ?? startCursor;
  const pull = await pullChanges(
    (cursor) =>
      plaidFetch<SyncResponse>('/transactions/sync', {
        access_token: accessToken,
        ...(cursor ? { cursor } : {}),
        count: SYNC_PAGE_SIZE,
        options: { include_personal_finance_category: true },
      }),
    startCursor,
    restartCursor,
    () => pageBudgetSpent(startedAt)
  );

  const accountIdByProviderId = new Map<string, string>();
  for (const account of existing.bank_accounts) accountIdByProviderId.set(account.provider_account_id, account.id);
  for (const account of await saveAccounts(userId, item.id, [...pull.accounts.values()])) {
    accountIdByProviderId.set(account.provider_account_id, account.id);
  }

  const upserts = [...pull.upserts.values()];
  const pairs = pendingPairs(upserts);
  const renames = pendingRenames(pairs, await storedProviderIds(userId, pairs.flat()));

  const at = new Date().toISOString();
  const rows = upserts.flatMap((transaction) => {
    const accountId = accountIdByProviderId.get(transaction.account_id);
    return accountId ? [transactionRow(userId, accountId, transaction, at)] : [];
  });

  const itemSet: Record<string, unknown> = {
    cursor: pull.nextCursor,
    // Keep the pagination's start until Plaid reports has_more = false.
    sync_base_cursor: pull.hasMore ? restartCursor : null,
    status: 'healthy',
    last_error_code: null,
    last_synced_at: at,
    updated_at: at,
  };
  if (pull.updateStatus) itemSet.transactions_update_status = pull.updateStatus;
  if (webhookUrl) itemSet.webhook_url = webhookUrl;

  for (const request of buildApplyRequests({
    userId,
    rows,
    renames,
    removedIds: [...pull.removed],
    itemId: item.id,
    lockId,
    itemSet,
  })) {
    await adminGraphql(request.query, request.variables);
  }

  const updateStatus = pull.updateStatus ?? item.transactions_update_status;
  const counts: Counts = {
    added: pull.counts.added,
    modified: pull.counts.modified,
    removed: pull.counts.removed,
    partial: pull.hasMore,
    historicalComplete: !pull.hasMore && historyReadyFromStatus(updateStatus),
    updateStatus,
  };
  // Bills and paychecks. Skip when the pull used the time budget, or a recent fetch is stored.
  if (!pull.hasMore && Date.now() - startedAt < PAGE_TIME_BUDGET_MS) {
    await rememberRecurring(userId, item, accessToken, options?.forceRecurring === true);
  }
  return counts;
}

/** Claims, syncs and releases one Item. Returns null when another sync holds it. */
async function syncItemById(itemId: string, startedAt: number, options?: { forceRecurring?: boolean }) {
  const lockId = randomUUID();
  const waitUntil = Math.min(Date.now() + CLAIM_WAIT_MS, startedAt + PAGE_TIME_BUDGET_MS);
  const item = await claimItemWithWait(adminGraphql, itemId, lockId, waitUntil);
  if (!item) return null;
  try {
    return await syncLockedItem(item, lockId, startedAt, options);
  } finally {
    await releaseItem(adminGraphql, itemId, lockId).catch((error) => console.error(error));
  }
}

/** Status shown in the app after a failed sync, and the message for the person. */
export function failureFor(error: unknown, bank: string) {
  const code = plaidErrorCode(error);
  if (isItemGone(error)) {
    return {
      status: 'needs-reconnect',
      code,
      relogin: true,
      message: `${bank} is no longer connected through Plaid. Tap Disconnect under Bank Accounts, then connect it again.`,
    };
  }
  if (code !== null && RELOGIN_ERROR_CODES.has(code)) {
    return {
      status: 'needs-reconnect',
      code,
      relogin: true,
      message: `${bank} needs you to sign in again. Tap Reconnect under Bank Accounts.`,
    };
  }
  return { status: 'error', code, relogin: false, message: `${bank} could not sync. Try again in a minute.` };
}

async function markFailed(itemId: string, userId: string, status: string, code: string | null) {
  await adminGraphql(
    `mutation Status($id: uuid!, $userId: uuid!, $status: String!, $code: String, $at: timestamptz!) {
      update_plaid_items(
        where: {id: {_eq: $id}, user_id: {_eq: $userId}}
        _set: {status: $status, last_error_code: $code, updated_at: $at}
      ) { affected_rows }
    }`,
    { id: itemId, userId, status, code, at: new Date().toISOString() }
  );
}

/**
 * Webhook entry. Looks the Item up by Plaid's id and continues the cursor, so history
 * can arrive while the app is closed. Returns null for an unknown Item and
 * `busy: true` when another sync of it is running.
 */
export async function syncProviderItem(plaidItemId: string, options?: { forceRecurring?: boolean }) {
  const startedAt = Date.now();
  const data = await adminGraphql<{ plaid_items: { id: string; user_id: string; institution_name: string | null }[] }>(
    `query ByPlaid($plaidItemId: String!) {
      plaid_items(where: {plaid_item_id: {_eq: $plaidItemId}}, limit: 1) { id user_id institution_name }
    }`,
    { plaidItemId }
  );
  const found = data.plaid_items[0];
  if (!found?.user_id) return null;
  try {
    const counts = await syncItemById(found.id, startedAt, options);
    return counts ?? { ...emptyCounts(false), busy: true };
  } catch (error) {
    const failure = failureFor(error, found.institution_name ?? 'A bank');
    await markFailed(found.id, found.user_id, failure.status, failure.code).catch((inner) => console.error(inner));
    throw error;
  }
}

export default async function plaidSyncTransactions(req: Request, res: Response) {
  if (guardRequest(req, res)) return;
  const startedAt = Date.now();
  try {
    const user = requireUser(req);
    const institutionId = (req.body as { institutionId?: unknown } | undefined)?.institutionId;
    // Hasura rejects a declared variable the query does not use, so declare and send
    // $institutionId only when the caller asked for one bank.
    const oneBank = typeof institutionId === 'string';
    const data = await adminGraphql<{
      plaid_items: { id: string; institution_name: string | null; transactions_update_status: string | null }[];
    }>(
      `query Items($userId: uuid!${oneBank ? ', $institutionId: uuid!' : ''}) {
        plaid_items(where: {${oneBank ? 'id: {_eq: $institutionId}, ' : ''}user_id: {_eq: $userId}}, order_by: {created_at: asc}) {
          id institution_name transactions_update_status
        }
      }`,
      oneBank ? { userId: user.id, institutionId } : { userId: user.id }
    );
    if (oneBank && data.plaid_items.length === 0) {
      throw new HttpError(404, 'That bank connection was not found.');
    }

    const total = emptyCounts(true);
    const failures: string[] = [];
    let failed = 0;
    let reloginOnly = true;
    for (const item of data.plaid_items) {
      if (pageBudgetSpent(startedAt)) {
        // Out of time before this bank started. The app calls again for the rest.
        total.partial = true;
        total.historicalComplete = false;
        break;
      }
      try {
        const counts = await syncItemById(item.id, startedAt);
        if (!counts) {
          // A webhook is syncing this bank right now. Its rows land on their own.
          if (!historyReadyFromStatus(item.transactions_update_status)) total.historicalComplete = false;
          continue;
        }
        total.added += counts.added;
        total.modified += counts.modified;
        total.removed += counts.removed;
        total.updateStatus = counts.updateStatus ?? total.updateStatus;
        if (!counts.historicalComplete) total.historicalComplete = false;
        if (counts.partial) {
          total.partial = true;
          total.historicalComplete = false;
          break;
        }
      } catch (error) {
        console.error(error);
        total.historicalComplete = false;
        failed += 1;
        const failure = failureFor(error, item.institution_name ?? 'A bank');
        if (!failure.relogin) reloginOnly = false;
        failures.push(failure.message);
        await markFailed(item.id, user.id, failure.status, failure.code).catch((inner) => console.error(inner));
      }
    }
    if (failed > 0 && failed === data.plaid_items.length && !total.partial) {
      throw new HttpError(reloginOnly ? 400 : 500, failures.join(' '), true);
    }
    json(res, { ...total, failures });
  } catch (error) {
    fail(res, error, 'Could not sync Plaid transactions.');
  }
}
