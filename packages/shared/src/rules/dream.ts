// イベント「ヒュプノスの試練」: 夢界の覚醒ギミック（資料 §6, §9, §14）.
// Every answer is derived on the server from the character id, so each player reads their own clues in the
// dream and the client is never told an answer before finding it. Progress is kept in CharacterState.claimed,
// so it survives leaving, reconnecting and the boss's interference (達成済み条件は巻き戻らない).
import type { CharacterState, DreamAltarSlot } from '../types.ts';

export const DREAM_KEYS = {
  echo: 'dream:echo_complete',
  moon: 'dream:true_moon_found',
  altar: 'dream:altar_complete',
  clock: 'dream:clock_read',
  shard: (layer: number) => `dream:shard:${layer}`,
} as const;
export const DREAM_SHARD_LAYERS = [1, 2, 3, 4] as const;

export const ECHO_SOUNDS = ['鐘', '水滴', '足音', '風'] as const;
export const MOON_NAMES = ['東の月', '西の月', '南の月', '北の月'] as const;
const MOON_FLAWS = ['水面に映っていない', '足元に影を落としていない', '雲の流れと逆向きに動いている'] as const;
const CLOCK_TIMES = ['三時', '五時', '七時', '十時'] as const;
export const ALTAR_LABELS: Record<DreamAltarSlot, string> = { memory: '記憶の台座', time: '時間の台座', shadow: '影の台座', reality: '現実の台座' };
/** the clue each pedestal accepts: 記憶←残響の旋律, 時間←逆さ時計の時刻, 影←真の月の紋章, 現実←現実の断片 */
export const ALTAR_CLUES: Record<DreamAltarSlot, { id: string; label: string }> = {
  memory: { id: 'echo', label: '残響の旋律' },
  time: { id: 'clock', label: '逆さ時計の時刻' },
  shadow: { id: 'moon', label: '真の月の紋章' },
  reality: { id: 'shards', label: '現実の断片' },
};

function hash(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); }
  return h >>> 0;
}
function shuffled<T>(list: readonly T[], seed: number): T[] {
  const a = [...list];
  let x = seed || 1;
  for (let i = a.length - 1; i > 0; i--) {
    x ^= x << 13; x ^= x >>> 17; x ^= x << 5; x >>>= 0;
    const j = x % (i + 1);
    [a[i], a[j]] = [a[j]!, a[i]!];
  }
  return a;
}

export interface DreamAnswers {
  /** order of the four sounds the echo plays (and the glyphs must be stepped on) */
  echo: string[];
  /** index into MOON_NAMES of the real moon */
  moon: number;
  /** what each false moon gets wrong */
  moonFlaws: Record<number, string>;
  clock: string;
}

export function dreamAnswers(characterId: string): DreamAnswers {
  const h = hash(`hypnos:${characterId}`);
  const moon = h % MOON_NAMES.length;
  const flaws = shuffled(MOON_FLAWS, h >>> 3);
  const moonFlaws: Record<number, string> = {};
  let k = 0;
  for (let i = 0; i < MOON_NAMES.length; i++) if (i !== moon) moonFlaws[i] = flaws[k++]!;
  return { echo: shuffled(ECHO_SOUNDS, h >>> 7), moon, moonFlaws, clock: CLOCK_TIMES[(h >>> 11) % CLOCK_TIMES.length]! };
}

export function moonObservation(a: DreamAnswers, i: number): string[] {
  if (i === a.moon) return ['月は水面に映り、足元に影を落とし、雲と同じ向きに流れている。', 'どこを見ても矛盾がない。'];
  return [`よく見ると、この月は${a.moonFlaws[i]}。`];
}

export function dreamShardCount(st: Pick<CharacterState, 'claimed'>): number {
  return DREAM_SHARD_LAYERS.filter((l) => st.claimed.includes(DREAM_KEYS.shard(l))).length;
}

/** the clue ids a character can place on the altar */
export function dreamClues(st: Pick<CharacterState, 'claimed'>): Set<string> {
  const out = new Set<string>();
  if (st.claimed.includes(DREAM_KEYS.echo)) out.add('echo');
  if (st.claimed.includes(DREAM_KEYS.clock)) out.add('clock');
  if (st.claimed.includes(DREAM_KEYS.moon)) out.add('moon');
  if (dreamShardCount(st) >= DREAM_SHARD_LAYERS.length) out.add('shards');
  return out;
}

export interface DreamProgress { echo: boolean; moon: boolean; altar: boolean; shards: number; shards_needed: number }

/** 覚醒条件 for a group: an instance shares what any present member has achieved (資料 §9 マルチプレイ). */
export function dreamProgress(members: Pick<CharacterState, 'claimed'>[]): DreamProgress {
  const has = (k: string) => members.some((m) => m.claimed.includes(k));
  return {
    echo: has(DREAM_KEYS.echo), moon: has(DREAM_KEYS.moon), altar: has(DREAM_KEYS.altar),
    shards: Math.max(0, ...members.map(dreamShardCount)), shards_needed: DREAM_SHARD_LAYERS.length,
  };
}

export function dreamAwakeningReady(pr: DreamProgress): boolean {
  return pr.echo && pr.moon && pr.altar && pr.shards >= pr.shards_needed;
}

/** grants a flag to every listed character once; returns who newly received it */
export function grantDreamFlag<T extends Pick<CharacterState, 'claimed'>>(members: T[], key: string): T[] {
  const fresh: T[] = [];
  for (const m of members) if (!m.claimed.includes(key)) { m.claimed.push(key); fresh.push(m); }
  return fresh;
}
