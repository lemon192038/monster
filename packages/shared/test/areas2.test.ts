import { describe, expect, it } from 'vitest';
import { World, newExplored, mulberry32, newCharacter, useItem, movementTraits, addItem, passable, TILE, type TransferDest, type ServerMsg } from '../src/index.ts';
import { bundle, cfg, ctx, emptyAccountRecords } from './helpers.ts';

// docs/spec/15 §5-§7: environment gimmicks, unlock conditions, dive item, floor guardians.
const content = bundle();

function field(regionId: string, now = 0) {
  const region = { ...content.region.get(regionId)!, spawn_rules: [], boss_points: [] };
  const sent: ServerMsg[] = [];
  const transfers: TransferDest[] = [];
  let t = now;
  const w = new World({
    instanceId: `field:${regionId}:0`, kind: 'field', region, content, cfg, rng: mulberry32(3), now,
    host: { send: (_i, m) => sent.push(m), markDirty() {}, markAccountDirty() {}, transfer: (_i, d) => transfers.push(d), audit() {} },
  });
  const add = (x: number, y: number) => {
    const st = newCharacter({ id: 'a', owner_user_id: 'u_a', name: 'a', color_id: 'color_moss' }, ctx(content));
    st.pos = { x: x + 0.5, y: y + 0.5 };
    return w.addPlayer(st, emptyAccountRecords(), newExplored(region.width, region.height), { id: null, members: [] });
  };
  const step = (ms: number) => { for (let k = 0; k < ms; k += 50) { t += 50; w.tick(t); } };
  return { w, region, sent, transfers, add, step, get now() { return t; } };
}

describe('gimmicks', () => {
  const regions = [...content.region.values()].filter((r) => r.gimmicks?.length);
  it('several regions have timed terrain changes', () => expect(regions.length).toBeGreaterThanOrEqual(8));
  for (const r of regions) for (const g of r.gimmicks!) {
    it(`${r.region_id}.${g.id}: tiles change between phases, with a warning first`, () => {
      const at = (sec: number) => field(r.region_id, (sec - (g.offset_sec ?? 0)) * 1000 + g.period_sec * 1000 * 10);
      const on = at(1), off = at(g.active_sec + 2);
      const rect = g.rects[0]!;
      let diff = 0;
      for (let y = rect.y; y < rect.y + rect.h; y++) for (let x = rect.x; x < rect.x + rect.w; x++) {
        const i = y * on.w.map.width + x;
        if (on.w.map.tiles[i] !== off.w.map.tiles[i]) diff++;
      }
      expect(diff).toBeGreaterThan(0);
      // warning notice before the change starts
      const f = at(g.period_sec - g.warn_sec - 1);
      f.add(r.entrances[0]!.x, r.entrances[0]!.y);
      f.sent.length = 0;
      f.step((g.warn_sec + 3) * 1000);
      const texts = f.sent.filter((m) => m.t === 'notice').map((m) => (m as { text: string }).text);
      expect(texts).toContain(g.warn_text);
    });
  }
  it('a player standing where terrain turns impassable is moved to a walkable tile', () => {
    const g = content.region.get('region_volcano')!.gimmicks!.find((x) => x.to_tile === 'lava')!;
    const f = field('region_volcano', (g.period_sec - 1 - (g.offset_sec ?? 0)) * 1000);
    const W = f.w.map.width;
    let spot: [number, number] | null = null;
    for (const rc of g.rects) for (let y = rc.y; y < rc.y + rc.h && !spot; y++) for (let x = rc.x; x < rc.x + rc.w && !spot; x++) {
      if (f.w.map.tiles[y * W + x] === TILE.floor) spot = [x, y];
    }
    expect(spot).not.toBeNull();
    const p = f.add(spot![0], spot![1]);
    f.step(3000);
    const tile = f.w.map.tiles[Math.floor(p.st.pos.y) * W + Math.floor(p.st.pos.x)]!;
    expect(passable(tile, p.traits)).toBe(true);
  });
});

describe('unlock conditions', () => {
  it('the deep sea needs the cave clue and a way to swim; a dive bubble grants swim for a while', () => {
    const coast = content.region.get('region_coast')!;
    const ex = coast.exits.find((e) => e.to_region_id === 'region_deepsea')!;
    const f = field('region_coast');
    const p = f.add(ex.x, ex.y - 2);
    f.w.handle('a', { t: 'move', dir: 'down', seq: 1 });
    f.step(1200);
    expect(f.transfers).toHaveLength(0);
    expect(f.sent.some((m) => m.t === 'notice' && (m as { text: string }).text === ex.requires!.hint)).toBe(true);

    p.st.claimed.push('hidden:region_coast:ch1');
    addItem(p.st, 'item_dive_bubble', 1, ctx(content));
    const c = { ...ctx(content), nowMs: f.now };
    const r = useItem(p.st, 'item_dive_bubble', c, { inDungeon: false });
    expect((r as Record<string, unknown>).trait).toBe('swim');
    expect(movementTraits(p.st, content, f.now)).toContain('swim');
    expect(movementTraits(p.st, content, f.now + 601_000)).not.toContain('swim');
    p.st.pos = { x: ex.x + 0.5, y: ex.y - 1.5 };
    (f.w as unknown as { refreshDerived: (x: unknown) => void }).refreshDerived(p);
    f.w.handle('a', { t: 'move', dir: 'down', seq: 2 });
    f.step(1200);
    expect(f.transfers[0]).toEqual({ kind: 'field', region_id: 'region_deepsea', entrance_id: ex.to_entrance_id });
  });

  it('a dungeon gate tied to the tide only opens at low tide', () => {
    const coast = content.region.get('region_coast')!;
    const de = coast.dungeon_entrances.find((d) => d.requires?.gimmick_active)!;
    const g = coast.gimmicks!.find((x) => x.id === de.requires!.gimmick_active)!;
    const high = field('region_coast', (g.active_sec + 5) * 1000);
    const p1 = high.add(de.x, de.y);
    p1.traits.push('swim');
    high.w.handle('a', { t: 'dungeon_enter', dungeon_id: de.dungeon_id, floor: 1 });
    expect(high.transfers).toHaveLength(0);
    const low = field('region_coast', 5000);
    low.add(de.x, de.y);
    low.w.handle('a', { t: 'dungeon_enter', dungeon_id: de.dungeon_id, floor: 1 });
    expect(low.transfers[0]).toEqual({ kind: 'dungeon', dungeon_id: de.dungeon_id, floor: 1 });
  });

  it('an either/or requirement: the snowfield ice wall opens with a wall-crossing trait or the discovered crack', () => {
    const snow = content.region.get('region_snowfield')!;
    const ex = snow.exits.find((e) => e.to_region_id === 'region_permafrost' && e.requires?.traits_any)!;
    const f = field('region_snowfield');
    const p = f.add(ex.x, ex.y);
    const w = f.w as unknown as { unmet: (p: unknown, r: unknown) => string | null };
    expect(w.unmet(p, ex.requires)).toBe(ex.requires!.hint);
    p.st.claimed.push('hidden:region_snowfield:sfh1');
    expect(w.unmet(p, ex.requires)).toBeNull();
  });

  it('collecting two of three time traces opens the rift', () => {
    const ruins = content.region.get('region_ruins')!;
    const ex = ruins.exits.find((e) => e.to_region_id === 'region_timerift')!;
    const f = field('region_ruins');
    const p = f.add(ex.x, ex.y);
    const w = f.w as unknown as { unmet: (p: unknown, r: unknown) => string | null };
    p.st.claimed.push(ex.requires!.claimed_count!.keys[0]!);
    expect(w.unmet(p, ex.requires)).not.toBeNull();
    p.st.claimed.push(ex.requires!.claimed_count!.keys[2]!);
    expect(w.unmet(p, ex.requires)).toBeNull();
  });
});

describe('dungeon floor guardians', () => {
  it('the stairs stay closed until the floor guardian is defeated', () => {
    const d = [...content.dungeon.values()].find((x) => x.floors.some((f, i) => f.boss_enemy_id && i < x.floors.length - 1))!;
    const idx = d.floors.findIndex((f, i) => f.boss_enemy_id && i < d.floors.length - 1);
    const transfers: TransferDest[] = [];
    const w = new World({
      instanceId: `dungeon:${d.dungeon_id}:${idx + 1}:g`, kind: 'dungeon', region: content.region.get('grassland')!, dungeon: d, floor: idx + 1, entryNonce: 1,
      content, cfg, rng: mulberry32(1), now: 0,
      host: { send() {}, markDirty() {}, markAccountDirty() {}, transfer: (_i, x) => transfers.push(x), audit() {} },
    });
    const st = newCharacter({ id: 'a', owner_user_id: 'u_a', name: 'a', color_id: 'color_moss' }, ctx(content));
    st.dungeon = { dungeon_id: d.dungeon_id, floor: idx + 1 };
    const p = w.addPlayer(st, emptyAccountRecords(), newExplored(40, 32), { id: null, members: [] });
    p.st.pos = { x: w.stairs!.x + 0.5, y: w.stairs!.y + 0.5 };
    w.handle('a', { t: 'interact' });
    expect(transfers).toHaveLength(0);
    w.bossDefeatedThisEntry = true;
    w.handle('a', { t: 'interact' });
    expect(transfers).toEqual([{ kind: 'dungeon', dungeon_id: d.dungeon_id, floor: idx + 2 }]);
  });
});

describe('gimmicks never cut a region in two', () => {
  for (const r of [...content.region.values()].filter((x) => x.gimmicks?.length)) {
    it(`${r.region_id}: key points stay reachable in every phase (except tide-gated gates)`, () => {
      const cuts = new Set<number>([0]);
      for (const g of r.gimmicks!) { cuts.add(((g.offset_sec ?? 0) * -1 + 1 + g.period_sec * 10) * 1000); cuts.add(((g.offset_sec ?? 0) * -1 + g.active_sec + 2 + g.period_sec * 10) * 1000); }
      for (const now of cuts) {
        const f = field(r.region_id, now);
        const W = f.w.map.width, H = f.w.map.height;
        const s = r.entrances[0]!;
        const seen = new Set([s.y * W + s.x]);
        const q = [[s.x, s.y]];
        while (q.length) {
          const [x, y] = q.shift()!;
          for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
            const nx = x! + dx!, ny = y! + dy!;
            if (nx < 0 || ny < 0 || nx >= W || ny >= H) continue;
            const k = ny * W + nx;
            if (seen.has(k) || !passable(f.w.map.tiles[k]!, ['ground'])) continue;
            seen.add(k); q.push([nx, ny]);
          }
        }
        const pts = [...r.entrances, ...r.exits, ...r.bases, ...r.treasure_points, ...r.hidden_points, ...r.dungeon_entrances.filter((d) => !d.requires?.gimmick_active)];
        expect(pts.filter((p) => !seen.has(p.y * W + p.x)).map((p) => p.id), `t=${now}`).toEqual([]);
      }
    });
  }
});

describe('dungeon floor exits', () => {
  it('walking onto the floor exit does nothing; the button goes up a floor (or out on floor 1); an opened chest never blocks it', () => {
    const d = content.dungeon.get('cave_1')!;
    for (const floor of [1, 2]) {
      const transfers: TransferDest[] = [];
      const left: string[] = [];
      const w = new World({
        instanceId: `dungeon:cave_1:${floor}:g`, kind: 'dungeon', region: content.region.get('grassland')!, dungeon: d, floor, entryNonce: 1,
        content, cfg, rng: mulberry32(1), now: 0,
        host: { send() {}, markDirty() {}, markAccountDirty() {}, transfer: (_i, x) => transfers.push(x), audit: (a) => left.push(a) },
      });
      const st = newCharacter({ id: 'a', owner_user_id: 'u_a', name: 'a', color_id: 'color_moss' }, ctx(content));
      st.dungeon = { dungeon_id: 'cave_1', floor };
      const p = w.addPlayer(st, emptyAccountRecords(), newExplored(40, 32), { id: null, members: [] });
      p.st.pos = { x: 3.5, y: 3.5 };
      w.handle('a', { t: 'move', dir: 'left', seq: 1 });
      let t = 0;
      for (let k = 0; k < 20; k++) { t += 50; w.tick(t); }
      expect(transfers).toHaveLength(0);
      w.handle('a', { t: 'move', dir: null, seq: 2 });
      p.st.pos = { x: 2.5, y: 3.5 };
      w.handle('a', { t: 'interact' });
      if (floor === 1) expect(transfers[0]?.kind).toBe('field');
      else expect(transfers[0]).toEqual({ kind: 'dungeon', dungeon_id: 'cave_1', floor: 1 });
    }
  });
});

describe('exit labels', () => {
  it('name the next region only once it has been visited', () => {
    const f = field('grassland');
    const ex = f.region.exits.find((e) => e.to_region_id === 'region_wetland')!;
    const p = f.add(ex.x, ex.y - 1);
    p.explored.fill(255);
    const label = () => f.w.poisFor(p).find((x) => x.kind === 'exit' && x.x === ex.x && x.y === ex.y)!.label;
    expect(label()).toBe('未踏の地');
    expect(JSON.stringify(f.w.poisFor(p))).not.toContain(content.region.get('region_wetland')!.name);
    p.st.visited_regions.push('region_wetland');
    expect(label()).toBe(content.region.get('region_wetland')!.name);
  });
});
