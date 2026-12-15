import { describe, expect, it } from 'vitest';
import { World, newExplored, mulberry32, newCharacter, type DungeonDef, type ServerMsg } from '../src/index.ts';
import { bundle, cfg, ctx, emptyAccountRecords } from './helpers.ts';

// ダンジョン「モンスターハウス」 (owner request 2026-12-15): 草原, 100 floors, floor n holds 5n enemies.
const content = bundle();
const D = content.dungeon.get('dungeon_monster_house') as DungeonDef;

function room(floor: number) {
  const sent: { to: string; m: ServerMsg }[] = [];
  let t = Date.parse('2026-12-20T03:00:00Z');
  const w = new World({
    instanceId: `dungeon:${D.dungeon_id}:${floor}:g`, kind: 'dungeon', region: content.region.get(D.region_id)!, dungeon: D, floor, entryNonce: 1,
    content, cfg, rng: mulberry32(5), now: t,
    host: { send: (to, m) => sent.push({ to, m }), markDirty() {}, markAccountDirty() {}, transfer() {}, audit() {} },
  });
  const st = newCharacter({ id: 'p', owner_user_id: 'u_p', name: 'p', color_id: 'color_moss' }, ctx(content));
  st.dungeon = { dungeon_id: D.dungeon_id, floor };
  st.level = 100;
  const p = w.addPlayer(st, emptyAccountRecords(), newExplored(D.floors[floor - 1]!.width, D.floors[floor - 1]!.height), { id: null, members: [] });
  const step = (ms: number) => { for (let k = 0; k < ms; k += 50) { t += 50; w.tick(t); } };
  return { w, p, step, enemies: () => (w as unknown as { enemies: Map<string, unknown> }).enemies.size };
}

describe('ダンジョン: モンスターハウス', () => {
  it('is in the grassland, 100 floors, 5 more enemies every floor', () => {
    expect(D).toMatchObject({ name: 'モンスターハウス', region_id: 'grassland', floor_count: 100 });
    expect(content.region.get('grassland')!.dungeon_entrances.some((e) => e.dungeon_id === D.dungeon_id)).toBe(true);
    for (const f of D.floors) {
      expect(f.spawn_rules.reduce((a, r) => a + r.max, 0), `floor ${f.floor}`).toBe(5 * f.floor);
      expect(f.max_enemies).toBe(5 * f.floor);
    }
    const lv = (n: number) => Math.max(...D.floors[n - 1]!.spawn_rules.map((r) => content.enemy.get(r.enemy_id)!.level_range[1]));
    expect(lv(1)).toBeLessThan(lv(50));
    expect(lv(50)).toBeLessThan(lv(100));
  });

  it('floors fill up to 5n enemies (beyond the usual 60 per area)', () => {
    for (const n of [1, 3, 20]) {
      const r = room(n);
      r.step(3000);
      expect(r.enemies(), `floor ${n}`).toBe(5 * n);
    }
  });

  it('floor 100 holds 500 enemies and a server tick stays fast', () => {
    const r = room(100);
    r.step(3000);
    expect(r.enemies()).toBe(500);
    const t0 = performance.now();
    r.step(10_000); // 200 ticks
    const perTick = (performance.now() - t0) / 200;
    console.log(`monster house floor 100: ${perTick.toFixed(2)} ms per tick`);
    expect(perTick).toBeLessThan(25); // a tick is 50 ms
  });
});
