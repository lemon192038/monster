// Canvas world renderer: tiles (explored only), POIs, drops, enemies, players, telegraphs, floating effects.
// World layer is separate from the DOM UI layer; integer scaling with nearest-neighbor.
import { moveVector, facingFor, passable, type MoveDir, type MovementTrait, type DropSnap, type EnemySnap, type PlayerSnap, type PoiSnap, type SelfSnap, type TelegraphSnap } from '@monster/shared';
import { FxEngine } from './fx.ts';
import { S, assetImage, hasShape, shade, sprite, tileImage } from './sprites.ts';
import { settings } from '../settings.ts';
import { tr } from '../i18n/index.ts';

export interface Snap { now: number; you: SelfSnap; p: PlayerSnap[]; e: EnemySnap[]; dr: DropSnap[]; tg: TelegraphSnap[] }
interface Fx { kind: string; x: number; y: number; text: string; color: string; born: number }

const UNKNOWN = 255;
const MINI_COLS = ['#4f7a3a', '#77706a', '#3a6ea8', '#25507e', '#2f5a2a', '#c8502a', '#8a847a', '#e0c070', '#f0f0c0'];

export class Renderer {
  ctx: CanvasRenderingContext2D;
  w = 0; h = 0; scale = 3; dpr = 1;
  mapW = 0; mapH = 0; tiles = new Uint8Array(0); tileSet = 'default';
  pois: PoiSnap[] = [];
  snaps: Snap[] = [];
  offset = 0; // serverNow - performance.now()
  fx: Fx[] = [];
  /** pixel-art attack effects (display only) */
  fxe = new FxEngine();
  selfLook = { shape: 'blob', color: '#888' };
  cam = { x: 0, y: 0 };
  lastSelf: SelfSnap | null = null;
  period = 'day';
  weather: string | null = null;
  /** Own character is predicted locally from the stick (§394: the server still decides the position; this is display only). */
  moveDir: MoveDir | null = null;
  private moveVec: { x: number; y: number } | null = null;
  setMove(d: MoveDir | null, a?: number) { this.moveDir = d; this.moveVec = moveVector(d, a); }
  rtt = 0;
  traits: MovementTrait[] = ['ground'];
  private pred: { x: number; y: number } | null = null;
  private speedEst = 4; // tiles per second, learned from the server's movement of this character
  private srvVel = { x: 0, y: 0 };
  private lastFrameAt = 0;

  constructor(public canvas: HTMLCanvasElement, public minimap: HTMLCanvasElement) {
    this.ctx = canvas.getContext('2d', { alpha: false })!;
    this.resize();
  }

  resize() {
    // pixel art does not need the device's full resolution: drawing at 1x and letting CSS scale the canvas up
    // (image-rendering: pixelated) keeps the pixels sharp and cuts the fill work about 4x on retina iPads
    this.dpr = 1;
    this.w = this.canvas.clientWidth;
    this.h = this.canvas.clientHeight;
    this.canvas.width = Math.round(this.w * this.dpr);
    this.canvas.height = Math.round(this.h * this.dpr);
    // integer scale so that roughly 22 tiles fit horizontally (game logic never depends on screen size)
    const target = Math.max(this.w, this.h) * this.dpr / (22 * S);
    this.scale = Math.max(2, Math.round(target));
    this.ctx.imageSmoothingEnabled = false;
  }

  setMap(w: number, h: number, b64: string, tileSet: string) {
    this.mapW = w; this.mapH = h; this.tileSet = tileSet;
    const bin = atob(b64);
    this.tiles = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) this.tiles[i] = bin.charCodeAt(i);
    this.snaps = [];
    this.pred = null;
    this.drawMinimapFull();
    this.buildLayer();
  }

  setTiles(list: [number, number][]) {
    for (const [i, t] of list) this.tiles[i] = t;
    // only the revealed tiles change: patch the cached layers instead of rebuilding them
    const mg = this.mini?.getContext('2d'), lg = this.layer?.getContext('2d');
    for (const [i] of list) {
      const x = i % this.mapW, y = Math.floor(i / this.mapW), t = this.tiles[i]!;
      if (mg) { mg.fillStyle = t === UNKNOWN ? '#000000' : MINI_COLS[t] ?? '#000000'; mg.fillRect(x, y, 1, 1); }
      if (lg) { if (t === UNKNOWN) { lg.fillStyle = '#000'; lg.fillRect(x * S, y * S, S, S); } else lg.drawImage(tileImage(this.tileSet, t), x * S, y * S); }
    }
    if (!mg) this.drawMinimapFull();
  }

  /** the whole map at 1 art pixel per pixel; the frame copies the visible part in one draw */
  private layer: HTMLCanvasElement | null = null;
  private buildLayer() {
    const c = this.layer ?? document.createElement('canvas');
    this.layer = c;
    c.width = this.mapW * S; c.height = this.mapH * S;
    const g = c.getContext('2d')!;
    g.fillStyle = '#000';
    g.fillRect(0, 0, c.width, c.height);
    for (let y = 0; y < this.mapH; y++) for (let x = 0; x < this.mapW; x++) {
      const t = this.tiles[y * this.mapW + x]!;
      if (t !== UNKNOWN) g.drawImage(tileImage(this.tileSet, t), x * S, y * S);
    }
  }

  pushSnap(s: Snap) {
    const est = s.now - performance.now();
    this.offset = this.snaps.length === 0 ? est : this.offset * 0.9 + est * 0.1;
    const prev = this.snaps[this.snaps.length - 1];
    this.snaps.push(s);
    if (this.snaps.length > 30) this.snaps.shift();
    this.lastSelf = s.you;
    if (prev) {
      const dt = (s.now - prev.now) / 1000;
      if (dt > 0.02 && dt < 0.5) {
        const vx = (s.you.x - prev.you.x) / dt, vy = (s.you.y - prev.you.y) / dt;
        const v = Math.hypot(vx, vy);
        // smoothed: one uneven snapshot interval must not throw the predicted position around (fast characters
        // multiply the noise by the look-ahead below, which showed as stutter)
        this.srvVel = v < 15 ? { x: this.srvVel.x * 0.5 + vx * 0.5, y: this.srvVel.y * 0.5 + vy * 0.5 } : { x: 0, y: 0 };
        // walking speed only (not dashes, not blocked steps): straight movement along one axis
        if (v > 0.5 && v < 12) this.speedEst = this.speedEst * 0.8 + v * 0.2;
      }
    }
    if (!this.pred || Math.hypot(this.pred.x - s.you.x, this.pred.y - s.you.y) > 4) this.pred = { x: s.you.x, y: s.you.y };
  }

  addFx(kind: string, x: number, y: number, value?: number, text?: string) {
    const color = kind === 'crit' ? '#ffd060' : kind === 'heal' ? '#70e090' : kind === 'parry' ? '#a0d8ff' : kind === 'miss' || kind === 'dodge' ? '#c0c0c0' : kind === 'levelup' || kind === 'evolve' ? '#ffe080' : '#ffffff';
    const label = text ?? (value !== undefined ? String(value) : kind === 'parry' ? 'パリィ' : kind === 'miss' ? 'ミス' : kind === 'dodge' ? '回避' : kind === 'levelup' ? 'レベルアップ' : kind === 'evolve' ? '進化' : '');
    if (label) this.fx.push({ kind, x, y, text: label, color, born: performance.now() });
  }

  /** Interpolated state at render time (snapshot interval ~ 2 ticks; delay one interval for smoothness). */
  private interp(): Snap | null {
    const n = this.snaps.length;
    if (n === 0) return null;
    if (n === 1) return this.snaps[0]!;
    const interval = Math.max(30, this.snaps[n - 1]!.now - this.snaps[n - 2]!.now);
    const t = performance.now() + this.offset - interval * 1.2;
    let a = this.snaps[0]!, b = this.snaps[n - 1]!;
    for (let i = n - 1; i > 0; i--) if (this.snaps[i - 1]!.now <= t) { a = this.snaps[i - 1]!; b = this.snaps[i]!; break; }
    const k = b.now === a.now ? 1 : Math.max(0, Math.min(1, (t - a.now) / (b.now - a.now)));
    const lerp = <T extends { id: string; x: number; y: number }>(la: T[], lb: T[]) => {
      const m = new Map(la.map((e) => [e.id, e]));
      return lb.map((e) => { const p = m.get(e.id); return p && Math.hypot(p.x - e.x, p.y - e.y) < 3 ? { ...e, x: p.x + (e.x - p.x) * k, y: p.y + (e.y - p.y) * k } : e; });
    };
    const you = Math.hypot(a.you.x - b.you.x, a.you.y - b.you.y) < 3 ? { ...b.you, x: a.you.x + (b.you.x - a.you.x) * k, y: a.you.y + (b.you.y - a.you.y) * k } : b.you;
    return { now: t, you, p: lerp(a.p, b.p), e: lerp(a.e, b.e), dr: b.dr, tg: b.tg };
  }

  /** Advance the locally predicted position and pull it toward where the server will have this character. */
  private predictSelf(st: Snap): void {
    const now = performance.now();
    const dt = Math.min(0.1, this.lastFrameAt ? (now - this.lastFrameAt) / 1000 : 0);
    this.lastFrameAt = now;
    const srv = this.lastSelf;
    if (!srv || !this.pred) return;
    const P = this.pred;
    const serverNow = now + this.offset;
    const stuck = srv.dead || srv.statuses.includes('freeze') || srv.statuses.includes('petrify') || serverNow < srv.cast_until;
    if (this.moveVec && !stuck && dt > 0) {
      const d = this.moveVec;
      const nx = P.x + d.x * this.speedEst * dt, ny = P.y + d.y * this.speedEst * dt;
      if (this.open(nx, ny)) { P.x = nx; P.y = ny; } else if (this.open(nx, P.y)) P.x = nx; else if (this.open(P.x, ny)) P.y = ny;
    }
    // water flow (クトゥルフの試練) carries the character on the server too
    const fl = srv.rlyeh?.flow;
    if (fl && (fl.x || fl.y) && !srv.dead && dt > 0) {
      const nx = P.x + fl.x * dt, ny = P.y + fl.y * dt;
      if (this.open(nx, ny)) { P.x = nx; P.y = ny; }
    }
    // the server position is about half a round trip plus a tick old: aim at where it will be now
    const lead = Math.min(0.35, this.rtt / 2000 + 0.05);
    const tx = srv.x + this.srvVel.x * lead, ty = srv.y + this.srvVel.y * lead;
    const ex = tx - P.x, ey = ty - P.y, err = Math.hypot(ex, ey);
    // while walking, a small gap is left to the prediction (it is the same movement, only measured at another time)
    if (err > 3) { P.x = tx; P.y = ty; } else if (dt > 0 && !(this.moveDir && err < 0.3)) {
      const k = Math.min(1, dt * (this.moveDir ? 4 : 10) * (err > 1 ? 2 : 1));
      P.x += ex * k; P.y += ey * k;
    }
    st.you = { ...st.you, x: P.x, y: P.y, dir: this.moveDir && !stuck ? facingFor(this.moveDir, srv.dir) : srv.dir };
  }

  private telegraphs(st: Snap, sx: (v: number) => number, sy: (v: number) => number, px: number, outlineOnly: boolean) {
    const g = this.ctx;
    for (const tg of st.tg) {
      const prog = Math.max(0, Math.min(1, (st.now - tg.start) / Math.max(1, tg.hit_at - tg.start)));
      g.save();
      g.translate(sx(tg.x), sy(tg.y));
      const ang = Math.atan2(tg.fy, tg.fx);
      g.rotate(ang);
      g.fillStyle = tg.dodgeable ? 'rgba(230,90,60,0.22)' : 'rgba(200,60,200,0.25)';
      g.strokeStyle = tg.dodgeable ? 'rgba(255,120,80,0.9)' : 'rgba(230,100,230,0.9)';
      g.lineWidth = Math.max(1, this.scale / 2);
      const sh = tg.shape;
      g.beginPath();
      if (sh.kind === 'circle') g.arc((sh.offset ?? 0) * px, 0, sh.radius * px, 0, Math.PI * 2);
      else if (sh.kind === 'cone') { g.moveTo(0, 0); g.arc(0, 0, sh.radius * px, (-sh.angle_deg / 2) * Math.PI / 180, (sh.angle_deg / 2) * Math.PI / 180); g.closePath(); }
      else g.rect(0, (-sh.width / 2) * px, sh.length * px, sh.width * px);
      if (!outlineOnly) g.fill();
      g.stroke();
      if (outlineOnly) { g.restore(); continue; }
      g.globalAlpha = 0.35;
      g.beginPath();
      if (sh.kind === 'circle') g.arc((sh.offset ?? 0) * px, 0, sh.radius * px * prog, 0, Math.PI * 2);
      else if (sh.kind === 'cone') { g.moveTo(0, 0); g.arc(0, 0, sh.radius * px * prog, (-sh.angle_deg / 2) * Math.PI / 180, (sh.angle_deg / 2) * Math.PI / 180); g.closePath(); }
      else g.rect(0, (-sh.width / 2) * px, sh.length * px * prog, sh.width * px);
      g.fill();
      g.restore();
    }
  }

  /** 触腕の封鎖線 (hatched walls) and safe spots: real ones are closed rings, fakes have a crack (資料22 §7-4, §7-5) */
  private rlyehLayer(st: Snap, sx: (v: number) => number, sy: (v: number) => number, px: number) {
    const rl = st.you.rlyeh;
    if (!rl) return;
    const g = this.ctx;
    g.save();
    for (const b of rl.barriers) {
      g.strokeStyle = '#1e3a34';
      g.lineWidth = b.w * px;
      g.lineCap = 'butt';
      g.beginPath(); g.moveTo(sx(b.x0), sy(b.y0)); g.lineTo(sx(b.x1), sy(b.y1)); g.stroke();
      g.strokeStyle = '#a0e0c0';
      g.lineWidth = Math.max(1, this.scale / 2);
      g.setLineDash([px * 0.3, px * 0.3]);
      g.beginPath(); g.moveTo(sx(b.x0), sy(b.y0)); g.lineTo(sx(b.x1), sy(b.y1)); g.stroke();
      g.setLineDash([]);
    }
    // 無数の手の庭: watch ranges after the observation tower (solid = watching now, dashed = resting)
    for (const w of rl.watch ?? []) {
      g.lineWidth = Math.max(2, this.scale);
      g.strokeStyle = w.on ? '#c070e0' : '#6a5080';
      g.setLineDash(w.on ? [] : [px * 0.3, px * 0.3]);
      g.beginPath(); g.arc(sx(w.x), sy(w.y), w.r * px, 0, Math.PI * 2); g.stroke();
      g.setLineDash([]);
    }
    for (const z of rl.safe) {
      const X = sx(z.x), Y = sy(z.y), R = z.r * px;
      g.lineWidth = Math.max(2, this.scale);
      g.strokeStyle = '#e8f4f0';
      g.fillStyle = 'rgba(120,200,180,0.18)';
      g.beginPath();
      if (z.fake) g.arc(X, Y, R, 0.35, Math.PI * 2 - 0.35); // broken ring
      else g.arc(X, Y, R, 0, Math.PI * 2); // closed ring
      if (!z.fake) g.fill();
      g.stroke();
      if (z.fake) { g.beginPath(); g.moveTo(X + R * 0.2, Y - R * 0.6); g.lineTo(X - R * 0.1, Y); g.lineTo(X + R * 0.15, Y + R * 0.5); g.stroke(); } // thin crack
    }
    g.restore();
  }

  /** only the real god pushes the water outward: expanding rings under it */
  private ripple(X: number, Y: number, px: number) {
    const g = this.ctx;
    const t = (performance.now() % 1500) / 1500;
    g.save();
    g.strokeStyle = 'rgba(200,240,230,0.7)';
    g.lineWidth = Math.max(1, this.scale / 2);
    for (const k of [0, 0.5]) {
      const f = (t + k) % 1;
      g.globalAlpha = 1 - f;
      g.beginPath(); g.ellipse(X, Y + px * 0.3, px * (0.6 + f * 1.6), px * (0.25 + f * 0.6), 0, 0, Math.PI * 2); g.stroke();
    }
    g.restore();
  }

  /** Client-side collision for prediction only (unknown tiles are treated as open; the server corrects). */
  private open(x: number, y: number): boolean {
    const r = 0.3;
    for (const [ox, oy] of [[0, 0], [r, r], [-r, r], [r, -r], [-r, -r]] as const) {
      const tx = Math.floor(x + ox), ty = Math.floor(y + oy);
      if (tx < 0 || ty < 0 || tx >= this.mapW || ty >= this.mapH) return false;
      const t = this.tiles[ty * this.mapW + tx]!;
      if (t !== UNKNOWN && !passable(t, this.traits)) return false;
    }
    return true;
  }

  frame(): Snap | null {
    const g = this.ctx;
    const st = this.interp();
    if (st) {
      this.predictSelf(st);
      // attacks follow the drawn body of their attacker (owner fix 2026-12-16)
      const pos = new Map<string, { x: number; y: number }>();
      for (const q of st.p) pos.set(q.id, q);
      for (const q of st.e) pos.set(q.id, q);
      pos.set(st.you.id, st.you);
      this.fxe.anchor = (id) => pos.get(id) ?? null;
    }
    g.setTransform(1, 0, 0, 1, 0, 0);
    g.fillStyle = '#000';
    g.fillRect(0, 0, this.canvas.width, this.canvas.height);
    if (!st) return null;
    const px = S * this.scale;
    const viewW = this.canvas.width / px, viewH = this.canvas.height / px;
    // camera follows the player; never shows outside the map when the map is larger than the view
    let cx = st.you.x - viewW / 2, cy = st.you.y - viewH / 2;
    cx = this.mapW > viewW ? Math.max(0, Math.min(this.mapW - viewW, cx)) : (this.mapW - viewW) / 2;
    cy = this.mapH > viewH ? Math.max(0, Math.min(this.mapH - viewH, cy)) : (this.mapH - viewH) / 2;
    const shake = this.fxe.shake(performance.now());
    cx += shake.x / S; cy += shake.y / S;
    // SAN値による認識異常（資料22 SAN）: kept small so the field stays readable
    const sanFx = st.you.rlyeh?.san?.effect ?? 0, tNow = performance.now() / 1000;
    if (sanFx >= 1) { cx += Math.sin(tNow * 1.7) * 0.06; cy += Math.cos(tNow * 1.3) * 0.04; }
    this.cam = { x: cx, y: cy };
    const sx = (wx: number) => Math.round((wx - cx) * px);
    const sy = (wy: number) => Math.round((wy - cy) * px);
    // tiles
    const x0 = Math.max(0, Math.floor(cx)), y0 = Math.max(0, Math.floor(cy));
    const x1 = Math.min(this.mapW - 1, Math.ceil(cx + viewW)), y1 = Math.min(this.mapH - 1, Math.ceil(cy + viewH));
    if (this.layer && x1 >= x0 && y1 >= y0) {
      // one copy of the visible tiles from the cached map layer (whole tiles, so every pixel lands on the grid)
      g.drawImage(this.layer, x0 * S, y0 * S, (x1 - x0 + 1) * S, (y1 - y0 + 1) * S, sx(x0), sy(y0), (x1 - x0 + 1) * px, (y1 - y0 + 1) * px);
    }
    // POIs (labels, never on unexplored tiles: the server only sends explored ones)
    g.font = `${Math.max(11, 4 * this.scale)}px sans-serif`;
    g.textAlign = 'center';
    for (const p of this.pois) {
      const X = sx(p.x), Y = sy(p.y);
      g.strokeStyle = p.kind === 'boss' ? '#d86a6a' : p.kind === 'base' ? '#6cbf7a' : '#d8d8d8';
      g.lineWidth = Math.max(1, this.scale / 2);
      if (p.kind === 'treasure' || p.kind === 'hidden') {
        g.fillStyle = p.opened ? '#5a4a3a' : '#a07838';
        g.fillRect(X + px * 0.2, Y + px * 0.35, px * 0.6, px * 0.45);
        g.strokeRect(X + px * 0.2, Y + px * 0.35, px * 0.6, px * 0.45);
      } else if (p.kind === 'exchange') {
        // 核交換所の店主: a small robed figure behind a counter
        g.fillStyle = '#7a5a3a'; g.fillRect(X + px * 0.05, Y + px * 0.62, px * 0.9, px * 0.3);
        g.fillStyle = '#4a6a9a'; g.fillRect(X + px * 0.3, Y + px * 0.3, px * 0.4, px * 0.36);
        g.fillStyle = '#e0c4a0'; g.fillRect(X + px * 0.36, Y + px * 0.08, px * 0.28, px * 0.24);
        g.fillStyle = '#9adbe8'; g.fillRect(X + px * 0.42, Y + px * 0.68, px * 0.16, px * 0.14);
      } else if (p.kind !== 'boss') {
        g.strokeRect(X + 1, Y + 1, px - 2, px - 2);
      }
      this.label(tr(p.label), X + px / 2, Y - 2, '#e6e8ec');
    }
    // telegraphs (attack previews) drawn under units, clearly red/orange and fill as the hit approaches
    this.telegraphs(st, sx, sy, px, false);
    this.rlyehLayer(st, sx, sy, px);
    const view = { cx, cy, px, scale: this.scale, w: this.canvas.width, h: this.canvas.height };
    this.fxe.drawGround(g, view);
    // drops
    for (const d of st.dr) {
      const X = sx(d.x), Y = sy(d.y);
      g.fillStyle = '#e8d890';
      g.fillRect(X - px * 0.15, Y - px * 0.15, px * 0.3, px * 0.3);
      g.strokeStyle = '#403820';
      g.strokeRect(X - px * 0.15, Y - px * 0.15, px * 0.3, px * 0.3);
    }
    const frame = Math.floor(performance.now() / 400) % 2;
    // enemies
    for (const e of st.e) if (e.ripple) this.ripple(sx(e.x), sy(e.y), px);
    if (sanFx >= 2) for (const e of st.e) { // 幻影: drawn only on this screen, faint and offset
      const k = (e.id.length * 7) % 5;
      this.ctx.globalAlpha = 0.18;
      this.unit(e.x + Math.sin(tNow * 0.8 + k) * 1.6, e.y + Math.cos(tNow * 0.6 + k) * 1.2, e.look.shape, e.look.color, e.dir, frame, e.look.size, sx, sy, px, '', -1, '#c8a050', false);
      this.ctx.globalAlpha = 1;
    }
    for (const e0 of st.e) {
      const e = sanFx >= 3 ? { ...e0, x: e0.x + Math.sin(tNow * 3.1 + e0.x) * 0.25, y: e0.y + Math.cos(tNow * 2.7 + e0.y) * 0.25 } : e0;
      if (e.faint) this.ctx.globalAlpha = 0.4; this.unit(e.x, e.y, e.look.shape, e.look.color, e.dir, frame, e.look.size, sx, sy, px, e.name ? `${tr(e.name)} Lv.${e.level}` : `Lv.${e.level}`, e.hp_pct, e.boss ? '#d86a6a' : '#c8a050', e.state === 'windup', false, e.id); this.ctx.globalAlpha = 1;
    }
    // other players (nameplates only nearby: the server omits names otherwise)
    for (const p of st.p) {
      this.unit(p.x, p.y, p.look.shape, p.look.color, p.dir, frame, p.look.size, sx, sy, px, settings.showNames ? (p.name ?? '') : '', p.hp_pct, p.party ? '#6cbf7a' : '#6aa7d8', false, p.dead, p.id, !!p.chg);
      if (p.pvp && !p.dead) { g.fillStyle = '#d86a6a'; g.fillRect(sx(p.x) - 2, sy(p.y) - px * 0.9, 4, 4); }
    }
    // self
    const you = st.you;
    const blink = you.iframes_until > st.now && Math.floor(performance.now() / 60) % 2 === 0;
    if (!blink) this.unit(you.x, you.y, this.selfLook.shape, this.selfLook.color, you.dir, frame, 0.4, sx, sy, px, '', -1, '#fff', false, you.dead, you.id, you.charge_since !== undefined);
    if (you.charge_since !== undefined && !you.dead) { // 資料18 charge: the ring fills toward the next level; levels keep rising while held
      const lv = you.charge_level ?? 0, f = you.charge_frac ?? 0;
      const ring = (r: number, frac: number, color: string) => {
        g.strokeStyle = '#1c1f26'; g.lineWidth = Math.max(3, px * 0.12); g.beginPath(); g.arc(sx(you.x), sy(you.y), r, 0, Math.PI * 2); g.stroke();
        g.strokeStyle = color; g.lineWidth = Math.max(2, px * 0.08); g.beginPath(); g.arc(sx(you.x), sy(you.y), r, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * frac); g.stroke();
      };
      ring(px * 0.7, f, lv >= 2 ? '#ffd060' : lv >= 1 ? '#ffb040' : '#e8e8e8');
      if (lv >= 1) {
        g.font = `${Math.max(11, Math.round(px * 0.32))}px sans-serif`; g.textAlign = 'center';
        g.fillStyle = '#1c1f26'; g.fillText(`溜め ${lv}`, sx(you.x) + 1, sy(you.y) - px * 0.85 + 1);
        g.fillStyle = '#ffffff'; g.fillText(`溜め ${lv}`, sx(you.x), sy(you.y) - px * 0.85);
      }
    }
    // attack effects above units; attack previews are outlined again on top so effects never hide them (§103)
    this.fxe.drawAbove(g, view);
    this.telegraphs(st, sx, sy, px, true);
    // effects
    const now = performance.now();
    this.fx = this.fx.filter((f) => now - f.born < 900);
    for (const f of this.fx) {
      const age = (now - f.born) / 900;
      g.globalAlpha = 1 - age;
      this.label(tr(f.text), sx(f.x), sy(f.y) - px * (0.8 + age), f.color, true);
      g.globalAlpha = 1;
    }
    // day/night tint (subtle; never hides telegraphs because they are drawn with strong outlines)
    if (this.period === 'night' || this.period === 'evening' || this.period === 'dawn') {
      g.fillStyle = this.period === 'night' ? 'rgba(10,20,50,0.28)' : 'rgba(60,30,40,0.12)';
      g.fillRect(0, 0, this.canvas.width, this.canvas.height);
    }
    this.drawMinimapView(you);
    return st;
  }

  private walk = new Map<string, { x: number; y: number; until: number }>();

  private unit(x: number, y: number, shape: string, color: string, dir: any, frame: number, size: number, sx: (n: number) => number, sy: (n: number) => number, px: number, name: string, hp: number, nameColor: string, windup: boolean, dead = false, id = '', charging = false) {
    const g = this.ctx;
    const scale = Math.max(0.6, Math.min(3, size / 0.4));
    const w = px * scale;
    const X = sx(x) - w / 2, Y = sy(y) - w * 0.65;
    // attack pose: the body winds up, lunges and stretches with its attack, facing where it strikes
    const pose = id && !dead ? this.fxe.pose(id) : null;
    if (pose) dir = pose.dir;
    // walk cycle only while the unit is actually moving (standing units do not bob)
    if (id) {
      const now = performance.now(), m = this.walk.get(id);
      if (!m) this.walk.set(id, { x, y, until: 0 });
      else { if (Math.hypot(x - m.x, y - m.y) > 0.004) m.until = now + 160; m.x = x; m.y = y; }
      frame = (this.walk.get(id)!.until > now) ? 1 + (Math.floor(now / 170) % 2) : 0;
      if (this.walk.size > 600) this.walk.clear();
    }
    const pw = w * (pose?.sx ?? 1), ph = w * (pose?.sy ?? 1);
    const PX = X + (w - pw) / 2 + (pose ? pose.dx * px : 0), PY = Y + (w - ph) + (pose ? pose.dy * px : 0);
    g.fillStyle = 'rgba(0,0,0,0.25)';
    g.beginPath(); g.ellipse(sx(x), sy(y) + w * 0.3, w * 0.35, w * 0.12, 0, 0, Math.PI * 2); g.fill();
    if (dead) g.globalAlpha = 0.4;
    if (shape.startsWith('asset:')) {
      const img = assetImage(shape.slice(6));
      if (img) g.drawImage(img, PX, PY, pw, ph); else g.drawImage(sprite('blob', color, dir, frame), PX, PY, pw, ph);
    } else g.drawImage(sprite(hasShape(shape) ? shape : 'blob', color, dir, frame, !!pose?.armed, pose?.stage ?? 0, charging && shape.startsWith('skyeye') ? Math.floor(performance.now() / 45) % 16 : -1), PX, PY, pw, ph);
    g.globalAlpha = 1;
    if (windup) { g.strokeStyle = '#ff7050'; g.lineWidth = Math.max(1, this.scale / 2); g.strokeRect(X, Y, w, w); }
    if (hp >= 0) {
      g.fillStyle = '#000';
      g.fillRect(X, Y - 5, w, 4);
      g.fillStyle = hp > 0.5 ? '#6cbf7a' : hp > 0.25 ? '#d8b25a' : '#d86a6a';
      g.fillRect(X, Y - 5, w * Math.max(0, Math.min(1, hp)), 4);
    }
    if (name) this.label(name, sx(x), Y - 8, nameColor);
  }

  private label(text: string, x: number, y: number, color: string, bold = false) {
    const g = this.ctx;
    g.font = `${bold ? 'bold ' : ''}${Math.round(11 * this.dpr)}px sans-serif`;
    g.textAlign = 'center';
    g.lineWidth = 3;
    g.strokeStyle = 'rgba(0,0,0,0.8)';
    g.strokeText(text, x, y);
    g.fillStyle = color;
    g.fillText(text, x, y);
  }

  // ---------- minimap: explored tiles only, unexplored stays black ----------
  private mini: HTMLCanvasElement | null = null;
  private drawMinimapFull() {
    if (!this.mapW) return;
    const c = this.mini ?? document.createElement('canvas');
    this.mini = c;
    c.width = this.mapW; c.height = this.mapH;
    const g = c.getContext('2d')!;
    const img = g.createImageData(this.mapW, this.mapH);
    const cols = MINI_COLS;
    for (let i = 0; i < this.tiles.length; i++) {
      const t = this.tiles[i]!;
      const hex = t === UNKNOWN ? '#000000' : cols[t] ?? '#000000';
      const n = parseInt(hex.slice(1), 16);
      img.data[i * 4] = (n >> 16) & 255; img.data[i * 4 + 1] = (n >> 8) & 255; img.data[i * 4 + 2] = n & 255; img.data[i * 4 + 3] = 255;
    }
    g.putImageData(img, 0, 0);
  }

  private drawMinimapView(you: SelfSnap) {
    const m = this.minimap;
    if (!this.mini || !settings.showMinimap) return;
    const W = m.clientWidth * this.dpr, H = m.clientHeight * this.dpr;
    if (m.width !== W) { m.width = W; m.height = H; }
    const g = m.getContext('2d')!;
    g.imageSmoothingEnabled = false;
    g.fillStyle = '#000';
    g.fillRect(0, 0, W, H);
    const span = 48; // tiles shown around the player
    const k = W / span;
    const ox = you.x - span / 2, oy = you.y - span / 2;
    g.drawImage(this.mini, ox, oy, span, span, 0, 0, W, H);
    for (const p of this.pois) {
      g.fillStyle = p.kind === 'base' ? '#6cbf7a' : p.kind === 'boss' ? '#d86a6a' : '#e6e8ec';
      g.fillRect((p.x - ox) * k - 2, (p.y - oy) * k - 2, 4, 4);
    }
    g.fillStyle = '#ffffff';
    g.fillRect(W / 2 - 3, H / 2 - 3, 6, 6);
  }

  /** Full explored map for the map screen. */
  drawFullMap(c: HTMLCanvasElement, you: { x: number; y: number } | null) {
    if (!this.mini) return;
    const scale = Math.max(1, Math.floor(Math.min(c.clientWidth / this.mapW, c.clientHeight / this.mapH) * this.dpr));
    c.width = this.mapW * scale; c.height = this.mapH * scale;
    const g = c.getContext('2d')!;
    g.imageSmoothingEnabled = false;
    g.drawImage(this.mini, 0, 0, c.width, c.height);
    g.font = `${Math.max(10, scale * 4)}px sans-serif`;
    for (const p of this.pois) {
      g.fillStyle = p.kind === 'base' ? '#6cbf7a' : p.kind === 'boss' ? '#d86a6a' : '#e6e8ec';
      g.fillRect(p.x * scale, p.y * scale, scale * 2, scale * 2);
      g.fillText(p.label, p.x * scale + scale * 3, p.y * scale + scale * 2);
    }
    if (you) { g.fillStyle = '#ffffff'; g.fillRect(you.x * scale - scale, you.y * scale - scale, scale * 3, scale * 3); }
  }

  toWorld(clientX: number, clientY: number) {
    const px = S * this.scale / this.dpr;
    return { x: this.cam.x + clientX / px, y: this.cam.y + clientY / px };
  }
}

export { shade };
