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

/** A gateway HTML page, or a host's plain-text 404, is not a sentence we can show. */
export function isNonJsonErrorText(value: string) {
  if (/<!doctype\s+html|<\s*html[\s>]|<\s*body[\s>]|<\s*head[\s>]|<\s*title[\s>]|<\s*center[\s>]/i.test(value)) {
    return true;
  }
  const compact = value.replace(/\s+/g, ' ').trim();
  if (/^the page could not be found\b/i.test(compact)) return true;
  if (/^(error\s+)?\d{3}\s+not found$/i.test(compact)) return true;
  return false;
}

function messageFromJsonBody(body: object) {
  const record = body as { error?: unknown; message?: unknown };
  if (typeof record.message === 'string' && record.message.trim()) return record.message;
  if (typeof record.error === 'string' && record.error.trim()) return record.error;
  return '';
}

function rawMessage(error: unknown) {
  if (error && typeof error === 'object' && 'body' in error) {
    const body = (error as { body?: unknown }).body;
    // The Nhost SDK keeps a non-JSON body as a string (HTML or a host 404 page)
    // and copies that string onto Error.message. Never surface it.
    if (typeof body === 'string') return '';
    if (body && typeof body === 'object') {
      const fromBody = messageFromJsonBody(body);
      if (fromBody) return fromBody;
    }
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
  if (!message || isNonJsonErrorText(message)) return fallback;
  if (NETWORK_FAILURE.test(message)) return OFFLINE_MESSAGE;
  for (const known of KNOWN_FAILURES) {
    if (known.test.test(message)) return known.message;
  }
  return message;
}
