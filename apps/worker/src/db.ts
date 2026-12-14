// Minimal PostgREST client using the service role key (server-side only).
import { GameError } from '@monster/shared';
import type { Env } from './env.ts';

export class Db {
  constructor(private env: Env) {}

  private headers(extra: Record<string, string> = {}) {
    return { apikey: this.env.SUPABASE_SERVICE_ROLE_KEY, authorization: `Bearer ${this.env.SUPABASE_SERVICE_ROLE_KEY}`, 'content-type': 'application/json', ...extra };
  }

  private async call<T>(path: string, init: RequestInit & { headers?: Record<string, string> } = {}): Promise<T> {
    let res: Response;
    try {
      res = await fetch(`${this.env.SUPABASE_URL}/rest/v1/${path}`, { ...init, headers: this.headers(init.headers) });
    } catch {
      throw new GameError('TEMPORARY_UNAVAILABLE');
    }
    if (!res.ok) {
      const text = await res.text();
      let msg = '';
      try { msg = (JSON.parse(text) as { message?: string }).message ?? ''; } catch { msg = text; }
      if (/VERSION_CONFLICT/.test(msg)) throw new GameError('VERSION_CONFLICT');
      if (/CHARACTER_LIMIT/.test(msg)) throw new GameError('CONFLICT', '作成できるキャラクター数の上限です');
      if (/FRIEND_LIMIT/.test(msg)) throw new GameError('CONFLICT', 'フレンド数が上限(100人)です');
      if (/SNAPSHOT_CORRUPT/.test(msg)) throw new GameError('CONFLICT', 'スナップショットの整合性検査に失敗しました');
      if (/SNAPSHOT_SCHEMA/.test(msg)) throw new GameError('CONFLICT', 'スナップショットのスキーマ版が現在と異なります');
      if (/SNAPSHOT_BEFORE_DEATH/.test(msg)) throw new GameError('CONFLICT', '死亡確定より前のスナップショットには戻せません');
      if (/\bVALIDATION_ERROR\b/.test(msg)) throw new GameError('VALIDATION_ERROR');
      if (/\bNOT_FOUND\b/.test(msg)) throw new GameError('NOT_FOUND');
      if (/\bFORBIDDEN\b/.test(msg)) throw new GameError('FORBIDDEN');
      if (/\bCONFLICT\b/.test(msg) || res.status === 409) throw new GameError('CONFLICT');
      console.error('db error', res.status, path.split('?')[0], msg.slice(0, 300));
      throw new GameError(res.status >= 500 ? 'TEMPORARY_UNAVAILABLE' : 'INTERNAL_ERROR');
    }
    if (res.status === 204) return undefined as T;
    const t = await res.text();
    return (t ? JSON.parse(t) : undefined) as T;
  }

  select<T>(table: string, query: string): Promise<T[]> {
    return this.call<T[]>(`${table}?${query}`);
  }
  /**
   * Every matching row. PostgREST caps one response (Supabase default: 1000 rows), so read in pages
   * with a stable order; a single select would silently drop the rest.
   */
  async selectAll<T>(table: string, query: string, order: string, page = 500, parallel = 4): Promise<T[]> {
    const out: T[] = [];
    for (let offset = 0; ; offset += page * parallel) {
      // several pages at once: a cold isolate far from the database otherwise waits for each round trip in turn
      const batch = await Promise.all(Array.from({ length: parallel }, (_, i) =>
        this.select<T>(table, `${query}&order=${order}&limit=${page}&offset=${offset + i * page}`)));
      for (const rows of batch) out.push(...rows);
      if (batch.some((rows) => rows.length < page)) return out;
    }
  }
  async one<T>(table: string, query: string): Promise<T | null> {
    const rows = await this.select<T>(table, `${query}&limit=1`);
    return rows[0] ?? null;
  }
  insert<T>(table: string, rows: unknown, opts: { upsert?: boolean; onConflict?: string; ignoreDuplicates?: boolean } = {}): Promise<T[]> {
    const prefer = ['return=representation'];
    if (opts.upsert) prefer.push(opts.ignoreDuplicates ? 'resolution=ignore-duplicates' : 'resolution=merge-duplicates');
    const q = opts.onConflict ? `?on_conflict=${opts.onConflict}` : '';
    return this.call<T[]>(`${table}${q}`, { method: 'POST', body: JSON.stringify(rows), headers: { prefer: prefer.join(',') } });
  }
  update<T>(table: string, query: string, patch: unknown): Promise<T[]> {
    return this.call<T[]>(`${table}?${query}`, { method: 'PATCH', body: JSON.stringify(patch), headers: { prefer: 'return=representation' } });
  }
  delete(table: string, query: string): Promise<void> {
    return this.call<void>(`${table}?${query}`, { method: 'DELETE' });
  }
  rpc<T>(fn: string, args: Record<string, unknown>): Promise<T> {
    return this.call<T>(`rpc/${fn}`, { method: 'POST', body: JSON.stringify(args) });
  }
  async authAdmin(path: string, init: RequestInit = {}): Promise<Response> {
    return fetch(`${this.env.SUPABASE_URL}/auth/v1/admin/${path}`, { ...init, headers: this.headers() });
  }
}

export const q = (v: string) => encodeURIComponent(v);
