// Composable 24x24 pixel creatures. A species look is "proc:<base>:<main>:<accent>:<features>:<variant>"
// (content asset_set_id). Snapshots carry it as shape "<base>|<accent hex>|<f.f.f>|<variant>" plus the main color
// (a player's chosen body color replaces the main color; the accent stays the species'). Pure: the client paints the
// returned pixels; tests check every species renders a distinct image.

export const CREATURE_SIZE = 24;
const N = CREATURE_SIZE;
type Dir = 'up' | 'down' | 'left' | 'right';
type Mask = (x: number, y: number) => boolean;
type P = [number, number];

export interface CreatureSpec { base: string; accent: string; feats: string[]; variant: number }

/** Snapshot shape for a content asset id ("proc:..." long form), or the legacy short shape name. */
export function shapeFromAsset(assetSetId: string): { shape: string; color: string } {
  const p = assetSetId.split(':');
  if (p[0] !== 'proc') return { shape: `asset:${assetSetId}`, color: '#a0a0a0' };
  const base = p[1] ?? 'blob', color = p[2] ?? '#a0a0a0';
  if (p.length < 6) return { shape: base, color };
  return { shape: `${base}|${(p[3] ?? '#808080').replace('#', '')}|${p[4] ?? ''}|${Number(p[5]) || 0}`, color };
}

export function parseCreatureShape(shape: string): CreatureSpec | null {
  const p = shape.split('|');
  if (p.length < 4 || !(p[0]! in BASES)) return null;
  return { base: p[0]!, accent: `#${p[1]}`, feats: p[2] ? p[2].split('.') : [], variant: Number(p[3]) || 0 };
}

export function isCreatureBase(b: string) { return b in BASES; }
export const CREATURE_FEATURES = () => Object.keys(FEATS);

function hex(r: number, g: number, b: number) { return `#${[r, g, b].map((v) => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, '0')).join('')}`; }
export function shadeHex(h: string, f: number): string {
  const n = parseInt(h.replace('#', '').padEnd(6, '0').slice(0, 6), 16);
  let r = (n >> 16) & 255, g = (n >> 8) & 255, b = n & 255;
  if (f >= 0) { r += (255 - r) * f; g += (255 - g) * f; b += (255 - b) * f; } else { r *= 1 + f; g *= 1 + f; b *= 1 + f; }
  return hex(r, g, b);
}

// geometry (pixel centers at +0.5; x=11/12 are the two central columns)
const E = (cx: number, cy: number, rx: number, ry: number): Mask => (x, y) => ((x + 0.5 - cx) / rx) ** 2 + ((y + 0.5 - cy) / ry) ** 2 <= 1;
const R = (x0: number, y0: number, x1: number, y1: number): Mask => (x, y) => x >= x0 && x <= x1 && y >= y0 && y <= y1;
const L = (x0: number, y0: number, x1: number, y1: number, w: number): Mask => (x, y) => {
  const px = x + 0.5, py = y + 0.5, dx = x1 - x0, dy = y1 - y0, len = dx * dx + dy * dy || 1;
  const t = Math.max(0, Math.min(1, ((px - x0) * dx + (py - y0) * dy) / len));
  return Math.hypot(px - (x0 + t * dx), py - (y0 + t * dy)) <= w;
};
const T = (ax: number, ay: number, bx: number, by: number, cx: number, cy: number): Mask => (x, y) => {
  const px = x + 0.5, py = y + 0.5;
  const s = (p1x: number, p1y: number, p2x: number, p2y: number) => (px - p2x) * (p1y - p2y) - (p1x - p2x) * (py - p2y);
  const d1 = s(ax, ay, bx, by), d2 = s(bx, by, cx, cy), d3 = s(cx, cy, ax, ay);
  return !((d1 < 0 || d2 < 0 || d3 < 0) && (d1 > 0 || d2 > 0 || d3 > 0));
};
const U = (...m: Mask[]): Mask => (x, y) => m.some((f) => f(x, y));
const sub = (a: Mask, b: Mask): Mask => (x, y) => a(x, y) && !b(x, y);
/** mirror a left-side mask to both sides around the central columns */
const sym = (m: Mask): Mask => (x, y) => m(x, y) || m(N - 1 - x, y);

interface Base {
  mask: Mask;
  head: P; // top center of the head
  eyes: P[]; // eye pixels (top of a 1x2 eye) facing down
  back: P; chest: P; tail: P; hands: [P, P]; bottom: number;
  auto?: string[]; // features the body always has
}

const humanoidBody = U(E(12, 5.5, 3.6, 3.6), R(9, 9, 14, 16), R(7, 10, 8, 16), R(15, 10, 16, 16), R(9, 17, 10, 22), R(13, 17, 14, 22));
const HUMAN = { head: [12, 2] as P, eyes: [[10, 5], [13, 5]] as P[], back: [12, 10] as P, chest: [12, 12] as P, tail: [14, 17] as P, hands: [[7, 15], [16, 15]] as [P, P], bottom: 22 };

const BASES: Record<string, Base> = {
  blob: { mask: E(12, 14, 7.5, 6.5), head: [12, 8], eyes: [[10, 12], [13, 12]], back: [12, 12], chest: [12, 16], tail: [18, 18], hands: [[5, 15], [18, 15]], bottom: 20 },
  slime: { mask: U((x, y) => E(12, 16, 8.5, 7)(x, y) && y >= 10, E(12, 11.5, 4.5, 3.5), E(12, 8, 1.6, 2.6)), head: [12, 6], eyes: [[9, 14], [14, 14]], back: [12, 12], chest: [12, 19], tail: [19, 20], hands: [[4, 17], [19, 17]], bottom: 22 },
  amoeba: { mask: U(E(12, 15, 7, 6), E(6, 17, 4, 4), E(18, 12, 4, 3.5), E(15, 20, 4.5, 2.5), E(9, 10, 3, 2.5)), head: [12, 8], eyes: [[10, 13], [13, 13]], back: [12, 12], chest: [12, 17], tail: [20, 16], hands: [[3, 17], [21, 12]], bottom: 22 },
  cell: { mask: E(12, 12, 9, 9), head: [12, 3], eyes: [[9, 10], [14, 10]], back: [12, 10], chest: [12, 15], tail: [20, 16], hands: [[3, 13], [20, 13]], bottom: 21, auto: ['nu'] },
  humanoid: { mask: humanoidBody, ...HUMAN },
  giant: { mask: U(E(12, 4.5, 3.2, 3), E(12, 13, 7, 6), E(4, 12, 2.2, 5), E(19.5, 12, 2.2, 5), R(7, 18, 10, 22), R(13, 18, 16, 22)), head: [12, 1], eyes: [[10, 4], [13, 4]], back: [12, 9], chest: [12, 12], tail: [17, 17], hands: [[4, 16], [19, 16]], bottom: 22 },
  golem: { mask: U(R(9, 1, 14, 6), R(6, 7, 17, 17), R(2, 7, 5, 15), R(18, 7, 21, 15), R(7, 18, 10, 22), R(13, 18, 16, 22)), head: [12, 1], eyes: [[10, 3], [13, 3]], back: [12, 8], chest: [12, 12], tail: [17, 16], hands: [[3, 15], [20, 15]], bottom: 22 },
  beast: { mask: U(E(12, 15, 8, 5), E(12, 8, 4.6, 4), R(6, 18, 7, 22), R(9, 19, 10, 22), R(13, 19, 14, 22), R(16, 18, 17, 22)), head: [12, 4], eyes: [[10, 8], [13, 8]], back: [12, 11], chest: [12, 14], tail: [19, 13], hands: [[6, 20], [17, 20]], bottom: 22 },
  bird: { mask: U(E(12, 13, 5, 6), E(12, 6.5, 3.6, 3.5), R(10, 19, 10, 22), R(13, 19, 13, 22)), head: [12, 3], eyes: [[10, 6], [13, 6]], back: [12, 11], chest: [12, 14], tail: [12, 19], hands: [[7, 13], [16, 13]], bottom: 22, auto: ['bk'] },
  bat: { mask: U(E(12, 12.5, 3.5, 4), E(12, 7.5, 3, 2.6), sym(T(9, 7, 11, 6, 9, 3))), head: [12, 4], eyes: [[10, 7], [13, 7]], back: [12, 11], chest: [12, 13], tail: [12, 17], hands: [[8, 14], [15, 14]], bottom: 17, auto: ['wb'] },
  dragon: { mask: U(E(12, 15, 6.5, 5), E(12, 7, 4, 3.5), R(10, 9, 13, 12), R(7, 18, 8, 22), R(15, 18, 16, 22), R(10, 19, 10, 22), R(13, 19, 13, 22)), head: [12, 3], eyes: [[10, 7], [13, 7]], back: [12, 12], chest: [12, 15], tail: [18, 17], hands: [[7, 20], [16, 20]], bottom: 22, auto: ['hn', 'tl'] },
  serpent: { mask: U(sub(E(12, 18, 8.5, 4.5), E(12, 18, 4.5, 1.8)), E(12, 7, 4, 3.2), R(10, 9, 13, 15)), head: [12, 4], eyes: [[10, 7], [13, 7]], back: [12, 12], chest: [12, 13], tail: [20, 19], hands: [[4, 18], [19, 18]], bottom: 22 },
  naga: { mask: U(E(12, 5, 3.3, 3.3), R(9, 9, 14, 14), R(7, 10, 8, 14), R(15, 10, 16, 14), sub(E(12, 18.5, 7.5, 4), E(12, 18.5, 3, 1))), head: [12, 2], eyes: [[10, 5], [13, 5]], back: [12, 10], chest: [12, 11], tail: [19, 19], hands: [[7, 14], [16, 14]], bottom: 22 },
  fish: { mask: U(E(10.5, 12, 8, 5), T(16, 12, 22, 6, 22, 18), T(8, 7.5, 14, 7.5, 12, 3.5), T(9, 16.5, 13, 16.5, 12, 19.5)), head: [6, 7], eyes: [[5, 10], [8, 10]], back: [11, 8], chest: [10, 13], tail: [20, 12], hands: [[6, 15], [14, 15]], bottom: 19 },
  crab: { mask: U(E(12, 15, 8, 4.5), E(4, 8, 2.6, 2.6), E(19, 8, 2.6, 2.6), L(6, 13, 5, 10, 0.9), L(17, 13, 18, 10, 0.9), sym(L(6, 18, 3, 22, 0.6)), sym(L(9, 19, 7, 22, 0.6)), R(10, 9, 10, 11), R(13, 9, 13, 11)), head: [12, 10], eyes: [[10, 9], [13, 9]], back: [12, 12], chest: [12, 15], tail: [19, 17], hands: [[4, 8], [19, 8]], bottom: 22 },
  insect: { mask: U(E(12, 17, 4, 5), E(12, 11, 3, 2.6), E(12, 7, 3, 2.5), sym(L(9, 11, 4, 9, 0.6)), sym(L(9, 13, 3, 15, 0.6)), sym(L(9, 16, 4, 21, 0.6))), head: [12, 4], eyes: [[10, 7], [13, 7]], back: [12, 11], chest: [12, 16], tail: [12, 21], hands: [[4, 9], [19, 9]], bottom: 22, auto: ['an'] },
  spider: { mask: U(E(12, 15, 5.5, 4.5), E(12, 9.5, 3.2, 2.6), sym(L(8, 12, 2, 7, 0.6)), sym(L(8, 14, 1, 15, 0.6)), sym(L(8, 16, 2, 21, 0.6)), sym(L(9, 18, 5, 22, 0.6))), head: [12, 7], eyes: [[10, 9], [11, 8], [12, 8], [13, 9]], back: [12, 14], chest: [12, 16], tail: [12, 20], hands: [[3, 8], [20, 8]], bottom: 22 },
  jelly: { mask: U((x, y) => E(12, 9, 7.5, 6.5)(x, y) && y <= 11, (x, y) => y >= 12 && y <= 21 && [7, 10, 13, 16].some((k) => Math.abs(x + 0.5 - (k + 0.5 + Math.sin(y * 0.9 + k) * 0.9)) <= 0.6)), head: [12, 3], eyes: [[10, 7], [13, 7]], back: [12, 8], chest: [12, 9], tail: [12, 21], hands: [[5, 10], [18, 10]], bottom: 21 },
  starfish: { mask: (x, y) => { const dx = x + 0.5 - 12, dy = y + 0.5 - 12.5, r = Math.hypot(dx, dy), a = Math.atan2(dy, dx); return r <= 3.2 + 7 * Math.max(0, Math.cos(5 * (a + Math.PI / 2) / 2) ** 2 * 2 - 1) ** 0.8; }, head: [12, 3], eyes: [[10, 11], [13, 11]], back: [12, 9], chest: [12, 14], tail: [19, 18], hands: [[3, 10], [20, 10]], bottom: 21 },
  frog: { mask: U(E(12, 16, 8.5, 6), E(8, 10, 2.8, 2.8), E(16, 10, 2.8, 2.8)), head: [12, 8], eyes: [[8, 9], [15, 9]], back: [12, 12], chest: [12, 18], tail: [19, 19], hands: [[4, 20], [19, 20]], bottom: 22 },
  lizard: { mask: U(E(12, 15, 5, 3.5), E(12, 9, 3.5, 3), sym(L(8, 14, 4, 18, 0.8)), sym(L(8, 17, 5, 21, 0.8))), head: [12, 6], eyes: [[10, 9], [13, 9]], back: [12, 13], chest: [12, 15], tail: [16, 17], hands: [[4, 18], [19, 18]], bottom: 21, auto: ['tl'] },
  turtle: { mask: U((x, y) => E(12, 14, 8, 6)(x, y) && y <= 16, E(12, 8, 3, 2.6), R(5, 17, 7, 19), R(16, 17, 18, 19)), head: [12, 5], eyes: [[10, 8], [13, 8]], back: [12, 12], chest: [12, 13], tail: [19, 16], hands: [[5, 18], [18, 18]], bottom: 19, auto: ['zs'] },
  tree: { mask: U(R(10, 13, 13, 22), E(12, 8, 8.5, 7), R(7, 21, 16, 22)), head: [12, 1], eyes: [[10, 16], [13, 16]], back: [12, 6], chest: [12, 19], tail: [19, 10], hands: [[4, 9], [19, 9]], bottom: 22 },
  mushroom: { mask: U((x, y) => E(12, 10, 9.5, 6)(x, y) && y <= 11, R(9, 11, 14, 22)), head: [12, 4], eyes: [[10, 15], [13, 15]], back: [12, 8], chest: [12, 18], tail: [19, 10], hands: [[8, 17], [15, 17]], bottom: 22, auto: ['dt'] },
  flower: { mask: U(E(12, 5.5, 2.6, 2.6), E(8.5, 8.5, 2.6, 2.6), E(15.5, 8.5, 2.6, 2.6), E(9.5, 12.5, 2.6, 2.6), E(14.5, 12.5, 2.6, 2.6), E(12, 9.5, 2.5, 2.5), R(11, 14, 12, 22), E(8, 18, 3, 1.3), E(16, 18, 3, 1.3)), head: [12, 3], eyes: [[10, 9], [13, 9]], back: [12, 9], chest: [12, 10], tail: [18, 18], hands: [[6, 18], [17, 18]], bottom: 22, auto: ['pc'] },
  spirit: { mask: U(E(12, 8, 6, 6), (x, y) => y >= 12 && y <= 21 && Math.abs(x + 0.5 - 12 - Math.sin(y * 0.7) * 0.8) <= 6 - (y - 12) * 0.55), head: [12, 2], eyes: [[10, 8], [13, 8]], back: [12, 9], chest: [12, 13], tail: [12, 21], hands: [[5, 11], [18, 11]], bottom: 21 },
  wisp: { mask: U(E(12, 15, 5, 5), (x, y) => y >= 4 && y <= 14 && Math.abs(x + 0.5 - 12) <= (y - 4) * 0.48), head: [12, 4], eyes: [[10, 15], [13, 15]], back: [12, 13], chest: [12, 17], tail: [12, 20], hands: [[7, 15], [16, 15]], bottom: 20, auto: ['gw'] },
  orb: { mask: E(12, 12, 7, 7), head: [12, 5], eyes: [[10, 11], [13, 11]], back: [12, 9], chest: [12, 14], tail: [19, 15], hands: [[4, 12], [19, 12]], bottom: 19, auto: ['rg'] },
  eye: { mask: E(12, 12, 9, 7), head: [12, 5], eyes: [], back: [12, 10], chest: [12, 12], tail: [20, 16], hands: [[3, 12], [20, 12]], bottom: 19, auto: ['ir'] },
  umbrella: { mask: U(T(12, 1, 2, 12.5, 22, 12.5), R(11, 13, 12, 20), R(13, 19, 14, 20)), head: [12, 1], eyes: [[11, 8]], back: [12, 6], chest: [12, 10], tail: [14, 20], hands: [[4, 12], [19, 12]], bottom: 20, auto: ['tg', 'e1'] },
  vessel: { mask: U(E(12, 15, 7, 7), R(8, 6, 15, 8), E(12, 8, 4.5, 1.5)), head: [12, 6], eyes: [[10, 14], [13, 14]], back: [12, 11], chest: [12, 17], tail: [19, 15], hands: [[5, 14], [18, 14]], bottom: 22, auto: ['rn'] },
  mammoth: { mask: U(E(12, 13, 9, 6.5), R(5, 17, 7, 22), R(9, 18, 10, 22), R(13, 18, 14, 22), R(16, 17, 18, 22), E(12, 8, 5, 4)), head: [12, 4], eyes: [[9, 8], [14, 8]], back: [12, 9], chest: [12, 14], tail: [20, 13], hands: [[5, 20], [17, 20]], bottom: 22, auto: ['tk', 'tu'] },
};

/**
 * owner request 2026-12-17: real side views (facing right; left is mirrored) for the bodies whose profile differs
 * from the front: head and snout forward, one eye, legs seen from the side. Object-like bodies keep the narrowed front.
 */
const SIDE: Record<string, Base> = {
  humanoid: { mask: U(E(12.5, 5.5, 3.4, 3.6), R(15, 5, 16, 6), R(10, 9, 14, 16), R(12, 10, 14, 15), R(9, 17, 11, 22), R(13, 17, 15, 22)), head: [12, 2], eyes: [[14, 5]], back: [10, 10], chest: [13, 12], tail: [9, 17], hands: [[12, 15], [14, 15]], bottom: 22 },
  naga: { mask: U(E(12.5, 5, 3.2, 3.3), R(15, 5, 15, 6), R(10, 9, 14, 14), sub(E(11, 18.5, 8, 4), E(11, 18.5, 3.5, 1))), head: [12, 2], eyes: [[14, 5]], back: [10, 10], chest: [13, 11], tail: [4, 19], hands: [[12, 13], [14, 13]], bottom: 22 },
  giant: { mask: U(E(14, 4.5, 3, 3), R(16, 4, 17, 5), E(12, 13, 6, 6), E(15, 13, 2.2, 4.5), R(8, 18, 11, 22), R(13, 18, 16, 22)), head: [14, 1], eyes: [[16, 4]], back: [8, 9], chest: [14, 12], tail: [6, 16], hands: [[15, 16], [16, 16]], bottom: 22 },
  golem: { mask: U(R(11, 1, 16, 6), R(7, 7, 17, 17), R(13, 8, 18, 16), R(7, 18, 10, 22), R(13, 18, 16, 22)), head: [13, 1], eyes: [[15, 3]], back: [8, 8], chest: [14, 12], tail: [6, 16], hands: [[15, 15], [17, 15]], bottom: 22 },
  beast: { mask: U(E(11, 14, 7.5, 4.2), L(15, 12, 17, 10, 2), E(18, 8.5, 3.6, 3.3), R(20, 9, 22, 11), R(5, 17, 6, 22), R(8, 18, 9, 22), R(14, 18, 15, 22), R(16, 17, 17, 22)), head: [18, 5], eyes: [[19, 7]], back: [10, 10], chest: [16, 14], tail: [3, 13], hands: [[15, 20], [17, 20]], bottom: 22 },
  mammoth: { mask: U(E(11, 13, 8, 6), E(18, 9, 4, 4), L(21, 11, 22, 18, 1), R(5, 17, 7, 22), R(9, 18, 10, 22), R(13, 18, 14, 22), R(16, 17, 18, 22)), head: [17, 5], eyes: [[19, 8]], back: [10, 8], chest: [16, 14], tail: [3, 12], hands: [[14, 20], [17, 20]], bottom: 22 },
  dragon: { mask: U(E(11, 15, 6.5, 4.5), L(14, 13, 17, 8, 1.8), E(18, 6.5, 3.4, 2.9), R(20, 6, 22, 8), R(7, 18, 8, 22), R(10, 19, 11, 22), R(14, 18, 15, 22), R(16, 19, 16, 22)), head: [18, 3], eyes: [[19, 5]], back: [10, 11], chest: [15, 15], tail: [4, 15], hands: [[14, 20], [16, 20]], bottom: 22 },
  lizard: { mask: U(E(11, 15, 6, 3.2), E(17.5, 12.5, 3.2, 2.6), R(19, 12, 21, 13), R(7, 17, 8, 21), R(14, 17, 15, 21)), head: [17, 10], eyes: [[18, 11]], back: [10, 13], chest: [14, 15], tail: [5, 16], hands: [[7, 20], [14, 20]], bottom: 21 },
  turtle: { mask: U((x, y) => E(11, 14, 7.5, 6)(x, y) && y <= 16, E(18.5, 13, 2.8, 2.4), R(6, 17, 8, 19), R(14, 17, 16, 19)), head: [18, 11], eyes: [[19, 12]], back: [11, 11], chest: [16, 14], tail: [4, 15], hands: [[6, 18], [14, 18]], bottom: 19 },
  frog: { mask: U(E(11, 16, 7, 5.5), E(16, 11, 3.2, 2.8), R(5, 19, 9, 21), R(13, 20, 16, 21)), head: [15, 8], eyes: [[16, 10]], back: [10, 12], chest: [15, 17], tail: [5, 18], hands: [[14, 20], [16, 20]], bottom: 22 },
  bird: { mask: U(E(11, 13, 5.5, 4.6), E(15, 7, 3.2, 3.1), T(5, 12, 7, 14, 2, 15), R(11, 18, 11, 22), R(13, 18, 13, 22)), head: [15, 4], eyes: [[16, 6]], back: [10, 11], chest: [14, 14], tail: [5, 14], hands: [[10, 13], [12, 13]], bottom: 22, auto: ['bk'] },
  bat: { mask: U(E(12, 12.5, 3, 4), E(13.5, 7.5, 2.8, 2.5), T(12, 6, 14, 6, 13, 3)), head: [13, 4], eyes: [[15, 7]], back: [11, 11], chest: [13, 13], tail: [11, 17], hands: [[11, 14], [13, 14]], bottom: 17, auto: ['wb'] },
  insect: { mask: U(E(9, 15, 5, 3.2), E(14.5, 14, 2.6, 2.4), E(18, 13, 2.4, 2.2), L(9, 17, 7, 21, 0.6), L(13, 16, 13, 21, 0.6), L(15, 16, 17, 21, 0.6)), head: [18, 10], eyes: [[19, 12]], back: [12, 12], chest: [15, 14], tail: [4, 15], hands: [[13, 20], [17, 20]], bottom: 21 },
  spider: { mask: U(E(9, 14, 5, 4), E(15, 13.5, 3, 2.5), L(8, 16, 4, 21, 0.6), L(11, 17, 9, 22, 0.6), L(13, 15, 16, 21, 0.6), L(15, 15, 20, 20, 0.6)), head: [15, 11], eyes: [[17, 12], [16, 12]], back: [9, 11], chest: [13, 15], tail: [4, 13], hands: [[16, 20], [19, 20]], bottom: 22 },
  serpent: { mask: U(sub(E(11, 18, 8.5, 4), E(11, 18, 4.5, 1.6)), L(16, 16, 16, 10, 1.6), E(17, 8, 3.4, 2.6), R(19, 8, 21, 9)), head: [17, 5], eyes: [[18, 7]], back: [12, 13], chest: [16, 12], tail: [3, 19], hands: [[5, 18], [17, 18]], bottom: 22 },
  slime: { mask: U((x, y) => E(11.5, 16, 7.5, 7)(x, y) && y >= 10, E(12.5, 11.5, 4, 3.5), E(13.5, 8, 1.4, 2.6)), head: [13, 6], eyes: [[15, 14]], back: [9, 12], chest: [13, 19], tail: [5, 20], hands: [[5, 17], [18, 17]], bottom: 22 },
  blob: { mask: E(11.5, 14, 7, 6.5), head: [12, 8], eyes: [[15, 12]], back: [9, 12], chest: [13, 16], tail: [5, 18], hands: [[6, 15], [17, 15]], bottom: 20 },
  spirit: { mask: U(E(12.5, 8, 5.5, 6), (x, y) => y >= 12 && y <= 21 && Math.abs(x + 0.5 - 11 + (y - 12) * 0.35 - Math.sin(y * 0.7) * 0.6) <= 5.5 - (y - 12) * 0.5), head: [12, 2], eyes: [[15, 8]], back: [10, 9], chest: [13, 13], tail: [8, 21], hands: [[10, 15], [14, 15]], bottom: 21 },
};
const TAILS = new Set(['tl', 't2', 'sg']);

/**
 * owner request 2026-12-17: hand-made limb animation. Arms and legs are separate parts of the body:
 * legs step in turn while walking, the attacking arm is raised in the wind-up and brought through in the strike.
 * px/py: the joint (shoulder / hip) the part turns about; atk: the arm that strikes; fore: front legs of a four-legged body.
 */
interface Limb { m: Mask; px: number; py: number; atk?: boolean; fore?: boolean }
interface Limbs { arms: Limb[]; legs: Limb[] }
const legs2 = (a: [number, number, number, number], b: [number, number, number, number]): Limb[] => [a, b].map(([x0, y0, x1, y1]) => ({ m: R(x0, y0, x1, y1), px: (x0 + x1 + 1) / 2, py: y0 }));
const legs4 = (...r: [number, number, number, number][]): Limb[] => r.map(([x0, y0, x1, y1], i) => ({ m: R(x0, y0, x1, y1), px: (x0 + x1 + 1) / 2, py: y0, fore: i >= 2 }));
const LIMBS_FRONT: Record<string, Limbs> = {
  humanoid: { arms: [{ m: R(7, 10, 8, 16), px: 8.5, py: 10.5 }, { m: R(15, 10, 16, 16), px: 15.5, py: 10.5, atk: true }], legs: legs2([9, 17, 10, 22], [13, 17, 14, 22]) },
  naga: { arms: [{ m: R(7, 10, 8, 14), px: 8.5, py: 10.5 }, { m: R(15, 10, 16, 14), px: 15.5, py: 10.5, atk: true }], legs: [] },
  giant: { arms: [{ m: E(4, 12, 2.2, 5), px: 5, py: 8 }, { m: E(19.5, 12, 2.2, 5), px: 19, py: 8, atk: true }], legs: legs2([7, 18, 10, 22], [13, 18, 16, 22]) },
  golem: { arms: [{ m: R(2, 7, 5, 15), px: 5, py: 8 }, { m: R(18, 7, 21, 15), px: 19, py: 8, atk: true }], legs: legs2([7, 18, 10, 22], [13, 18, 16, 22]) },
  beast: { arms: [], legs: legs4([6, 18, 7, 22], [16, 18, 17, 22], [9, 19, 10, 22], [13, 19, 14, 22]) },
  dragon: { arms: [], legs: legs4([7, 18, 8, 22], [15, 18, 16, 22], [10, 19, 10, 22], [13, 19, 13, 22]) },
  mammoth: { arms: [], legs: legs4([5, 17, 7, 22], [16, 17, 18, 22], [9, 18, 10, 22], [13, 18, 14, 22]) },
  bird: { arms: [], legs: legs2([10, 19, 10, 22], [13, 19, 13, 22]) },
};
const LIMBS_SIDE: Record<string, Limbs> = {
  humanoid: { arms: [{ m: R(12, 10, 13, 15), px: 12.5, py: 10.5, atk: true }], legs: legs2([9, 17, 11, 22], [13, 17, 15, 22]) },
  naga: { arms: [{ m: R(12, 10, 13, 13), px: 12.5, py: 10.5, atk: true }], legs: [] },
  giant: { arms: [{ m: E(15, 13, 2.2, 4.5), px: 15, py: 9.5, atk: true }], legs: legs2([8, 18, 11, 22], [13, 18, 16, 22]) },
  golem: { arms: [{ m: R(14, 8, 17, 16), px: 15.5, py: 8.5, atk: true }], legs: legs2([7, 18, 10, 22], [13, 18, 16, 22]) },
  beast: { arms: [], legs: legs4([5, 17, 6, 22], [8, 18, 9, 22], [14, 18, 15, 22], [16, 17, 17, 22]) },
  mammoth: { arms: [], legs: legs4([5, 17, 7, 22], [9, 18, 10, 22], [13, 18, 14, 22], [16, 17, 18, 22]) },
  dragon: { arms: [], legs: legs4([7, 18, 8, 22], [10, 19, 11, 22], [14, 18, 15, 22], [16, 19, 16, 22]) },
  lizard: { arms: [], legs: legs4([7, 17, 8, 21], [7, 17, 8, 21], [14, 17, 15, 21], [14, 17, 15, 21]) },
  frog: { arms: [], legs: legs4([5, 19, 9, 21], [5, 19, 9, 21], [13, 20, 16, 21], [13, 20, 16, 21]) },
  bird: { arms: [], legs: legs2([11, 18, 11, 22], [13, 18, 13, 22]) },
};
/** turn a part about its joint by th radians (screen coordinates, y down) */
const turn = (m: Mask, px: number, py: number, th: number): Mask => {
  if (!th) return m;
  const c = Math.cos(th), s = Math.sin(th);
  return (x, y) => { const dx = x + 0.5 - px, dy = y + 0.5 - py; return m(Math.round(px + dx * c + dy * s - 0.5), Math.round(py - dx * s + dy * c - 0.5)); };
};
/** arm angle for an attack stage (1 wind-up, 2 strike, 3 follow-through): raised up / back, then brought through */
const ARM_FRONT = [0, -2.4, 0.55, 0.25];
const ARM_SIDE = [0, 2.5, -1.45, -0.7];
const FORE_SIDE = [0, 0.5, -0.9, -0.35];
const HELD = new Set(['sw', 'sp', 'sy', 'st', 'so', 'bl']);

interface Feat { layer: 'back' | 'front' | 'pattern' | 'fx'; mask: (b: Base, f: number) => Mask; color: (c: Ctx) => string; outline?: boolean }
interface Ctx { main: string; accent: string }

const C = {
  gold: () => '#e0c040', halo: () => '#f8e488', bone: () => '#e8e2c8', white: () => '#f4f4f0', flame: () => '#f08030', ice: () => '#bfeaff', leaf: () => '#58a040', poison: () => '#94d040',
  bolt: () => '#f8e050', void: () => '#1c1424', steel: () => '#c8ccd4', wood: () => '#8a6038', star: () => '#fff0a0', eyeRed: () => '#ff4040', eyeBlue: () => '#60d0ff', eyeGold: () => '#ffd040',
  acc: (c: Ctx) => c.accent, accL: (c: Ctx) => shadeHex(c.accent, 0.4), accD: (c: Ctx) => shadeHex(c.accent, -0.35), main: (c: Ctx) => c.main, mainL: (c: Ctx) => shadeHex(c.main, 0.45), mainD: (c: Ctx) => shadeHex(c.main, -0.4),
};

const FEATS: Record<string, Feat> = {
  // behind the body
  wf: { layer: 'back', color: C.accL, mask: (b, f) => sym(U(E(5, b.back[1] - 1 + f, 4.6, 3.2), T(1, b.back[1] - 1 + f, 6, b.back[1] + 1, 2, b.back[1] + 6 + f), L(9, b.back[1], 5, b.back[1] - 1 + f, 1.2))) },
  w6: { layer: 'back', color: C.halo, mask: (b, f) => sym(U(L(9, b.back[1] - 2, 2, b.back[1] - 8 + f, 1.1), L(9, b.back[1] + 3, 3, b.back[1] + 8 - f, 1.1))) },
  wb: { layer: 'back', color: C.accD, mask: (b, f) => sym(sub(T(10, b.back[1] - 1, 0, b.back[1] - 5 - f, 2, b.back[1] + 6), U(E(2.5, b.back[1] + 6.5, 1.8, 1.8), E(5.5, b.back[1] + 5, 1.6, 1.6)))) },
  wi: { layer: 'back', color: () => '#d8f0ff', mask: (b, f) => sym(U(E(6, b.back[1] - 2 - f, 4.2, 2.4), E(7, b.back[1] + 2, 3, 1.8))) },
  tl: { layer: 'back', color: C.main, mask: (b) => U(L(b.tail[0], b.tail[1], b.tail[0] + 3.5, b.tail[1] - 2, 0.9), L(b.tail[0] + 3.5, b.tail[1] - 2, b.tail[0] + 4.5, b.tail[1] - 6, 0.8)) },
  t9: { layer: 'back', color: C.mainL, mask: () => U(...[15, 45, 75, 105, 135, 165].map((a) => L(12, 18, 12 + Math.cos((a * Math.PI) / 180) * 10.5, 18 - Math.sin((a * Math.PI) / 180) * 9, 1.1))) },
  t2: { layer: 'back', color: C.main, mask: (b) => U(L(b.tail[0], b.tail[1], b.tail[0] + 4, b.tail[1] - 5, 0.7), L(b.tail[0], b.tail[1], b.tail[0] + 5, b.tail[1] - 1, 0.7)) },
  sg: { layer: 'back', color: C.accD, mask: (b) => U(L(b.tail[0], b.tail[1], b.tail[0] + 3, b.tail[1] - 7, 0.9), L(b.tail[0] + 3, b.tail[1] - 7, b.tail[0] + 1, b.tail[1] - 10, 0.8)) },
  cp: { layer: 'back', color: C.accD, mask: (b) => (x, y) => y >= b.back[1] - 1 && y <= b.bottom && Math.abs(x + 0.5 - 12) <= 4.2 + (y - b.back[1]) * 0.45 },
  mn: { layer: 'back', color: C.acc, mask: (b) => E(12, b.head[1] + 4.5, 6.6, 6) },
  fl: { layer: 'back', color: C.flame, mask: (b) => U(T(7.5, b.head[1] + 4, 10.5, b.head[1] + 3, 7, b.head[1] - 2), T(10, b.head[1] + 3, 14, b.head[1] + 3, 12, b.head[1] - 4), T(13.5, b.head[1] + 3, 16.5, b.head[1] + 4, 17, b.head[1] - 2)) },
  ic: { layer: 'back', color: C.ice, mask: (b) => sym(U(T(4, b.back[1] + 2, 7, b.back[1] + 1, 3, b.back[1] - 5), T(7, b.back[1], 9, b.back[1], 7.5, b.back[1] - 4))) },
  cx: { layer: 'back', color: C.accL, mask: (b) => sym(U(T(3, b.chest[1] + 3, 6, b.chest[1] + 2, 2, b.chest[1] - 4), T(6, b.back[1], 8.5, b.back[1], 6.5, b.back[1] - 5))) },
  ha: { layer: 'back', color: C.halo, mask: (b) => sub(E(12, b.head[1] + 0.5, 5.5, 2), E(12, b.head[1] + 0.5, 3.8, 0.9)) },
  au: { layer: 'fx', color: C.accL, mask: () => () => false },
  tn: { layer: 'back', color: C.mainD, mask: (b) => (x, y) => y >= b.bottom - 4 && y <= 23 && [7, 10, 13, 16].some((k) => Math.abs(x + 0.5 - (k + 0.5 + Math.sin(y * 1.1 + k) * 1.1)) <= 0.6) },
  cl: { layer: 'back', color: C.white, mask: (b) => U(E(9, Math.min(21.5, b.bottom), 4.5, 2), E(15, Math.min(21.5, b.bottom), 4.5, 2), E(12, Math.min(20.5, b.bottom - 1), 3.5, 2)) },
  sl: { layer: 'back', color: C.acc, mask: (b) => (x, y) => E(12, b.back[1] + 2, 7, 5)(x, y) && y <= b.back[1] + 3 },
  fn: { layer: 'back', color: C.acc, mask: (b) => sym(T(3, b.chest[1], 7, b.chest[1] - 2, 7, b.chest[1] + 2)) },
  sk: { layer: 'back', color: C.accD, mask: (b) => sym(U(T(7, b.back[1], 9, b.back[1], 6, b.back[1] - 4), T(9, b.head[1] + 3, 11, b.head[1] + 3, 9.5, b.head[1] - 1))) },
  // on top of the body
  hn: { layer: 'front', color: C.bone, mask: (b) => sym(L(9.5, b.head[1] + 2, 8, b.head[1] - 1.5, 0.75)) },
  hb: { layer: 'front', color: C.bone, mask: (b) => sym(U(L(9.5, b.head[1] + 2, 6, b.head[1], 0.9), L(6, b.head[1], 5.5, b.head[1] + 3, 0.8))) },
  h1: { layer: 'front', color: C.gold, mask: (b) => T(11, b.head[1] + 2, 13, b.head[1] + 2, 12, b.head[1] - 3.5) },
  cr: { layer: 'front', color: C.gold, mask: (b) => { const y = b.head[1]; return (x, yy) => (yy >= y - 1 && yy <= y && x >= 9 && x <= 14) || (yy === y - 2 && (x === 9 || x === 11 || x === 12 || x === 14)); } },
  el: { layer: 'front', color: C.main, mask: (b) => sym(L(9, b.eyes[0]?.[1] ?? b.head[1] + 3, 6, (b.eyes[0]?.[1] ?? b.head[1] + 3) - 3, 0.7)) },
  ce: { layer: 'front', color: C.main, mask: (b) => sym(T(8, b.head[1] + 2, 11, b.head[1] + 1, 8, b.head[1] - 2.5)) },
  bd: { layer: 'front', color: C.white, mask: (b) => { const y = (b.eyes[0]?.[1] ?? b.head[1] + 3) + 2; return (x, yy) => E(12, y + 2, 2.6, 2.8)(x, yy) && yy >= y; } },
  ar: { layer: 'front', color: C.acc, mask: (b) => R(9, b.chest[1] - 2, 14, b.chest[1] + 2) },
  hm: { layer: 'front', color: C.steel, mask: (b) => (x, y) => E(12, b.head[1] + 3, 4.2, 3.3)(x, y) && y <= b.head[1] + 2 },
  hd: { layer: 'front', color: C.accD, mask: (b) => { const ey = b.eyes[0]?.[1] ?? b.head[1] + 3; return (x, y) => E(12, b.head[1] + 3.5, 5, 4.6)(x, y) && y <= ey + 2 && !(x >= 10 && x <= 13 && y >= ey - 1); } },
  sw: { layer: 'front', color: C.steel, mask: (b) => U(L(b.hands[1][0] + 1.5, b.hands[1][1], b.hands[1][0] + 1.5, b.hands[1][1] - 9, 0.55), R(b.hands[1][0], b.hands[1][1] - 1, b.hands[1][0] + 2, b.hands[1][1] - 1)) },
  sp: { layer: 'front', color: C.steel, mask: (b) => U(L(b.hands[1][0] + 1.5, b.hands[1][1] + 4, b.hands[1][0] + 1.5, b.hands[1][1] - 10, 0.5), T(b.hands[1][0] + 0.2, b.hands[1][1] - 10, b.hands[1][0] + 2.8, b.hands[1][1] - 10, b.hands[1][0] + 1.5, b.hands[1][1] - 14)) },
  sy: { layer: 'front', color: C.steel, mask: (b) => U(L(b.hands[1][0] + 1.5, b.hands[1][1] + 4, b.hands[1][0] + 1.5, b.hands[1][1] - 10, 0.5), L(b.hands[1][0] + 1.5, b.hands[1][1] - 10, b.hands[1][0] - 4, b.hands[1][1] - 8, 0.7)) },
  st: { layer: 'front', color: C.wood, mask: (b) => L(b.hands[0][0] - 0.5, b.hands[0][1] + 4, b.hands[0][0] - 0.5, b.hands[0][1] - 8, 0.5) },
  so: { layer: 'front', color: C.accL, mask: (b) => E(b.hands[0][0] - 0.5, b.hands[0][1] - 9.5, 1.7, 1.7) },
  sh: { layer: 'front', color: C.acc, mask: (b) => E(b.hands[0][0] - 0.5, b.hands[0][1] - 2, 2.6, 3.3) },
  bl: { layer: 'front', color: C.steel, mask: (b) => U(L(b.hands[0][0], b.hands[0][1], b.hands[0][0] - 2, b.hands[0][1] - 7, 0.6), L(b.hands[1][0], b.hands[1][1], b.hands[1][0] + 2, b.hands[1][1] - 7, 0.6)) },
  gm: { layer: 'front', color: C.accL, mask: (b) => E(12, b.chest[1] + 0.5, 1.7, 1.7) },
  ck: { layer: 'front', color: C.gold, mask: (b) => U(sub(E(12, b.chest[1] + 0.5, 2.8, 2.8), E(12, b.chest[1] + 0.5, 1.7, 1.7)), R(12, b.chest[1] - 1, 12, b.chest[1]), R(12, b.chest[1], 13, b.chest[1])) },
  lt: { layer: 'front', color: C.bolt, mask: () => U(L(19, 2, 17, 7, 0.6), L(17, 7, 20, 8, 0.6), L(20, 8, 18, 13, 0.6)) },
  lf: { layer: 'front', color: C.leaf, mask: (b) => U(sym(E(9, b.head[1] - 0.5, 2.2, 1.2)), L(12, b.head[1] + 1, 12, b.head[1] - 2, 0.6)) },
  an: { layer: 'front', color: C.mainD, mask: (b) => sym(L(10.5, b.head[1] + 1, 8, b.head[1] - 3, 0.5)) },
  bk: { layer: 'front', color: () => '#e8a040', mask: (b) => { const ey = b.eyes[0]?.[1] ?? b.head[1] + 3; return T(10.5, ey + 1.5, 13.5, ey + 1.5, 12, ey + 4); } },
  tk: { layer: 'front', color: C.main, mask: (b) => L(12, (b.eyes[0]?.[1] ?? 8) + 2, 12, (b.eyes[0]?.[1] ?? 8) + 9, 1) },
  tu: { layer: 'front', color: C.white, mask: (b) => sym(L(9.5, (b.eyes[0]?.[1] ?? 8) + 3, 7.5, (b.eyes[0]?.[1] ?? 8) + 7, 0.55)) },
  h3: { layer: 'back', color: C.main, mask: (b) => sym(E(6, b.head[1] + 5, 3, 2.7)) },
  h2: { layer: 'back', color: C.main, mask: (b) => E(6, b.head[1] + 5, 3, 2.7) },
  tg: { layer: 'front', color: () => '#d04050', mask: (b) => R(11, (b.eyes[0]?.[1] ?? 8) + 2, 12, (b.eyes[0]?.[1] ?? 8) + 4) },
  rg: { layer: 'front', color: C.acc, mask: () => (x, y) => y >= 12 && sub(E(12, 12, 10.5, 2.8), E(12, 12, 8.6, 1.4))(x, y) },
  ir: { layer: 'front', color: C.acc, mask: () => E(12, 12, 3.6, 3.6) },
  nu: { layer: 'front', color: C.mainD, mask: () => E(14, 15, 2, 1.8) },
  pc: { layer: 'front', color: () => '#f8d050', mask: () => E(12, 9.5, 2, 2) },
  // painted only inside the body
  rb: { layer: 'pattern', color: C.bone, mask: (b) => (x, y) => x >= 10 && x <= 13 && (y === b.chest[1] - 2 || y === b.chest[1] || y === b.chest[1] + 2) },
  sc: { layer: 'pattern', color: C.mainL, mask: () => (x, y) => (x + y * 2) % 4 === 0 },
  zs: { layer: 'pattern', color: C.accD, mask: () => (x, y) => (x + y) % 5 === 0 },
  dt: { layer: 'pattern', color: C.accL, mask: () => (x, y) => (x * 7 + y * 13) % 11 === 0 },
  rn: { layer: 'pattern', color: C.accL, mask: () => (x, y) => x % 4 === 1 && y % 4 === 2 },
  vd: { layer: 'pattern', color: C.void, mask: () => U(L(8, 9, 12, 13, 0.45), L(12, 13, 10, 17, 0.45), L(12, 13, 16, 14, 0.45)) },
  mk: { layer: 'pattern', color: C.accL, mask: (b) => { const ey = b.eyes[0]?.[1] ?? 6; return R(9, ey - 1, 14, ey + 2); } },
  sz: { layer: 'pattern', color: C.bone, mask: (b) => { const ey = b.eyes[0]?.[1] ?? 6; return E(12, ey + 1, 3.4, 3); } },
  vn: { layer: 'pattern', color: C.leaf, mask: (b) => (x, y) => Math.abs(y + 0.5 - (b.chest[1] + Math.sin(x * 0.8) * 2)) <= 0.6 },
  // around the body
  sr: { layer: 'fx', color: C.star, mask: () => U(R(3, 3, 3, 5), R(2, 4, 4, 4), R(20, 15, 20, 17), R(19, 16, 21, 16), R(19, 4, 19, 4)) },
  pz: { layer: 'fx', color: C.poison, mask: (b) => U(R(7, Math.min(23, b.bottom + 1), 7, Math.min(23, b.bottom + 1)), R(16, Math.min(23, b.bottom), 16, Math.min(23, b.bottom + 1)), R(4, b.chest[1] + 2, 4, b.chest[1] + 3)) },
  gw: { layer: 'fx', color: C.accL, mask: (b) => U(R(12, b.head[1] - 2, 12, b.head[1] - 1), R(7, b.head[1] + 3, 7, b.head[1] + 3), R(17, b.head[1] + 5, 17, b.head[1] + 5)) },
  // eye modifiers (handled while painting eyes)
  e1: { layer: 'fx', color: C.main, mask: () => () => false }, e3: { layer: 'fx', color: C.main, mask: () => () => false }, em: { layer: 'fx', color: C.main, mask: () => () => false },
  er: { layer: 'fx', color: C.main, mask: () => () => false }, eb: { layer: 'fx', color: C.main, mask: () => () => false }, ey: { layer: 'fx', color: C.main, mask: () => () => false }, fg: { layer: 'fx', color: C.main, mask: () => () => false },
};

/** face parts: shown only from the front / side (at the front edge in profile) */
const HEAD_PARTS = new Set(['hn', 'hb', 'h1', 'cr', 'el', 'ce', 'hm', 'hd', 'lf', 'an', 'mn', 'fl', 'ha', 'mk', 'sz']);
const FACE_FRONT = new Set(['bk', 'tk', 'tu', 'bd', 'tg', 'mk', 'sz', 'fg', 'gm', 'ck', 'ar', 'ir', 'nu', 'pc', 'em']);

function hash(a: number, b: number) { let h = (a * 374761393 + b * 668265263) | 0; h = (h ^ (h >>> 13)) * 1274126177; return (h ^ (h >>> 16)) >>> 0; }

/** 24x24 pixel colors (null = transparent) for a creature shape, body color, facing and animation frame. */
export function creaturePixels(spec: CreatureSpec, main: string, dir: Dir, frame: number, noWeapon = false, atk = 0): (string | null)[] {
  if (dir === 'left' && spec.base !== 'fish') { // the left profile is the right profile mirrored, so held items stay in front
    const r = creaturePixels(spec, main, 'right', frame, noWeapon, atk), m: (string | null)[] = new Array(N * N);
    for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) m[y * N + x] = r[y * N + N - 1 - x]!;
    return m;
  }
  const front = BASES[spec.base] ?? BASES.blob!;
  const profile = dir === 'right' ? SIDE[spec.base] : undefined;
  const b = profile ?? front;
  // while attacking, the held weapon is drawn by the attack itself (it moves), so the body does not hold a second one
  const feats = [...new Set([...(front.auto ?? []), ...(b.auto ?? []), ...spec.feats])].filter((f) => f in FEATS && !(noWeapon && HELD.has(f)));
  const ctx: Ctx = { main, accent: spec.accent };
  // frame: 0 standing still, 1 / 2 the two steps of a walk. Bodies with legs step; legless bodies dip one pixel instead.
  const limbs = (profile ? LIMBS_SIDE : LIMBS_FRONT)[spec.base];
  const f = (!limbs || !limbs.legs.length) && frame === 1 ? 1 : 0; // no legs (slimes, snake bodies): a one-pixel slide
  const grid: (string | null)[] = new Array(N * N).fill(null);
  const at = (x: number, y: number) => x >= 0 && y >= 0 && x < N && y < N;
  // bob: the whole sprite drops one pixel on frame 1
  const shifted = (m: Mask): Mask => (x, y) => m(x, y - f);
  const paint = (mask: Mask, color: string, opts: { outline: boolean; onlyEmpty?: boolean; within?: Mask }) => {
    const inside = (x: number, y: number) => at(x, y) && mask(x, y) && (!opts.within || opts.within(x, y));
    const light = shadeHex(color, 0.3), dark = shadeHex(color, -0.3), line = shadeHex(color, -0.68);
    for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
      const i = y * N + x;
      if (inside(x, y)) {
        if (opts.onlyEmpty && grid[i]) continue;
        const br = !inside(x + 1, y) || !inside(x, y + 1), tl = !inside(x - 1, y) || !inside(x, y - 1);
        grid[i] = opts.within ? color : br ? dark : tl ? light : color;
      } else if (opts.outline && (inside(x - 1, y) || inside(x + 1, y) || inside(x, y - 1) || inside(x, y + 1))) {
        if (!opts.onlyEmpty || !grid[i]) grid[i] = line;
      }
    }
  };
  // owner request 2026-12-17: each facing has its own look, not only the eyes
  //  - left / right: side profile (narrower body, face parts at the front edge, tail and wings trailing behind)
  //  - up: seen from behind (no face, back parts drawn over the body, darker back with a spine line)
  const side = (dir === 'left' || dir === 'right') && spec.base !== 'fish' && !profile ? (dir === 'right' ? 1 : -1) : 0;
  // in a real profile, head parts move with the head and tails turn to trail behind
  const hx = profile ? profile.head[0] - 12 : 0, bx = profile ? profile.back[0] - 12 : 0;
  const move = (m: Mask, dx: number): Mask => (dx ? (x, y) => m(x - dx, y) : m);
  const flipAt = (m: Mask, cx: number): Mask => (x, y) => m(Math.round(2 * cx - x), y);
  const back = dir === 'up';
  const squash = (m: Mask, shift: number): Mask => (side ? (x, y) => m(12 + (x + 0.5 - 12 - side * shift) / 0.74 - 0.5, y) : m);
  const parts = limbs ? [...limbs.arms, ...limbs.legs] : [];
  const body = shifted(squash(parts.length ? sub(b.mask, U(...parts.map((p) => p.m))) : b.mask, 0.6));
  const limbMask = (p: Limb, isArm: boolean, i: number): Mask => {
    let th = 0;
    if (isArm && p.atk && atk) th = (profile ? ARM_SIDE : ARM_FRONT)[atk]!;
    else if (isArm && profile && frame) th = frame === 1 ? 0.35 : -0.35; // arms swing with the walk
    else if (!isArm && p.fore && atk && profile) th = FORE_SIDE[atk]!; // a four-legged body strikes with its front legs
    else if (!isArm && frame) {
      const odd = i % 2 === 1, stepA = frame === 1 ? !odd : odd;
      if (profile) th = stepA ? 0.4 : -0.4; // legs stride forward / back
      else if (stepA) return squash((x, y) => p.m(x, y + 1), 0.6); // seen from the front: the stepping leg lifts
    }
    return squash(turn(p.m, p.px, p.py, th), 0.6);
  };
  // clothing first so emblems (gem, clock) sit on top of it
  const layer = (kind: Feat['layer']) => feats.filter((k) => FEATS[k]!.layer === kind).sort((a, b) => Number(b === 'ar') - Number(a === 'ar'));
  const featMask = (k: string): Mask => {
    const raw = FEATS[k]!.mask(b, f);
    if (profile) {
      if (TAILS.has(k)) return shifted(flipAt(raw, b.tail[0]));
      const onHead = FACE_FRONT.has(k) || HEAD_PARTS.has(k);
      return shifted(move(raw, onHead ? hx + (FACE_FRONT.has(k) ? 1 : 0) : FEATS[k]!.layer === 'back' ? bx : 0));
    }
    return shifted(squash(raw, FACE_FRONT.has(k) ? 2.6 : FEATS[k]!.layer === 'back' ? -2.2 : 0.6));
  };
  const bodyColor = back ? shadeHex(main, -0.12) : main;
  if (!back) for (const k of layer('back')) paint(featMask(k), FEATS[k]!.color(ctx), { outline: true });
  if (limbs) limbs.legs.forEach((p, i) => paint(limbMask(p, false, i), bodyColor, { outline: true }));
  if (limbs && back) limbs.arms.filter((p) => p.atk).forEach((p, i) => paint(limbMask(p, true, i), shadeHex(bodyColor, -0.08), { outline: true })); // seen from behind, the striking arm swings out of sight behind the body
  paint(body, bodyColor, { outline: true });
  if (limbs) limbs.arms.filter((p) => !back || !p.atk).forEach((p, i) => paint(limbMask(p, true, i), bodyColor, { outline: true }));
  if (back) {
    // spine / back seam, then the back parts (wings, tail, cloak, mane) over the body
    const ys = b.back[1] + f, ye = Math.min(N - 2, b.bottom - 2 + f);
    for (let y = ys; y <= ye; y++) if (body(11, y) && body(12, y) && body(10, y) && body(13, y)) grid[y * N + 11] = shadeHex(main, -0.32);
    for (const k of layer('back')) paint(featMask(k), FEATS[k]!.color(ctx), { outline: true });
  }
  // face patterns under the front features, surface patterns (runes, scales, cracks...) over them
  const interior = (x: number, y: number) => body(x, y) && body(x - 1, y) && body(x + 1, y) && body(x, y - 1) && body(x, y + 1);
  const face = (k: string) => k === 'mk' || k === 'sz';
  if (!back) for (const k of layer('pattern').filter(face)) paint(featMask(k), FEATS[k]!.color(ctx), { outline: false, within: interior });
  for (const k of layer('front')) if (!back || !FACE_FRONT.has(k)) paint(featMask(k), FEATS[k]!.color(ctx), { outline: true });
  for (const k of layer('pattern').filter((k) => !face(k))) paint(featMask(k), FEATS[k]!.color(ctx), { outline: false, within: interior });
  if (feats.includes('au')) {
    const ring: number[] = [];
    for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
      if (grid[y * N + x] || (x + y) % 2) continue;
      let near = false;
      for (let dy = -2; dy <= 2 && !near; dy++) for (let dx = -2; dx <= 2; dx++) if (Math.abs(dx) + Math.abs(dy) === 2 && at(x + dx, y + dy) && grid[(y + dy) * N + x + dx]) { near = true; break; }
      if (near) ring.push(y * N + x);
    }
    const c = shadeHex(spec.accent, 0.55);
    for (const i of ring) grid[i] = c;
  }
  for (const k of layer('fx')) {
    const m = featMask(k), c = FEATS[k]!.color(ctx);
    for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) if (m(x, y) && !grid[y * N + x]) grid[y * N + x] = c;
  }
  // per-species texture: a few deterministic speckles inside the body
  if (spec.variant > 0) {
    const cells: number[] = [];
    for (let y = 1; y < N - 1; y++) for (let x = 1; x < N - 1; x++) if (y < (b.eyes[0]?.[1] ?? 0) - 1 || y > (b.eyes[0]?.[1] ?? 0) + 2) if (body(x, y) && body(x - 1, y) && body(x + 1, y) && body(x, y - 1) && body(x, y + 1)) cells.push(y * N + x);
    const n = 1 + (spec.variant % 3);
    for (let j = 0; j < n && cells.length; j++) {
      const i = cells[hash(spec.variant, j) % cells.length]!;
      grid[i] = j % 2 ? shadeHex(main, 0.5) : shadeHex(spec.accent, 0.1);
    }
  }
  // eyes
  if (dir !== 'up') {
    const eyeColor = feats.includes('er') ? '#ff4040' : feats.includes('eb') ? '#60d0ff' : feats.includes('ey') ? '#ffd040' : '#101010';
    const skull = feats.includes('sz');
    const dx = side ? 0 : dir === 'left' ? -1 : dir === 'right' ? 1 : 0;
    let eyes: P[] = b.eyes;
    if (profile) eyes = b.eyes;
    else if (side && eyes.length >= 2) {
      // profile: only the near eye, placed toward the front of the narrowed head
      const near = eyes.reduce((a, e) => (side > 0 ? (e[0] > a[0] ? e : a) : (e[0] < a[0] ? e : a)));
      eyes = [[Math.round(12 + (near[0] + 0.5 - 12) * 0.74 + side * 1.6 - 0.5), near[1]]];
    }
    if (feats.includes('e1') && eyes.length) { const y = eyes[0]![1]; eyes = [[profile ? eyes[0]![0] : 11 + side * 2, y]]; }
    const put = (x: number, y: number, c: string) => { if (at(x, y)) grid[y * N + x] = c; };
    for (const [ex, ey] of eyes) {
      const x = ex + dx, y = ey + f;
      if (skull) { put(x, y, '#141010'); put(x, y + 1, '#141010'); put(x + (ex < 12 ? -1 : 1), y, '#141010'); if (eyeColor !== '#101010') put(x, y, eyeColor); continue; }
      put(x, y, eyeColor); put(x, y + 1, eyeColor === '#101010' ? '#101010' : shadeHex(eyeColor, -0.3));
      if (feats.includes('e1')) { put(x + 1, y, eyeColor); put(x + 1, y + 1, '#101010'); }
    }
    if (feats.includes('e3') && eyes.length) { const y = eyes[0]![1] - 2 + f; put(11 + dx, y, '#c060ff'); put(12 + dx, y, '#c060ff'); }
    if (feats.includes('em')) {
      const cells: number[] = [];
      for (let y = 1; y < N - 1; y++) for (let x = 1; x < N - 1; x++) if (body(x, y) && body(x, y + 1) && body(x - 1, y) && body(x + 1, y)) cells.push(y * N + x);
      for (let j = 0; j < 4 && cells.length; j++) { const i = cells[hash(spec.variant + 7, j + 3) % cells.length]!; grid[i] = '#101010'; if (i + N < N * N) grid[i + N] = '#f0f0f0'; }
    }
    if (feats.includes('fg') && eyes.length >= 1 && !side && b.eyes.length >= 2) { const y = eyes[0]![1] + 3 + f; put(10 + dx, y, '#f8f8f8'); put(13 + dx, y, '#f8f8f8'); }
    if (b === BASES.eye && side) for (const [x, y] of [[12 + side * 3, 11], [12 + side * 3, 12], [12 + side * 4, 11], [12 + side * 4, 12]] as P[]) put(x, y + f, '#101010');
    if (b === BASES.eye && !side) { put(11 + dx, 11 + f, '#101010'); put(12 + dx, 11 + f, '#101010'); put(11 + dx, 12 + f, '#101010'); put(12 + dx, 12 + f, '#101010'); }
  }
  return grid;
}
