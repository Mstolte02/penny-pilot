import { authRedirectUrl, isAllowedAuthRedirect, readAuthRedirect } from '@/services/oauth-redirect';

describe('Nhost OAuth redirect', () => {
  test('iOS and Android always return the allow-listed app scheme, not the Metro host', () => {
    expect(authRedirectUrl({ os: 'ios' })).toBe('pennypilot://auth/callback');
    expect(authRedirectUrl({ os: 'android' })).toBe('pennypilot://auth/callback');
    expect(isAllowedAuthRedirect(authRedirectUrl({ os: 'ios' }))).toBe(true);
    // What Linking.createURL produces on a dev build pointed at Metro.
    expect(isAllowedAuthRedirect('pennypilot://192.168.1.20:8081auth/callback')).toBe(false);
    expect(isAllowedAuthRedirect('pennypilot:///auth/callback')).toBe(false);
  });

  test('web uses this site origin plus /auth/callback', () => {
    expect(authRedirectUrl({ os: 'web', origin: 'https://penny-pilot.net' })).toBe(
      'https://penny-pilot.net/auth/callback'
    );
    expect(authRedirectUrl({ os: 'web', origin: 'http://localhost:8081/' })).toBe(
      'http://localhost:8081/auth/callback'
    );
    expect(isAllowedAuthRedirect('https://penny-pilot.net/auth/callback')).toBe(true);
    expect(isAllowedAuthRedirect('https://preview.vercel.app/auth/callback')).toBe(false);
  });

  test('reads the authorization code and the provider error from the return URL', () => {
    expect(readAuthRedirect('pennypilot://auth/callback?code=abc123')).toEqual({
      code: 'abc123',
      error: null,
    });
    expect(readAuthRedirect('pennypilot://auth/callback?code=abc%2B1#ignored')).toEqual({
      code: 'abc+1',
      error: null,
    });
    expect(
      readAuthRedirect('pennypilot://auth/callback?error=redirectTo-not-allowed&errorDescription=nope')
    ).toEqual({ code: null, error: 'nope' });
  });

  test('still reads the code when URLSearchParams throws', () => {
    const original = globalThis.URLSearchParams;
    globalThis.URLSearchParams = function BrokenURLSearchParams() {
      throw new Error('Property "URLSearchParams" doesn\'t exist');
    } as unknown as typeof URLSearchParams;
    try {
      expect(readAuthRedirect('pennypilot://auth/callback?code=abc%2B1&state=s')).toEqual({
        code: 'abc+1',
        error: null,
      });
      expect(
        readAuthRedirect('pennypilot://auth/callback?error=access_denied&error_description=nope')
      ).toEqual({ code: null, error: 'nope' });
    } finally {
      globalThis.URLSearchParams = original;
    }
  });
});
