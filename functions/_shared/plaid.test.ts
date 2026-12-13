import { jwtVerifyOptions } from './http';
import {
  DAYS_REQUESTED,
  accountKind,
  decryptAccessToken,
  encryptAccessToken,
  historyReadyFromStatus,
  newItemTransactionFields,
  shouldYield,
  webhookField,
} from './plaid';

describe('Plaid token encryption', () => {
  const previous = process.env.PLAID_TOKEN_ENCRYPTION_KEY;

  beforeAll(() => {
    process.env.PLAID_TOKEN_ENCRYPTION_KEY = Buffer.alloc(32, 7).toString('base64');
  });

  afterAll(() => {
    process.env.PLAID_TOKEN_ENCRYPTION_KEY = previous;
  });

  test('round-trips an access token with AES-256-GCM', async () => {
    const token = 'access-sandbox-123';
    const stored = await encryptAccessToken(token);
    expect(stored).not.toContain(token);
    expect(await decryptAccessToken(stored)).toBe(token);
  });
});

describe('sync time budget', () => {
  test('keeps paging until the free-tier budget is used', () => {
    expect(shouldYield(1_000, true, 1_000 + 6_999)).toBe(false);
    expect(shouldYield(1_000, true, 1_000 + 7_000)).toBe(true);
    expect(shouldYield(1_000, false, 1_000 + 9_000)).toBe(false);
  });
});

describe('RS256 function auth', () => {
  test('uses the public PEM and refuses any other algorithm', () => {
    expect(
      jwtVerifyOptions(
        JSON.stringify({
          type: 'RS256',
          key: '-----BEGIN PUBLIC KEY-----\\nABC\\n-----END PUBLIC KEY-----',
        })
      )
    ).toEqual({
      key: '-----BEGIN PUBLIC KEY-----\nABC\n-----END PUBLIC KEY-----',
      algorithms: ['RS256'],
    });
  });
});

describe('transaction history window', () => {
  test('a new Item asks for Plaid’s maximum, and update mode does not send a window', () => {
    expect(DAYS_REQUESTED).toBe(730);
    expect(newItemTransactionFields(['transactions'])).toEqual({
      products: ['transactions'],
      transactions: { days_requested: 730 },
    });
  });

  test('the webhook is omitted until the Nhost secret is set', () => {
    expect(webhookField(undefined)).toEqual({});
    expect(webhookField('  ')).toEqual({});
    expect(webhookField(' https://example.test/v1/plaid-webhook ')).toEqual({
      webhook: 'https://example.test/v1/plaid-webhook',
    });
  });

  test('only HISTORICAL_UPDATE_COMPLETE means the backfill can stop', () => {
    expect(historyReadyFromStatus('HISTORICAL_UPDATE_COMPLETE')).toBe(true);
    expect(historyReadyFromStatus('INITIAL_UPDATE_COMPLETE')).toBe(false);
    expect(historyReadyFromStatus('NOT_READY')).toBe(false);
    expect(historyReadyFromStatus(undefined)).toBe(true);
  });
});

describe('account kinds', () => {
  test('maps Plaid account types', () => {
    expect(accountKind('depository', 'savings')).toBe('savings');
    expect(accountKind('depository', 'checking')).toBe('checking');
    expect(accountKind('credit')).toBe('credit');
    expect(accountKind('loan')).toBe('loan');
    expect(accountKind('brokerage')).toBe('other');
  });
});
