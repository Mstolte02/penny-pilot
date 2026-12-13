/**
 * OAuth return URLs. These must match `nhost/nhost.toml` `[auth.redirections]`
 * exactly. Nhost rejects any other `redirectTo`.
 *
 * Do not build the native URL with `Linking.createURL`. In Expo SDK 56, a
 * development build sets `Constants.expoConfig.hostUri` to the Metro address,
 * and `createURL('auth/callback')` then returns a string Nhost will not allow:
 *
 *   pennypilot://192.168.1.20:8081auth/callback
 *
 * The path is glued to the port. A release build with no host URI happens to
 * produce `pennypilot://auth/callback`, which is the URL we always send.
 */

export const NATIVE_AUTH_REDIRECT = 'pennypilot://auth/callback';

export const ALLOWED_WEB_AUTH_ORIGINS = [
  'https://penny-pilot.net',
  'http://localhost:8081',
  'http://127.0.0.1:8081',
] as const;

export function authRedirectUrl(input: { os: string; origin?: string | null }) {
  if (input.os === 'web') {
    const origin = (input.origin || 'https://penny-pilot.net').replace(/\/$/, '');
    return `${origin}/auth/callback`;
  }
  return NATIVE_AUTH_REDIRECT;
}

export function isAllowedAuthRedirect(url: string) {
  if (url === NATIVE_AUTH_REDIRECT) return true;
  const match = /^(https?:\/\/[^/]+)(\/[^?#]*)/.exec(url);
  if (!match) return false;
  const [, origin, path] = match;
  return path === '/auth/callback' && (ALLOWED_WEB_AUTH_ORIGINS as readonly string[]).includes(origin);
}

/** Read `code` and provider errors from a custom-scheme or https callback. */
export function readAuthRedirect(url: string) {
  const query = url.includes('?') ? url.slice(url.indexOf('?') + 1).split('#')[0] : '';
  const params = queryParams(query);
  const error =
    params.get('errorDescription') || params.get('error_description') || params.get('error');
  return { code: params.get('code'), error };
}

/**
 * Hermes URLSearchParams is not the failure we hit today, but a missing global throws
 * the same "Property doesn't exist" error as `crypto`. Parse the query by hand if it does.
 */
function queryParams(query: string): { get(name: string): string | null } {
  try {
    if (typeof URLSearchParams === 'function') return new URLSearchParams(query);
  } catch {
    // Fall through to the manual parser.
  }
  return { get: (name) => manualQueryParam(query, name) };
}

function manualQueryParam(query: string, name: string): string | null {
  if (!query) return null;
  for (const part of query.split('&')) {
    if (!part) continue;
    const separator = part.indexOf('=');
    const rawKey = separator === -1 ? part : part.slice(0, separator);
    const rawValue = separator === -1 ? '' : part.slice(separator + 1);
    let key: string;
    try {
      key = decodeURIComponent(rawKey.replace(/\+/g, ' '));
    } catch {
      continue;
    }
    if (key !== name) continue;
    try {
      return decodeURIComponent(rawValue.replace(/\+/g, ' '));
    } catch {
      return rawValue;
    }
  }
  return null;
}
