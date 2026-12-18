// Authoritative real-time simulation of one area instance (field region or dungeon floor).
// Runs inside the AreaRoom Durable Object; contains no IO so it is unit-testable.
import type { GameConfig } from '../config.ts';
import { GameError } from '../errors.ts';
import { shapeFromAsset } from '../art/creature.ts';
import { generateMap, passable, TILE, exploreAround, maskTiles, type GeneratedMap } from '../mapgen.ts';
import { facingFor, isMoveDir, moveVector, type MoveDir } from '../protocol.ts';
import type { ClientMsg, Dir4, EnemySnap, Look, PlayerSnap, PoiSnap, SelfSnap, ServerMsg, TelegraphSnap } from '../protocol.ts';
import { styleForSpecies } from '../fx/props.ts';
import { attackInterval, computeDamage, inShape, moveSpeed, skillDamageScale, skillSecondaryScale, type Defender } from '../rules/combat.ts';
import {
  addItem, removeItem, die, grantExperience, maxHpMp, reviveWithItem, revivalOptions, respawnAfterDeath, useItem, discoverHiddenEvolutions, isoNow, grantMissingSpeciesSkills, SLOT_ITEM_PREFIX, isSlotItemKey, slotItemAllowed,
  type RuleCtx,
} from '../rules/character.ts';
import { discoverSpecies, evaluateAchievements } from '../rules/account.ts';
import { checkCoreExchange, isExchangeableCore } from '../rules/core-exchange.ts';
import { characterStats } from '../rules/stats.ts';
import { RLYEH_KEYS, FLOW_EFFECT, FLOW_WAVEFORMS, MIRROR_DIRS, CRESTS, TIDE_LABELS, ANCHOR_LABELS, ANCHOR_RECORD, rlyehAnswers, rlyehClueLines, rlyehProgress, rlyehHas, tideAt, tideFlow, starsAligned, grantFlag, SAN_LABELS, sanBand, sanEffectLevel, type FlowKind } from '../rules/rlyeh.ts';
import { STAR_NAMES, SKYEYE_KEYS, SKYEYE_PREFIX, LIGHT_LABELS, SHADOW_LABELS, skyeyeAnswers, skyeyeRuns, lightLines, shadowLines, altarHint, resetSkyeye } from '../rules/skyeye.ts';
import { ALTAR_LABELS, DREAM_KEYS, ECHO_SOUNDS, MOON_NAMES, dreamAnswers, dreamAwakeningReady, dreamClues, dreamProgress, grantDreamFlag, moonObservation } from '../rules/dream.ts';
import { worldClock, WEATHER_ELEMENTS, eventWindowOpen } from '../rules/conditions.ts';
import { characterView, itemLabel, movementTraits } from '../rules/views.ts';
import {
  STAT_KEYS, STATUS_EFFECTS, BUILD_LABELS, isActive, type BuildKind, type ComboDef, type ComboStep, type AccountRecords, type CharacterState, type ContentBundle, type DungeonDef, type EnemyAttackDef, type AfterimageDef, type ChargeDef, type EnemyDef,
  type AccessRequirement, type EventDef, type MovementTrait, type PointDef, type RegionGimmick, type RegionDef, type ShapeDef, type SpawnRule, type Stats, type StatusEffectId,
  type Element, type DamageMods, type TriggerDef, type DreamFloorDef, type DreamAltarSlot, type RlyehFloorDef, type SanityDef,
  type StatKey, type SkillDef,
} from '../types.ts';

export type TransferDest =
  | { kind: 'field'; region_id: string; entrance_id: string | null; x?: number; y?: number }
  | { kind: 'dungeon'; dungeon_id: string; floor: number };

export interface WorldHost {
  send(charId: string, msg: ServerMsg): void;
  markDirty(charId: string, important: boolean): void;
  markAccountDirty(userId: string): void;
  transfer(charId: string, dest: TransferDest): void;
  audit(action: string, charId: string, detail: Record<string, unknown>): void;
}

export interface WorldOptions {
  instanceId: string;
  kind: 'field' | 'dungeon';
  region: RegionDef;
  dungeon?: DungeonDef;
  floor?: number;
  entryNonce?: number;
  content: ContentBundle;
  cfg: GameConfig;
  rng: () => number;
  now: number;
  host: WorldHost;
}

const DIRS: Record<Dir4, { x: number; y: number }> = { up: { x: 0, y: -1 }, down: { x: 0, y: 1 }, left: { x: -1, y: 0 }, right: { x: 1, y: 0 } };
const COMBAT_MS = 5000;
const isBossClass = (c: string) => c !== 'normal' && c !== 'strong' && c !== 'rare';
/** distance at which the client offers the interact button; the server accepts a little more (prediction / latency) */
export const INTERACT_RADIUS = 1.5;

interface StatusInst { until: number; nextTick: number }
interface Buff { stat: keyof Stats; percent: number; until: number }

/** Runtime state of 資料17 unique-skill effects. Counters marked (combat) reset when combat ends. */
interface UniqueRt {
  shield: number; shieldUntil: number; shieldSingle: boolean;
  guard: { percent: number; until: number; ranged: boolean; burst: number; el: Element } | null;
  skillBoost: { percent: number; until: number } | null;
  evade: { until: number; counter: number } | null;
  dodgeBoost: { distance: number; next: number; until: number } | null;
  /** pending bonus % on the next damage dealt / next elemental damage dealt */
  nextAttack: number; nextElement: number;
  adapt: Partial<Record<Element, number>>; // (combat)
  usesHeal: number; usesStand: number; hits: number; // (combat)
  skillUses: number;
  healDown: { percent: number; until: number } | null;
  lastDodgeAt: number; autoGuardAt: number;
  focus: { target: string; n: number } | null; // (combat)
  engage: { target: string; since: number; ticks: number } | null; // (combat)
  lastHurtAt: number; lastRegenAt: number;
  lastElement: Element | null;
  wasInCombat: boolean;
  /** 資料20 再生: % of max HP healed each second */
  regen: { perTick: number; left: number; next: number } | null;
}
const newUniqueRt = (): UniqueRt => ({
  shield: 0, shieldUntil: 0, shieldSingle: false, guard: null, skillBoost: null, evade: null, dodgeBoost: null, nextAttack: 0, nextElement: 0,
  adapt: {}, usesHeal: 0, usesStand: 0, hits: 0, skillUses: 0, healDown: null, lastDodgeAt: -1e9, autoGuardAt: 0, focus: null, engage: null,
  lastHurtAt: -1e9, lastRegenAt: -1e9, lastElement: null, wasInCombat: false, regen: null,
});
interface EnemyDebuff { stat: 'attack' | 'move_speed' | 'accuracy' | 'defense'; percent: number; until: number }

/** 資料18 §5: element -> what its hits build up */
const RARITY_TIER: Record<string, number> = { N: 1, R: 1, SR: 2, SSR: 3, UR: 4, LR: 5, EX: 5 };
const ELEMENT_BUILD: Partial<Record<Element, BuildKind>> = {
  fire: 'burn', ice: 'freeze', thunder: 'paralysis', poison: 'poison', corrosion: 'corrode', plant: 'bind', earth: 'petrify', rock: 'petrify',
  dark: 'curse', curse: 'curse', light: 'purify', holy: 'purify', wind: 'slow',
};
/** 資料18 §2-3 on this game's 8 stats: STR=attack, MAG/INT=magic attack, DEX=luck, VIT=defense, WIL=magic defense */
const BUILD_STATS: Record<BuildKind, (keyof Stats)[]> = {
  burn: ['magic_attack'], freeze: ['magic_attack'], paralysis: ['magic_attack'], poison: ['magic_attack'], petrify: ['magic_attack'], corrode: ['magic_attack'], bind: ['magic_attack'], slow: ['magic_attack'],
  bleed: ['luck', 'attack'], flinch: ['attack', 'defense'], curse: ['magic_defense', 'magic_attack'], fear: ['magic_defense', 'magic_attack'], purify: ['magic_defense', 'magic_attack'],
};

/** element -> status built up by 資料17 "蓄積" skills (fixed table; provisional interpretation) */
const ELEMENT_STATUS: Partial<Record<Element, StatusEffectId>> = {
  fire: 'burn', ice: 'freeze', water: 'freeze', thunder: 'paralysis', paralysis: 'paralysis', wind: 'paralysis', gravity: 'paralysis', time: 'paralysis', space: 'paralysis',
  poison: 'poison', corrosion: 'poison', bleed: 'poison', plant: 'poison', insect: 'poison', beast: 'poison', life: 'poison',
  earth: 'petrify', rock: 'petrify', crystal: 'petrify', sand: 'petrify', metal: 'petrify',
  dark: 'curse', demon: 'curse', curse: 'curse', death: 'curse', void: 'curse', chaos: 'curse',
  light: 'silence', holy: 'silence', divine: 'silence', blessing: 'silence',
};
/** "環境一致 / 地形一致": weather or the tile under the caster suits the element (provisional interpretation) */
const TILE_ELEMENTS: Partial<Record<number, Element[]>> = {
  [TILE.water]: ['water', 'ice'], [TILE.deep_water]: ['water', 'ice'], [TILE.lava]: ['fire', 'earth'], [TILE.tree]: ['plant', 'insect', 'beast', 'life'], [TILE.rock]: ['earth', 'rock', 'metal', 'crystal'],
};

export interface PlayerEnt {
  id: string;
  userId: string;
  st: CharacterState;
  account: AccountRecords;
  explored: Uint8Array;
  exploredDirty: boolean;
  partyId: string | null;
  partyMembers: string[]; // user ids
  stats: Stats;
  traits: MovementTrait[];
  dir: Dir4;
  moveDir: MoveDir | null;
  /** unit movement vector (360-degree stick); null when not moving */
  moveVec: { x: number; y: number } | null;
  /** last movement direction as a unit vector (attacks and dodges follow diagonals too) */
  faceVec: { x: number; y: number } | null;
  attackHeld: boolean;
  /** charging a normal attack since (ms) */
  chargeSince: number | null;
  lastAttackPressAt: number;
  lastDodgePressAt: number;
  comboStep: number;
  comboResetAt: number;
  nextAttackAt: number;
  dodgeReadyAt: number;
  iframesUntil: number;
  dashUntil: number;
  dashVel: { x: number; y: number };
  castUntil: number;
  pendingCast: { skillId: string; at: number } | null;
  buffs: Buff[];
  statuses: Map<StatusEffectId, StatusInst>;
  /** last hit dealt or taken (any source): suppresses natural regeneration */
  lastCombatAt: number;
  /** last player-vs-player hit: PvP combat state lasts COMBAT_MS after it */
  lastPvpAt: number;
  escapeUntil: number;
  parryTimes: number[];
  duelId: string | null;
  deathAt: number;
  selfDirty: boolean;
  lastStatus: string;
  /** last in-combat flag sent in the character view; a change re-sends it (combat ending must not leave the view stale) */
  combatFlag: boolean;
  revealed: Set<string>;
  lastSelfSentAt: number;
  u: UniqueRt;
  /** 夢の残響: glyphs stepped on correctly so far */
  dreamEcho: number;
  /** クトゥルフの試練: next valve / resonance stone expected from this player */
  rlyehStep: number;
  rlyehStone: number;
  lastDiscoverRoll: number;
  /** トールの試練: 帯電過多 until, 避雷柱 cooldowns, the time this floor was entered */
  overloadUntil?: number;
  rodReady?: Map<string, number>;
  floorSince?: number;
  poiSig?: string;
  /** クトゥルフの試練: boss seen once on this floor, tablets read this entry, last SAN for attacking, SAN band told */
  sanSawBoss?: boolean;
  sanTablets?: Set<string>;
  sanAttackAt?: number;
  /** 暗き天を照らす者の試練: last SAN change reason, wrong answers this floor entry, stabilizer used, ability SAN per attack */
  sanReason?: string;
  sanWrong?: number;
  sanStab?: boolean;
  sanAbility?: Map<string, number>;
  skyStar?: number;
  skyMiss?: Record<string, number>;
  sanBand?: number;
  /** enemy statuses that cannot be applied again until (ms) */
  statusImmune: Map<StatusEffectId, number>;
}

interface EnemyEnt {
  /** クトゥルフの偽像: removed at this time */
  expireAt?: number;
  /** 永劫再生: last time a player hit it, and the fractional HP regained */
  lastHitAt?: number;
  regenCarry?: number;
  /** 無数の手の庭: phase offset of this hand's watch cycle */
  watchOffset?: number;
  /** トール: position in attack_loop, a loop attack just ended (a skill may follow), buffs, 形態移行 and 位置予測落雷 */
  loopIdx?: number;
  afterLoop?: boolean;
  afterimageUntil?: number;
  hasteUntil?: number;
  transitionUntil?: number;
  nextPredictAt?: number;
  id: string;
  def: EnemyDef;
  level: number;
  stats: Stats;
  maxHp: number;
  hp: number;
  x: number;
  y: number;
  spawnX: number;
  spawnY: number;
  dir: Dir4;
  state: 'idle' | 'wander' | 'chase' | 'windup' | 'recover' | 'flee' | 'return' | 'rest';
  target: string | null;
  targetSince: number;
  wanderUntil: number;
  wanderDir: { x: number; y: number };
  attackReady: Record<string, number>;
  windup: { attack: EnemyAttackDef; hitAt: number; fx: number; fy: number; ox: number; oy: number; tgId: string } | null;
  recoverUntil: number;
  phase: number;
  statuses: Map<StatusEffectId, StatusInst>;
  stuckSince: number;
  /** set by moveEnemy when a move was attempted but terrain blocked it entirely (stuck recovery counts only these) */
  moveBlocked?: boolean;
  /** owner fix 2026-12-18: route around walls (tile centres), recomputed while the straight line is blocked */
  path?: { x: number; y: number }[];
  pathUntil?: number;
  /** moveEnemy ran this think (standing still on purpose — winding up, a form change — is never "stuck") */
  moveTried?: boolean;
  lastX: number;
  lastY: number;
  contributors: Map<string, number>; // charId -> damage
  scaled: boolean;
  sourceKey: string; // spawn rule / boss point key
  nextThinkAt: number;
  eventId: string | null;
  debuffs: EnemyDebuff[];
  /** 資料18 build-up meters (0..threshold) */
  build?: Map<BuildKind, number>;
  /** ヒュプノス: 深層睡眠 → 不滅 (HP 1) → 覚醒 */
  awake?: 'sleeping' | 'immortal' | 'awakened';
}

interface DropEnt { id: string; item_id: string; qty: number; x: number; y: number; expiresAt: number; claimedBy: string | null }
interface DuelSession { id: string; a: string; b: string; state: 'pending' | 'active'; createdAt: number; restore: Record<string, { hp: number; mp: number }> }

/** 資料18 charge, held without limit: past the last listed level power keeps rising by the last level's step every
 *  further interval (no cap); reach rises the same way up to rangeMax. frac = progress toward the next level. */
/** owner decision 2026-12-16: charging stops rising at 溜め 30, except combos marked uncapped */
/** cooldown between uses of an item placed in a skill slot */
export const SLOT_ITEM_COOLDOWN_MS = 1000;
export const CHARGE_LEVEL_CAP = 30;
export function chargeOf(ch: NonNullable<ComboDef['charge']>, ms: number, rangeMax: number) {
  const ls = ch.levels;
  let i = 0;
  ls.forEach((l, k) => { if (ms >= l.hold_ms) i = k; });
  if (i < ls.length - 1 || ls.length < 2) {
    const next = ls[i + 1];
    return { level: i, power: ls[i]!.power, range: ls[i]!.range, frac: next ? (ms - ls[i]!.hold_ms) / Math.max(1, next.hold_ms - ls[i]!.hold_ms) : 1 };
  }
  const last = ls[ls.length - 1]!, prev = ls[ls.length - 2]!;
  const span = Math.max(1, last.hold_ms - prev.hold_ms);
  let extra = Math.max(0, ms - last.hold_ms) / span;
  const capped = !ch.uncapped && extra >= CHARGE_LEVEL_CAP - (ls.length - 1);
  if (capped) extra = CHARGE_LEVEL_CAP - (ls.length - 1);
  return {
    level: ls.length - 1 + Math.floor(extra),
    power: last.power + extra * (last.power - prev.power),
    range: Math.min(Math.max(last.range, rangeMax), last.range + extra * (last.range - prev.range)),
    frac: capped ? 1 : extra - Math.floor(extra),
  };
}

function scaleShape(sh: ShapeDef, k: number): ShapeDef {
  if (sh.kind === 'circle') return { ...sh, radius: sh.radius * k };
  if (sh.kind === 'cone') return { ...sh, radius: sh.radius * k };
  return { ...sh, length: sh.length * k, width: sh.width * k };
}

let seqCounter = 0;
const uid = (p: string) => `${p}${(++seqCounter).toString(36)}${Math.floor(Math.random() * 1e6).toString(36)}`;

function snap4(dx: number, dy: number): Dir4 {
  if (Math.abs(dx) >= Math.abs(dy)) return dx >= 0 ? 'right' : 'left';
  return dy >= 0 ? 'down' : 'up';
}

export function lookFromAsset(assetSetId: string, size: number): Look {
  // "proc:..." -> procedural pixel sprite (art/creature.ts); registered assets render via manifest
  return { ...shapeFromAsset(assetSetId), size };
}

/** Snapshot coordinates/ratios are sent with 2 decimals (0.01 tile is below one rendered pixel). */
const r2 = (v: number) => Math.round(v * 100) / 100;

export class World {
  readonly id: string;
  readonly kind: 'field' | 'dungeon';
  readonly region: RegionDef;
  readonly dungeon: DungeonDef | null;
  readonly floor: number;
  content: ContentBundle;
  cfg: GameConfig;
  map: GeneratedMap;
  baseTiles: Uint8Array;
  players = new Map<string, PlayerEnt>();
  enemies = new Map<string, EnemyEnt>();
  drops = new Map<string, DropEnt>();
  duels = new Map<string, DuelSession>();
  bossRespawnAt = new Map<string, number>();
  activeEvents = new Set<string>();
  activeGimmicks = new Set<string>();
  private gimmickWarned = new Map<string, number>();
  private lastGimmickAt = 0;
  bossDefeatedThisEntry = false;
  now: number;
  private rng: () => number;
  private host: WorldHost;
  private lastSpawnAt = 0;
  private lastStatusTick = 0;
  private lastClockKey = '';
  readonly entrances: PointDef[];
  readonly stairs: PointDef | null;
  readonly exitPoints: PointDef[];

  constructor(o: WorldOptions) {
    this.id = o.instanceId;
    this.kind = o.kind;
    this.region = o.region;
    this.dungeon = o.dungeon ?? null;
    this.floor = o.floor ?? 0;
    this.content = o.content;
    this.cfg = o.cfg;
    this.rng = o.rng;
    this.host = o.host;
    this.now = o.now;
    if (this.kind === 'dungeon' && this.dungeon) {
      const f = this.dungeon.floors[this.floor - 1];
      if (!f) throw new Error('floor not defined');
      const entry: PointDef = { id: 'floor_entry', x: 3, y: 3 };
      const last = this.floor >= this.dungeon.floor_count;
      this.stairs = last ? null : { id: 'stairs', x: f.width - 4, y: f.height - 4 };
      this.entrances = [entry];
      this.exitPoints = [{ id: 'floor_exit', x: 2, y: 3 }];
      const seed = f.randomize_each_entry ? (f.seed ^ (o.entryNonce ?? 0)) >>> 0 : f.seed;
      this.map = generateMap({
        width: f.width, height: f.height, seed, generator: f.generator, landmarks: [],
        keyPoints: [entry, ...(this.stairs ? [this.stairs] : []), { id: 'boss', x: Math.floor(f.width / 2), y: Math.floor(f.height / 2) }],
        clearPoints: [...f.chests, ...dreamPoints(f.dream), ...rlyehPoints(f.rlyeh)], stairs: this.stairs, exitTiles: this.exitPoints,
      });
      // 視線を遮る石柱 (2x2 rock)
      for (const b of f.rlyeh?.gaze_blockers ?? []) for (const [dx, dy] of [[0, 0], [1, 0], [0, 1], [1, 1]] as const) {
        const x = b.x + dx, y = b.y + dy;
        if (x > 0 && y > 0 && x < f.width - 1 && y < f.height - 1) this.map.tiles[y * f.width + x] = TILE.rock;
      }
    } else {
      const r = this.region;
      this.entrances = r.entrances;
      this.stairs = null;
      this.exitPoints = r.exits;
      this.map = generateMap({
        width: r.width, height: r.height, seed: r.seed, generator: r.generator, landmarks: r.landmarks,
        keyPoints: [...r.entrances, ...r.exits, ...r.boss_points, ...r.dungeon_entrances, ...r.bases],
        clearPoints: [...r.treasure_points, ...r.hidden_points], exitTiles: r.exits,
      });
    }
    this.baseTiles = this.map.tiles.slice();
    for (const g of this.kind === 'field' ? this.region.gimmicks ?? [] : []) if (World.gimmickPhase(g, this.now).active) this.activeGimmicks.add(g.id);
    this.applyEvents(true);
  }

  private ctx(p?: PlayerEnt): RuleCtx {
    return {
      content: this.content, cfg: this.cfg, nowMs: this.now, rng: this.rng,
      atBase: p ? this.atBase(p) : false, inCombat: p ? this.inCombat(p) : false,
    };
  }

  // ------------------------------------------------------------ players
  addPlayer(st: CharacterState, account: AccountRecords, explored: Uint8Array, party: { id: string | null; members: string[] }): PlayerEnt {
    // SAN値 belongs to one trial: gone once the character is outside the dungeon
    if (st.trial_san !== undefined && (this.kind !== 'dungeon' || !this.dungeon?.sanity || st.dungeon?.dungeon_id !== this.dungeon.dungeon_id)) delete st.trial_san;
    // 雷電支力 likewise resets on leaving the trial (資料24)
    if (st.trial_charge !== undefined && (this.kind !== 'dungeon' || !this.dungeon?.charge || st.dungeon?.dungeon_id !== this.dungeon.dungeon_id)) delete st.trial_charge;
    const p: PlayerEnt = {
      id: st.id, userId: st.owner_user_id, st, account, explored, exploredDirty: false, partyId: party.id, partyMembers: party.members,
      stats: characterStats(st, this.content, this.cfg), traits: [], dir: 'down', moveDir: null, moveVec: null, faceVec: null, attackHeld: false, chargeSince: null,
      lastAttackPressAt: -1e9, lastDodgePressAt: -1e9, comboStep: 0, comboResetAt: 0, nextAttackAt: 0, dodgeReadyAt: 0,
      iframesUntil: 0, dashUntil: 0, dashVel: { x: 0, y: 0 }, castUntil: 0, pendingCast: null, buffs: [], statuses: new Map(),
      lastCombatAt: -1e9, lastPvpAt: -1e9, escapeUntil: 0, parryTimes: [], duelId: null, deathAt: 0, selfDirty: true, lastStatus: '', combatFlag: false, revealed: new Set(),
      lastSelfSentAt: 0, u: newUniqueRt(), dreamEcho: 0, rlyehStep: 0, rlyehStone: 0, lastDiscoverRoll: 0, floorSince: this.now, statusImmune: new Map(),
    };
    const learned = grantMissingSpeciesSkills(st, this.content, this.now);
    this.refreshDerived(p);
    // ensure valid position
    if (!this.walkable(p, st.pos.x, st.pos.y)) {
      const e = this.entrances[0]!;
      st.pos = { x: e.x + 0.5, y: e.y + 0.5 };
    }
    if (st.life_state === 'dead') p.deathAt = this.now;
    this.players.set(p.id, p);
    if (!st.visited_regions.includes(this.region.region_id)) st.visited_regions.push(this.region.region_id);
    exploreAround(p.explored, this.map.width, this.map.height, st.pos.x, st.pos.y, this.cfg.world.interest_radius);
    p.exploredDirty = true;
    this.host.send(p.id, this.welcome(p));
    if (learned.length) {
      this.host.markDirty(p.id, true);
      this.host.send(p.id, { t: 'notice', level: 'info', text: `固有スキル${learned.map((id) => `「${this.content.skill.get(id)!.display_name}」`).join('')}を習得しました` });
    }
    const dr = this.dungeon?.floors[this.floor - 1]?.dream;
    if (dr) this.host.send(p.id, { t: 'notice', level: 'info', text: `${dr.title}: ${dr.intro}` });
    const rf = this.rlyehFloor();
    if (rf) this.host.send(p.id, { t: 'notice', level: 'info', text: `${rf.title}: ${rf.intro}` });
    this.sendSelf(p);
    this.sendClock(p);
    if (st.life_state === 'dead') this.sendDeath(p);
    return p;
  }

  removePlayer(charId: string): PlayerEnt | undefined {
    const p = this.players.get(charId);
    if (!p) return undefined;
    if (p.duelId) this.endDuel(p.duelId, null, 'disconnect');
    for (const e of this.enemies.values()) if (e.target === charId) { e.target = null; e.state = 'return'; }
    this.players.delete(charId);
    return p;
  }

  setParty(charId: string, partyId: string | null, members: string[]) {
    const p = this.players.get(charId);
    if (!p) return;
    p.partyId = partyId;
    p.partyMembers = members;
  }

  /** Re-read a character after an out-of-band rules mutation (HTTP command forwarded into the room). */
  refreshDerived(p: PlayerEnt) {
    p.stats = this.effectiveStats(p);
    p.traits = movementTraits(p.st, this.content, this.now);
    const m = maxHpMp(p.st, { content: this.content, cfg: this.cfg });
    p.st.hp = Math.min(p.st.hp, m.hp);
    p.st.mp = Math.min(p.st.mp, m.mp);
    p.selfDirty = true;
  }

  private effectiveStats(p: PlayerEnt): Stats {
    const s = characterStats(p.st, this.content, this.cfg);
    for (const b of p.buffs) if (b.until > this.now) s[b.stat] = Math.max(0, Math.floor(s[b.stat] * (1 + b.percent / 100)));
    if (p.statuses.has('curse')) for (const k of STAT_KEYS) if (k !== 'hp' && k !== 'mp') s[k] = Math.floor(s[k] * 0.8);
    return s;
  }

  atBase(p: PlayerEnt): boolean {
    if (this.kind !== 'field') return false;
    return this.region.bases.some((b) => Math.hypot(p.st.pos.x - (b.x + 0.5), p.st.pos.y - (b.y + 0.5)) <= b.radius);
  }

  /**
   * Combat state: an enemy is hostile to the player (it noticed them on approach or was attacked,
   * and drops them when they leave its pursuit range or it dies), a duel, or a recent PvP hit.
   */
  inCombat(p: PlayerEnt): boolean {
    if (p.duelId || this.now - p.lastPvpAt < COMBAT_MS) return true;
    for (const e of this.enemies.values()) if (e.target === p.id) return true;
    return false;
  }

  /** The boss hostile to this player, if any (for the boss HP bar). */
  hostileBoss(p: PlayerEnt): EnemyEnt | null {
    for (const e of this.enemies.values()) if (e.target === p.id && isBossClass(e.def.enemy_class) && !e.sourceKey.startsWith('decoy:')) return e;
    return null;
  }

  private walkable(p: PlayerEnt | null, x: number, y: number, traits?: MovementTrait[]): boolean {
    const tr = traits ?? p?.traits ?? ['ground'];
    const w = this.map.width, h = this.map.height;
    if (p && this.barriers.length && this.barriers.some((b) => b.until > this.now && segDist(x, y, b) < b.w / 2 + 0.3)) return false;
    const r = 0.3;
    for (const [ox, oy] of [[0, 0], [r, r], [-r, r], [r, -r], [-r, -r]] as const) {
      const tx = Math.floor(x + ox), ty = Math.floor(y + oy);
      if (tx < 0 || ty < 0 || tx >= w || ty >= h) return false;
      if (!passable(this.map.tiles[ty * w + tx]!, tr)) return false;
    }
    return true;
  }

  // ------------------------------------------------------------ input
  handle(charId: string, msg: ClientMsg): void {
    const p = this.players.get(charId);
    if (!p) return;
    try {
      this.handleInner(p, msg);
    } catch (e) {
      if (e instanceof GameError) {
        if (msg.t === 'item') this.host.send(p.id, { t: 'item_result', command_id: msg.command_id, ok: false, code: e.code, message: e.message });
        else this.host.send(p.id, { t: 'notice', level: 'warn', text: e.message, code: e.code });
      } else throw e;
    }
  }

  /** Same as handle(), but errors propagate to the caller (HTTP command path reports them as failures). */
  handleStrict(charId: string, msg: ClientMsg): void {
    const p = this.players.get(charId);
    if (!p) throw new GameError('NOT_FOUND');
    this.handleInner(p, msg);
  }

  private handleInner(p: PlayerEnt, msg: ClientMsg) {
    const alive = p.st.life_state === 'alive';
    switch (msg.t) {
      case 'move':
        p.moveDir = isMoveDir(msg.dir) ? msg.dir : null;
        p.moveVec = moveVector(msg.dir, msg.a);
        if (p.moveDir) { p.dir = facingFor(p.moveDir, p.dir); p.faceVec = p.moveVec; }
        return;
      case 'attack':
        if (msg.down && !p.attackHeld) {
          p.lastAttackPressAt = this.now;
        }
        p.attackHeld = !!msg.down && alive;
        if (this.comboOf(p)?.charge) {
          // charge attacks: hold to charge, release to strike
          if (p.attackHeld) { if (p.chargeSince === null && this.canAct(p) && this.now >= p.nextAttackAt) { p.chargeSince = this.now; p.selfDirty = true; } }
          else if (p.chargeSince !== null) { const held = this.now - p.chargeSince; p.chargeSince = null; p.selfDirty = true; this.tryAttack(p, held); }
          return;
        }
        if (p.attackHeld) this.tryAttack(p);
        return;
      case 'dodge':
        p.lastDodgePressAt = this.now;
        if (alive) this.tryDodge(p, moveVector(msg.dir, msg.a));
        return;
      case 'skill':
        if (alive) this.trySkill(p, msg.slot);
        return;
      case 'item':
        this.itemUse(p, msg.item_id, msg.target ?? null, msg.command_id);
        return;
      case 'interact':
        if (alive) this.interact(p);
        return;
      case 'escape':
        if (!alive) return;
        p.escapeUntil = this.now + this.cfg.combat.escape_aggro_drop_ms;
        for (const e of this.enemies.values()) if (e.target === p.id) { e.target = null; e.state = 'return'; }
        p.lastCombatAt = -1e9;
        p.lastPvpAt = -1e9;
        this.host.send(p.id, { t: 'notice', level: 'info', text: '戦闘から離脱しました' });
        return;
      case 'revive':
        return this.resolveDeath(p, msg.item_id);
      case 'core_exchange':
        return this.coreExchange(p, msg.give, msg.want);
      case 'dungeon_enter':
        return this.enterDungeon(p, msg.dungeon_id, msg.floor);
      case 'puzzle_answer':
        if (alive && typeof msg.key === 'string' && typeof msg.choice === 'string') {
          if (this.rlyehFloor()) this.rlyehAnswer(p, msg.key.slice(0, 32), msg.choice.slice(0, 32));
          else this.dreamAnswer(p, msg.key.slice(0, 32), msg.choice.slice(0, 32));
        }
        return;
      case 'dungeon_leave':
        if (this.kind !== 'dungeon') return;
        if (this.inCombat(p)) throw new GameError('CONFLICT', '戦闘中は離脱できません。入口へ戻るか脱出手段を使ってください');
        return this.leaveDungeon(p, 'leave');
      case 'base_rest': {
        if (!alive || !this.atBase(p)) throw new GameError('CONFLICT', '拠点でのみ休息できます');
        const m = maxHpMp(p.st, this.ctx(p));
        p.st.hp = m.hp;
        p.st.mp = m.mp;
        p.statuses.clear();
        p.selfDirty = true;
        this.host.markDirty(p.id, true);
        this.host.send(p.id, { t: 'notice', level: 'info', text: '休息して回復しました。セーブしました' });
        return;
      }
      case 'save':
        if (this.cfg.world.base_only_actions.includes('manual_save') && !this.atBase(p)) throw new GameError('CONFLICT', '手動セーブは拠点で行えます');
        this.host.markDirty(p.id, true);
        this.host.send(p.id, { t: 'notice', level: 'info', text: 'セーブしました' });
        return;
      case 'duel_challenge':
        return this.duelChallenge(p, msg.target);
      case 'duel_accept':
        return this.duelAccept(p, msg.duel_id);
      case 'duel_decline': {
        const d = this.duels.get(msg.duel_id);
        if (d && d.b === p.id && d.state === 'pending') {
          this.duels.delete(d.id);
          this.host.send(d.a, { t: 'duel', state: 'declined', duel_id: d.id, opponent: p.id, opponent_name: p.st.name });
        }
        return;
      }
      case 'duel_surrender':
        if (p.duelId) {
          const d = this.duels.get(p.duelId);
          if (d?.state === 'active') this.endDuel(d.id, d.a === p.id ? d.b : d.a, 'surrender');
        }
        return;
      case 'resync':
        this.host.send(p.id, this.welcome(p));
        this.sendSelf(p);
        if (p.st.life_state === 'dead') this.sendDeath(p);
        return;
      case 'ping':
        this.host.send(p.id, { t: 'pong', at: msg.at, server_now: this.now });
        return;
      case 'chat':
        return; // handled by host (block filtering needs DB data)
    }
  }

  // ------------------------------------------------------------ combat: player
  private facing(p: PlayerEnt) {
    return p.faceVec ?? DIRS[p.dir];
  }

  private canAct(p: PlayerEnt): boolean {
    return p.st.life_state === 'alive' && !p.statuses.has('freeze') && !p.statuses.has('petrify') && this.now >= p.castUntil;
  }

  /** 資料19 normal-attack look of the attacker's species: family motif, tier, body scale, secondary colour, per-species variant
   *  (a hash, never the species id, so undiscovered species are not revealed) */
  private attackLook(p: PlayerEnt): { motif?: string; tier?: number; bs?: number; el2?: string; vs?: number } {
    const sp = this.content.species.get(p.st.species_id);
    if (!sp) return {};
    let h = 0;
    for (const ch of sp.species_id) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
    return { motif: sp.category_id, tier: RARITY_TIER[sp.rarity_tier] ?? 1, bs: sp.body_size, el2: sp.secondary_attributes?.[0], vs: h % 1000 };
  }

  private comboOf(p: PlayerEnt): ComboDef | undefined {
    const sp = this.content.species.get(p.st.species_id);
    return sp ? this.content.combo.get(sp.combo_definition_id) : undefined;
  }

  /** normal attack (資料18): combo step with its style, build-up, lunge, knockback, lifesteal and follow-up; chargeMs for charge attacks */
  private tryAttack(p: PlayerEnt, chargeMs?: number) {
    if (!this.canAct(p) || p.statuses.has('fear') || this.now < p.nextAttackAt) return;
    const sp = this.content.species.get(p.st.species_id);
    const combo = this.comboOf(p);
    if (!sp || !combo || combo.steps.length === 0) return;
    if (this.now > p.comboResetAt) p.comboStep = 0;
    const step = combo.steps[p.comboStep % combo.steps.length]!;
    let power = step.power, shape = step.shape, level = 0, chPower = 1, chRange = 1;
    if (combo.charge && chargeMs !== undefined) {
      const c = chargeOf(combo.charge, chargeMs, this.cfg.combat.charge_range_max);
      level = c.level; chPower = c.power; chRange = c.range;
      power *= c.power;
      shape = scaleShape(shape, c.range);
    }
    const f = this.facing(p);
    const last = p.comboStep % combo.steps.length === combo.steps.length - 1;
    const element = step.element ?? sp.primary_attribute;
    if (step.lunge) this.lunge(p, f, step.lunge);
    const maxed = !!combo.charge && level >= combo.charge.levels.length - 1;
    this.fxAll({ t: 'afx', kind: 'combo', src: p.id, x: p.st.pos.x, y: p.st.pos.y, fx: f.x, fy: f.y, shape, el: element, step: p.comboStep % combo.steps.length, last: last || maxed, style: styleForSpecies(sp.display_name) ?? step.style, level, ...this.attackLook(p) });
    const hits = this.hitArea(p, shape, p.st.pos.x, p.st.pos.y, f.x, f.y, { power, scaling: step.scaling, element, mods: step.lifesteal ? { lifesteal: step.lifesteal } : undefined }, null);
    const builds = [...(step.build ?? [])];
    const eb = ELEMENT_BUILD[element];
    if (eb && combo.element_build) builds.push({ kind: eb, amount: combo.element_build });
    const buildMult = chPower;
    for (const id of hits) {
      const e = this.enemies.get(id);
      if (!e) continue;
      for (const b of builds) this.addBuild(p, e, b.kind, b.amount * buildMult);
      if (step.knockback) this.knockback(e, p.st.pos.x, p.st.pos.y, step.knockback * chRange);
    }
    if (step.follow_up) {
      const fu = step.follow_up;
      this.followUps.push({ at: this.now + fu.delay_ms, pid: p.id, fu, target: fu.chase ? hits.find((h) => this.enemies.has(h)) ?? null : null, x: p.st.pos.x, y: p.st.pos.y, fx: f.x, fy: f.y, element: fu.element ?? element });
    }
    let interval = attackInterval(step.recovery_ms, p.stats.speed, this.cfg);
    if (p.statuses.has('paralysis')) interval = Math.round(interval * 1.5);
    p.nextAttackAt = this.now + interval;
    p.comboResetAt = this.now + interval + Math.min(combo.reset_ms, this.cfg.combat.combo_input_window_ms);
    p.comboStep = (p.comboStep + 1) % combo.steps.length;
    p.selfDirty = true;
  }

  /** 資料20 delayed / repeated skill hits */
  private skillTicks: { at: number; pid: string; shape: ShapeDef; x: number; y: number; fx: number; fy: number; power: number; scaling: 'attack' | 'magic_attack'; element: Element; mods?: DamageMods; vfx: string | null; show: boolean; nm?: string }[] = [];
  private runSkillTicks() {
    if (!this.skillTicks.length) return;
    const due = this.skillTicks.filter((j) => j.at <= this.now);
    if (!due.length) return;
    this.skillTicks = this.skillTicks.filter((j) => j.at > this.now);
    for (const j of due) {
      const p = this.players.get(j.pid);
      if (!p || p.st.life_state !== 'alive') continue;
      if (j.show) this.fxAll({ t: 'afx', kind: 'skill', src: p.id, x: j.x, y: j.y, fx: j.fx, fy: j.fy, shape: j.shape, el: j.element, range: 0, ref: j.vfx ?? undefined, vfx: j.vfx, ...(j.nm ? { nm: j.nm } : {}) });
      this.hitArea(p, j.shape, j.x, j.y, j.fx, j.fy, { power: j.power, scaling: j.scaling, element: j.element, mods: j.mods }, null);
    }
  }
  private runRegen(p: PlayerEnt) {
    const r = p.u.regen;
    if (!r || this.now < r.next || p.st.life_state !== 'alive') return;
    const m = maxHpMp(p.st, this.ctx(p));
    const amt = Math.max(1, Math.floor((m.hp * r.perTick) / 100 * this.healMult(p)));
    if (p.st.hp < m.hp) { p.st.hp = Math.min(m.hp, p.st.hp + amt); p.selfDirty = true; this.fxAll({ t: 'fx', kind: 'heal', x: p.st.pos.x, y: p.st.pos.y, value: amt, target: p.id }); }
    r.left -= 1; r.next += 1000;
    if (r.left <= 0) p.u.regen = null;
  }

  private followUps: { at: number; pid: string; fu: NonNullable<ComboStep['follow_up']>; target: string | null; x: number; y: number; fx: number; fy: number; element: Element }[] = [];

  private runFollowUps() {
    if (!this.followUps.length) return;
    const due = this.followUps.filter((u) => u.at <= this.now);
    this.followUps = this.followUps.filter((u) => u.at > this.now);
    for (const u of due) {
      const p = this.players.get(u.pid);
      if (!p || p.st.life_state !== 'alive') continue;
      let hits: string[] = [];
      if (u.fu.chase) {
        const e = u.target ? this.enemies.get(u.target) : undefined;
        if (!e || e.hp <= 0) continue;
        const d = Math.hypot(e.x - p.st.pos.x, e.y - p.st.pos.y) || 1;
        this.fxAll({ t: 'afx', kind: 'combo', src: p.id, x: p.st.pos.x, y: p.st.pos.y, fx: (e.x - p.st.pos.x) / d, fy: (e.y - p.st.pos.y) / d, shape: { kind: 'line', length: d, width: 0.6 }, el: u.element, step: 0, last: false, style: u.fu.style, ...this.attackLook(p) });
        hits = this.hitArea(p, { kind: 'circle', radius: 0.5, offset: d }, p.st.pos.x, p.st.pos.y, (e.x - p.st.pos.x) / d, (e.y - p.st.pos.y) / d, { power: u.fu.power, scaling: u.fu.scaling, element: u.element }, null);
      } else if (u.fu.shape) {
        this.fxAll({ t: 'afx', kind: 'combo', src: p.id, x: u.x, y: u.y, fx: u.fx, fy: u.fy, shape: u.fu.shape, el: u.element, step: 0, last: false, style: u.fu.style, ...this.attackLook(p) });
        hits = this.hitArea(p, u.fu.shape, u.x, u.y, u.fx, u.fy, { power: u.fu.power, scaling: u.fu.scaling, element: u.element }, null);
      }
      for (const id of hits) { const e = this.enemies.get(id); if (e) for (const b of u.fu.build ?? []) this.addBuild(p, e, b.kind, b.amount); }
    }
  }

  private lunge(p: PlayerEnt, f: { x: number; y: number }, tiles: number) {
    const n = Math.ceil(Math.abs(tiles) / 0.25), d = tiles / n;
    for (let i = 0; i < n; i++) {
      const nx = p.st.pos.x + f.x * d, ny = p.st.pos.y + f.y * d;
      if (!this.walkable(p, nx, ny)) break;
      p.st.pos = { x: nx, y: ny };
    }
  }

  private knockback(e: EnemyEnt, fromX: number, fromY: number, tiles: number) {
    if (this.isBoss(e) || e.hp <= 0) return;
    const dx = e.x - fromX, dy = e.y - fromY, d = Math.hypot(dx, dy) || 1;
    const n = Math.ceil(tiles / 0.25), step = tiles / n;
    for (let i = 0; i < n; i++) {
      const nx = e.x + (dx / d) * step, ny = e.y + (dy / d) * step;
      if (!this.walkable(null, nx, ny, ['ground', ...(this.content.species.get(e.def.species_id)?.movement_traits ?? [])] as MovementTrait[])) break;
      e.x = nx; e.y = ny;
    }
  }

  /** 資料18 §6: each hit adds build-up scaled by the attacker's stats and reduced by the target's resistance; at the threshold it triggers */
  private addBuild(p: PlayerEnt, e: EnemyEnt, kind: BuildKind, amount: number) {
    if (e.hp <= 0) return;
    const c = this.cfg.combat;
    const keys = BUILD_STATS[kind];
    const s = keys.reduce((a, k) => a + p.stats[k], 0) / keys.length;
    const status = (STATUS_EFFECTS as readonly string[]).includes(kind) ? (kind as StatusEffectId) : null;
    const res = status ? this.content.species.get(e.def.species_id)?.status_resistances[status] ?? 0 : 0;
    const gain = amount * (0.5 + s / (s + c.build_stat_k)) * (1 - Math.min(1, res)) * (this.isBoss(e) ? 0.5 : 1);
    if (gain <= 0) return;
    e.build ??= new Map();
    const v = (e.build.get(kind) ?? 0) + gain;
    if (v < c.build_threshold) { e.build.set(kind, v); return; }
    e.build.set(kind, 0);
    const ms = c.build_duration_ms;
    switch (kind) {
      case 'slow': this.debuffEnemy(e, 'move_speed', 30, ms); break;
      case 'bind': this.debuffEnemy(e, 'move_speed', 80, Math.round(ms / 2)); break;
      case 'corrode': this.debuffEnemy(e, 'defense', 25, ms); break;
      case 'flinch': this.flinch(e.id, 600); break;
      case 'purify': {
        // 浄化: extra hit on dark / curse-natured enemies, otherwise only a short flinch
        if (e.def.attributes.some((a) => a === 'dark' || a === 'curse')) this.bonusHit(p, e, 0.6, 'magic_attack');
        this.flinch(e.id, 300);
        break;
      }
      default: this.applyStatus(e.id, kind as StatusEffectId, 1, ms);
    }
    this.fxAll({ t: 'fx', kind: 'status', x: e.x, y: e.y, target: e.id, text: BUILD_LABELS[kind] });
  }

  private tryDodge(p: PlayerEnt, v: { x: number; y: number } | null) {
    if (!this.canAct(p) || this.now < p.dodgeReadyAt) return;
    const d = v ?? p.moveVec ?? this.facing(p);
    const dur = 150;
    const boost = p.u.dodgeBoost && this.now < p.u.dodgeBoost.until ? 1 + p.u.dodgeBoost.distance / 100 : 1;
    const dist = this.cfg.combat.dodge_distance * boost;
    p.u.lastDodgeAt = this.now;
    p.dashVel = { x: (d.x * dist) / (dur / 1000), y: (d.y * dist) / (dur / 1000) };
    p.dashUntil = this.now + dur;
    p.iframesUntil = this.now + this.cfg.combat.dodge_invulnerability_ms;
    p.dodgeReadyAt = this.now + this.cfg.combat.dodge_cooldown_ms;
    p.selfDirty = true;
    this.fxAll({ t: 'fx', kind: 'dodge', x: p.st.pos.x, y: p.st.pos.y, target: p.id });
    const cg = this.kind === 'dungeon' ? this.dungeon?.charge : undefined;
    if (cg && (p.overloadUntil ?? 0) > this.now) {
      // 帯電過多: every dodge releases a small discharge around the player
      this.fxAll({ t: 'afx', kind: 'enemy', src: p.id, x: p.st.pos.x, y: p.st.pos.y, fx: 1, fy: 0, shape: { kind: 'circle', radius: cg.overload_radius }, el: cg.element, range: 0, ref: 'overload', heavy: false });
      for (const e of [...this.enemies.values()]) if (Math.hypot(e.x - p.st.pos.x, e.y - p.st.pos.y) <= cg.overload_radius + 0.5) this.bonusHit(p, e, cg.overload_power, 'magic_attack');
    }
  }

  private trySkill(p: PlayerEnt, slot: number) {
    if (!Number.isInteger(slot) || slot < 0 || slot >= this.cfg.fixed.skill_slots) return;
    const sid = p.st.equipped[slot];
    if (!sid) throw new GameError('VALIDATION_ERROR', 'スキルが装備されていません');
    if (isSlotItemKey(sid)) return this.useSlotItem(p, sid);
    const sk = this.content.skill.get(sid);
    if (!sk || !p.st.skills[sid]) throw new GameError('NOT_FOUND', 'スキルが見つかりません');
    if (sk.category === 'passive' || sk.effects.every((e) => e.type === 'passive' || e.type === 'trigger')) throw new GameError('CONFLICT', '常時発動スキルです');
    if (!this.canAct(p)) return;
    if (p.statuses.has('silence')) throw new GameError('CONFLICT', '沈黙状態ではスキルを使えません');
    const ready = p.st.cooldowns[sid] ?? 0;
    if (this.now < ready) throw new GameError('COOLDOWN_ACTIVE');
    if (p.st.mp < sk.mp_cost) throw new GameError('INSUFFICIENT_MP');
    if (sk.effects.some((e) => e.type === 'escape_dungeon') && this.kind !== 'dungeon') throw new GameError('CONFLICT', 'ダンジョン内でのみ使用できます');
    if (sk.use_condition === 'enemy_near' && ![...this.enemies.values()].some((e) => e.hp > 0 && Math.hypot(e.x - p.st.pos.x, e.y - p.st.pos.y) <= 6) && ![...this.players.values()].some((o) => o.st.life_state === 'alive' && this.canHitPlayer(p, o) && Math.hypot(o.st.pos.x - p.st.pos.x, o.st.pos.y - p.st.pos.y) <= 6)) throw new GameError('CONFLICT', '周囲に対象がいるときに使えます');
    p.st.mp -= sk.mp_cost;
    p.st.cooldowns[sid] = this.now + sk.cooldown_ms;
    p.st.records.skill_uses[sid] = (p.st.records.skill_uses[sid] ?? 0) + 1;
    const restore = this.trig(p, 'skill_uses_restore');
    if (restore && ++p.u.skillUses % restore.n === 0) this.restoreHpMp(p, restore.percent, restore.percent);
    p.castUntil = this.now + sk.cast_time_ms;
    if (sk.cast_time_ms > 0) p.pendingCast = { skillId: sid, at: this.now + sk.cast_time_ms };
    else this.resolveSkill(p, sid);
    p.nextAttackAt = Math.max(p.nextAttackAt, this.now + sk.cast_time_ms + sk.recovery_time_ms);
    p.selfDirty = true;
    this.host.markDirty(p.id, false);
  }

  /** direction a skill is cast in: toward the nearest target it can reach, else the way the player faces */
  private skillAim(p: PlayerEnt, sk: SkillDef): { x: number; y: number } {
    const face = this.facing(p);
    const offensive = sk.effects.some((e) => e.type === 'damage' || e.type === 'area_damage' || e.type === 'status_apply' || e.type === 'status_build' || e.type === 'enemy_debuff');
    if (!offensive) return face;
    const sh = sk.area_shape as { kind?: string; radius?: number; length?: number } | null;
    const areaRange = Math.max(0, ...sk.effects.map((e) => (e.type === 'area_damage' ? e.range + ((e.shape as { radius?: number; length?: number }).radius ?? (e.shape as { length?: number }).length ?? 2) : 0)));
    const reach = Math.min(12, Math.max(5, sk.range + (sh?.radius ?? sh?.length ?? 2) + 1, areaRange + 1));
    const { x, y } = p.st.pos;
    let best: { dx: number; dy: number; d: number } | null = null;
    for (const e of this.enemies.values()) {
      if (e.hp <= 0) continue;
      const d = Math.hypot(e.x - x, e.y - y);
      if (d <= reach && (!best || d < best.d)) best = { dx: e.x - x, dy: e.y - y, d };
    }
    for (const o of this.players.values()) {
      if (!this.canHitPlayer(p, o)) continue;
      const d = Math.hypot(o.st.pos.x - x, o.st.pos.y - y);
      if (d <= reach && (!best || d < best.d)) best = { dx: o.st.pos.x - x, dy: o.st.pos.y - y, d };
    }
    if (!best || best.d < 0.05) return face;
    const v = { x: best.dx / best.d, y: best.dy / best.d };
    p.faceVec = v;
    p.dir = Math.abs(v.x) >= Math.abs(v.y) ? (v.x > 0 ? 'right' : 'left') : v.y > 0 ? 'down' : 'up';
    p.selfDirty = true;
    return v;
  }

  /** owner decision 2026-12-16: a recovery item equipped in a skill slot is used with the skill button */
  private useSlotItem(p: PlayerEnt, key: string) {
    const itemId = key.slice(SLOT_ITEM_PREFIX.length);
    if (!slotItemAllowed(this.content, itemId)) throw new GameError('CONFLICT', 'このアイテムはスキル枠から使えません');
    if (!this.canAct(p)) return;
    if (this.now < (p.st.cooldowns[key] ?? 0)) throw new GameError('COOLDOWN_ACTIVE');
    if ((p.st.inventory[itemId] ?? 0) < 1) throw new GameError('INSUFFICIENT_ITEM', `${this.content.item.get(itemId)?.display_name ?? 'アイテム'}がありません`);
    const before = { hp: p.st.hp, mp: p.st.mp };
    const r = useItem(p.st, itemId, this.ctx(p), { inDungeon: this.kind === 'dungeon' }) as Record<string, unknown>;
    if (r.cleanse) {
      if (r.cleanse === 'all') p.statuses.clear();
      else for (const s of r.cleanse as StatusEffectId[]) p.statuses.delete(s);
    }
    p.st.cooldowns[key] = this.now + SLOT_ITEM_COOLDOWN_MS;
    p.st.version += 1;
    this.refreshDerived(p);
    const healed = p.st.hp - before.hp;
    if (healed > 0) this.fxAll({ t: 'fx', kind: 'heal', x: p.st.pos.x, y: p.st.pos.y, value: healed, target: p.id });
    p.selfDirty = true;
    this.host.markDirty(p.id, true);
  }

  private resolveSkill(p: PlayerEnt, sid: string) {
    const sk = this.content.skill.get(sid);
    if (!sk || p.st.life_state !== 'alive') return;
    // owner decision 2026-12-16: skills aim themselves at the nearest enemy (or PvP / 決闘 opponent) in reach
    const f = this.skillAim(p, sk);
    // 資料17 "次スキルの射程・範囲を拡張": consumed by the next skill that has a range or an area
    let range = sk.range;
    let shape = sk.area_shape;
    const boost = p.u.skillBoost;
    if (boost && this.now < boost.until && (range > 0 || shape) && !sk.effects.some((e) => e.type === 'next_skill_boost')) {
      const k = 1 + boost.percent / 100;
      range *= k;
      if (shape) shape = scaleShape(shape, k);
      p.u.skillBoost = null;
    }
    const ox = p.st.pos.x + f.x * range, oy = p.st.pos.y + f.y * range;
    const hitTargets: string[] = [];
    this.fxAll({ t: 'fx', kind: 'skill', x: ox, y: oy, target: p.id, text: sk.display_name });
    const dmg = sk.effects.find((e) => e.type === 'damage') as { power?: number } | undefined;
    this.fxAll({ t: 'afx', kind: 'skill', src: p.id, x: ox, y: oy, fx: f.x, fy: f.y, shape, el: sk.attribute, range, ref: sk.skill_id, vfx: sk.vfx_id, heavy: (dmg?.power ?? 0) >= 3, nm: sk.display_name });
    const prevElement = p.u.lastElement;
    // owner decision 2026-12-16 (balance): skill damage from its cooldown, so a skill always beats normal attacks without runaway numbers
    const SKM = skillDamageScale(sk, this.cfg);
    const SK2 = skillSecondaryScale(sk, this.cfg);
    for (const e of sk.effects) {
      switch (e.type) {
        case 'damage': {
          if (!shape) break;
          const ax = range > 0 ? ox : p.st.pos.x, ay = range > 0 ? oy : p.st.pos.y;
          const hits = Math.max(1, Math.min(8, e.mods?.hits ?? 1));
          for (let h = 0; h < hits; h++) {
            const got = this.hitArea(p, shape, ax, ay, f.x, f.y, { power: e.power, scaling: e.scaling, element: e.element, mods: e.mods, mul: SKM }, null);
            for (const id of got) if (!hitTargets.includes(id)) hitTargets.push(id);
            if (h === hits - 1 && e.mods?.flinch_ms) for (const id of got) this.flinch(id, e.mods.flinch_ms);
          }
          const conv = e.mods?.convert_last_element;
          if (conv && prevElement && prevElement !== 'none') this.hitArea(p, shape, ax, ay, f.x, f.y, { power: e.power * conv, scaling: e.scaling, element: prevElement, mul: SKM }, null);
          break;
        }
        case 'area_damage': {
          // 資料20: own area; first tick now (unless delayed), the rest queued (脈動・領域 ticks, 反響 echo, 合成の時間差)
          const ax = p.st.pos.x + f.x * e.range, ay = p.st.pos.y + f.y * e.range;
          for (let k = 0; k < Math.max(1, Math.min(20, e.ticks)); k++) {
            const at = this.now + e.delay_ms + k * e.interval_ms;
            const job = { at, pid: p.id, shape: e.shape, x: ax, y: ay, fx: f.x, fy: f.y, power: e.power * SKM, scaling: e.scaling, element: e.element, mods: e.mods, vfx: sk.vfx_id, show: k > 0 || e.delay_ms > 0, nm: sk.display_name };
            if (at <= this.now) { for (const id of this.hitArea(p, e.shape, ax, ay, f.x, f.y, { power: e.power, scaling: e.scaling, element: e.element, mods: e.mods, mul: SKM }, null)) if (!hitTargets.includes(id)) hitTargets.push(id); }
            else this.skillTicks.push(job);
          }
          break;
        }
        case 'regen': {
          // owner decision 2026-12-16: the whole amount is healed at once (no per-second regeneration)
          const targets = e.target === 'party' ? [...this.players.values()].filter((o) => o === p || (!!p.partyId && o.partyId === p.partyId && Math.hypot(o.st.pos.x - p.st.pos.x, o.st.pos.y - p.st.pos.y) <= 8)) : [p];
          for (const t of targets) {
            if (t.st.life_state !== 'alive') continue;
            const m = maxHpMp(t.st, this.ctx(t));
            const amt = Math.floor(((m.hp * e.percent) / 100) * this.healMult(t));
            t.st.hp = Math.min(m.hp, t.st.hp + amt);
            t.selfDirty = true;
            this.fxAll({ t: 'fx', kind: 'heal', x: t.st.pos.x, y: t.st.pos.y, value: amt, target: t.id });
          }
          break;
        }
        case 'status_apply':
          for (const tid of hitTargets.length ? hitTargets : shape ? this.targetsIn(p, shape, ox, oy, f.x, f.y) : []) this.applyStatus(tid, e.status, e.chance, e.duration_ms);
          break;
        case 'status_build': {
          const status = ELEMENT_STATUS[sk.attribute] ?? 'fear';
          for (const tid of hitTargets.length ? hitTargets : shape ? this.targetsIn(p, shape, ox, oy, f.x, f.y) : []) this.applyStatus(tid, status, e.amount / 100, 4000);
          break;
        }
        case 'enemy_debuff': {
          const ids = hitTargets.length ? hitTargets : [...this.enemies.values()].filter((x) => Math.hypot(x.x - p.st.pos.x, x.y - p.st.pos.y) <= e.radius).map((x) => x.id);
          for (const id of ids) { const en = this.enemies.get(id); if (en) this.debuffEnemy(en, e.stat, e.percent, e.duration_ms); }
          const pids = hitTargets.length ? hitTargets : [...this.players.values()].filter((o) => this.canHitPlayer(p, o) && Math.hypot(o.st.pos.x - p.st.pos.x, o.st.pos.y - p.st.pos.y) <= e.radius).map((o) => o.id);
          for (const id of pids) { const o = this.players.get(id); if (o && o !== p && this.canHitPlayer(p, o)) this.debuffPlayer(o, e.stat, e.percent, e.duration_ms); }
          break;
        }
        case 'shield': {
          const m = maxHpMp(p.st, this.ctx(p));
          if (e.hp_cost_percent) { p.st.hp = Math.max(1, p.st.hp - Math.floor((m.hp * e.hp_cost_percent) / 100)); p.selfDirty = true; }
          p.u.shield = Math.floor((m.hp * e.percent) / 100);
          p.u.shieldUntil = this.now + e.duration_ms;
          p.u.shieldSingle = !!e.single_hit;
          break;
        }
        case 'guard': {
          const pct = e.percent + (e.env_bonus && this.envMatch(p, sk.attribute) ? e.env_bonus : 0);
          p.u.guard = { percent: Math.min(80, pct), until: this.now + e.duration_ms, ranged: !!e.ranged_only, burst: (e.end_burst_power ?? 0) * SK2, el: sk.attribute };
          break;
        }
        case 'next_skill_boost':
          p.u.skillBoost = { percent: e.percent, until: this.now + e.duration_ms };
          break;
        case 'evade': {
          p.iframesUntil = Math.max(p.iframesUntil, this.now + e.duration_ms);
          p.u.evade = { until: this.now + e.duration_ms, counter: (e.counter_power ?? 0) * SK2 };
          if (e.dash) {
            const dur = 150;
            p.dashVel = { x: (f.x * e.dash) / (dur / 1000), y: (f.y * e.dash) / (dur / 1000) };
            p.dashUntil = this.now + dur;
          }
          if (e.slow_percent) {
            for (const en of this.enemies.values()) if (Math.hypot(en.x - p.st.pos.x, en.y - p.st.pos.y) <= 4) this.debuffEnemy(en, 'move_speed', e.slow_percent, e.duration_ms);
            for (const o of this.players.values()) if (this.canHitPlayer(p, o) && Math.hypot(o.st.pos.x - p.st.pos.x, o.st.pos.y - p.st.pos.y) <= 4) this.debuffPlayer(o, 'move_speed', e.slow_percent, e.duration_ms);
          }
          break;
        }
        case 'dodge_boost':
          p.u.dodgeBoost = { distance: e.distance_percent, next: e.next_attack_percent, until: this.now + e.duration_ms };
          break;
        case 'trigger':
          break;
        case 'heal': {
          const targets = e.target === 'self' ? [p] : this.partyNear(p, 8);
          for (const t of targets) {
            if (t.st.life_state !== 'alive') continue;
            const m = maxHpMp(t.st, this.ctx(t));
            const amt = Math.floor(((m.hp * e.percent) / 100) * this.healMult(t));
            t.st.hp = Math.min(m.hp, t.st.hp + amt);
            t.selfDirty = true;
            this.fxAll({ t: 'fx', kind: 'heal', x: t.st.pos.x, y: t.st.pos.y, value: amt, target: t.id });
          }
          break;
        }
        case 'defense_effect': {
          const targets = e.target === 'self' ? [p] : this.partyNear(p, 8);
          for (const t of targets) {
            t.buffs = t.buffs.filter((b) => b.until > this.now && b.stat !== e.stat);
            t.buffs.push({ stat: e.stat, percent: e.percent, until: this.now + e.duration_ms });
            t.stats = this.effectiveStats(t);
            t.selfDirty = true;
          }
          break;
        }
        case 'cleanse': {
          const targets = e.target === 'self' ? [p] : this.partyNear(p, 8);
          for (const t of targets) {
            if (e.statuses === 'all') t.statuses.clear();
            else for (const s of e.statuses) t.statuses.delete(s);
            t.selfDirty = true;
          }
          break;
        }
        case 'movement': {
          const dur = 150;
          p.dashVel = { x: (f.x * e.distance) / (dur / 1000), y: (f.y * e.distance) / (dur / 1000) };
          p.dashUntil = this.now + dur;
          p.iframesUntil = Math.max(p.iframesUntil, this.now + e.iframes_ms);
          break;
        }
        case 'reveal':
          this.reveal(p, e.radius);
          break;
        case 'revive': {
          const target = [...this.players.values()].find((t) => t.st.life_state === 'dead' && t.partyId && t.partyId === p.partyId && Math.hypot(t.st.pos.x - p.st.pos.x, t.st.pos.y - p.st.pos.y) <= 3);
          if (target) this.allyRevive(target, e.percent, `skill:${sid}`);
          break;
        }
        case 'escape_dungeon':
          if (this.kind === 'dungeon') this.leaveDungeon(p, 'ability');
          break;
        case 'passive':
          break;
      }
    }
    p.u.lastElement = sk.attribute;
  }

  // ------------------------------------------------------------ 資料17 unique-skill effects
  /** first equipped passive trigger of this kind (the same kind never stacks) */
  private trig<K extends TriggerDef['kind']>(p: PlayerEnt, kind: K): Extract<TriggerDef, { kind: K }> | null {
    for (const sid of p.st.equipped) {
      if (!sid) continue;
      const sk = this.content.skill.get(sid);
      if (!sk || !p.st.skills[sid]) continue;
      for (const e of sk.effects) if (e.type === 'trigger' && e.trigger.kind === kind) return e.trigger as Extract<TriggerDef, { kind: K }>;
    }
    return null;
  }

  private envMatch(p: PlayerEnt, el: Element): boolean {
    const w = worldClock(this.region.region_id, this.content, this.now, this.cfg).weather;
    if (w && WEATHER_ELEMENTS[w]?.includes(el)) return true;
    const t = this.map.tiles[Math.floor(p.st.pos.y) * this.map.width + Math.floor(p.st.pos.x)];
    return t !== undefined && !!TILE_ELEMENTS[t]?.includes(el);
  }

  private healMult(p: PlayerEnt): number {
    let m = 1;
    const ad = this.trig(p, 'after_dodge');
    if (ad) m += ad.heal_percent / 100;
    if (p.u.healDown && this.now < p.u.healDown.until) m -= p.u.healDown.percent / 100;
    return Math.max(0, m);
  }

  private restoreHpMp(p: PlayerEnt, hpPct: number, mpPct: number) {
    if (p.st.life_state !== 'alive') return;
    const m = maxHpMp(p.st, this.ctx(p));
    const hp = Math.floor(((m.hp * hpPct) / 100) * this.healMult(p));
    p.st.hp = Math.min(m.hp, p.st.hp + hp);
    p.st.mp = Math.min(m.mp, p.st.mp + Math.floor((m.mp * mpPct) / 100));
    p.selfDirty = true;
    if (hp > 0) this.fxAll({ t: 'fx', kind: 'heal', x: p.st.pos.x, y: p.st.pos.y, value: hp, target: p.id });
  }

  private debuffEnemy(e: EnemyEnt, stat: EnemyDebuff['stat'], percent: number, ms: number) {
    // the same debuff never stacks: the stronger one stays, an equal or weaker one refreshes the duration
    const cur = e.debuffs.find((d) => d.stat === stat && d.until > this.now);
    e.debuffs = e.debuffs.filter((d) => d.until > this.now && d.stat !== stat);
    e.debuffs.push(cur && cur.percent > percent ? cur : { stat, percent: Math.min(80, percent), until: this.now + ms });
  }

  private enemyDebuff(e: EnemyEnt, stat: EnemyDebuff['stat']): number {
    let v = 0;
    for (const d of e.debuffs) if (d.stat === stat && d.until > this.now) v = Math.max(v, d.percent);
    return v;
  }

  private isBoss(e: EnemyEnt): boolean {
    return !['normal', 'strong', 'rare'].includes(e.def.enemy_class);
  }

  /** "小ひるみ": staggers normal enemies (bosses shrug it off) */
  private flinch(id: string, ms: number) {
    const o = this.players.get(id);
    if (o) {
      // PvP: a flinch interrupts a cast and delays the next action
      o.pendingCast = null;
      o.nextAttackAt = Math.max(o.nextAttackAt, this.now + ms);
      o.selfDirty = true;
      return;
    }
    const e = this.enemies.get(id);
    if (!e || this.isBoss(e)) return;
    e.windup = null;
    e.recoverUntil = Math.max(e.recoverUntil, this.now + ms);
    e.state = 'recover';
  }

  /** bonus multiplier on damage this player deals to a target (pending bonuses are consumed by the caller) */
  private outgoingBonus(p: PlayerEnt, targetId: string, el: Element): number {
    let pct = p.u.nextAttack;
    if (el !== 'none') pct += p.u.nextElement;
    const ad = this.trig(p, 'after_dodge');
    if (ad && this.now - p.u.lastDodgeAt <= ad.window_ms) pct += ad.attack_percent;
    const fs = this.trig(p, 'focus_stack');
    if (fs && p.u.focus?.target === targetId) pct += fs.percent * Math.min(fs.max, p.u.focus.n);
    return 1 + pct / 100;
  }

  /** after a hit on an enemy: lifesteal, hit-count triggers, focus stacks, engagement tracking */
  private onHitEnemy(p: PlayerEnt, e: EnemyEnt, damage: number, mods: DamageMods | undefined) {
    if (mods?.lifesteal && damage > 0) {
      const m = maxHpMp(p.st, this.ctx(p));
      const amt = Math.floor(damage * mods.lifesteal * this.healMult(p));
      if (amt > 0 && p.st.life_state === 'alive') { p.st.hp = Math.min(m.hp, p.st.hp + amt); p.selfDirty = true; this.fxAll({ t: 'fx', kind: 'heal', x: p.st.pos.x, y: p.st.pos.y, value: amt, target: p.id }); }
    }
    p.u.hits++;
    const fs = this.trig(p, 'focus_stack');
    if (fs) p.u.focus = p.u.focus?.target === e.id ? { target: e.id, n: Math.min(fs.max, p.u.focus.n + 1) } : { target: e.id, n: 1 };
    if (!p.u.engage || p.u.engage.target !== e.id) p.u.engage = { target: e.id, since: this.now, ticks: 0 };
    if (!this.enemies.has(e.id) || e.hp <= 0) return;
    const hw = this.trig(p, 'hits_weaken');
    if (hw && p.u.hits % hw.n === 0) this.debuffEnemy(e, hw.stat ?? 'attack', this.isBoss(e) ? hw.percent / 2 : hw.percent, hw.duration_ms);
    const eh = this.trig(p, 'every_hits');
    if (eh && p.u.hits % eh.n === 0) this.bonusHit(p, e, eh.power * this.cfg.combat.passive_bonus_multiplier, 'attack');
  }

  /** extra damage that does not count as a hit (no trigger recursion) */
  private bonusHit(p: PlayerEnt, e: EnemyEnt, power: number, scaling: 'attack' | 'magic_attack') {
    const sp = this.content.species.get(p.st.species_id);
    const def: Defender = { stats: e.stats, primary: e.def.attributes[0] ?? 'none', weaknesses: e.def.weaknesses, resistances: e.def.resistances };
    const { damage, crit } = computeDamage({ power, scaling, element: sp?.primary_attribute ?? 'none', attacker: p.stats }, def, this.cfg, this.rng);
    this.damageEnemy(e, damage, p, crit);
  }

  /** PvP damage scale (config combat.pvp_damage_percent): players have far less HP than bosses */
  private pvpScale(): number {
    return (this.cfg.combat.pvp_damage_percent ?? 100) / 100;
  }

  /** the PvP side of onHitEnemy: lifesteal, hit-count triggers, focus stacks, engagement on a player target */
  private onHitPlayer(p: PlayerEnt, o: PlayerEnt, damage: number, mods: DamageMods | undefined) {
    if (mods?.lifesteal && damage > 0 && p.st.life_state === 'alive') {
      const m = maxHpMp(p.st, this.ctx(p));
      const amt = Math.floor(damage * mods.lifesteal * this.healMult(p));
      if (amt > 0) { p.st.hp = Math.min(m.hp, p.st.hp + amt); p.selfDirty = true; this.fxAll({ t: 'fx', kind: 'heal', x: p.st.pos.x, y: p.st.pos.y, value: amt, target: p.id }); }
    }
    p.u.hits++;
    const fs = this.trig(p, 'focus_stack');
    if (fs) p.u.focus = p.u.focus?.target === o.id ? { target: o.id, n: Math.min(fs.max, p.u.focus.n + 1) } : { target: o.id, n: 1 };
    if (!p.u.engage || p.u.engage.target !== o.id) p.u.engage = { target: o.id, since: this.now, ticks: 0 };
    if (o.st.life_state !== 'alive') return;
    const hw = this.trig(p, 'hits_weaken');
    if (hw && p.u.hits % hw.n === 0) this.debuffPlayer(o, hw.stat ?? 'attack', hw.percent, hw.duration_ms);
    const eh = this.trig(p, 'every_hits');
    if (eh && p.u.hits % eh.n === 0) this.bonusHitPlayer(p, o, eh.power * this.cfg.combat.passive_bonus_multiplier, 'attack');
  }

  /** extra PvP damage that does not count as a hit */
  private bonusHitPlayer(p: PlayerEnt, o: PlayerEnt, power: number, scaling: 'attack' | 'magic_attack') {
    const mode = this.canHitPlayer(p, o);
    if (!mode || o.st.life_state !== 'alive') return;
    const sp = this.content.species.get(p.st.species_id), osp = this.content.species.get(o.st.species_id);
    const def: Defender = { stats: o.stats, primary: osp?.primary_attribute ?? 'none', weaknesses: osp?.weaknesses ?? [], resistances: osp?.resistances ?? {} };
    const { damage, crit } = computeDamage({ power, scaling, element: sp?.primary_attribute ?? 'none', attacker: p.stats }, def, this.cfg, this.rng, this.pvpScale());
    p.lastPvpAt = this.now;
    this.damagePlayer(o, damage, crit, { kind: mode, by: p.id }, { element: sp?.primary_attribute });
  }

  /** enemy-style debuffs on a player (lower stats for a while); the stronger one of the same stat stays */
  private debuffPlayer(o: PlayerEnt, stat: EnemyDebuff['stat'], percent: number, ms: number) {
    const stats: StatKey[] = stat === 'defense' ? ['defense', 'magic_defense'] : stat === 'move_speed' ? ['speed'] : stat === 'accuracy' ? ['luck'] : ['attack', 'magic_attack'];
    const pct = Math.min(80, percent);
    for (const k of stats) {
      const cur = o.buffs.find((b) => b.stat === k && b.percent < 0 && b.until > this.now);
      if (cur && -cur.percent > pct) continue;
      o.buffs = o.buffs.filter((b) => !(b.stat === k && b.percent < 0));
      o.buffs.push({ stat: k, percent: -pct, until: this.now + ms });
    }
    o.stats = this.effectiveStats(o);
    o.selfDirty = true;
  }

  /** incoming damage after unique-skill defences; returns the damage that still lands */
  private mitigate(o: PlayerEnt, dmg: number, meta: { element?: Element; ranged?: boolean; melee?: boolean }): number {
    const u = o.u;
    const el = meta.element ?? 'none';
    const ar = this.trig(o, 'adapt_resist');
    if (ar && el !== 'none') {
      if (u.adapt[el]) dmg *= 1 - u.adapt[el]! / 100;
      else if (Object.keys(u.adapt).length < ar.max) u.adapt[el] = ar.percent;
    }
    if (u.guard && this.now < u.guard.until && (!u.guard.ranged || meta.ranged)) dmg *= 1 - u.guard.percent / 100;
    const mg = this.trig(o, 'melee_guard');
    if (mg && meta.melee) { dmg *= 1 - mg.percent / 100; u.nextAttack = Math.max(u.nextAttack, mg.next_attack_percent); }
    const ag = this.trig(o, 'auto_guard');
    if (ag && this.now >= u.autoGuardAt) { dmg *= 1 - ag.percent / 100; u.autoGuardAt = this.now + ag.cooldown_ms; u.nextElement = Math.max(u.nextElement, ag.next_element_percent); }
    dmg = Math.max(0, Math.floor(dmg));
    if (u.shield > 0 && this.now < u.shieldUntil) {
      const absorb = Math.min(u.shield, dmg);
      dmg -= absorb;
      u.shield = u.shieldSingle ? 0 : u.shield - absorb;
    }
    const ls = this.trig(o, 'last_stand');
    if (ls && dmg >= o.st.hp && u.usesStand < ls.uses) {
      u.usesStand++;
      dmg = Math.max(0, o.st.hp - ls.hp);
      u.healDown = { percent: ls.heal_down_percent, until: this.now + ls.duration_ms };
      this.host.send(o.id, { t: 'notice', level: 'info', text: '致死ダメージを耐えた' });
    }
    return dmg;
  }

  /** per-tick upkeep: combat resets, guard end burst, engagement ticks, calm regeneration */
  private tickUnique(p: PlayerEnt, inCombat: boolean) {
    const u = p.u;
    if (!inCombat && u.wasInCombat) { u.adapt = {}; u.usesHeal = 0; u.usesStand = 0; u.hits = 0; u.focus = null; u.engage = null; }
    u.wasInCombat = inCombat;
    if (p.st.life_state !== 'alive') return;
    if (u.guard && this.now >= u.guard.until) {
      const g = u.guard;
      u.guard = null;
      if (g.burst > 0) {
        const shape: ShapeDef = { kind: 'circle', radius: 2.5 };
        this.fxAll({ t: 'afx', kind: 'skill', src: p.id, x: p.st.pos.x, y: p.st.pos.y, fx: 1, fy: 0, shape, el: g.el, range: 0, ref: 'guard_burst', vfx: null, heavy: true });
        this.hitArea(p, shape, p.st.pos.x, p.st.pos.y, 1, 0, { power: g.burst, scaling: 'attack', element: g.el }, null);
      }
    }
    if (!inCombat) return;
    const et = this.trig(p, 'engage_tick');
    if (et && u.engage) {
      const e = this.enemies.get(u.engage.target);
      const o = e ? undefined : this.players.get(u.engage.target);
      if (o) {
        if (!this.canHitPlayer(p, o) || o.st.life_state !== 'alive' || this.now - p.lastPvpAt > 5000) u.engage = null;
        else if (this.now - u.engage.since >= (u.engage.ticks + 1) * et.every_ms) { u.engage.ticks++; this.bonusHitPlayer(p, o, et.power * this.cfg.combat.passive_bonus_multiplier, 'magic_attack'); }
      } else if (!e || e.target !== p.id) u.engage = null;
      else if (this.now - u.engage.since >= (u.engage.ticks + 1) * et.every_ms) { u.engage.ticks++; this.bonusHit(p, e, et.power * this.cfg.combat.passive_bonus_multiplier, 'magic_attack'); }
    }
    const cr = this.trig(p, 'calm_regen');
    if (cr && this.now - u.lastHurtAt >= cr.after_ms && this.now - u.lastRegenAt >= cr.after_ms) {
      const m = maxHpMp(p.st, this.ctx(p));
      if (p.st.hp < m.hp || p.st.mp < m.mp) { u.lastRegenAt = this.now; this.restoreHpMp(p, cr.percent, cr.percent); }
    }
  }

  private partyNear(p: PlayerEnt, r: number): PlayerEnt[] {
    const out = [p];
    if (!p.partyId) return out;
    for (const o of this.players.values()) if (o !== p && o.partyId === p.partyId && Math.hypot(o.st.pos.x - p.st.pos.x, o.st.pos.y - p.st.pos.y) <= r) out.push(o);
    return out;
  }

  /** Can attacker damage the other player? (§17/§44) */
  canHitPlayer(a: PlayerEnt, b: PlayerEnt): 'duel' | 'pvp' | null {
    if (a === b || b.st.life_state !== 'alive') return null;
    if (a.duelId && a.duelId === b.duelId && this.duels.get(a.duelId)?.state === 'active') return 'duel';
    if (a.duelId || b.duelId) return null;
    if (this.kind !== 'field') return null;
    if (!a.st.pvp_enabled || !b.st.pvp_enabled) return null;
    if (a.partyId && a.partyId === b.partyId) return null;
    return 'pvp';
  }

  private targetsIn(p: PlayerEnt, shape: ShapeDef, ox: number, oy: number, fx: number, fy: number): string[] {
    const out: string[] = [];
    for (const e of this.enemies.values()) if (inShape(shape, ox, oy, fx, fy, e.x, e.y, e.def ? this.enemyRadius(e) : 0.4)) out.push(e.id);
    for (const o of this.players.values()) if (this.canHitPlayer(p, o) && inShape(shape, ox, oy, fx, fy, o.st.pos.x, o.st.pos.y, 0.4)) out.push(o.id);
    return out;
  }

  private enemyRadius(e: EnemyEnt): number {
    return this.content.species.get(e.def.species_id)?.body_size ?? 0.45;
  }

  private hitArea(p: PlayerEnt, shape: ShapeDef, ox: number, oy: number, fx: number, fy: number, atk: { power: number; scaling: 'attack' | 'magic_attack'; element: Element; mods?: DamageMods; /** skill damage multiplier (config) */ mul?: number }, _x: null): string[] {
    const hit: string[] = [];
    const mods = atk.mods;
    const scaling = mods?.best_of ? (p.stats.magic_attack > p.stats.attack ? 'magic_attack' : 'attack') : atk.scaling;
    const opts = { ignore_defense: mods?.ignore_defense, ignore_resist: mods?.ignore_resist };
    let consumed = false;
    if (mods?.env_only && !this.envMatch(p, atk.element)) return hit;
    let pool = [...this.enemies.values()];
    if (mods?.max_targets) pool = pool.filter((e) => e.hp > 0 && inShape(shape, ox, oy, fx, fy, e.x, e.y, this.enemyRadius(e))).sort((a, b) => Math.hypot(a.x - ox, a.y - oy) - Math.hypot(b.x - ox, b.y - oy)).slice(0, mods.max_targets);
    for (const e of pool) {
      if (e.hp <= 0 || !inShape(shape, ox, oy, fx, fy, e.x, e.y, this.enemyRadius(e))) continue;
      const defCut = Math.min(80, this.enemyDebuff(e, 'defense') + (e.statuses.has('curse') ? 15 : 0));
      const eStats = defCut > 0 ? { ...e.stats, defense: Math.floor(e.stats.defense * (1 - defCut / 100)), magic_defense: Math.floor(e.stats.magic_defense * (1 - defCut / 100)) } : e.stats;
      const def: Defender = { stats: eStats, primary: e.def.attributes[0] ?? 'none', weaknesses: e.def.weaknesses, resistances: e.def.resistances };
      let power = atk.power;
      if (mods) {
        const debuffs = e.statuses.size + e.debuffs.filter((d) => d.until > this.now).length;
        if (mods.missing_hp_power) power += mods.missing_hp_power * (1 - e.hp / e.maxHp);
        if (mods.bonus_vs_debuffed && debuffs > 0) power += mods.bonus_vs_debuffed;
        if (mods.env_bonus && this.envMatch(p, atk.element)) power += mods.env_bonus;
        if (mods.per_debuff) power *= 1 + mods.per_debuff.power * Math.min(mods.per_debuff.max, debuffs);
      }
      const mult = (e.statuses.has('petrify') ? 0.5 : 1) * this.outgoingBonus(p, e.id, atk.element) * (atk.mul ?? 1);
      const { damage, crit } = computeDamage({ ...atk, power, scaling, attacker: p.stats }, def, this.cfg, this.rng, mult, opts);
      this.damageEnemy(e, damage, p, crit);
      this.onHitEnemy(p, e, damage, mods);
      consumed = true;
      hit.push(e.id);
    }
    // owner decision 2026-12-16: skills, unique skills and passives work the same against players (PvP / 決闘)
    for (const o of this.players.values()) {
      const mode = this.canHitPlayer(p, o);
      if (!mode || !inShape(shape, ox, oy, fx, fy, o.st.pos.x, o.st.pos.y, 0.4)) continue;
      if (this.now < o.iframesUntil) {
        this.fxAll({ t: 'fx', kind: 'miss', x: o.st.pos.x, y: o.st.pos.y, target: o.id });
        if (o.u.evade && this.now < o.u.evade.until && o.u.evade.counter > 0) this.bonusHitPlayer(o, p, o.u.evade.counter, 'attack');
        continue;
      }
      const sp = this.content.species.get(o.st.species_id);
      const def: Defender = { stats: o.stats, primary: sp?.primary_attribute ?? 'none', weaknesses: sp?.weaknesses ?? [], resistances: sp?.resistances ?? {} };
      let power = atk.power;
      if (mods) {
        const debuffs = o.statuses.size + o.buffs.filter((b) => b.until > this.now && b.percent < 0).length;
        if (mods.missing_hp_power) { const m = maxHpMp(o.st, this.ctx(o)); power += mods.missing_hp_power * (1 - o.st.hp / Math.max(1, m.hp)); }
        if (mods.bonus_vs_debuffed && debuffs > 0) power += mods.bonus_vs_debuffed;
        if (mods.env_bonus && this.envMatch(p, atk.element)) power += mods.env_bonus;
        if (mods.per_debuff) power *= 1 + mods.per_debuff.power * Math.min(mods.per_debuff.max, debuffs);
      }
      const mult = (atk.mul ?? 1) * this.outgoingBonus(p, o.id, atk.element) * this.pvpScale();
      const { damage, crit } = computeDamage({ ...atk, power, scaling, attacker: p.stats }, def, this.cfg, this.rng, mult, opts);
      p.lastCombatAt = this.now;
      p.lastPvpAt = this.now;
      this.damagePlayer(o, damage, crit, { kind: mode, by: p.id }, { element: atk.element });
      this.onHitPlayer(p, o, damage, mods);
      consumed = true;
      hit.push(o.id);
    }
    if (consumed) { p.u.nextAttack = 0; if (atk.element !== 'none') p.u.nextElement = 0; }
    if (hit.length) p.lastCombatAt = this.now;
    return hit;
  }

  private damageEnemy(e: EnemyEnt, dmg: number, by: PlayerEnt, crit: boolean) {
    e.lastHitAt = this.now; // any hit counts as being attacked (永劫再生 stays stopped), even one the form change absorbs
    if ((e.transitionUntil ?? 0) > this.now) { this.fxAll({ t: 'fx', kind: 'miss', x: e.x, y: e.y, target: e.id }); return; }
    if (!e.scaled) this.scaleEnemy(e, by);
    const sd = this.sanity();
    // 神に謁見せしもの がなければ、クトゥルフへの攻撃のたびに SAN 値が増える (one rise per second of hits)
    if (sd && e.def.enemy_id === sd.boss_enemy_id && this.now - (by.sanAttackAt ?? -1e9) >= 1000) { by.sanAttackAt = this.now; this.addSan(by, sd.attack, 'attack'); }
    // 偽りの弱点を攻撃した
    if (sd?.fake_weakpoint && e.sourceKey.startsWith('decoy:') && this.now - (by.sanAttackAt ?? -1e9) >= 1000) { by.sanAttackAt = this.now; this.addSan(by, sd.fake_weakpoint, 'fake'); }
    if (e.def.guard) {
      // 正面防御 / 背面の弱点: judged from where the attacker stands against the facing (or right after its attack)
      const f = DIRS[e.dir], dx = by.st.pos.x - e.x, dy = by.st.pos.y - e.y, d = Math.hypot(dx, dy) || 1;
      const dot = (f.x * dx + f.y * dy) / d;
      if (e.state === 'recover' || dot < -0.3) dmg = Math.floor(dmg * (1 + e.def.guard.rear_bonus_percent / 100));
      else if (dot > 0.3) dmg = Math.max(1, Math.floor(dmg * (1 - e.def.guard.front_reduce_percent / 100)));
    }
    // 不滅: no damage of any kind takes the HP below 1 before the awakening; excess is not kept (資料 §7-2)
    e.hp = Math.max(this.hpFloor(e), e.hp - dmg);
    this.checkImmortal(e);
    e.contributors.set(by.id, (e.contributors.get(by.id) ?? 0) + dmg);
    this.fxAll({ t: 'fx', kind: crit ? 'crit' : 'hit', x: e.x, y: e.y, value: dmg, target: e.id });
    // owner fix 2026-12-16: attacking ends the 逃走 grace at once, so the hit enemy turns hostile again
    // (before, a player could press 逃走 and then hit a boss for free while it walked home)
    by.escapeUntil = 0;
    if (e.target !== by.id && e.def.ai_profile.tendency !== 'timid' && (e.state === 'return' || !e.target)) { e.target = by.id; e.state = 'chase'; e.targetSince = this.now; this.groupAggro(e, by.id); }
    if (e.state === 'idle' || e.state === 'wander' || e.state === 'rest' || e.state === 'return') {
      // counterattack (反撃) unless timid
      if (e.def.ai_profile.tendency !== 'timid' && by.escapeUntil <= this.now) { e.target = by.id; e.state = 'chase'; e.targetSince = this.now; this.groupAggro(e, by.id); }
      else e.state = 'flee';
    }
    this.checkPhase(e);
    if (e.hp <= 0) this.killEnemy(e, by);
  }

  private scaleEnemy(e: EnemyEnt, by: PlayerEnt) {
    e.scaled = true;
    const n = by.partyId ? [...this.players.values()].filter((o) => o.partyId === by.partyId).length : 1;
    if (n <= 1) return;
    const hpMul = 1 + (n - 1) * this.cfg.combat.party_enemy_hp_scale;
    const atkMul = 1 + (n - 1) * this.cfg.combat.party_enemy_attack_scale;
    const ratio = e.hp / e.maxHp;
    e.maxHp = Math.floor(e.maxHp * hpMul);
    e.hp = Math.max(1, Math.floor(e.maxHp * ratio));
    e.stats = { ...e.stats, attack: Math.floor(e.stats.attack * atkMul), magic_attack: Math.floor(e.stats.magic_attack * atkMul) };
  }

  /** A boss back at full HP is back in its first form (owner fix 2026-12-16: a retry never meets a later form at full HP). */
  private resetForm(e: EnemyEnt) {
    if (e.phase === 0 && !e.transitionUntil) return;
    e.phase = 0;
    e.transitionUntil = undefined;
    e.loopIdx = 0;
    e.afterLoop = false;
    e.afterimageUntil = undefined;
    e.hasteUntil = undefined;
    e.nextPredictAt = undefined;
  }

  private checkPhase(e: EnemyEnt) {
    const pct = (e.hp / e.maxHp) * 100;
    while (e.phase < e.def.phases.length && pct <= e.def.phases[e.phase]!.hp_below_percent) {
      const ph = e.def.phases[e.phase]!;
      e.phase += 1;
      if (ph.transition_ms) {
        // 形態移行: no attacks and no damage while the form changes
        e.transitionUntil = this.now + ph.transition_ms;
        e.windup = null;
        e.state = 'recover';
        e.recoverUntil = e.transitionUntil;
        e.afterLoop = false;
      }
      if (ph.announce) for (const p of this.players.values()) if (this.near(p, e.x, e.y)) this.host.send(p.id, { t: 'notice', level: 'warn', text: ph.announce });
      if (ph.summon) for (let i = 0; i < ph.summon.count; i++) this.spawnEnemy(ph.summon.enemy_id, e.x + (this.rng() - 0.5) * 4, e.y + (this.rng() - 0.5) * 4, `summon:${e.id}`, null);
    }
  }

  // ------------------------------------------------------------ ヒュプノスの試練 (不滅と覚醒)
  private hpFloor(e: EnemyEnt): number {
    if (e.def.seal && !this.sealBroken) return Math.ceil((e.maxHp * e.def.seal.hp_percent) / 100);
    return e.def.awakening && e.awake !== 'awakened' ? 1 : 0;
  }

  private checkImmortal(e: EnemyEnt) {
    if (e.def.seal && !this.sealBroken && !this.sealAnnounced && e.hp <= this.hpFloor(e)) {
      this.sealAnnounced = true;
      for (const p of this.players.values()) this.host.send(p.id, { t: 'notice', level: 'warn', text: e.def.seal.text });
    }
    if (!e.def.awakening || e.awake !== 'sleeping' || e.hp > 1) return;
    e.awake = 'immortal';
    for (const p of this.players.values()) this.host.send(p.id, { t: 'notice', level: 'warn', text: e.def.awakening.immortal_text });
    this.checkAwakening();
  }

  /** members present in this instance */
  private dreamMembers(): PlayerEnt[] {
    return [...this.players.values()];
  }

  /** 4 conditions verified on the server; any present member's progress counts for the instance (資料 §9) */
  checkAwakening() {
    const ready = dreamAwakeningReady(dreamProgress(this.dreamMembers().map((m) => m.st)));
    if (!ready) return;
    for (const e of this.enemies.values()) {
      if (!e.def.awakening || e.awake !== 'immortal') continue;
      e.awake = 'awakened';
      const ph = e.def.awakening.phase;
      const restore = e.def.awakening.awaken_hp_percent ?? 0;
      if (restore > 0) e.hp = Math.max(1, Math.floor((e.maxHp * restore) / 100));
      for (const p of this.players.values()) this.host.send(p.id, { t: 'notice', level: 'warn', text: e.def.awakening.awaken_text });
      if (ph.summon) for (let i = 0; i < ph.summon.count; i++) this.spawnEnemy(ph.summon.enemy_id, e.x + (this.rng() - 0.5) * 4, e.y + (this.rng() - 0.5) * 4, `summon:${e.id}`, null);
    }
  }

  /** 夢界転移: reappear two tiles from the target on a walkable tile */
  private blinkNear(e: EnemyEnt, t: PlayerEnt, label = '夢界転移') {
    const start = this.rng() * Math.PI * 2;
    for (let i = 0; i < 8; i++) {
      const a = start + (i * Math.PI) / 4;
      const x = t.st.pos.x + Math.cos(a) * 2, y = t.st.pos.y + Math.sin(a) * 2;
      if (x < 1 || y < 1 || x >= this.map.width - 1 || y >= this.map.height - 1) continue;
      if (!this.walkable(null, x, y)) continue;
      this.fxAll({ t: 'fx', kind: 'skill', x: e.x, y: e.y, target: e.id, text: label });
      e.x = x; e.y = y;
      this.fxAll({ t: 'fx', kind: 'skill', x, y, target: e.id, text: label });
      return;
    }
  }

  // ------------------------------------------------------------ 夢界のギミック
  private altarPlaced = new Set<string>();

  private dreamFloor() {
    return this.kind === 'dungeon' && this.dungeon ? this.dungeon.floors[this.floor - 1]?.dream ?? null : null;
  }

  private toFloorEntry(p: PlayerEnt, text: string) {
    const e = this.entrances[0]!;
    p.st.pos = { x: e.x + 0.5, y: e.y + 0.5 };
    p.selfDirty = true;
    this.host.send(p.id, { t: 'notice', level: 'warn', text });
  }

  private shareDreamFlag(key: string, text: string) {
    const fresh = grantDreamFlag(this.dreamMembers().map((m) => m.st), key);
    for (const m of this.dreamMembers()) {
      if (!fresh.includes(m.st)) continue;
      m.selfDirty = true;
      this.host.markDirty(m.id, true);
      this.host.send(m.id, { t: 'notice', level: 'info', text });
      this.host.send(m.id, { t: 'pois', pois: this.poisFor(m) });
    }
    this.host.audit('dream_flag', this.dreamMembers()[0]?.id ?? '', { key, floor: this.floor });
    this.checkAwakening();
  }

  private puzzle(p: PlayerEnt, key: string, title: string, lines: string[], options: { id: string; label: string }[]) {
    this.host.send(p.id, { t: 'puzzle', key, title, lines, options });
  }

  /** returns true when the player was at a dream point */
  private dreamInteract(p: PlayerEnt, close: (pt: PointDef, r?: number) => boolean): boolean {
    const dr = this.dreamFloor();
    if (!dr) return false;
    const a = dreamAnswers(p.st.id);
    if (dr.shard && close(dr.shard)) {
      if (p.st.claimed.includes(DREAM_KEYS.shard(dr.layer))) { this.puzzle(p, '', dr.shard.label, [dr.shard.text, '現実の断片として登録済みです。'], [{ id: '', label: '閉じる' }]); return true; }
      this.puzzle(p, '', dr.shard.label, [dr.shard.text], [{ id: '', label: '閉じる' }]);
      this.shareDreamFlag(DREAM_KEYS.shard(dr.layer), `現実の断片を登録しました（${dr.layer}層）`);
      return true;
    }
    for (const sg of dr.signs) if (close(sg)) {
      const lines = [sg.text];
      if (sg.clue === 'clock') {
        lines.push(`針は${a.clock}を指したまま止まっている。`);
        if (!p.st.claimed.includes(DREAM_KEYS.clock)) {
          p.st.claimed.push(DREAM_KEYS.clock);
          p.selfDirty = true;
          this.host.markDirty(p.id, true);
          lines.push('この時刻を手掛かりとして記憶した。');
        }
      }
      this.puzzle(p, '', sg.label, lines, [{ id: '', label: '閉じる' }]);
      return true;
    }
    if (dr.echo) {
      if (close(dr.echo.point)) {
        p.dreamEcho = 0;
        this.puzzle(p, '', '夢の残響', ['過去に通った者の音が順番に響く（字幕）。', a.echo.map((x) => `「${x}」`).join(' → '), 'この順番で床の紋様を踏むと通路が開く。'], [{ id: '', label: '閉じる' }]);
        return true;
      }
      for (const g of dr.echo.glyphs) if (close(g)) {
        if (p.st.claimed.includes(DREAM_KEYS.echo)) { this.host.send(p.id, { t: 'notice', level: 'info', text: '紋様はもう静まっている' }); return true; }
        if (g.sound === a.echo[p.dreamEcho]) {
          p.dreamEcho += 1;
          this.host.send(p.id, { t: 'notice', level: 'info', text: `「${g.sound}」の紋様が淡く光った（${p.dreamEcho}/${a.echo.length}）` });
          if (p.dreamEcho >= a.echo.length) { p.dreamEcho = 0; this.shareDreamFlag(DREAM_KEYS.echo, '夢の残響を解き明かした（覚醒条件 1/4）'); }
        } else {
          p.dreamEcho = 0;
          this.toFloorEntry(p, '紋様が濁り、入口へ引き戻された。残響を聞き直そう');
        }
        return true;
      }
    }
    if (dr.moons) for (const [i, m] of dr.moons.entries()) if (close(m)) {
      const done = p.st.claimed.includes(DREAM_KEYS.moon);
      this.puzzle(p, `moon:${i}`, MOON_NAMES[i] ?? '月', moonObservation(a, i), done ? [{ id: '', label: '閉じる' }] : [{ id: '', label: '立ち去る' }, { id: 'choose', label: 'この月の紋章を選ぶ' }]);
      return true;
    }
    if (dr.altar) for (const al of dr.altar) if (close(al)) {
      const label = ALTAR_LABELS[al.slot];
      if (this.altarPlaced.has(al.slot) || p.st.claimed.includes(DREAM_KEYS.altar)) { this.puzzle(p, '', label, ['手掛かりが置かれ、静かに光っている。'], [{ id: '', label: '閉じる' }]); return true; }
      const clues = dreamClues(p.st);
      const need = { memory: 'echo', time: 'clock', shadow: 'moon', reality: 'shards' }[al.slot];
      if (!clues.has(need)) { this.puzzle(p, '', label, [ALTAR_NEED[al.slot]], [{ id: '', label: '閉じる' }]); return true; }
      const q = altarQuestion(al.slot);
      this.puzzle(p, `altar:${al.slot}`, label, [q.question], [{ id: '', label: '立ち去る' }, ...q.options.map((o) => ({ id: o, label: o }))]);
      return true;
    }
    return false;
  }

  private dreamAnswer(p: PlayerEnt, key: string, choice: string) {
    const dr = this.dreamFloor();
    if (!dr || !choice) return;
    const close = (pt: PointDef) => Math.hypot(pt.x + 0.5 - p.st.pos.x, pt.y + 0.5 - p.st.pos.y) <= INTERACT_RADIUS + 0.4;
    const a = dreamAnswers(p.st.id);
    const [kind, arg] = key.split(':');
    if (kind === 'moon' && dr.moons) {
      const i = Number(arg);
      const m = dr.moons[i];
      if (!m || !Number.isInteger(i) || !close(m) || choice !== 'choose') throw new GameError('CONFLICT', '月から離れています');
      if (p.st.claimed.includes(DREAM_KEYS.moon)) return;
      if (i === a.moon) this.shareDreamFlag(DREAM_KEYS.moon, '本物の月の紋章を手にした。月宮の封印が解けた（覚醒条件 2/4）');
      else this.toFloorEntry(p, '月光が弱まり、入口へ押し戻された。矛盾のない月を探そう');
      return;
    }
    if (kind === 'altar' && dr.altar) {
      const al = dr.altar.find((x) => x.slot === arg);
      if (!al || !close(al)) throw new GameError('CONFLICT', '台座から離れています');
      if (this.altarPlaced.has(al.slot) || p.st.claimed.includes(DREAM_KEYS.altar)) return;
      const need = { memory: 'echo', time: 'clock', shadow: 'moon', reality: 'shards' }[al.slot];
      if (!dreamClues(p.st).has(need)) throw new GameError('CONFLICT', ALTAR_NEED[al.slot]);
      const correct = al.slot === 'memory' ? a.echo[0] : al.slot === 'time' ? a.clock : al.slot === 'shadow' ? MOON_NAMES[a.moon] : REALITY_ANSWER;
      if (choice !== correct) { this.toFloorEntry(p, '台座が手掛かりを拒んだ。祭壇の外へ押し戻された'); return; }
      this.altarPlaced.add(al.slot);
      for (const m of this.dreamMembers()) this.host.send(m.id, { t: 'pois', pois: this.poisFor(m) });
      this.host.send(p.id, { t: 'notice', level: 'info', text: `${ALTAR_LABELS[al.slot]}に手掛かりを置いた（${this.altarPlaced.size}/4）` });
      if (this.altarPlaced.size >= dr.altar.length) this.shareDreamFlag(DREAM_KEYS.altar, '眠りの祭壇が満ちた（覚醒条件 3/4）');
      return;
    }
    throw new GameError('VALIDATION_ERROR');
  }


  // ------------------------------------------------------------ クトゥルフの試練（資料22）
  private barriers: { x0: number; y0: number; x1: number; y1: number; w: number; until: number }[] = [];
  private impacts: { id: string; src: string; x: number; y: number; r: number; start: number; hitAt: number; attack: EnemyAttackDef; stats: Stats;
    /** トール: echoes keep the attack's own shape (帰還する槌, 雷の残像, 雷槍放射) and may hit weaker; early = telegraph from the start */
    shape?: ShapeDef; fx?: number; fy?: number; power?: number; early?: boolean }[] = [];
  private safeZones: { src: string; zones: { x: number; y: number; r: number; fake: boolean }[]; drift: boolean } | null = null;
  private mirrorSet = new Map<number, string>();
  private pillarsLit = new Set<string>();
  private sealBroken = false;
  private sealAnnounced = false;
  private handPattern: PointDef[] | null = null;
  private tideHoldUntil = 0;
  private engineFlow = { x: 0, y: 0 };
  private engineFlowUntil = 0;

  private memberStates(): CharacterState[] {
    return [...this.players.values()].map((m) => m.st);
  }

  private rlyehFloor(): RlyehFloorDef | null {
    return this.kind === 'dungeon' && this.dungeon ? this.dungeon.floors[this.floor - 1]?.rlyeh ?? null : null;
  }

  /** a progress flag for everyone present (party progress is shared; 資料 §12, stored per character) */
  private shareFlag(key: string, text: string) {
    const fresh = grantFlag(this.memberStates(), key);
    for (const m of this.players.values()) {
      if (!fresh.includes(m.st)) continue;
      m.selfDirty = true;
      this.host.markDirty(m.id, true);
      this.host.send(m.id, { t: 'notice', level: 'info', text });
      this.host.send(m.id, { t: 'pois', pois: this.poisFor(m) });
    }
    if (fresh.length) this.host.audit('rlyeh_flag', [...this.players.values()][0]?.id ?? '', { key, floor: this.floor });
  }

  private tideState() {
    const rf = this.rlyehFloor();
    if (!rf?.tide_arena) return null;
    const t = tideAt(this.now, rf.tide_arena.phase_ms);
    // 最終大技では潮汐が静止する
    if (this.now < this.tideHoldUntil) return { phase: 'still' as const, next: t.next, msToNext: Math.max(t.msToNext, this.tideHoldUntil - this.now) };
    return t;
  }

  /** water flow (tiles/s) carrying this player: the trench current, the tide engine, the altar's tides */
  private flowAt(p: PlayerEnt): { x: number; y: number } {
    const rf = this.rlyehFloor();
    if (!rf || p.st.life_state !== 'alive') return { x: 0, y: 0 };
    let x = rf.flow?.x ?? 0, y = rf.flow?.y ?? 0;
    if (rf.area === 'tide') { x += this.engineFlow.x; y += this.engineFlow.y; }
    const t = this.tideState();
    if (t && rf.tide_arena && rf.tide_arena.strength > 0) {
      const f = tideFlow(t.phase, p.st.pos.x, p.st.pos.y, this.map.width / 2, this.map.height / 2, rf.tide_arena.strength);
      x += f.x; y += f.y;
    }
    return { x, y };
  }

  private spawnFail(rf: RlyehFloorDef, near: PlayerEnt) {
    if (!rf.fail_enemy_id) return;
    const a = this.rng() * Math.PI * 2;
    this.spawnEnemy(rf.fail_enemy_id, near.st.pos.x + Math.cos(a) * 3, near.st.pos.y + Math.sin(a) * 3, 'summon:gimmick', null);
  }

  private info(p: PlayerEnt, title: string, lines: string[]) {
    this.puzzle(p, '', title, lines, [{ id: '', label: '閉じる' }]);
  }

  /** returns true when the player was at a gimmick point (観察→仮説→操作→結果確認; failures never remove progress) */
  private rlyehInteract(p: PlayerEnt, close: (pt: PointDef, r?: number) => boolean): boolean {
    const rf = this.rlyehFloor();
    if (!rf) return false;
    const a = rlyehAnswers(p.st.id);
    const ms = this.memberStates();
    for (const sg of rf.signs) if (close(sg)) {
      this.info(p, sg.label, [sg.text, ...(sg.clue === 'stars' ? ['投影された星の並び:', this.skyAnswers(p).stars.join(' → '), '並びは挑戦のたびに変わる。'] : sg.clue ? rlyehClueLines(a, sg.clue) : [])]);
      this.tabletSan(p, `sign:${sg.id}`);
      if (sg.flag && !p.st.claimed.includes(sg.flag)) this.shareFlag(sg.flag, `${sg.label}を調査した`);
      return true;
    }
    const cg = this.dungeon?.charge;
    for (const rod of rf.rods ?? []) if (close(rod)) {
      // 避雷柱: discharges 雷電支力 (each rod has its own wait)
      if (!cg) return true;
      p.rodReady ??= new Map();
      const ready = p.rodReady.get(rod.id) ?? 0;
      if (ready > this.now) { this.info(p, '避雷柱', [`雷がまだ柱にまとわりついている。あと${Math.ceil((ready - this.now) / 1000)}秒で使える。`]); return true; }
      const before = p.st.trial_charge ?? 0;
      p.st.trial_charge = Math.max(0, before - cg.rod_amount);
      p.overloadUntil = 0;
      p.rodReady.set(rod.id, this.now + cg.rod_cooldown_ms);
      p.selfDirty = true;
      this.host.send(p.id, { t: 'notice', level: 'info', text: `避雷柱に雷を逃がした（${cg.label} ${Math.floor(before)} → ${Math.floor(p.st.trial_charge)}）` });
      return true;
    }
    for (const r of rf.records ?? []) if (close(r)) {
      const had = p.st.claimed.includes(r.flag);
      this.info(p, r.label, [r.text, ...(had ? ['記録済みです。'] : [])]);
      this.tabletSan(p, `record:${r.id}`);
      if (!had) this.shareFlag(r.flag, `${r.label}を記録した（都市の記録片 ${Math.min(3, rlyehProgress(ms).records + 1)}/3）`);
      return true;
    }
    for (const [i, v] of (rf.valves ?? []).entries()) if (close(v)) {
      if (rlyehHas(ms, RLYEH_KEYS.tide)) { this.info(p, `第${i + 1}の弁`, ['潮汐記憶機関はすでに再起動している。']); return true; }
      this.puzzle(p, `valve:${i}`, `第${i + 1}の弁`, [`弁の台座に「${FLOW_WAVEFORMS[v.flow]}」の刻印がある。開くと水路がこの波形の流れになる。`, `操作済み: ${p.rlyehStep}/4`],
        [{ id: '', label: '立ち去る' }, { id: 'open', label: '弁を開く' }]);
      return true;
    }
    for (const [i, m] of (rf.mirrors ?? []).entries()) if (close(m)) {
      if (rlyehHas(ms, RLYEH_KEYS.star)) { this.info(p, `第${i + 1}の反射盤`, ['三本の光は祭壇の中央に集まっている。']); return true; }
      this.puzzle(p, `mirror:${i}`, `第${i + 1}の反射盤`, [`現在の向き: ${this.mirrorSet.get(i) ?? '未設定'}`, '反射盤を回転させて光を返す向きを決める。三枚すべてを合わせると光が走る。'],
        [{ id: '', label: '立ち去る' }, ...MIRROR_DIRS.map((d) => ({ id: d, label: `${d}へ向ける` }))]);
      return true;
    }
    for (const [i, d] of (rf.doors ?? []).entries()) if (close(d)) {
      if (rlyehHas(ms, RLYEH_KEYS.perception)) { this.info(p, i === 0 ? '左の扉' : '右の扉', ['回廊の歪みは補正されている。']); return true; }
      this.puzzle(p, `door:${i}`, i === 0 ? '左の扉' : '右の扉', ['同じ部屋に見える通路が続いている。床の紋様と泡の動きをよく見てから進もう。'], [{ id: '', label: '立ち去る' }, { id: 'enter', label: 'この扉へ進む' }]);
      return true;
    }
    for (const an of rf.anchors ?? []) if (close(an)) {
      const label = ANCHOR_LABELS[an.anchor];
      const doneKey = an.anchor === 'tide' ? RLYEH_KEYS.anchorTide : an.anchor === 'star' ? RLYEH_KEYS.anchorStar : RLYEH_KEYS.anchorMemory;
      const needKey = an.anchor === 'tide' ? RLYEH_KEYS.tide : an.anchor === 'star' ? RLYEH_KEYS.star : RLYEH_KEYS.perception;
      if (rlyehHas(ms, doneKey)) { this.info(p, label, ['錨点は安定している。']); return true; }
      if (!rlyehHas(ms, needKey)) { this.info(p, label, [`「${ANCHOR_RECORD[an.anchor]}」をはめ込む窪みがある。まだ持っていない。`]); return true; }
      if (an.anchor === 'tide') {
        const t = this.tideState();
        this.puzzle(p, 'anchor:tide', label, ['流れが止まった瞬間に起動すると錨点が定まる。', `いまの潮: ${t ? TIDE_LABELS[t.phase] : '不明'}`], [{ id: '', label: '立ち去る' }, { id: 'start', label: '起動する' }]);
      } else if (an.anchor === 'star') {
        this.puzzle(p, 'anchor:star', label, ['三つの光が一直線に並んだ瞬間に起動すると錨点が定まる。', `いまの光: ${starsAligned(this.now) ? '一直線に並んでいる' : 'ずれている'}`], [{ id: '', label: '立ち去る' }, { id: 'start', label: '起動する' }]);
      } else {
        this.puzzle(p, 'anchor:memory', label, ['認識補正片をかざすと、四つの紋章が浮かんだ。', ...CRESTS.map((c) => `${c}: ${c === a.crest ? '輪郭がまったく揺らがない' : '輪郭がわずかに揺らいでいる'}`)],
          [{ id: '', label: '立ち去る' }, ...CRESTS.map((c) => ({ id: c, label: `${c}を選ぶ` }))]);
      }
      return true;
    }
    for (const pl of rf.pillars ?? []) if (close(pl)) {
      if (this.sealBroken || rlyehHas(ms, RLYEH_KEYS.gatekeeper)) { this.info(p, '封印柱', ['封印柱は停止している。']); return true; }
      if (!this.pillarsLit.has(pl.id)) {
        this.pillarsLit.add(pl.id);
        const total = rf.pillars!.length;
        for (const m of this.players.values()) this.host.send(m.id, { t: 'notice', level: 'info', text: `封印柱を起動した（${this.pillarsLit.size}/${total}）` });
        if (this.pillarsLit.size >= total) {
          this.sealBroken = true;
          const boss = this.dungeon!.floors[this.floor - 1]!.boss_enemy_id;
          const text = (boss && this.content.enemy.get(boss)?.seal?.broken_text) ?? '封印が解けた';
          for (const m of this.players.values()) this.host.send(m.id, { t: 'notice', level: 'warn', text });
        }
        for (const m of this.players.values()) this.host.send(m.id, { t: 'pois', pois: this.poisFor(m) });
      } else this.host.send(p.id, { t: 'notice', level: 'info', text: 'この封印柱は起動している' });
      return true;
    }
    for (const stn of rf.stones ?? []) if (close(stn)) {
      if (rlyehHas(ms, RLYEH_KEYS.resonance)) { this.host.send(p.id, { t: 'notice', level: 'info', text: '共鳴石は静まっている' }); return true; }
      if (stn.mark === a.stones[p.rlyehStone]) {
        p.rlyehStone += 1;
        this.host.send(p.id, { t: 'notice', level: 'info', text: `「${stn.mark}」の共鳴石が波紋を広げた（${p.rlyehStone}/${a.stones.length}）` });
        if (p.rlyehStone >= a.stones.length) { p.rlyehStone = 0; this.shareFlag(RLYEH_KEYS.resonance, '深淵の呼び声に応えた。隠された部屋の封が解けた'); }
      } else {
        p.rlyehStone = 0;
        this.spawnFail(rf, p);
        this.host.send(p.id, { t: 'notice', level: 'warn', text: '共鳴石が濁り、入力がリセットされた。何かが近づいてくる' });
      }
      return true;
    }
    if (rf.bonus && close(rf.bonus)) {
      if (!rlyehHas(ms, RLYEH_KEYS.resonance)) { this.info(p, '封じられた扉', ['波紋の紋様が刻まれた扉。深淵の呼び声に応えると開くようだ。']); return true; }
      const key = `rbonus:${this.dungeon!.dungeon_id}:${this.floor}`;
      if (p.st.claimed.includes(key)) { this.host.send(p.id, { t: 'notice', level: 'info', text: 'すでに開封済みです' }); return true; }
      this.openChest(p, key, rf.bonus.items);
      return true;
    }
    return this.skyeyeInteract(p, rf, close);
  }

  // ------------------------------------------------------------ 暗き天を照らす者の試練（資料23）
  private skyAnswers(p: PlayerEnt) { return skyeyeAnswers(p.st.id, skyeyeRuns(p.st)); }

  private skyeyeInteract(p: PlayerEnt, rf: RlyehFloorDef, close: (pt: PointDef, r?: number) => boolean): boolean {
    const a = this.skyAnswers(p);
    const ms = this.memberStates();
    for (const [i, l] of (rf.lights ?? []).entries()) if (close(l)) {
      if (rlyehHas(ms, SKYEYE_KEYS.beach)) { this.info(p, LIGHT_LABELS[i]!, ['灯火の観測は終わっている。', ...lightLines(a, i)]); return true; }
      this.puzzle(p, `light:${i}`, LIGHT_LABELS[i]!, [...lightLines(a, i), '水面に映るものだけが本物の灯火だ。'], [{ id: '', label: '立ち去る' }, { id: 'touch', label: 'この灯火を観測する' }]);
      return true;
    }
    for (const [i, sh] of (rf.shadows ?? []).entries()) if (close(sh)) {
      if (rlyehHas(ms, SKYEYE_KEYS.corridor)) { this.info(p, SHADOW_LABELS[i]!, ['正しい通路はすでに見つけている。']); return true; }
      this.puzzle(p, `shadow:${i}`, SHADOW_LABELS[i]!, [...shadowLines(a, i), '本物の通路の影は、あなたの動きに合わせて一貫して向きを変える。'], [{ id: '', label: '立ち去る' }, { id: 'enter', label: 'この通路へ進む' }]);
      return true;
    }
    for (const dv of rf.devices ?? []) if (close(dv)) {
      if (rlyehHas(ms, SKYEYE_KEYS.tower)) { this.host.send(p.id, { t: 'notice', level: 'info', text: '観測装置は静かに光っている' }); return true; }
      p.skyStar ??= 0;
      if (dv.star === a.stars[p.skyStar]) {
        p.skyStar += 1;
        this.host.send(p.id, { t: 'notice', level: 'info', text: `${dv.star}の観測装置が起動した（${p.skyStar}/${a.stars.length}）` });
        if (p.skyStar >= a.stars.length) { p.skyStar = 0; this.skyCorrect(p, SKYEYE_KEYS.tower, '星辰盤と同じ並びで装置が起動した。次の区画で腕の監視範囲が見えるようになった'); }
      } else {
        p.skyStar = 0;
        this.skyWrong(p, rf, `${dv.star}の装置が濁った光を返した。入力がリセットされた。星辰盤の投影を見直そう`);
      }
      return true;
    }
    if (rf.core_device && close(rf.core_device)) {
      if (rlyehHas(ms, SKYEYE_KEYS.garden)) { this.info(p, '中央の観測装置', ['装置はすでに起動している。']); return true; }
      this.skyCorrect(p, SKYEYE_KEYS.garden, '中央の観測装置を起動した。腕の監視が弱まり、祭壇への道が開いた');
      return true;
    }
    for (const pd of rf.pedestals ?? []) if (close(pd)) {
      const title = { reflection: '反射の台座', shadow: '影の台座', star: '星辰の台座' }[pd.slot];
      if (rlyehHas(ms, SKYEYE_KEYS.altar) || p.st.claimed.includes(`${SKYEYE_PREFIX}pedestal:${pd.slot}`)) { this.info(p, title, ['台座には紫色の光が宿っている。']); return true; }
      const q = { reflection: '水面に映っていた灯火はどれか。', shadow: 'あなたの動きに従った影はどの通路にあったか。', star: '星辰盤が最後に示した星はどれか。' }[pd.slot];
      const opts = pd.slot === 'reflection' ? LIGHT_LABELS.map((l, k) => ({ id: String(k), label: l }))
        : pd.slot === 'shadow' ? SHADOW_LABELS.map((l, k) => ({ id: String(k), label: l }))
        : STAR_NAMES.map((n) => ({ id: n, label: n }));
      const misses = p.skyMiss?.[pd.slot] ?? 0;
      this.puzzle(p, `pedestal:${pd.slot}`, title, [q, ...(misses ? [altarHint(pd.slot, misses)] : [])], [{ id: '', label: '立ち去る' }, ...opts]);
      return true;
    }
    if (rf.stabilizer && close(rf.stabilizer)) {
      const sd = this.sanity();
      if (!sd?.stabilizer) return false;
      if (p.sanStab) { this.info(p, '観測安定装置', ['この区画の装置はもう使った。区画に入り直すと再び使える。']); return true; }
      p.sanStab = true;
      this.lowerSan(p, sd.stabilizer, '観測安定装置');
      this.host.send(p.id, { t: 'notice', level: 'info', text: '観測安定装置が星の揺らぎを鎮めた' });
      return true;
    }
    if (rf.safe_area && close(rf.safe_area, rf.safe_area.r)) {
      this.info(p, '安全地帯', ['星の光がわずかに残る観測床。この円の中で待つと、SAN値がゆっくり下がる。']);
      return true;
    }
    return false;
  }

  /** a solved gimmick: the flag for everyone present, and SAN falls for the solver */
  private skyCorrect(p: PlayerEnt, key: string, text: string) {
    this.shareFlag(key, text);
    const sd = this.sanity();
    if (sd?.correct) this.lowerSan(p, sd.correct, '正しい観測');
  }

  /** a wrong answer: SAN rises (capped per floor entry), and the gimmick's guard may appear */
  private skyWrong(p: PlayerEnt, rf: RlyehFloorDef, text: string) {
    const sd = this.sanity();
    this.host.send(p.id, { t: 'notice', level: 'warn', text });
    if (rf.fail_enemy_id) this.spawnFail(rf, p);
    if (!sd?.wrong) return;
    p.sanWrong = (p.sanWrong ?? 0) + 1;
    if (p.sanWrong <= (sd.wrong_cap_per_floor ?? 99)) this.addSan(p, sd.wrong, 'wrong');
  }

  private lowerSan(p: PlayerEnt, amount: number, reason: string) {
    const before = p.st.trial_san ?? 0;
    if (before <= 0 || amount <= 0) return;
    p.st.trial_san = Math.max(0, before - amount);
    p.sanReason = `${reason}（-${Math.round(before - p.st.trial_san)}）`;
    p.sanBand = sanBand(p.st.trial_san);
    p.selfDirty = true;
  }

  private skyeyeAnswer(p: PlayerEnt, rf: RlyehFloorDef, key: string, choice: string, close: (pt: PointDef) => boolean) {
    const a = this.skyAnswers(p);
    const ms = this.memberStates();
    const [kind, arg] = key.split(':');
    const i = Number(arg);
    if (kind === 'light' && rf.lights) {
      const l = rf.lights[i];
      if (!l || !Number.isInteger(i) || !close(l) || choice !== 'touch') throw new GameError('CONFLICT', '灯火から離れています');
      if (rlyehHas(ms, SKYEYE_KEYS.beach)) return;
      if (i === a.light) this.skyCorrect(p, SKYEYE_KEYS.beach, '観測ログ：反射は虚空を欺けない');
      else this.skyWrong(p, rf, '灯火に触れた瞬間、光が消えた。偽の灯火だった');
      return;
    }
    if (kind === 'shadow' && rf.shadows) {
      const sh = rf.shadows[i];
      if (!sh || !Number.isInteger(i) || !close(sh) || choice !== 'enter') throw new GameError('CONFLICT', '通路から離れています');
      if (rlyehHas(ms, SKYEYE_KEYS.corridor)) return;
      if (i === a.shadow) this.skyCorrect(p, SKYEYE_KEYS.corridor, '影の通路を抜けた。回廊の奥への道が開いた');
      else { this.skyWrong(p, rf, '偽の通路だった'); this.toFloorEntry(p, '通路は回廊の入口へつながっていた。進行は失われていない'); }
      return;
    }
    if (kind === 'pedestal' && rf.pedestals) {
      const pd = rf.pedestals.find((x) => x.slot === arg);
      if (!pd || !close(pd)) throw new GameError('CONFLICT', '台座から離れています');
      if (rlyehHas(ms, SKYEYE_KEYS.altar)) return;
      const ok = pd.slot === 'reflection' ? choice === String(a.light) : pd.slot === 'shadow' ? choice === String(a.shadow) : choice === a.stars[a.stars.length - 1];
      if (!ok) {
        p.skyMiss = { ...(p.skyMiss ?? {}), [pd.slot]: (p.skyMiss?.[pd.slot] ?? 0) + 1 };
        this.skyWrong(p, rf, '台座の光が揺らぎ、答えを拒んだ');
        return;
      }
      grantFlag([p.st], `${SKYEYE_PREFIX}pedestal:${pd.slot}`);
      p.selfDirty = true;
      this.host.send(p.id, { t: 'notice', level: 'info', text: '台座に紫色の光が宿った' });
      if (rf.pedestals.every((x) => p.st.claimed.includes(`${SKYEYE_PREFIX}pedestal:${x.slot}`))) this.skyCorrect(p, SKYEYE_KEYS.altar, '祭壇の上空に紫色の円環が開いた。最終区画へ進める');
      else this.host.send(p.id, { t: 'pois', pois: this.poisFor(p) });
      return;
    }
    throw new GameError('VALIDATION_ERROR');
  }

  private rlyehAnswer(p: PlayerEnt, key: string, choice: string) {
    const rf = this.rlyehFloor();
    if (!rf || !choice) return;
    const close = (pt: PointDef) => Math.hypot(pt.x + 0.5 - p.st.pos.x, pt.y + 0.5 - p.st.pos.y) <= INTERACT_RADIUS + 0.4;
    const a = rlyehAnswers(p.st.id);
    const ms = this.memberStates();
    const [kind, arg] = key.split(':');
    const i = Number(arg);
    if (kind === 'valve' && rf.valves) {
      const v = rf.valves[i];
      if (!v || !Number.isInteger(i) || !close(v) || choice !== 'open') throw new GameError('CONFLICT', '弁から離れています');
      if (rlyehHas(ms, RLYEH_KEYS.tide)) return;
      this.engineFlow = { ...FLOW_VEC[v.flow] };
      this.engineFlowUntil = 0;
      for (const m of this.players.values()) this.host.send(m.id, { t: 'notice', level: 'info', text: FLOW_EFFECT[v.flow] });
      if (v.flow === a.tide[p.rlyehStep]) {
        p.rlyehStep += 1;
        if (p.rlyehStep >= a.tide.length) { p.rlyehStep = 0; this.shareFlag(RLYEH_KEYS.tide, '潮汐記憶機関が再起動した。「潮汐機関の記録片」を手に入れた'); }
        else this.host.send(p.id, { t: 'notice', level: 'info', text: `制御盤の灯りがひとつ点いた（${p.rlyehStep}/${a.tide.length}）` });
      } else {
        p.rlyehStep = 0;
        this.engineFlow = { x: -2.4, y: 0 };
        this.engineFlowUntil = this.now + 3000;
        this.spawnFail(rf, p);
        this.host.send(p.id, { t: 'notice', level: 'warn', text: '流れが乱れ、強い逆流が起きた。制御盤の灯りが消えた。壁の波形を見直そう' });
      }
      return;
    }
    if (kind === 'mirror' && rf.mirrors) {
      const m = rf.mirrors[i];
      if (!m || !Number.isInteger(i) || !close(m) || !(MIRROR_DIRS as readonly string[]).includes(choice)) throw new GameError('CONFLICT', '反射盤から離れています');
      if (rlyehHas(ms, RLYEH_KEYS.star)) return;
      this.mirrorSet.set(i, choice);
      this.host.send(p.id, { t: 'notice', level: 'info', text: `第${i + 1}の反射盤を${choice}へ向けた（${this.mirrorSet.size}/${rf.mirrors.length}）` });
      if (this.mirrorSet.size < rf.mirrors.length) return;
      if (rf.mirrors.every((_, k) => this.mirrorSet.get(k) === a.mirrors[k])) this.shareFlag(RLYEH_KEYS.star, '三本の光が祭壇の中央に集まった。「星辰観測記録」を手に入れた');
      else {
        this.mirrorSet.clear();
        this.spawnFail(rf, p);
        for (const o of this.players.values()) this.host.send(o.id, { t: 'notice', level: 'warn', text: '光が逸れ、守護像が起動した。反射盤の向きが元に戻った' });
      }
      return;
    }
    if (kind === 'door' && rf.doors) {
      const d = rf.doors[i];
      if (!d || !Number.isInteger(i) || !close(d) || choice !== 'enter') throw new GameError('CONFLICT', '扉から離れています');
      if (rlyehHas(ms, RLYEH_KEYS.perception)) return;
      if (i === a.door) this.shareFlag(RLYEH_KEYS.perception, '紋様のつながる通路を抜けた。「認識補正片」を手に入れた');
      else this.toFloorEntry(p, '扉の先は回廊の入口につながっていた。回収物と進行は失われていない');
      return;
    }
    if (kind === 'anchor' && rf.anchors) {
      const an = rf.anchors.find((x) => x.anchor === arg);
      if (!an || !close(an)) throw new GameError('CONFLICT', '錨点から離れています');
      const doneKey = an.anchor === 'tide' ? RLYEH_KEYS.anchorTide : an.anchor === 'star' ? RLYEH_KEYS.anchorStar : RLYEH_KEYS.anchorMemory;
      const needKey = an.anchor === 'tide' ? RLYEH_KEYS.tide : an.anchor === 'star' ? RLYEH_KEYS.star : RLYEH_KEYS.perception;
      if (rlyehHas(ms, doneKey)) return;
      if (!rlyehHas(ms, needKey)) throw new GameError('CONFLICT', `「${ANCHOR_RECORD[an.anchor]}」が必要です`);
      let ok = false;
      if (an.anchor === 'tide') ok = choice === 'start' && this.tideState()?.phase === 'still';
      else if (an.anchor === 'star') ok = choice === 'start' && starsAligned(this.now);
      else ok = choice === a.crest;
      if (!ok) {
        this.host.send(p.id, { t: 'notice', level: 'warn', text: an.anchor === 'tide' ? '流れが強く、錨点が定まらない。流れが止まった瞬間に起動しよう' : an.anchor === 'star' ? '光がずれていて、錨点が定まらない。三つの光が並んだ瞬間に起動しよう' : '紋章が揺らぎ、錨点は反応しなかった' });
        return;
      }
      this.shareFlag(doneKey, `${ANCHOR_LABELS[an.anchor]}が安定した`);
      const pr = rlyehProgress(this.memberStates());
      if (pr.anchors.tide && pr.anchors.star && pr.anchors.memory) for (const o of this.players.values()) this.host.send(o.id, { t: 'notice', level: 'info', text: '三つの錨点が安定し、祭壇への道が固定された' });
      return;
    }
    return this.skyeyeAnswer(p, rf, key, choice, close);
  }

  /** attack begins: safe spots, decoys and delayed impacts are fixed now, so previews and hits use the same state */
  private onWindupStart(e: EnemyEnt, a: EnemyAttackDef, t: PlayerEnt) {
    const w = e.windup!;
    if (a.safe_spots) {
      const s = a.safe_spots;
      const rf = this.rlyehFloor();
      const cx = rf?.tide_arena ? this.map.width / 2 : e.x, cy = rf?.tide_arena ? this.map.height / 2 : e.y;
      const base = this.rng() * Math.PI * 2;
      const zones: { x: number; y: number; r: number; fake: boolean }[] = [];
      const n = s.count + s.fakes;
      const order = [...Array(n).keys()].sort(() => this.rng() - 0.5);
      for (let k = 0; k < n; k++) {
        const ang = base + (order[k]! * Math.PI * 2) / n;
        let x = cx + Math.cos(ang) * s.distance, y = cy + Math.sin(ang) * s.distance;
        if (!this.walkable(null, x, y)) { x = cx + Math.cos(ang) * s.distance * 0.6; y = cy + Math.sin(ang) * s.distance * 0.6; }
        zones.push({ x, y, r: s.radius, fake: k >= s.count });
      }
      this.safeZones = { src: e.id, zones, drift: !!s.drift };
      if (s.count >= 3) this.tideHoldUntil = w.hitAt + 500;
    }
    if (a.decoys) {
      for (let k = 0; k < a.decoys.count; k++) {
        const ang = this.rng() * Math.PI * 2;
        const d = this.spawnEnemy(a.decoys.enemy_id, t.st.pos.x + Math.cos(ang) * 4, t.st.pos.y + Math.sin(ang) * 4, `decoy:${e.id}`, null);
        if (d) { d.expireAt = this.now + a.decoys.life_ms; d.target = t.id; d.state = 'chase'; }
      }
      const sd = this.sanity();
      if (sd) for (const p of this.players.values()) if (Math.hypot(p.st.pos.x - e.x, p.st.pos.y - e.y) <= sd.gaze_range) this.addSan(p, sd.phantom, 'phantom');
      this.blinkNear(e, t);
      w.ox = e.x; w.oy = e.y; w.fx = t.st.pos.x - e.x; w.fy = t.st.pos.y - e.y;
    }
    if (a.spokes && a.spokes.count > 1) {
      // 雷槍放射: the same line in several directions at once, with gaps between the spokes
      const base = Math.atan2(w.fy, w.fx);
      for (let k = 1; k < a.spokes.count; k++) {
        const ang = base + (k * Math.PI * 2) / a.spokes.count;
        this.impacts.push({ id: uid('im'), src: e.id, x: e.x, y: e.y, r: 0, start: this.now, hitAt: w.hitAt, attack: { ...a, spokes: undefined }, stats: e.stats, shape: a.shape, fx: Math.cos(ang), fy: Math.sin(ang), early: true });
      }
    }
    if (a.volley) {
      for (let k = 0; k < a.volley.count; k++) {
        const ang = this.rng() * Math.PI * 2, rr = k === 0 ? 0 : a.volley.spread * (0.5 + this.rng() * 0.5);
        this.impacts.push({ id: uid('im'), src: e.id, x: t.st.pos.x + Math.cos(ang) * rr, y: t.st.pos.y + Math.sin(ang) * rr, r: a.volley.radius, start: this.now, hitAt: w.hitAt + k * a.volley.interval_ms, attack: a, stats: e.stats });
      }
    }
  }

  // ------------------------------------------------------------ SAN値（クトゥルフの試練）
  /** the trial's SAN settings when this room is one of its floors */
  private sanity(): SanityDef | null {
    return this.kind === 'dungeon' && this.dungeon?.sanity ? this.dungeon.sanity : null;
  }

  private hasAudience(p: PlayerEnt, sd: SanityDef): boolean { return !!p.st.skills[sd.required_skill_id]; }

  /** SAN rises. kind: attack (none with 神に謁見せしもの), ability / phantom (運 may shrug it off), aura / gaze / domain (continuous), sight, tablet */
  private sanLabels(sd: SanityDef): readonly string[] { return sd.labels?.length === 6 ? sd.labels : SAN_LABELS; }

  private addSan(p: PlayerEnt, amount: number, kind: 'attack' | 'ability' | 'phantom' | 'aura' | 'gaze' | 'domain' | 'sight' | 'tablet' | 'wrong' | 'fake') {
    const sd = this.sanity();
    if (!sd || amount <= 0 || p.st.life_state !== 'alive' || p.st.dungeon?.dungeon_id !== this.dungeon!.dungeon_id) return;
    const skill = this.hasAudience(p, sd);
    if (kind === 'attack' && skill) return;
    let mult = 1;
    const mdef = p.stats.magic_defense;
    // 魔法防御 = 精神干渉への抵抗: below the threshold every rise is multiplied, above it the continuous ones shrink
    if (mdef < sd.mdef_threshold) mult *= sd.low_mdef_multiplier;
    else if (kind === 'aura' || kind === 'gaze' || kind === 'domain') mult *= Math.max(0.4, sd.mdef_threshold / Math.max(1, mdef));
    if (skill && kind !== 'tablet' && kind !== 'sight' && kind !== 'wrong') mult *= 1 - sd.skill_resist_percent / 100;
    if ((kind === 'ability' || kind === 'phantom') && this.rng() * 100 < Math.min(sd.luck_resist_cap_percent, p.stats.luck * sd.luck_resist_percent_per_point)) {
      this.host.send(p.id, { t: 'notice', level: 'info', text: '精神干渉を振り払った' });
      return;
    }
    const before = p.st.trial_san ?? 0;
    const after = Math.min(100, before + amount * mult);
    p.st.trial_san = after;
    p.selfDirty = true;
    if (amount * mult >= 1) p.sanReason = `${SAN_REASONS[kind]}（+${Math.round(amount * mult)}）`;
    const band = sanBand(after);
    if (band > (p.sanBand ?? sanBand(before)) && after < 100) this.host.send(p.id, { t: 'notice', level: 'warn', text: `SAN値 ${Math.floor(after)}：${this.sanLabels(sd)[band]}` });
    p.sanBand = band;
    if (after >= 100 && sd.on_max === 'expel') {
      // 観測限界・試練失敗（資料23 §4-2）: no death and no permanent loss; the trial starts over from the entrance
      p.st.trial_san = 0;
      p.sanBand = 0;
      p.sanReason = undefined;
      resetSkyeye(p.st);
      p.st.dungeon_progress[this.dungeon!.dungeon_id] = { highest_floor: 1 };
      this.host.send(p.id, { t: 'notice', level: 'error', text: '観測が途切れた。試練失敗。黒天観測域から押し出された' });
      this.host.audit('trial_expel', p.id, { dungeon: this.dungeon!.dungeon_id, floor: this.floor });
      this.leaveDungeon(p, 'san_expel');
      return;
    }
    if (after >= 100) {
      // 発狂・試練失敗
      this.host.send(p.id, { t: 'notice', level: 'error', text: '神の存在を認識しきれず発狂した。試練失敗' });
      this.playerDies(p, { kind: 'madness', by: sd.boss_enemy_id });
      p.st.trial_san = 0;
      p.sanBand = 0;
    }
  }

  private abilitySan(e: EnemyEnt, a: EnemyAttackDef, p: PlayerEnt) {
    const sd = this.sanity();
    if (!sd || e.def.enemy_id !== sd.boss_enemy_id || p.st.life_state !== 'alive') return;
    // 多段ヒットは一度だけ加算（資料23 §4-3）
    p.sanAbility ??= new Map();
    if (this.now - (p.sanAbility.get(a.attack_id) ?? -1e9) < 1500) return;
    p.sanAbility.set(a.attack_id, this.now);
    this.addSan(p, a.san ?? sd.ability_default, 'ability');
  }

  private tabletSan(p: PlayerEnt, key: string) {
    const sd = this.sanity();
    if (!sd) return;
    p.sanTablets ??= new Set();
    if (p.sanTablets.has(key)) return;
    p.sanTablets.add(key);
    this.addSan(p, sd.tablet, 'tablet');
  }

  private tickSanity(dt: number) {
    // 永劫再生: any enemy with idle_regen heals while no player hits it
    for (const e of this.enemies.values()) {
      const r = e.def.idle_regen;
      if (!r || e.hp <= 0 || e.hp >= e.maxHp || this.now - (e.lastHitAt ?? -1e12) < r.after_ms) continue;
      // a player holding a charged attack nearby is attacking too: no regen while the charge builds
      if ([...this.players.values()].some((p) => p.chargeSince != null && p.st.life_state === 'alive' && Math.hypot(p.st.pos.x - e.x, p.st.pos.y - e.y) <= 16)) continue;
      e.regenCarry = (e.regenCarry ?? 0) + (e.maxHp * r.percent_per_sec * dt) / 100;
      const n = Math.floor(e.regenCarry);
      if (n > 0) { e.regenCarry -= n; e.hp = Math.min(e.maxHp, e.hp + n); if (e.hp >= e.maxHp) this.resetForm(e); }
    }
    const sd = this.sanity();
    if (!sd || dt <= 0) return;
    const boss = [...this.enemies.values()].find((e) => e.def.enemy_id === sd.boss_enemy_id && e.hp > 0);
    const rf = this.rlyehFloor();
    const hd = rf?.hands;
    const garden = hd && !rlyehHas(this.memberStates(), SKYEYE_KEYS.garden);
    for (const p of this.players.values()) {
      if (p.st.life_state !== 'alive') continue;
      if (this.floor === sd.domain_floor) this.addSan(p, (sd.domain_per_min * dt) / 60, 'domain');
      // 安全地帯で待機すると SAN 値が下がる
      const sa = rf?.safe_area;
      if (sa && sd.safe_per_sec && Math.hypot(sa.x + 0.5 - p.st.pos.x, sa.y + 0.5 - p.st.pos.y) <= sa.r) this.lowerSan(p, sd.safe_per_sec * dt, '安全地帯');
      // 無数の手の庭: a watching hand that sees the player raises SAN; pillars break its line of sight, hitting it pauses it
      if (garden) for (const e of this.enemies.values()) {
        if (!e.sourceKey.startsWith('hand:') || e.hp <= 0 || !this.handWatching(e, hd)) continue;
        if (Math.hypot(e.x - p.st.pos.x, e.y - p.st.pos.y) > hd.radius || !this.lineOfSight(e.x, e.y, p.st.pos.x, p.st.pos.y)) continue;
        this.addSan(p, hd.san_per_sec * dt, 'gaze');
      }
      if (!boss || p.st.life_state !== 'alive') continue;
      const d = Math.hypot(boss.x - p.st.pos.x, boss.y - p.st.pos.y);
      const seen = d <= sd.gaze_range && this.lineOfSight(boss.x, boss.y, p.st.pos.x, p.st.pos.y);
      if (seen && !p.sanSawBoss) {
        p.sanSawBoss = true;
        this.host.send(p.id, { t: 'notice', level: 'warn', text: `${sd.boss_name ?? 'クトゥルフ'}の姿を視認した。理解しようとするほど精神が削られる` });
        this.addSan(p, sd.first_sight, 'sight');
      }
      // 深淵の視線: while the god looks at this player; stone pillars and walls block it
      if (seen && boss.target === p.id) this.addSan(p, sd.gaze_per_sec * dt, 'gaze');
      // 精神汚染: stronger the closer
      if (d < sd.aura_radius) this.addSan(p, sd.aura_per_sec * (1 - d / sd.aura_radius) * dt, 'aura');
    }
  }

  private handWatching(e: EnemyEnt, hd: NonNullable<RlyehFloorDef['hands']>): boolean {
    if (this.now - (e.lastHitAt ?? -1e12) < hd.pause_ms) return false;
    return (this.now + (e.watchOffset ?? 0)) % (hd.watch_ms + hd.rest_ms) < hd.watch_ms;
  }

  private lastRlyehAt = 0;
  private tickRlyeh() {
    const prevAt = this.lastRlyehAt || this.now;
    this.lastRlyehAt = this.now;
    this.tickSanity(Math.min(0.25, (this.now - prevAt) / 1000));
    if (this.barriers.length) this.barriers = this.barriers.filter((b) => b.until > this.now);
    if (this.engineFlowUntil && this.now >= this.engineFlowUntil) { this.engineFlowUntil = 0; this.engineFlow = { x: 0, y: 0 }; }
    for (const e of this.enemies.values()) if (e.expireAt && this.now >= e.expireAt) this.enemies.delete(e.id);
    for (const im of [...this.impacts]) {
      if (this.now < im.hitAt) continue;
      this.impacts.splice(this.impacts.indexOf(im), 1);
      const ish: ShapeDef = im.shape ?? { kind: 'circle', radius: im.r };
      this.fxAll({ t: 'afx', kind: 'enemy', src: im.src, x: im.x, y: im.y, fx: im.fx ?? 1, fy: im.fy ?? 0, shape: ish, el: im.attack.element, range: im.shape ? im.attack.range : 0, ref: im.attack.attack_id, heavy: true });
      for (const p of this.players.values()) {
        if (p.st.life_state !== 'alive' || !inShape(ish, im.x, im.y, im.fx ?? 1, im.fy ?? 0, p.st.pos.x, p.st.pos.y, 0.35)) continue;
        if (this.now < p.iframesUntil) { this.fxAll({ t: 'fx', kind: 'miss', x: p.st.pos.x, y: p.st.pos.y, target: p.id }); continue; }
        const sp = this.content.species.get(p.st.species_id);
        const def: Defender = { stats: p.stats, primary: sp?.primary_attribute ?? 'none', weaknesses: sp?.weaknesses ?? [], resistances: sp?.resistances ?? {} };
        const dc0 = computeDamage({ power: im.power ?? im.attack.power, scaling: im.attack.scaling, element: im.attack.element, attacker: im.stats }, def, this.cfg, this.rng);
        const crit = dc0.crit;
        const damage = this.mdefLethal(this.enemies.get(im.src)?.def, p, dc0.damage);
        this.damagePlayer(p, damage, crit, { kind: 'enemy', by: im.src }, { element: im.attack.element, ranged: true, melee: false });
        const src = this.enemies.get(im.src);
        if (src) this.abilitySan(src, im.attack, p);
      }
    }
    this.tickStorm(Math.min(0.25, (this.now - prevAt) / 1000));
    if (this.safeZones?.drift) {
      // 逆潮の檻: the safe spots move slowly around the altar
      const cx = this.map.width / 2, cy = this.map.height / 2, da = 0.35 * Math.min(0.25, (this.now - prevAt) / 1000);
      for (const z of this.safeZones.zones) {
        const ang = Math.atan2(z.y - cy, z.x - cx) + da, d = Math.hypot(z.x - cx, z.y - cy);
        z.x = cx + Math.cos(ang) * d; z.y = cy + Math.sin(ang) * d;
      }
    }
    // 深海からの脈動: hidden entrances are found by chance while exploring (資料 §2-1)
    if (this.kind === 'field') for (const d of this.region.dungeon_entrances) {
      const dv = d.discover;
      if (!dv || !this.entranceOpen({ event_id: d.event_id })) continue;
      for (const p of this.players.values()) {
        if (p.st.life_state !== 'alive' || p.st.claimed.includes(dv.flag) || !dv.requires_visited.every((r) => p.st.visited_regions.includes(r))) continue;
        if (!p.lastDiscoverRoll) { p.lastDiscoverRoll = this.now; continue; }
        if (this.now - p.lastDiscoverRoll < (dv.interval_ms ?? 60000)) continue;
        p.lastDiscoverRoll = this.now;
        if (this.rng() >= dv.chance_per_min) continue;
        p.st.claimed.push(dv.flag);
        p.selfDirty = true;
        this.host.markDirty(p.id, true);
        this.host.send(p.id, { t: 'notice', level: 'warn', text: dv.text });
        this.host.send(p.id, { t: 'pois', pois: this.poisFor(p) });
        this.host.audit('rlyeh_flag', p.id, { key: dv.flag });
      }
    }
  }

  /** part of resolving an enemy hit: barrier, pull, opening. Returns true when the player is protected by a real safe spot. */
  private inSafeSpot(e: EnemyEnt, p: PlayerEnt): boolean {
    const sz = this.safeZones;
    if (!sz || sz.src !== e.id) return false;
    return sz.zones.some((z) => !z.fake && Math.hypot(p.st.pos.x - z.x, p.st.pos.y - z.y) <= z.r);
  }

  private afterEnemyHit(e: EnemyEnt, a: EnemyAttackDef, w: { ox: number; oy: number; fx: number; fy: number }, evaded: boolean) {
    if (this.safeZones?.src === e.id) this.safeZones = null;
    if (a.barrier_ms && a.shape.kind === 'line') {
      const d = Math.hypot(w.fx, w.fy) || 1, ux = w.fx / d, uy = w.fy / d;
      const b = { x0: w.ox + ux * 0.8, y0: w.oy + uy * 0.8, x1: w.ox + ux * a.shape.length, y1: w.oy + uy * a.shape.length, w: Math.min(0.9, a.shape.width), until: this.now + a.barrier_ms };
      // 同じ場所へ連続設置しない / 必ず通行できる幅を残す (at most two lines at a time)
      const mx = (b.x0 + b.x1) / 2, my = (b.y0 + b.y1) / 2;
      if (!this.barriers.some((o) => Math.hypot((o.x0 + o.x1) / 2 - mx, (o.y0 + o.y1) / 2 - my) < 2.5)) {
        this.barriers.push(b);
        while (this.barriers.length > 2) this.barriers.shift();
        for (const p of this.players.values()) if (segDist(p.st.pos.x, p.st.pos.y, b) < b.w / 2 + 0.3) this.rescueStuck(p);
      }
    }
    if (a.opening_ms && evaded) {
      e.recoverUntil = this.now + a.opening_ms;
      for (const p of this.players.values()) if (this.near(p, e.x, e.y)) this.host.send(p.id, { t: 'notice', level: 'info', text: `${e.def.display_name}が大きく体勢を崩した` });
    }
  }

  private pullPlayer(p: PlayerEnt, e: EnemyEnt, amount: number) {
    const dx = e.x - p.st.pos.x, dy = e.y - p.st.pos.y, d = Math.hypot(dx, dy) || 1;
    const steps = Math.ceil(Math.abs(amount) * 4);
    for (let k = 0; k < steps; k++) {
      const nx = p.st.pos.x + (dx / d) * (amount / steps), ny = p.st.pos.y + (dy / d) * (amount / steps);
      if (Math.hypot(e.x - nx, e.y - ny) < 1 || !this.walkable(p, nx, ny)) break;
      p.st.pos = { x: nx, y: ny };
    }
    p.selfDirty = true;
  }

  private groupAggro(e: EnemyEnt, target: string) {
    if (!e.def.ai_profile.group) return;
    for (const o of this.enemies.values()) {
      if (o === e || o.def.enemy_id !== e.def.enemy_id || o.target) continue;
      if (Math.hypot(o.x - e.x, o.y - e.y) <= 8) { o.target = target; o.state = 'chase'; o.targetSince = this.now; }
    }
  }

  private killEnemy(e: EnemyEnt, killer: PlayerEnt) {
    this.enemies.delete(e.id);
    if (e.sourceKey.startsWith('boss:')) this.bossRespawnAt.set(e.sourceKey, this.now + e.def.respawn_sec * 1000);
    const isBoss = e.def.enemy_class !== 'normal' && e.def.enemy_class !== 'strong' && e.def.enemy_class !== 'rare';
    // §77: equal split among eligible party members present; remainder in deterministic order
    const eligible = (killer.partyId
      ? [...this.players.values()].filter((o) => o.partyId === killer.partyId)
      : [killer]
    ).filter((o) => o.st.life_state === 'alive' && Math.hypot(o.st.pos.x - e.x, o.st.pos.y - e.y) <= this.cfg.party.exp_share_radius).sort((a, b) => a.id.localeCompare(b.id));
    if (!eligible.includes(killer) && killer.st.life_state === 'alive') eligible.push(killer);
    const total = e.def.no_extra_rewards ? 0 : e.def.exp_reward;
    const share = eligible.length ? Math.floor(total / eligible.length) : 0;
    let rem = eligible.length ? total - share * eligible.length : 0;
    for (const o of eligible) {
      const amt = share + (rem > 0 ? 1 : 0);
      if (rem > 0) rem -= 1;
      this.recordDefeat(o, e, isBoss);
      const r = grantExperience(o.st, amt, this.ctx(o));
      if (r.levelsGained > 0) {
        this.fxAll({ t: 'fx', kind: 'levelup', x: o.st.pos.x, y: o.st.pos.y, target: o.id, value: o.st.level });
        o.stats = this.effectiveStats(o);
        discoverHiddenEvolutions(o.st, o.account, this.ctx(o));
        this.host.markAccountDirty(o.userId);
      }
      this.checkAchievements(o);
      o.selfDirty = true;
      this.host.markDirty(o.id, r.levelsGained > 0);
    }
    // drops are rolled once on the server and appear in the world (§15, §78)
    const firstKill = (killer.st.records.defeats[e.def.enemy_id] ?? 0) <= 1;
    const clock = worldClock(this.region.region_id, this.content, this.now, this.cfg);
    for (const d of e.def.no_extra_rewards ? [] : e.def.drops) {
      if (d.type === 'first_kill' && !firstKill) continue;
      if (d.type === 'conditional' && d.condition) {
        if (d.condition.weather?.length && (!clock.weather || !d.condition.weather.includes(clock.weather))) continue;
        if (d.condition.periods?.length && !d.condition.periods.includes(clock.period)) continue;
      }
      if (d.type !== 'guaranteed' && this.rng() >= d.chance) continue;
      const qty = d.min + Math.floor(this.rng() * (d.max - d.min + 1));
      if (!this.content.item.has(d.item_id) || !isActive(this.content, 'item', d.item_id) || qty <= 0) continue;
      const id = uid('d');
      this.drops.set(id, { id, item_id: d.item_id, qty, x: e.x + (this.rng() - 0.5), y: e.y + (this.rng() - 0.5), expiresAt: this.now + this.cfg.world.world_drop_lifetime_sec * 1000, claimedBy: null });
    }
    // 資料20: recipes are found as drops — a small chance per kill (bosses more), a recipe of the enemy's element when there is one
    const pool = this.content.recipe_pool;
    if (pool && pool.get('*')!.length && !e.def.no_extra_rewards) {
      const boss = this.isBoss(e);
      if (this.rng() < (boss ? this.cfg.world.recipe_drop_chance_boss : this.cfg.world.recipe_drop_chance)) {
        const own = e.def.attributes.flatMap((a) => pool.get(a) ?? []);
        const list = own.length ? own : pool.get('*')!;
        const item_id = list[Math.floor(this.rng() * list.length)]!;
        if (isActive(this.content, 'item', item_id)) {
          const id = uid('d');
          this.drops.set(id, { id, item_id, qty: 1, x: e.x + (this.rng() - 0.5), y: e.y + (this.rng() - 0.5), expiresAt: this.now + this.cfg.world.world_drop_lifetime_sec * 1000, claimedBy: null });
        }
      }
    }
    // dungeon boss floor clear: first-clear reward per character (one time), special exit
    if (this.kind === 'dungeon' && this.dungeon && e.sourceKey === 'dungeon_boss') {
      this.bossDefeatedThisEntry = true;
      const f = this.dungeon.floors[this.floor - 1]!;
      if (f.rlyeh?.area === 'gate') this.shareFlag(RLYEH_KEYS.gatekeeper, '深淵の門番が崩れ落ち、封印柱が停止した');
      if (f.rlyeh?.area === 'altar') {
        this.shareFlag(RLYEH_KEYS.boss, 'クトゥルフが海底へ沈んでいった');
        for (const o of this.players.values()) if (!o.st.claimed.includes(`first:${this.dungeon.dungeon_id}:${this.floor}`)) grantFlag([o.st], RLYEH_KEYS.reward);
      }
      for (const d of [...this.enemies.values()]) if (d.sourceKey.startsWith('decoy:')) this.enemies.delete(d.id);
      this.barriers = [];
      this.impacts = [];
      // owner decision 2026-12-16: the first-clear reward is handed out again on every clear; the first-clear record stays one-time
      for (const o of this.players.values()) {
        const key = `first:${this.dungeon.dungeon_id}:${this.floor}`;
        const first = !o.st.claimed.includes(key);
        if (first) o.st.claimed.push(key);
        if (!first && !f.first_clear_reward.length) continue;
        const got: string[] = [];
        for (const it of f.first_clear_reward) {
          const n = addItem(o.st, it.item_id, it.qty, this.ctx(o));
          if (n > 0) got.push(`${itemLabel(this.content, it.item_id, o.account.discovered_species).name} ×${n}`);
        }
        o.selfDirty = true;
        this.host.markDirty(o.id, true);
        const head = first ? '初回踏破報酬' : '踏破報酬';
        this.host.send(o.id, { t: 'notice', level: 'info', text: got.length ? `${head}: ${got.join('、')}` : f.first_clear_reward.length ? `${head}は所持上限のため受け取れませんでした` : `${head}を獲得しました` });
      }
      if (f.rlyeh?.area === 'center') for (const o of this.players.values()) {
        // 試練の踏破: SAN とこの試練の進行は終了時に初期化（資料23 §4-1）。次の挑戦は新しい観測パターンになる
        resetSkyeye(o.st);
        o.st.trial_san = 0;
        o.sanReason = undefined;
        o.selfDirty = true;
        this.host.markDirty(o.id, true);
        this.host.send(o.id, { t: 'notice', level: 'info', text: '暗き天を照らす者の瞳が閉じ、星の光が戻ってきた' });
      }
      for (const o of this.players.values()) this.host.send(o.id, { t: 'pois', pois: this.poisFor(o) });
    }
  }

  private recordDefeat(o: PlayerEnt, e: EnemyEnt, isBoss: boolean) {
    const r = o.st.records;
    r.defeats[e.def.enemy_id] = (r.defeats[e.def.enemy_id] ?? 0) + 1;
    if (e.def.species_id !== e.def.enemy_id) r.defeats[e.def.species_id] = (r.defeats[e.def.species_id] ?? 0) + 1;
    r.total_defeats += 1;
    if (isBoss) r.boss_defeats += 1;
    if (discoverSpecies(o.account, e.def.species_id, this.content)) this.host.markAccountDirty(o.userId);
  }

  private checkAchievements(o: PlayerEnt) {
    const got = evaluateAchievements(o.st, o.account, this.content, isoNow(this.now));
    if (got.length) {
      this.host.markAccountDirty(o.userId);
      for (const id of got) this.host.send(o.id, { t: 'notice', level: 'info', text: `実績「${this.content.achievement.get(id)?.display_name ?? id}」を達成しました` });
    }
  }

  // ------------------------------------------------------------ player damage, death, duels
  /** トール: a hit is lethal when the target has too few points in 魔法防御 */
  private mdefLethal(def: EnemyDef | undefined, p: PlayerEnt, damage: number): number {
    const need = def?.lethal_unless_mdef_alloc;
    if (!need || (p.st.alloc.magic_defense ?? 0) >= need) return damage;
    return Math.max(damage, maxHpMp(p.st, this.ctx(p)).hp * 100);
  }

  private damagePlayer(o: PlayerEnt, dmg: number, crit: boolean, src: { kind: 'enemy' | 'pvp' | 'duel' | 'terrain' | 'status'; by: string }, meta: { element?: Element; ranged?: boolean; melee?: boolean } = {}) {
    if (o.st.life_state !== 'alive') return;
    if (o.statuses.has('petrify')) dmg = Math.max(1, Math.floor(dmg * 0.5));
    if (src.kind !== 'terrain' && src.kind !== 'status') {
      dmg = this.mitigate(o, dmg, meta);
      o.u.lastHurtAt = this.now;
    }
    const cg = this.dungeon?.charge;
    if (cg && src.kind === 'enemy' && meta.element === cg.element && this.kind === 'dungeon') dmg = this.chargeHit(o, cg, dmg);
    if (src.kind !== 'terrain' && src.kind !== 'status') o.lastCombatAt = this.now;
    if (src.kind === 'pvp' || src.kind === 'duel') o.lastPvpAt = this.now;
    if (src.kind === 'duel' && o.st.hp - dmg <= 0) {
      o.st.hp = 1;
      this.fxAll({ t: 'fx', kind: crit ? 'crit' : 'hit', x: o.st.pos.x, y: o.st.pos.y, value: dmg, target: o.id });
      if (o.duelId) this.endDuel(o.duelId, src.by, 'hp_zero');
      return;
    }
    o.st.hp = Math.max(0, o.st.hp - dmg);
    o.selfDirty = true;
    this.fxAll({ t: 'fx', kind: crit ? 'crit' : 'hit', x: o.st.pos.x, y: o.st.pos.y, value: dmg, target: o.id });
    if (o.st.hp <= 0) { this.playerDies(o, src); return; }
    const eh = this.trig(o, 'emergency_heal');
    if (eh && o.u.usesHeal < eh.uses && src.kind !== 'terrain' && src.kind !== 'status') {
      const m = maxHpMp(o.st, this.ctx(o));
      if (o.st.hp <= m.hp / 2) {
        o.u.usesHeal++;
        this.restoreHpMp(o, eh.heal_percent, 0);
        o.buffs = o.buffs.filter((b) => b.until > this.now && b.stat !== 'speed');
        o.buffs.push({ stat: 'speed', percent: eh.speed_percent, until: this.now + eh.duration_ms });
        o.stats = this.effectiveStats(o);
      }
    }
  }

  private playerDies(o: PlayerEnt, src: { kind: string; by: string }) {
    if (o.duelId) this.endDuel(o.duelId, null, 'cancelled');
    if (!die(o.st, { nowMs: this.now })) return; // only once
    o.deathAt = this.now;
    o.statuses.clear();
    o.buffs = [];
    o.u = { ...newUniqueRt(), skillUses: o.u.skillUses };
    o.attackHeld = false;
    o.moveDir = null; o.moveVec = null;
    for (const e of this.enemies.values()) if (e.target === o.id) { e.target = null; e.state = 'return'; }
    this.fxAll({ t: 'fx', kind: 'death', x: o.st.pos.x, y: o.st.pos.y, target: o.id });
    this.host.audit('death', o.id, { cause: src.kind, by: src.by, region: this.region.region_id, dungeon: this.dungeon?.dungeon_id ?? null });
    this.host.markDirty(o.id, true);
    o.selfDirty = true;
    this.sendDeath(o);
  }

  private sendDeath(o: PlayerEnt) {
    this.host.send(o.id, {
      t: 'death',
      options: revivalOptions(o.st, this.ctx(o)).map((x) => ({ item_id: x.item_id, name: x.name, priority: x.priority })),
      in_dungeon: !!o.st.death_snapshot?.in_dungeon,
      timeout_at: o.deathAt + this.cfg.recovery.respawn_choice_timeout_sec * 1000,
    });
  }

  private resolveDeath(o: PlayerEnt, itemId: string | null) {
    if (o.st.life_state !== 'dead') return;
    const ctx = this.ctx(o);
    if (itemId) {
      reviveWithItem(o.st, itemId, ctx); // §103: item revival returns at the death position
      this.host.audit('revive_item', o.id, { item_id: itemId });
    } else {
      const loss = this.dungeon ? this.dungeon.death_item_loss_percent : 0;
      const r = respawnAfterDeath(o.st, ctx, o.st.death_snapshot?.in_dungeon ? loss || this.cfg.death.default_dungeon_item_loss_percent : 0);
      this.host.audit('respawn', o.id, { lost_skill: r.lost_skill, lost: r.lost_items });
      const lostName = r.lost_skill ? (this.content.skill.get(r.lost_skill)?.display_name ?? r.lost_skill) : null;
      this.host.send(o.id, { t: 'notice', level: lostName ? 'warn' : 'info', text: lostName ? `死亡によりスキル「${lostName}」を失いました` : '失うスキルはありませんでした' });
      if (Object.keys(r.lost_items).length) this.host.send(o.id, { t: 'notice', level: 'warn', text: 'ダンジョンでの死亡により所持品の一部を失いました' });
      // respawn at a base of the region (or the dungeon's region)
      this.refreshDerived(o);
      this.host.markDirty(o.id, true);
      if (this.kind === 'dungeon' && this.dungeon) {
        const reg = this.content.region.get(this.dungeon.region_id);
        const b = reg?.bases[0] ?? reg?.entrances[0];
        o.st.dungeon = null;
        this.host.transfer(o.id, { kind: 'field', region_id: this.dungeon.region_id, entrance_id: null, x: (b?.x ?? 2) + 0.5, y: (b?.y ?? 2) + 0.5 });
        return;
      }
      const b = this.region.bases[0] ?? this.region.entrances[0]!;
      o.st.pos = { x: b.x + 0.5, y: b.y + 0.5 };
    }
    this.refreshDerived(o);
    this.host.markDirty(o.id, true);
    this.host.send(o.id, { t: 'notice', level: 'info', text: itemId ? '復活しました' : '拠点で再開しました' });
  }

  private allyRevive(target: PlayerEnt, percent: number, source: string) {
    if (target.st.life_state !== 'dead' || !target.st.death_snapshot) return;
    const prior = target.st.death_snapshot.prior;
    const inv = target.st.inventory;
    const records = target.st.records;
    const cmds = target.st.recent_commands;
    Object.assign(target.st, structuredClone(prior));
    target.st.inventory = inv;
    target.st.records = records;
    target.st.recent_commands = cmds;
    target.st.life_state = 'alive';
    target.st.death_snapshot = null;
    const m = maxHpMp(target.st, this.ctx(target));
    target.st.hp = Math.max(1, Math.floor((m.hp * percent) / 100));
    target.st.mp = Math.min(target.st.mp, m.mp);
    target.st.version += 1;
    this.refreshDerived(target);
    this.host.audit('ally_revive', target.id, { source });
    this.host.markDirty(target.id, true);
    this.host.send(target.id, { t: 'notice', level: 'info', text: '仲間に蘇生されました' });
  }

  private duelChallenge(p: PlayerEnt, targetId: string) {
    const t = this.players.get(targetId);
    if (!t || t === p) throw new GameError('NOT_FOUND', '相手が見つかりません');
    if (p.st.life_state !== 'alive' || t.st.life_state !== 'alive') throw new GameError('CONFLICT');
    if (p.duelId || t.duelId) throw new GameError('CONFLICT', 'どちらかが決闘中です');
    if (Math.hypot(t.st.pos.x - p.st.pos.x, t.st.pos.y - p.st.pos.y) > 10) throw new GameError('CONFLICT', '相手が遠すぎます');
    if (this.inCombat(p) || this.inCombat(t)) throw new GameError('CONFLICT', '戦闘中は申請できません');
    for (const d of this.duels.values()) if (d.state === 'pending' && d.a === p.id) this.duels.delete(d.id);
    const d: DuelSession = { id: uid('duel'), a: p.id, b: t.id, state: 'pending', createdAt: this.now, restore: {} };
    this.duels.set(d.id, d);
    this.host.send(t.id, { t: 'duel', state: 'challenged', duel_id: d.id, opponent: p.id, opponent_name: p.st.name });
    this.host.send(p.id, { t: 'notice', level: 'info', text: `${t.st.name}に決闘を申し込みました` });
  }

  private duelAccept(p: PlayerEnt, duelId: string) {
    const d = this.duels.get(duelId);
    if (!d || d.b !== p.id || d.state !== 'pending') throw new GameError('NOT_FOUND', '決闘申請が見つかりません');
    const a = this.players.get(d.a);
    if (!a || a.duelId || p.duelId || a.st.life_state !== 'alive' || p.st.life_state !== 'alive') { this.duels.delete(d.id); throw new GameError('CONFLICT'); }
    d.state = 'active';
    d.restore = { [a.id]: { hp: a.st.hp, mp: a.st.mp }, [p.id]: { hp: p.st.hp, mp: p.st.mp } };
    a.duelId = d.id;
    p.duelId = d.id;
    this.host.send(a.id, { t: 'duel', state: 'started', duel_id: d.id, opponent: p.id, opponent_name: p.st.name });
    this.host.send(p.id, { t: 'duel', state: 'started', duel_id: d.id, opponent: a.id, opponent_name: a.st.name });
  }

  /** §79: no penalty of any kind. HP/MP restored to pre-duel values. */
  endDuel(duelId: string, winner: string | null, reason: string) {
    const d = this.duels.get(duelId);
    if (!d) return;
    this.duels.delete(duelId);
    if (d.state === 'active') this.host.audit('duel_end', d.a, { duel_id: d.id, a: d.a, b: d.b, winner, reason, users: [this.players.get(d.a)?.userId ?? null, this.players.get(d.b)?.userId ?? null], winner_user: winner ? this.players.get(winner)?.userId ?? null : null });
    for (const id of [d.a, d.b]) {
      const pl = this.players.get(id);
      if (!pl) continue;
      pl.duelId = null;
      const r = d.restore[id];
      if (r && pl.st.life_state === 'alive') { pl.st.hp = r.hp; pl.st.mp = r.mp; }
      pl.statuses.clear();
      if (winner && d.state === 'active') {
        if (id === winner) pl.st.records.duel_wins += 1;
        else pl.st.records.duel_losses += 1;
      }
      pl.selfDirty = true;
      this.checkAchievements(pl);
      this.host.markDirty(id, true);
      const opp = id === d.a ? d.b : d.a;
      this.host.send(id, { t: 'duel', state: winner ? 'ended' : 'cancelled', duel_id: d.id, opponent: opp, opponent_name: this.players.get(opp)?.st.name ?? '', winner: winner ?? undefined, reason });
    }
  }

  // ------------------------------------------------------------ status effects
  applyStatus(targetId: string, status: StatusEffectId, chance: number, durationMs: number, immuneMs?: number) {
    const e = this.enemies.get(targetId);
    const p = this.players.get(targetId);
    if (this.rng() >= chance) return;
    if (e) {
      const res = this.content.species.get(e.def.species_id)?.status_resistances[status] ?? 0;
      if (this.rng() < res) return;
      e.statuses.set(status, { until: this.now + durationMs, nextTick: this.now + this.cfg.recovery.status_tick_ms });
    } else if (p && p.st.life_state === 'alive') {
      if ((p.statusImmune.get(status) ?? 0) > this.now) return;
      const res = this.content.species.get(p.st.species_id)?.status_resistances[status] ?? 0;
      if (this.rng() < res) return;
      p.statuses.set(status, { until: this.now + durationMs, nextTick: this.now + this.cfg.recovery.status_tick_ms });
      if (immuneMs) p.statusImmune.set(status, this.now + durationMs + immuneMs);
      p.stats = this.effectiveStats(p);
      p.selfDirty = true;
    }
    this.fxAll({ t: 'fx', kind: 'status', x: e?.x ?? p?.st.pos.x ?? 0, y: e?.y ?? p?.st.pos.y ?? 0, target: targetId, text: status });
  }

  private tickStatuses() {
    const tickMs = this.cfg.recovery.status_tick_ms;
    for (const p of this.players.values()) {
      let changed = false;
      for (const [s, inst] of p.statuses) {
        if (inst.until <= this.now) { p.statuses.delete(s); changed = true; continue; }
        if (inst.nextTick <= this.now && (s === 'poison' || s === 'burn' || s === 'bleed')) {
          inst.nextTick += tickMs;
          const m = maxHpMp(p.st, this.ctx(p));
          const pct = s === 'poison' ? this.cfg.recovery.poison_percent_per_tick : s === 'bleed' ? this.cfg.recovery.bleed_percent_per_tick : this.cfg.recovery.burn_percent_per_tick;
          this.damagePlayer(p, Math.max(1, Math.floor((m.hp * pct) / 100)), false, { kind: 'status', by: s });
        }
      }
      if (changed) { p.stats = this.effectiveStats(p); p.selfDirty = true; }
    }
    for (const e of [...this.enemies.values()]) {
      for (const [s, inst] of e.statuses) {
        if (inst.until <= this.now) { e.statuses.delete(s); continue; }
        if (inst.nextTick <= this.now && (s === 'poison' || s === 'burn' || s === 'bleed')) {
          inst.nextTick += tickMs;
          const pct = s === 'poison' ? this.cfg.recovery.poison_percent_per_tick : s === 'bleed' ? this.cfg.recovery.bleed_percent_per_tick : this.cfg.recovery.burn_percent_per_tick;
          e.hp = Math.max(this.hpFloor(e), e.hp - Math.max(1, Math.floor((e.maxHp * pct) / 100)));
          e.lastHitAt = this.now;
          this.checkImmortal(e);
          if (e.hp <= 0) {
            const killer = [...e.contributors.entries()].sort((a, b) => b[1] - a[1])[0]?.[0];
            const kp = killer ? this.players.get(killer) : undefined;
            if (kp) this.killEnemy(e, kp);
            else this.enemies.delete(e.id);
          }
        }
      }
    }
  }

  // ------------------------------------------------------------ items & interactions
  itemUse(p: PlayerEnt, itemId: string, target: string | null, commandId: string): unknown {
    const prev = p.st.recent_commands.find((c) => c.id === commandId);
    if (prev) { this.host.send(p.id, { t: 'item_result', command_id: commandId, ok: true, result: prev.result }); return prev.result; }
    const def = this.content.item.get(itemId);
    if (!def) throw new GameError('NOT_FOUND');
    let result: unknown;
    if (def.effect_type === 'revival' && target && target !== p.id) {
      // ally revival item (§16)
      const t = this.players.get(target);
      if (!t || t.st.life_state !== 'dead' || !t.partyId || t.partyId !== p.partyId) throw new GameError('CONFLICT', '蘇生対象がいません');
      if (Math.hypot(t.st.pos.x - p.st.pos.x, t.st.pos.y - p.st.pos.y) > 3) throw new GameError('CONFLICT', '対象が遠すぎます');
      if ((p.st.inventory[itemId] ?? 0) < 1) throw new GameError('INSUFFICIENT_ITEM');
      const prof = this.content.revival_profile.get(def.effect_value.revival_profile_id ?? '');
      p.st.inventory[itemId]! -= 1;
      if (p.st.inventory[itemId] === 0) delete p.st.inventory[itemId];
      this.allyRevive(t, prof?.hp_percent ?? 50, `item:${itemId}`);
      result = { revived: t.id };
    } else {
      result = useItem(p.st, itemId, this.ctx(p), { inDungeon: this.kind === 'dungeon' });
      const r = result as Record<string, unknown>;
      if (r.cleanse) {
        if (r.cleanse === 'all') p.statuses.clear();
        else for (const s of r.cleanse as StatusEffectId[]) p.statuses.delete(s);
      }
      if (r.escape) this.leaveDungeon(p, 'item');
    }
    p.st.recent_commands = [{ id: commandId, result }, ...p.st.recent_commands].slice(0, 50);
    p.st.version += 1;
    this.refreshDerived(p);
    this.host.markDirty(p.id, true);
    this.host.send(p.id, { t: 'item_result', command_id: commandId, ok: true, result });
    return result;
  }

  private interact(p: PlayerEnt) {
    const { x, y } = p.st.pos;
    const close = (pt: PointDef, r = INTERACT_RADIUS + 0.4) => Math.hypot(pt.x + 0.5 - x, pt.y + 0.5 - y) <= r;
    if (this.kind === 'field') {
      for (const t of this.region.treasure_points) if (close(t)) return this.openChest(p, `chest:${this.region.region_id}:${t.id}`, t.items);
      for (const h of this.region.hidden_points) if (close(h) && p.revealed.has(h.id)) return this.openChest(p, `hidden:${this.region.region_id}:${h.id}`, h.items);
      for (const s of this.region.exchange_points ?? []) if (close(s)) {
        const owned = Object.entries(p.st.inventory).filter(([id, n]) => n > 0 && isExchangeableCore(this.content, id)).map(([item_id, qty]) => ({ item_id, qty }));
        this.host.send(p.id, { t: 'exchange_prompt', label: s.label, owned });
        return;
      }
      for (const d of this.region.dungeon_entrances) if (close(d) && this.entranceOpen(d, p)) {
        const dd = this.content.dungeon.get(d.dungeon_id);
        if (!dd) throw new GameError('NOT_FOUND', 'ダンジョンは公開されていません');
        const miss = this.unmet(p, d.requires);
        if (miss) throw new GameError('CONFLICT', miss);
        this.host.send(p.id, { t: 'dungeon_prompt', dungeon_id: dd.dungeon_id, name: dd.name, floor_count: dd.floor_count, highest_floor: p.st.dungeon_progress[dd.dungeon_id]?.highest_floor ?? 0, can_start_from_highest: this.cfg.dungeon.allow_start_from_highest });
        return;
      }
      for (const b of this.region.bases) if (Math.hypot(b.x + 0.5 - x, b.y + 0.5 - y) <= b.radius) {
        this.host.send(p.id, { t: 'notice', level: 'info', text: '拠点です。メニューから進化・スキル習得・合成・装備・セーブができます' });
        return;
      }
    } else if (this.dungeon) {
      const f = this.dungeon.floors[this.floor - 1]!;
      if (this.dreamInteract(p, close)) return;
      if (this.rlyehInteract(p, close)) return;
      const ck = (c: { id: string }) => `dchest:${this.dungeon!.dungeon_id}:${this.floor}:${c.id}`;
      // an opened chest never hides the stairs or the exit next to it
      for (const c of f.chests) if (close(c) && !p.st.claimed.includes(ck(c))) return this.openChest(p, ck(c), c.items);
      if (this.stairs && close(this.stairs)) {
        // 資料15 §6: a floor guardian closes the way down until it falls
        if (f.boss_enemy_id && !this.bossDefeatedThisEntry) throw new GameError('CONFLICT', 'この階層の主を倒すと階段が開きます');
        const sr = f.dream?.stairs_requires;
        if (sr && !p.st.claimed.includes(sr === 'echo' ? DREAM_KEYS.echo : DREAM_KEYS.moon)) throw new GameError('CONFLICT', f.dream?.stairs_hint ?? '道が閉ざされています');
        const rf = f.rlyeh;
        if (rf && !rf.stairs_requires.every((k) => rlyehHas(this.memberStates(), k))) throw new GameError('CONFLICT', rf.stairs_hint);
        if (rf?.clear_flag) this.shareFlag(rf.clear_flag, `${rf.title}を突破した`);
        return this.advanceFloor(p);
      }
      if (!f.dream?.hide_exits) for (const e of this.exitPoints) if (close(e)) return this.useFloorExit(p);
      if (f.special_exit && this.bossDefeatedThisEntry && close({ id: 'sx', x: Math.floor(f.width / 2), y: Math.floor(f.height / 2) + 2 })) return this.leaveDungeon(p, 'special_exit');
      for (const c of f.chests) if (close(c)) throw new GameError('CONFLICT', 'すでに開封済みです');
    }
    throw new GameError('NOT_FOUND', '近くに調べられるものがありません');
  }

  /** 核交換所 (owner exception 2026-12-16): server-validated; only next to the exchange point, never in combat. */
  private coreExchange(p: PlayerEnt, give: unknown, want: unknown) {
    if (p.st.life_state !== 'alive') throw new GameError('CONFLICT', '死亡中は交換できません');
    if (this.kind !== 'field') throw new GameError('CONFLICT', '核交換所の近くで交換してください');
    const { x, y } = p.st.pos;
    if (!(this.region.exchange_points ?? []).some((s) => Math.hypot(s.x + 0.5 - x, s.y + 0.5 - y) <= INTERACT_RADIUS + 1.5)) throw new GameError('CONFLICT', '核交換所の近くで交換してください');
    if (this.inCombat(p)) throw new GameError('CONFLICT', '戦闘中は交換できません');
    const g = Array.isArray(give) ? give.slice(0, 3).map(String) : [];
    const err = checkCoreExchange(this.content, p.st.inventory, g, String(want ?? ''));
    if (err) throw new GameError('VALIDATION_ERROR', err);
    const w = String(want);
    const def = this.content.item.get(w)!;
    if (def.stack_limit > 0 && (p.st.inventory[w] ?? 0) >= def.stack_limit) throw new GameError('CONFLICT', `${def.display_name}はこれ以上持てません`);
    for (const id of g) removeItem(p.st, id, 1);
    addItem(p.st, w, 1, this.ctx(p));
    p.selfDirty = true;
    this.host.markDirty(p.id, true);
    const names = g.map((id) => this.content.item.get(id)!.display_name).join('、');
    this.host.send(p.id, { t: 'notice', level: 'info', text: `${names} を渡し、${def.display_name} を受け取った` });
  }

  /** §72: each chest opens once per character; state saved. */
  private openChest(p: PlayerEnt, key: string, items: { item_id: string; qty: number }[]) {
    if (p.st.claimed.includes(key)) throw new GameError('CONFLICT', 'すでに開封済みです');
    p.st.claimed.push(key);
    const got: string[] = [];
    for (const it of items) {
      const n = addItem(p.st, it.item_id, it.qty, this.ctx(p));
      if (n > 0) got.push(`${itemLabel(this.content, it.item_id, p.account.discovered_species).name} ×${n}`);
    }
    p.selfDirty = true;
    this.host.markDirty(p.id, true);
    this.host.send(p.id, { t: 'notice', level: 'info', text: got.length ? `入手: ${got.join('、')}` : '中身は空でした' });
    this.host.send(p.id, { t: 'pois', pois: this.poisFor(p) });
  }

  private reveal(p: PlayerEnt, radius: number) {
    const fresh = exploreAround(p.explored, this.map.width, this.map.height, p.st.pos.x, p.st.pos.y, radius);
    if (fresh.length) this.sendTiles(p, fresh);
    for (const h of this.region.hidden_points) if (this.kind === 'field' && Math.hypot(h.x - p.st.pos.x, h.y - p.st.pos.y) <= radius) p.revealed.add(h.id);
    this.host.send(p.id, { t: 'pois', pois: this.poisFor(p) });
  }

  enterDungeon(p: PlayerEnt, dungeonId: string, floor: number) {
    if (this.kind !== 'field') throw new GameError('CONFLICT');
    const ent = this.region.dungeon_entrances.find((d) => d.dungeon_id === dungeonId);
    const dd = this.content.dungeon.get(dungeonId);
    if (!ent || !dd || !this.entranceOpen(ent, p)) throw new GameError('NOT_FOUND');
    if (Math.hypot(ent.x + 0.5 - p.st.pos.x, ent.y + 0.5 - p.st.pos.y) > 2) throw new GameError('CONFLICT', '入口から離れています');
    const miss = this.unmet(p, ent.requires);
    if (miss) throw new GameError('CONFLICT', miss);
    // 試練開始前の能力値条件（資料23 §4-5）: 魔法防御 = 精神耐性
    const need = dd.sanity?.entry_min_mdef;
    if (need && p.stats.magic_defense < need) throw new GameError('CONFLICT', `神格の認識圧に耐えられません。魔法防御が${need}以上必要です（現在${Math.floor(p.stats.magic_defense)}）`);
    const highest = p.st.dungeon_progress[dungeonId]?.highest_floor ?? 0;
    const maxStart = this.cfg.dungeon.allow_start_from_highest ? Math.max(1, highest) : 1;
    if (!Number.isInteger(floor) || floor < 1 || floor > Math.min(maxStart, dd.floor_count)) throw new GameError('VALIDATION_ERROR', 'その階層からは開始できません');
    p.st.dungeon = { dungeon_id: dungeonId, floor };
    this.markFloor(p, dungeonId, floor);
    this.host.markDirty(p.id, true);
    this.host.transfer(p.id, { kind: 'dungeon', dungeon_id: dungeonId, floor });
  }

  private markFloor(p: PlayerEnt, dungeonId: string, floor: number) {
    const cur = p.st.dungeon_progress[dungeonId]?.highest_floor ?? 0;
    if (floor > cur) p.st.dungeon_progress[dungeonId] = { highest_floor: floor };
    this.checkAchievements(p);
  }

  private advanceFloor(p: PlayerEnt) {
    if (!this.dungeon) return;
    const next = this.floor + 1;
    if (next > this.dungeon.floor_count) throw new GameError('CONFLICT', '最下層です');
    p.st.dungeon = { dungeon_id: this.dungeon.dungeon_id, floor: next };
    this.markFloor(p, this.dungeon.dungeon_id, next);
    this.host.markDirty(p.id, true);
    this.host.transfer(p.id, { kind: 'dungeon', dungeon_id: this.dungeon.dungeon_id, floor: next });
  }

  leaveDungeon(p: PlayerEnt, reason: string) {
    if (!this.dungeon) return;
    const reg = this.content.region.get(this.dungeon.region_id);
    const ent = reg?.dungeon_entrances.find((d) => d.dungeon_id === this.dungeon!.dungeon_id);
    p.st.dungeon = null;
    this.host.markDirty(p.id, true);
    this.host.audit('dungeon_leave', p.id, { reason, dungeon: this.dungeon.dungeon_id, floor: this.floor });
    this.host.transfer(p.id, { kind: 'field', region_id: this.dungeon.region_id, entrance_id: null, x: (ent?.x ?? 2) + 0.5, y: (ent?.y ?? 3) + 1.5 });
  }

  // ------------------------------------------------------------ enemies
  private spawnEnemy(enemyId: string, x: number, y: number, sourceKey: string, eventId: string | null): EnemyEnt | null {
    const def = this.content.enemy.get(enemyId);
    if (!def || !isActive(this.content, 'enemy', enemyId)) return null;
    const cap = (this.kind === 'dungeon' && this.dungeon?.floors[this.floor - 1]?.max_enemies) || this.cfg.world.max_enemies_per_instance;
    if (this.enemies.size >= cap && !sourceKey.startsWith('boss')) return null;
    const lvl = def.level_range[0] + Math.floor(this.rng() * (def.level_range[1] - def.level_range[0] + 1));
    const mul = 1 + ((lvl - def.level_range[0]) * def.stat_growth_percent) / 100;
    const stats = { ...def.base_stats };
    for (const k of STAT_KEYS) stats[k] = Math.floor(stats[k] * mul);
    const id = uid('e');
    const e: EnemyEnt = {
      id, def, level: lvl, stats, maxHp: Math.max(1, stats.hp), hp: Math.max(1, stats.hp), x, y, spawnX: x, spawnY: y, dir: 'down',
      state: def.ai_profile.tendency === 'ambush' ? 'idle' : 'wander', target: null, targetSince: 0, wanderUntil: 0, wanderDir: { x: 0, y: 0 },
      attackReady: {}, windup: null, recoverUntil: 0, phase: 0, statuses: new Map(), stuckSince: 0, lastX: x, lastY: y,
      contributors: new Map(), scaled: false, sourceKey, nextThinkAt: 0, eventId, debuffs: [], ...(def.awakening ? { awake: 'sleeping' as const } : {}),
    };
    this.enemies.set(id, e);
    return e;
  }

  private randomFloor(traits: MovementTrait[] = ['ground']): { x: number; y: number } | null {
    for (let i = 0; i < 40; i++) {
      const x = 2 + Math.floor(this.rng() * (this.map.width - 4));
      const y = 2 + Math.floor(this.rng() * (this.map.height - 4));
      if (!passable(this.map.tiles[y * this.map.width + x]!, traits)) continue;
      // keep spawns away from entrances/bases: in the field beyond an enemy's usual sight, so arriving never starts a fight
      const pts = [...this.entrances, ...(this.kind === 'field' ? this.region.bases : [])];
      const clear = this.kind === 'field' ? 10 : 6;
      if (pts.some((pt) => Math.hypot(pt.x - x, pt.y - y) < clear)) continue;
      return { x: x + 0.5, y: y + 0.5 };
    }
    return null;
  }

  private spawnRules(): (SpawnRule & { key: string; eventId: string | null })[] {
    const base = this.kind === 'dungeon' && this.dungeon ? this.dungeon.floors[this.floor - 1]!.spawn_rules : this.region.spawn_rules;
    const out = base.map((r, i) => ({ ...r, key: `rule:${i}`, eventId: null as string | null }));
    if (this.kind === 'field') {
      for (const evId of this.activeEvents) {
        const ev = this.content.event.get(evId);
        for (const [i, so] of (ev?.spawn_overrides ?? []).entries()) if (so.region_id === this.region.region_id) out.push({ enemy_id: so.enemy_id, max: so.max, key: `event:${evId}:${i}`, eventId: evId });
      }
    }
    return out;
  }

  private updateSpawns() {
    const clock = worldClock(this.region.region_id, this.content, this.now, this.cfg);
    const rules = this.spawnRules();
    for (const rule of rules) {
      if (rule.periods?.length && !rule.periods.includes(clock.period)) continue;
      if (rule.weather?.length && (!clock.weather || !rule.weather.includes(clock.weather))) continue;
      const count = [...this.enemies.values()].filter((e) => e.sourceKey === rule.key).length;
      if (count >= rule.max) continue;
      if (rule.pool) {
        const keys = new Set(rules.filter((r) => r.pool?.id === rule.pool!.id).map((r) => r.key));
        if ([...this.enemies.values()].filter((e) => keys.has(e.sourceKey)).length >= rule.pool.max) continue;
      }
      if (rule.chance !== undefined && rule.chance < 1 && this.rng() >= rule.chance) continue;
      const def = this.content.enemy.get(rule.enemy_id);
      const traits = def ? (this.content.species.get(def.species_id)?.movement_traits ?? ['ground']) : ['ground'];
      // モンスターハウス (floors with their own cap) fill every free place at once; elsewhere one at a time
      const burst = this.kind === 'dungeon' && this.dungeon?.floors[this.floor - 1]?.max_enemies ? rule.max - count : 1;
      for (let i = 0; i < burst; i++) {
        const pos = this.randomFloor(['ground', ...traits] as MovementTrait[]);
        if (pos) this.spawnEnemy(rule.enemy_id, pos.x, pos.y, rule.key, rule.eventId);
      }
    }
    if (this.kind === 'field') {
      for (const b of this.region.boss_points) {
        const key = `boss:${b.id}`;
        if ([...this.enemies.values()].some((e) => e.sourceKey === key)) continue;
        if ((this.bossRespawnAt.get(key) ?? 0) > this.now) continue;
        this.spawnEnemy(b.enemy_id, b.x + 0.5, b.y + 0.5, key, null);
      }
    } else if (this.dungeon) {
      const f = this.dungeon.floors[this.floor - 1]!;
      if (f.boss_enemy_id && !this.bossDefeatedThisEntry && ![...this.enemies.values()].some((e) => e.sourceKey === 'dungeon_boss')) {
        this.spawnEnemy(f.boss_enemy_id, Math.floor(f.width / 2) + 0.5, Math.floor(f.height / 2) + 0.5, 'dungeon_boss', null);
      }
      const hd = f.rlyeh?.hands;
      if (hd && !this.handPattern) {
        // 無数の手の庭: one of several layouts per entry, each leaves a safe route behind the pillars (資料23 §5-4)
        this.handPattern = hd.patterns[Math.floor(this.rng() * hd.patterns.length)] ?? [];
        for (const [k, pt] of this.handPattern.entries()) {
          const h = this.spawnEnemy(hd.enemy_id, pt.x + 0.5, pt.y + 0.5, `hand:${k}`, null);
          if (h) h.watchOffset = k * 900;
        }
      }
    }
  }

  private near(p: PlayerEnt, x: number, y: number): boolean {
    return Math.hypot(p.st.pos.x - x, p.st.pos.y - y) <= this.cfg.world.interest_radius;
  }

  /** breadth-first route over tiles from the enemy to (tx, ty); null when there is none within reach */
  private findPath(e: EnemyEnt, tx: number, ty: number, traits: MovementTrait[]): { x: number; y: number }[] | null {
    const w = this.map.width, h = this.map.height;
    const sx = Math.floor(e.x), sy = Math.floor(e.y), gx = Math.floor(tx), gy = Math.floor(ty);
    if (sx === gx && sy === gy) return null;
    const R = 28;
    const ok = (x: number, y: number) => x >= 0 && y >= 0 && x < w && y < h && Math.abs(x - sx) <= R && Math.abs(y - sy) <= R && passable(this.map.tiles[y * w + x]!, traits);
    if (!ok(gx, gy)) return null;
    const prev = new Map<number, number>();
    const start = sy * w + sx, goal = gy * w + gx;
    prev.set(start, -1);
    const q = [start];
    for (let qi = 0; qi < q.length && qi < 4000; qi++) {
      const cur = q[qi]!;
      if (cur === goal) break;
      const cx = cur % w, cy = (cur - cx) / w;
      for (const [ox, oy] of [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [1, -1], [-1, 1], [-1, -1]] as const) {
        const nx = cx + ox, ny = cy + oy, k = ny * w + nx;
        if (prev.has(k) || !ok(nx, ny)) continue;
        if (ox && oy && (!ok(cx + ox, cy) || !ok(cx, cy + oy))) continue; // no cutting wall corners
        prev.set(k, cur);
        q.push(k);
      }
    }
    if (!prev.has(goal)) return null;
    const out: { x: number; y: number }[] = [];
    for (let k = goal; k !== start && k !== -1; k = prev.get(k)!) out.push({ x: (k % w) + 0.5, y: Math.floor(k / w) + 0.5 });
    return out.reverse();
  }

  private moveEnemy(e: EnemyEnt, tx: number, ty: number, speed: number, dt: number) {
    const traits = ['ground', ...(this.content.species.get(e.def.species_id)?.movement_traits ?? [])] as MovementTrait[];
    const goalX = tx, goalY = ty;
    e.moveTried = true;
    // follow the route around a wall while one is active (owner fix 2026-12-18: enemies froze at wall edges)
    if (e.path?.length) {
      while (e.path.length && Math.hypot(e.path[0]!.x - e.x, e.path[0]!.y - e.y) < 0.25) e.path.shift();
      if (e.path.length) { tx = e.path[0]!.x; ty = e.path[0]!.y; }
    }
    const dx = tx - e.x, dy = ty - e.y;
    const d = Math.hypot(dx, dy);
    if (d < 0.05) return;
    const slow = this.enemyDebuff(e, 'move_speed');
    const step = Math.min(d, speed * (1 - slow / 100) * dt);
    const nx = e.x + (dx / d) * step, ny = e.y + (dy / d) * step;
    if (step <= 0) return;
    e.moveBlocked = false;
    if (this.walkable(null, nx, ny, traits)) { e.x = nx; e.y = ny; }
    else if (this.walkable(null, nx, e.y, traits)) e.x = nx;
    else if (this.walkable(null, e.x, ny, traits)) e.y = ny;
    else e.moveBlocked = true;
    e.dir = snap4(dx, dy);
    // the straight line (or the old route) is blocked or barely moves: plan a route around the wall
    // (a route is kept until it is walked, and re-planned each second so it follows a moving target)
    const slow2 = e.moveBlocked || Math.hypot(e.x - e.lastX, e.y - e.lastY) < step * 0.3;
    if ((slow2 || e.path?.length) && (e.pathUntil ?? 0) <= this.now) {
      e.path = this.findPath(e, goalX, goalY, traits) ?? undefined;
      e.pathUntil = this.now + 1000;
    }
  }

  private thinkEnemy(e: EnemyEnt, dt: number) {
    e.moveBlocked = false;
    e.moveTried = false;
    const ai = e.def.ai_profile;
    const phaseSpeed = e.awake === 'awakened' && e.def.awakening ? e.def.awakening.phase.speed_multiplier : e.phase > 0 ? e.def.phases[e.phase - 1]!.speed_multiplier : 1;
    const frozen = e.statuses.has('freeze') || e.statuses.has('petrify');
    let speed = e.def.move_speed * phaseSpeed * (e.statuses.has('paralysis') ? 0.5 : 1);
    if (frozen) speed = 0;
    // resolve wind-up
    if (e.windup) {
      if (this.now >= e.windup.hitAt) this.resolveEnemyAttack(e);
      return;
    }
    if (frozen) return;
    const target = e.target ? this.players.get(e.target) : undefined;
    if (e.target && (!target || target.st.life_state !== 'alive' || target.escapeUntil > this.now || (Math.hypot(target.st.pos.x - e.x, target.st.pos.y - e.y) > ai.pursuit_range && this.now - (e.lastHitAt ?? -1e12) > 5000) || target.duelId)) {
      e.target = null;
      e.state = 'return';
    }
    if (!e.target && e.state !== 'flee') {
      // detection by sight range (with simple line of sight)
      const sight = ai.tendency === 'ambush' ? ai.sight_range * 0.5 : ai.tendency === 'timid' ? ai.sight_range * 0.6 : ai.sight_range;
      let best: PlayerEnt | null = null;
      let bd = Infinity;
      for (const p of this.players.values()) {
        if (p.st.life_state !== 'alive' || p.escapeUntil > this.now || p.duelId) continue;
        const d = Math.hypot(p.st.pos.x - e.x, p.st.pos.y - e.y);
        if (d < sight && d < bd && this.lineOfSight(e.x, e.y, p.st.pos.x, p.st.pos.y)) { best = p; bd = d; }
      }
      if (best && (ai.tendency === 'aggressive' || ai.tendency === 'ambush' || ai.tendency === 'territorial' || ai.tendency === 'cautious' || ai.tendency === 'wander')) {
        e.target = best.id;
        e.state = 'chase';
        e.targetSince = this.now;
        this.groupAggro(e, best.id);
      } else if (best && ai.tendency === 'timid') e.state = 'flee';
    }
    // flee when HP low
    if (ai.flee_hp_percent > 0 && (e.hp / e.maxHp) * 100 <= ai.flee_hp_percent && e.state !== 'flee') e.state = 'flee';
    const t = e.target ? this.players.get(e.target) : undefined;
    switch (e.state) {
      case 'flee': {
        const from = t ?? [...this.players.values()].sort((a, b) => Math.hypot(a.st.pos.x - e.x, a.st.pos.y - e.y) - Math.hypot(b.st.pos.x - e.x, b.st.pos.y - e.y))[0];
        if (!from || Math.hypot(from.st.pos.x - e.x, from.st.pos.y - e.y) > ai.sight_range * 1.5) { e.state = 'rest'; e.recoverUntil = this.now + 3000; e.target = null; break; }
        this.moveEnemy(e, e.x + (e.x - from.st.pos.x), e.y + (e.y - from.st.pos.y), speed, dt);
        break;
      }
      case 'chase': {
        if (!t) { e.state = 'return'; break; }
        const d = Math.hypot(t.st.pos.x - e.x, t.st.pos.y - e.y);
        // owner fix 2026-12-18: an enemy that is being hit keeps after its attacker past the territory edge
        if (ai.tendency === 'territorial' && this.now - (e.lastHitAt ?? -1e12) > 5000 && Math.hypot(e.x - e.spawnX, e.y - e.spawnY) > ai.pursuit_range * 0.6) { e.target = null; e.state = 'return'; break; }
        const attacks = this.enemyAttacks(e);
        if ((e.transitionUntil ?? 0) > this.now) break; // 形態移行中は攻撃しない
        const usable = e.def.attack_loop ? this.loopChoice(e, attacks, d) : attacks.filter((a) => (e.attackReady[a.attack_id] ?? 0) <= this.now && (d <= a.range + 0.3 || (a.teleport && d > a.range)));
        if (usable.length && this.now >= e.recoverUntil) {
          const a = usable[Math.floor(this.rng() * usable.length)]!;
          if (e.def.attack_loop) {
            if (e.def.attack_loop.includes(a.attack_id) && a.skill_priority === undefined) { e.loopIdx = (e.loopIdx ?? 0) + 1; e.afterLoop = true; } else e.afterLoop = false;
          }
          if (a.teleport) this.blinkNear(e, t);
          const fx = t.st.pos.x - e.x, fy = t.st.pos.y - e.y;
          e.dir = snap4(fx, fy);
          const haste = (e.hasteUntil ?? 0) > this.now ? 0.5 : 1; // 神速の連打
          e.windup = { attack: a, hitAt: this.now + Math.round(a.windup_ms * haste), fx, fy, ox: e.x, oy: e.y, tgId: uid('tg') };
          e.state = 'windup';
          this.onWindupStart(e, a, t);
          break;
        }
        const minRange = Math.min(...attacks.map((a) => a.range));
        if (ai.tendency === 'cautious' && attacks.every((a) => (e.attackReady[a.attack_id] ?? 0) > this.now) && d < minRange + 2) {
          this.moveEnemy(e, e.x + (e.x - t.st.pos.x), e.y + (e.y - t.st.pos.y), speed * 0.6, dt); // keep distance (回避)
        } else if (d > minRange * 0.8) this.moveEnemy(e, t.st.pos.x, t.st.pos.y, speed, dt);
        break;
      }
      case 'recover':
        if (this.now >= e.recoverUntil) e.state = e.target ? 'chase' : 'return';
        break;
      case 'return':
        if (Math.hypot(e.x - e.spawnX, e.y - e.spawnY) < 0.5) { e.state = 'rest'; e.recoverUntil = this.now + 2000; e.hp = e.maxHp; e.contributors.clear(); this.resetForm(e); if (e.awake === 'immortal') e.awake = 'sleeping'; break; }
        this.moveEnemy(e, e.spawnX, e.spawnY, speed, dt);
        break;
      case 'rest':
        if (this.now >= e.recoverUntil) e.state = e.def.ai_profile.tendency === 'ambush' ? 'idle' : 'wander';
        break;
      case 'idle':
        break;
      case 'wander': {
        if (this.now >= e.wanderUntil) {
          const ang = this.rng() * Math.PI * 2;
          const roam = e.def.ai_profile.tendency === 'wander' ? 1 : this.rng() < 0.5 ? 0 : 1;
          e.wanderDir = { x: Math.cos(ang) * roam, y: Math.sin(ang) * roam };
          e.wanderUntil = this.now + 1000 + this.rng() * 2000;
        }
        const leash = e.def.ai_profile.tendency === 'wander' ? 20 : 6;
        if (Math.hypot(e.x - e.spawnX, e.y - e.spawnY) > leash) e.wanderDir = { x: e.spawnX - e.x, y: e.spawnY - e.y };
        if (e.wanderDir.x || e.wanderDir.y) this.moveEnemy(e, e.x + e.wanderDir.x, e.y + e.wanderDir.y, speed * 0.4, dt);
        break;
      }
      default:
        break;
    }
    // stuck recovery (経路詰まり回復): only when movement was tried and blocked for 4 s — standing still next to the
    // target between attacks is not stuck (owner fix 2026-12-16: bosses warped back to their start point). Bosses never warp.
    // owner fix 2026-12-18: an enemy that cannot reach its attacker (no route) for 3 s is never a free target —
    // a boss appears next to the attacker, any other enemy goes home healed to full; one stuck walking home goes home.
    if (e.state === 'chase' || e.state === 'return') {
      if (e.moveTried && Math.hypot(e.x - e.lastX, e.y - e.lastY) < 0.01 && (e.moveBlocked || !e.path?.length)) {
        const tg = e.target ? this.players.get(e.target) : undefined;
        const wantsToMove = e.state === 'return' || (tg && Math.hypot(tg.st.pos.x - e.x, tg.st.pos.y - e.y) > Math.min(...this.enemyAttacks(e).map((a) => a.range)) + 0.3);
        if (!wantsToMove) e.stuckSince = 0;
        else if (!e.stuckSince) e.stuckSince = this.now;
        else if (this.now - e.stuckSince > 3000) {
          if (e.state === 'chase' && tg && this.isBoss(e)) this.blinkNear(e, tg, '転移');
          else { e.x = e.spawnX; e.y = e.spawnY; e.state = 'rest'; e.target = null; e.recoverUntil = this.now + 1500; e.hp = e.maxHp; e.contributors.clear(); this.resetForm(e); }
          e.path = undefined;
          e.stuckSince = 0;
        }
      } else e.stuckSince = 0;
    }
    e.lastX = e.x;
    e.lastY = e.y;
  }

  /** トール (資料24 §6): the base attacks run in a fixed loop; right after a loop attack, the highest-priority ready skill
   *  of the current form comes first. Returns the one attack to use now (in reach), or nothing (keep closing in). */
  private loopChoice(e: EnemyEnt, attacks: EnemyAttackDef[], d: number): EnemyAttackDef[] {
    const ready = (a: EnemyAttackDef) => (e.attackReady[a.attack_id] ?? 0) <= this.now;
    const reach = (a: EnemyAttackDef) => d <= a.range + 0.3 || (!!a.teleport && d > a.range);
    if (e.afterLoop) {
      const skills = attacks.filter((a) => a.skill_priority !== undefined && ready(a) && reach(a)).sort((x, y) => y.skill_priority! - x.skill_priority!);
      if (skills.length) return [skills[0]!];
    }
    const loop = e.def.attack_loop!;
    const next = e.def.attacks.find((a) => a.attack_id === loop[(e.loopIdx ?? 0) % loop.length]);
    return next && ready(next) && reach(next) ? [next] : [];
  }

  /** 雷の残像 in effect now (boosted while 雷影の加速 lasts) */
  private afterimageOf(e: EnemyEnt): AfterimageDef | null {
    let ai: AfterimageDef | null = e.def.afterimage ?? null;
    for (let i = 0; i < e.phase; i++) if (e.def.phases[i]!.afterimage) ai = e.def.phases[i]!.afterimage!;
    if ((e.afterimageUntil ?? 0) > this.now) ai = { delay_ms: Math.round((ai?.delay_ms ?? 500) * 0.6), power_percent: Math.min(100, Math.round((ai?.power_percent ?? 40) * 1.5)) };
    return ai;
  }

  private enemyAttacks(e: EnemyEnt): EnemyAttackDef[] {
    if (e.awake === 'awakened' && e.def.awakening) {
      const ids = e.def.awakening.phase.attack_ids;
      const list = e.def.attacks.filter((a) => ids.includes(a.attack_id));
      if (list.length) return list;
    }
    if (e.phase === 0 && e.def.opening_attack_ids?.length) {
      const list = e.def.attacks.filter((a) => e.def.opening_attack_ids!.includes(a.attack_id));
      if (list.length) return list;
    }
    if (e.phase > 0) {
      const ids = e.def.phases[e.phase - 1]!.attack_ids;
      const list = e.def.attacks.filter((a) => ids.includes(a.attack_id));
      if (list.length) return list;
    }
    return e.def.attacks;
  }

  private lineOfSight(x0: number, y0: number, x1: number, y1: number): boolean {
    const d = Math.hypot(x1 - x0, y1 - y0);
    const steps = Math.ceil(d * 2);
    for (let i = 1; i < steps; i++) {
      const x = Math.floor(x0 + ((x1 - x0) * i) / steps), y = Math.floor(y0 + ((y1 - y0) * i) / steps);
      const t = this.map.tiles[y * this.map.width + x];
      if (t === TILE.wall || t === TILE.rock) return false;
    }
    return true;
  }

  /** Hit moment of an enemy attack: dodge i-frames, parry (§65), then damage. */
  private resolveEnemyAttack(e: EnemyEnt) {
    const w = e.windup!;
    e.windup = null;
    const haste = (e.hasteUntil ?? 0) > this.now ? 0.5 : 1;
    let cd = w.attack.cooldown_ms;
    const cbh = w.attack.cooldown_by_hp;
    if (cbh) {
      // エル・トール: the lower the HP, the shorter the wait (never under min_ms)
      const pct = Math.max(0, Math.min(1, (e.hp / e.maxHp) / (cbh.from_percent / 100)));
      cd = Math.round(cbh.min_ms + (cbh.max_ms - cbh.min_ms) * pct);
    }
    e.attackReady[w.attack.attack_id] = this.now + Math.round(cd * (cbh ? 1 : haste));
    e.recoverUntil = this.now + Math.round((w.attack.active_ms + 200) * haste);
    e.state = 'recover';
    const a = w.attack;
    const hitAt = this.now;
    if (a.fake) return; // 偽の攻撃予兆: nothing lands
    if (a.self_buff) {
      // 雷影の加速 / 神速の連打
      if (a.self_buff.kind === 'afterimage') e.afterimageUntil = this.now + a.self_buff.duration_ms;
      else e.hasteUntil = this.now + a.self_buff.duration_ms;
      for (const p of this.players.values()) if (this.near(p, e.x, e.y)) this.host.send(p.id, { t: 'notice', level: 'warn', text: `${e.def.display_name}の${a.self_buff.name}` });
      return;
    }
    if (a.self_heal_percent) {
      // 神性再生: no hit, a large heal (stopped only by defeating it first)
      const heal = Math.floor((e.maxHp * a.self_heal_percent) / 100);
      e.hp = Math.min(e.maxHp, e.hp + heal);
      this.fxAll({ t: 'fx', kind: 'heal', x: e.x, y: e.y, target: e.id, value: heal });
      return;
    }
    this.fxAll({ t: 'afx', kind: 'enemy', src: e.id, x: w.ox, y: w.oy, fx: w.fx, fy: w.fy, shape: a.shape, el: a.element, range: a.range, ref: a.attack_id, heavy: e.def.enemy_class !== 'normal',
      ...(a.returns && a.shape.kind === 'line' ? { boomerang: { ms: a.returns.delay_ms, offset: a.returns.offset, len: a.shape.length } } : {}) });
    if (a.volley) { this.afterEnemyHit(e, a, w, false); return; } // 星辰照準: the impacts land on their own timers
    let evaded = false;
    if (a.devour_heal_percent) {
      // 夢喰い: absorbs its own phantoms still standing (destroying them first stops the heal)
      const mine = [...this.enemies.values()].filter((o) => o.sourceKey === `summon:${e.id}`);
      for (const o of mine) this.enemies.delete(o.id);
      if (mine.length) {
        const heal = Math.floor((e.maxHp * a.devour_heal_percent * mine.length) / 100);
        e.hp = Math.min(e.maxHp, e.hp + heal);
        this.fxAll({ t: 'fx', kind: 'heal', x: e.x, y: e.y, target: e.id, value: heal });
      }
    }
    for (const p of this.players.values()) {
      if (p.st.life_state !== 'alive') continue;
      if (!inShape(a.shape, w.ox, w.oy, w.fx, w.fy, p.st.pos.x, p.st.pos.y, 0.35)) continue;
      if (this.inSafeSpot(e, p)) { evaded = true; continue; }
      if (a.dodgeable && hitAt < p.iframesUntil) {
        this.fxAll({ t: 'fx', kind: 'miss', x: p.st.pos.x, y: p.st.pos.y, target: p.id });
        this.onEvaded(p, e);
        evaded = true;
        continue;
      }
      if (a.parryable && this.tryParry(p, e, hitAt)) continue;
      const acc = this.enemyDebuff(e, 'accuracy');
      if (acc > 0 && this.rng() * 100 < acc) { this.fxAll({ t: 'fx', kind: 'miss', x: p.st.pos.x, y: p.st.pos.y, target: p.id }); continue; }
      const sp = this.content.species.get(p.st.species_id);
      const def: Defender = { stats: p.stats, primary: sp?.primary_attribute ?? 'none', weaknesses: sp?.weaknesses ?? [], resistances: sp?.resistances ?? {} };
      const weak = Math.min(80, this.enemyDebuff(e, 'attack') + (e.statuses.has('fear') ? 25 : 0) + (e.statuses.has('curse') ? 15 : 0));
      const atkStats = weak > 0 ? { ...e.stats, attack: Math.floor(e.stats.attack * (1 - weak / 100)), magic_attack: Math.floor(e.stats.magic_attack * (1 - weak / 100)) } : e.stats;
      const dc = computeDamage({ power: a.power, scaling: a.scaling, element: a.element, attacker: atkStats }, def, this.cfg, this.rng);
      const crit = dc.crit;
      let damage = dc.damage;
      if (a.instant_kill) damage = Math.max(damage, maxHpMp(p.st, this.ctx(p)).hp * 100); // エル・トール: 被弾は即死
      damage = this.mdefLethal(e.def, p, damage);
      // 最終大技は即死させない: at most a share of max HP and never the last point, then a short stagger
      if (a.nonlethal_percent) damage = Math.max(0, Math.min(damage, Math.floor((maxHpMp(p.st, this.ctx(p)).hp * a.nonlethal_percent) / 100), p.st.hp - 1));
      this.damagePlayer(p, damage, crit, { kind: 'enemy', by: e.def.enemy_id }, { element: a.element, ranged: a.range >= 2, melee: a.range < 2 });
      this.abilitySan(e, a, p);
      if (a.nonlethal_percent && p.st.life_state === 'alive') this.applyStatus(p.id, 'paralysis', 1, 800);
      if (a.status && p.st.life_state === 'alive') this.applyStatus(p.id, a.status.status, a.status.chance, a.status.duration_ms, a.status.immune_ms);
      if (a.pull && p.st.life_state === 'alive') this.pullPlayer(p, e, a.pull);
    }
    this.afterEnemyHit(e, a, w, evaded);
    this.echoes(e, a, w);
  }

  /** 雷電支力 (資料24 §3): the trial's element raises it, high charge makes those hits hurt more, max = 帯電過多 */
  private chargeHit(o: PlayerEnt, cg: ChargeDef, dmg: number): number {
    const before = o.st.trial_charge ?? 0;
    if (before >= cg.high) dmg = Math.floor(dmg * (1 + cg.high_damage_percent / 100));
    o.st.trial_charge = Math.min(100, before + cg.per_hit);
    if (o.st.trial_charge >= 100 && (o.overloadUntil ?? 0) <= this.now) {
      o.overloadUntil = this.now + cg.overload_ms;
      this.host.send(o.id, { t: 'notice', level: 'warn', text: `${cg.label}が限界に達した（帯電過多）。回避するたびに周囲へ放電する。避雷柱で放電できる` });
    }
    o.selfDirty = true;
    return dmg;
  }

  /** 雷電支力の減衰・位置予測落雷・制限時間 */
  private tickStorm(dt: number) {
    if (this.kind !== 'dungeon' || !this.dungeon) return;
    const cg = this.dungeon.charge;
    if (cg) for (const p of this.players.values()) {
      const v = p.st.trial_charge ?? 0;
      if (v <= 0 || (p.overloadUntil ?? 0) > this.now) continue;
      p.st.trial_charge = Math.max(0, v - cg.decay_per_sec * dt);
      if (Math.floor(v) !== Math.floor(p.st.trial_charge)) p.selfDirty = true;
    }
    for (const e of this.enemies.values()) {
      let ps: NonNullable<import('../types.js').BossPhaseDef['predict_strike']> | null = null;
      for (let i = 0; i < e.phase; i++) if (e.def.phases[i]!.predict_strike) ps = e.def.phases[i]!.predict_strike!;
      if (!ps || !e.target || (e.transitionUntil ?? 0) > this.now) continue;
      if ((e.nextPredictAt ?? 0) > this.now) continue;
      e.nextPredictAt = this.now + ps.every_ms;
      // 位置予測落雷: the spot each player stands on now is struck a moment later (it does not follow)
      const base = e.def.attacks[0];
      if (!base) continue;
      const atk: EnemyAttackDef = { ...base, attack_id: 'predict_strike', power: ps.power, shape: { kind: 'circle', radius: ps.radius }, untraceable: true, returns: undefined, spokes: undefined, instant_kill: undefined };
      for (const p of this.players.values()) {
        if (p.st.life_state !== 'alive' || Math.hypot(p.st.pos.x - e.x, p.st.pos.y - e.y) > 16) continue;
        this.impacts.push({ id: uid('im'), src: e.id, x: p.st.pos.x, y: p.st.pos.y, r: ps.radius, start: this.now, hitAt: this.now + ps.delay_ms, attack: atk, stats: e.stats, early: true });
      }
    }
    const rf = this.rlyehFloor();
    if (rf?.time_limit_ms) for (const p of [...this.players.values()]) {
      if (this.now - (p.floorSince ?? this.now) < rf.time_limit_ms) continue;
      this.host.send(p.id, { t: 'notice', level: 'warn', text: '嵐が収まらないまま時間が尽きた。試練失敗' });
      this.leaveDungeon(p, 'time_limit');
    }
  }

  /** トール: 帰還する槌 and 雷の残像 — later hits of the same attack, telegraphed from now */
  private echoes(e: EnemyEnt, a: EnemyAttackDef, w: { ox: number; oy: number; fx: number; fy: number }) {
    if (!this.enemies.has(e.id)) return;
    const d = Math.hypot(w.fx, w.fy) || 1, ux = w.fx / d, uy = w.fy / d;
    if (a.returns && a.shape.kind === 'line') {
      // the hammer flies back from the far end on a slightly outer path; the thrower stays unarmed until it is back
      const len = a.shape.length, off = a.returns.offset;
      const sx = w.ox + ux * len - uy * off, sy = w.oy + uy * len + ux * off;
      this.impacts.push({ id: uid('im'), src: e.id, x: sx, y: sy, r: 0, start: this.now, hitAt: this.now + a.returns.delay_ms, attack: a, stats: e.stats,
        shape: a.shape, fx: -ux, fy: -uy, power: Math.round((a.power * a.returns.power_percent) / 100), early: true });
      e.recoverUntil = Math.max(e.recoverUntil, this.now + a.returns.delay_ms + 300);
    }
    const ai = this.afterimageOf(e);
    if (ai && !a.untraceable && !a.volley && !a.instant_kill) {
      this.impacts.push({ id: uid('im'), src: e.id, x: w.ox, y: w.oy, r: 0, start: this.now, hitAt: this.now + ai.delay_ms, attack: a, stats: e.stats,
        shape: a.shape, fx: ux, fy: uy, power: Math.round((a.power * ai.power_percent) / 100), early: true });
    }
  }

  /** an enemy attack missed thanks to dodge / evasion: counters and dodge-success bonuses */
  private onEvaded(p: PlayerEnt, e: EnemyEnt) {
    if (p.u.evade && this.now < p.u.evade.until && p.u.evade.counter > 0 && this.enemies.has(e.id)) this.bonusHit(p, e, p.u.evade.counter, 'attack');
    if (p.u.dodgeBoost && this.now < p.u.dodgeBoost.until) p.u.nextAttack = Math.max(p.u.nextAttack, p.u.dodgeBoost.next);
  }

  /** Parry succeeds when the configured existing input was pressed inside the window before the hit moment. */
  tryParry(p: PlayerEnt, e: EnemyEnt, hitAt: number): boolean {
    const c = this.cfg.combat;
    const pressed = c.parry_input === 'attack' ? p.lastAttackPressAt : p.lastDodgePressAt;
    const earliest = hitAt - c.parry_window_ms - c.parry_latency_tolerance_ms;
    if (pressed < earliest || pressed > hitAt) return false;
    p.parryTimes = p.parryTimes.filter((t) => t > this.now - c.parry_chain_window_ms);
    if (p.parryTimes.length >= c.parry_chain_limit) return false;
    if (this.rng() < e.def.parry_resistance) return false;
    p.parryTimes.push(this.now);
    p.st.records.parries += 1;
    const sp = this.content.species.get(p.st.species_id);
    const def: Defender = { stats: e.stats, primary: e.def.attributes[0] ?? 'none', weaknesses: e.def.weaknesses, resistances: e.def.resistances };
    const { damage } = computeDamage({ power: c.parry_counter_power, scaling: 'attack', element: sp?.primary_attribute ?? 'none', attacker: p.stats }, def, this.cfg, () => 1);
    this.fxAll({ t: 'fx', kind: 'parry', x: p.st.pos.x, y: p.st.pos.y, target: p.id });
    p.lastCombatAt = this.now;
    this.damageEnemy(e, damage, p, false);
    if (this.enemies.has(e.id)) { e.recoverUntil = this.now + 600; e.state = 'recover'; }
    return true;
  }

  // ------------------------------------------------------------ events (§50, §85)
  /** §6 unlock condition, checked on the server. Returns the hint when not met, null when met. */
  unmet(p: PlayerEnt, rq: AccessRequirement | undefined): string | null {
    if (!rq) return null;
    if (!this.meets(p, rq) && !(rq.alternatives ?? []).some((alt) => this.meets(p, alt))) return rq.hint;
    return null;
  }

  private meets(p: PlayerEnt, rq: Omit<AccessRequirement, 'hint' | 'alternatives'>): boolean {
    if (rq.traits_any?.length && !rq.traits_any.some((t) => p.traits.includes(t))) return false;
    if (rq.items_any?.length && !rq.items_any.some((i) => (p.st.inventory[i] ?? 0) > 0)) return false;
    if (rq.claimed_all?.length && !rq.claimed_all.every((k) => p.st.claimed.includes(k))) return false;
    if (rq.claimed_count && rq.claimed_count.keys.filter((k) => p.st.claimed.includes(k)).length < rq.claimed_count.n) return false;
    if (rq.periods?.length || rq.weather?.length) {
      const c = worldClock(this.region.region_id, this.content, this.now, this.cfg);
      if (rq.periods?.length && !rq.periods.includes(c.period)) return false;
      if (rq.weather?.length && !(c.weather && rq.weather.includes(c.weather))) return false;
    }
    if (rq.gimmick_active && !this.activeGimmicks.has(rq.gimmick_active)) return false;
    return true;
  }

  /** phase of a timed terrain change at time t (seconds into its cycle) */
  static gimmickPhase(g: RegionGimmick, nowMs: number): { active: boolean; toStart: number } {
    const t = ((nowMs / 1000 + (g.offset_sec ?? 0)) % g.period_sec + g.period_sec) % g.period_sec;
    return { active: t < g.active_sec, toStart: g.period_sec - t };
  }

  private updateGimmicks(force = false) {
    if (this.kind !== 'field') return;
    const gs = this.region.gimmicks ?? [];
    if (!gs.length) return;
    const active = new Set<string>();
    for (const g of gs) {
      const ph = World.gimmickPhase(g, this.now);
      if (ph.active) active.add(g.id);
      else if (ph.toStart <= g.warn_sec) {
        const cycle = Math.floor((this.now / 1000 + (g.offset_sec ?? 0)) / g.period_sec);
        if (this.gimmickWarned.get(g.id) !== cycle) { this.gimmickWarned.set(g.id, cycle); for (const p of this.players.values()) this.host.send(p.id, { t: 'notice', level: 'warn', text: g.warn_text }); }
      }
    }
    const changed = force || active.size !== this.activeGimmicks.size || [...active].some((x) => !this.activeGimmicks.has(x));
    if (!changed) return;
    const started = [...active].filter((x) => !this.activeGimmicks.has(x));
    const ended = [...this.activeGimmicks].filter((x) => !active.has(x));
    this.activeGimmicks = active;
    this.applyEvents(force, true);
    if (force) return;
    for (const p of this.players.values()) {
      for (const id of started) this.host.send(p.id, { t: 'notice', level: 'info', text: gs.find((g) => g.id === id)!.start_text });
      for (const id of ended) this.host.send(p.id, { t: 'notice', level: 'info', text: gs.find((g) => g.id === id)!.end_text });
    }
  }

  /** move a player off a tile that just became impassable for them (never trap anyone) */
  private rescueStuck(p: PlayerEnt) {
    if (this.walkable(p, p.st.pos.x, p.st.pos.y)) return;
    const cx = Math.floor(p.st.pos.x), cy = Math.floor(p.st.pos.y);
    for (let r = 1; r <= 12; r++) for (let dy = -r; dy <= r; dy++) for (let dx = -r; dx <= r; dx++) {
      if (Math.max(Math.abs(dx), Math.abs(dy)) !== r) continue;
      const x = cx + dx + 0.5, y = cy + dy + 0.5;
      if (this.walkable(p, x, y)) { p.st.pos = { x, y }; return; }
    }
    const e = this.entrances[0]!;
    p.st.pos = { x: e.x + 0.5, y: e.y + 0.5 };
  }

  applyEvents(force = false, gimmicksChanged = false) {
    const active = new Set<string>();
    for (const ev of this.content.event.values()) if (isActive(this.content, 'event', ev.event_id) && this.eventActive(ev)) active.add(ev.event_id);
    const eventsChanged = active.size !== this.activeEvents.size || [...active].some((x) => !this.activeEvents.has(x));
    const changed = force || gimmicksChanged || eventsChanged;
    if (!changed) return;
    const ended = [...this.activeEvents].filter((x) => !active.has(x));
    this.activeEvents = active;
    // end cleanup: remove event spawns
    for (const e of [...this.enemies.values()]) if (e.eventId && ended.includes(e.eventId)) this.enemies.delete(e.id);
    const tiles = this.baseTiles.slice();
    if (this.kind === 'field') {
      for (const id of active) for (const mc of this.content.event.get(id)?.map_changes ?? []) {
        if (mc.region_id !== this.region.region_id || mc.x <= 0 || mc.y <= 0 || mc.x >= this.map.width - 1 || mc.y >= this.map.height - 1) continue;
        tiles[mc.y * this.map.width + mc.x] = TILE[mc.tile];
      }
      for (const g of this.region.gimmicks ?? []) {
        const on = this.activeGimmicks.has(g.id) !== !!g.invert;
        if (!on) continue;
        const from = TILE[g.from_tile], to = TILE[g.to_tile];
        for (const r of g.rects) for (let y = r.y; y < r.y + r.h; y++) for (let x = r.x; x < r.x + r.w; x++) {
          const i = y * this.map.width + x;
          if (this.baseTiles[i] === from) tiles[i] = to;
        }
      }
    }
    const diff: number[] = [];
    for (let i = 0; i < tiles.length; i++) if (tiles[i] !== this.map.tiles[i]) diff.push(i);
    this.map.tiles = tiles;
    if (diff.length) for (const p of this.players.values()) this.rescueStuck(p);
    if (!force) {
      for (const p of this.players.values()) {
        const visible = diff.filter((i) => ((p.explored[i >> 3] ?? 0) & (1 << (i & 7))) !== 0);
        if (visible.length) this.sendTiles(p, visible);
        if (eventsChanged) for (const id of active) {
          const ann = this.content.event.get(id)?.announcement_policy;
          if (ann && !ended.includes(id)) this.host.send(p.id, { t: 'notice', level: 'info', text: ann.message });
        }
      }
    }
  }

  /** an event entrance (微睡みの裂け目) exists only while its event runs */
  entranceOpen(d: { event_id?: string; discover?: { flag: string } }, p?: PlayerEnt): boolean {
    if (d.discover && p && !p.st.claimed.includes(d.discover.flag)) return false;
    if (!d.event_id) return true;
    const ev = this.content.event.get(d.event_id);
    return !!ev && isActive(this.content, 'event', ev.event_id) && this.eventActive(ev);
  }

  eventActive(ev: EventDef): boolean {
    return eventWindowOpen(ev, this.now) && (ev.region_ids.length === 0 || ev.region_ids.includes(this.region.region_id));
  }

  // ------------------------------------------------------------ tick
  tick(now: number) {
    const dt = Math.min(0.25, Math.max(0, (now - this.now) / 1000));
    this.now = now;
    for (const p of this.players.values()) {
      this.tickPlayer(p, dt);
      const ic = this.inCombat(p);
      if (ic !== p.combatFlag) { p.combatFlag = ic; p.selfDirty = true; }
      this.tickUnique(p, ic);
    }
    this.runFollowUps();
    this.runSkillTicks();
    this.tickRlyeh();
    if (now - this.lastStatusTick >= 200) {
      this.tickStatuses();
      const decay = this.cfg.combat.build_decay_per_sec * ((now - this.lastStatusTick) / 1000);
      for (const e of this.enemies.values()) if (e.build) for (const [k, v] of e.build) { if (v <= decay) e.build.delete(k); else e.build.set(k, v - decay); }
      this.lastStatusTick = now;
    }
    for (const e of [...this.enemies.values()]) {
      const nearAny = [...this.players.values()].some((p) => this.near(p, e.x, e.y));
      if (!nearAny && e.state !== 'windup') {
        if (now < e.nextThinkAt) continue;
        e.nextThinkAt = now + this.cfg.world.far_ai_interval_ms;
      }
      this.thinkEnemy(e, nearAny ? dt : Math.min(1, this.cfg.world.far_ai_interval_ms / 1000));
    }
    for (const d of [...this.drops.values()]) if (d.expiresAt <= now) this.drops.delete(d.id);
    if (now - this.lastGimmickAt >= 500) { this.lastGimmickAt = now; this.updateGimmicks(); }
    if (now - this.lastSpawnAt >= this.cfg.world.spawn_update_interval_ms) {
      this.lastSpawnAt = now;
      this.applyEvents();
      this.updateSpawns();
      for (const d of [...this.duels.values()]) if (d.state === 'pending' && now - d.createdAt > 30000) this.duels.delete(d.id);
      const clock = worldClock(this.region.region_id, this.content, now, this.cfg);
      const key = `${clock.period}|${clock.weather}`;
      if (key !== this.lastClockKey) { this.lastClockKey = key; for (const p of this.players.values()) this.sendClock(p); }
    }
  }

  private tickPlayer(p: PlayerEnt, dt: number) {
    this.runRegen(p);
    const st = p.st;
    if (st.temp_traits) for (const [t, until] of Object.entries(st.temp_traits)) if ((until ?? 0) <= this.now) {
      delete st.temp_traits[t as MovementTrait];
      this.refreshDerived(p);
      this.rescueStuck(p);
      this.host.markDirty(p.id, true);
      this.host.send(p.id, { t: 'notice', level: 'info', text: '一時的な移動能力の効果が切れました' });
    }
    if (st.life_state === 'dead') {
      if (this.now - p.deathAt > this.cfg.recovery.respawn_choice_timeout_sec * 1000) {
        const opts = revivalOptions(st, this.ctx(p));
        this.resolveDeath(p, this.cfg.recovery.revival_item_priority === 'highest_priority' && opts[0] ? opts[0].item_id : null);
      }
      return;
    }
    if (p.pendingCast && this.now >= p.pendingCast.at) { const sid = p.pendingCast.skillId; p.pendingCast = null; this.resolveSkill(p, sid); }
    // movement (360-degree unit vector, server authoritative)
    let vx = 0, vy = 0;
    const immobile = p.statuses.has('freeze') || p.statuses.has('petrify');
    if (this.now < p.dashUntil) { vx = p.dashVel.x; vy = p.dashVel.y; }
    else if (p.moveVec && !immobile && this.now >= p.castUntil) {
      const d = p.moveVec;
      const chg = p.chargeSince !== null ? this.comboOf(p)?.charge?.move_slow ?? 0 : 0;
      const sp = moveSpeed(p.stats.speed, this.cfg) * (p.statuses.has('paralysis') ? 0.5 : 1) * (1 - chg);
      vx = d.x * sp; vy = d.y * sp;
    }
    if (this.now >= p.dashUntil) { const fl = this.flowAt(p); vx += fl.x; vy += fl.y; }
    if (vx || vy) {
      const nx = st.pos.x + vx * dt, ny = st.pos.y + vy * dt;
      if (this.walkable(p, nx, ny)) st.pos = { x: nx, y: ny };
      else if (this.walkable(p, nx, st.pos.y)) st.pos = { x: nx, y: st.pos.y };
      else if (this.walkable(p, st.pos.x, ny)) st.pos = { x: st.pos.x, y: ny };
      const fresh = exploreAround(p.explored, this.map.width, this.map.height, st.pos.x, st.pos.y, this.cfg.world.interest_radius);
      if (fresh.length) {
        p.exploredDirty = true; this.sendTiles(p, fresh);
        // a point of interest comes into view only once its tile is explored: resend the list then,
        // or 調べる / 開ける / 階段 never appear for points beyond the entry view (dream signs, far stairs)
        const pois = this.poisFor(p);
        const sig = pois.map((x) => x.id).join('|');
        if (sig !== p.poiSig) { p.poiSig = sig; this.host.send(p.id, { t: 'pois', pois }); }
      }
      this.checkTransitions(p);
      if (this.kind === 'field') {
        for (const h of this.region.hidden_points) if (!p.revealed.has(h.id) && Math.hypot(h.x - st.pos.x, h.y - st.pos.y) <= h.reveal_radius) {
          p.revealed.add(h.id);
          this.host.send(p.id, { t: 'pois', pois: this.poisFor(p) });
          this.host.send(p.id, { t: 'notice', level: 'info', text: `${h.label}を発見しました` });
        }
      }
    }
    if (p.attackHeld && p.chargeSince === null) {
      // holding attack: plain combos repeat; charge combos start charging once the previous strike has recovered
      if (!this.comboOf(p)?.charge) this.tryAttack(p);
      else if (this.canAct(p) && this.now >= p.nextAttackAt) { p.chargeSince = this.now; p.selfDirty = true; }
    }
    // world drop first-touch claim (§78): the DO processes ticks serially -> exactly one claimer
    for (const d of [...this.drops.values()]) {
      if (d.claimedBy || Math.hypot(d.x - st.pos.x, d.y - st.pos.y) > 0.9) continue;
      const n = addItem(st, d.item_id, d.qty, this.ctx(p));
      if (n <= 0) continue;
      d.claimedBy = p.id;
      this.drops.delete(d.id);
      p.selfDirty = true;
      this.host.markDirty(p.id, true);
      this.host.send(p.id, { t: 'notice', level: 'info', text: `${itemLabel(this.content, d.item_id, p.account.discovered_species).name} ×${n} を入手` });
    }
    // terrain damage
    const tile = this.map.tiles[Math.floor(st.pos.y) * this.map.width + Math.floor(st.pos.x)]!;
    const tname = (Object.keys(TILE) as (keyof typeof TILE)[]).find((k) => TILE[k] === tile);
    const tdmg = tname ? this.region.terrain_damage[tname] ?? 0 : 0;
    // regeneration
    const m = maxHpMp(st, this.ctx(p));
    const regen = (pct: number) => (pct / 100) * dt;
    if (tdmg > 0 && !p.traits.includes('fly')) {
      (p as PlayerEnt & { _terr?: number })._terr = ((p as PlayerEnt & { _terr?: number })._terr ?? 0) + m.hp * regen(tdmg);
      const acc = (p as PlayerEnt & { _terr?: number })._terr!;
      if (acc >= 1) { (p as PlayerEnt & { _terr?: number })._terr = acc - Math.floor(acc); this.damagePlayer(p, Math.floor(acc), false, { kind: 'terrain', by: tname! }); }
    }
    const acc = p as PlayerEnt & { _hpr?: number; _mpr?: number };
    if (!this.inCombat(p) || this.now - p.lastCombatAt > this.cfg.recovery.combat_regen_suppression_ms) {
      if (st.hp < m.hp && !p.statuses.has('curse')) {
        acc._hpr = (acc._hpr ?? 0) + m.hp * regen(this.cfg.recovery.hp_regeneration_percent_per_sec);
        if (acc._hpr >= 1) { st.hp = Math.min(m.hp, st.hp + Math.floor(acc._hpr)); acc._hpr -= Math.floor(acc._hpr); }
      }
    }
    if (st.mp < m.mp) {
      acc._mpr = (acc._mpr ?? 0) + m.mp * regen(this.cfg.recovery.mp_regeneration_percent_per_sec);
      if (acc._mpr >= 1) { st.mp = Math.min(m.mp, st.mp + Math.floor(acc._mpr)); acc._mpr -= Math.floor(acc._mpr); }
    }
  }

  private checkTransitions(p: PlayerEnt) {
    const { x, y } = p.st.pos;
    const tile = this.map.tiles[Math.floor(y) * this.map.width + Math.floor(x)];
    if (tile !== TILE.exit) return;
    if (this.kind === 'field') {
      const ex = this.region.exits.find((e) => Math.floor(x) === e.x && Math.floor(y) === e.y);
      if (!ex || !this.content.region.has(ex.to_region_id)) return;
      if (this.inCombat(p)) { this.host.send(p.id, { t: 'notice', level: 'warn', text: '戦闘中はエリアを移動できません' }); return; }
      const miss = this.unmet(p, ex.requires);
      if (miss) {
        const pe = p as PlayerEnt & { _reqNoticeAt?: number };
        if (this.now - (pe._reqNoticeAt ?? -1e9) > 3000) { pe._reqNoticeAt = this.now; this.host.send(p.id, { t: 'notice', level: 'warn', text: miss }); }
        return;
      }
      this.host.markDirty(p.id, true);
      this.host.transfer(p.id, { kind: 'field', region_id: ex.to_region_id, entrance_id: ex.to_entrance_id });
    }
    // dungeon floor exits are used with the button only (see interact): it sits next to where you arrive,
    // and walking onto it by accident sent players back up or out of the dungeon
  }

  /** floor exit: back to the entrance on floor 1, otherwise up one floor */
  private useFloorExit(p: PlayerEnt) {
    if (!this.dungeon) return;
    if (this.floor === 1) return this.leaveDungeon(p, 'entrance');
    p.st.dungeon = { dungeon_id: this.dungeon.dungeon_id, floor: this.floor - 1 };
    this.host.markDirty(p.id, true);
    this.host.transfer(p.id, { kind: 'dungeon', dungeon_id: this.dungeon.dungeon_id, floor: this.floor - 1 });
  }

  // ------------------------------------------------------------ outgoing
  private fxAll(msg: ServerMsg & { t: 'fx' | 'afx' }) {
    for (const p of this.players.values()) if (this.near(p, msg.x, msg.y)) this.host.send(p.id, msg);
  }

  private sendTiles(p: PlayerEnt, idx: number[]) {
    this.host.send(p.id, { t: 'tiles', list: idx.map((i) => [i, this.map.tiles[i]!]) });
  }

  private sendClock(p: PlayerEnt) {
    const c = worldClock(this.region.region_id, this.content, this.now, this.cfg);
    this.host.send(p.id, { t: 'clock', period: c.period, weather: this.kind === 'dungeon' ? null : c.weather });
  }

  sendSelf(p: PlayerEnt) {
    p.selfDirty = false;
    p.lastSelfSentAt = this.now;
    this.host.send(p.id, { t: 'self', character: this.characterView(p) });
  }

  characterView(p: PlayerEnt) {
    return characterView(p.st, this.content, this.cfg, { atBase: this.atBase(p), inCombat: this.inCombat(p), inDungeon: this.kind === 'dungeon', effective: p.stats });
  }

  welcome(p: PlayerEnt): ServerMsg {
    const masked = maskTiles(this.map.tiles, p.explored);
    let bin = '';
    for (let i = 0; i < masked.length; i++) bin += String.fromCharCode(masked[i]!);
    return {
      t: 'welcome',
      instance_id: this.id,
      kind: this.kind,
      region_id: this.region.region_id,
      region_name: this.region.name,
      dungeon: this.dungeon
        ? { dungeon_id: this.dungeon.dungeon_id, name: this.dungeon.name, floor: this.floor, floor_count: this.dungeon.floor_count, highest_floor: p.st.dungeon_progress[this.dungeon.dungeon_id]?.highest_floor ?? this.floor }
        : null,
      width: this.map.width,
      height: this.map.height,
      tiles: btoa(bin),
      tile_set: this.dungeon?.tile_set_id ?? this.region.tile_set_id,
      bgm: this.dungeon?.bgm_id ?? this.region.bgm_id,
      server_now: this.now,
      tick_hz: this.cfg.combat.tick_hz,
      pois: this.poisFor(p),
    };
  }

  /** Points of interest only on explored tiles; hidden points only once revealed (§22 マップ画面). */
  poisFor(p: PlayerEnt): PoiSnap[] {
    const out: PoiSnap[] = [];
    const seen = (pt: { x: number; y: number }) => {
      const i = pt.y * this.map.width + pt.x;
      return ((p.explored[i >> 3] ?? 0) & (1 << (i & 7))) !== 0;
    };
    if (this.kind === 'field') {
      const r = this.region;
      for (const b of r.bases) if (seen(b)) out.push({ id: b.id, kind: 'base', x: b.x, y: b.y, label: '拠点' });
      // unvisited regions are never named (未探索マップを含めない)
      for (const e of r.exits) if (seen(e)) out.push({ id: e.id, kind: 'exit', x: e.x, y: e.y, label: p.st.visited_regions.includes(e.to_region_id) ? this.content.region.get(e.to_region_id)?.name ?? '未踏の地' : '未踏の地' });
      for (const d of r.dungeon_entrances) if (seen(d) && this.entranceOpen(d, p)) out.push({ id: d.id, kind: 'dungeon', x: d.x, y: d.y, label: this.content.dungeon.get(d.dungeon_id)?.name ?? 'ダンジョン' });
      for (const t of r.treasure_points) if (seen(t)) out.push({ id: t.id, kind: 'treasure', x: t.x, y: t.y, label: '宝箱', opened: p.st.claimed.includes(`chest:${r.region_id}:${t.id}`) });
      for (const h of r.hidden_points) if (p.revealed.has(h.id) && seen(h)) out.push({ id: h.id, kind: 'hidden', x: h.x, y: h.y, label: h.label, opened: p.st.claimed.includes(`hidden:${r.region_id}:${h.id}`) });
      for (const b of r.boss_points) if (seen(b)) out.push({ id: b.id, kind: 'boss', x: b.x, y: b.y, label: 'ボス' });
      for (const s of r.exchange_points ?? []) if (seen(s)) out.push({ id: s.id, kind: 'exchange', x: s.x, y: s.y, label: s.label });
    } else if (this.dungeon) {
      const f = this.dungeon.floors[this.floor - 1]!;
      if (!f.dream?.hide_exits) for (const e of this.exitPoints) if (seen(e)) out.push({ id: e.id, kind: 'exit', x: e.x, y: e.y, label: this.floor === 1 ? '入口へ戻る' : '上の階へ' });
      const dr = f.dream;
      if (dr) {
        const add = (pt: PointDef, label: string, opened?: boolean) => { if (seen(pt)) out.push({ id: `dream_${pt.id}`, kind: 'dream', x: pt.x, y: pt.y, label, ...(opened !== undefined ? { opened } : {}) }); };
        if (dr.shard) add(dr.shard, dr.shard.label, p.st.claimed.includes(DREAM_KEYS.shard(dr.layer)));
        for (const sg of dr.signs) add(sg, sg.label);
        if (dr.echo) { add(dr.echo.point, '夢の残響'); for (const g of dr.echo.glyphs) add(g, `${g.sound}の紋様`, p.st.claimed.includes(DREAM_KEYS.echo)); }
        for (const [i, m] of (dr.moons ?? []).entries()) add(m, MOON_NAMES[i] ?? '月');
        for (const al of dr.altar ?? []) add(al, ALTAR_LABELS[al.slot], this.altarPlaced.has(al.slot) || p.st.claimed.includes(DREAM_KEYS.altar));
      }
      const rf = this.rlyehFloor();
      if (rf) { // クトゥルフの試練: every point rlyehInteract answers must be reachable from the 調べる button
        const ms = this.memberStates();
        const add = (pt: PointDef, label: string, opened?: boolean) => { if (seen(pt)) out.push({ id: `rlyeh_${pt.id}`, kind: 'dream', x: pt.x, y: pt.y, label, ...(opened !== undefined ? { opened } : {}) }); };
        for (const sg of rf.signs) add(sg, sg.label, sg.flag ? p.st.claimed.includes(sg.flag) : undefined);
        for (const r of rf.records ?? []) add(r, r.label, p.st.claimed.includes(r.flag));
        for (const [i, v] of (rf.valves ?? []).entries()) add(v, `第${i + 1}の弁`, rlyehHas(ms, RLYEH_KEYS.tide));
        for (const [i, m] of (rf.mirrors ?? []).entries()) add(m, `第${i + 1}の反射盤`, rlyehHas(ms, RLYEH_KEYS.star));
        for (const [i, d] of (rf.doors ?? []).entries()) add(d, i === 0 ? '左の扉' : '右の扉', rlyehHas(ms, RLYEH_KEYS.perception));
        for (const an of rf.anchors ?? []) add(an, ANCHOR_LABELS[an.anchor], rlyehHas(ms, an.anchor === 'tide' ? RLYEH_KEYS.anchorTide : an.anchor === 'star' ? RLYEH_KEYS.anchorStar : RLYEH_KEYS.anchorMemory));
        for (const rod of rf.rods ?? []) add(rod, '避雷柱', (p.rodReady?.get(rod.id) ?? 0) > this.now);
        for (const pl of rf.pillars ?? []) add(pl, '封印柱', this.sealBroken || this.pillarsLit.has(pl.id));
        for (const stn of rf.stones ?? []) add(stn, `共鳴石（${stn.mark}）`);
        if (rf.bonus) add(rf.bonus, '封じられた扉', p.st.claimed.includes(`rbonus:${this.dungeon.dungeon_id}:${this.floor}`));
        // 暗き天を照らす者の試練
        for (const [i, l] of (rf.lights ?? []).entries()) add(l, LIGHT_LABELS[i] ?? '灯火', rlyehHas(ms, SKYEYE_KEYS.beach));
        for (const [i, sh] of (rf.shadows ?? []).entries()) add(sh, SHADOW_LABELS[i] ?? '影の通路', rlyehHas(ms, SKYEYE_KEYS.corridor));
        for (const dv of rf.devices ?? []) add(dv, `観測装置（${dv.star}）`, rlyehHas(ms, SKYEYE_KEYS.tower));
        if (rf.core_device) add(rf.core_device, '中央の観測装置', rlyehHas(ms, SKYEYE_KEYS.garden));
        for (const pd of rf.pedestals ?? []) add(pd, { reflection: '反射の台座', shadow: '影の台座', star: '星辰の台座' }[pd.slot], rlyehHas(ms, SKYEYE_KEYS.altar) || p.st.claimed.includes(`${SKYEYE_PREFIX}pedestal:${pd.slot}`));
        if (rf.stabilizer && this.sanity()?.stabilizer) add(rf.stabilizer, '観測安定装置', !!p.sanStab);
        if (rf.safe_area) add(rf.safe_area, '安全地帯');
      }
      if (this.stairs && seen(this.stairs)) out.push({ id: 'stairs', kind: 'stairs', x: this.stairs.x, y: this.stairs.y, label: '次の階層' });
      for (const c of f.chests) if (seen(c)) out.push({ id: c.id, kind: 'treasure', x: c.x, y: c.y, label: '宝箱', opened: p.st.claimed.includes(`dchest:${this.dungeon.dungeon_id}:${this.floor}:${c.id}`) });
      if (f.special_exit && this.bossDefeatedThisEntry) out.push({ id: 'special_exit', kind: 'special_exit', x: Math.floor(f.width / 2), y: Math.floor(f.height / 2) + 2, label: '特殊出口' });
    }
    return out;
  }

  /** Activity status for friends list (§18 online states). */
  activityStatus(p: PlayerEnt): string {
    if (p.duelId || (p.st.pvp_enabled && this.inCombat(p) && [...this.players.values()].some((o) => o !== p && this.canHitPlayer(p, o) === 'pvp' && this.now - o.lastPvpAt < COMBAT_MS))) return 'pvp';
    if (this.hostileBoss(p)) return 'boss';
    if (this.inCombat(p)) return 'combat';
    if (this.kind === 'dungeon') return 'dungeon';
    if (this.atBase(p)) return 'base';
    if (p.partyId) return 'party';
    return 'exploring';
  }

  snapshotFor(p: PlayerEnt): ServerMsg {
    const r = this.cfg.world.interest_radius;
    const { x, y } = p.st.pos;
    const m = maxHpMp(p.st, this.ctx(p));
    const you: SelfSnap = {
      id: p.id, x, y, dir: p.dir, hp: p.st.hp, mp: p.st.mp, max_hp: m.hp, max_mp: m.mp, dead: p.st.life_state === 'dead',
      statuses: [...p.statuses.keys()], dodge_ready_at: p.dodgeReadyAt, iframes_until: p.iframesUntil, cast_until: p.castUntil,
      combo_step: p.comboStep, in_combat: this.inCombat(p), at_base: this.atBase(p), duel: p.duelId,
      ...(p.st.equipped.some((s) => s && isSlotItemKey(s)) ? { slot_items: Object.fromEntries(p.st.equipped.filter((s): s is string => !!s && isSlotItemKey(s)).map((s) => { const id = s.slice(SLOT_ITEM_PREFIX.length); return [s, { name: this.content.item.get(id)?.display_name ?? id, qty: p.st.inventory[id] ?? 0 }]; })) } : {}),
    };
    const boss = this.hostileBoss(p);
    if (boss) you.boss = boss.id;
    if (boss?.def.awakening) you.boss_state = boss.def.awakening.state_labels[boss.awake ?? 'sleeping'];
    if (this.dreamFloor()) you.dream = dreamProgress(this.dreamMembers().map((m) => m.st));
    if (boss?.def.phase_names) you.boss_state = boss.def.phase_names[Math.min(boss.phase, boss.def.phase_names.length - 1)];
    if (boss?.def.seal && !this.sealBroken && boss.hp <= this.hpFloor(boss)) you.boss_state = '封印（封印柱をすべて起動すると防御が解ける）';
    const rf = this.rlyehFloor();
    if (rf) {
      const ms = this.memberStates();
      const t = this.tideState();
      const warn = rlyehHas(ms, RLYEH_KEYS.tide) ? 4000 : 2000; // 潮汐機関の記録片: earlier warning
      const fl = this.flowAt(p);
      you.rlyeh = {
        title: rf.title, progress: rlyehProgress(ms),
        tide: t ? { phase: TIDE_LABELS[t.phase], next: t.msToNext <= warn ? TIDE_LABELS[t.next] : null, ms: Math.round(t.msToNext) } : null,
        aligned: rf.anchors?.some((a) => a.anchor === 'star') ? starsAligned(this.now) : null,
        flow: { x: r2(fl.x), y: r2(fl.y) },
        barriers: this.barriers.map((b) => ({ x0: r2(b.x0), y0: r2(b.y0), x1: r2(b.x1), y1: r2(b.y1), w: b.w })),
        safe: this.safeZones ? this.safeZones.zones.map((z) => ({ x: r2(z.x), y: r2(z.y), r: z.r, fake: z.fake })) : [],
        sealed: !!(rf.pillars && !this.sealBroken && !rlyehHas(ms, RLYEH_KEYS.gatekeeper)),
      };
      const sd = this.sanity();
      if (sd) {
        const v = p.st.trial_san ?? 0, skill = this.hasAudience(p, sd);
        you.rlyeh.san = { value: Math.floor(v), label: this.sanLabels(sd)[sanBand(v)] ?? '', effect: sanEffectLevel(v, skill ? sd.skill_threshold_delay : 0), skill, low_mdef: p.stats.magic_defense < sd.mdef_threshold, ...(p.sanReason ? { reason: p.sanReason } : {}) };
      }
      you.rlyeh.kind = this.dungeon?.charge ? 'storm' : this.sanity()?.on_max === 'expel' ? 'skyeye' : 'cthulhu';
      const cg = this.dungeon?.charge;
      if (cg) {
        const v = p.st.trial_charge ?? 0;
        you.rlyeh.storm = {
          label: cg.label, value: Math.floor(v), high: v >= cg.high, overload: (p.overloadUntil ?? 0) > this.now,
          wedges: (rf.signs.filter((sg) => sg.flag).length) ? { found: rf.signs.filter((sg) => sg.flag && rlyehHas(ms, sg.flag)).length, total: rf.signs.filter((sg) => sg.flag).length } : null,
          time_left_ms: rf.time_limit_ms ? Math.max(0, rf.time_limit_ms - (this.now - (p.floorSince ?? this.now))) : null,
        };
      }
      // 観測塔を解いていれば、腕の監視範囲が見える（資料23 §5-3）
      if (rf.hands && rlyehHas(ms, SKYEYE_KEYS.tower) && !rlyehHas(ms, SKYEYE_KEYS.garden)) {
        you.rlyeh.watch = [...this.enemies.values()].filter((e) => e.sourceKey.startsWith('hand:') && e.hp > 0).map((e) => ({ x: r2(e.x), y: r2(e.y), r: rf.hands!.radius, on: this.handWatching(e, rf.hands!) }));
      }
    }
    if (p.chargeSince !== null) {
      you.charge_since = p.chargeSince;
      const ch = this.comboOf(p)?.charge;
      if (ch) { const c = chargeOf(ch, this.now - p.chargeSince, this.cfg.combat.charge_range_max); you.charge_level = c.level; you.charge_frac = Math.round(Math.min(1, c.frac) * 100) / 100; }
    }
    const players: PlayerSnap[] = [];
    const near: { o: PlayerEnt; d: number; must: boolean }[] = [];
    for (const o of this.players.values()) {
      if (o === p) continue;
      const d = Math.hypot(o.st.pos.x - x, o.st.pos.y - y);
      if (d > r) continue;
      near.push({ o, d, must: (!!p.partyId && o.partyId === p.partyId) || (!!o.duelId && o.duelId === p.duelId) });
    }
    near.sort((a, b) => (a.must === b.must ? a.d - b.d : a.must ? -1 : 1));
    for (const { o, d } of near.slice(0, Math.max(0, this.cfg.world.max_snapshot_players))) {
      const sp = this.content.species.get(o.st.species_id);
      const color = this.content.body_color.get(o.st.color_id)?.hex ?? '#cccccc';
      const known = p.account.discovered_species.includes(o.st.species_id);
      const om = maxHpMp(o.st, this.ctx(o));
      const ps: PlayerSnap = {
        id: o.id, x: r2(o.st.pos.x), y: r2(o.st.pos.y), dir: o.dir,
        look: { ...lookFromAsset(sp?.asset_set_id ?? 'proc:blob', sp?.body_size ?? 0.4), color },
        name: d <= this.cfg.world.nameplate_radius ? o.st.name : undefined, // §17 nameplates nearby only
        species: known ? sp?.display_name : undefined,
        hp_pct: om.hp ? r2(o.st.hp / om.hp) : 0,
      };
      if (o.st.life_state === 'dead') ps.dead = true;
      if (o.st.pvp_enabled) ps.pvp = true;
      if (p.partyId && o.partyId === p.partyId) ps.party = true;
      if (o.duelId && o.duelId === p.duelId) ps.duel = true;
      if (o.statuses.size) ps.statuses = [...o.statuses.keys()];
      if (o.chargeSince !== null && o.st.life_state === 'alive') ps.chg = true;
      players.push(ps);
    }
    const enemies: EnemySnap[] = [];
    const tgs: TelegraphSnap[] = [];
    for (const e of this.enemies.values()) {
      if (Math.hypot(e.x - x, e.y - y) > r) continue;
      const sp = this.content.species.get(e.def.species_id);
      // §69: on-encounter discovery happens when the enemy becomes visible
      if (sp && sp.discovery_policy === 'on_encounter' && !p.account.discovered_species.includes(sp.species_id) && this.lineOfSight(x, y, e.x, e.y)) {
        if (discoverSpecies(p.account, sp.species_id, this.content)) {
          this.host.markAccountDirty(p.userId);
          this.host.send(p.id, { t: 'notice', level: 'info', text: `図鑑に「${sp.display_name}」を登録しました` });
          this.checkAchievements(p);
        }
      }
      const known = p.account.discovered_species.includes(e.def.species_id);
      enemies.push({
        id: e.id, x: r2(e.x), y: r2(e.y), dir: e.dir, look: lookFromAsset(e.def.asset_set_id, sp?.body_size ?? 0.45),
        name: known ? e.def.display_name : undefined, species_id: known ? e.def.species_id : undefined,
        hp_pct: r2(e.hp / e.maxHp), boss: !['normal', 'strong', 'rare'].includes(e.def.enemy_class), level: e.level, statuses: [...e.statuses.keys()], state: e.state,
        // 認識汚染: only the real god pushes ripples outward; the 認識補正片 makes the lookalikes' outline faint
        ...((this.rlyehFloor()?.tide_arena || this.rlyehFloor()?.area === 'center') && e.sourceKey === 'dungeon_boss' ? { ripple: true } : {}),
        // 神に謁見せしもの also tells phantoms from the real god
        ...(e.sourceKey.startsWith('decoy:') && (p.st.claimed.includes(RLYEH_KEYS.perception) || (this.sanity() && this.hasAudience(p, this.sanity()!))) ? { faint: true } : {}),
      });
      if (e.windup && !(e.windup.attack.fake && this.now - (e.windup.hitAt - e.windup.attack.windup_ms) > 350)) tgs.push({ id: e.windup.tgId, src: e.id, shape: e.windup.attack.shape, x: e.windup.ox, y: e.windup.oy, fx: e.windup.fx, fy: e.windup.fy, start: e.windup.hitAt - e.windup.attack.windup_ms, hit_at: e.windup.hitAt, dodgeable: e.windup.attack.dodgeable });
    }
    // 星辰観測記録: the impact points show from the start instead of shortly before landing
    const early = p.st.claimed.includes(RLYEH_KEYS.star);
    for (const im of this.impacts) {
      const from = early ? im.start : im.hitAt - 700;
      const from2 = im.early ? im.start : from;
      if (this.now >= from2 && Math.hypot(im.x - x, im.y - y) <= r + (im.shape ? im.attack.range : 0)) tgs.push({ id: im.id, src: im.src, shape: im.shape ?? { kind: 'circle', radius: im.r }, x: im.x, y: im.y, fx: im.fx ?? 1, fy: im.fy ?? 0, start: from2, hit_at: im.hitAt, dodgeable: true });
    }
    const drops = [...this.drops.values()].filter((d) => Math.hypot(d.x - x, d.y - y) <= r).map((d) => ({ id: d.id, x: d.x, y: d.y, item_id: d.item_id, name: itemLabel(this.content, d.item_id, p.account.discovered_species).name, qty: d.qty }));
    return { t: 's', now: this.now, you, p: players, e: enemies, dr: drops, tg: tgs };
  }

  /** Called by host after tick: flush per-player self updates. */
  flushSelf() {
    for (const p of this.players.values()) if (p.selfDirty && this.now - p.lastSelfSentAt >= 250) this.sendSelf(p);
  }
}


function dreamPoints(dr: DreamFloorDef | undefined): PointDef[] {
  if (!dr) return [];
  return [...(dr.shard ? [dr.shard] : []), ...dr.signs, ...(dr.echo ? [dr.echo.point, ...dr.echo.glyphs] : []), ...(dr.moons ?? []), ...(dr.altar ?? [])];
}

const ALTAR_NEED: Record<DreamAltarSlot, string> = {
  memory: '記憶の手掛かりが足りない。忘却の回廊で夢の残響を解き明かそう',
  time: '時間の手掛かりが足りない。逆さ時計の湖で止まった時計を調べよう',
  shadow: '影の手掛かりが足りない。偽りの月宮で本物の月を見つけよう',
  reality: '現実の手掛かりが足りない。各層の現実の断片を4つ集めよう',
};
const REALITY_ANSWER = '落ち続ける石';
function altarQuestion(slot: DreamAltarSlot): { question: string; options: string[] } {
  switch (slot) {
    case 'memory': return { question: '記憶の台座: 残響が最初に響かせた音は？', options: [...ECHO_SOUNDS] };
    case 'time': return { question: '時間の台座: 逆さ時計が指していた時刻は？', options: ['三時', '五時', '七時', '十時'] };
    case 'shadow': return { question: '影の台座: 影を落とした本物の月は？', options: [...MOON_NAMES] };
    case 'reality': return { question: '現実の台座: 微睡みの庭園で見つけた、変わらないものは？', options: ['逆さに咲く花', REALITY_ANSWER, '形を変える霧', '同じ部屋へ戻る扉'] };
  }
}

const FLOW_VEC: Record<FlowKind, { x: number; y: number }> = { weak: { x: 0.6, y: 0 }, strong: { x: 1.6, y: 0 }, stop: { x: 0, y: 0 }, reverse: { x: -1.2, y: 0 } };

function segDist(x: number, y: number, b: { x0: number; y0: number; x1: number; y1: number }): number {
  const vx = b.x1 - b.x0, vy = b.y1 - b.y0, l2 = vx * vx + vy * vy || 1;
  const t = Math.max(0, Math.min(1, ((x - b.x0) * vx + (y - b.y0) * vy) / l2));
  return Math.hypot(x - (b.x0 + vx * t), y - (b.y0 + vy * t));
}

const SAN_REASONS = {
  attack: '神格への攻撃', ability: '神格の攻撃', phantom: '幻影', aura: '精神汚染', gaze: '視線', domain: '神格領域', sight: '神格の視認', tablet: '石碑の調査', wrong: '誤った観測', fake: '偽りの弱点',
} as const;

function rlyehPoints(rf: RlyehFloorDef | undefined): PointDef[] {
  if (!rf) return [];
  return [...rf.signs, ...(rf.records ?? []), ...(rf.valves ?? []), ...(rf.mirrors ?? []), ...(rf.doors ?? []), ...(rf.anchors ?? []), ...(rf.pillars ?? []), ...(rf.stones ?? []), ...(rf.bonus ? [rf.bonus] : []),
    ...(rf.lights ?? []), ...(rf.shadows ?? []), ...(rf.devices ?? []), ...(rf.core_device ? [rf.core_device] : []), ...(rf.pedestals ?? []), ...(rf.stabilizer ? [rf.stabilizer] : []), ...(rf.safe_area ? [rf.safe_area] : []), ...(rf.rods ?? [])];
}
