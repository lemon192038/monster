// Pixel-art objects named by skills and attacks (owner decision 2026-12-16): drawn large, on the art-pixel grid,
// with their own material colours plus the attack's element colour. Presentation only.
import type { PropId, PropMotion } from '@monster/shared';

/**
 * Templates point to the right (= the attack direction); '+' marks the grip / centre.
 * o outline, D/M/L metal dark/mid/light, W/w wood light/dark, G gold, R red cloth, B bone, F flesh,
 * a/b/c/h element outline/mid/light/highlight.
 */
const ART: Record<string, string[]> = {
  hammer: [
    '...........ooooo',
    '..........oDMMLo',
    '..........oDMMLo',
    'oooooooooGoDMMLo',
    '+wWWWWWWWGDDahMo',
    'oooooooooGoDMMLo',
    '..........oDMMLo',
    '..........oDMMLo',
    '...........ooooo',
  ],
  sword: [
    '..o..............',
    '.oGo.ooooooooooo.',
    '+wGGoLLLLLLLLLLLLo',
    '.oGo.ooooooooooo.',
    '..o..............',
  ],
  spear: [
    '...............oo..',
    '...............oLo.',
    '+WWWWWWWWWWWWWGoLLo',
    '...............oLo.',
    '...............oo..',
  ],
  axe: [
    '..........ooo.',
    '.........oMLLo',
    '........oDMMLo',
    '+WWWWWWWWGDMMLo',
    '........oDMMLo',
    '.........oMLLo',
    '..........ooo.',
  ],
  scythe: [
    '.............oo.',
    '..........oooLLo',
    '........ooLLLoo.',
    '.......oLLoo....',
    '......oLo.......',
    '+WWWWWWWWWWWWGo.',
  ],
  arrow: [
    'oo.........o..',
    '.+WWWWWWWWWLLo',
    'oo.........o..',
  ],
  tool: [ // 唐傘 (paper umbrella) swung like a club
    '..........ooooo..',
    '........ooRRRRRo.',
    '......ooRRcRRRRRo',
    '+wWWWWWWRRcRRhRRo',
    '......ooRRcRRRRRo',
    '........ooRRRRRo.',
    '..........ooooo..',
  ],
  fist: [
    '.oooo..',
    'oFFFFo.',
    'oFFFFFo',
    '+FFFFFo',
    'oFFFFFo',
    '.ooooo.',
  ],
  fang: [
    'ooooooo',
    'oBBBBBo',
    '.oB.Bo.',
    '..o+o..',
    '.oB.Bo.',
    'oBBBBBo',
    'ooooooo',
  ],
  feather: [
    '....oo.',
    '..oocco',
    '.obbco.',
    '+bbbo..',
    '.oo....',
  ],
  leaf: [
    '..ooo..',
    '.obbbo.',
    'obb+bbo',
    '.obbbo.',
    '..ooo..',
  ],
  petal: [
    '.o.o.',
    'obobo',
    '.b+b.',
    'obobo',
    '.o.o.',
  ],
  shield: [
    'oooooo.',
    'oMMMMLo',
    'oMa+aLo',
    'oMMMMLo',
    '.oMMLo.',
    '..oo...',
  ],
  star: [
    '...o...',
    '..oho..',
    'ooohooo',
    'ohh+hho',
    '.ohhho.',
    'oho.oho',
    'o.....o',
  ],
  moon: [
    '..ooo.',
    '.ocho.',
    'och...',
    'oc+...',
    'och...',
    '.ocho.',
    '..ooo.',
  ],
  meteor: [
    '..oooo..',
    '.oDMMLo.',
    'oDMahMLo',
    'oDa+hMLo',
    'oDMahMLo',
    '.oDMMLo.',
    '..oooo..',
  ],
  rock: [
    '..ooo..',
    '.oDMLo.',
    'oDM+MLo',
    'oDDMMLo',
    '.ooooo.',
  ],
  bell: [
    '...oo...',
    '..oGGo..',
    '.oGGGGo.',
    '.oGG+Go.',
    'oGGGGGGo',
    'oooooooo',
    '...oo...',
  ],
  mirror: [
    '.oooo.',
    'oGhhGo',
    'oGc+Go',
    'oGccGo',
    '.oGGo.',
    '..ww..',
  ],
  bone: [
    'oo....oo',
    'oBo..oBo',
    '.oBBBB+.',
    'oBo..oBo',
    'oo....oo',
  ],
  skull: [
    '.oooo.',
    'oBBBBo',
    'oo+oBo',
    'oBBBBo',
    '.oBoB.',
  ],
  eye: [
    '..oooo..',
    '.oBBBBo.',
    'oBBaaBBo',
    'oBa+haBo',
    'oBBaaBBo',
    '.oBBBBo.',
    '..oooo..',
  ],
  hand: [
    '.o.o.o..',
    'oFoFoFo.',
    'oFoFoFoo',
    '+FFFFFFo',
    'oFFFFFo.',
    '.ooooo..',
  ],
  orb: [
    '..ooo..',
    '.obbco.',
    'obb+hco',
    'obbbcco',
    '.obbbo.',
    '..ooo..',
  ],
  flame: [
    '...o...',
    '..oco..',
    '.ocbco.',
    'ocb+hbo',
    'ocbhbco',
    '.obbbo.',
    '..ooo..',
  ],
  ice: [
    '.......o.',
    '.....oocho',
    '+bbbbcchho',
    '.....oocho',
    '.......o.',
  ],
  snow: [
    '...o...',
    '.o.c.o.',
    '..ccc..',
    'occ+cco',
    '..ccc..',
    '.o.c.o.',
    '...o...',
  ],
  bubble: [
    '.ooo.',
    'oc.ho',
    'o.+.o',
    'o...o',
    '.ooo.',
  ],
  needle: [
    '+DMMMMLLho',
  ],
  gear: [
    '..o.o..',
    '.oMoMo.',
    'oMMMMMo',
    '.MM+MM.',
    'oMMMMMo',
    '.oMoMo.',
    '..o.o..',
  ],
  book: [
    'oooooo',
    'oRhhRo',
    'oR+hRo',
    'oRhhRo',
    'oooooo',
  ],
  horn: [
    '........o.',
    '.....oooLo',
    '+BBBBBBBLo',
    '.....ooo..',
  ],
  wing: [
    '......ooo',
    '....oobbo',
    '..oobbbco',
    '+obbbbcco',
    '..oobbbco',
    '....oobbo',
    '......ooo',
  ],
  shell: [
    '..ooo..',
    '.oMLMo.',
    'oLM+MLo',
    'oMLMLMo',
    '.ooooo.',
  ],
};

const MATERIAL: Record<string, string> = {
  o: '#1c1f26', D: '#4a5058', M: '#8a929c', L: '#dde3ea', W: '#8a5a32', w: '#4a2e18', G: '#e0b040', R: '#c8403a', B: '#ece4d0', F: '#e8b890',
};
const WEAPON = new Set<PropId>(['hammer', 'sword', 'spear', 'axe', 'scythe', 'tool']);
const PROC = new Set<PropId>(['tentacle', 'chain', 'whip', 'tail']);

export interface PropCtx {
  /** draws one art pixel block at local (forward x, right y) tile offsets, rotated with the facing */
  dot: (lx: number, ly: number, color: string, size?: number) => void;
  /** world-aligned (not rotated) */
  wdot: (dx: number, dy: number, color: string, size?: number) => void;
  /** facing in radians, for world-aligned motions */
  ang: number;
  /** element palette: outline, dark, mid, light, highlight, accent */
  pal: readonly string[];
}

const S = 16;
const ease = (v: number) => 1 - (1 - v) * (1 - v);
const clamp01 = (v: number) => Math.max(0, Math.min(1, v));

function colorOf(ch: string, pal: readonly string[]): string | null {
  if (ch === '.' ) return null;
  if (ch === '+') return MATERIAL.w!;
  if (ch === 'a') return pal[1]!;
  if (ch === 'b') return pal[2]!;
  if (ch === 'c') return pal[3]!;
  if (ch === 'h') return pal[4]!;
  return MATERIAL[ch] ?? null;
}

/** template grid, its grip and size in template pixels */
function tpl(id: PropId) {
  const rows = ART[id] ?? ART.orb!;
  let gx = 0, gy = Math.floor(rows.length / 2);
  rows.forEach((r, y) => { const k = r.indexOf('+'); if (k >= 0) { gx = k; gy = y; } });
  return { rows, gx, gy, w: Math.max(...rows.map((r) => r.length)), h: rows.length };
}

/** how long (tiles) the object should look for this motion: weapons are swung at about the attack's reach, thrown
 * things read clearly without covering the screen, things that fall from the sky are large */
export function propLength(id: PropId, motion: PropMotion, effectSize: number): number {
  const weapon = WEAPON.has(id);
  switch (motion) {
    case 'swing': case 'thrust': return weapon ? Math.max(1.3, Math.min(3, effectSize * 0.9)) : Math.max(0.9, Math.min(1.8, effectSize * 0.5));
    case 'fly': return weapon ? 2 : id === 'arrow' ? 1.2 : 1;
    case 'fall': return weapon ? 1.8 : 1.6; // owner fix 2026-12-17: no giant hammer popping in
    case 'rise': return 1.6;
    case 'spin': case 'orbit': return weapon ? 1.4 : 0.8;
    default: return 1.6;
  }
}
/** scale (art pixels per template pixel) so the object reads at that length: never the 7-pixel toy */
export function propScale(id: PropId, motion: PropMotion, effectSize: number, len?: number): number {
  const t = tpl(id);
  if (len !== undefined) return Math.max(0.4, Math.min(6, (len * S) / Math.max(t.w, t.h)));
  return Math.max(1, Math.min(6, Math.round((propLength(id, motion, effectSize) * S) / Math.max(t.w, t.h))));
}

/** stamp a template at local (x, y) tiles, turned by rot radians about its grip, k art pixels per template pixel */
function stamp(c: PropCtx, id: PropId, x: number, y: number, rot: number, k: number, world = false) {
  const t = tpl(id), cr = Math.cos(rot), sr = Math.sin(rot);
  for (let ty = 0; ty < t.h; ty++) {
    const row = t.rows[ty]!;
    for (let tx = 0; tx < row.length; tx++) {
      const col = colorOf(row[tx]!, c.pal);
      if (!col) continue;
      const lx = ((tx - t.gx) * k) / S, ly = ((ty - t.gy) * k) / S;
      const px = x + lx * cr - ly * sr, py = y + lx * sr + ly * cr;
      const d = Math.max(1, Math.round(k)); // k below 1: a held tool smaller than its template (pixels sampled down)
      if (world) c.wdot(px, py, col, d); else c.dot(px, py, col, d);
    }
  }
}

/** procedural limbs: tentacle (suckers), chain (links), whip / tail (tapering lash) */
function limb(c: PropCtx, id: PropId, len: number, t: number, side: number) {
  const n = Math.max(6, Math.round(len * S / 2));
  const reach = len * ease(clamp01(t / 0.55)) * (t > 0.75 ? 1 - (t - 0.75) * 1.2 : 1);
  for (let k = 0; k <= n; k++) {
    const f = k / n, x = 0.42 + reach * f;
    const wave = id === 'chain' ? 0 : Math.sin(f * 5 + t * 10 + side) * 0.18 * f;
    const y = side * 0.25 + wave;
    const w = id === 'tentacle' ? Math.max(2, Math.round(6 * (1 - f * 0.7))) : id === 'tail' ? Math.max(2, Math.round(5 * (1 - f * 0.6))) : 3;
    if (id === 'chain') {
      if (k % 2 === 0) { c.dot(x, y - 0.1, MATERIAL.o!, 4); c.dot(x, y - 0.1, MATERIAL.L!, 2); c.dot(x, y + 0.1, MATERIAL.o!, 4); c.dot(x, y + 0.1, MATERIAL.M!, 2); }
      else { c.dot(x, y, MATERIAL.o!, 5); c.dot(x, y, MATERIAL.M!, 3); c.dot(x, y, MATERIAL.L!, 1); }
      continue;
    }
    c.dot(x, y, c.pal[0]!, w + 2);
    c.dot(x, y, id === 'tentacle' ? c.pal[2]! : c.pal[1]!, w);
    if (id === 'tentacle' && k % 3 === 1 && w >= 3) c.dot(x, y + 0.08, c.pal[4]!, 1); // suckers
  }
  if (id === 'chain') { c.dot(0.42 + reach, side * 0.25, MATERIAL.o!, 5); c.dot(0.2 + reach, side * 0.25, MATERIAL.L!, 3); }
}

/**
 * Draw an object with its motion. size: the attack's size in tiles; reach: how far ahead the hit lands (tiles);
 * back: how far behind the effect origin the caster stands (for things thrown from the caster).
 */
export function drawProp(c: PropCtx, id: PropId, motion: PropMotion, count: number, t: number, size: number, reach: number, back: number, len?: number) {
  const n = Math.max(1, Math.min(6, count));
  if (PROC.has(id)) {
    for (let k = 0; k < n; k++) limb(c, id, len ?? Math.max(1.2, size), t, n === 1 ? 0 : (k - (n - 1) / 2) * 1.2);
    return;
  }
  const k = propScale(id, motion, size, len);
  const e = ease(clamp01(t / 0.6));
  const fade = t > 0.85; // last frames: thinner presence instead of popping
  if (fade && Math.floor(t * 20) % 2) return;
  switch (motion) {
    case 'swing': { // grip at the hand: raised back during the wind-up, brought down in the strike, then settles
      // timed with the body's pose (wind-up 0-0.3, strike 0.3-0.5, recover 0.5-1)
      const raise = -0.3 - 1.9 * ease(clamp01(t / 0.3)), strike = clamp01((t - 0.3) / 0.2);
      const base = t < 0.3 ? raise : t < 0.5 ? -2.2 + 3.1 * strike * strike : 0.9 - 0.4 * clamp01((t - 0.5) / 0.5);
      for (let q = 0; q < n; q++) {
        const dir = q % 2 ? -1 : 1, a = dir * base;
        if (t > 0.3 && t < 0.55) stamp({ ...c, pal: [c.pal[0]!, c.pal[1]!, c.pal[1]!, c.pal[1]!, c.pal[2]!] }, id, reach, 0, a - dir * 0.45, k); // motion ghost of the strike
        stamp(c, id, reach, 0, a, k);
      }
      return;
    }
    case 'thrust': {
      const x = -0.3 + (Math.max(size, 1) * 0.55 + 0.3) * (t < 0.6 ? e : 1 - (t - 0.6) * 0.8);
      for (let q = 0; q < n; q++) stamp(c, id, reach + x, (q - (n - 1) / 2) * 0.35, 0, k);
      return;
    }
    case 'fly': { // from the caster to the far end of the area
      const to = reach + Math.max(0.6, size * 0.8);
      for (let q = 0; q < n; q++) {
        const lag = q * 0.08, f = ease(clamp01((t - lag) / 0.7));
        const x = -back + (to + back) * f, y = (q - (n - 1) / 2) * 0.3;
        const spin = id === 'bone' || id === 'shell' || id === 'gear' || id === 'star' ? t * 14 : 0;
        // short trail
        for (let s = 1; s <= 3; s++) c.dot(x - s * 0.18, y, s === 1 ? c.pal[3]! : c.pal[1]!, Math.max(1, k - s + 1));
        stamp(c, id, x, y, spin, k);
      }
      return;
    }
    case 'fall': { // comes down from above onto the target spot, world-aligned, with an impact ring
      const hit = { x: Math.cos(c.ang) * reach, y: Math.sin(c.ang) * reach };
      for (let q = 0; q < n; q++) {
        const ox = n === 1 ? 0 : (q - (n - 1) / 2) * size * 0.5, f = clamp01((t - q * 0.07) / 0.5);
        const drop = (1 - f * f) * 4.5;
        if (f < 1) for (let s = 1; s <= 4; s++) c.wdot(hit.x + ox, hit.y - drop - s * 0.3, s < 3 ? c.pal[3]! : c.pal[1]!, Math.max(1, k));
        stamp(c, id, hit.x + ox, hit.y - drop, id === 'hammer' || id === 'sword' || id === 'spear' || id === 'axe' ? Math.PI / 2 : 0, k, true);
        if (f >= 1) { const r = 0.3 + (t - 0.5) * size * 1.4; for (let a = 0; a < 16; a++) c.wdot(hit.x + ox + Math.cos(a / 2.55) * r, hit.y + Math.sin(a / 2.55) * r * 0.5, c.pal[a % 2 ? 2 : 4]!, 2); }
      }
      return;
    }
    case 'rise': {
      const hit = { x: Math.cos(c.ang) * reach, y: Math.sin(c.ang) * reach };
      for (let q = 0; q < n; q++) { const ox = n === 1 ? 0 : (q - (n - 1) / 2) * size * 0.45; stamp(c, id, hit.x + ox, hit.y + 0.6 - e * 1.4, -Math.PI / 2, k, true); }
      return;
    }
    case 'spin': case 'orbit': { // circling the centre of the area
      const m = motion === 'orbit' ? Math.max(3, n) : Math.max(2, n), r = Math.max(0.6, size * (motion === 'orbit' ? 0.7 : 0.5)) * (0.4 + 0.6 * e);
      for (let q = 0; q < m; q++) { const a = (q / m) * Math.PI * 2 + t * (motion === 'spin' ? 9 : 4); stamp(c, id, reach + Math.cos(a) * r, Math.sin(a) * r, a + Math.PI / 2, k); }
      return;
    }
    case 'stamp': default: { // appears big over the target, settles, then fades
      const grow = t < 0.25 ? 1.4 - t * 1.6 : 1;
      for (let q = 0; q < n; q++) stamp(c, id, reach + (q - (n - 1) / 2) * 0.5, 0, 0, Math.max(1, Math.round(k * grow)));
      return;
    }
  }
}
