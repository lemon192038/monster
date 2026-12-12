// Response views. Own character data is returned in full (minus internal bookkeeping).
import type { GameConfig } from '../config.ts';
import type { CharacterState, ContentBundle, RegionDef } from '../types.ts';
import { baseValues, characterStats, expToNext } from './stats.ts';

export function isAtBase(state: Pick<CharacterState, 'region_id' | 'pos' | 'dungeon'>, content: ContentBundle): boolean {
  if (state.dungeon) return false;
  const r: RegionDef | undefined = content.region.get(state.region_id);
  return !!r && r.bases.some((b) => Math.hypot(state.pos.x - (b.x + 0.5), state.pos.y - (b.y + 0.5)) <= b.radius);
}

export function characterView(state: CharacterState, content: ContentBundle, cfg: GameConfig, live: { atBase?: boolean; inCombat?: boolean; inDungeon?: boolean; effective?: unknown } = {}) {
  const { recent_commands: _rc, death_snapshot, ...rest } = state;
  const sp = content.species.get(state.species_id);
  const stats = sp ? characterStats(state, content, cfg) : null;
  return {
    ...rest,
    species_name: sp?.display_name ?? null,
    species_asset_set_id: sp?.asset_set_id ?? null,
    species_body_size: sp?.body_size ?? null,
    region_name: content.region.get(state.region_id)?.name ?? null,
    dead_since: death_snapshot?.at ?? null,
    exp_to_next: expToNext(state.level, cfg),
    base_stats_now: sp ? baseValues(sp, state.level, state.base_bonus) : null,
    stats,
    effective_stats: live.effective ?? stats,
    at_base: live.atBase ?? isAtBase(state, content),
    in_combat: live.inCombat ?? false,
    in_dungeon: live.inDungeon ?? !!state.dungeon,
    can_evolve_level: state.level >= cfg.fixed.evolution_unlock_level,
  };
}
