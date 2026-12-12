import { createRemoteJWKSet, jwtVerify, type JWTPayload } from 'jose';
import { GameError } from '@monster/shared';
import type { Env } from './env.ts';

export interface AuthUser { id: string; isAnonymous: boolean; email: string | null; exp: number }

let jwks: ReturnType<typeof createRemoteJWKSet> | null = null;
let jwksUrl = '';

export async function verifyToken(token: string, env: Env): Promise<AuthUser> {
  let payload: JWTPayload;
  try {
    if (env.SUPABASE_JWT_SECRET) {
      ({ payload } = await jwtVerify(token, new TextEncoder().encode(env.SUPABASE_JWT_SECRET), { algorithms: ['HS256'] }));
    } else {
      const url = `${env.SUPABASE_URL}/auth/v1/.well-known/jwks.json`;
      if (!jwks || jwksUrl !== url) { jwks = createRemoteJWKSet(new URL(url)); jwksUrl = url; }
      ({ payload } = await jwtVerify(token, jwks));
    }
  } catch {
    throw new GameError('AUTH_INVALID');
  }
  if (payload.role !== 'authenticated' || typeof payload.sub !== 'string') throw new GameError('AUTH_INVALID');
  return { id: payload.sub, isAnonymous: payload.is_anonymous === true, email: typeof payload.email === 'string' && payload.email ? payload.email : null, exp: payload.exp ?? 0 };
}

export async function requireUser(req: Request, env: Env): Promise<AuthUser> {
  const h = req.headers.get('authorization');
  if (!h || !h.startsWith('Bearer ')) throw new GameError('AUTH_REQUIRED');
  return verifyToken(h.slice(7), env);
}

// ---- short-lived WebSocket tickets (browsers cannot set headers on WebSocket) ----
async function hmac(secret: string, data: string): Promise<string> {
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const sig = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(data));
  return btoa(String.fromCharCode(...new Uint8Array(sig))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export interface Ticket { uid: string; cid: string | null; purpose: 'room' | 'hub'; exp: number; sid: string }

export async function issueTicket(t: Omit<Ticket, 'exp'>, env: Env, ttlSec = 60): Promise<string> {
  const body = btoa(JSON.stringify({ ...t, exp: Math.floor(Date.now() / 1000) + ttlSec })).replace(/=+$/, '');
  return `${body}.${await hmac(env.TICKET_SECRET, body)}`;
}

export async function readTicket(raw: string | null, env: Env, purpose: Ticket['purpose']): Promise<Ticket> {
  if (!raw) throw new GameError('AUTH_REQUIRED');
  const [body, sig] = raw.split('.');
  if (!body || !sig || (await hmac(env.TICKET_SECRET, body)) !== sig) throw new GameError('AUTH_INVALID');
  let t: Ticket;
  try { t = JSON.parse(atob(body)); } catch { throw new GameError('AUTH_INVALID'); }
  if (t.purpose !== purpose || t.exp < Date.now() / 1000) throw new GameError('AUTH_INVALID');
  return t;
}
