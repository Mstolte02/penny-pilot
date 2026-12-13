import type { Request, Response } from 'express';

import { adminGraphql } from './_shared/graphql';
import { fail, guardRequest, HttpError, json, requireUser } from './_shared/http';
import {
  accountKind,
  decryptAccessToken,
  historyReadyFromStatus,
  normalizeMerchant,
  PAGE_TIME_BUDGET_MS,
  PENDING_REMOVAL_CURSOR,
  PlaidError,
  plaidFetch,
  RELOGIN_ERROR_CODES,
  removePlaidItem,
  shouldYield,
  webhookField,
} from './_shared/plaid';
import { normalizeRecurringStreams, recurringIsFresh, type StoredRecurringStream } from './_shared/recurring';

const RECURRING_MAX_AGE_MS = 12 * 60 * 60 * 1000;

type PlaidAccount = {
  account_id: string;
  balances: { available: number | null; current: number | null; iso_currency_code: string | null };
  mask: string | null;
  name: string;
  official_name: string | null;
  subtype: string | null;
  type: string;
};
type PlaidTransaction = {
  account_id: string;
  amount: number;
  category: string[] | null;
  date: string;
  merchant_name: string | null;
  name: string;
  pending: boolean;
  transaction_id: string;
  personal_finance_category?: { primary: string; detailed: string; confidence_level?: string } | null;
};
type SyncResponse = {
  accounts: PlaidAccount[];
  added: PlaidTransaction[];
  modified: PlaidTransaction[];
  removed: { transaction_id: string }[];
  next_cursor: string;
  has_more: boolean;
  transactions_update_status?: string;
};
type Counts = {
  added: number;
  modified: number;
  removed: number;
  partial: boolean;
  historicalComplete: boolean;
  updateStatus: string | null;
};
type Item = {
  id: string;
  user_id?: string;
  institution_name: string | null;
  access_token_ciphertext: string;
  cursor: string | null;
  recurring_streams?: unknown;
};

/**
 * Server review flag written on a new Plaid row.
 * Review runs on the phone, in the same radar as a CSV keyword guess
 * (`buildBankTransactions` sets `needsReview`). This flag stays false so the
 * server review cards do not show the same charge a second time.
 * `clearServerReviewQueue` already empties that queue after each sync.
 * Re-syncs omit `needs_review` from the conflict columns, so a row someone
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

async function saveCursor(
  itemId: string,
  userId: string,
  cursor: string | null,
  status: string,
  updateStatus: string | null
) {
  const at = new Date().toISOString();
  const set: Record<string, unknown> = { cursor, status, last_synced_at: at, updated_at: at };
  if (updateStatus) set.transactions_update_status = updateStatus;
  await adminGraphql(
    `mutation Cursor($id: uuid!, $userId: uuid!, $set: plaid_items_set_input!) {
      update_plaid_items(where: {id: {_eq: $id}, user_id: {_eq: $userId}}, _set: $set) { affected_rows }
    }`,
    { id: itemId, userId, set }
  );
}

async function rememberWebhook(accessToken: string) {
  const webhook = webhookField(process.env.PLAID_WEBHOOK_URL);
  if (!('webhook' in webhook)) return;
  try {
    await plaidFetch('/item/webhook/update', { access_token: accessToken, webhook: webhook.webhook });
  } catch (error) {
    // A missing or rejected URL must not block the transaction pull.
    console.error(error);
  }
}

async function rememberRecurring(userId: string, item: Item, accessToken: string, force: boolean) {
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

async function syncItem(
  userId: string,
  item: Item,
  startedAt: number,
  options?: { forceRecurring?: boolean }
): Promise<Counts> {
  if (item.cursor === PENDING_REMOVAL_CURSOR) {
    await removePlaidItem(item.access_token_ciphertext);
    await adminGraphql(
      `mutation Drop($id: uuid!, $userId: uuid!) {
        delete_plaid_items(where: {id: {_eq: $id}, user_id: {_eq: $userId}}) { affected_rows }
      }`,
      { id: item.id, userId }
    );
    return { added: 0, modified: 0, removed: 0, partial: false, historicalComplete: true, updateStatus: null };
  }

  const accessToken = await decryptAccessToken(item.access_token_ciphertext);
  await rememberWebhook(accessToken);
  let cursor = item.cursor;
  let hasMore = true;
  const counts: Counts = {
    added: 0,
    modified: 0,
    removed: 0,
    partial: false,
    historicalComplete: false,
    updateStatus: null,
  };
  let updateStatus: string | null = null;
  const accountIdByProviderId = new Map<string, string>();
  const existing = await adminGraphql<{ bank_accounts: { id: string; provider_account_id: string }[] }>(
    `query Existing($userId: uuid!, $itemId: uuid!) {
      bank_accounts(where: {user_id: {_eq: $userId}, plaid_item_id: {_eq: $itemId}}) { id provider_account_id }
    }`,
    { userId, itemId: item.id }
  );
  for (const account of existing.bank_accounts) {
    accountIdByProviderId.set(account.provider_account_id, account.id);
  }

  while (hasMore) {
    const sync = await plaidFetch<SyncResponse>('/transactions/sync', {
      access_token: accessToken,
      cursor,
      options: { include_personal_finance_category: true },
    });
    cursor = sync.next_cursor;
    hasMore = sync.has_more;
    if (sync.transactions_update_status) updateStatus = sync.transactions_update_status;
    counts.updateStatus = updateStatus;

    if (sync.accounts.length > 0) {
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
          objects: sync.accounts.map((account) => ({
            user_id: userId,
            plaid_item_id: item.id,
            provider_account_id: account.account_id,
            name: account.name,
            official_name: account.official_name,
            mask: account.mask,
            kind: accountKind(account.type, account.subtype ?? undefined),
            current_balance: account.balances.current,
            available_balance: account.balances.available,
            iso_currency_code: account.balances.iso_currency_code ?? 'USD',
            hidden: false,
            updated_at: new Date().toISOString(),
          })),
        }
      );
      for (const account of saved.insert_bank_accounts.returning) {
        accountIdByProviderId.set(account.provider_account_id, account.id);
      }
    }

    const transactionRows = [...sync.added, ...sync.modified]
      .map((transaction) => {
        const accountId = accountIdByProviderId.get(transaction.account_id);
        if (!accountId) return null;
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
          updated_at: new Date().toISOString(),
        };
      })
      .filter(Boolean);

    if (transactionRows.length > 0) {
      await adminGraphql(
        `mutation Transactions($objects: [transactions_insert_input!]!) {
          insert_transactions(
            objects: $objects
            on_conflict: {
              constraint: transactions_user_id_provider_transaction_id_key
              update_columns: [${TRANSACTION_UPDATE_COLUMNS.join(', ')}]
            }
          ) { affected_rows }
        }`,
        { objects: transactionRows }
      );
    }

    if (sync.removed.length > 0) {
      await adminGraphql(
        `mutation Remove($userId: uuid!, $ids: [String!]!) {
          delete_transactions(where: {user_id: {_eq: $userId}, provider_transaction_id: {_in: $ids}}) { affected_rows }
        }`,
        { userId, ids: sync.removed.map((transaction) => transaction.transaction_id) }
      );
    }

    // Persist the cursor after each page so a timeout does not replay finished pages.
    await saveCursor(item.id, userId, cursor, 'healthy', updateStatus);
    counts.added += sync.added.length;
    counts.modified += sync.modified.length;
    counts.removed += sync.removed.length;
    if (shouldYield(startedAt, hasMore)) {
      counts.partial = true;
      counts.historicalComplete = false;
      return counts;
    }
  }

  counts.historicalComplete = historyReadyFromStatus(updateStatus);
  // Bills and paychecks. Skip when this page already used the time budget, or when a recent fetch is stored.
  if (Date.now() - startedAt < PAGE_TIME_BUDGET_MS - 1500) {
    await rememberRecurring(userId, item, accessToken, options?.forceRecurring === true);
  }
  return counts;
}

/** Webhook entry. Looks the Item up by Plaid's id and continues the cursor, so history can arrive while the app is closed. */
export async function syncProviderItem(plaidItemId: string, options?: { forceRecurring?: boolean }) {
  const data = await adminGraphql<{ plaid_items: Item[] }>(
    `query ByPlaid($plaidItemId: String!) {
      plaid_items(where: {plaid_item_id: {_eq: $plaidItemId}}, limit: 1) {
        id user_id institution_name access_token_ciphertext cursor recurring_streams
      }
    }`,
    { plaidItemId }
  );
  const item = data.plaid_items[0];
  if (!item?.user_id) return null;
  return syncItem(item.user_id, item, Date.now(), options);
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
    const data = await adminGraphql<{ plaid_items: Item[] }>(
      `query Items($userId: uuid!${oneBank ? ', $institutionId: uuid!' : ''}) {
        plaid_items(where: {${oneBank ? 'id: {_eq: $institutionId}, ' : ''}user_id: {_eq: $userId}}) {
          id user_id institution_name access_token_ciphertext cursor recurring_streams
        }
      }`,
      oneBank ? { userId: user.id, institutionId } : { userId: user.id }
    );
    if (typeof institutionId === 'string' && data.plaid_items.length === 0) {
      throw new HttpError(404, 'That bank connection was not found.');
    }

    const total: Counts = {
      added: 0,
      modified: 0,
      removed: 0,
      partial: false,
      historicalComplete: true,
      updateStatus: null,
    };
    const failures: string[] = [];
    for (const item of data.plaid_items) {
      try {
        const counts = await syncItem(user.id, item, startedAt);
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
        total.historicalComplete = false;
        const relogin = error instanceof PlaidError && error.code !== null && RELOGIN_ERROR_CODES.has(error.code);
        const bank = item.institution_name ?? 'A bank';
        console.error(error);
        failures.push(
          relogin
            ? `${bank} needs you to sign in again. Tap Reconnect under Bank Accounts.`
            : `${bank} could not sync. Try again in a minute.`
        );
        await adminGraphql(
          `mutation Status($id: uuid!, $userId: uuid!, $status: String!, $at: timestamptz!) {
            update_plaid_items(where: {id: {_eq: $id}, user_id: {_eq: $userId}}, _set: {status: $status, updated_at: $at}) { affected_rows }
          }`,
          { id: item.id, userId: user.id, status: relogin ? 'needs-reconnect' : 'error', at: new Date().toISOString() }
        );
      }
    }
    if (failures.length > 0 && failures.length === data.plaid_items.length && !total.partial) {
      const reloginOnly = failures.every((message) => message.includes('sign in again'));
      throw new HttpError(reloginOnly ? 400 : 500, failures.join(' '), true);
    }
    json(res, { ...total, failures });
  } catch (error) {
    fail(res, error, 'Could not sync Plaid transactions.');
  }
}
