import { createHash, generateKeyPairSync } from 'node:crypto';

import jwt from 'jsonwebtoken';

import { HttpError } from './http';
import { recurringWebhook, verifyPlaidWebhookToken, webhookRequestsSync } from './plaid-webhook';

describe('Plaid webhook routing', () => {
  test('syncs when Plaid says more transactions or recurring bills are ready', () => {
    expect(
      webhookRequestsSync({
        webhook_type: 'TRANSACTIONS',
        webhook_code: 'SYNC_UPDATES_AVAILABLE',
        item_id: 'item-1',
      })
    ).toBe(true);
    expect(
      webhookRequestsSync({ webhook_type: 'TRANSACTIONS', webhook_code: 'HISTORICAL_UPDATE', item_id: 'item-1' })
    ).toBe(true);
    expect(recurringWebhook({ webhook_code: 'RECURRING_TRANSACTIONS_UPDATE' })).toBe(true);
    expect(webhookRequestsSync({ webhook_type: 'ITEM', webhook_code: 'ERROR', item_id: 'item-1' })).toBe(false);
    expect(
      webhookRequestsSync({ webhook_type: 'TRANSACTIONS', webhook_code: 'SYNC_UPDATES_AVAILABLE' })
    ).toBe(false);
  });
});

describe('Plaid webhook signature', () => {
  const { privateKey, publicKey } = generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
  const jwk = publicKey.export({ format: 'jwk' }) as JsonWebKey;

  function sign(body: string, hash = createHash('sha256').update(body).digest('hex')) {
    return jwt.sign({ request_body_sha256: hash }, privateKey, {
      algorithm: 'ES256',
      keyid: 'test-kid',
    });
  }

  test('accepts a fresh signature over the raw body', async () => {
    const body = JSON.stringify({
      webhook_type: 'TRANSACTIONS',
      webhook_code: 'SYNC_UPDATES_AVAILABLE',
      item_id: 'item-1',
    });
    await expect(verifyPlaidWebhookToken(sign(body), body, async () => jwk)).resolves.toBeUndefined();
  });

  test('rejects a body that does not match the signed hash', async () => {
    const body = '{"webhook_type":"TRANSACTIONS","webhook_code":"SYNC_UPDATES_AVAILABLE","item_id":"item-1"}';
    const token = sign(body, 'a'.repeat(64));
    await expect(verifyPlaidWebhookToken(token, body, async () => jwk)).rejects.toBeInstanceOf(HttpError);
  });
});
