// Response views. Own character data is returned in full (minus internal bookkeeping).
import type { GameConfig } from '../config.ts';
import { BUILD_LABELS, type BuildKind, type CharacterState, type ComboDef, type ContentBundle, type MovementTrait, type RegionDef } from '../types.ts';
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
    movement_traits: movementTraits(state, content),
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
    normal_attack: normalAttackView(sp ? content.combo.get(sp.combo_definition_id) : undefined),
  };
}

/** 資料18: the species' normal attack as shown to its player (name, description, build-ups, charge) */
export function normalAttackView(c: ComboDef | undefined) {
  if (!c) return null;
  const kinds = new Set<BuildKind>();
  for (const st of c.steps) { for (const b of st.build ?? []) kinds.add(b.kind); for (const b of st.follow_up?.build ?? []) kinds.add(b.kind); }
  return { name: c.display_name ?? '通常攻撃', description: c.description ?? '', steps: c.steps.length, charge: !!c.charge, builds: [...kinds].map((k) => BUILD_LABELS[k]) };
}

/** Terrain the character can cross: species traits plus passive traits of equipped skills (server movement and client prediction). */
export function movementTraits(state: CharacterState, content: ContentBundle, nowMs = Date.now()): MovementTrait[] {
  const sp = content.species.get(state.species_id);
  const traits = new Set<MovementTrait>(['ground', ...(sp?.movement_traits ?? [])]);
  for (const [t, until] of Object.entries(state.temp_traits ?? {})) if ((until ?? 0) > nowMs) traits.add(t as MovementTrait);
  for (const sid of state.equipped) {
    const sk = sid ? content.skill.get(sid) : undefined;
    for (const e of sk?.effects ?? []) if (e.type === 'passive') for (const t of e.traits ?? []) traits.add(t);
  }
  return [...traits];
}

/**
 * 資料16 §4: an evolution core whose target species the account has not discovered shows neither its name nor
 * its description (the name would reveal the species). Every place that shows an item name to a player uses this.
 */
export const UNKNOWN_CORE_NAME = '未知の進化核';
export function itemLabel(content: ContentBundle, itemId: string, discoveredSpecies: readonly string[]): { name: string; description: string; masked: boolean } {
  const it = content.item.get(itemId);
  if (!it) return { name: '提供終了アイテム', description: '', masked: false };
  const target = it.evolution_target_species_id;
  if (target && !discoveredSpecies.includes(target)) return { name: UNKNOWN_CORE_NAME, description: 'まだ見ぬ種族への進化に使う核。進化の条件を満たすと正体がわかる。', masked: true };
  return { name: it.display_name, description: it.description, masked: false };
}
