import { rewrites } from '../vercel.json';
import { ALLOWED_WEB_AUTH_ORIGINS, authRedirectUrl } from '../src/services/oauth-redirect';

test('fresh web navigation reaches the Expo HTML for sign-in and the OAuth return', () => {
  const callback = new URL(authRedirectUrl({ os: 'web', origin: ALLOWED_WEB_AUTH_ORIGINS[0] }));
  for (const source of ['/setup', '/auth', callback.pathname]) {
    expect(rewrites).toContainEqual({ source, destination: source + '.html' });
  }
  for (const path of ['/privacy', '/plaid/oauth']) {
    expect(rewrites.some(rule => rule.source === path)).toBe(false);
  }
});
