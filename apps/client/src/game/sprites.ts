// Procedural 16x16 pixel sprites (proc:<shape>:<color>) with outline, single top-left light, nearest-neighbor scaling.
// Registered (licensed) assets are loaded from /api/v1/assets/<id> when an asset_set_id is not procedural.
import { API_BASE } from '../api.ts';
import { CREATURE_SIZE, creaturePixels, parseCreatureShape } from '@monster/shared';

export const S = 16;
type Dir = 'up' | 'down' | 'left' | 'right';

export function shade(hex: string, f: number): string {
  const n = parseInt(hex.replace('#', '').padEnd(6, '0').slice(0, 6), 16);
  let r = (n >> 16) & 255, g = (n >> 8) & 255, b = n & 255;
  if (f >= 0) { r += (255 - r) * f; g += (255 - g) * f; b += (255 - b) * f; } else { r *= 1 + f; g *= 1 + f; b *= 1 + f; }
  return `rgb(${r | 0},${g | 0},${b | 0})`;
}

type Mask = (x: number, y: number, frame: number) => boolean;
const ell = (cx: number, cy: number, rx: number, ry: number) => (x: number, y: number) => ((x + 0.5 - cx) / rx) ** 2 + ((y + 0.5 - cy) / ry) ** 2 <= 1;

const SHAPES: Record<string, Mask> = {
  blob: (x, y, f) => ell(8, 9 + (f ? 0.5 : 0), 6 - (f ? 0.3 : 0), 5 + (f ? 0.3 : 0))(x, y),
  slime: (x, y, f) => y <= 13 && ell(8, 12, 6.5 + (f ? 0.4 : 0), 8 - (f ? 0.6 : 0))(x, y) && y >= 4,
  cell: (x, y) => ell(8, 8.5, 6, 6)(x, y),
  dot: (x, y, f) => ell(8, 9 + (f ? 0.5 : 0), 3.2, 3.2)(x, y),
  crown: (x, y, f) => (y <= 13 && y >= 6 && ell(8, 13, 6.8, 7.5 - (f ? 0.5 : 0))(x, y)),
  golem: (x, y) => (x >= 4 && x <= 11 && y >= 5 && y <= 13) || (x >= 5 && x <= 10 && y >= 1 && y <= 5) || ((x === 2 || x === 3 || x === 12 || x === 13) && y >= 6 && y <= 11) || ((x === 5 || x === 6 || x === 9 || x === 10) && y >= 13 && y <= 15),
  spirit: (x, y, f) => { const yy = y - (f ? 1 : 0); return ell(8, 7, 4.5, 4.5)(x, yy) || (yy >= 9 && yy <= 14 && Math.abs(x + 0.5 - 8) <= 4.5 - (yy - 9) * 0.8); },
  beast: (x, y) => ell(8, 10, 6, 4)(x, y) || ell(8, 6, 3.5, 3)(x, y) || ((x === 5 || x === 10) && y >= 13 && y <= 15),
  humanoid: (x, y) => ell(8, 4, 2.6, 2.6)(x, y) || (x >= 6 && x <= 9 && y >= 6 && y <= 11) || ((x === 4 || x === 11) && y >= 6 && y <= 10) || ((x === 6 || x === 9) && y >= 11 && y <= 15),
  bird: (x, y) => ell(8, 8, 4, 4)(x, y) || (y >= 6 && y <= 9 && (x <= 3 || x >= 12) && Math.abs(y - 7.5) <= (x <= 3 ? 4 - x : x - 11) * 0.6 + 0.5),
  serpent: (x, y) => { const w = Math.sin((x / 15) * Math.PI * 2) * 2.5; return Math.abs(y + 0.5 - (9 + w)) <= 2 && x >= 1 && x <= 14; },
  // segmented body with legs and antennae
  insect: (x, y, f) => ell(8, 10, 3.2, 3.6)(x, y) || ell(8, 5.5, 2.4, 2)(x, y) || ((y === 8 || y === 11) && (x === 3 || x === 4 || x === 11 || x === 12) && !f) || ((y === 9 || y === 12) && (x === 3 || x === 4 || x === 11 || x === 12) && !!f) || ((x === 6 || x === 9) && y >= 2 && y <= 3),
  // wide shell with two raised claws
  crab: (x, y, f) => ell(8, 10, 5.5, 3.5)(x, y) || ell(3, 6 + (f ? 1 : 0), 1.8, 1.8)(x, y) || ell(13, 6 + (f ? 1 : 0), 1.8, 1.8)(x, y) || ((x === 4 || x === 7 || x === 8 || x === 11) && y >= 13 && y <= 14),
  // body with a tail fin
  fish: (x, y, f) => ell(7, 9, 5, 3.2)(x, y) || (x >= 11 && x <= 14 && Math.abs(y + 0.5 - 9) <= (x - 10) * (f ? 0.9 : 0.7)),
  plant: (x, y) => (x >= 7 && x <= 8 && y >= 6) || ell(8, 5, 4.5, 3.5)(x, y) || ell(4.5, 10, 2.5, 1.5)(x, y) || ell(11.5, 10, 2.5, 1.5)(x, y),
};


// Hand-drawn 24x24 looks (owner-supplied reference art). O outline, B/L/D body, T tentacle, W wing membrane, w wing bone, E eye, C claw/horn.
const PIXEL_ART: Record<string, string[]> = {
  cthulhu: [
  'OCCO.....OOOOOO.....OCCO',
  '.OwO....OLLLLLDO....OwO.',
  'OWwwO..OLBBBBBBDO..OwwWO',
  'OWwWwO.OLDDBBDDDO.OwWwWO',
  'WWwWwwOOLEEBBEEDOOwwWwWW',
  'WwWWWwwOLBBBBBBDOwwWWWwW',
  'WwWWwwwODBBBBBBDOwwwWWwW',
  'WwWWwWwwOTBTTBTOwwWwWWwW',
  'WwWWwWwBLTBTTBTLBwWwWWwW',
  'WwWwwWBBBTBTTBTBBBWwwWwW',
  'WwWwWwBBBTBTTBTBBBwWwWwW',
  'WwWwWBWDTBBTTBBTDWBWwWwW',
  'OOwwOLDODBBTTBBDOLDOwwOO',
  '.OwOOLDOOLTBBTDOOLDOOwO.',
  '..OOLBDOOLBBBBDOOLBDOO..',
  '...ODBDOOLBDDBDOODBDO...',
  '..OCOCO.OLDOODDOOOCOCO..',
  '...OCO.OLDO..OLLTOOCO...',
  '....O..OLDO..OLDOTTO....',
  '.......OLDO..ODBTOOTO...',
  '......OLDO....OLDOOTOO..',
  '......OLDO....OLBTOOTTO.',
  '.....OCBCO....OCBCTOOO..',
  '....OCOCOCO..OCOCOCO....',
  ],
  // トール (資料24 §9): northern war god, silver-gold hair, braided beard, navy armor with gold trim, blue-grey cape, hammer with a white-cyan core
  thor: [
    '.......OOOOOOOOnnnnnnnz.',
    '......OSSSSSASOnNZZZAnO.',
    '......OSASSSSSOnAZZZNnOz',
    '......OSSSsSSSOnnnnnnnO.',
    '.....OsSKKKKKSsOOOnOOOz.',
    '.....OsSKQKQKSsO.OrO....',
    '.....OsAKKkKKSsO.OnO....',
    '.....OsSkSSSkAsOOKrkO...',
    '.....OsSRSSSRSsKKKnkO...',
    '....OAsSBBsBBSsKKOrO....',
    '...ONNALLLSLLLAKKOnO....',
    '...ONNDBBBsBBBDKKOrO....',
    '...OKKDBBBABBBDOO.O.....',
    '...OKKDBBBABBBDO........',
    '...OKKDBBBABBBDRO.......',
    '...OKKDBBBABBBDRO.......',
    '...OkkAAAAAAAAARO.......',
    '..OrRRRNNnRNNnRRRO......',
    '..OrRRRNNnRNNnRRRO......',
    '..OrRRRNNnRNNnRRRO......',
    '.OrRRRRNNnRNNnRRRRO.....',
    '.OrRRRRnnnRnnnRRRRO.....',
    '..OOOOOOOOOOOOOOOO......',
    '........................',
  ],
  thor_1: [
    '.......OOOOOOOOnnnnnnnO.',
    '......OSSSSSASOnNZzZAnz.',
    '......OSASSSSSOnAZZZNnO.',
    '......OSSSsSSSOnnnnnnnOz',
    '.....OsSKKKKKSsOOOnOOO..',
    '.....OsSKQKQKSsO.OrO..z.',
    '.....OsAKKkKKSsO.OnO....',
    '.....OsSkSSSkAsOOKrkO...',
    '.....OsSRSSSRSsKKKnkO...',
    '....OAsSBBsBBSsKKOrO....',
    '...ONNALLLSLLLAKKOnO....',
    '...ONNDBBBsBBBDKKOrO....',
    '...OKKDBBBABBBDOO.O.....',
    '...OKKDBBBABBBDO........',
    '...OKKDBBBABBBDRO.......',
    '...OKKDBBBABBBDRO.......',
    '..OOkkAAAAAAAAARO.......',
    '.OrRRRRNNnRNNnRRRO......',
    '.OrRRRRNNnRNNnRRRO......',
    '.OrRRRRNNnRNNnRRRO......',
    'OrRRRRRNNnRNNnRRRRO.....',
    'OrRRRRRnnnRnnnRRRRO.....',
    '.OOOOOOOOOOOOOOOOO......',
    '........................',
  ],
  // 暗き天を照らす者 (資料23 §1-2): a floating single eye, purple iris, many pale hands; frame 1 moves the hands
  skyeye: [
  '.......O........O.......',
  '......OhO......OhO......',
  '.....OhHHOO...OHHhO.....',
  '......OHHOmOO.OHHO......',
  '.......OHmOMMOOHmO......',
  '....O..OHHMMMmHHO.......',
  '.O.OmOOOOMMmMMMOOO....O.',
  'OhOOOmMMMmOOOOMMmMOOOOhO',
  'hhHHOyMmOOLBBBOOMMmmHHhh',
  'OOHOHHmOLLJPIJVBOMHHOHOO',
  '..O.OOOLVJGPPIJBBOOO.O..',
  '...OOOLLBIIPPIIBDDO.....',
  '..OmmOLBBIIPPIIDDDOO....',
  '..OOMmOBBJIPPIJVDOmmO...',
  'OOHOHHMOBBJPIJDDOmHMmO..',
  'hhHHOOMMOOBBDDOOmMHHHHO.',
  'OhOO.OOmMMOOOOmMMOOOHHhO',
  '.O..OmmmMMMMmMMMmO..OhO.',
  '.....OOOHHOOmOHMmO...O..',
  '.......OHOOmOOHOmO......',
  '......OHHOmO..OHO.......',
  '.....OhHHOO..OHHO.......',
  '......OhO.....OhhO......',
  '.......O......OhO.......',
  ],
  skyeye_1: [
  '........OhO.............',
  '.......OhHO......OO.....',
  '.......OHHOO....OhhO....',
  '........OHOmO...OHHhO...',
  '..O..O..OHHMMO.OOHOO....',
  '.OhOOmO.OMHmmOOmHO......',
  '.OhHOOmOOmmMMMMMHO......',
  'OhOHHOmmmMOOOOMmMMO.....',
  '.O.OOHmMOOLBBBOOMOOOOO.O',
  '...O.OMOLLJPIJVBOOmmmHOh',
  '..OmOOOLVJGPPIJBBOHHHHHh',
  '...OmOLLBIIPPIIBDDOOOOOO',
  'OOOOOOLBBIIPPIIDDDOMO...',
  'hHHHHHOBBJIPPIJVDOmMO...',
  'hOHOMMMOBBJPIJDDOMmO....',
  'O.O.OMMmOOBBDDOOMOOmO...',
  '...OmmmOMMOOOOMMMHHOmO..',
  '....OOOHMMmmOMMmMOOHHhO.',
  '......OHOmMmOHOMmO.OHhO.',
  '....OOHO.OmOOHOyO..OhO..',
  '...OhHHOOmO.OHOmO...O...',
  '....OhhO.O..OHHO........',
  '.....OO.....OHO.........',
  '............OhhO........',
  ],
};

export function hasShape(shape: string) { return shape in SHAPES || shape in PIXEL_ART || !!parseCreatureShape(shape); }

const cache = new Map<string, HTMLCanvasElement>();

function eyes(dir: Dir, shape: string): [number, number][] {
  const cy = shape === 'golem' ? 3 : shape === 'humanoid' ? 4 : shape === 'spirit' ? 7 : shape === 'beast' ? 6 : 8;
  switch (dir) {
    case 'left': return [[5, cy]];
    case 'right': return [[10, cy]];
    case 'up': return [];
    default: return [[6, cy], [9, cy]];
  }
}

/**
 * owner request 2026-12-17: hand-made limb animation for the hand-drawn bodies too. The striking arm (with its hand)
 * turns about the shoulder: raised in the wind-up (stage 1), brought down in the strike (2), follow-through (3).
 * Legs lift in turn while walking (frame 1 / 2). Box: x0, y0, x1, y1 of the part; px, py: the joint.
 */
const ART_LIMBS: Record<string, { arm?: [number, number, number, number, number, number]; legs?: [number, number, number, number][] }> = {
  thor: { arm: [14, 4, 23, 12, 14.5, 9.5] },
  cthulhu: { arm: [16, 13, 21, 19, 16.5, 13.5], legs: [[6, 17, 11, 23], [13, 17, 19, 23]] },
};
const ART_ARM = [0, -2.3, 0.6, 0.25];
/**
 * owner request 2026-12-17: 暗き天を照らす者 is an eye in the middle with arms around it; while a charge attack is held
 * the ring of arms turns around the eye (spin: step 0-15 of a full turn, -1 = still). The eye itself stays put.
 */
const SPIN_STEPS = 16;
function spinArms(shape: string, art: string[], spin: number): string[] {
  if (spin < 0 || !shape.startsWith('skyeye')) return art;
  const H = art.length, W = art[0]!.length, cx = W / 2, cy = H / 2, eyeR = 5.2;
  const th = (spin / SPIN_STEPS) * Math.PI * 2, c = Math.cos(th), s = Math.sin(th);
  const get = (x: number, y: number) => (x >= 0 && y >= 0 && x < W && y < H ? art[y]![x]! : '.');
  const out: string[] = [];
  for (let y = 0; y < H; y++) {
    let row = '';
    for (let x = 0; x < W; x++) {
      const dx = x + 0.5 - cx, dy = y + 0.5 - cy;
      if (Math.hypot(dx, dy) <= eyeR) { row += art[y]![x]!; continue; } // the eye does not turn
      const sx = Math.floor(cx + dx * c + dy * s), sy = Math.floor(cy - dx * s + dy * c);
      row += Math.hypot(sx + 0.5 - cx, sy + 0.5 - cy) <= eyeR ? '.' : get(sx, sy);
    }
    out.push(row);
  }
  return out;
}

function animateArt(shape: string, art: string[], frame: number, unarmed: boolean, atk: number): string[] {
  const base = shape.replace(/_1$/, ''), L = ART_LIMBS[base];
  let rows = art.map((r) => r.split(''));
  // the hammer leaves the hand while it is swung (the attack draws it)
  if (unarmed && base === 'thor') rows = rows.map((r, y) => r.map((ch, x) => (x >= 16 && y <= 12 && ch !== 'K' && ch !== 'k' ? '.' : ch)));
  if (!L) return rows.map((r) => r.join(''));
  const H = rows.length, W = rows[0]!.length, get = (x: number, y: number) => (x >= 0 && y >= 0 && x < W && y < H ? rows[y]![x]! : '.');
  if (L.legs && frame) { // the stepping leg lifts one pixel
    const [x0, y0, x1, y1] = L.legs[frame === 1 ? 0 : 1]!;
    const out = rows.map((r) => [...r]);
    for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) out[y]![x] = get(x, y + 1) === '.' && y === y1 ? '.' : get(x, y + 1);
    rows = out;
  }
  if (L.arm && atk) {
    const [x0, y0, x1, y1, px, py] = L.arm, th = ART_ARM[atk]!, c = Math.cos(th), s = Math.sin(th);
    const inArm = (x: number, y: number) => x >= x0 && x <= x1 && y >= y0 && y <= y1;
    const out = rows.map((r, y) => r.map((ch, x) => (inArm(x, y) ? '.' : ch)));
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
      const dx = x + 0.5 - px, dy = y + 0.5 - py;
      const sx = Math.round(px + dx * c + dy * s - 0.5), sy = Math.round(py - dx * s + dy * c - 0.5);
      if (inArm(sx, sy) && get(sx, sy) !== '.') out[y]![x] = get(sx, sy);
    }
    rows = out;
  }
  return rows.map((r) => r.join(''));
}

/** 16x16 sprite canvas for a shape/color/direction/frame (cached). */
export function sprite(shape: string, color: string, dir: Dir, frame: number, unarmed = false, atk = 0, spin = -1): HTMLCanvasElement {
  const key = `${shape}|${color}|${dir}|${frame}|${unarmed ? 1 : 0}|${atk}|${spin}`;
  let c = cache.get(key);
  if (c) return c;
  c = document.createElement('canvas');
  const art0 = (frame && PIXEL_ART[`${shape}_1`]) || PIXEL_ART[shape];
  const art = art0 ? spinArms(shape, animateArt(shape, art0, frame, unarmed, atk), spin) : undefined;
  if (art) {
    c.width = art[0]!.length; c.height = art.length;
    const g = c.getContext('2d')!;
    const pal: Record<string, string> = { O: shade(color, -0.75), B: color, L: shade(color, 0.3), D: shade(color, -0.35), T: shade(color, -0.45), w: shade(color, -0.35), W: '#463456', E: '#c8fa46', C: '#cec4a0',
      I: '#a848f0', J: '#6a20a8', P: '#14061e', G: '#f4e0ff', H: '#c8bcdc', h: '#8a7ca0', M: '#3a2050', m: '#583478', y: '#b070f0', V: '#c090b8',
      K: '#e8c0a0', k: '#c09078', A: '#e0b040', S: '#e0e0e8', s: '#b0b0c0', R: '#6a7a90', r: '#4a5868', N: '#7a8088', n: '#4a5058', Z: '#e8ffff', z: '#80e8f8', Q: '#60c0f0' };
    // owner request 2026-12-17: hand-drawn bodies also turn: profile (narrower, mirrored for left) and back (no face, darker)
    const W = art[0]!.length, side = dir === 'left' || dir === 'right', back = dir === 'up';
    // seen from behind: the face turns into the back of the head / body (hair, scales, tentacle mass)
    const BACK: Record<string, Record<string, string>> = {
      thor: { K: 'S', k: 's', E: 'S', Z: 'S', z: 's', Q: 's', G: 'S' },
      cthulhu: { E: 'B', C: 'B', y: 'B' },
      skyeye: { G: 'm', H: 'm', h: 'M', I: 'M', J: 'M', P: 'M', y: 'm', V: 'm' },
    };
    const bm = BACK[shape.replace(/_1$/, '')] ?? {};
    art.forEach((row, y) => { for (let x = 0; x < row.length; x++) {
      const ch0 = row[x]!, ch = back ? (bm[ch0] ?? ch0) : ch0;
      let col = pal[ch];
      if (!col) continue;
      if (back) col = shade(col, -0.1);
      const wing = shape === 'cthulhu' && frame && (x <= 7 || x >= row.length - 8) && y <= 14 && (ch === 'W' || ch === 'w' || ch === 'C' || ch === 'O'); // wing flap
      let dx = dir === 'left' ? row.length - 1 - x : x;
      if (side) dx = Math.round(W / 2 + (dx + 0.5 - W / 2) * 0.78 + (dir === 'right' ? 0.6 : -0.6) - 0.5);
      g.fillStyle = col; g.fillRect(dx, wing ? y - 1 : y, side ? 2 : 1, 1);
    } });
    cache.set(key, c);
    return c;
  }
  const spec = parseCreatureShape(shape);
  if (spec) {
    // composable species look (24x24)
    c.width = CREATURE_SIZE; c.height = CREATURE_SIZE;
    const g = c.getContext('2d')!;
    const px = creaturePixels(spec, color, dir, frame, unarmed, atk);
    for (let i = 0; i < px.length; i++) if (px[i]) { g.fillStyle = px[i]!; g.fillRect(i % CREATURE_SIZE, Math.floor(i / CREATURE_SIZE), 1, 1); }
    cache.set(key, c);
    return c;
  }
  c.width = S; c.height = S;
  const g = c.getContext('2d')!;
  const mask0 = SHAPES[shape] ?? SHAPES.blob!;
  const sideK = dir === 'right' ? 1 : dir === 'left' ? -1 : 0;
  const mask = sideK ? (x: number, y: number, fr: number) => mask0(Math.round(8 + (x + 0.5 - 8 - sideK * 0.5) / 0.78 - 0.5), y, fr) : mask0;
  const inside = (x: number, y: number) => x >= 0 && y >= 0 && x < S && y < S && mask(x, y, frame);
  const base = dir === 'up' ? shade(color, -0.12) : color, light = shade(color, 0.35), dark = shade(color, -0.35), outline = shade(color, -0.7);
  for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) {
    if (inside(x, y)) {
      const edgeTL = !inside(x - 1, y) || !inside(x, y - 1);
      const edgeBR = !inside(x + 1, y) || !inside(x, y + 1);
      g.fillStyle = edgeBR ? dark : edgeTL ? light : base;
      g.fillRect(x, y, 1, 1);
    } else if (inside(x - 1, y) || inside(x + 1, y) || inside(x, y - 1) || inside(x, y + 1)) {
      g.fillStyle = outline;
      g.fillRect(x, y, 1, 1);
    }
  }
  if (shape === 'crown') { g.fillStyle = '#e0c040'; for (const [x, y] of [[5, 5], [8, 4], [11, 5], [5, 6], [6, 6], [7, 6], [8, 5], [8, 6], [9, 6], [10, 6], [11, 6]] as const) g.fillRect(x, y, 1, 1); }
  if (shape === 'cell') { g.fillStyle = shade(color, -0.5); g.fillRect(9, 9, 2, 2); }
  g.fillStyle = '#101010';
  for (const [x, y] of eyes(dir, shape)) g.fillRect(x, y, 1, 2);
  cache.set(key, c);
  return c;
}

const images = new Map<string, HTMLImageElement | 'loading' | 'failed'>();

/** Registered asset image (licensed registry) or null while loading / unavailable. */
export function assetImage(assetId: string): HTMLImageElement | null {
  const v = images.get(assetId);
  if (v instanceof HTMLImageElement) return v;
  if (!v) {
    images.set(assetId, 'loading');
    const img = new Image();
    img.onload = () => images.set(assetId, img);
    img.onerror = () => images.set(assetId, 'failed');
    img.src = `${API_BASE}/api/v1/assets/${encodeURIComponent(assetId)}`;
  }
  return null;
}

export function drawSpritePreview(canvas: HTMLCanvasElement, shape: string, color: string) {
  const g = canvas.getContext('2d')!;
  g.imageSmoothingEnabled = false;
  g.clearRect(0, 0, canvas.width, canvas.height);
  const img = sprite(hasShape(shape) ? shape : 'blob', color, 'down', 0);
  const scale = Math.max(1, Math.floor(Math.min(canvas.width, canvas.height) / img.width));
  const off = (canvas.width - img.width * scale) / 2;
  g.drawImage(img, off, off, img.width * scale, img.width * scale);
}

// ---------- tiles ----------
export const TILE_COLORS: Record<string, string[]> = {
  // floor, wall, water, deep_water, tree, lava, rock, stairs, exit
  default: ['#4f7a3a', '#55504a', '#3a6ea8', '#25507e', '#2f5a2a', '#c8502a', '#7a746a', '#c8b070', '#d0d0a0'],
  cave: ['#4a4440', '#2a2624', '#2f5a80', '#1f3c58', '#3a4a30', '#c8502a', '#605850', '#c8b070', '#d0d0a0'],
  wetland: ['#4a5a3a', '#4a463c', '#3a5a5a', '#24403f', '#34502a', '#c8502a', '#6a685a', '#c8b070', '#d0d0a0'],
  desert: ['#c8a868', '#9a7a50', '#4a80a0', '#2f5a78', '#7a8a40', '#c8502a', '#a88a60', '#e0c890', '#f0e0b0'],
  coast: ['#d0c090', '#6a6a70', '#3a7ab8', '#22507e', '#4a7a3a', '#c8502a', '#8a8a88', '#c8b070', '#e8e0c0'],
  cliff: ['#7a7468', '#4a4440', '#3a6a98', '#24486e', '#4a5a38', '#c8502a', '#8a8478', '#c8b070', '#d8d0b0'],
  cavern: ['#3e3a46', '#22202a', '#2a4a78', '#1a2e50', '#3a5048', '#c8502a', '#5a5868', '#a898c8', '#c8c0e0'],
  deepsea: ['#2a4a6a', '#1a2a40', '#2a5a8a', '#163a60', '#2a6a5a', '#c8502a', '#3a4a5a', '#80b0c8', '#a0c8d8'],
  snow: ['#d8dee2', '#8a9298', '#7aa8c8', '#4a7898', '#4a6a5a', '#c8502a', '#a8b0b8', '#b0a080', '#f0f0e8'],
  permafrost: ['#b8c8d4', '#6a7a88', '#7ab0d0', '#3a6a90', '#4a6070', '#c8502a', '#90a0b0', '#a898c8', '#e0e8f0'],
  volcano: ['#5a4038', '#2e2420', '#3a5a80', '#24405c', '#4a3a2a', '#d8602a', '#6a5048', '#c8a060', '#e0c090'],
  ruins: ['#8a8070', '#4e4840', '#3a6a90', '#24486a', '#4a5a38', '#c8502a', '#7a7060', '#c8b070', '#e0d8b0'],
  necropolis: ['#4a4650', '#26242c', '#3a4a6a', '#22304a', '#3a4438', '#c8502a', '#5a5660', '#a0a0b0', '#c8c8d0'],
  sky: ['#c8d8e8', '#8898a8', '#e8f0f8', '#a0b8d0', '#7a9a6a', '#c8502a', '#a0a8b0', '#d0c080', '#f8f8f0'],
  temple: ['#d8d0b8', '#8a8070', '#6a98c0', '#3a6890', '#6a8a5a', '#c8502a', '#b0a890', '#e0c870', '#f0e8d0'],
  abyss: ['#2a2434', '#14101c', '#3a2a5a', '#1e1438', '#2a3a2a', '#c8502a', '#3a3446', '#8a70b0', '#b0a0d0'],
  timerift: ['#5a5470', '#302c40', '#4a6a90', '#2a4068', '#4a5a4a', '#c8502a', '#6a6480', '#c0a0d0', '#d8c8e0'],
  unborn: ['#e0e0e0', '#9a9aa0', '#b0c8e0', '#7890b0', '#a0b0a0', '#c8502a', '#c0c0c4', '#d0c090', '#f8f8f8'],
  // 夢界（ヒュプノスの試練）: night-blue ground, pale water, starlit floor
  rlyeh: ['#24423f', '#0f1e22', '#2e5a5a', '#173838', '#2a5048', '#c8502a', '#1c3030', '#a0e0c0', '#7ab0a8'],
  skyeye: ['#1c1830', '#08060f', '#2a2850', '#141230', '#2a2040', '#c8502a', '#120e20', '#c090f0', '#a080d0'],
  storm: ['#3a4050', '#1a1e28', '#4a5468', '#2a3040', '#384058', '#c8502a', '#20242e', '#a8e0f8', '#80c0e0'],
  dream: ['#3a3f66', '#1c1f38', '#8fa0d8', '#5a6aa8', '#4a5a88', '#c8502a', '#2a2e50', '#e0d8a0', '#c8c8f0'],
  forest: ['#3f6a30', '#4a463f', '#33648f', '#214a70', '#24481f', '#c8502a', '#6a665c', '#c8b070', '#d0d0a0'],
};

const tileCache = new Map<string, HTMLCanvasElement>();

/** 16x16 tile image with a simple deterministic texture. */
export function tileImage(tileSet: string, t: number): HTMLCanvasElement {
  const pal = TILE_COLORS[tileSet] ?? TILE_COLORS.default!;
  const key = `${tileSet}|${t}`;
  let c = tileCache.get(key);
  if (c) return c;
  c = document.createElement('canvas');
  c.width = S; c.height = S;
  const g = c.getContext('2d')!;
  const col = pal[t] ?? '#000';
  g.fillStyle = col;
  g.fillRect(0, 0, S, S);
  let seed = (t + 1) * 9973;
  const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  if (t === 0) { g.fillStyle = shade(col, 0.12); for (let i = 0; i < 10; i++) g.fillRect((rnd() * 16) | 0, (rnd() * 16) | 0, 1, 1); g.fillStyle = shade(col, -0.12); for (let i = 0; i < 8; i++) g.fillRect((rnd() * 16) | 0, (rnd() * 16) | 0, 1, 1); }
  if (t === 1 || t === 6) { g.fillStyle = shade(col, -0.3); g.fillRect(0, 15, 16, 1); g.fillRect(0, 7, 16, 1); g.fillRect(7, 0, 1, 7); g.fillRect(3, 8, 1, 7); g.fillRect(12, 8, 1, 7); g.fillStyle = shade(col, 0.15); g.fillRect(0, 0, 16, 1); }
  if (t === 2 || t === 3) { g.fillStyle = shade(col, 0.2); g.fillRect(2, 4, 4, 1); g.fillRect(9, 10, 5, 1); }
  if (t === 4) { g.fillStyle = shade(pal[0]!, 0); g.fillRect(0, 0, 16, 16); g.fillStyle = col; g.beginPath(); g.arc(8, 7, 6, 0, Math.PI * 2); g.fill(); g.fillStyle = shade(col, 0.2); g.fillRect(5, 4, 3, 2); g.fillStyle = '#5a3a20'; g.fillRect(7, 12, 2, 4); }
  if (t === 5) { g.fillStyle = shade(col, 0.3); g.fillRect(3, 3, 3, 2); g.fillRect(10, 9, 4, 2); }
  if (t === 7) { g.fillStyle = shade(col, -0.4); for (let i = 0; i < 4; i++) g.fillRect(2, 2 + i * 3, 12 - i * 2, 2); }
  if (t === 8) { g.strokeStyle = shade(col, -0.4); g.strokeRect(1.5, 1.5, 13, 13); }
  tileCache.set(key, c);
  return c;
}
