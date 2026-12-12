import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { buildBundle, type ContentRecord, type ContentBundle, DEFAULT_CONFIG, newCharacter, emptyAccountRecords, type RuleCtx, mulberry32 } from '../src/index.ts';

export const root = join(import.meta.dirname, '../../..');
export function starterRecords(): ContentRecord[] {
  return JSON.parse(readFileSync(join(root, 'content/seed/starter.json'), 'utf8')).map((r: ContentRecord) => ({ ...r, version: 1 }));
}
export function candidateRecords(): ContentRecord[] {
  return JSON.parse(readFileSync(join(root, 'content/seed/candidates.json'), 'utf8')).map((r: ContentRecord) => ({ ...r, version: 1 }));
}
export function bundle(): ContentBundle {
  return buildBundle(starterRecords().map((r) => ({ ...r, status: 'published' as const })), 1);
}
export const cfg = DEFAULT_CONFIG;
export function ctx(content: ContentBundle, over: Partial<RuleCtx> = {}): RuleCtx {
  return { content, cfg, nowMs: Date.UTC(2026, 11, 12, 12), atBase: true, inCombat: false, rng: mulberry32(1), ...over };
}
export function makeChar(content: ContentBundle) {
  return newCharacter({ id: 'c1', owner_user_id: 'u1', name: 'テスト', color_id: 'color_moss' }, ctx(content));
}
export { emptyAccountRecords };
