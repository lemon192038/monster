// Request context, routing helper, rate limiting and Durable Object helpers shared by route modules.
import { GameError } from '@monster/shared';
import type { Env } from './env.ts';
import { Db, q } from './db.ts';
import { requireUser, type AuthUser } from './auth.ts';
import { requireAccount, type AccountRow } from './repo.ts';

export interface Ctx {
  req: Request;
  env: Env;
  db: Db;
  rid: string;
  url: URL;
  params: Record<string, string>;
  user(): Promise<AuthUser>;
  account(): Promise<AccountRow>;
  body(): Promise<Record<string, unknown>>;
}

export type Handler = (c: Ctx) => Promise<unknown>;
export interface Route { method: string; parts: string[]; handler: Handler; raw?: boolean }

export class Router {
  routes: Route[] = [];
  add(method: string, path: string, handler: Handler, raw = false) {
    this.routes.push({ method, parts: path.split('/').filter(Boolean), handler, raw });
    return this;
  }
  match(method: string, pathname: string): { route: Route; params: Record<string, string> } | null | 'method' {
    const segs = pathname.split('/').filter(Boolean);
    let methodMismatch = false;
    for (const r of this.routes) {
      if (r.parts.length !== segs.length) continue;
      const params: Record<string, string> = {};
      let ok = true;
      for (let i = 0; i < segs.length; i++) {
        const p = r.parts[i]!;
        if (p.startsWith(':')) {
          try { params[p.slice(1)] = decodeURIComponent(segs[i]!); } catch { ok = false; break; }
        } else if (p !== segs[i]) { ok = false; break; }
      }
      if (!ok) continue;
      if (r.method !== method) { methodMismatch = true; continue; }
      return { route: r, params };
    }
    return methodMismatch ? 'method' : null;
  }
}

/** Fixed-window limit backed by Postgres (works across isolates). */
export async function rateLimit(c: Ctx, bucket: string, subject: string, limit: number, windowSec = 60) {
  const allowed = await c.db.rpc<boolean>('rate_hit', { p_key: `${bucket}:${subject}`, p_window_sec: windowSec, p_limit: limit });
  if (!allowed) throw new GameError('RATE_LIMITED');
}

export function clientIp(req: Request): string {
  return req.headers.get('cf-connecting-ip') ?? req.headers.get('x-forwarded-for')?.split(',')[0]?.trim() ?? 'local';
}

export function makeCtx(req: Request, env: Env, rid: string, params: Record<string, string>): Ctx {
  const db = new Db(env);
  let u: Promise<AuthUser> | null = null;
  let a: Promise<AccountRow> | null = null;
  let b: Promise<Record<string, unknown>> | null = null;
  const c: Ctx = {
    req, env, db, rid, url: new URL(req.url), params,
    user: () => (u ??= requireUser(req, env)),
    account: () => (a ??= c.user().then((x) => requireAccount(db, x.id))),
    body: () => (b ??= readBody(req)),
  };
  return c;
}

async function readBody(req: Request) {
  const { readJson } = await import('./http.ts');
  return readJson(req);
}

// ---------- Durable Object helpers ----------
export async function hubCall<T = unknown>(env: Env, path: string, body?: unknown): Promise<T> {
  const stub = env.SOCIAL.get(env.SOCIAL.idFromName('global'));
  const res = await stub.fetch(`https://hub${path}`, body === undefined ? {} : { method: 'POST', body: JSON.stringify(body) });
  return unwrap<T>(res);
}

export async function roomCall<T = unknown>(env: Env, roomId: string, path: string, body: unknown): Promise<T> {
  const stub = env.AREA.get(env.AREA.idFromName(roomId));
  const res = await stub.fetch(`https://room${path}`, { method: 'POST', headers: { 'x-room-id': roomId }, body: JSON.stringify(body) });
  return (await res.json()) as T;
}

async function unwrap<T>(res: Response): Promise<T> {
  const j = (await res.json()) as { ok?: boolean; data?: T; error?: { code: string; message: string } } & T;
  if (j && j.ok === false && j.error) throw new GameError(j.error.code as never, j.error.message);
  return (j && 'data' in j ? j.data : j) as T;
}

export type RoomReply<T = unknown> = { ok: true; data: T } | { ok: false; not_present?: boolean; error?: { code: string; message: string } };

export function roomResult<T>(r: RoomReply<T>): T | null {
  if (r.ok) return r.data;
  if (r.error) throw new GameError(r.error.code as never, r.error.message);
  return null;
}

/** The room a character is currently connected to (heartbeat within 45s), if any. */
export async function liveRoomOf(db: Db, characterId: string): Promise<string | null> {
  const row = await db.one<{ room_id: string | null; room_seen_at: string | null }>('characters', `character_id=eq.${q(characterId)}&select=room_id,room_seen_at`);
  if (!row?.room_id || !row.room_seen_at) return null;
  return Date.now() - Date.parse(row.room_seen_at) < 45000 ? row.room_id : null;
}

export async function roomsOfUsers(db: Db, users: string[]): Promise<string[]> {
  if (users.length === 0) return [];
  const rows = await db.select<{ room_id: string | null; room_seen_at: string | null }>('characters', `owner_user_id=in.(${users.map(q).join(',')})&room_id=not.is.null&select=room_id,room_seen_at`);
  return [...new Set(rows.filter((r) => r.room_id && r.room_seen_at && Date.now() - Date.parse(r.room_seen_at) < 45000).map((r) => r.room_id!))];
}
