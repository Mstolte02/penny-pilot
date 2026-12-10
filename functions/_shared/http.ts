import type { Request, Response } from 'express';
import jwt, { type Algorithm } from 'jsonwebtoken';

export type Caller = { id: string; email?: string };

/**
 * Browser origins that may call Functions and read the response.
 * Native apps omit Origin; those requests are allowed and get no CORS header.
 * Any localhost / 127.0.0.1 port is local dev (Expo's web port is not fixed).
 */
export const WEB_ORIGINS = [
  'https://penny-pilot.net',
  'http://localhost:8081',
  'http://127.0.0.1:8081',
] as const;

const ALLOW_HEADERS = 'authorization, content-type';
const ALLOW_METHODS = 'POST, OPTIONS';

export class HttpError extends Error {
  readonly status: number;
  /** When false, callers must not send `message` to the client. */
  readonly expose: boolean;

  constructor(status: number, message: string, expose = status < 500) {
    super(message);
    this.name = 'HttpError';
    this.status = status;
    this.expose = expose;
  }
}

export function isAllowedOrigin(origin: string): boolean {
  if ((WEB_ORIGINS as readonly string[]).includes(origin)) return true;
  try {
    const url = new URL(origin);
    const local = url.hostname === 'localhost' || url.hostname === '127.0.0.1';
    return local && (url.protocol === 'http:' || url.protocol === 'https:');
  } catch {
    return false;
  }
}

function originOf(req: Request): string | undefined {
  const origin = req.headers.origin;
  return typeof origin === 'string' && origin.length > 0 ? origin : undefined;
}

export function applyCors(req: Request, res: Response) {
  res.setHeader('Vary', 'Origin');
  const origin = originOf(req);
  if (!origin || !isAllowedOrigin(origin)) return;
  res.setHeader('Access-Control-Allow-Origin', origin);
  res.setHeader('Access-Control-Allow-Headers', ALLOW_HEADERS);
  res.setHeader('Access-Control-Allow-Methods', ALLOW_METHODS);
}

/**
 * Finishes the response for a preflight or a browser origin that is not on the list.
 * Returns true when the handler must stop.
 */
export function guardRequest(req: Request, res: Response): boolean {
  const origin = originOf(req);
  if (req.method === 'OPTIONS') {
    if (origin && !isAllowedOrigin(origin)) {
      res.setHeader('Vary', 'Origin');
      res.status(403).send('');
      return true;
    }
    applyCors(req, res);
    res.status(204).send('');
    return true;
  }
  if (origin && !isAllowedOrigin(origin)) {
    res.setHeader('Vary', 'Origin');
    res.status(403).json({ error: 'Origin is not allowed.' });
    return true;
  }
  applyCors(req, res);
  return false;
}

export function json(res: Response, body: unknown, status = 200) {
  res.status(status).json(body);
}

/** Nhost injects NHOST_JWT_SECRET as JSON. RS256 puts the public PEM in `key`. */
export function jwtVerifyOptions(raw: string): { key: string; algorithms: Algorithm[] } {
  const secret = JSON.parse(raw) as { type?: string; key?: string };
  if (!secret.key) throw new Error('NHOST_JWT_SECRET is not configured.');
  const key = secret.key.replace(/\\n/g, '\n');
  const asymmetric = secret.type === 'RS256' || secret.type === 'RS384' || secret.type === 'RS512';
  return { key, algorithms: asymmetric ? [secret.type as Algorithm] : ['HS256'] };
}

export function requireUser(req: Request): Caller {
  const header = req.headers.authorization;
  const token = typeof header === 'string' && header.startsWith('Bearer ') ? header.slice(7) : null;
  if (!token) throw new HttpError(401, 'Sign in before connecting a bank.');

  let key: string;
  let algorithms: Algorithm[];
  try {
    ({ key, algorithms } = jwtVerifyOptions(process.env.NHOST_JWT_SECRET || '{}'));
  } catch (error) {
    console.error(error);
    throw new HttpError(500, 'Could not verify your session.');
  }

  try {
    const decoded = jwt.verify(token, key, { algorithms }) as jwt.JwtPayload;
    const claims = decoded['https://hasura.io/jwt/claims'] as Record<string, string> | undefined;
    const id = claims?.['x-hasura-user-id'] || (typeof decoded.sub === 'string' ? decoded.sub : '');
    if (!id) throw new HttpError(401, 'Sign in before connecting a bank.');
    const email = typeof decoded.email === 'string' ? decoded.email : undefined;
    return { id, email };
  } catch (error) {
    if (error instanceof HttpError) throw error;
    throw new HttpError(401, 'Sign in before connecting a bank.');
  }
}

export function fail(res: Response, error: unknown, fallback: string) {
  if (error instanceof HttpError) {
    if (!error.expose) console.error(error);
    json(res, { error: error.expose ? error.message : fallback }, error.status);
    return;
  }
  console.error(error);
  json(res, { error: fallback }, 500);
}
