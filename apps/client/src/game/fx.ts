// Pixel-art attack effects (docs/spec/13, 14). Drawn procedurally on the art-pixel grid: no smoothing, no blur, no glow.
// Display only: effects are started by server events and never decide hits (§13-5). They never hide enemies or
// attack previews (§103): the renderer redraws telegraph outlines above them.
//   - ledger effects: 500 catalog entries, 5 stages (anticipation, body, hit flash, particles, afterglow) with the
//     ledger's playback time, frame count, variation and priority
//   - own effects: normal-attack combo steps, hits, critical hits, parries, dodges and misses (made for this game)
import { chooseFx, paletteFor, propFor, STYLE_PROP, type FxDef, type FxForm, type PropPick, type ShapeDef } from '@monster/shared';
import { drawProp } from './props.ts';

const S = 16; // art pixels per tile (matches sprites)
const MAX_ACTIVE = 28;
const DEDUPE_MS = 80;
/** normal-attack styles that swing a held weapon (the body's own weapon is hidden while it is swung) */
const WEAPON_STYLES = new Set(['hammer', 'sword', 'scythe', 'toolstrike']);

export type OwnKind = 'combo' | 'hit' | 'crit' | 'parry' | 'dodge' | 'miss';

interface Inst {
  def: FxDef | null; own: OwnKind | null; form: FxForm;
  x: number; y: number; ang: number; born: number; dur: number; frames: number; prio: number;
  size: number; reach: number; arc: number; pal: readonly string[]; seed: number; step: number; last: boolean; heavy: boolean; ground: boolean;
  /** 資料18 race normal-attack style and charge level */
  style?: string; level?: number;
  /** 資料19: species family motif, tier 1-5, body scale, secondary-element colours, per-species variant */
  motif?: string; tier?: number; scale?: number; mpal?: readonly [string, string, string, string]; vs?: number;
  /** owner decision 2026-12-16: the object the skill's name says (槌, 槍, 隕石…) and how far behind the caster stands */
  prop?: PropPick | null; back?: number; noBody?: boolean;
  /** owner fix 2026-12-16: the effect follows its attacker (offset from the attacker's drawn position) */
  src?: string; dx?: number; dy?: number;
}

export interface View { cx: number; cy: number; px: number; scale: number; w: number; h: number }

// element -> colours for own (normal attack / hit) effects: [outline, edge tint, core]
const ELEMENT_TINT: Record<string, [string, string, string]> = {
  fire: ['#3a1206', '#ff9a4a', '#fff0d0'], water: ['#0a2240', '#7ac8ff', '#f0faff'], ice: ['#10283a', '#a8e4ff', '#ffffff'],
  thunder: ['#1e1838', '#ffe45a', '#ffffff'], wind: ['#103024', '#9ae8c0', '#ffffff'], earth: ['#2a1c0e', '#d0a070', '#fff4e0'],
  rock: ['#26221c', '#b8a890', '#f8f4ec'], light: ['#3a3008', '#ffe890', '#ffffff'], holy: ['#3a3008', '#fff0a0', '#ffffff'],
  dark: ['#0e0618', '#a878d8', '#f0e0ff'], curse: ['#18060e', '#e070b0', '#ffe8f4'], poison: ['#142408', '#a8e060', '#f4ffe0'],
  plant: ['#0e2410', '#90e070', '#f8fff0'], life: ['#0e2410', '#a8f0a0', '#ffffff'],
};
// 資料18: race normal-attack styles -> drawing form (own effects reuse the ledger body forms where they fit)
const STYLE_FORM: Record<string, FxForm> = {
  fist: 'impact', gearpunch: 'impact', chomp: 'impact', squash: 'impact', smash: 'impact', heavyblow: 'impact', ram: 'impact',
  kick: 'slash', sweep: 'slash', sweep_heavy: 'slash', claw: 'slash', vclaw: 'slash', darkslash: 'slash', slash: 'slash', tail: 'slash', mandible: 'slash',
  thrust: 'lance', stab: 'lance', sting: 'lance', bone: 'lance', shadowstab: 'lance', spiritpalm: 'lance', stretch: 'lance', tongue: 'lance',
  vine: 'lance', shadowblade: 'lance', crystalspike: 'lance', pounce: 'lance',
  // owner decision 2026-12-16: species-fitting normal attacks (付喪神 swings its tool, knights a sword, jellyfish lash)
  sword: 'slash', hammer: 'impact', scythe: 'slash', toolstrike: 'impact', tentacle: 'lance',
  windwave: 'projectile', featherblade: 'projectile', boneshard: 'projectile', shot: 'projectile', elembolt: 'projectile', foxfire: 'projectile',
  afterimage: 'lance', lightspear: 'lance', spiritwave: 'lance',
  breath: 'wave', elemwave: 'wave', quake: 'crack', roots: 'pillar', shadowspike: 'pillar', lightburst: 'burst', shards: 'burst',
};
// styles whose material has its own colour regardless of element
const STYLE_TINT: Record<string, [string, string, string]> = {
  vclaw: ['#2a0610', '#e04060', '#ffd8e0'], bone: ['#2a2620', '#e8e0c8', '#ffffff'], boneshard: ['#2a2620', '#e8e0c8', '#ffffff'],
  tongue: ['#3a0c1c', '#f080a8', '#ffe8f0'], chomp: ['#2a1a0c', '#f0d080', '#ffffff'], gearpunch: ['#1c2028', '#a0b0c0', '#ffffff'], shot: ['#1c2028', '#ffd060', '#ffffff'],
  crystalspike: ['#0c2430', '#90e8ff', '#ffffff'], shards: ['#0c2430', '#90e8ff', '#ffffff'], vine: ['#0e2410', '#70c850', '#e8ffd8'], roots: ['#241808', '#a07840', '#f0e0c0'],
  shadowstab: ['#0a0614', '#7050a0', '#d8c8f0'], afterimage: ['#0a0614', '#7050a0', '#d8c8f0'], shadowblade: ['#0a0614', '#7050a0', '#d8c8f0'], shadowspike: ['#0a0614', '#7050a0', '#d8c8f0'],
  foxfire: ['#3a1206', '#ff9a4a', '#fff0d0'], spiritpalm: ['#101830', '#88a8e8', '#f0f4ff'], spiritwave: ['#101830', '#88a8e8', '#f0f4ff'],
};
// 資料19 §3: the 12 families' motif colours [outline, main, light, accent]
const MOTIF_PAL: Record<string, [string, string, string, string]> = {
  humanoid: ['#1a1c2c', '#9ab8ff', '#f0f4ff', '#c8a8ff'], beastfolk: ['#2a1608', '#ffb060', '#fff0d8', '#ff7040'],
  aquatic: ['#08203a', '#60c0ff', '#e8f8ff', '#a0f0d0'], plant_spirit: ['#0e2410', '#88e070', '#f4ffe8', '#ffe070'],
  demon: ['#14061c', '#b040e0', '#f8d8ff', '#ff3050'], angel: ['#2a2408', '#fff0a0', '#ffffff', '#ffd860'],
  dragon: ['#2a0e06', '#ff8a30', '#fff0c0', '#ffd040'], giant_oni: ['#20140a', '#d09060', '#fff0d8', '#a07850'],
  undead: ['#0a1420', '#88c8e8', '#f0fbff', '#c04050'], slime: ['#0c2018', '#70e0a0', '#f0fff4', '#a080ff'],
  yokai: ['#200a18', '#ff7ab0', '#fff0f6', '#80e0ff'], artificial: ['#0c1420', '#70e8ff', '#ffffff', '#ffd040'],
};
const tintOf = (el: string): [string, string, string] => ELEMENT_TINT[el] ?? ['#1c1f26', '#c8d0dc', '#ffffff'];

function rng(seed: number) {
  let s = seed >>> 0 || 1;
  return () => { s ^= s << 13; s ^= s >>> 17; s ^= s << 5; return ((s >>> 0) % 10000) / 10000; };
}
const clamp01 = (v: number) => Math.max(0, Math.min(1, v));
/** local progress of a stage [a, b] or -1 outside it */
const stage = (t: number, a: number, b: number) => (t < a || t > b ? -1 : (t - a) / Math.max(1e-6, b - a));
const ease = (v: number) => 1 - (1 - v) * (1 - v);

const VAR_ANGLE: Record<string, number> = { up_diag: -0.5, down_diag: 0.5 };
const PHYSICAL = new Set(['通常斬撃', '重斬撃', '刺突・突進', '打撃・拳撃', '飛び道具']);

export class FxEngine {
  private list: Inst[] = [];
  private hammers: { x: number; y: number; ang: number; len: number; offset: number; born: number; dur: number }[] = [];
  private recent = new Map<string, number>();
  /** owner fix 2026-12-17: the attacker's body moves with its attack (wind-up, lunge, squash and stretch) */
  private poses = new Map<string, { born: number; dur: number; fx: number; fy: number; heavy: boolean; armed: boolean }>();
  pose(id: string, now = performance.now()): { dx: number; dy: number; sx: number; sy: number; dir: 'up' | 'down' | 'left' | 'right'; armed: boolean } | null {
    const p = this.poses.get(id);
    if (!p) return null;
    const t = (now - p.born) / p.dur;
    if (t >= 1) { this.poses.delete(id); return null; }
    const k = p.heavy ? 1.5 : 1;
    let a: number, sx: number, sy: number;
    if (t < 0.3) { const u = t / 0.3; a = -0.07 * u * k; sx = 1 + 0.08 * u; sy = 1 - 0.08 * u; } // wind-up: lean back, crouch
    else if (t < 0.5) { const u = (t - 0.3) / 0.2; a = (-0.07 + 0.25 * u) * k; sx = 1.08 - 0.14 * u; sy = 0.92 + 0.16 * u; } // strike: lunge forward, stretch
    else { const u = (t - 0.5) / 0.5; a = 0.18 * k * (1 - u); sx = 0.94 + 0.06 * u; sy = 1.08 - 0.08 * u; } // recover
    const dir = Math.abs(p.fx) >= Math.abs(p.fy) ? (p.fx >= 0 ? 'right' : 'left') : p.fy >= 0 ? 'down' : 'up';
    return { dx: p.fx * a, dy: p.fy * a - (p.heavy ? Math.sin(Math.PI * Math.min(1, t * 1.6)) * 0.06 : 0), sx, sy, dir, armed: p.armed };
  }
  private posePush(src: string, fx: number, fy: number, dur: number, heavy: boolean, armed = false) {
    const d = Math.hypot(fx, fy) || 1;
    this.poses.set(src, { born: performance.now(), dur: Math.max(260, Math.min(520, dur)), fx: fx / d, fy: fy / d, heavy, armed });
    if (this.poses.size > 300) for (const [k, v] of this.poses) if (performance.now() - v.born > v.dur) this.poses.delete(k);
  }
  /** a caster whose hammer is in the air: its later hits of the same skill draw no second hammer */
  private thrownUntil = new Map<string, number>();
  shakeUntil = 0;
  /** drawn (interpolated / predicted) position of a unit, set by the renderer every frame */
  anchor: ((id: string) => { x: number; y: number } | null) | null = null;

  /** attacks that start at the attacker follow it, so a moving body never walks through its own attack */
  private follow(i: Inst, src: string, back: number, fx: number, fy: number) {
    const a = this.anchor?.(src);
    if (!a) return;
    const ox = i.x - (fx || 0) * back, oy = i.y - (fy || 0) * back; // where the server says the attacker stood
    if (Math.hypot(ox - a.x, oy - a.y) > 2.5) return; // not cast from the body (traps, delayed areas)
    i.src = src; i.dx = i.x - ox; i.dy = i.y - oy; i.x = a.x + i.dx; i.y = a.y + i.dy;
    if (i.prop?.motion === 'fall' || i.form === 'rain' || i.form === 'fall') { i.src = undefined; } // things dropped from the sky stay where they land
  }

  get active(): number { return this.list.length; }

  /** Attack event from the server. Returns the chosen ledger effect (for tests / diagnostics). */
  attack(m: { kind: 'combo' | 'skill' | 'enemy'; src: string; x: number; y: number; fx: number; fy: number; shape: ShapeDef | null; el: string; range?: number; step?: number; last?: boolean; ref?: string; vfx?: string | null; heavy?: boolean; style?: string; level?: number; motif?: string; tier?: number; bs?: number; el2?: string; vs?: number; boomerang?: { ms: number; offset: number; len: number }; nm?: string }, isSelf: boolean): FxDef | null {
    const ang = Math.atan2(m.fy || 0, m.fx || 1);
    // トール: the thrown hammer flies out and comes back on a slightly outer path, like a boomerang
    const bm = m.boomerang ?? (m.ref && HAMMER_SKILLS[m.ref] ? { ...HAMMER_SKILLS[m.ref]!, len: m.shape?.kind === 'line' ? m.shape.length : 7 } : undefined);
    // a thrown skill starts at the caster, not at the far end of its range
    const back = m.kind === 'skill' ? (m.range ?? 0) : 0;
    if (bm) this.thrownUntil.set(m.src, performance.now() + bm.ms + 900);
    if (bm) this.hammers.push({ x: m.x - (m.fx || 0) * back, y: m.y - (m.fy || 0) * back, ang, len: bm.len, offset: bm.offset, born: performance.now(), dur: bm.ms });
    const size = m.shape ? (m.shape.kind === 'line' ? m.shape.length : m.shape.radius) : 1.2;
    if (m.kind === 'combo') {
      const tint = tintOf(m.el);
      const arc = m.shape?.kind === 'cone' ? (m.shape.angle_deg * Math.PI) / 180 : m.shape?.kind === 'line' ? 0 : Math.PI * 0.6;
      const reach = m.shape?.kind === 'circle' ? (m.shape.offset ?? 0) : 0;
      const style = m.style && STYLE_FORM[m.style] ? m.style : undefined;
      const tint2 = (style && STYLE_TINT[style]) || tint;
      const form: FxForm = style ? STYLE_FORM[style]! : m.shape?.kind === 'line' ? 'lance' : m.shape?.kind === 'cone' ? 'slash' : 'impact';
      const level = Math.min(4, m.level ?? 0), heavy = !!m.last || level >= 2; // charge is unlimited; the effect stops growing at 4
      const slow = form === 'wave' || form === 'crack' || form === 'pillar' || form === 'projectile';
      // 資料19 §4: 0.12-0.28 s normally, 0.25-0.45 s for charged breath / heavy impacts / large shots
      const dur = heavy ? Math.min(450, 300 + (slow ? 60 : 0) + level * 40) : Math.min(280, 200 + (m.last ? 40 : 0) + (slow ? 40 : 0));
      // §4: large species 1.2-1.8x, tiny 0.65-0.9x (decorations only: the trail keeps the real hit area)
      const scale = Math.max(0.65, Math.min(1.8, (m.bs ?? 0.55) / 0.55));
      const durR = style && STYLE_PROP[style] ? Math.max(dur, 340) : dur; // a weapon swing needs time to read
      const mp = m.motif ? MOTIF_PAL[m.motif] : undefined;
      const mpal: [string, string, string, string] | undefined = mp ? [mp[0], mp[1], mp[2], m.el2 && ELEMENT_TINT[m.el2] ? ELEMENT_TINT[m.el2]![1] : mp[3]] : undefined;
      const ci: Inst = { def: null, own: 'combo', form, x: m.x, y: m.y, ang, born: performance.now(), dur: durR, frames: style && STYLE_PROP[style] ? 12 : heavy ? 8 : 6, prio: isSelf ? 2 : 1, motif: mp ? m.motif : undefined, tier: m.tier ?? 1, scale, mpal, vs: m.vs ?? 0,
        size, reach, arc, pal: [tint2[0], tint2[1], tint2[2], tint2[2], '#ffffff', tint2[1]], seed: Math.random() * 1e9, step: m.step ?? 0, last: !!m.last, heavy,
        ground: form === 'crack' || form === 'pillar' || (m.fy || 0) < -0.6, style, level }; // facing away: drawn behind the body
      this.follow(ci, m.src, 0, m.fx, m.fy);
      this.posePush(m.src, m.fx || 0, m.fy || 0, durR, heavy, !!(style && STYLE_PROP[style] && WEAPON_STYLES.has(style)));
      this.push(ci, `combo:${m.src}:${style ?? ''}`);
      if (heavy && isSelf) this.shakeUntil = performance.now() + 90 + level * 40;
      return null;
    }
    const name = m.nm ?? (m.kind === 'enemy' ? m.ref : undefined);
    const def = chooseFx({ vfx: m.vfx, element: m.el, shape: m.shape, range: m.range, ref: m.ref, heavy: m.heavy, name });
    const thrown = (this.thrownUntil.get(m.src) ?? 0) > performance.now();
    const prop0 = bm ? null : propFor(name);
    const prop = prop0 && thrown && prop0.prop === 'hammer' ? null : prop0;
    const big = m.heavy || def.priority >= 3 || def.use === 'ボス演出';
    const form = def.form;
    const reach = m.kind === 'skill' ? 0 : m.shape?.kind === 'circle' ? (m.shape.offset ?? 0) : 0;
    const si: Inst = { def, own: null, form, x: m.x, y: m.y, ang: ang + (VAR_ANGLE[def.variation] ?? 0) * (form === 'slash' || form === 'heavy' ? 1 : 0),
      born: performance.now(), dur: Math.max(def.duration_ms * (big ? 1.15 : 1), prop ? (prop.motion === 'fall' ? 750 : 560) : 0), frames: prop ? Math.max(def.frames, 12) : def.frames, prio: def.priority + (isSelf ? 1 : 0) + (m.kind === 'enemy' && m.heavy ? 1 : 0),
      size: Math.max(0.8, size), reach, arc: m.shape?.kind === 'cone' ? (m.shape.angle_deg * Math.PI) / 180 : Math.PI * 0.9,
      pal: paletteFor(def.category), seed: Math.random() * 1e9, step: 0, last: false, heavy: big, ground: form === 'ring' || form === 'crack' || form === 'rain' || form === 'cloud',
      prop, back, noBody: !!bm || (!!prop && (form === 'beam' || form === 'lance' || form === 'projectile' || form === 'bolt' || form === 'slash' || form === 'heavy')) };
    const key = `${def.id}:${Math.round(m.x * 2)}:${Math.round(m.y * 2)}`;
    this.follow(si, m.src, back, m.fx, m.fy);
    if (si.src) this.posePush(m.src, m.fx || 0, m.fy || 0, 420, big);
    this.push(si, key);
    if (big && (form === 'heavy' || form === 'fall' || form === 'pillar' || form === 'impact') && isSelf) this.shakeUntil = performance.now() + 120;
    return def;
  }

  /** Own small effects for combat results (hit / critical / parry / dodge / miss). */
  result(kind: OwnKind, x: number, y: number, el = 'none') {
    const tint = tintOf(el);
    const dur = kind === 'crit' ? 320 : kind === 'parry' ? 360 : kind === 'dodge' ? 260 : 200;
    this.push({ def: null, own: kind, form: 'burst', x, y, ang: 0, born: performance.now(), dur, frames: kind === 'crit' || kind === 'parry' ? 8 : 5, prio: kind === 'crit' || kind === 'parry' ? 2 : 1,
      size: kind === 'crit' ? 0.8 : 0.5, reach: 0, arc: 0, pal: kind === 'crit' ? ['#3a2a06', '#ffd060', '#fff6c8', '#fff6c8', '#ffffff', '#ff9a3a'] : kind === 'parry' ? ['#0a1a30', '#6ab8ff', '#d8f0ff', '#d8f0ff', '#ffffff', '#a0d8ff'] : [tint[0], tint[1], tint[2], tint[2], '#ffffff', tint[1]],
      seed: Math.random() * 1e9, step: 0, last: false, heavy: false, ground: false }, `${kind}:${Math.round(x * 4)}:${Math.round(y * 4)}`);
  }

  private push(i: Inst, key: string) {
    const now = i.born;
    const prev = this.recent.get(key);
    if (prev !== undefined && now - prev < DEDUPE_MS) return; // §13-5: no stacking of the same effect at the same spot
    this.recent.set(key, now);
    if (this.recent.size > 200) for (const [k, t] of this.recent) if (now - t > 1000) this.recent.delete(k);
    this.list.push(i);
    if (this.list.length > MAX_ACTIVE) {
      // drop the lowest priority (oldest first) to stay within budget (§1329)
      let worst = 0;
      for (let k = 1; k < this.list.length; k++) if (this.list[k]!.prio < this.list[worst]!.prio || (this.list[k]!.prio === this.list[worst]!.prio && this.list[k]!.born < this.list[worst]!.born)) worst = k;
      this.list.splice(worst, 1);
    }
  }

  private drawHammers(g: CanvasRenderingContext2D, v: View, now: number) {
    this.hammers = this.hammers.filter((h) => now - h.born < h.dur);
    const ap = v.scale;
    for (const h of this.hammers) {
      const t = (now - h.born) / h.dur;
      const at = hammerPos(h, t);
      const rot = Math.round(t * 8) * (Math.PI / 4); // stepped spin
      const rc = Math.cos(rot), rs = Math.sin(rot);
      // a short streak of light behind it
      for (let k = 1; k <= 3; k++) {
        const tr = hammerPos(h, Math.max(0, t - k * 0.04));
        g.fillStyle = k === 1 ? '#80e8f8' : '#4a7890';
        g.fillRect(Math.round((tr.x - v.cx) * S) * ap, Math.round((tr.y - v.cy) * S) * ap, 3 * ap, 3 * ap);
      }
      const K = 3; // the thrown hammer is about 1.3 tiles across: large enough to read as Mjolnir, not a toy
      HAMMER_ART.forEach((row, y) => { for (let x = 0; x < row.length; x++) {
        const col = HAMMER_PAL[row[x]!];
        if (!col) continue;
        const lx = (x - 3) * K, ly = (y - 3) * K;
        const wx = at.x + (lx * rc - ly * rs) / S, wy = at.y + (lx * rs + ly * rc) / S;
        g.fillStyle = col;
        g.fillRect((Math.round((wx - v.cx) * S) - 1) * ap, (Math.round((wy - v.cy) * S) - 1) * ap, K * ap, K * ap);
      } });
      // crackling arcs around it
      if (Math.floor(now / 60) % 2 === 0) for (let k = 0; k < 4; k++) { const a = rot + k * 1.57 + 0.4; g.fillStyle = '#e8ffff'; g.fillRect(Math.round((at.x + Math.cos(a) * 0.9 - v.cx) * S) * ap, Math.round((at.y + Math.sin(a) * 0.9 - v.cy) * S) * ap, 2 * ap, 2 * ap); }
    }
  }

  /** Camera shake offset in art pixels (1 px, short): never enough to hide anything. */
  shake(now: number): { x: number; y: number } {
    if (now >= this.shakeUntil) return { x: 0, y: 0 };
    const f = Math.floor(now / 30) % 4;
    return { x: f === 0 ? 1 : f === 2 ? -1 : 0, y: f === 1 ? 1 : f === 3 ? -1 : 0 };
  }

  /** Ground effects (rings, cracks, rain shadows, clouds) under units. */
  drawGround(g: CanvasRenderingContext2D, v: View) { this.draw(g, v, true); }
  /** Everything else above units. */
  drawAbove(g: CanvasRenderingContext2D, v: View) { this.draw(g, v, false); }

  private draw(g: CanvasRenderingContext2D, v: View, ground: boolean) {
    const now = performance.now();
    if (!ground) this.drawHammers(g, v, now);
    this.list = this.list.filter((i) => now - i.born < i.dur);
    for (const i of this.list) {
      if (i.src && this.anchor) { const a = this.anchor(i.src); if (a) { const ps = this.pose(i.src, now); i.x = a.x + (i.dx ?? 0) + (ps?.dx ?? 0); i.y = a.y + (i.dy ?? 0) + (ps?.dy ?? 0); } }
      if (i.ground !== ground && !(i.prop && i.ground && !ground)) continue; // ground effects still draw their object above units
      // off-screen effects are not drawn (§13-5)
      const m = i.size + i.reach + 3;
      if (i.x < v.cx - m || i.y < v.cy - m || i.x > v.cx + v.w / v.px + m || i.y > v.cy + v.h / v.px + m) continue;
      const raw = (now - i.born) / i.dur;
      const t = Math.min(1, Math.floor(raw * i.frames) / Math.max(1, i.frames - 1)); // stepped frames, no interpolation
      new Painter(g, v, i, t, ground).run();
    }
  }
}

/** 雷槌: 7x7 pixel hammer (iron head, gold band, white-cyan core, wrapped handle) */
const HAMMER_ART = [
  'nNNNNNn',
  'NNAZANN',
  'nNNNNNn',
  '...r...',
  '...n...',
  '...r...',
  '...n...',
];
const HAMMER_PAL: Record<string, string> = { N: '#7a8088', n: '#4a5058', A: '#e0b040', Z: '#e8ffff', r: '#4a5868' };
/** player skills that throw the hammer: flight time and sideways offset of the way back */
const HAMMER_SKILLS: Record<string, { ms: number; offset: number }> = { us_thor_2: { ms: 700, offset: 0.8 }, sk_thor_return: { ms: 900, offset: 0.8 } };

export function hammerPos(h: { x: number; y: number; ang: number; len: number; offset: number }, t: number): { x: number; y: number } {
  // out along the line, swing to the side at the far end, back on the outer path
  const c = Math.cos(h.ang), s = Math.sin(h.ang);
  const fwd = t < 0.5 ? h.len * ease(t * 2) : h.len * (1 - ease((t - 0.5) * 2) * 1);
  const side = Math.sin(Math.PI * t) * h.offset * (t < 0.5 ? 0.3 : 1);
  return { x: h.x + fwd * c - side * s, y: h.y + fwd * s + side * c };
}

/** Draws one effect instance at one frame. Local coordinates: x forward along the facing, y to the right; units are tiles. */
class Painter {
  private cos: number; private sin: number; private ap: number;
  constructor(private g: CanvasRenderingContext2D, private v: View, private i: Inst, private t: number, private groundPass = false) {
    this.cos = Math.cos(i.ang); this.sin = Math.sin(i.ang);
    this.ap = v.scale; // device pixels per art pixel
  }

  run() {
    const i = this.i;
    if (i.own) return this.own();
    if (i.ground && !this.groundPass) { if (i.prop && this.t < 1) this.propLayer(); return; }
    const t = this.t, p = i.pal;
    // ① anticipation ② body ③ hit flash ④ particles ⑤ afterglow (§13-4), back to front (§13-5)
    const ant = stage(t, 0, 0.2), body = stage(t, 0.12, 0.72), hit = stage(t, 0.45, 0.62), part = stage(t, 0.45, 0.95), glow = stage(t, 0.8, 1);
    if (part >= 0) this.particles(part, true);
    if (ant >= 0) this.anticipation(ant);
    if (body >= 0 && !i.noBody) this.body(i.form, body);
    if (i.prop && t < 1 && !i.ground) this.propLayer();
    if (hit >= 0) this.flash(this.hitPoint(), (i.heavy ? 0.7 : 0.45) * (1 - hit * 0.5), p[4]!, p[3]!);
    if (part >= 0) this.particles(part, false);
    if (glow >= 0) this.afterglow(glow);
  }

  /** the named object, drawn large over the effect (owner decision 2026-12-16) */
  private propLayer() {
    const i = this.i, pr = i.prop!;
    drawProp({ dot: (x, y, c, sz) => this.dot(x, y, c, sz), wdot: (x, y, c, sz) => this.wdot(x, y, c, sz), ang: i.ang, pal: i.pal }, pr.prop, pr.motion, pr.count, this.t, Math.max(1, i.size), i.reach, i.back ?? 0);
  }

  // ---------------------------------------------------------------- primitives (art-pixel grid)
  private dot(lx: number, ly: number, color: string, size = 1) {
    const i = this.i, v = this.v;
    const wx = i.x + lx * this.cos - ly * this.sin, wy = i.y + lx * this.sin + ly * this.cos;
    const ax = Math.round((wx - v.cx) * S), ay = Math.round((wy - v.cy) * S);
    const ap = this.ap;
    this.g.fillStyle = color;
    this.g.fillRect(ax * ap - Math.floor((size - 1) / 2) * ap, ay * ap - Math.floor((size - 1) / 2) * ap, size * ap, size * ap);
  }
  /** world-aligned dot (not rotated with the facing): for things that rise or fall on screen */
  private wdot(dx: number, dy: number, color: string, size = 1) {
    const i = this.i, v = this.v, ap = this.ap;
    const ax = Math.round((i.x + dx - v.cx) * S), ay = Math.round((i.y + dy - v.cy) * S);
    this.g.fillStyle = color;
    this.g.fillRect(ax * ap - Math.floor((size - 1) / 2) * ap, ay * ap - Math.floor((size - 1) / 2) * ap, size * ap, size * ap);
  }
  private arc(r: number, a0: number, a1: number, color: string, size = 1, cx = 0, cy = 0) {
    const steps = Math.max(2, Math.ceil(Math.abs(a1 - a0) * r * S));
    for (let k = 0; k <= steps; k++) { const a = a0 + ((a1 - a0) * k) / steps; this.dot(cx + Math.cos(a) * r, cy + Math.sin(a) * r, color, size); }
  }
  private line(x0: number, y0: number, x1: number, y1: number, color: string, size = 1) {
    const steps = Math.max(1, Math.ceil(Math.hypot(x1 - x0, y1 - y0) * S));
    for (let k = 0; k <= steps; k++) this.dot(x0 + ((x1 - x0) * k) / steps, y0 + ((y1 - y0) * k) / steps, color, size);
  }
  private wline(x0: number, y0: number, x1: number, y1: number, color: string, size = 1) {
    const steps = Math.max(1, Math.ceil(Math.hypot(x1 - x0, y1 - y0) * S));
    for (let k = 0; k <= steps; k++) this.wdot(x0 + ((x1 - x0) * k) / steps, y0 + ((y1 - y0) * k) / steps, color, size);
  }
  /** outlined stroke: dark edge, then the colour, then a light core (§13-3: outline / mid / light separated) */
  private stroke(fn: (color: string, size: number) => void, thick: number) {
    const p = this.i.pal;
    fn(p[0]!, thick + 2);
    fn(p[2]!, thick);
    if (thick >= 2) fn(p[3]!, Math.max(1, thick - 2));
  }
  private flash(at: { x: number; y: number }, r: number, core: string, edge: string) {
    const n = Math.max(2, Math.round(r * S));
    for (let k = -n; k <= n; k++) { this.dot(at.x + k / S, at.y, Math.abs(k) > n / 2 ? edge : core); this.dot(at.x, at.y + k / S, Math.abs(k) > n / 2 ? edge : core); }
    const d = Math.round(n * 0.5);
    for (let k = -d; k <= d; k++) { this.dot(at.x + k / S, at.y + k / S, edge); this.dot(at.x + k / S, at.y - k / S, edge); }
    this.dot(at.x, at.y, core, 3);
  }
  private hitPoint(): { x: number; y: number } {
    const i = this.i;
    switch (i.form) {
      case 'slash': case 'heavy': case 'wave': return { x: i.size * 0.75 + i.reach, y: 0 };
      case 'lance': case 'projectile': case 'bolt': case 'beam': return { x: i.size + i.reach, y: 0 };
      default: return { x: i.reach, y: 0 };
    }
  }

  // ---------------------------------------------------------------- stages
  private anticipation(s: number) {
    const i = this.i, p = i.pal, r = rng(i.seed);
    const physical = PHYSICAL.has(i.def?.category ?? '');
    if (physical) { // short afterimage of the weapon / fist drawn back
      const back = -0.3 * (1 - s);
      this.line(back, -0.25, back, 0.25, p[1]!, 1);
      return;
    }
    // particles gather to the origin (or spread for 拡散), a sigil for holy / curse / composite
    const n = i.heavy ? 14 : 9;
    const conv = i.def?.variation !== 'spread';
    for (let k = 0; k < n; k++) {
      const a = r() * Math.PI * 2, d0 = 0.5 + r() * 0.7;
      const d = conv ? d0 * (1 - ease(s)) : d0 * ease(s);
      this.dot(i.reach + Math.cos(a) * d, Math.sin(a) * d, k % 3 === 0 ? p[4]! : p[2]!);
    }
    if (/神聖|呪詛|複合|空間/.test(i.def?.category ?? '')) this.arc(0.45 + 0.15 * s, 0, Math.PI * 2 * s, p[3]!, 1, i.reach, 0);
  }

  private body(form: FxForm, s: number) {
    const i = this.i, p = i.pal, R = i.size, e = ease(s), r = rng(i.seed + 7);
    const fade = s > 0.8; // thinner on the last body frames instead of popping out
    const thick = (i.heavy ? 3 : 2) - (fade ? 1 : 0);
    switch (form) {
      case 'slash': case 'heavy': {
        const half = Math.min(Math.PI, i.arc / 2) * (i.def?.variation === 'circle' ? 2 : 1);
        const dir = i.def?.variation === 'left' ? -1 : 1;
        const head = -half + 2 * half * e;
        const tail = Math.max(-half, head - half * 0.9);
        const rad = R * 0.8 + i.reach;
        this.stroke((c, sz) => this.arc(rad, dir * tail, dir * head, c, sz), form === 'heavy' ? thick + 1 : thick);
        if (form === 'heavy') for (let k = 0; k < 6; k++) this.dot(rad * Math.cos(dir * head) + (r() - 0.5) * 0.6, rad * Math.sin(dir * head) + (r() - 0.5) * 0.6, p[1]!, 2);
        break;
      }
      case 'lance': {
        const len = (R + i.reach) * e, w = i.heavy ? 0.18 : 0.12;
        this.stroke((c, sz) => this.line(0.2, 0, len, 0, c, sz), thick);
        for (let k = 0; k < 4; k++) { this.dot(len - k / S, -w + (k / S), p[3]!); this.dot(len - k / S, w - (k / S), p[3]!); }
        break;
      }
      case 'impact': {
        const rr = 0.15 + R * 0.7 * e;
        this.stroke((c, sz) => this.arc(rr, 0, Math.PI * 2, c, sz, i.reach, 0), Math.max(1, thick - 1));
        for (let k = 0; k < 8; k++) { const a = (k / 8) * Math.PI * 2; this.line(i.reach + Math.cos(a) * rr * 0.5, Math.sin(a) * rr * 0.5, i.reach + Math.cos(a) * rr * 0.8, Math.sin(a) * rr * 0.8, p[3]!); }
        break;
      }
      case 'projectile': {
        const dist = Math.max(R, i.reach, 1.5);
        const hx = 0.3 + (dist - 0.3) * e;
        for (let k = 1; k <= 6; k++) this.dot(hx - k * 0.09, 0, k < 3 ? p[3]! : p[1]!, k < 3 ? 2 : 1);
        this.dot(hx, 0, p[0]!, 5); this.dot(hx, 0, p[2]!, 3); this.dot(hx, 0, p[4]!, 1);
        break;
      }
      case 'burst': {
        const rr = R * (0.2 + 0.8 * e);
        this.stroke((c, sz) => this.arc(rr, 0, Math.PI * 2, c, sz, i.reach, 0), Math.max(1, thick - (s > 0.5 ? 1 : 0)));
        if (s < 0.5) for (let k = 0; k < 10; k++) { const a = r() * Math.PI * 2, d = rr * r(); this.dot(i.reach + Math.cos(a) * d, Math.sin(a) * d, p[3]!, 2); }
        break;
      }
      case 'pillar': {
        const h = 2.2 * e, w = Math.max(0.25, R * 0.35);
        const bx = i.reach;
        for (let k = -w; k <= w; k += 1 / S) {
          const edge = Math.abs(k) > w - 1.5 / S;
          this.wline(bx * this.cos + k, bx * this.sin, bx * this.cos + k, bx * this.sin - h, edge ? p[0]! : Math.abs(k) < w * 0.35 ? p[3]! : p[2]!);
        }
        this.arc(w * 1.4, 0, Math.PI * 2, p[1]!, 1, bx, 0);
        break;
      }
      case 'ring': {
        const rr = R * (0.4 + 0.6 * e);
        this.stroke((c, sz) => this.arc(rr, 0, Math.PI * 2, c, sz, i.reach, 0), 1);
        const rot = s * Math.PI;
        for (let k = 0; k < 6; k++) { const a = rot + (k / 6) * Math.PI * 2; this.dot(i.reach + Math.cos(a) * rr, Math.sin(a) * rr, p[4]!, 3); }
        for (let k = 0; k < 4; k++) { const a = -rot + (k / 4) * Math.PI * 2; this.line(i.reach + Math.cos(a) * rr * 0.55, Math.sin(a) * rr * 0.55, i.reach + Math.cos(a + Math.PI / 2) * rr * 0.55, Math.sin(a + Math.PI / 2) * rr * 0.55, p[2]!); }
        break;
      }
      case 'wave': {
        const half = Math.min(Math.PI, Math.max(0.6, i.arc / 2));
        for (let band = 0; band < 3; band++) {
          const rr = (R + i.reach) * clamp01(e - band * 0.15);
          if (rr > 0.2) this.arc(rr, -half, half, band === 0 ? p[3]! : band === 1 ? p[2]! : p[1]!, band === 0 ? 2 : 1);
        }
        break;
      }
      case 'rain': {
        for (let k = 0; k < (i.heavy ? 14 : 9); k++) {
          const gx = i.reach + (r() - 0.5) * 2 * R, gy = (r() - 0.5) * 2 * R, delay = r() * 0.5;
          const f = clamp01((s - delay) / 0.5);
          if (f <= 0) continue;
          const wx = gx * this.cos - gy * this.sin, wy = gx * this.sin + gy * this.cos;
          if (f < 1) this.wline(wx, wy - 1.8 * (1 - f) - 0.3, wx, wy - 1.8 * (1 - f), p[3]!);
          else { this.wdot(wx - 0.1, wy, p[2]!); this.wdot(wx + 0.1, wy, p[2]!); }
          this.wdot(wx, wy, p[1]!);
        }
        break;
      }
      case 'vortex': {
        const turns = 1.6, arms = 3;
        for (let a = 0; a < arms; a++) for (let k = 0; k < 18; k++) {
          const f = k / 18, ang = s * Math.PI * 3 + a * ((Math.PI * 2) / arms) + f * turns * Math.PI;
          const rr = R * f * (0.4 + 0.6 * e);
          this.dot(i.reach + Math.cos(ang) * rr, Math.sin(ang) * rr, f > 0.7 ? p[1]! : f > 0.35 ? p[2]! : p[3]!, f < 0.3 ? 2 : 1);
        }
        break;
      }
      case 'fall': {
        const fall = clamp01(s / 0.7);
        const bx = i.reach * this.cos, by = i.reach * this.sin;
        if (fall < 1) { const y = by - 2.4 * (1 - fall); this.wline(bx, y - 0.6, bx, y, p[2]!, 2); this.wdot(bx, y, p[0]!, 5); this.wdot(bx, y, p[3]!, 3); }
        else this.arc(R * (0.3 + (s - 0.7) * 2), 0, Math.PI * 2, p[2]!, 2, i.reach, 0);
        break;
      }
      case 'crack': {
        for (let k = 0; k < 5; k++) {
          let a = r() * Math.PI * 2, x = i.reach, y = 0;
          const segs = 4, reach = R * e;
          for (let q = 0; q < segs; q++) {
            a += (r() - 0.5) * 1.2;
            const nx = x + Math.cos(a) * (reach / segs), ny = y + Math.sin(a) * (reach / segs);
            this.line(x, y, nx, ny, q === 0 ? p[3]! : p[2]!, 1);
            x = nx; y = ny;
          }
        }
        break;
      }
      case 'beam': {
        const len = R * e;
        for (let k = 0; k < 8; k++) { const a = (k / 8) * Math.PI * 2; const l = k % 2 === 0 ? len : len * 0.55; this.line(i.reach, 0, i.reach + Math.cos(a) * l, Math.sin(a) * l, k % 2 === 0 ? p[3]! : p[2]!, k % 2 === 0 ? 2 : 1); }
        break;
      }
      case 'bolt': {
        const rb = rng(i.seed + Math.floor(s * 8)); // flickers every frame
        const end = Math.max(R, i.reach, 1);
        let x = 0, y = 0;
        for (let q = 1; q <= 6; q++) {
          const nx = (end * q) / 6, ny = q === 6 ? 0 : (rb() - 0.5) * 0.7;
          this.stroke((c, sz) => this.line(x, y, nx, ny, c, sz), 1);
          x = nx; y = ny;
        }
        if (p[5]) this.dot(end, 0, p[5], 3);
        break;
      }
      case 'cloud': {
        for (let k = 0; k < 6; k++) {
          const a = r() * Math.PI * 2, d = r() * R * 0.8 * e, rr = 0.25 + r() * 0.3;
          const cx = i.reach + Math.cos(a) * d, cy = Math.sin(a) * d;
          // dithered puff: every other art pixel, no transparency blur
          for (let gx = -rr; gx <= rr; gx += 2 / S) for (let gy = -rr; gy <= rr; gy += 2 / S) if (gx * gx + gy * gy <= rr * rr) this.dot(cx + gx, cy + gy, k % 2 ? p[2]! : p[1]!);
        }
        break;
      }
    }
  }

  private particles(s: number, back: boolean) {
    const i = this.i, p = i.pal, r = rng(i.seed + (back ? 101 : 202));
    const n = (i.heavy ? 16 : 11) - (back ? 4 : 0);
    const center = this.hitPoint();
    const varn = i.def?.variation ?? 'spread';
    const cat = i.def?.category ?? '';
    for (let k = 0; k < n; k++) {
      const a = r() * Math.PI * 2, sp = 0.4 + r() * 0.8;
      let x = center.x + Math.cos(a) * sp * s, y = center.y + Math.sin(a) * sp * s;
      if (varn === 'converge') { x = center.x + Math.cos(a) * sp * (1 - s); y = center.y + Math.sin(a) * sp * (1 - s); }
      // screen-space drift for rising / falling particles
      const drift = varn === 'rise' || /炎|毒|闇|呪詛/.test(cat) ? -0.8 * s : varn === 'fall' || /水|土/.test(cat) ? 0.6 * s : 0;
      const wx = x * this.cos - y * this.sin, wy = x * this.sin + y * this.cos + drift;
      if ((k + Math.floor(s * 6)) % 4 === 3 && s > 0.6) continue; // thinning out instead of vanishing at once
      const col = back ? p[1]! : k % 3 === 0 ? p[4]! : k % 3 === 1 ? p[3]! : (p[5] ?? p[2]!);
      if (/氷|空間/.test(cat)) { this.wdot(wx, wy, col); this.wdot(wx + 1 / S, wy + 1 / S, col); } // shards
      else if (/光|宇宙|神聖/.test(cat) && k % 2 === 0) { this.wdot(wx, wy, col); this.wdot(wx - 1 / S, wy, p[2]!); this.wdot(wx + 1 / S, wy, p[2]!); this.wdot(wx, wy - 1 / S, p[2]!); this.wdot(wx, wy + 1 / S, p[2]!); } // stars
      else this.wdot(wx, wy, col, back ? 1 : k % 4 === 0 ? 2 : 1);
    }
  }

  private afterglow(s: number) {
    const i = this.i, p = i.pal, r = rng(i.seed + 303), c = this.hitPoint();
    const n = Math.round((i.heavy ? 6 : 4) * (1 - s)) + 1;
    for (let k = 0; k < n; k++) this.dot(c.x + (r() - 0.5) * i.size, c.y + (r() - 0.5) * i.size, k % 2 ? p[3]! : p[2]!);
  }

  /** plain combo strike by hit-area shape (no race style) */
  private plainCombo() {
    const i = this.i, t = this.t, p = i.pal;
        const e = ease(clamp01(t / 0.7)), thin = t > 0.7;
        const sz = (i.last ? 3 : 2) - (thin ? 1 : 0);
        if (i.form === 'lance') { // thrust: streak forward, bright tip, then a short flash at full reach
          const len = i.size * e;
          this.line(0.25, 0, len, 0, p[0]!, sz + 2); this.line(0.25, 0, len, 0, p[1]!, sz); this.line(0.35, 0, len, 0, p[2]!, 1);
          if (t > 0.5) this.flash({ x: i.size, y: 0 }, i.last ? 0.4 : 0.25, p[4]!, p[1]!);
        } else if (i.form === 'slash') { // sweep: an arc crossing the cone with two fading afterimages; alternate direction per combo step
          const half = i.arc / 2, dir = i.step % 2 === 0 ? 1 : -1, rad = i.size * 0.75;
          const head = -half + 2 * half * e;
          for (let ghost = 2; ghost >= 0; ghost--) {
            const h = head - ghost * 0.35;
            if (h < -half) continue;
            const col = ghost === 0 ? p[2]! : ghost === 1 ? p[1]! : p[0]!;
            this.arc(rad, dir * Math.max(-half, h - half * 0.6), dir * h, col, ghost === 0 ? sz : 1);
          }
          if (t > 0.55) this.flash({ x: rad * Math.cos(dir * half * 0.6), y: rad * Math.sin(dir * half * 0.6) }, i.last ? 0.35 : 0.2, p[4]!, p[1]!);
        } else { // jab / bite: a short crescent at the reach point, then three sparks
          const rad = i.size * 0.8, cx = i.reach * 0.6;
          const a = (i.arc / 2) * (i.step % 2 === 0 ? 1 : -1);
          this.arc(rad, -a * e, a * e, p[0]!, sz + 2, cx, 0); this.arc(rad, -a * e, a * e, p[1]!, sz, cx, 0); this.arc(rad * 0.92, -a * e * 0.8, a * e * 0.8, p[2]!, 1, cx, 0);
          if (t > 0.45) for (let k = 0; k < 3; k++) { const ang = (k - 1) * 0.5; const d = cx + rad + 0.1 + (t - 0.45) * 0.5; this.dot(Math.cos(ang) * d, Math.sin(ang) * d, p[4]!); }
        }
        if (i.last && t > 0.35 && t < 0.8) this.arc(0.2 + t * 0.4, 0, Math.PI * 2, p[1]!, 1, i.form === 'lance' ? i.size : i.size * 0.6, 0);
  }

  // ---------------------------------------------------------------- 資料19 family motifs (12 families x tier x species variant)
  /** omen drawn before the trail (first 20%): gathering or rising particles, a sigil for higher tiers */
  private motifPre() {
    const i = this.i, t = this.t, mp = i.mpal!, k = i.scale ?? 1, r = rng(i.seed + 11 + (i.vs ?? 0));
    const s = stage(t, 0, 0.25);
    if (s < 0) return;
    const n = 5 + ((i.vs ?? 0) % 4) + (i.tier ?? 1);
    switch (i.motif) {
      case 'demon': case 'undead': // particles sucked toward the body
        for (let q = 0; q < n; q++) { const a = r() * Math.PI * 2, d = (0.5 + r() * 0.5) * k * (1 - ease(s)); this.dot(Math.cos(a) * d, Math.sin(a) * d, q % 2 ? mp[1] : mp[3], 1); }
        break;
      case 'angel': // small halo above
        this.wline(-0.22 * k, -0.62 * k, 0.22 * k, -0.62 * k, mp[3], 2);
        break;
      case 'artificial': { // targeting reticle at the strike point
        const x = i.size * 0.8 + i.reach * 0.5, rr = 0.3 * k * (1.4 - 0.4 * s);
        this.arc(rr, 0, Math.PI * 2, mp[1], 1, x, 0);
        for (let q = 0; q < 4; q++) { const a = (q / 4) * Math.PI * 2; this.line(x + Math.cos(a) * rr * 0.6, Math.sin(a) * rr * 0.6, x + Math.cos(a) * rr * 1.3, Math.sin(a) * rr * 1.3, mp[1]); }
        break;
      }
      case 'giant_oni': // dust kicked up behind the stance
        for (let q = 0; q < n; q++) this.wdot((r() - 0.5) * 0.8 * k, 0.3 * k - r() * 0.3 * s, mp[3], 2);
        break;
      default: // gathering motes in the family colours
        for (let q = 0; q < Math.ceil(n / 2); q++) { const a = r() * Math.PI * 2, d = (0.3 + r() * 0.3) * k * (1 - s); this.dot(Math.cos(a) * d, Math.sin(a) * d, mp[3]); }
    }
    if ((i.tier ?? 1) >= 3) this.arc(0.4 * k, 0, Math.PI * 2 * s, mp[1], 1); // higher tiers: a sigil ring draws itself
  }

  /** family impact flash (middle) and particles (end); tiers add more, per-species variant shifts angles and counts */
  private motifPost() {
    const i = this.i, t = this.t, mp = i.mpal!, k = i.scale ?? 1, tier = i.tier ?? 1, vs = i.vs ?? 0;
    const r = rng(i.seed + 23 + vs);
    const at = { x: i.form === 'lance' || i.form === 'projectile' ? i.size : i.form === 'impact' || i.form === 'pillar' || i.form === 'crack' || i.form === 'burst' ? i.reach : i.size * 0.75 + i.reach, y: 0 };
    const hit = stage(t, 0.4, 0.65), part = stage(t, 0.5, 1);
    const n = 4 + (vs % 3) + tier, rot = (vs % 7) * 0.4;
    if (hit >= 0) {
      const rr = (0.18 + 0.12 * tier) * k * (1 - hit * 0.4);
      switch (i.motif) {
        case 'angel': // symmetric four-point holy star
          for (let q = 0; q < 4; q++) { const a = (q / 4) * Math.PI * 2; this.line(at.x, at.y, at.x + Math.cos(a) * rr * 1.6, Math.sin(a) * rr * 1.6, q % 2 ? mp[3] : mp[2], 2); }
          this.dot(at.x, at.y, '#ffffff', 3);
          break;
        case 'demon': // dark-red cross slash with a curse ring
          this.line(at.x - rr, -rr, at.x + rr, rr, mp[3], 2); this.line(at.x - rr, rr, at.x + rr, -rr, mp[1], 2); this.arc(rr * 1.2, 0, Math.PI * 2, mp[0], 1, at.x, 0);
          break;
        case 'dragon': // thick glowing band at the point of impact
          for (let q = -1; q <= 1; q++) this.line(at.x - rr, q * rr * 0.5, at.x + rr, q * rr * 0.5, q === 0 ? mp[2] : mp[1], q === 0 ? 3 : 2);
          break;
        case 'giant_oni': // heavy outline burst with rock chips falling to the ground
          this.stroke((c, sz) => this.arc(rr * 1.3, 0, Math.PI * 2, c, sz, at.x, 0), 2);
          break;
        case 'undead': // cold blade-like ghost arc
          this.arc(rr * 1.4, -1 + rot * 0.2, 1 + rot * 0.2, mp[1], 2, at.x - rr, 0); this.arc(rr * 1.4, -0.8, 0.8, mp[2], 1, at.x - rr * 0.6, 0);
          break;
        case 'artificial': // concentric rings
          this.arc(rr, 0, Math.PI * 2, mp[1], 1, at.x, 0); this.arc(rr * 1.6, 0, Math.PI * 2, mp[3], 1, at.x, 0); this.dot(at.x, 0, mp[2], 3);
          break;
        default: this.flash(at, rr, mp[2], mp[1]);
      }
      if (tier >= 2) this.arc(rr * 1.9, rot, rot + Math.PI * 0.6, mp[3], 1, at.x, 0); // second trace for higher tiers
      if (tier >= 4) for (let q = 0; q < 6; q++) { const a = rot + (q / 6) * Math.PI * 2; this.dot(at.x + Math.cos(a) * rr * 2.2, Math.sin(a) * rr * 2.2, mp[2], 2); } // geometric marks
    }
    if (part < 0) return;
    const fade = (q: number) => (q + Math.floor(part * 6)) % 4 === 3 && part > 0.6; // thinning out, never all at once
    for (let q = 0; q < n; q++) {
      if (fade(q)) continue;
      const a = rot + r() * Math.PI * 2, d = (0.2 + r() * 0.6) * k * part;
      const x = at.x + Math.cos(a) * d, y = Math.sin(a) * d;
      const wx = x * this.cos - y * this.sin, wy = x * this.sin + y * this.cos;
      switch (i.motif) {
        case 'plant_spirit': this.wdot(wx, wy + part * 0.3, q % 2 ? mp[1] : mp[3], 2); this.wdot(wx + 1 / S, wy + part * 0.3 - 1 / S, mp[1]); break; // leaves / pollen drifting down
        case 'aquatic': this.wdot(wx, wy - part * 0.4, mp[2]); this.wdot(wx + 1 / S, wy - part * 0.4, mp[1]); this.wdot(wx, wy - part * 0.4 - 1 / S, mp[1]); break; // bubbles rising
        case 'demon': case 'undead': this.wdot(wx, wy - part * 0.5, q % 2 ? mp[1] : mp[3], 1); break; // rising dark embers / spirit light
        case 'angel': if (q % 2 === 0) { this.wdot(wx, wy, mp[2]); this.wdot(wx - 1 / S, wy, mp[3]); this.wdot(wx + 1 / S, wy, mp[3]); this.wdot(wx, wy - 1 / S, mp[3]); this.wdot(wx, wy + 1 / S, mp[3]); } else this.wdot(wx, wy + part * 0.2, mp[2]); break; // stars and feathers
        case 'dragon': this.wdot(wx - Math.cos(i.ang) * part * 0.4, wy - Math.sin(i.ang) * part * 0.4, q % 2 ? mp[1] : mp[3], 2); break; // tail of the element
        case 'giant_oni': this.wdot(wx, wy + part * 0.5, mp[3], 2); break; // rock chips falling
        case 'slime': this.wdot(wx, wy + part * part * 0.4, q % 3 ? mp[1] : mp[3], q % 2 ? 2 : 3); break; // round gel splashes
        case 'yokai': if (q % 3 === 0) { this.wdot(wx, wy - part * 0.3, mp[3], 3); this.wdot(wx, wy - part * 0.3 - 1 / S, mp[2]); } else this.wdot(wx, wy + part * 0.2, '#f4ecd8', 2); break; // small will-o-wisps and paper scraps
        case 'artificial': this.wdot(wx, wy, q % 2 ? mp[2] : mp[3]); if (q % 3 === 0) { this.wdot(wx - 1 / S, wy, mp[1]); this.wdot(wx + 1 / S, wy, mp[1]); } break; // stardust
        case 'beastfolk': this.wline(wx, wy, wx - Math.cos(i.ang) * 0.15, wy - Math.sin(i.ang) * 0.15, q % 2 ? mp[1] : mp[3]); break; // wind of the lunge
        default: this.wdot(wx, wy, q % 2 ? mp[1] : mp[3], q % 3 === 0 ? 2 : 1); // humanoid: magic motes
      }
    }
    if (i.motif === 'humanoid' && tier >= 3 && hit >= 0) { const rr = 0.35 * k; for (let q = 0; q < 3; q++) { const a0 = rot + (q / 3) * Math.PI * 2, a1 = a0 + (Math.PI * 2) / 3; this.line(at.x + Math.cos(a0) * rr, Math.sin(a0) * rr, at.x + Math.cos(a1) * rr, Math.sin(a1) * rr, mp[3]); } } // geometric magic sigil
  }

  // ---------------------------------------------------------------- 資料18 race normal attacks
  /** draws a styled normal attack; false = fall back to the plain combo strike of its form */
  private styled(style: string): boolean {
    const i = this.i, t = this.t, p = i.pal, e = ease(clamp01(t / 0.7)), r = rng(i.seed);
    const sz = (i.heavy ? 3 : 2) - (t > 0.7 ? 1 : 0);
    const tipFlash = (x: number, rr: number) => { if (t > 0.5) this.flash({ x, y: 0 }, rr, p[4]!, p[1]!); };
    const sp = STYLE_PROP[style];
    if (sp) { // species-fitting weapon / tool / limb, with a light trail behind it
      // owner fix 2026-12-17: the tool is sized to the body that holds it (about 0.6 of its height) and held at the hand
      const len = (sp.prop === 'tentacle' ? 1.1 : 0.62) * Math.max(0.8, Math.min(1.4, i.scale ?? 1)), hand = 0.22;
      if (sp.motion === 'swing' && t > 0.3 && t < 0.6) { const s2 = clamp01((t - 0.3) / 0.2), head = -2.2 + 3.1 * s2 * s2; this.arc(len + hand, Math.max(-2.2, head - 1.2), head, p[1]!, 1); } // strike trail only
      drawProp({ dot: (x, y, c, s2) => this.dot(x, y, c, s2), wdot: (x, y, c, s2) => this.wdot(x, y, c, s2), ang: i.ang, pal: i.pal }, sp.prop, sp.motion, 1, t, len, hand, 0, len);
      if (t > 0.5) tipFlash(0.85 * Math.max(0.8, Math.min(1.4, i.scale ?? 1)), 0.15);
      return true;
    }
    switch (style) {
      case 'claw': case 'vclaw': case 'mandible': { // three parallel claw marks raking across the cone (mandible: two pincers)
        const marks = style === 'mandible' ? 2 : 3, half = Math.min(1.2, i.arc / 2), dir = i.step % 2 === 0 ? 1 : -1;
        for (let k = 0; k < marks; k++) {
          const rad = i.size * (0.55 + k * 0.16);
          const a0 = style === 'mandible' ? (k === 0 ? -half : half) : -half, a1 = style === 'mandible' ? (k === 0 ? -half * (1 - e) : half * (1 - e)) : -half + 2 * half * e;
          this.arc(rad, dir * a0, dir * a1, p[0]!, sz + 1); this.arc(rad, dir * a0, dir * a1, p[1]!, Math.max(1, sz - 1));
        }
        if (style === 'vclaw' && t > 0.4) for (let k = 0; k < 5; k++) { const f = clamp01((t - 0.4) / 0.6) * (0.4 + k * 0.12); const d = i.size * 0.8 * (1 - f); this.dot(d, (r() - 0.5) * 0.3, k % 2 ? '#ff6080' : '#ffd8e0', 2); } // drained life flows back
        if (t > 0.55) this.flash({ x: i.size * 0.7, y: 0 }, 0.2, p[4]!, p[1]!);
        return true;
      }
      case 'kick': case 'tail': case 'sweep_heavy': { // wide arc with a thick leading edge
        const half = i.arc / 2, rad = i.size * 0.8, head = -half + 2 * half * e;
        this.stroke((c, s2) => this.arc(rad, Math.max(-half, head - 0.9), head, c, s2), sz + (style === 'kick' ? 0 : 1));
        if (style === 'tail') for (let k = 0; k < 4; k++) this.dot(Math.cos(head) * (rad + 0.15), Math.sin(head) * (rad + 0.15) + (r() - 0.5) * 0.2, p[3]!, 2);
        return true;
      }
      case 'vine': case 'stretch': case 'tongue': { // a stretching limb: wavy for vines, thick and round for slime / tongue
        const len = i.size * e, n = Math.max(2, Math.ceil(len * S / 2));
        for (let k = 0; k <= n; k++) {
          const x = 0.25 + (len - 0.25) * (k / n), y = style === 'vine' ? Math.sin(k * 0.9 + t * 8) * 0.12 : 0;
          this.dot(x, y, p[0]!, style === 'vine' ? 4 : 6); this.dot(x, y, p[1]!, style === 'vine' ? 2 : 4);
        }
        this.dot(len, 0, p[2]!, style === 'vine' ? 3 : 5);
        if (style === 'vine' && t > 0.4) for (let k = 0; k < 3; k++) this.dot(len * (0.3 + k * 0.25), (k % 2 ? 1 : -1) * 0.16, '#a0e070', 2); // leaves
        tipFlash(i.size, 0.22);
        return true;
      }
      case 'crystalspike': { // spikes grow out along the line one after another
        const n = Math.max(3, Math.round(i.size * 2.5));
        for (let k = 0; k < n; k++) {
          const f = clamp01(e * n - k); if (f <= 0) continue;
          const x = 0.4 + (k / n) * i.size, h = (0.18 + (k % 2) * 0.12) * f;
          this.line(x - 0.08, 0, x, (k % 2 ? 1 : -1) * h, p[0]!, 3); this.line(x - 0.08, 0, x, (k % 2 ? 1 : -1) * h, p[1]!, 1); this.dot(x, (k % 2 ? 1 : -1) * h, p[4]!);
        }
        return true;
      }
      case 'lightspear': case 'spiritwave': case 'afterimage': { // long straight streak; spirit wave ripples, afterimage is a dark copy of a thrust
        const len = i.size * e;
        for (let k = 0; k <= Math.ceil(len * S / 2); k++) {
          const x = 0.3 + (len - 0.3) * (k / Math.max(1, Math.ceil(len * S / 2))), y = style === 'spiritwave' ? Math.sin(k * 0.7 - t * 10) * 0.1 : 0;
          this.dot(x, y, p[0]!, 4); this.dot(x, y, style === 'afterimage' && k % 2 ? p[0]! : p[1]!, 2);
        }
        this.dot(len, 0, p[4]!, style === 'lightspear' ? 4 : 2);
        if (style === 'lightspear') { this.dot(len - 0.2, -0.12, p[2]!, 2); this.dot(len - 0.2, 0.12, p[2]!, 2); }
        return true;
      }
      case 'windwave': case 'featherblade': case 'boneshard': case 'shot': case 'elembolt': case 'foxfire': { // flying shot with its own head shape
        const hx = 0.3 + (Math.max(1, i.size) - 0.3) * e;
        for (let k = 1; k <= 5; k++) this.dot(hx - k * 0.1, 0, k < 3 ? p[3]! : p[1]!, 1);
        if (style === 'windwave') { this.stroke((c, s2) => this.arc(0.35, -1.1, 1.1, c, s2, hx - 0.35, 0), 1); }
        else if (style === 'featherblade') { for (let k = 0; k < 3; k++) { this.line(hx - k * 0.18, 0, hx - k * 0.18 - 0.14, -0.14, p[1]!, 2); this.line(hx - k * 0.18, 0, hx - k * 0.18 - 0.14, 0.14, p[1]!, 2); } this.dot(hx, 0, p[4]!, 2); }
        else if (style === 'boneshard') { for (let k = -1; k <= 1; k++) { this.line(hx - 0.2, k * 0.14, hx, k * 0.14, p[0]!, 3); this.line(hx - 0.2, k * 0.14, hx, k * 0.14, p[2]!, 1); } }
        else if (style === 'foxfire') { const fl = Math.floor(t * 8) % 2; this.dot(hx, 0, p[0]!, 6); this.dot(hx, 0, p[1]!, 4); this.dot(hx, -0.12 - fl * 0.04, p[2]!, 2); this.dot(hx, 0, p[4]!, 1); }
        else { this.dot(hx, 0, p[0]!, style === 'shot' ? 4 : 6); this.dot(hx, 0, p[2]!, style === 'shot' ? 2 : 4); this.dot(hx, 0, p[4]!, 1); }
        return true;
      }
      case 'breath': case 'elemwave': { // expanding cone of element particles; charge level widens and thickens it
        const half = Math.min(1.2, i.arc / 2), n = 18 + (i.level ?? 0) * 10;
        for (let k = 0; k < n; k++) {
          const f = r(), a = (r() * 2 - 1) * half * (0.3 + 0.7 * f), d = i.size * f * e;
          if (d < 0.25) continue;
          this.dot(Math.cos(a) * d, Math.sin(a) * d, f < 0.35 ? p[4]! : f < 0.7 ? p[2]! : p[1]!, f < 0.5 ? 2 : 1 + (i.level ?? 0 ? 1 : 0));
        }
        this.arc(i.size * e, -half, half, p[1]!, 1);
        return true;
      }
      case 'fist': case 'gearpunch': { // short jab: motion lines toward the hit point and a small star (gear: a turning cog)
        const cx = i.reach + i.size * 0.2 * e;
        for (let k = -1; k <= 1; k++) this.line(cx - 0.55, k * 0.12, cx - 0.2 - 0.1 * Math.abs(k), k * 0.12, p[1]!);
        if (style === 'gearpunch') { const rr = 0.22 + 0.1 * e; this.stroke((c, s2) => this.arc(rr, 0, Math.PI * 2, c, s2, cx, 0), 1); for (let k = 0; k < 6; k++) { const a2 = t * 4 + (k / 6) * Math.PI * 2; this.dot(cx + Math.cos(a2) * (rr + 0.08), Math.sin(a2) * (rr + 0.08), p[2]!, 3); } }
        else this.flash({ x: cx, y: 0 }, 0.18 + 0.12 * e, p[4]!, p[1]!);
        return true;
      }
      case 'chomp': {
        const cx = i.reach, o = 0.3 * (1 - e);
        this.arc(0.32, Math.PI * 1.15, Math.PI * 1.85, p[0]!, 3, cx, o + 0.1); this.arc(0.32, Math.PI * 0.15, Math.PI * 0.85, p[0]!, 3, cx, -o - 0.1);
        for (let k = -2; k <= 2; k++) { this.dot(cx + k * 0.09, -0.24 + o, p[2]!, 2); this.dot(cx + k * 0.09, 0.24 - o, p[2]!, 2); }
        if (t > 0.6) this.flash({ x: cx, y: 0 }, 0.15, p[4]!, p[1]!);
        return true;
      }
      case 'squash': { // flattened splash at the reach point with droplets
        const cx = i.reach, rx = (0.2 + i.size * 0.5 * e), ry = rx * 0.45;
        for (let k = 0; k <= 24; k++) { const a2 = (k / 24) * Math.PI * 2; this.dot(cx + Math.cos(a2) * ry, Math.sin(a2) * rx, p[0]!, 3); this.dot(cx + Math.cos(a2) * ry, Math.sin(a2) * rx, p[1]!, 1); }
        for (let k = 0; k < 6; k++) { const a2 = (k / 6) * Math.PI * 2 + 0.3; this.dot(cx + Math.cos(a2) * ry * 1.6, Math.sin(a2) * rx * 1.4, p[2]!, 2); }
        return true;
      }
      case 'ram': { // forward chevrons and a dust puff behind
        for (let k = 0; k < 3; k++) { const x = i.reach * 0.5 + (k * 0.22 + e * 0.4); this.line(x - 0.2, -0.3, x, 0, p[k === 2 ? 2 : 1]!, 2); this.line(x - 0.2, 0.3, x, 0, p[k === 2 ? 2 : 1]!, 2); }
        for (let k = 0; k < 4; k++) this.dot(-0.3 - r() * 0.3 * e, (r() - 0.5) * 0.5, '#c8b898', 2);
        return true;
      }
      case 'heavyblow': case 'smash': { // impact ring and ground cracks; charge level grows both
        const lv = i.level ?? 0, rr = (0.15 + i.size * 0.45 * e) * (1 + lv * 0.25), cx = i.reach;
        this.stroke((c, s2) => this.arc(rr, 0, Math.PI * 2, c, s2, cx, 0), Math.max(1, sz - 1));
        if (t > 0.25) for (let k = 0; k < 4 + lv * 2; k++) { let a2 = (k / (4 + lv * 2)) * Math.PI * 2 + r() * 0.4, x = cx, y = 0; for (let q = 0; q < 3; q++) { a2 += (r() - 0.5) * 0.8; const nx = x + Math.cos(a2) * rr * 0.45, ny = y + Math.sin(a2) * rr * 0.45; this.line(x, y, nx, ny, p[0]!, 1); x = nx; y = ny; } }
        if (t < 0.5) this.flash({ x: cx, y: 0 }, 0.2 + lv * 0.1, p[4]!, p[1]!);
        return true;
      }
      case 'roots': case 'shadowspike': { // pointed spikes rising out of the ground at the target spot
        const n = 5, bx = i.reach;
        for (let k = 0; k < n; k++) {
          const ox = (k - 2) * 0.22, oy = (k % 2) * 0.14 - 0.07, h = (0.35 + (k === 2 ? 0.25 : 0) + (k % 2) * 0.1) * clamp01(e * 1.4 - k * 0.08);
          if (h <= 0) continue;
          const wx = bx * this.cos + ox, wy = bx * this.sin + oy;
          this.wline(wx - 0.06, wy, wx, wy - h, p[0]!, 3); this.wline(wx + 0.06, wy, wx, wy - h, p[0]!, 3);
          this.wline(wx - 0.03, wy, wx, wy - h, p[1]!, 1); this.wdot(wx, wy - h, p[2]!);
        }
        this.arc(0.45, 0, Math.PI * 2, p[0]!, 1, bx, 0);
        return true;
      }
      case 'quake': case 'lightburst': case 'shards': {
        this.body(STYLE_FORM[style]!, e);
        if (style === 'shards') for (let k = 0; k < 8; k++) { const a2 = (k / 8) * Math.PI * 2 + 0.2, d = i.size * (0.3 + 0.6 * e); this.dot(i.reach + Math.cos(a2) * d, Math.sin(a2) * d, p[4]!, 2); this.dot(i.reach + Math.cos(a2) * (d - 0.08), Math.sin(a2) * (d - 0.08), p[1]!, 2); }
        if (style === 'lightburst') for (let k = 0; k < 4; k++) { const a2 = (k / 4) * Math.PI * 2; this.line(i.reach + Math.cos(a2) * 0.1, Math.sin(a2) * 0.1, i.reach + Math.cos(a2) * 0.5 * e, Math.sin(a2) * 0.5 * e, p[4]!, 2); }
        return true;
      }
      default: return false;
    }
  }

  // ---------------------------------------------------------------- own effects (normal attack, results)
  private own() {
    const i = this.i, t = this.t, p = i.pal;
    switch (i.own) {
      case 'combo': {
        // 資料19 §4 order: omen behind -> trail -> impact flash -> fading particles
        if (i.motif) this.motifPre();
        if (!(i.style && this.styled(i.style))) this.plainCombo();
        if (i.motif) this.motifPost();
        break;
      }
      case 'hit': case 'crit': { // star burst at the target; critical: larger, eight rays and a ring
        const rays = i.own === 'crit' ? 8 : 4, len = i.size * ease(clamp01(t / 0.6));
        for (let k = 0; k < rays; k++) { const a = (k / rays) * Math.PI * 2 + (i.own === 'hit' ? Math.PI / 4 : 0); this.line(Math.cos(a) * len * 0.3, Math.sin(a) * len * 0.3, Math.cos(a) * len, Math.sin(a) * len, k % 2 ? p[1]! : p[2]!, t < 0.5 ? 2 : 1); }
        this.dot(0, 0, p[4]!, t < 0.4 ? 3 : 1);
        if (i.own === 'crit' && t > 0.3) this.arc(len * 1.1, 0, Math.PI * 2, p[5]!, 1);
        break;
      }
      case 'parry': { // diamond that expands and turns: reads as a deflection, distinct from hits
        const rr = 0.25 + 0.6 * ease(t);
        for (let k = 0; k < 4; k++) { const a0 = (k / 4) * Math.PI * 2 + t, a1 = ((k + 1) / 4) * Math.PI * 2 + t; this.line(Math.cos(a0) * rr, Math.sin(a0) * rr, Math.cos(a1) * rr, Math.sin(a1) * rr, k % 2 ? p[1]! : p[2]!, t < 0.5 ? 2 : 1); }
        if (t < 0.4) this.dot(0, 0, p[4]!, 3);
        break;
      }
      case 'dodge': { // three short speed lines that slide back and thin out
        for (let k = -1; k <= 1; k++) { const o = 0.15 + t * 0.4; this.wline(-o - 0.35, k * 0.18, -o, k * 0.18, k === 0 ? p[2]! : p[1]!); }
        break;
      }
      case 'miss': { // small grey puff
        const rr = 0.15 + 0.25 * t;
        for (let k = 0; k < 6; k++) { const a = (k / 6) * Math.PI * 2; this.dot(Math.cos(a) * rr, Math.sin(a) * rr, '#b8b8b8'); }
        break;
      }
    }
  }
}
