import type { Request, Response } from 'express';

import { adminGraphql } from './_shared/graphql';
import { fail, guardRequest, HttpError, json, requireUser } from './_shared/http';
import {
  DAYS_REQUESTED,
  encryptAccessToken,
  PENDING_REMOVAL_CURSOR,
  plaidFetch,
  removeAccessToken,
  removePlaidItem,
} from './_shared/plaid';

type StoredItem = {
  id: string;
  user_id: string;
  institution_id: string;
  institution_name: string;
  status: string;
  last_synced_at: string | null;
  access_token_ciphertext: string;
};

function toInstitution(row: StoredItem, duplicate = false) {
  return {
    id: row.id,
    userId: row.user_id,
    provider: 'plaid',
    providerInstitutionId: row.institution_id,
    name: row.institution_name,
    logoUrl: null,
    status: row.status,
    lastSyncedAt: row.last_synced_at,
    ...(duplicate ? { duplicate: true } : {}),
  };
}

async function storeItem(row: Record<string, unknown>) {
  const data = await adminGraphql<{
    insert_plaid_items_one: StoredItem;
  }>(
    `mutation Store($object: plaid_items_insert_input!) {
      insert_plaid_items_one(
        object: $object
        on_conflict: {
          constraint: plaid_items_user_id_plaid_item_id_key
          update_columns: [access_token_ciphertext, institution_id, institution_name, status, cursor, updated_at]
        }
      ) {
        id
        user_id
        institution_id
        institution_name
        status
        last_synced_at
        access_token_ciphertext
      }
    }`,
    { object: row }
  );
  return data.insert_plaid_items_one;
}

export default async function plaidExchangePublicToken(req: Request, res: Response) {
  if (guardRequest(req, res)) return;
  try {
    const user = requireUser(req);
    const publicToken = (req.body as { publicToken?: unknown } | undefined)?.publicToken;
    if (!publicToken || typeof publicToken !== 'string') throw new HttpError(400, 'Missing Plaid public token.');

    const exchanged = await plaidFetch<{ access_token: string; item_id: string }>('/item/public_token/exchange', {
      public_token: publicToken,
    });
    const item = await plaidFetch<{ item: { institution_id?: string } }>('/item/get', {
      access_token: exchanged.access_token,
    });
    const institutionId = item.item.institution_id ?? 'unknown';
    const institution =
      institutionId === 'unknown'
        ? { institution: { institution_id: institutionId, name: 'Connected institution' } }
        : await plaidFetch<{ institution: { institution_id: string; name: string } }>('/institutions/get_by_id', {
            institution_id: institutionId,
            country_codes: (process.env.PLAID_COUNTRY_CODES ?? 'US').split(','),
          });

    const baseRow = {
      user_id: user.id,
      plaid_item_id: exchanged.item_id,
      institution_id: institution.institution.institution_id,
      institution_name: institution.institution.name,
      updated_at: new Date().toISOString(),
    };
    const keepForRemoval = async () => {
      await storeItem({
        ...baseRow,
        access_token_ciphertext: await encryptAccessToken(exchanged.access_token),
        status: 'error',
        cursor: PENDING_REMOVAL_CURSOR,
      });
    };

    let duplicate: { item: StoredItem; hasAccounts: boolean } | null = null;
    if (institution.institution.institution_id !== 'unknown') {
      const existing = await adminGraphql<{ plaid_items: StoredItem[] }>(
        `query Existing($userId: uuid!, $institutionId: String!) {
          plaid_items(where: {user_id: {_eq: $userId}, institution_id: {_eq: $institutionId}, cursor: {_neq: "pending-removal"}}) {
            id user_id institution_id institution_name status last_synced_at access_token_ciphertext
          }
        }`,
        { userId: user.id, institutionId: institution.institution.institution_id }
      );
      if (existing.plaid_items.length > 0) {
        const accounts = await plaidFetch<{ accounts: { mask: string | null; name: string }[] }>('/accounts/get', {
          access_token: exchanged.access_token,
        });
        const newKeys = new Set(accounts.accounts.map((account) => `${account.mask ?? ''}|${account.name}`));
        let stuck: StoredItem | null = null;
        for (const candidate of existing.plaid_items) {
          const old = await adminGraphql<{ bank_accounts: { mask: string | null; name: string }[] }>(
            `query Accounts($userId: uuid!, $itemId: uuid!) {
              bank_accounts(where: {user_id: {_eq: $userId}, plaid_item_id: {_eq: $itemId}}) { mask name }
            }`,
            { userId: user.id, itemId: candidate.id }
          );
          if (old.bank_accounts.length === 0) {
            stuck = stuck ?? candidate;
            continue;
          }
          if (old.bank_accounts.some((account) => newKeys.has(`${account.mask ?? ''}|${account.name}`))) {
            duplicate = { item: candidate, hasAccounts: true };
            break;
          }
        }
        if (!duplicate && stuck) duplicate = { item: stuck, hasAccounts: false };
      }
    }

    if (duplicate?.hasAccounts) {
      try {
        await removeAccessToken(exchanged.access_token);
      } catch {
        await keepForRemoval();
        throw new HttpError(
          409,
          `${institution.institution.name} is already connected. Penny could not close the extra link just now, so it saved that token and will remove it on the next sync.`
        );
      }
      json(res, toInstitution(duplicate.item, true));
      return;
    }

    if (duplicate && !duplicate.hasAccounts) {
      try {
        await removePlaidItem(duplicate.item.access_token_ciphertext);
      } catch {
        try {
          await removeAccessToken(exchanged.access_token);
        } catch {
          await keepForRemoval();
        }
        throw new HttpError(
          409,
          `${institution.institution.name} never finished connecting, and Penny could not replace it just now. Try again in a minute.`
        );
      }
      await adminGraphql(
        `mutation Drop($id: uuid!, $userId: uuid!) {
          delete_plaid_items(where: {id: {_eq: $id}, user_id: {_eq: $userId}}) { affected_rows }
        }`,
        { id: duplicate.item.id, userId: user.id }
      );
    }

    const stored = await storeItem({
      ...baseRow,
      access_token_ciphertext: await encryptAccessToken(exchanged.access_token),
      status: 'healthy',
      // Recorded for new Items only. The conflict update columns do not include this,
      // so a later write cannot pretend an older Item asked for 24 months.
      days_requested: DAYS_REQUESTED,
    });
    json(res, toInstitution(stored));
  } catch (error) {
    fail(res, error, 'Could not exchange Plaid token.');
  }
}
