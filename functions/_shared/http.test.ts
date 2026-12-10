import type { Request, Response } from 'express';
import jwt from 'jsonwebtoken';

import { fail, guardRequest, HttpError, isAllowedOrigin, requireUser } from './http';

function mockReq(method: string, headers: Record<string, string> = {}): Request {
  return { method, headers } as Request;
}

function mockRes() {
  const headers = new Map<string, string>();
  return {
    headers,
    statusCode: 200,
    body: undefined as unknown,
    setHeader(name: string, value: string) {
      headers.set(name.toLowerCase(), String(value));
      return this;
    },
    status(code: number) {
      this.statusCode = code;
      return this;
    },
    json(payload: unknown) {
      this.body = payload;
      return this;
    },
    send(payload: unknown) {
      this.body = payload;
      return this;
    },
  };
}

describe('function CORS', () => {
  test('allows a native request that sends no Origin', () => {
    const res = mockRes();
    expect(guardRequest(mockReq('POST'), res as unknown as Response)).toBe(false);
    expect(res.headers.get('access-control-allow-origin')).toBeUndefined();
    expect(res.statusCode).toBe(200);
  });

  test('echoes an allowlisted web origin and never *', () => {
    const res = mockRes();
    expect(guardRequest(mockReq('POST', { origin: 'https://penny-pilot.net' }), res as unknown as Response)).toBe(
      false
    );
    expect(res.headers.get('access-control-allow-origin')).toBe('https://penny-pilot.net');
    expect(res.headers.get('access-control-allow-origin')).not.toBe('*');
    expect(res.headers.get('vary')).toBe('Origin');
  });

  test('allows localhost on whichever port Expo picked', () => {
    expect(isAllowedOrigin('http://localhost:8081')).toBe(true);
    expect(isAllowedOrigin('http://127.0.0.1:19006')).toBe(true);
    expect(isAllowedOrigin('https://localhost.evil.com')).toBe(false);
    expect(isAllowedOrigin('https://penny-pilot.net.evil.com')).toBe(false);
  });

  test('rejects a browser origin that is not on the list', () => {
    const res = mockRes();
    expect(guardRequest(mockReq('POST', { origin: 'https://evil.example' }), res as unknown as Response)).toBe(true);
    expect(res.statusCode).toBe(403);
    expect(res.body).toEqual({ error: 'Origin is not allowed.' });
    expect(res.headers.get('access-control-allow-origin')).toBeUndefined();
  });

  test('answers an allowlisted preflight with 204 and a missing Origin with 204', () => {
    const allowed = mockRes();
    expect(guardRequest(mockReq('OPTIONS', { origin: 'http://localhost:8081' }), allowed as unknown as Response)).toBe(
      true
    );
    expect(allowed.statusCode).toBe(204);
    expect(allowed.headers.get('access-control-allow-headers')).toContain('authorization');
    expect(allowed.headers.get('access-control-allow-methods')).toContain('POST');

    const native = mockRes();
    expect(guardRequest(mockReq('OPTIONS'), native as unknown as Response)).toBe(true);
    expect(native.statusCode).toBe(204);
    expect(native.headers.get('access-control-allow-origin')).toBeUndefined();
  });

  test('rejects a preflight from an unknown origin', () => {
    const res = mockRes();
    expect(guardRequest(mockReq('OPTIONS', { origin: 'https://*.vercel.app' }), res as unknown as Response)).toBe(true);
    expect(res.statusCode).toBe(403);
    expect(res.headers.get('access-control-allow-origin')).toBeUndefined();
  });
});

describe('function error responses', () => {
  beforeEach(() => {
    jest.spyOn(console, 'error').mockImplementation(() => undefined);
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  test('returns the status on a client error and hides an internal error', () => {
    const client = mockRes();
    fail(client as unknown as Response, new HttpError(401, 'Sign in before connecting a bank.'), 'fallback');
    expect(client.statusCode).toBe(401);
    expect(client.body).toEqual({ error: 'Sign in before connecting a bank.' });

    const bad = mockRes();
    fail(bad as unknown as Response, new HttpError(400, 'Missing Plaid public token.'), 'fallback');
    expect(bad.statusCode).toBe(400);
    expect(bad.body).toEqual({ error: 'Missing Plaid public token.' });

    const forbidden = mockRes();
    fail(forbidden as unknown as Response, new HttpError(403, 'Origin is not allowed.'), 'fallback');
    expect(forbidden.statusCode).toBe(403);

    const leaked = mockRes();
    fail(
      leaked as unknown as Response,
      new Error('duplicate key value violates unique constraint "plaid_items_access_token_ciphertext"'),
      'Could not sync Plaid transactions.'
    );
    expect(leaked.statusCode).toBe(500);
    expect(leaked.body).toEqual({ error: 'Could not sync Plaid transactions.' });
    expect(JSON.stringify(leaked.body)).not.toContain('access_token');
  });

  test('a 500 HttpError stays generic unless the message was written for the client', () => {
    const hidden = mockRes();
    fail(hidden as unknown as Response, new HttpError(500, 'NHOST_JWT_SECRET is not configured.'), 'Could not delete your account.');
    expect(hidden.statusCode).toBe(500);
    expect(hidden.body).toEqual({ error: 'Could not delete your account.' });

    const shown = mockRes();
    fail(
      shown as unknown as Response,
      new HttpError(500, 'Could not disconnect Chase just now, so nothing was deleted. Try again in a minute.', true),
      'Could not delete your account.'
    );
    expect(shown.body).toEqual({
      error: 'Could not disconnect Chase just now, so nothing was deleted. Try again in a minute.',
    });
  });

  test('missing and invalid sessions are 401 and do not echo the verifier error', () => {
    expect(() => requireUser(mockReq('POST'))).toThrow(HttpError);
    try {
      requireUser(mockReq('POST'));
    } catch (error) {
      expect(error).toBeInstanceOf(HttpError);
      expect((error as HttpError).status).toBe(401);
    }

    process.env.NHOST_JWT_SECRET = JSON.stringify({ type: 'HS256', key: 'test-secret-test-secret' });
    try {
      requireUser(mockReq('POST', { authorization: 'Bearer not-a-jwt' }));
      throw new Error('expected a 401');
    } catch (error) {
      expect(error).toBeInstanceOf(HttpError);
      expect((error as HttpError).status).toBe(401);
      expect((error as HttpError).message).toBe('Sign in before connecting a bank.');
      expect((error as HttpError).message).not.toMatch(/jwt|signature|secret/i);
    }
  });

  test('accepts a session token for the Hasura user id', () => {
    const key = 'test-secret-test-secret';
    process.env.NHOST_JWT_SECRET = JSON.stringify({ type: 'HS256', key });
    const token = jwt.sign(
      {
        sub: 'user-1',
        email: 'penny@example.com',
        'https://hasura.io/jwt/claims': { 'x-hasura-user-id': 'user-1' },
      },
      key
    );
    expect(requireUser(mockReq('POST', { authorization: `Bearer ${token}` }))).toEqual({
      id: 'user-1',
      email: 'penny@example.com',
    });
  });
});
