import { createHash, createPublicKey, timingSafeEqual } from 'node:crypto';

import jwt from 'jsonwebtoken';

import { HttpError } from './http';

export type PlaidWebhookBody = {
  webhook_type?: string;
  webhook_code?: string;
  item_id?: string;
  environment?: string;
  error?: { error_code?: string | null } | null;
};

/**
 * What a webhook asks Penny to do.
 * - sync: pull /transactions/sync for the Item (recurring also refreshes bills).
 * - status: set the Item's status and error code, as the app shows it.
 * - new-accounts: flag that the bank has accounts the person has not shared yet.
 * - ignore: acknowledge and do nothing.
 */
export type WebhookAction =
  | { kind: 'sync'; itemId: string; forceRecurring: boolean }
  | { kind: 'status'; itemId: string; status: 'healthy' | 'needs-reconnect'; errorCode: string | null }
  | { kind: 'new-accounts'; itemId: string }
  | { kind: 'ignore' };

/**
 * Only SYNC_UPDATES_AVAILABLE means new transactions. INITIAL_UPDATE,
 * HISTORICAL_UPDATE and DEFAULT_UPDATE are older webhooks that Plaid sends next to
 * it for the same change; acting on them too started extra syncs of the same Item.
 */
export function planWebhook(body: PlaidWebhookBody): WebhookAction {
  const itemId = body.item_id;
  if (!itemId) return { kind: 'ignore' };
  const code = body.webhook_code ?? '';

  if (body.webhook_type === 'TRANSACTIONS') {
    if (code === 'SYNC_UPDATES_AVAILABLE') return { kind: 'sync', itemId, forceRecurring: false };
    if (code === 'RECURRING_TRANSACTIONS_UPDATE') return { kind: 'sync', itemId, forceRecurring: true };
    return { kind: 'ignore' };
  }

  if (body.webhook_type === 'ITEM') {
    switch (code) {
      case 'ERROR':
        return {
          kind: 'status',
          itemId,
          status: 'needs-reconnect',
          errorCode: body.error?.error_code ?? 'ERROR',
        };
      case 'PENDING_EXPIRATION':
      case 'PENDING_DISCONNECT':
      // The app has no "revoked" status. needs-reconnect shows the Reconnect and
      // Disconnect buttons; the code tells the two cases apart.
      case 'USER_PERMISSION_REVOKED':
      case 'USER_ACCOUNT_REVOKED':
        return { kind: 'status', itemId, status: 'needs-reconnect', errorCode: code };
      case 'LOGIN_REPAIRED':
        return { kind: 'status', itemId, status: 'healthy', errorCode: null };
      case 'NEW_ACCOUNTS_AVAILABLE':
        return { kind: 'new-accounts', itemId };
      default:
        return { kind: 'ignore' };
    }
  }
  return { kind: 'ignore' };
}

/** True when the webhook was sent for the other Plaid environment. */
export function wrongEnvironment(body: PlaidWebhookBody, plaidEnv: string | undefined) {
  const expected = (plaidEnv ?? '').trim().toLowerCase();
  const sent = (body.environment ?? '').trim().toLowerCase();
  return Boolean(expected && sent && expected !== sent);
}

/**
 * The exact bytes Plaid signed. Nhost Functions put the unparsed body on
 * `req.rawBody`, and that is the only form used when it is there. If it is missing
 * (an older runtime), the body was already parsed, so the original spacing is lost:
 * Plaid sends its webhooks pretty-printed with 2-space indents, and compact JSON is
 * tried too. Key order survives JSON.parse, so one of these matches a real body.
 */
export function signedBodyCandidates(rawBody: unknown, parsedBody: unknown): string[] {
  if (typeof rawBody === 'string') return [rawBody];
  if (Buffer.isBuffer(rawBody)) return [rawBody.toString('utf8')];
  const body = parsedBody ?? {};
  return [JSON.stringify(body, null, 2), JSON.stringify(body)];
}

export type PlaidJwk = JsonWebKey & { kid?: string; expired_at?: number | null; created_at?: number | null };

/** Plaid marks a rotated key with `expired_at` (Unix seconds). Such a key must not verify new webhooks. */
export function keyIsExpired(key: PlaidJwk, now = Date.now()) {
  return typeof key.expired_at === 'number' && key.expired_at * 1000 <= now;
}

export const WEBHOOK_KEY_CACHE_MS = 24 * 60 * 60 * 1000;

/** Caches Plaid's verification keys for a day, and never serves an expired key. */
export function createKeyCache(
  fetchKey: (kid: string) => Promise<PlaidJwk>,
  ttlMs = WEBHOOK_KEY_CACHE_MS,
  clock: () => number = Date.now
) {
  const cache = new Map<string, { key: PlaidJwk; fetchedAt: number }>();
  return async (kid: string): Promise<PlaidJwk> => {
    const now = clock();
    const hit = cache.get(kid);
    if (hit && now - hit.fetchedAt < ttlMs && !keyIsExpired(hit.key, now)) return hit.key;
    cache.delete(kid);
    const key = await fetchKey(kid);
    if (keyIsExpired(key, now)) throw new HttpError(401, 'Plaid webhook key has expired.');
    cache.set(kid, { key, fetchedAt: now });
    return key;
  };
}

function sameHash(expected: string, actual: string) {
  if (expected.length !== actual.length) return false;
  return timingSafeEqual(Buffer.from(expected), Buffer.from(actual));
}

/**
 * Confirms Plaid signed this exact body. The JWT is ES256, five minutes old at most,
 * and its `request_body_sha256` must match the body bytes (or one of the candidate
 * forms from `signedBodyCandidates`).
 */
export async function verifyPlaidWebhookToken(
  token: string,
  rawBody: string | string[],
  fetchKey: (kid: string) => Promise<PlaidJwk>
) {
  const decoded = jwt.decode(token, { complete: true });
  const kid = decoded && typeof decoded === 'object' ? decoded.header.kid : undefined;
  if (!kid) throw new HttpError(401, 'Plaid webhook is missing a key id.');
  if (decoded && typeof decoded === 'object' && decoded.header.alg !== 'ES256') {
    throw new HttpError(401, 'Plaid webhook signature was rejected.');
  }

  let pem: string;
  try {
    const jwk = await fetchKey(kid);
    if (keyIsExpired(jwk)) throw new HttpError(401, 'Plaid webhook key has expired.');
    const { kty, crv, x, y } = jwk;
    pem = createPublicKey({ key: { kty, crv, x, y }, format: 'jwk' }).export({ type: 'spki', format: 'pem' }).toString();
  } catch (error) {
    if (error instanceof HttpError) throw error;
    throw new HttpError(401, 'Plaid webhook key could not be verified.');
  }

  let payload: jwt.JwtPayload;
  try {
    payload = jwt.verify(token, pem, {
      algorithms: ['ES256'],
      maxAge: '5m',
      clockTolerance: 30,
    }) as jwt.JwtPayload;
  } catch {
    throw new HttpError(401, 'Plaid webhook signature was rejected.');
  }

  const expected = payload.request_body_sha256;
  if (typeof expected !== 'string') {
    throw new HttpError(401, 'Plaid webhook body did not match its signature.');
  }
  const bodies = Array.isArray(rawBody) ? rawBody : [rawBody];
  const matched = bodies.some((body) => sameHash(expected, createHash('sha256').update(body).digest('hex')));
  if (!matched) throw new HttpError(401, 'Plaid webhook body did not match its signature.');
}
