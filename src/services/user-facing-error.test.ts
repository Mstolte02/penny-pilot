import { OFFLINE_MESSAGE, userFacingError, userFacingMessage } from '@/services/user-facing-error';

describe('user-facing network errors', () => {
  test('a hostname failure does not show the raw fetch text', () => {
    const thrown = new TypeError(
      'fetch failed: A server with the specified hostname could not be found'
    );
    expect(userFacingError(thrown, 'Sign-in failed.')).toBe(OFFLINE_MESSAGE);
    expect(userFacingMessage('Network request failed', 'Sign-in failed.')).toBe(OFFLINE_MESSAGE);
    expect(userFacingError(thrown, 'Sign-in failed.')).not.toMatch(/fetch failed/i);
  });

  test('a Nhost redirect rejection names what to allow, and other errors stay specific', () => {
    expect(userFacingMessage('redirectTo-not-allowed', 'Sign-in failed.')).toMatch(
      /pennypilot:\/\/auth\/callback/
    );
    expect(userFacingError(new Error('Could not create Plaid Link token.'), 'fallback')).toBe(
      'Could not create Plaid Link token.'
    );
    expect(userFacingError({ body: { error: 'invalid-request', message: 'Try again.' } }, 'fallback')).toBe(
      'Try again.'
    );
  });
});
