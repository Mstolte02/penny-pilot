import { OFFLINE_MESSAGE, userFacingError, userFacingMessage } from '@/services/user-facing-error';

/** Body Nhost's nginx returns for `.../v1plaid-create-link-token`. */
const NGINX_404 = `<html>
<head><title>404 Not Found</title></head>
<body>
<center><h1>404 Not Found</h1></center>
<hr><center>nginx</center>
</body>
</html>`;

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

  test('a non-JSON 404 page stays the fallback, and a JSON error still shows', () => {
    const fallback = "Couldn't open Plaid Link.";
    const nginxError = { status: 404, body: NGINX_404, message: NGINX_404 };
    expect(userFacingError(nginxError, fallback)).toBe(fallback);
    expect(userFacingError(nginxError, fallback)).not.toMatch(/<html|nginx|404 Not Found/i);
    expect(userFacingMessage(NGINX_404, fallback)).toBe(fallback);
    expect(userFacingMessage('error 404 not found', fallback)).toBe(fallback);
    expect(
      userFacingError(
        {
          status: 404,
          body: 'The page could not be found\n\nNOT_FOUND',
          message: 'The page could not be found\n\nNOT_FOUND',
        },
        fallback
      )
    ).toBe(fallback);
    expect(userFacingError(new Error(NGINX_404), fallback)).toBe(fallback);
    expect(userFacingError({ body: { error: 'Sign in before connecting a bank.' } }, fallback)).toBe(
      'Sign in before connecting a bank.'
    );
  });
});
