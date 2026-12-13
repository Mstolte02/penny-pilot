const NETWORK_FAILURE =
  /fetch failed|failed to fetch|network request failed|hostname could not be found|could not connect to the server|internet connection appears to be offline|network connection was lost|\bENOTFOUND\b|\bEAI_AGAIN\b|getaddrinfo|\bECONNREFUSED\b|\bETIMEDOUT\b|network error|the request timed out/i;

export const OFFLINE_MESSAGE =
  "Penny couldn't reach the server. Check your connection and try again.";

const KNOWN_FAILURES: { test: RegExp; message: string }[] = [
  {
    test: /redirectto-not-allowed|redirect url not allowed/i,
    message:
      "Sign-in couldn't return to this app. In Nhost, allow pennypilot://auth/callback and this site's /auth/callback.",
  },
];

function rawMessage(error: unknown) {
  if (error && typeof error === 'object' && 'body' in error) {
    const body = (error as { body?: { error?: unknown; message?: unknown } }).body;
    if (typeof body?.message === 'string' && body.message.trim()) return body.message;
    if (typeof body?.error === 'string' && body.error.trim()) return body.error;
  }
  if (error instanceof Error && error.message.trim()) return error.message;
  if (typeof error === 'string') return error;
  return '';
}

/** Turn a thrown error into a sentence safe to show. Network failures never stay raw. */
export function userFacingError(error: unknown, fallback: string) {
  return userFacingMessage(rawMessage(error), fallback);
}

export function userFacingMessage(raw: string | null | undefined, fallback: string) {
  const message = (raw ?? '').trim();
  if (!message) return fallback;
  if (NETWORK_FAILURE.test(message)) return OFFLINE_MESSAGE;
  for (const known of KNOWN_FAILURES) {
    if (known.test.test(message)) return known.message;
  }
  return message;
}
