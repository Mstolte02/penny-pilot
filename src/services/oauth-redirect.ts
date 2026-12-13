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
  const params = new URLSearchParams(query);
  const error =
    params.get('errorDescription') || params.get('error_description') || params.get('error');
  return { code: params.get('code'), error };
}
