// Combat math (§9, §10, §39). Deterministic given rng.
import type { GameConfig } from '../config.ts';
import type { Element, ShapeDef, Stats } from '../types.ts';

export interface Defender {
  stats: Stats;
  primary: Element;
  weaknesses: Element[];
  resistances: Partial<Record<Element, number>>;
}

export function elementMultiplier(atkEl: Element, def: Defender, cfg: GameConfig): number {
  if (atkEl === 'none') return 1;
  let m = 1;
  if (def.weaknesses.includes(atkEl)) m *= cfg.combat.weak_multiplier;
  else if (cfg.combat.strong_affinity.some(([a, b]) => a === atkEl && b === def.primary)) m *= cfg.combat.weak_multiplier;
  else if (cfg.combat.special_affinity.some(([a, b]) => (a === atkEl && b === def.primary) || (b === atkEl && a === def.primary))) m *= cfg.combat.weak_multiplier;
  const res = def.resistances[atkEl] ?? 0;
  m *= 1 - Math.max(-1, Math.min(0.9, res));
  return m;
}

export function computeDamage(
  p: { power: number; scaling: 'attack' | 'magic_attack'; element: Element; attacker: Stats },
  def: Defender,
  cfg: GameConfig,
  rng: () => number,
  extraMultiplier = 1,
): { damage: number; crit: boolean } {
  const atk = p.attacker[p.scaling];
  const dstat = p.scaling === 'attack' ? def.stats.defense : def.stats.magic_defense;
  const C = cfg.combat.defense_constant;
  const critChance = Math.min(0.75, cfg.combat.crit_base + p.attacker.luck * cfg.combat.crit_per_luck);
  const crit = rng() < critChance;
  const raw = p.power * Math.max(1, atk) * (C / (C + Math.max(0, dstat))) * elementMultiplier(p.element, def, cfg) * (crit ? cfg.combat.crit_multiplier : 1) * extraMultiplier;
  return { damage: Math.max(1, Math.floor(raw)), crit };
}

/** §39: speed shortens recovery, clamped to configured bounds. */
export function attackInterval(baseRecoveryMs: number, speed: number, cfg: GameConfig): number {
  const v = baseRecoveryMs * (1 - Math.min(0.8, speed * cfg.combat.speed_interval_factor));
  return Math.round(Math.min(cfg.combat.attack_interval_max_ms, Math.max(cfg.combat.attack_interval_min_ms, v)));
}

export function moveSpeed(speed: number, cfg: GameConfig): number {
  return Math.min(cfg.combat.max_move_speed, cfg.combat.base_move_speed + speed * cfg.combat.move_speed_per_speed);
}

/** Is point (px,py) with radius pr inside shape anchored at (ox,oy) facing (fx,fy)? */
export function inShape(shape: ShapeDef, ox: number, oy: number, fx: number, fy: number, px: number, py: number, pr: number): boolean {
  const len = Math.hypot(fx, fy) || 1;
  const ux = fx / len, uy = fy / len;
  if (shape.kind === 'circle') {
    const cx = ox + ux * (shape.offset ?? 0), cy = oy + uy * (shape.offset ?? 0);
    return Math.hypot(px - cx, py - cy) <= shape.radius + pr;
  }
  const dx = px - ox, dy = py - oy;
  if (shape.kind === 'cone') {
    const d = Math.hypot(dx, dy);
    if (d > shape.radius + pr) return false;
    if (d <= pr) return true;
    const cos = (dx * ux + dy * uy) / d;
    const half = (shape.angle_deg / 2) * (Math.PI / 180);
    return Math.acos(Math.max(-1, Math.min(1, cos))) <= half + Math.asin(Math.min(1, pr / d));
  }
  const along = dx * ux + dy * uy;
  const perp = Math.abs(-dx * uy + dy * ux);
  return along >= -pr && along <= shape.length + pr && perp <= shape.width / 2 + pr;
}
