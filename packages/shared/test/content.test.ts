import { describe, expect, it } from 'vitest';
import { validateContent, generateMap, reachableFrom, passable, TILE, exploreAround, newExplored, maskTiles, UNKNOWN_TILE } from '../src/index.ts';
import { starterRecords, candidateRecords, bundle } from './helpers.ts';

describe('content validation', () => {
  it('starter set validates cleanly when published together', () => {
    const recs = starterRecords();
    const rep = validateContent(recs, {}, new Set(recs.map((r) => `${r.kind}:${r.id}`)));
    expect(rep.errors).toEqual([]);
  });
  it('360 species candidates are drafts and fail validation if someone tries to publish them', () => {
    const cands = candidateRecords().filter((r) => r.kind === 'species');
    expect(cands).toHaveLength(360);
    expect(cands.every((r) => r.status === 'draft')).toBe(true);
    const one = cands.find((r) => r.id !== 'primordial_life')!;
    const rep = validateContent([one], {}, new Set([`species:${one.id}`]));
    expect(rep.ok).toBe(false);
  });
  it('detects broken references, duplicate ids, cycles and bad conditions', () => {
    const recs = starterRecords().map((r) => ({ ...r, status: 'published' as const }));
    const cyc = { kind: 'evolution' as const, id: 'evo_cycle', status: 'published' as const, version: 1, data: { evolution_id: 'evo_cycle', from_species_id: 'slime_03', to_species_id: 'primordial_life', condition_group: { condition_group_id: 'g', condition_mode: 'AND', conditions: [], custom_predicate_id: 'eval_js' } } };
    const broken = { kind: 'enemy' as const, id: 'enemy_small_slime', status: 'published' as const, version: 1, data: { ...(recs.find((r) => r.id === 'enemy_small_slime')!.data as object), species_id: 'missing' } };
    const rep = validateContent([...recs, cyc, broken]);
    const msgs = rep.errors.map((e) => e.message).join('\n');
    expect(msgs).toMatch(/循環/);
    expect(msgs).toMatch(/IDが重複/);
    expect(msgs).toMatch(/未登録の述語/);
  });
  it('published records cannot reference drafts', () => {
    const recs = starterRecords().map((r) => ({ ...r, status: r.kind === 'item' ? ('draft' as const) : ('published' as const) }));
    const rep = validateContent(recs);
    expect(rep.errors.some((e) => e.kind === 'enemy' && e.path === 'drops')).toBe(true);
  });
  it('unlicensed assets are rejected', () => {
    const recs = starterRecords().map((r) => ({ ...r, status: 'published' as const }));
    const sp = recs.find((r) => r.id === 'primordial_life')!;
    (sp.data as { asset_set_id: string }).asset_set_id = 'sprite_unknown';
    expect(validateContent(recs).errors.some((e) => /アセット/.test(e.message))).toBe(true);
    expect(validateContent(recs, { assetIds: new Set(['sprite_unknown']) }).errors.some((e) => /アセット/.test(e.message))).toBe(false);
  });
});

describe('map generation', () => {
  it('all key points are reachable on foot, deterministic for the same seed', () => {
    const r = bundle().region.get('grassland')!;
    const spec = { width: r.width, height: r.height, seed: r.seed, generator: r.generator, landmarks: r.landmarks, keyPoints: [...r.entrances, ...r.exits, ...r.boss_points, ...r.dungeon_entrances, ...r.bases], clearPoints: [...r.treasure_points, ...r.hidden_points], exitTiles: r.exits };
    const a = generateMap(spec), b = generateMap(spec);
    expect(Buffer.from(a.tiles).equals(Buffer.from(b.tiles))).toBe(true);
    const seen = reachableFrom(a.tiles, r.width, r.height, r.entrances[0]!);
    for (const p of [...spec.keyPoints, ...spec.clearPoints]) expect(seen[p.y * r.width + p.x]).toBe(1);
  });
  it('falls back to a safe layout when generation keeps failing', () => {
    const spec = { width: 30, height: 30, seed: 5, generator: { kind: 'field' as const, wall: 0.95, water: 0, tree: 0, lava: 0 }, landmarks: [], keyPoints: [{ id: 'a', x: 3, y: 3 }, { id: 'b', x: 26, y: 26 }], clearPoints: [] };
    const m = generateMap(spec);
    expect(m.fallback).toBe(true);
    expect(reachableFrom(m.tiles, 30, 30, { id: 'a', x: 3, y: 3 })[26 * 30 + 26]).toBe(1);
  });
  it('movement traits gate terrain', () => {
    expect(passable(TILE.water, ['ground'])).toBe(false);
    expect(passable(TILE.water, ['ground', 'water_walk'])).toBe(true);
    expect(passable(TILE.wall, ['fly'])).toBe(false);
    expect(passable(TILE.wall, ['wall_pass'])).toBe(true);
  });
  it('unexplored tiles are masked', () => {
    const tiles = new Uint8Array(100).fill(TILE.floor);
    const bits = newExplored(10, 10);
    exploreAround(bits, 10, 10, 1.5, 1.5, 1);
    const m = maskTiles(tiles, bits);
    expect(m[1 * 10 + 1]).toBe(TILE.floor);
    expect(m[9 * 10 + 9]).toBe(UNKNOWN_TILE);
  });
});
