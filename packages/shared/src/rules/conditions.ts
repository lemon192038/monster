import type { CharacterState, CompareOp, ConditionGroup, ContentBundle, DayPeriod, RegionDef, Stats, WeatherId } from '../types.ts';
import { dayPeriodAt, type GameConfig } from '../config.ts';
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
