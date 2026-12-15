import type { CharacterState, CompareOp, ConditionGroup, ContentBundle, DayPeriod, Element, RecipeDef, RegionDef, Stats, WeatherId } from '../types.ts';
import { dayPeriodAt, type GameConfig } from '../config.ts';
import { isActive } from '../types.ts';
import { hashString, mulberry32 } from '../rng.ts';

export interface ConditionContext {
  state: CharacterState;
  stats: Stats;
  period: DayPeriod;
  weather: WeatherId | null;
}

/** Fixed registry. Content references ids only; no arbitrary code execution (02 §進化条件スキーマ). */
export const CUSTOM_PREDICATES: Record<string, (ctx: ConditionContext) => boolean> = {
  never_died_this_form: (c) => c.state.records.deaths_this_form === 0,
  all_skill_slots_equipped: (c) => c.state.equipped.every((s) => !!s),
  level_max: (c) => c.state.level >= 100,
};

function cmp(a: number, op: CompareOp, b: number): boolean {
  switch (op) {
    case '>=': return a >= b;
    case '<=': return a <= b;
    case '>': return a > b;
    case '<': return a < b;
    case '==': return a === b;
  }
}

export function evaluateGroup(g: ConditionGroup, ctx: ConditionContext): boolean {
  const s = ctx.state;
  if (g.minimum_level !== undefined && s.level < g.minimum_level) return false;
  for (const it of g.required_items ?? []) if ((s.inventory[it.item_id] ?? 0) < it.qty) return false;
  if (g.allowed_region_ids?.length && !g.allowed_region_ids.includes(s.region_id)) return false;
  if (g.visited_region_ids?.length && !g.visited_region_ids.every((r) => (s.visited_regions ?? []).includes(r))) return false;
  if (g.time_windows?.length && !g.time_windows.includes(ctx.period)) return false;
  if (g.weather_ids?.length && (!ctx.weather || !g.weather_ids.includes(ctx.weather))) return false;
  for (const d of g.defeat_records ?? []) if ((s.records.defeats[d.target_id] ?? 0) < d.count) return false;
  for (const u of g.skill_usage_records ?? []) if ((s.records.skill_uses[u.skill_id] ?? 0) < u.count) return false;
  for (const a of g.attribute_constraints ?? []) if (!cmp(ctx.stats[a.stat], a.op, a.value)) return false;
  for (const c of g.combat_constraints ?? []) {
    if (c.type === 'max_deaths_this_form' && s.records.deaths_this_form > c.value) return false;
    if (c.type === 'min_duel_wins' && s.records.duel_wins < c.value) return false;
    if (c.type === 'min_boss_defeats' && s.records.boss_defeats < c.value) return false;
    if (c.type === 'min_parries' && s.records.parries < c.value) return false;
    if (c.type === 'min_skill_uses' && Object.values(s.records.skill_uses).reduce((x, y) => x + y, 0) < c.value) return false;
  }
  if (g.custom_predicate_id) {
    const p = CUSTOM_PREDICATES[g.custom_predicate_id];
    if (!p || !p(ctx)) return false;
  }
  if (g.conditions.length === 0) return true;
  return g.condition_mode === 'AND' ? g.conditions.every((c) => evaluateGroup(c, ctx)) : g.conditions.some((c) => evaluateGroup(c, ctx));
}

/** Deterministic server weather for a region; identical across Worker/DO instances. */
export function weatherAt(region: RegionDef | undefined, nowMs: number, cfg: GameConfig): WeatherId | null {
  if (!region || region.weather_profile.length === 0) return null;
  const period = Math.floor(nowMs / (cfg.world.weather_period_minutes * 60_000));
  const rng = mulberry32(hashString(region.region_id) ^ period);
  const total = region.weather_profile.reduce((a, w) => a + Math.max(0, w.weight), 0);
  if (total <= 0) return null;
  let r = rng() * total;
  for (const w of region.weather_profile) {
    r -= Math.max(0, w.weight);
    if (r < 0) return w.weather_id;
  }
  return region.weather_profile[region.weather_profile.length - 1]!.weather_id;
}

export function worldClock(regionId: string, content: ContentBundle, nowMs: number, cfg: GameConfig) {
  return { period: dayPeriodAt(nowMs, cfg), weather: weatherAt(content.region.get(regionId), nowMs, cfg) };
}

/** "環境一致": the weather suits the element (provisional interpretation, shared by skills and synthesis) */
export const WEATHER_ELEMENTS: Record<string, Element[]> = {
  clear: ['fire', 'light', 'holy', 'plant', 'life'], cloudy: ['wind', 'dark'], rain: ['water', 'plant', 'poison'], heavy_rain: ['water', 'thunder'],
  thunderstorm: ['thunder', 'wind', 'water'], snow: ['ice', 'water'], blizzard: ['ice', 'wind'], fog: ['dark', 'curse', 'death', 'void', 'water'], sandstorm: ['sand', 'earth', 'wind', 'rock'],
};
/** "特定地形": the region's terrain suits the element (provisional) */
export const TILESET_ELEMENTS: Record<string, Element[]> = {
  volcano: ['fire', 'earth'], coast: ['water'], deepsea: ['water', 'void'], wetland: ['water', 'poison', 'plant'], snow: ['ice'], permafrost: ['ice', 'rock'],
  desert: ['sand', 'earth', 'fire'], cavern: ['earth', 'rock', 'crystal'], cliff: ['earth', 'rock', 'wind'], forest: ['plant', 'insect', 'beast', 'life'], grass: ['plant', 'wind', 'life', 'beast'],
  ruins: ['metal', 'time'], necropolis: ['death', 'dark', 'curse'], sky: ['wind', 'light', 'thunder'], temple: ['holy', 'light', 'divine', 'blessing'], abyss: ['void', 'dark', 'demon'],
  timerift: ['time', 'space', 'gravity'], unborn: ['creation', 'chaos', 'eternity'],
};
export const RECIPE_CONDITION_LABELS: Record<NonNullable<RecipeDef['condition']>, string> = { any: '条件なし', night: '夜間に合成可能', element_env: '対応属性の天候で合成可能', terrain: '対応する地形の地域で合成可能' };

/** 資料20 合成条件. Returns null when met, otherwise the reason shown to the player. */
export function recipeConditionError(recipe: RecipeDef, state: CharacterState, content: ContentBundle, nowMs: number, cfg: GameConfig): string | null {
  const c = recipe.condition ?? 'any';
  if (c === 'any') return null;
  const el = recipe.condition_element as Element | undefined;
  const clock = worldClock(state.region_id, content, nowMs, cfg);
  if (c === 'night') return clock.period === 'night' ? null : '夜間にのみ合成できます';
  if (c === 'element_env') return el && clock.weather && WEATHER_ELEMENTS[clock.weather]?.includes(el) ? null : '対応属性の天候のときにのみ合成できます';
  const ts = content.region.get(state.region_id)?.tile_set_id;
  return el && ts && TILESET_ELEMENTS[ts]?.includes(el) ? null : '対応する地形の地域でのみ合成できます';
}

/** an event (§50) is running: published, within its UTC period, and (when listed) in this region */
/** 期間内か。常設（permanent）は開始時刻以降ずっと開いている（オーナー決定 2026-12-15）。 */
export function eventWindowOpen(ev: { category: string; start_at: string; end_at: string }, now: number): boolean {
  const s = Date.parse(ev.start_at);
  if (!(now >= s)) return false;
  return ev.category === 'permanent' || now < Date.parse(ev.end_at);
}

export function eventRunning(content: ContentBundle, eventId: string, now: number, regionId?: string): boolean {
  const ev = content.event.get(eventId);
  if (!ev || !isActive(content, 'event', eventId)) return false;
  if (!eventWindowOpen(ev, now)) return false;
  return !regionId || ev.region_ids.length === 0 || ev.region_ids.includes(regionId);
}
