import { createHash, createPublicKey, timingSafeEqual } from 'node:crypto';

import jwt from 'jsonwebtoken';

import { HttpError } from './http';

const SYNC_CODES = new Set([
  'SYNC_UPDATES_AVAILABLE',
  'INITIAL_UPDATE',
  'HISTORICAL_UPDATE',
  'DEFAULT_UPDATE',
  'RECURRING_TRANSACTIONS_UPDATE',
]);

export type PlaidWebhookBody = {
  webhook_type?: string;
  webhook_code?: string;
  item_id?: string;
};

/** Transactions webhooks that mean "call /transactions/sync again". Others are acknowledged and ignored. */
export function webhookRequestsSync(body: PlaidWebhookBody) {
  return body.webhook_type === 'TRANSACTIONS' && Boolean(body.item_id) && SYNC_CODES.has(body.webhook_code ?? '');
}

export function recurringWebhook(body: PlaidWebhookBody) {
  return body.webhook_code === 'RECURRING_TRANSACTIONS_UPDATE';
}

type Jwk = JsonWebKey & { kid?: string };

/**
 * Confirms Plaid signed this exact body. The JWT is ES256, five minutes old at most,
 * and its `request_body_sha256` must match the raw request bytes.
 */
export async function verifyPlaidWebhookToken(
  token: string,
  rawBody: string,
  fetchKey: (kid: string) => Promise<Jwk>
) {
  const decoded = jwt.decode(token, { complete: true });
  const kid = decoded && typeof decoded === 'object' ? decoded.header.kid : undefined;
  if (!kid) throw new HttpError(401, 'Plaid webhook is missing a key id.');

  let pem: string;
  try {
    const jwk = await fetchKey(kid);
    pem = createPublicKey({ key: jwk, format: 'jwk' }).export({ type: 'spki', format: 'pem' }).toString();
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
  const actual = createHash('sha256').update(rawBody).digest('hex');
  if (typeof expected !== 'string' || expected.length !== actual.length) {
    throw new HttpError(401, 'Plaid webhook body did not match its signature.');
  }
  const expectedBuf = Buffer.from(expected);
  const actualBuf = Buffer.from(actual);
  if (!timingSafeEqual(expectedBuf, actualBuf)) {
    throw new HttpError(401, 'Plaid webhook body did not match its signature.');
  }
}
