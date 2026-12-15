// イベント「クトゥルフの試練」(docs/spec/22_クトゥルフの試練_詳細実装指示書.docx).
// Answers are derived on the server from the character id (each player reads their own clues and the client is
// never told an answer before finding it). Progress flags live in CharacterState.claimed (資料 §12), so they
// survive leaving, reconnecting and death, and a failed gimmick never removes them (§4, §11).
import type { CharacterState } from '../types.ts';

export const RLYEH_KEYS = {
  discovered: 'cthulhu_trial_discovered',
  trench: 'cthulhu_area_trench_cleared',
  sign: (n: number) => `cthulhu_trench_sign:${n}`,
  cityRecord: (n: number) => `cthulhu_city_record:${n}`,
  tide: 'cthulhu_tide_engine_solved',
  star: 'cthulhu_star_mirror_solved',
  perception: 'cthulhu_perception_corridor_solved',
  anchorTide: 'cthulhu_anchor_tide',
  anchorStar: 'cthulhu_anchor_star',
  anchorMemory: 'cthulhu_anchor_memory',
  gatekeeper: 'cthulhu_gatekeeper_defeated',
  boss: 'cthulhu_boss_defeated',
  reward: 'cthulhu_reward_claimed',
  tablet: 'cthulhu_deep_tablet',
  resonance: 'cthulhu_resonance_solved',
} as const;
export const CITY_RECORDS = [1, 2, 3] as const;

export const FLOW_KINDS = ['weak', 'strong', 'stop', 'reverse'] as const;
export type FlowKind = (typeof FLOW_KINDS)[number];
export const FLOW_WAVEFORMS: Record<FlowKind, string> = { weak: '細く揺れる波', strong: '太く荒れた波', stop: '平らな一本線', reverse: '内側へ巻き戻る波' };
export const FLOW_EFFECT: Record<FlowKind, string> = {
  weak: '水路の水が細く揺れながら流れ出した', strong: '水路の水が太く荒れて勢いよく流れ出した',
  stop: '水路の流れがぴたりと止まった', reverse: '水路の水が内側へ巻き戻るように逆流した',
};
export const MIRROR_DIRS = ['北', '東', '南', '西'] as const;
export const CRESTS = ['円環の紋章', '螺旋の紋章', '多角形の紋章', '波紋の紋章'] as const;
export const STONE_MARKS = ['円環', '螺旋', '三角'] as const;
export const TIDE_PHASES = ['rising', 'still', 'ebb', 'reverse'] as const;
export type TidePhase = (typeof TIDE_PHASES)[number];
export const TIDE_LABELS: Record<TidePhase, string> = { rising: '満ちる', still: '静止', ebb: '引く', reverse: '逆流' };
export const ANCHOR_LABELS = { tide: '潮の錨点', star: '星の錨点', memory: '記憶の錨点' } as const;
export const ANCHOR_RECORD = { tide: '潮汐機関の記録片', star: '星辰観測記録', memory: '認識補正片' } as const;

export function hash(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); }
  return h >>> 0;
}
export function shuffled<T>(list: readonly T[], seed: number): T[] {
  const a = [...list];
  let x = seed || 1;
  for (let i = a.length - 1; i > 0; i--) {
    x ^= x << 13; x ^= x >>> 17; x ^= x << 5; x >>>= 0;
    const j = x % (i + 1);
    [a[i], a[j]] = [a[j]!, a[i]!];
  }
  return a;
}

export interface RlyehAnswers {
  /** order the four flows must be set on the tide engine (read from the wall's waveforms) */
  tide: FlowKind[];
  /** direction each of the three reflectors must face */
  mirrors: string[];
  /** index of the door the connected wall pattern leads to (0 = 左, 1 = 右) */
  door: number;
  /** the crest that never changes (記憶の錨点) */
  crest: string;
  /** order of the resonance stones (深淵の呼び声) */
  stones: string[];
}

export function rlyehAnswers(characterId: string): RlyehAnswers {
  const h = hash(`cthulhu:${characterId}`);
  const dirs = shuffled(MIRROR_DIRS, h >>> 5);
  return {
    tide: shuffled(FLOW_KINDS, h),
    mirrors: [dirs[0]!, dirs[1]!, dirs[(h >>> 9) % 4]!],
    door: (h >>> 13) % 2,
    crest: CRESTS[(h >>> 17) % CRESTS.length]!,
    stones: shuffled(STONE_MARKS, h >>> 21),
  };
}

/** what a clue sign shows to this character (beyond its fixed text) */
export function rlyehClueLines(a: RlyehAnswers, clue: string): string[] {
  switch (clue) {
    case 'waveform': return ['壁面の波形は左から順に:', a.tide.map((f) => FLOW_WAVEFORMS[f]).join(' → '), '制御盤の弁を、この波形と同じ流れになる順に開こう。'];
    case 'starchart': return [`欠けた星図を補うと、第一の反射盤は${a.mirrors[0]}へ光を返すべきだと分かる。`];
    case 'ceiling': return [`天井の穴から差す光は、第二の反射盤が${a.mirrors[1]}を向いたときだけ床の星に届く。`];
    case 'reflection': return [`床に映る星座を逆からたどると、第三の反射盤の向きは${a.mirrors[2]}だ。`];
    case 'viewpoint': return [`この位置に立つと壁の紋様が一本の線につながり、${a.door === 0 ? '左' : '右'}の扉の縁へ続いている。`, `泡も${a.door === 0 ? '左' : '右'}の扉の前だけまっすぐ上へ昇っている。`];
    case 'tablet': return ['石板に刻まれた波紋の記録:', a.stones.map((m) => `「${m}」`).join(' → '), '形と記号の順に共鳴石を作動させる、と読める。'];
    default: return [];
  }
}

export function cityRecordCount(st: Pick<CharacterState, 'claimed'>): number {
  return CITY_RECORDS.filter((n) => st.claimed.includes(RLYEH_KEYS.cityRecord(n))).length;
}

/** journal (資料 §5): found things only, never the answers */
export interface RlyehProgress {
  records: number; records_needed: number;
  tide: boolean; star: boolean; perception: boolean;
  anchors: { tide: boolean; star: boolean; memory: boolean };
  gatekeeper: boolean; tablet: boolean;
}

/** a group shares what any present member has achieved */
export function rlyehProgress(members: Pick<CharacterState, 'claimed'>[]): RlyehProgress {
  const has = (k: string) => members.some((m) => m.claimed.includes(k));
  return {
    records: Math.max(0, ...members.map(cityRecordCount)), records_needed: CITY_RECORDS.length,
    tide: has(RLYEH_KEYS.tide), star: has(RLYEH_KEYS.star), perception: has(RLYEH_KEYS.perception),
    anchors: { tide: has(RLYEH_KEYS.anchorTide), star: has(RLYEH_KEYS.anchorStar), memory: has(RLYEH_KEYS.anchorMemory) },
    gatekeeper: has(RLYEH_KEYS.gatekeeper), tablet: has(RLYEH_KEYS.tablet),
  };
}

/** the stairs flag check; 'city_records' counts the three city records */
export function rlyehHas(members: Pick<CharacterState, 'claimed'>[], key: string): boolean {
  if (key === 'city_records') return members.some((m) => cityRecordCount(m) >= CITY_RECORDS.length);
  return members.some((m) => m.claimed.includes(key));
}

/** 潮汐位相: rising → still → ebb → reverse, each phase_ms long */
export function tideAt(now: number, phaseMs: number): { phase: TidePhase; next: TidePhase; msToNext: number } {
  const i = Math.floor(now / phaseMs);
  return { phase: TIDE_PHASES[i % 4]!, next: TIDE_PHASES[(i + 1) % 4]!, msToNext: phaseMs - (now % phaseMs) };
}

/** water flow (tiles/s) at a point of the arena for a tidal phase */
export function tideFlow(phase: TidePhase, x: number, y: number, cx: number, cy: number, strength: number): { x: number; y: number } {
  const dx = x - cx, dy = y - cy, d = Math.hypot(dx, dy);
  if (phase === 'still' || d < 0.5) return { x: 0, y: 0 };
  const ux = dx / d, uy = dy / d;
  if (phase === 'rising') return { x: -ux * strength, y: -uy * strength };
  if (phase === 'ebb') return { x: ux * strength, y: uy * strength };
  return { x: -uy * strength * 1.2, y: ux * strength * 1.2 }; // reverse: the water swirls around the altar
}

/** the three lights line up for 2 s of every 9 s (星の錨点) */
export function starsAligned(now: number): boolean {
  return now % 9000 < 2000;
}

export function grantFlag<T extends Pick<CharacterState, 'claimed'>>(members: T[], key: string): T[] {
  const fresh: T[] = [];
  for (const m of members) if (!m.claimed.includes(key)) { m.claimed.push(key); fresh.push(m); }
  return fresh;
}

// ---------------------------------------------------------------- SAN値（クトゥルフの試練）
/** 0 正常 / 1 違和感 / 2 精神侵食 / 3 深刻な狂気 / 4 精神崩壊寸前 / 5 発狂 */
export const SAN_LABELS = ['正常', '違和感', '精神侵食', '深刻な狂気', '精神崩壊寸前', '発狂'] as const;
export function sanBand(v: number): number { return v >= 100 ? 5 : Math.max(0, Math.min(4, Math.floor(v / 20))); }
/** strength of the perception effects (0 none … 3 strong); 神に謁見せしもの delays them by `delay` points */
export function sanEffectLevel(v: number, delay: number): number {
  const x = v - delay;
  return x >= 60 ? 3 : x >= 40 ? 2 : x >= 20 ? 1 : 0;
}
