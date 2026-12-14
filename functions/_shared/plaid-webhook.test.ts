import { createHash, generateKeyPairSync } from 'node:crypto';

import jwt from 'jsonwebtoken';

import { HttpError } from './http';
import {
  createKeyCache,
  keyIsExpired,
  planWebhook,
  signedBodyCandidates,
  verifyPlaidWebhookToken,
  wrongEnvironment,
  type PlaidJwk,
} from './plaid-webhook';

describe('Plaid webhook routing', () => {
  test('syncs only for SYNC_UPDATES_AVAILABLE and recurring updates', () => {
    expect(planWebhook({ webhook_type: 'TRANSACTIONS', webhook_code: 'SYNC_UPDATES_AVAILABLE', item_id: 'i1' })).toEqual({
      kind: 'sync',
      itemId: 'i1',
      forceRecurring: false,
    });
    expect(
      planWebhook({ webhook_type: 'TRANSACTIONS', webhook_code: 'RECURRING_TRANSACTIONS_UPDATE', item_id: 'i1' })
    ).toEqual({ kind: 'sync', itemId: 'i1', forceRecurring: true });
    for (const code of ['INITIAL_UPDATE', 'HISTORICAL_UPDATE', 'DEFAULT_UPDATE', 'TRANSACTIONS_REMOVED']) {
      expect(planWebhook({ webhook_type: 'TRANSACTIONS', webhook_code: code, item_id: 'i1' })).toEqual({ kind: 'ignore' });
    }
    expect(planWebhook({ webhook_type: 'TRANSACTIONS', webhook_code: 'SYNC_UPDATES_AVAILABLE' })).toEqual({
      kind: 'ignore',
    });
  });

  test('ITEM errors and expirations ask the person to reconnect, with the code', () => {
    expect(
      planWebhook({
        webhook_type: 'ITEM',
        webhook_code: 'ERROR',
        item_id: 'i1',
        error: { error_code: 'ITEM_LOGIN_REQUIRED' },
      })
    ).toEqual({ kind: 'status', itemId: 'i1', status: 'needs-reconnect', errorCode: 'ITEM_LOGIN_REQUIRED' });
    for (const code of ['PENDING_EXPIRATION', 'PENDING_DISCONNECT', 'USER_PERMISSION_REVOKED', 'USER_ACCOUNT_REVOKED']) {
      expect(planWebhook({ webhook_type: 'ITEM', webhook_code: code, item_id: 'i1' })).toEqual({
        kind: 'status',
        itemId: 'i1',
        status: 'needs-reconnect',
        errorCode: code,
      });
    }
    expect(planWebhook({ webhook_type: 'ITEM', webhook_code: 'LOGIN_REPAIRED', item_id: 'i1' })).toEqual({
      kind: 'status',
      itemId: 'i1',
      status: 'healthy',
      errorCode: null,
    });
    expect(planWebhook({ webhook_type: 'ITEM', webhook_code: 'NEW_ACCOUNTS_AVAILABLE', item_id: 'i1' })).toEqual({
      kind: 'new-accounts',
      itemId: 'i1',
    });
    expect(planWebhook({ webhook_type: 'ITEM', webhook_code: 'WEBHOOK_UPDATE_ACKNOWLEDGED', item_id: 'i1' })).toEqual({
      kind: 'ignore',
    });
  });

  test('a webhook for the other Plaid environment is ignored', () => {
    expect(wrongEnvironment({ environment: 'sandbox' }, 'production')).toBe(true);
    expect(wrongEnvironment({ environment: 'production' }, 'production')).toBe(false);
    expect(wrongEnvironment({ environment: 'sandbox' }, undefined)).toBe(false);
    expect(wrongEnvironment({}, 'production')).toBe(false);
  });
});

describe('Plaid webhook signature', () => {
  const { privateKey, publicKey } = generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
  const jwk = publicKey.export({ format: 'jwk' }) as PlaidJwk;

  function sign(body: string, hash = createHash('sha256').update(body).digest('hex')) {
    return jwt.sign({ request_body_sha256: hash }, privateKey, {
      algorithm: 'ES256',
      keyid: 'test-kid',
    });
  }

  const payload = { webhook_type: 'TRANSACTIONS', webhook_code: 'SYNC_UPDATES_AVAILABLE', item_id: 'item-1' };

  test('accepts a fresh signature over the raw body', async () => {
    const body = JSON.stringify(payload);
    await expect(verifyPlaidWebhookToken(sign(body), body, async () => jwk)).resolves.toBeUndefined();
  });

  test('rejects a body that does not match the signed hash', async () => {
    const body = JSON.stringify(payload);
    const token = sign(body, 'a'.repeat(64));
    await expect(verifyPlaidWebhookToken(token, body, async () => jwk)).rejects.toBeInstanceOf(HttpError);
  });

  test('uses only the raw body when Nhost provides it', async () => {
    const pretty = JSON.stringify(payload, null, 2);
    expect(signedBodyCandidates(pretty, payload)).toEqual([pretty]);
    expect(signedBodyCandidates(Buffer.from(pretty), payload)).toEqual([pretty]);
    // A raw body that differs from what Plaid signed is not rescued by re-serializing.
    const compactToken = sign(JSON.stringify(payload));
    await expect(
      verifyPlaidWebhookToken(compactToken, signedBodyCandidates(pretty, payload), async () => jwk)
    ).rejects.toBeInstanceOf(HttpError);
  });

  test('without a raw body, a pretty-printed or compact Plaid body still verifies', async () => {
    const candidates = signedBodyCandidates(undefined, payload);
    await expect(
      verifyPlaidWebhookToken(sign(JSON.stringify(payload, null, 2)), candidates, async () => jwk)
    ).resolves.toBeUndefined();
    await expect(verifyPlaidWebhookToken(sign(JSON.stringify(payload)), candidates, async () => jwk)).resolves.toBeUndefined();
  });

  test('refuses a key Plaid has expired', async () => {
    const body = JSON.stringify(payload);
    const expired = { ...jwk, expired_at: Math.floor(Date.now() / 1000) - 60 };
    await expect(verifyPlaidWebhookToken(sign(body), body, async () => expired)).rejects.toBeInstanceOf(HttpError);
  });
});

describe('webhook key cache', () => {
  test('reuses a key for a day, then fetches it again', async () => {
    let now = 1_000_000;
    const fetchKey = jest.fn(async () => ({ kty: 'EC', expired_at: null }) as PlaidJwk);
    const getKey = createKeyCache(fetchKey, 24 * 60 * 60 * 1000, () => now);
    await getKey('k1');
    await getKey('k1');
    expect(fetchKey).toHaveBeenCalledTimes(1);
    now += 24 * 60 * 60 * 1000;
    await getKey('k1');
    expect(fetchKey).toHaveBeenCalledTimes(2);
  });

  test('drops a cached key once its expired_at passes', async () => {
    let now = 1_000_000_000;
    const fetchKey = jest
      .fn<Promise<PlaidJwk>, [string]>()
      .mockResolvedValueOnce({ kty: 'EC', expired_at: now / 1000 + 10 })
      .mockResolvedValueOnce({ kty: 'EC', expired_at: null });
    const getKey = createKeyCache(fetchKey, 24 * 60 * 60 * 1000, () => now);
    await getKey('k1');
    now += 20_000;
    await expect(getKey('k1')).resolves.toEqual({ kty: 'EC', expired_at: null });
    expect(fetchKey).toHaveBeenCalledTimes(2);
  });

  test('keyIsExpired reads Unix seconds', () => {
    expect(keyIsExpired({ expired_at: null })).toBe(false);
    expect(keyIsExpired({ expired_at: 100 }, 100_000)).toBe(true);
    expect(keyIsExpired({ expired_at: 200 }, 100_000)).toBe(false);
  });
});
