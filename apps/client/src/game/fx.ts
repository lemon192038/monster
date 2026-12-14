// Pixel-art attack effects (docs/spec/13, 14). Drawn procedurally on the art-pixel grid: no smoothing, no blur, no glow.
// Display only: effects are started by server events and never decide hits (§13-5). They never hide enemies or
// attack previews (§103): the renderer redraws telegraph outlines above them.
//   - ledger effects: 500 catalog entries, 5 stages (anticipation, body, hit flash, particles, afterglow) with the
//     ledger's playback time, frame count, variation and priority
//   - own effects: normal-attack combo steps, hits, critical hits, parries, dodges and misses (made for this game)
import { chooseFx, paletteFor, type FxDef, type FxForm, type ShapeDef } from '@monster/shared';

const S = 16; // art pixels per tile (matches sprites)
const MAX_ACTIVE = 28;
const DEDUPE_MS = 80;

export type OwnKind = 'combo' | 'hit' | 'crit' | 'parry' | 'dodge' | 'miss';

interface Inst {
  def: FxDef | null; own: OwnKind | null; form: FxForm;
  x: number; y: number; ang: number; born: number; dur: number; frames: number; prio: number;
  size: number; reach: number; arc: number; pal: readonly string[]; seed: number; step: number; last: boolean; heavy: boolean; ground: boolean;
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
  private recent = new Map<string, number>();
  shakeUntil = 0;

  get active(): number { return this.list.length; }

  /** Attack event from the server. Returns the chosen ledger effect (for tests / diagnostics). */
  attack(m: { kind: 'combo' | 'skill' | 'enemy'; src: string; x: number; y: number; fx: number; fy: number; shape: ShapeDef | null; el: string; range?: number; step?: number; last?: boolean; ref?: string; vfx?: string | null; heavy?: boolean }, isSelf: boolean): FxDef | null {
    const ang = Math.atan2(m.fy || 0, m.fx || 1);
    const size = m.shape ? (m.shape.kind === 'line' ? m.shape.length : m.shape.radius) : 1.2;
    if (m.kind === 'combo') {
      const tint = tintOf(m.el);
      const arc = m.shape?.kind === 'cone' ? (m.shape.angle_deg * Math.PI) / 180 : m.shape?.kind === 'line' ? 0 : Math.PI * 0.6;
      const reach = m.shape?.kind === 'circle' ? (m.shape.offset ?? 0) : 0;
      const form: FxForm = m.shape?.kind === 'line' ? 'lance' : m.shape?.kind === 'cone' ? 'slash' : 'impact';
      this.push({ def: null, own: 'combo', form, x: m.x, y: m.y, ang, born: performance.now(), dur: m.last ? 300 : 220, frames: m.last ? 8 : 6, prio: isSelf ? 2 : 1,
        size, reach, arc, pal: [tint[0], tint[1], tint[2], tint[2], '#ffffff', tint[1]], seed: Math.random() * 1e9, step: m.step ?? 0, last: !!m.last, heavy: !!m.last, ground: false }, `combo:${m.src}`);
      if (m.last && isSelf) this.shakeUntil = performance.now() + 90;
      return null;
    }
    const def = chooseFx({ vfx: m.vfx, element: m.el, shape: m.shape, range: m.range, ref: m.ref, heavy: m.heavy });
    const big = m.heavy || def.priority >= 3 || def.use === 'ボス演出';
    const form = def.form;
    const reach = m.kind === 'skill' ? 0 : m.shape?.kind === 'circle' ? (m.shape.offset ?? 0) : 0;
    this.push({ def, own: null, form, x: m.x, y: m.y, ang: ang + (VAR_ANGLE[def.variation] ?? 0) * (form === 'slash' || form === 'heavy' ? 1 : 0),
      born: performance.now(), dur: def.duration_ms * (big ? 1.15 : 1), frames: def.frames, prio: def.priority + (isSelf ? 1 : 0) + (m.kind === 'enemy' && m.heavy ? 1 : 0),
      size: Math.max(0.8, size), reach, arc: m.shape?.kind === 'cone' ? (m.shape.angle_deg * Math.PI) / 180 : Math.PI * 0.9,
      pal: paletteFor(def.category), seed: Math.random() * 1e9, step: 0, last: false, heavy: big, ground: form === 'ring' || form === 'crack' || form === 'rain' || form === 'cloud' }, `${def.id}:${Math.round(m.x * 2)}:${Math.round(m.y * 2)}`);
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
    this.list = this.list.filter((i) => now - i.born < i.dur);
    for (const i of this.list) {
      if (i.ground !== ground) continue;
      // off-screen effects are not drawn (§13-5)
      const m = i.size + i.reach + 3;
      if (i.x < v.cx - m || i.y < v.cy - m || i.x > v.cx + v.w / v.px + m || i.y > v.cy + v.h / v.px + m) continue;
      const raw = (now - i.born) / i.dur;
      const t = Math.min(1, Math.floor(raw * i.frames) / Math.max(1, i.frames - 1)); // stepped frames, no interpolation
      new Painter(g, v, i, t).run();
    }
  }
}

/** Draws one effect instance at one frame. Local coordinates: x forward along the facing, y to the right; units are tiles. */
class Painter {
  private cos: number; private sin: number; private ap: number;
  constructor(private g: CanvasRenderingContext2D, private v: View, private i: Inst, private t: number) {
    this.cos = Math.cos(i.ang); this.sin = Math.sin(i.ang);
    this.ap = v.scale; // device pixels per art pixel
  }

  run() {
    const i = this.i;
    if (i.own) return this.own();
    const t = this.t, p = i.pal;
    // ① anticipation ② body ③ hit flash ④ particles ⑤ afterglow (§13-4), back to front (§13-5)
    const ant = stage(t, 0, 0.2), body = stage(t, 0.12, 0.72), hit = stage(t, 0.45, 0.62), part = stage(t, 0.45, 0.95), glow = stage(t, 0.8, 1);
    if (part >= 0) this.particles(part, true);
    if (ant >= 0) this.anticipation(ant);
    if (body >= 0) this.body(i.form, body);
    if (hit >= 0) this.flash(this.hitPoint(), (i.heavy ? 0.7 : 0.45) * (1 - hit * 0.5), p[4]!, p[3]!);
    if (part >= 0) this.particles(part, false);
    if (glow >= 0) this.afterglow(glow);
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

  // ---------------------------------------------------------------- own effects (normal attack, results)
  private own() {
    const i = this.i, t = this.t, p = i.pal;
    switch (i.own) {
      case 'combo': {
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
