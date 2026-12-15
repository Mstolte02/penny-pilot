import { webcrypto } from 'node:crypto';

const plaidBaseUrls = {
  sandbox: 'https://sandbox.plaid.com',
  production: 'https://production.plaid.com',
} as const;

type PlaidEnv = keyof typeof plaidBaseUrls;

/**
 * Cursor for an extra link whose token we kept because /item/remove failed.
 * Sync tries to revoke these and never imports their transactions.
 */
export const PENDING_REMOVAL_CURSOR = 'pending-removal';

/**
 * Nhost Functions on this plan stop a request at 10 seconds (no override in nhost.toml).
 * Paging stops at 5 seconds so the pulled rows can still be written to the
 * database before the limit.
 */
export const PAGE_TIME_BUDGET_MS = 5000;

/** Rows per /transactions/sync page. 500 is Plaid's maximum; fewer pages fit the time limit. */
export const SYNC_PAGE_SIZE = 500;

/**
 * Longest history Plaid will attach to a new Item (`transactions.days_requested`).
 * Plaid only honors this when the Item is created. Update mode and later syncs cannot extend it.
 */
export const DAYS_REQUESTED = 730;

/** Plaid's transactions sync status once the full requested history is ready to page through. */
export function historyReadyFromStatus(status: string | null | undefined) {
  if (!status) return true;
  return status === 'HISTORICAL_UPDATE_COMPLETE';
}

/** Products and history window for a brand-new Item. Omitted in update mode, which keeps the original window. */
export function newItemTransactionFields(products: string[]) {
  return { products, transactions: { days_requested: DAYS_REQUESTED } };
}

/** Link-token and item webhook field. Empty when the Nhost secret is not set yet. */
export function webhookField(url: string | undefined | null): { webhook: string } | Record<string, never> {
  const trimmed = typeof url === 'string' ? url.trim() : '';
  if (!trimmed) return {};
  return { webhook: trimmed };
}

export function shouldYield(startedAt: number, hasMore: boolean, now = Date.now()) {
  return hasMore && now - startedAt >= PAGE_TIME_BUDGET_MS;
}

function getPlaidEnv(): PlaidEnv {
  const value = (process.env.PLAID_ENV ?? 'sandbox').trim().toLowerCase();
  if (value === 'production' || value === 'sandbox') return value;
  throw new Error(`PLAID_ENV must be "sandbox" or "production", not "${value}".`);
}

export class PlaidError extends Error {
  constructor(
    message: string,
    readonly code: string | null,
    readonly type: string | null
  ) {
    super(message);
  }
}

export const RELOGIN_ERROR_CODES = new Set([
  'ITEM_LOGIN_REQUIRED',
  'PENDING_EXPIRATION',
  'PENDING_DISCONNECT',
  'ACCESS_NOT_GRANTED',
  'NO_ACCOUNTS',
  'INVALID_UPDATED_USERNAME',
]);

/** Plaid no longer knows this Item. Removing it again is a no-op; syncing it cannot work. */
export const ITEM_GONE_ERROR_CODES = new Set(['ITEM_NOT_FOUND', 'INVALID_ACCESS_TOKEN']);

export function plaidErrorCode(error: unknown): string | null {
  return error instanceof PlaidError ? error.code : null;
}

/** True when Plaid says the Item is already gone. */
export function isItemGone(error: unknown) {
  const code = plaidErrorCode(error);
  return code !== null && ITEM_GONE_ERROR_CODES.has(code);
}

function getPlaidCredentials() {
  const clientId = process.env.PLAID_CLIENT_ID;
  const secret = process.env.PLAID_SECRET;
  if (!clientId || !secret) throw new Error('Plaid secrets are not configured.');
  return { client_id: clientId, secret };
}

export async function plaidFetch<T>(path: string, body: Record<string, unknown>): Promise<T> {
  const env = getPlaidEnv();
  const response = await fetch(`${plaidBaseUrls[env]}${path}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ ...getPlaidCredentials(), ...body }),
  });
  const payload = (await response.json()) as {
    display_message?: string;
    error_message?: string;
    error_code?: string;
    error_type?: string;
  };
  if (!response.ok) {
    throw new PlaidError(
      payload.display_message ?? payload.error_message ?? 'Plaid request failed.',
      payload.error_code ?? null,
      payload.error_type ?? null
    );
  }
  return payload as T;
}

async function getTokenKey() {
  const rawKey = process.env.PLAID_TOKEN_ENCRYPTION_KEY;
  if (!rawKey) throw new Error('PLAID_TOKEN_ENCRYPTION_KEY is not configured.');
  return webcrypto.subtle.importKey('raw', Buffer.from(rawKey, 'base64'), 'AES-GCM', false, [
    'encrypt',
    'decrypt',
  ]);
}

export async function encryptAccessToken(accessToken: string) {
  const key = await getTokenKey();
  const iv = webcrypto.getRandomValues(new Uint8Array(12));
  const ciphertext = new Uint8Array(
    await webcrypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, new TextEncoder().encode(accessToken))
  );
  return `${Buffer.from(iv).toString('base64')}.${Buffer.from(ciphertext).toString('base64')}`;
}

export async function decryptAccessToken(value: string) {
  const [ivBase64, ciphertextBase64] = value.split('.');
  if (!ivBase64 || !ciphertextBase64) throw new Error('Stored Plaid token is not encrypted correctly.');
  const key = await getTokenKey();
  const plaintext = await webcrypto.subtle.decrypt(
    { name: 'AES-GCM', iv: Buffer.from(ivBase64, 'base64') },
    key,
    Buffer.from(ciphertextBase64, 'base64')
  );
  return new TextDecoder().decode(plaintext);
}

export async function removeAccessToken(accessToken: string) {
  for (let attempt = 1; ; attempt += 1) {
    try {
      await plaidFetch('/item/remove', { access_token: accessToken });
      return;
    } catch (error) {
      if (error instanceof PlaidError && error.code && ITEM_GONE_ERROR_CODES.has(error.code)) return;
      if (attempt >= 2) throw error;
    }
  }
}

export async function removePlaidItem(accessTokenCiphertext: string) {
  await removeAccessToken(await decryptAccessToken(accessTokenCiphertext));
}

export function accountKind(type?: string, subtype?: string) {
  if (type === 'depository' && subtype === 'savings') return 'savings';
  if (type === 'depository') return 'checking';
  if (type === 'credit') return 'credit';
  if (type === 'loan') return 'loan';
  if (type === 'investment') return 'investment';
  return 'other';
}

export function normalizeMerchant(value: string) {
  return value.trim().toLowerCase().replace(/\s+/g, ' ');
}
