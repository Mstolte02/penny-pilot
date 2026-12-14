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

type AccountsResponse = {
  accounts: { mask: string | null; name: string }[];
  item: { institution_id?: string | null };
};

export default async function plaidExchangePublicToken(req: Request, res: Response) {
  if (guardRequest(req, res)) return;
  try {
    const user = requireUser(req);
    const publicToken = (req.body as { publicToken?: unknown } | undefined)?.publicToken;
    if (!publicToken || typeof publicToken !== 'string') throw new HttpError(400, 'Missing Plaid public token.');

    const exchanged = await plaidFetch<{ access_token: string; item_id: string }>('/item/public_token/exchange', {
      public_token: publicToken,
    });

    // From here on Plaid bills for a live Item. `settled` turns true once the new
    // token is either saved in a row or closed at Plaid. Any failure before that
    // closes it, so no paid Item is left without a row.
    let settled = false;
    const baseRow = {
      user_id: user.id,
      plaid_item_id: exchanged.item_id,
      institution_id: 'unknown',
      institution_name: 'Connected institution',
      updated_at: new Date().toISOString(),
    };
    const keepForRemoval = async () => {
      await storeItem({
        ...baseRow,
        access_token_ciphertext: await encryptAccessToken(exchanged.access_token),
        status: 'error',
        cursor: PENDING_REMOVAL_CURSOR,
      });
      settled = true;
    };
    const closeNewItem = async () => {
      if (settled) return;
      try {
        await removeAccessToken(exchanged.access_token);
        settled = true;
      } catch (error) {
        console.error('Could not close a new Plaid Item after a failed connect; saving it for removal', error);
        try {
          await keepForRemoval();
        } catch (inner) {
          console.error(`New Plaid Item ${exchanged.item_id} is still open and has no row. Remove it in the Plaid dashboard.`, inner);
        }
      }
    };

    try {
      // /accounts/get also returns the Item, so one call gives the institution and the accounts.
      const accounts = await plaidFetch<AccountsResponse>('/accounts/get', { access_token: exchanged.access_token });
      const institutionId = accounts.item.institution_id ?? 'unknown';
      const known = institutionId !== 'unknown';

      const [institution, existing] = await Promise.all([
        known
          ? plaidFetch<{ institution: { institution_id: string; name: string } }>('/institutions/get_by_id', {
              institution_id: institutionId,
              country_codes: (process.env.PLAID_COUNTRY_CODES ?? 'US').split(','),
            })
          : Promise.resolve({ institution: { institution_id: institutionId, name: 'Connected institution' } }),
        known
          ? adminGraphql<{ plaid_items: (StoredItem & { bank_accounts: { mask: string | null; name: string }[] })[] }>(
              `query Existing($userId: uuid!, $institutionId: String!) {
                plaid_items(where: {user_id: {_eq: $userId}, institution_id: {_eq: $institutionId}, cursor: {_neq: "pending-removal"}}) {
                  id user_id institution_id institution_name status last_synced_at access_token_ciphertext
                  bank_accounts { mask name }
                }
              }`,
              { userId: user.id, institutionId }
            )
          : Promise.resolve({ plaid_items: [] }),
      ]);
      baseRow.institution_id = institution.institution.institution_id;
      baseRow.institution_name = institution.institution.name;

      let duplicate: { item: StoredItem; hasAccounts: boolean } | null = null;
      if (existing.plaid_items.length > 0) {
        const newKeys = new Set(accounts.accounts.map((account) => `${account.mask ?? ''}|${account.name}`));
        let stuck: StoredItem | null = null;
        for (const candidate of existing.plaid_items) {
          if (candidate.bank_accounts.length === 0) {
            stuck = stuck ?? candidate;
            continue;
          }
          if (candidate.bank_accounts.some((account) => newKeys.has(`${account.mask ?? ''}|${account.name}`))) {
            duplicate = { item: candidate, hasAccounts: true };
            break;
          }
        }
        if (!duplicate && stuck) duplicate = { item: stuck, hasAccounts: false };
      }

      if (duplicate?.hasAccounts) {
        try {
          await removeAccessToken(exchanged.access_token);
          settled = true;
        } catch {
          await keepForRemoval();
          throw new HttpError(
            409,
            `${baseRow.institution_name} is already connected. Penny could not close the extra link just now, so it saved that token and will remove it on the next sync.`
          );
        }
        json(res, toInstitution(duplicate.item, true));
        return;
      }

      if (duplicate && !duplicate.hasAccounts) {
        try {
          await removePlaidItem(duplicate.item.access_token_ciphertext);
        } catch {
          await closeNewItem();
          throw new HttpError(
            409,
            `${baseRow.institution_name} never finished connecting, and Penny could not replace it just now. Try again in a minute.`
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
      settled = true;
      json(res, toInstitution(stored));
    } catch (error) {
      await closeNewItem();
      throw error;
    }
  } catch (error) {
    fail(res, error, 'Could not exchange Plaid token.');
  }
}
