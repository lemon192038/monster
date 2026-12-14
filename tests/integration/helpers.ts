// Integration helpers: talk to a running Worker (wrangler dev) backed by the local Supabase-compatible stack.
import { readFileSync, existsSync } from 'node:fs';

function keys(): Record<string, string> {
  const out: Record<string, string> = {};
  if (existsSync('.local/keys.env')) {
    for (const line of readFileSync('.local/keys.env', 'utf8').split('\n')) {
      const m = /^([A-Z_]+)=(.*)$/.exec(line.trim());
      if (m) out[m[1]!] = m[2]!;
    }
  }
  return out;
}

const K = keys();
export const WORKER = process.env.WORKER_URL ?? 'http://127.0.0.1:8787';
export const SUPA = process.env.SUPABASE_URL ?? K.SUPABASE_URL ?? 'http://127.0.0.1:54321';
const ANON = process.env.SUPABASE_ANON_KEY ?? K.SUPABASE_ANON_KEY ?? '';
export const SERVICE = process.env.SUPABASE_SERVICE_ROLE_KEY ?? K.SUPABASE_SERVICE_ROLE_KEY ?? '';

export interface ApiRes<T = any> { status: number; ok: boolean; data: T; error?: { code: string; message: string; detail?: unknown }; raw: string }

export async function api<T = any>(method: string, path: string, token?: string | null, body?: unknown): Promise<ApiRes<T>> {
  const headers: Record<string, string> = {};
  if (token) headers.authorization = `Bearer ${token}`;
  if (body !== undefined) headers['content-type'] = 'application/json';
  const res = await fetch(`${WORKER}${path}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
  const raw = await res.text();
  let j: any = {};
  try { j = JSON.parse(raw); } catch { /* non-json */ }
  return { status: res.status, ok: j.ok === true, data: j.data, error: j.error, raw };
}

export async function anonUser(): Promise<{ token: string; id: string }> {
  const res = await fetch(`${SUPA}/auth/v1/signup`, { method: 'POST', headers: { apikey: ANON, 'content-type': 'application/json' }, body: '{}' });
  const j = (await res.json()) as any;
  if (!j.access_token) throw new Error(`anonymous sign-in failed: ${JSON.stringify(j)}`);
  return { token: j.access_token, id: j.user.id };
}

export async function emailUser(): Promise<{ token: string; id: string }> {
  const email = `t${Date.now()}${Math.floor(Math.random() * 1e6)}@example.test`;
  const res = await fetch(`${SUPA}/auth/v1/signup`, { method: 'POST', headers: { apikey: ANON, 'content-type': 'application/json' }, body: JSON.stringify({ email, password: 'Passw0rd!long-enough' }) });
  const j = (await res.json()) as any;
  if (!j.access_token) throw new Error(`email sign-up failed: ${JSON.stringify(j)}`);
  return { token: j.access_token, id: j.user.id };
}

export async function service<T = any>(path: string, init: RequestInit = {}): Promise<T> {
  const res = await fetch(`${SUPA}/rest/v1/${path}`, { ...init, headers: { apikey: SERVICE, authorization: `Bearer ${SERVICE}`, 'content-type': 'application/json', prefer: 'return=representation', ...((init.headers as Record<string, string>) ?? {}) } });
  const t = await res.text();
  if (!res.ok) throw new Error(`${res.status} ${t}`);
  return (t ? JSON.parse(t) : undefined) as T;
}

export const cid = () => `t${crypto.randomUUID().replace(/-/g, '')}`;

/** A ready player: account + one character. */
export async function player(name = 'テスト') {
  const u = await anonUser();
  const g = await api('POST', '/api/v1/guest/start', u.token, {});
  if (!g.ok) throw new Error(`guest/start failed ${g.raw}`);
  const boot = await api('GET', '/api/v1/boot');
  const color = boot.data.body_colors[0].color_id;
  const ch = await api('POST', '/api/v1/characters', u.token, { name, color_id: color, command_id: cid() });
  if (!ch.ok) throw new Error(`character create failed ${ch.raw}`);
  return { ...u, character: ch.data.character, color };
}

export class WsClient {
  ws: WebSocket;
  msgs: any[] = [];
  private waiters: { pred: (m: any) => boolean; resolve: (m: any) => void }[] = [];
  closed = false;
  constructor(url: string) {
    this.ws = new WebSocket(url);
    this.ws.addEventListener('message', (ev) => {
      const m = JSON.parse(String(ev.data));
      this.msgs.push(m);
      for (const w of [...this.waiters]) if (w.pred(m)) { this.waiters.splice(this.waiters.indexOf(w), 1); w.resolve(m); }
    });
    this.ws.addEventListener('close', () => { this.closed = true; });
  }
  opened() {
    return new Promise<void>((res, rej) => { this.ws.addEventListener('open', () => res()); this.ws.addEventListener('error', () => rej(new Error('ws error'))); });
  }
  wait(pred: (m: any) => boolean, ms = 8000): Promise<any> {
    const found = this.msgs.find(pred);
    if (found) return Promise.resolve(found);
    return new Promise((resolve, reject) => {
      const w = { pred, resolve };
      this.waiters.push(w);
      setTimeout(() => { const i = this.waiters.indexOf(w); if (i >= 0) { this.waiters.splice(i, 1); reject(new Error('ws wait timeout')); } }, ms);
    });
  }
  send(m: unknown) { this.ws.send(JSON.stringify(m)); }
  close() { this.ws.close(); }
}

export async function connectRoom(token: string, characterId: string): Promise<WsClient> {
  const t = await api('POST', '/api/v1/ws-ticket', token, { character_id: characterId });
  if (!t.ok) throw new Error(`ticket failed ${t.raw}`);
  const c = new WsClient(`${WORKER.replace(/^http/, 'ws')}/api/v1/ws/room?ticket=${encodeURIComponent(t.data.ticket)}`);
  await c.opened();
  return c;
}

export async function connectHub(token: string): Promise<WsClient> {
  const t = await api('POST', '/api/v1/ws-ticket', token, { purpose: 'hub' });
  if (!t.ok) throw new Error(`ticket failed ${t.raw}`);
  const c = new WsClient(`${WORKER.replace(/^http/, 'ws')}/api/v1/ws/hub?ticket=${encodeURIComponent(t.data.ticket)}`);
  await c.opened();
  return c;
}

export const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
