// WebSocket protocol between client and AreaRoom / SocialHub.
import type { ShapeDef, StatusEffectId } from './types.ts';

export type Dir4 = 'up' | 'down' | 'left' | 'right';

export type ClientMsg =
  | { t: 'move'; dir: Dir4 | null; seq: number }
  | { t: 'attack'; down: boolean; seq: number; at?: number }
  | { t: 'dodge'; dir: Dir4 | null; seq: number; at?: number }
  | { t: 'skill'; slot: number; seq: number }
  | { t: 'item'; item_id: string; target?: string; command_id: string }
  | { t: 'interact' } // chest / hidden point / dungeon entrance / exit / stairs / base rest
  | { t: 'escape' }
  | { t: 'revive'; item_id: string | null } // null => start new individual
  | { t: 'dungeon_enter'; dungeon_id: string; floor: number }
  | { t: 'dungeon_leave' }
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
}

/** Flags and status lists are omitted when false / empty to keep snapshots small. */
export interface PlayerSnap { id: string; x: number; y: number; dir: Dir4; look: Look; name?: string; species?: string; hp_pct: number; dead?: boolean; pvp?: boolean; party?: boolean; duel?: boolean; statuses?: StatusEffectId[] }
export interface EnemySnap { id: string; x: number; y: number; dir: Dir4; look: Look; name?: string; species_id?: string; hp_pct: number; boss: boolean; level: number; statuses: StatusEffectId[]; state: string }
export interface DropSnap { id: string; x: number; y: number; item_id: string; name: string; qty: number }
export interface TelegraphSnap { id: string; src: string; shape: ShapeDef; x: number; y: number; fx: number; fy: number; start: number; hit_at: number; dodgeable: boolean }
export interface PoiSnap { id: string; kind: 'entrance' | 'exit' | 'base' | 'boss' | 'treasure' | 'hidden' | 'dungeon' | 'stairs' | 'special_exit'; x: number; y: number; label: string; opened?: boolean }

export type ServerMsg =
  | { t: 'welcome'; instance_id: string; kind: 'field' | 'dungeon'; region_id: string; region_name: string; dungeon: { dungeon_id: string; name: string; floor: number; floor_count: number; highest_floor: number } | null; width: number; height: number; tiles: string; tile_set: string; bgm: string | null; server_now: number; tick_hz: number; pois: PoiSnap[] }
  | { t: 's'; now: number; you: SelfSnap; p: PlayerSnap[]; e: EnemySnap[]; dr: DropSnap[]; tg: TelegraphSnap[] }
  | { t: 'tiles'; list: [number, number][] } // [index, tile]
  | { t: 'pois'; pois: PoiSnap[] }
  | { t: 'self'; character: unknown }
  | { t: 'clock'; period: string; weather: string | null }
  | { t: 'fx'; kind: 'hit' | 'crit' | 'parry' | 'heal' | 'dodge' | 'miss' | 'status' | 'levelup' | 'death' | 'evolve' | 'skill'; x: number; y: number; value?: number; target?: string; text?: string }
  | { t: 'notice'; level: 'info' | 'warn' | 'error'; text: string; code?: string }
  | { t: 'transfer'; reason: string; ticket_hint: string }
  | { t: 'death'; options: { item_id: string; name: string; priority: number }[]; in_dungeon: boolean; timeout_at: number }
  | { t: 'duel'; state: 'challenged' | 'started' | 'ended' | 'declined' | 'cancelled'; duel_id: string; opponent: string; opponent_name: string; winner?: string; reason?: string }
  | { t: 'chat'; channel: 'area' | 'private' | 'party' | 'system'; from: string; from_name: string; text: string; at: number }
  | { t: 'item_result'; command_id: string; ok: boolean; code?: string; message?: string; result?: unknown }
  | { t: 'pong'; at: number; server_now: number }
  | { t: 'dungeon_prompt'; dungeon_id: string; name: string; floor_count: number; highest_floor: number; can_start_from_highest: boolean }
  | { t: 'kicked'; reason: string };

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
