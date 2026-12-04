import { handleOptions, jsonResponse } from '../_shared/cors.ts';
import {
  encryptAccessToken,
  PENDING_REMOVAL_CURSOR,
  plaidFetch,
  removeAccessToken,
  removePlaidItem,
} from '../_shared/plaid.ts';
import { getAuthenticatedClient, getServiceRoleClient } from '../_shared/supabase.ts';

type ExchangeResponse = {
  access_token: string;
  item_id: string;
};

type ItemResponse = {
  item: {
    institution_id?: string;
  };
};

type InstitutionResponse = {
  institution: {
    institution_id: string;
    name: string;
  };
};

type AccountsResponse = {
  accounts: { mask: string | null; name: string }[];
};

// deno-lint-ignore no-explicit-any
type StoredItem = Record<string, any>;

function toInstitution(row: StoredItem) {
  return {
    id: row.id,
    userId: row.user_id,
    provider: 'plaid',
    providerInstitutionId: row.institution_id,
    name: row.institution_name,
    logoUrl: null,
    status: row.status,
    lastSyncedAt: row.last_synced_at,
  };
}

async function findDuplicateItem(
  // deno-lint-ignore no-explicit-any
  admin: any,
  userId: string,
  institutionId: string,
  newAccessToken: string
): Promise<{ item: StoredItem; hasAccounts: boolean } | null> {
  if (institutionId === 'unknown') return null;
  const { data: existing } = await admin
    .from('plaid_items')
    .select('*')
    .eq('user_id', userId)
    .eq('institution_id', institutionId)
    .neq('cursor', PENDING_REMOVAL_CURSOR);
  if (!existing || existing.length === 0) return null;

  const { accounts } = await plaidFetch<AccountsResponse>('/accounts/get', {
    access_token: newAccessToken,
  });
  const newKeys = new Set(accounts.map((account) => `${account.mask ?? ''}|${account.name}`));

  let stuck: StoredItem | null = null;
  for (const item of existing as StoredItem[]) {
    const { data: oldAccounts } = await admin
      .from('bank_accounts')
      .select('mask, name')
      .eq('user_id', userId)
      .eq('plaid_item_id', item.id);
    // An item that never synced has no accounts yet. That is a stuck link, not a
    // second copy of a working one — the caller replaces it instead of dropping the new token.
    if (!oldAccounts || oldAccounts.length === 0) {
      stuck = stuck ?? item;
      continue;
    }
    if ((oldAccounts as { mask: string | null; name: string }[]).some((account) =>
      newKeys.has(`${account.mask ?? ''}|${account.name}`)
    )) {
      return { item, hasAccounts: true };
    }
  }
  return stuck ? { item: stuck, hasAccounts: false } : null;
}

async function storeItem(
  // deno-lint-ignore no-explicit-any
  admin: any,
  row: Record<string, unknown>
) {
  const { data, error } = await admin
    .from('plaid_items')
    .upsert(row, { onConflict: 'user_id,plaid_item_id' })
    .select('id, user_id, institution_id, institution_name, status, last_synced_at')
    .single();
  if (error) throw error;
  return data as StoredItem;
}

Deno.serve(async (req) => {
  const options = handleOptions(req);
  if (options) return options;

  try {
    const { user } = await getAuthenticatedClient(req);
    const admin = getServiceRoleClient();
    const { publicToken } = await req.json();
    if (!publicToken || typeof publicToken !== 'string') {
      throw new Error('Missing Plaid public token.');
    }

    const exchanged = await plaidFetch<ExchangeResponse>('/item/public_token/exchange', {
      public_token: publicToken,
    });
    const item = await plaidFetch<ItemResponse>('/item/get', {
      access_token: exchanged.access_token,
    });
    const institutionId = item.item.institution_id ?? 'unknown';
    const institution =
      institutionId === 'unknown'
        ? { institution: { institution_id: institutionId, name: 'Connected institution' } }
        : await plaidFetch<InstitutionResponse>('/institutions/get_by_id', {
            institution_id: institutionId,
            country_codes: (Deno.env.get('PLAID_COUNTRY_CODES') ?? 'US').split(','),
          });

    const baseRow = {
      user_id: user.id,
      plaid_item_id: exchanged.item_id,
      institution_id: institution.institution.institution_id,
      institution_name: institution.institution.name,
      updated_at: new Date().toISOString(),
    };

    // Keep the new token whenever /item/remove fails. A token that exists only at
    // Plaid cannot be revoked later.
    const keepForRemoval = async () => {
      const encryptedToken = await encryptAccessToken(exchanged.access_token);
      await storeItem(admin, {
        ...baseRow,
        access_token_ciphertext: encryptedToken,
        status: 'error',
        cursor: PENDING_REMOVAL_CURSOR,
      });
    };

    // Linking a bank that is already connected made a second item with new ids, so every
    // transaction counted twice. If the new link shares an account with an existing
    // connection, revoke the new token and keep the old one.
    const duplicate = await findDuplicateItem(
      admin,
      user.id,
      institution.institution.institution_id,
      exchanged.access_token
    );

    if (duplicate?.hasAccounts) {
      try {
        await removeAccessToken(exchanged.access_token);
      } catch {
        await keepForRemoval();
        throw new Error(
          `${institution.institution.name} is already connected. Penny could not close the extra link just now, so it saved that token and will remove it on the next sync.`
        );
      }
      return jsonResponse({ ...toInstitution(duplicate.item), duplicate: true });
    }

    if (duplicate && !duplicate.hasAccounts) {
      // The first link never synced. Replace it only after Plaid has forgotten the old token.
      try {
        await removePlaidItem(duplicate.item.access_token_ciphertext);
      } catch {
        try {
          await removeAccessToken(exchanged.access_token);
        } catch {
          await keepForRemoval();
        }
        throw new Error(
          `${institution.institution.name} never finished connecting, and Penny could not replace it just now. Try again in a minute.`
        );
      }
      const { error: deleteError } = await admin
        .from('plaid_items')
        .delete()
        .eq('id', duplicate.item.id)
        .eq('user_id', user.id);
      if (deleteError) {
        await keepForRemoval();
        throw deleteError;
      }
    }

    const encryptedToken = await encryptAccessToken(exchanged.access_token);
    let data: StoredItem;
    try {
      data = await storeItem(admin, {
        ...baseRow,
        access_token_ciphertext: encryptedToken,
        status: 'healthy',
      });
    } catch (error) {
      await keepForRemoval();
      throw error;
    }

    return jsonResponse(toInstitution(data));
  } catch (error) {
    return jsonResponse(
      { error: error instanceof Error ? error.message : 'Could not exchange Plaid token.' },
      400
    );
  }
});
