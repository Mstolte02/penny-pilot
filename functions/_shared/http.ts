import type { Request, Response } from 'express';
import jwt from 'jsonwebtoken';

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

export function requireUser(req: Request): Caller {
  const header = req.headers.authorization;
  const token = header?.startsWith('Bearer ') ? header.slice(7) : null;
  if (!token) throw new Error('Sign in before connecting a bank.');
  const secret = JSON.parse(process.env.NHOST_JWT_SECRET || '{}') as { key?: string };
  if (!secret.key) throw new Error('NHOST_JWT_SECRET is not configured.');
  const decoded = jwt.verify(token, secret.key) as jwt.JwtPayload;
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
