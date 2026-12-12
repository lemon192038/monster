import type { GameConfig } from '../config.ts';
import { STAT_KEYS, type CharacterState, type ContentBundle, type SpeciesDef, type Stats } from '../types.ts';

export function zeroStats(): Stats {
  return { hp: 0, mp: 0, attack: 0, defense: 0, magic_attack: 0, magic_defense: 0, speed: 0, luck: 0 };
}

export function expToNext(level: number, cfg: GameConfig): number {
  if (level >= cfg.fixed.max_level) return 0;
  return Math.max(1, Math.floor(cfg.progression.exp_base * Math.pow(level, cfg.progression.exp_exponent)));
}

export function passiveBonus(equipped: (string | null)[], content: ContentBundle): Stats {
  const bonus = zeroStats();
  for (const sid of equipped) {
    if (!sid) continue;
    const sk = content.skill.get(sid);
    if (!sk) continue;
    for (const e of sk.effects) if (e.type === 'passive') for (const k of STAT_KEYS) bonus[k] += e.bonus_percent[k] ?? 0;
  }
  return bonus;
}

/** Base values (species initial + growth + grade-down carry) without allocation. */
export function baseValues(species: SpeciesDef, level: number, baseBonus: Stats): Stats {
  const out = zeroStats();
  for (const k of STAT_KEYS) out[k] = Math.floor(species.base_stats[k] + species.growth_profile[k] * (level - 1) + baseBonus[k]);
  return out;
}

export function computeStats(species: SpeciesDef, level: number, alloc: Stats, baseBonus: Stats, cfg: GameConfig, bonusPercent: Stats = zeroStats()): Stats {
  const base = baseValues(species, level, baseBonus);
  const out = zeroStats();
  for (const k of STAT_KEYS) {
    const raw = base[k] + alloc[k] * cfg.progression.stat_point_value[k];
    out[k] = Math.max(k === 'hp' ? 1 : 0, Math.floor(raw * (1 + bonusPercent[k] / 100)));
  }
  return out;
}

export function characterStats(state: CharacterState, content: ContentBundle, cfg: GameConfig): Stats {
  const sp = content.species.get(state.species_id);
  if (!sp) throw new Error(`species ${state.species_id} not loaded`);
  return computeStats(sp, state.level, state.alloc, state.base_bonus, cfg, passiveBonus(state.equipped, content));
}

/** §36 common correction of current HP/MP when max values change: keep ratio, clamp to max. */
export function correctCurrent(cur: number, oldMax: number, newMax: number): number {
  if (newMax <= 0) return 0;
  if (oldMax <= 0) return newMax;
  if (cur >= oldMax) return newMax;
  return Math.min(newMax, Math.max(cur > 0 ? 1 : 0, Math.floor((cur / oldMax) * newMax)));
}
