import { describe, expect, it } from 'vitest';
import { buildAtlas, findRoute, regionLayout, isActive } from '../src/index.ts';
import { bundle } from './helpers.ts';

// World map: only visited regions; routes between them; unknown exits counted but never named.
const content = bundle();
const active = [...content.region.values()].filter((r) => isActive(content, 'region', r.region_id));

describe('world map (atlas)', () => {
  it('places every active region on its own grid cell, the same way every time', () => {
    const a = regionLayout(content), b = regionLayout(content);
    expect(a.size).toBe(active.length);
    const cells = new Set([...a.values()].map((p) => `${p.gx},${p.gy}`));
    expect(cells.size).toBe(active.length);
    for (const [id, p] of a) expect(b.get(id)).toEqual(p);
  });

  it('contains only visited regions; exits to other regions are counted, not named', () => {
    const at = buildAtlas(content, ['grassland', 'forest'], 'grassland');
    expect(at.nodes.map((n) => n.region_id).sort()).toEqual(['forest', 'grassland']);
    for (const e of at.edges) { expect(['grassland', 'forest']).toContain(e.from); expect(['grassland', 'forest']).toContain(e.to); }
    const json = JSON.stringify(at);
    for (const r of active) if (!['grassland', 'forest'].includes(r.region_id)) { expect(json).not.toContain(r.region_id); expect(json).not.toContain(`"${r.name}"`); }
    expect(at.nodes.find((n) => n.region_id === 'grassland')!.unknown_exits).toBeGreaterThan(0);
    expect(at.current).toBe('grassland');
    expect(buildAtlas(content, ['grassland'], 'region_unborn').current).toBeNull();
  });

  it('finds the route with the fewest regions and names the regions on the way', () => {
    const all = active.map((r) => r.region_id);
    const at = buildAtlas(content, all, 'grassland');
    // every active region is reachable from the start region once all are visited
    for (const id of all) expect(findRoute(at, 'grassland', id), id).not.toBeNull();
    const direct = findRoute(at, 'grassland', 'region_wetland')!;
    expect(direct.map((e) => e.to)).toEqual(['region_wetland']);
    const far = findRoute(at, 'grassland', 'region_snowfield')!;
    expect(far.length).toBeGreaterThan(1);
    expect(far[0]!.from).toBe('grassland');
    expect(far.at(-1)!.to).toBe('region_snowfield');
    for (let i = 1; i < far.length; i++) expect(far[i]!.from).toBe(far[i - 1]!.to);
    // no shorter route exists (breadth-first check)
    const hops = new Map([['grassland', 0]]); const q = ['grassland'];
    while (q.length) { const c = q.shift()!; for (const e of at.edges) if (e.from === c && !hops.has(e.to)) { hops.set(e.to, hops.get(c)! + 1); q.push(e.to); } }
    expect(far.length).toBe(hops.get('region_snowfield'));
    expect(findRoute(at, 'grassland', 'grassland')).toEqual([]);
  });

  it('only uses roads between visited regions', () => {
    const at = buildAtlas(content, ['grassland', 'region_snowfield'], 'grassland');
    expect(findRoute(at, 'grassland', 'region_snowfield')).toBeNull();
  });
});
