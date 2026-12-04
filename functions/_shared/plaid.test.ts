import { jwtVerifyOptions } from './http';
import { encryptAccessToken, decryptAccessToken, shouldYield, accountKind } from './plaid';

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

describe('account kinds', () => {
  test('maps Plaid account types', () => {
    expect(accountKind('depository', 'savings')).toBe('savings');
    expect(accountKind('depository', 'checking')).toBe('checking');
    expect(accountKind('credit')).toBe('credit');
    expect(accountKind('loan')).toBe('loan');
    expect(accountKind('brokerage')).toBe('other');
  });
});
