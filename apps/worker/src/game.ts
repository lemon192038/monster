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
      const recs = await db.selectAll<ContentRecord>('content', 'status=in.(published,disabled)&select=kind,id,status,version,data', 'kind,id');
      cached = { content: buildBundle(recs, revision), cfg: buildConfig(conf?.data ?? {}), configVersion, revision, loadedAt: Date.now() };
      return cached;
    } finally {
      checking = null;
    }
  })();
  return checking;
}
