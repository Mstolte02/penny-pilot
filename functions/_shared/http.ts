import type { Request, Response } from 'express';
import jwt, { type Algorithm } from 'jsonwebtoken';

export type Caller = { id: string; email?: string };

export function handleOptions(req: Request, res: Response) {
  if (req.method !== 'OPTIONS') return false;
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Headers', 'authorization, content-type');
  res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
  res.status(204).send('');
  return true;
}

export function json(res: Response, body: unknown, status = 200) {
  res.setHeader('Access-Control-Allow-Origin', '*');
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
  const token = header?.startsWith('Bearer ') ? header.slice(7) : null;
  if (!token) throw new Error('Sign in before connecting a bank.');
  const { key, algorithms } = jwtVerifyOptions(process.env.NHOST_JWT_SECRET || '{}');
  const decoded = jwt.verify(token, key, { algorithms }) as jwt.JwtPayload;
  const claims = decoded['https://hasura.io/jwt/claims'] as Record<string, string> | undefined;
  const id = claims?.['x-hasura-user-id'] || (typeof decoded.sub === 'string' ? decoded.sub : '');
  if (!id) throw new Error('Sign in before connecting a bank.');
  const email = typeof decoded.email === 'string' ? decoded.email : undefined;
  return { id, email };
}

export function fail(res: Response, error: unknown, fallback: string) {
  const message = error instanceof Error ? error.message : fallback;
  json(res, { error: message }, 400);
}
