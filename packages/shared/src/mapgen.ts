// §14 / 06: fixed landmarks + partially random terrain, reachability verified after generation.
import { mulberry32 } from './rng.ts';
import { TILE_NAMES, type MovementTrait, type PointDef, type TileName } from './types.ts';

export const TILE: Record<TileName, number> = Object.fromEntries(TILE_NAMES.map((n, i) => [n, i])) as Record<TileName, number>;
export const UNKNOWN_TILE = 255;

export interface GenSpec {
  width: number;
  height: number;
  seed: number;
  generator: { kind: 'field' | 'cave' | 'open'; wall: number; water: number; tree: number; lava: number };
  landmarks: { x: number; y: number; w: number; h: number; tile: TileName }[];
  keyPoints: PointDef[]; // must be mutually reachable on foot from keyPoints[0]
  clearPoints: PointDef[]; // points that need clear surroundings (bases, chests...)
  stairs?: PointDef | null;
  exitTiles?: PointDef[];
}

export interface GeneratedMap {
  width: number;
  height: number;
  tiles: Uint8Array;
  attempts: number;
  fallback: boolean;
}

/** Value noise in [0,1). */
function noiseField(w: number, h: number, rng: () => number, scale: number): Float32Array {
  const gw = Math.ceil(w / scale) + 2, gh = Math.ceil(h / scale) + 2;
  const grid = new Float32Array(gw * gh);
  for (let i = 0; i < grid.length; i++) grid[i] = rng();
  const out = new Float32Array(w * h);
  const smooth = (t: number) => t * t * (3 - 2 * t);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const gx = x / scale, gy = y / scale;
      const x0 = Math.floor(gx), y0 = Math.floor(gy);
      const tx = smooth(gx - x0), ty = smooth(gy - y0);
      const a = grid[y0 * gw + x0]!, b = grid[y0 * gw + x0 + 1]!, c = grid[(y0 + 1) * gw + x0]!, d = grid[(y0 + 1) * gw + x0 + 1]!;
      out[y * w + x] = a + (b - a) * tx + (c - a) * ty + (a - b - c + d) * tx * ty;
    }
  return out;
}

/** Can a mover with `traits` stand on tile `t`? */
export function passable(t: number, traits: readonly MovementTrait[]): boolean {
  switch (t) {
    case TILE.floor: case TILE.stairs: case TILE.exit: return true;
    case TILE.water: return traits.includes('water_walk') || traits.includes('swim') || traits.includes('fly');
    case TILE.deep_water: return traits.includes('swim');
    case TILE.lava: return traits.includes('fly');
    case TILE.tree: case TILE.rock: return traits.includes('obstacle_pass') || traits.includes('fly');
    case TILE.wall: return traits.includes('wall_pass');
    default: return false;
  }
}

function clearAround(tiles: Uint8Array, w: number, h: number, p: PointDef, r: number) {
  for (let y = Math.max(1, p.y - r); y <= Math.min(h - 2, p.y + r); y++)
    for (let x = Math.max(1, p.x - r); x <= Math.min(w - 2, p.x + r); x++) tiles[y * w + x] = TILE.floor;
}

export function reachableFrom(tiles: Uint8Array, w: number, h: number, start: PointDef, traits: readonly MovementTrait[] = ['ground']): Uint8Array {
  const seen = new Uint8Array(w * h);
  const q: number[] = [start.y * w + start.x];
  seen[q[0]!] = 1;
  while (q.length) {
    const i = q.pop()!;
    const x = i % w, y = (i / w) | 0;
    for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]] as const) {
      const nx = x + dx, ny = y + dy;
      if (nx < 0 || ny < 0 || nx >= w || ny >= h) continue;
      const j = ny * w + nx;
      if (seen[j] || !passable(tiles[j]!, traits)) continue;
      seen[j] = 1;
      q.push(j);
    }
  }
  return seen;
}

function attempt(spec: GenSpec, seed: number): Uint8Array {
  const { width: w, height: h, generator: g } = spec;
  const rng = mulberry32(seed);
  const tiles = new Uint8Array(w * h);
  if (g.kind !== 'open') {
    const n1 = noiseField(w, h, rng, g.kind === 'cave' ? 5 : 8);
    const n2 = noiseField(w, h, rng, 6);
    const n3 = noiseField(w, h, rng, 3);
    for (let i = 0; i < w * h; i++) {
      const a = n1[i]!, b = n2[i]!, c = n3[i]!;
      if (a < g.wall) tiles[i] = TILE.wall;
      else if (b < g.water * 0.6) tiles[i] = TILE.deep_water;
      else if (b < g.water) tiles[i] = TILE.water;
      else if (b > 1 - g.lava) tiles[i] = TILE.lava;
      else if (c < g.tree) tiles[i] = TILE.tree;
      else if (c > 0.97) tiles[i] = TILE.rock;
    }
  }
  for (let x = 0; x < w; x++) { tiles[x] = TILE.wall; tiles[(h - 1) * w + x] = TILE.wall; }
  for (let y = 0; y < h; y++) { tiles[y * w] = TILE.wall; tiles[y * w + w - 1] = TILE.wall; }
  for (const lm of spec.landmarks)
    for (let y = lm.y; y < lm.y + lm.h && y < h - 1; y++) for (let x = lm.x; x < lm.x + lm.w && x < w - 1; x++) if (x > 0 && y > 0) tiles[y * w + x] = TILE[lm.tile];
  for (const p of spec.keyPoints) clearAround(tiles, w, h, p, 2);
  for (const p of spec.clearPoints) clearAround(tiles, w, h, p, 1);
  if (spec.stairs) tiles[spec.stairs.y * w + spec.stairs.x] = TILE.stairs;
  for (const e of spec.exitTiles ?? []) tiles[e.y * w + e.x] = TILE.exit;
  return tiles;
}

function verify(spec: GenSpec, tiles: Uint8Array): boolean {
  const start = spec.keyPoints[0];
  if (!start) return true;
  const seen = reachableFrom(tiles, spec.width, spec.height, start);
  const all = [...spec.keyPoints, ...spec.clearPoints, ...(spec.stairs ? [spec.stairs] : []), ...(spec.exitTiles ?? [])];
  return all.every((p) => seen[p.y * spec.width + p.x] === 1);
}

export const MAX_GEN_ATTEMPTS = 12;

export function generateMap(spec: GenSpec): GeneratedMap {
  for (let a = 0; a < MAX_GEN_ATTEMPTS; a++) {
    const tiles = attempt(spec, (spec.seed + a * 7919) >>> 0);
    if (verify(spec, tiles)) return { width: spec.width, height: spec.height, tiles, attempts: a + 1, fallback: false };
  }
  // safe fallback: open layout with fixed landmarks cleared around key points
  const safe = attempt({ ...spec, generator: { ...spec.generator, kind: 'open' }, landmarks: [] }, spec.seed);
  return { width: spec.width, height: spec.height, tiles: safe, attempts: MAX_GEN_ATTEMPTS, fallback: true };
}

// ---- exploration bitsets (§73): only explored tiles are ever sent to clients ----
export function newExplored(w: number, h: number): Uint8Array {
  return new Uint8Array(Math.ceil((w * h) / 8));
}
export function isExplored(bits: Uint8Array, i: number): boolean {
  return ((bits[i >> 3] ?? 0) & (1 << (i & 7))) !== 0;
}
/** Marks tiles within radius; returns newly explored tile indices. */
export function exploreAround(bits: Uint8Array, w: number, h: number, cx: number, cy: number, r: number): number[] {
  const out: number[] = [];
  const r2 = r * r;
  for (let y = Math.max(0, Math.floor(cy - r)); y <= Math.min(h - 1, Math.ceil(cy + r)); y++)
    for (let x = Math.max(0, Math.floor(cx - r)); x <= Math.min(w - 1, Math.ceil(cx + r)); x++) {
      const dx = x + 0.5 - cx, dy = y + 0.5 - cy;
      if (dx * dx + dy * dy > r2) continue;
      const i = y * w + x;
      if (!isExplored(bits, i)) {
        bits[i >> 3] = (bits[i >> 3] ?? 0) | (1 << (i & 7));
        out.push(i);
      }
    }
  return out;
}

export function bitsToBase64(bits: Uint8Array): string {
  let s = '';
  for (let i = 0; i < bits.length; i++) s += String.fromCharCode(bits[i]!);
  return btoa(s);
}
export function base64ToBits(b64: string | null | undefined, w: number, h: number): Uint8Array {
  const out = newExplored(w, h);
  if (!b64) return out;
  try {
    const s = atob(b64);
    for (let i = 0; i < Math.min(s.length, out.length); i++) out[i] = s.charCodeAt(i);
  } catch {
    /* corrupted record -> start empty rather than leaking */
  }
  return out;
}

/** Masked tile array: unexplored => UNKNOWN_TILE. */
export function maskTiles(tiles: Uint8Array, bits: Uint8Array): Uint8Array {
  const out = new Uint8Array(tiles.length);
  for (let i = 0; i < tiles.length; i++) out[i] = isExplored(bits, i) ? tiles[i]! : UNKNOWN_TILE;
  return out;
}
