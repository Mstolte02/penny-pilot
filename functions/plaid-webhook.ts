import type { Request, Response } from 'express';

import { fail, guardRequest, HttpError, json } from './_shared/http';
import { plaidFetch } from './_shared/plaid';
import { recurringWebhook, verifyPlaidWebhookToken, webhookRequestsSync, type PlaidWebhookBody } from './_shared/plaid-webhook';
import { syncProviderItem } from './plaid-sync-transactions';

const keyCache = new Map<string, JsonWebKey & { kid?: string }>();

function rawBody(req: Request) {
  const withRaw = req as Request & { rawBody?: Buffer | string };
  if (typeof withRaw.rawBody === 'string') return withRaw.rawBody;
  if (withRaw.rawBody && typeof withRaw.rawBody.toString === 'function') return withRaw.rawBody.toString('utf8');
  // Nhost parses JSON before the function runs. Key order is preserved, and Plaid's
  // body is compact, so stringify matches the signed bytes for these payloads.
  return JSON.stringify(req.body ?? {});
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
    const bodyText = rawBody(req);
    await verifyPlaidWebhookToken(token, bodyText, async (kid) => {
      const cached = keyCache.get(kid);
      if (cached) return cached;
      const fetched = await plaidFetch<{ key: JsonWebKey & { kid?: string } }>('/webhook_verification_key/get', {
        key_id: kid,
      });
      keyCache.set(kid, fetched.key);
      return fetched.key;
    });

    const body = (req.body ?? {}) as PlaidWebhookBody;
    if (!webhookRequestsSync(body) || !body.item_id) {
      json(res, { ok: true, ignored: true });
      return;
    }
    const synced = await syncProviderItem(body.item_id, { forceRecurring: recurringWebhook(body) });
    // Unknown items are acknowledged so Plaid does not retry a connection we never stored.
    json(res, { ok: true, ignored: synced == null });
  } catch (error) {
    fail(res, error, 'Could not process Plaid webhook.');
  }
}
