// Published content + tunable config cache (per isolate / per Durable Object).
import { buildBundle, buildConfig, type ContentBundle, type ContentRecord, type GameConfig } from '@monster/shared';
import type { Db } from './db.ts';

export interface Game { content: ContentBundle; cfg: GameConfig; configVersion: number; revision: number; loadedAt: number }

let cached: Game | null = null;
let checking: Promise<Game> | null = null;
const CHECK_MS = 5000;

export async function loadGame(db: Db, force = false): Promise<Game> {
  if (!force && cached && Date.now() - cached.loadedAt < CHECK_MS) return cached;
  if (checking) return checking;
  checking = (async () => {
    try {
      const [[meta], [conf]] = await Promise.all([
        db.select<{ revision: number }>('content_meta', 'id=eq.1&select=revision'),
        db.select<{ version: number; data: unknown }>('game_config', 'select=version,data&order=version.desc&limit=1'),
      ]);
      const revision = Number(meta?.revision ?? 0);
      const configVersion = Number(conf?.version ?? 0);
      if (!force && cached && cached.revision === revision && cached.configVersion === configVersion) {
        cached.loadedAt = Date.now();
        return cached;
      }
      const [last] = await db.select<{ updated_at: string }>('content', 'select=updated_at&order=updated_at.desc&limit=1');
      const recs = await cachedRecords(db, `${revision}-${Date.parse(last?.updated_at ?? '') || 0}`);
      cached = { content: buildBundle(recs, revision), cfg: buildConfig(conf?.data ?? {}), configVersion, revision, loadedAt: Date.now() };
      return cached;
    } finally {
      checking = null;
    }
  })();
  return checking;
}

// New isolates used to pull every published record (several MB) from Postgres before answering.
// The records only change with content_meta.revision (plus the newest updated_at, so a reset or a
// direct SQL edit never reuses an old entry); the colo cache keeps them per stamp.
async function cachedRecords(db: Db, stamp: string): Promise<ContentRecord[]> {
  const store = typeof caches !== 'undefined' ? (caches as unknown as { default?: Cache }).default : undefined;
  const key = `https://content-cache.internal/records/${stamp}`;
  if (store) {
    try {
      const hit = await store.match(key);
      if (hit) return (await hit.json()) as ContentRecord[];
    } catch { /* fall back to the database */ }
  }
  const recs = await db.selectAll<ContentRecord>('content', 'status=in.(published,disabled)&select=kind,id,status,version,data', 'kind,id');
  if (store) {
    try {
      await store.put(key, new Response(JSON.stringify(recs), { headers: { 'content-type': 'application/json', 'cache-control': 'max-age=604800' } }));
    } catch { /* cache is an optimisation only */ }
  }
  return recs;
}
