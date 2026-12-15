// Effect engine: renders every ledger effect at every stage, stays on the art-pixel grid, dedupes, caps and culls.
import { describe, expect, it, vi } from 'vitest';
import { FX_CATALOG } from '@monster/shared';
import { FxEngine } from '../src/game/fx.ts';
import { hammerPos } from '../src/game/fx.ts';

function fakeCtx() {
  const rects: [number, number, number, number][] = [];
  const colors = new Set<string>();
  const g = { fillStyle: '', fillRect(x: number, y: number, w: number, h: number) { rects.push([x, y, w, h]); colors.add(String(this.fillStyle)); } };
  return { g: g as unknown as CanvasRenderingContext2D, rects, colors };
}
const view = { cx: 0, cy: 0, px: 48, scale: 3, w: 1200, h: 800 };

describe('fx engine', () => {
  it('draws all 500 ledger effects through every stage on the pixel grid', () => {
    let clock = 1000;
    const spy = vi.spyOn(performance, 'now').mockImplementation(() => clock);
    for (const d of FX_CATALOG) {
      const e = new FxEngine();
      e.attack({ kind: 'skill', src: 'x', x: 10, y: 8, fx: 1, fy: 0, shape: { kind: 'circle', radius: 1.5 }, el: 'none', range: 2, vfx: d.id }, false);
      let drawn = 0;
      for (const f of [0.05, 0.3, 0.5, 0.7, 0.95]) {
        clock = 1000 + d.duration_ms * f;
        const c = fakeCtx();
        e.drawGround(c.g, view); e.drawAbove(c.g, view);
        drawn += c.rects.length;
        for (const [x, y, w] of c.rects) { expect(x % 3).toBe(0); expect(y % 3).toBe(0); expect(w % 3).toBe(0); } // integer art pixels, no smoothing
        expect(c.colors.size).toBeLessThanOrEqual(12); // 4–12 colours per effect (§13-3)
      }
      expect(drawn, d.id).toBeGreaterThan(0);
      clock = 1000 + d.duration_ms * 1.3 + 400;
      const c = fakeCtx();
      e.drawGround(c.g, view); e.drawAbove(c.g, view);
      expect(e.active).toBe(0); // one-shot: removed after playing
      clock = 1000;
    }
    spy.mockRestore();
  });
  it('own normal-attack and result effects draw for every combo shape', () => {
    const e = new FxEngine();
    const shapes = [{ kind: 'circle', radius: 0.7, offset: 0.7 }, { kind: 'cone', radius: 1.4, angle_deg: 100 }, { kind: 'line', length: 2.2, width: 0.9 }] as const;
    shapes.forEach((shape, k) => e.attack({ kind: 'combo', src: `p${k}`, x: 5 + k, y: 5, fx: 1, fy: 0, shape, el: 'fire', step: k, last: k === 2 }, true));
    for (const k of ['hit', 'crit', 'parry', 'dodge', 'miss'] as const) e.result(k, 8, 6);
    const c = fakeCtx();
    e.drawGround(c.g, view); e.drawAbove(c.g, view);
    expect(e.active).toBe(8);
    expect(c.rects.length).toBeGreaterThan(50);
  });
  it('dedupes the same effect at the same spot, caps active effects and skips off-screen ones', () => {
    const e = new FxEngine();
    const m = { kind: 'enemy' as const, src: 'e', x: 4, y: 4, fx: 1, fy: 0, shape: { kind: 'circle' as const, radius: 1 }, el: 'fire', ref: 'bite' };
    e.attack(m, false); e.attack(m, false);
    expect(e.active).toBe(1);
    for (let k = 0; k < 60; k++) e.attack({ ...m, x: 100 + k * 3 }, false);
    expect(e.active).toBeLessThanOrEqual(28);
    const c = fakeCtx();
    e.drawAbove(c.g, { ...view, cx: 400, cy: 400 });
    e.drawGround(c.g, { ...view, cx: 400, cy: 400 });
    expect(c.rects.length).toBe(0);
  });
});

describe('トールの雷槌（ブーメラン）', () => {
  it('flies out to the far end and comes back to the thrower on a path a little to the side', () => {
    const h = { x: 10, y: 10, ang: 0, len: 12, offset: 1.3 };
    const p0 = hammerPos(h, 0), mid = hammerPos(h, 0.5), back = hammerPos(h, 0.75), end = hammerPos(h, 1);
    expect([p0.x, p0.y]).toEqual([10, 10]);
    expect(mid.x).toBeCloseTo(22, 5);
    expect(Math.abs(back.y - 10)).toBeGreaterThan(0.5); // the outer return path
    expect(Math.hypot(end.x - 10, end.y - 10)).toBeLessThan(0.01);
  });
});

describe('トールの雷槌の描画', () => {
  it('a boomerang attack draws the hammer (iron, gold band, white-cyan core)', () => {
    const fx = new FxEngine();
    const { g, colors } = fakeCtx();
    fx.attack({ kind: 'enemy', src: 'e', x: 5, y: 5, fx: 1, fy: 0, shape: { kind: 'line', length: 12, width: 1.2 }, el: 'thunder', ref: 'thor_throw', boomerang: { ms: 1400, offset: 1.3, len: 12 } }, false);
    fx.drawAbove(g, view);
    for (const c of ['#7a8088', '#e0b040', '#e8ffff']) expect(colors.has(c)).toBe(true);
  });
});
