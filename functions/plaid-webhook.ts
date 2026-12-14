import type { Request, Response } from 'express';

import { adminGraphql } from './_shared/graphql';
import { fail, guardRequest, HttpError, json } from './_shared/http';
import { plaidFetch } from './_shared/plaid';
import {
  createKeyCache,
  planWebhook,
  signedBodyCandidates,
  verifyPlaidWebhookToken,
  wrongEnvironment,
  type PlaidJwk,
  type PlaidWebhookBody,
} from './_shared/plaid-webhook';
import { syncProviderItem } from './plaid-sync-transactions';

// Kept between requests while the function instance stays warm; entries expire after a day.
const verificationKey = createKeyCache(async (kid) => {
  const fetched = await plaidFetch<{ key: PlaidJwk }>('/webhook_verification_key/get', { key_id: kid });
  return fetched.key;
});

async function updateItemByPlaidId(plaidItemId: string, set: Record<string, unknown>) {
  const data = await adminGraphql<{ update_plaid_items: { affected_rows: number } }>(
    `mutation ItemWebhook($plaidItemId: String!, $set: plaid_items_set_input!) {
      update_plaid_items(where: {plaid_item_id: {_eq: $plaidItemId}}, _set: $set) { affected_rows }
    }`,
    { plaidItemId, set: { ...set, updated_at: new Date().toISOString() } }
  );
  return data.update_plaid_items.affected_rows;
}

export default async function plaidWebhook(req: Request, res: Response) {
  if (guardRequest(req, res)) return;
  if (req.method !== 'POST') {
    json(res, { error: 'POST only.' }, 405);
    return;
  }
  try {
    const header = req.headers['plaid-verification'];
    const token = Array.isArray(header) ? header[0] : header;
    if (!token) throw new HttpError(401, 'Plaid webhook is missing its signature.');
    const rawBody = (req as Request & { rawBody?: unknown }).rawBody;
    await verifyPlaidWebhookToken(token, signedBodyCandidates(rawBody, req.body), verificationKey);

    const body = (req.body ?? {}) as PlaidWebhookBody;
    if (wrongEnvironment(body, process.env.PLAID_ENV)) {
      // Signed by Plaid, but for the other environment (sandbox vs production).
      json(res, { ok: true, ignored: true });
      return;
    }

    const action = planWebhook(body);
    switch (action.kind) {
      case 'sync': {
        const synced = await syncProviderItem(action.itemId, { forceRecurring: action.forceRecurring });
        // Unknown items are acknowledged so Plaid does not retry a connection we never stored.
        json(res, { ok: true, ignored: synced == null, busy: synced?.busy === true });
        return;
      }
      case 'status': {
        const updated = await updateItemByPlaidId(action.itemId, {
          status: action.status,
          last_error_code: action.errorCode,
        });
        json(res, { ok: true, ignored: updated === 0 });
        return;
      }
      case 'new-accounts': {
        const updated = await updateItemByPlaidId(action.itemId, { new_accounts_available: true });
        json(res, { ok: true, ignored: updated === 0 });
        return;
      }
      default:
        json(res, { ok: true, ignored: true });
    }
  } catch (error) {
    fail(res, error, 'Could not process Plaid webhook.');
  }
}
