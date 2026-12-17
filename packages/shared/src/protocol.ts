// WebSocket protocol between client and AreaRoom / SocialHub.
import type { ShapeDef, StatusEffectId } from './types.ts';

export type Dir4 = 'up' | 'down' | 'left' | 'right';
/** Stick direction: 4 directions plus diagonals. Diagonal speed is normalized (§394: diagonals never move faster). */
export type MoveDir = Dir4 | 'up_left' | 'up_right' | 'down_left' | 'down_right';
const D = Math.SQRT1_2;
export const MOVE_VEC: Record<MoveDir, { x: number; y: number }> = {
  up: { x: 0, y: -1 }, down: { x: 0, y: 1 }, left: { x: -1, y: 0 }, right: { x: 1, y: 0 },
  up_left: { x: -D, y: -D }, up_right: { x: D, y: -D }, down_left: { x: -D, y: D }, down_right: { x: D, y: D },
};
export function isMoveDir(v: unknown): v is MoveDir { return typeof v === 'string' && Object.prototype.hasOwnProperty.call(MOVE_VEC, v); }
/**
 * 360-degree stick input: the angle (radians, screen axes: 0 = right, +π/2 = down) wins over the 8-way direction,
 * which stays for older clients and for sprite facing. Always a unit vector, so no direction is faster (§394).
 */
export function moveVector(dir: unknown, a?: unknown): { x: number; y: number } | null {
  if (!isMoveDir(dir)) return null;
  if (typeof a === 'number' && Number.isFinite(a) && Math.abs(a) <= 7) return { x: Math.cos(a), y: Math.sin(a) };
  return MOVE_VEC[dir];
}
const DIRS8: MoveDir[] = ['right', 'down_right', 'down', 'down_left', 'left', 'up_left', 'up', 'up_right'];
/** nearest of the 8 directions for an angle */
export function dirForAngle(a: number): MoveDir {
  return DIRS8[((Math.round(a / (Math.PI / 4)) % 8) + 8) % 8]!;
}
/** Sprite facing (4 directions) for a movement direction; a diagonal keeps the current facing when it is one of its parts. */
export function facingFor(m: MoveDir, prev: Dir4): Dir4 {
  if (!m.includes('_')) return m as Dir4;
  const [v, h] = m.split('_') as [Dir4, Dir4];
  return prev === v || prev === h ? prev : h;
}

export type ClientMsg =
  | { t: 'move'; dir: MoveDir | null; a?: number; seq: number }
  | { t: 'attack'; down: boolean; seq: number; at?: number }
  | { t: 'dodge'; dir: MoveDir | null; a?: number; seq: number; at?: number }
  | { t: 'skill'; slot: number; seq: number }
  | { t: 'item'; item_id: string; target?: string; command_id: string }
  | { t: 'interact' } // chest / hidden point / dungeon entrance / exit / stairs / base rest
  | { t: 'escape' }
  | { t: 'revive'; item_id: string | null } // null => start new individual
  | { t: 'dungeon_enter'; dungeon_id: string; floor: number }
  | { t: 'dungeon_leave' }
  /** answer to a puzzle prompt (夢界のギミック); validated against the point the player stands at */
  | { t: 'puzzle_answer'; key: string; choice: string }
  /** 核交換所: two cores of a rank, or one of the next rank up, for one core of that rank */
  | { t: 'core_exchange'; give: string[]; want: string }
  | { t: 'base_rest' }
  | { t: 'save' }
  | { t: 'duel_challenge'; target: string }
  | { t: 'duel_accept'; duel_id: string }
  | { t: 'duel_decline'; duel_id: string }
  | { t: 'duel_surrender' }
  | { t: 'chat'; text: string }
  | { t: 'ping'; at: number }
  | { t: 'resync' };

export interface Look { shape: string; color: string; size: number }

export interface SelfSnap {
  id: string;
  x: number;
  y: number;
  dir: Dir4;
  hp: number;
  mp: number;
  max_hp: number;
  max_mp: number;
  dead: boolean;
  statuses: StatusEffectId[];
  dodge_ready_at: number;
  iframes_until: number;
  cast_until: number;
  combo_step: number;
  in_combat: boolean;
  at_base: boolean;
  duel: string | null;
  /** owner decision 2026-12-16: items equipped in skill slots ("item:<id>") with their name and how many are left */
  slot_items?: Record<string, { name: string; qty: number }>;
  /** id of a boss enemy currently hostile to this player (its HP bar is shown) */
  boss?: string;
  /** server time the current charge attack started (資料18 ため攻撃) */
  charge_since?: number;
  /** label of the hostile boss's state (ヒュプノス: 深層睡眠 / 不滅 / 覚醒) */
  boss_state?: string;
  /** 夢界: awakening conditions shared by the instance */
  dream?: { echo: boolean; moon: boolean; altar: boolean; shards: number; shards_needed: number };
  /** クトゥルフの試練: journal (found things only), tidal phase, water flow and the arena's barriers / safe spots */
  rlyeh?: {
    title: string;
    progress: { records: number; records_needed: number; tide: boolean; star: boolean; perception: boolean; anchors: { tide: boolean; star: boolean; memory: boolean }; gatekeeper: boolean; tablet: boolean };
    tide: { phase: string; next: string | null; ms: number } | null;
    aligned: boolean | null;
    flow: { x: number; y: number };
    barriers: { x0: number; y0: number; x1: number; y1: number; w: number }[];
    safe: { x: number; y: number; r: number; fake: boolean }[];
    sealed: boolean;
    /** SAN値: value 0–100, its state, how strongly perception is disturbed (0–3), 神に謁見せしもの held, 魔法防御 under the threshold */
    san?: { value: number; label: string; effect: number; skill: boolean; low_mdef: boolean; reason?: string };
    /** 無数の手の庭: watch ranges (shown after the observation tower) */
    watch?: { x: number; y: number; r: number; on: boolean }[];
    /** which trial this floor belongs to (the HUD shows only that trial's items) */
    kind?: 'cthulhu' | 'skyeye' | 'storm';
    /** トールの試練: 雷電支力, 嵐の楔 found, time left on this floor */
    storm?: { label: string; value: number; high: boolean; overload: boolean; wedges: { found: number; total: number } | null; time_left_ms: number | null };
  };
  /** charge level reached so far (0 = none; it keeps rising while held) */
  charge_level?: number;
  /** progress toward the next charge level, 0..1 */
  charge_frac?: number;
}

/** Flags and status lists are omitted when false / empty to keep snapshots small. */
export interface PlayerSnap { id: string; x: number; y: number; dir: Dir4; look: Look; name?: string; species?: string; hp_pct: number; dead?: boolean; pvp?: boolean; party?: boolean; duel?: boolean; statuses?: StatusEffectId[]; /** charging a normal attack (the body shows its charge pose) */ chg?: boolean }
export interface EnemySnap { id: string; x: number; y: number; dir: Dir4; look: Look; name?: string; species_id?: string; hp_pct: number; boss: boolean; level: number; statuses: StatusEffectId[]; state: string; ripple?: boolean; faint?: boolean }
export interface DropSnap { id: string; x: number; y: number; item_id: string; name: string; qty: number }
export interface TelegraphSnap { id: string; src: string; shape: ShapeDef; x: number; y: number; fx: number; fy: number; start: number; hit_at: number; dodgeable: boolean }
export interface PoiSnap { id: string; kind: 'entrance' | 'exit' | 'base' | 'boss' | 'treasure' | 'hidden' | 'dungeon' | 'stairs' | 'special_exit' | 'dream' | 'exchange'; x: number; y: number; label: string; opened?: boolean }

export type ServerMsg =
  | { t: 'welcome'; instance_id: string; kind: 'field' | 'dungeon'; region_id: string; region_name: string; dungeon: { dungeon_id: string; name: string; floor: number; floor_count: number; highest_floor: number } | null; width: number; height: number; tiles: string; tile_set: string; bgm: string | null; server_now: number; tick_hz: number; pois: PoiSnap[] }
  | { t: 's'; now: number; you: SelfSnap; p: PlayerSnap[]; e: EnemySnap[]; dr: DropSnap[]; tg: TelegraphSnap[] }
  | { t: 'tiles'; list: [number, number][] } // [index, tile]
  | { t: 'pois'; pois: PoiSnap[] }
  | { t: 'self'; character: unknown }
  | { t: 'clock'; period: string; weather: string | null }
  /** Attack presentation (combo step, skill, enemy attack). Display only: hits and damage are already decided (§13-5). */
  | { t: 'afx'; kind: 'combo' | 'skill' | 'enemy'; src: string; x: number; y: number; fx: number; fy: number; shape: ShapeDef | null; el: string; range?: number; step?: number; last?: boolean; ref?: string; vfx?: string | null; heavy?: boolean; style?: string; level?: number; motif?: string; tier?: number; bs?: number; el2?: string; vs?: number; boomerang?: { ms: number; offset: number; len: number }; /** skill name: the effect shows what it names */ nm?: string }
  | { t: 'fx'; kind: 'hit' | 'crit' | 'parry' | 'heal' | 'dodge' | 'miss' | 'status' | 'levelup' | 'death' | 'evolve' | 'skill'; x: number; y: number; value?: number; target?: string; text?: string }
  | { t: 'notice'; level: 'info' | 'warn' | 'error'; text: string; code?: string }
  | { t: 'transfer'; reason: string; ticket_hint: string }
  | { t: 'death'; options: { item_id: string; name: string; priority: number }[]; in_dungeon: boolean; timeout_at: number }
  | { t: 'duel'; state: 'challenged' | 'started' | 'ended' | 'declined' | 'cancelled'; duel_id: string; opponent: string; opponent_name: string; winner?: string; reason?: string }
  | { t: 'chat'; channel: 'area' | 'private' | 'party' | 'system'; from: string; from_name: string; text: string; at: number }
  | { t: 'item_result'; command_id: string; ok: boolean; code?: string; message?: string; result?: unknown }
  | { t: 'pong'; at: number; server_now: number }
  | { t: 'exchange_prompt'; label: string; owned: { item_id: string; qty: number }[] }
  | { t: 'dungeon_prompt'; dungeon_id: string; name: string; floor_count: number; highest_floor: number; can_start_from_highest: boolean }
  | { t: 'kicked'; reason: string }
  /** a choice at a dream gimmick; answer with puzzle_answer (empty choice = walk away) */
  | { t: 'puzzle'; key: string; title: string; lines: string[]; options: { id: string; label: string }[] };

// SocialHub
export type HubClientMsg = { t: 'ping'; at: number } | { t: 'status'; away: boolean };
export type HubServerMsg =
  | { t: 'presence'; friends: { user_id: string; name: string; status: string; area: string | null; floor: number | null }[] }
  | { t: 'chat'; channel: 'private' | 'party'; from: string; from_name: string; to?: string; text: string; at: number }
  | { t: 'party'; party: { party_id: string; leader: string; members: { user_id: string; name: string; online: boolean }[] } | null }
  | { t: 'invite'; party_id: string; from: string; from_name: string }
  | { t: 'friend_request'; from: string; from_name: string }
  | { t: 'notice'; text: string }
  | { t: 'pong'; at: number };
