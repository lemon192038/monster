import { describe, expect, it } from 'vitest';
import { World, mulberry32, passable, TILE } from '../src/index.ts';
import { bundle, cfg } from './helpers.ts';

// docs/spec/15 §8: after generation every entrance, exit, base, boss and chest is reachable on foot,
// every exit leads to an existing entrance, and IDs do not collide.
const content = bundle();
const host = { send() {}, markDirty() {}, markAccountDirty() {}, transfer() {}, audit() {} };

describe('regions: generated maps', () => {
  for (const region of content.region.values()) {
    it(`${region.name}: all key points reachable from the first entrance with ground movement`, () => {
      const w = new World({ instanceId: `field:${region.region_id}:0`, kind: 'field', region, content, cfg, rng: mulberry32(1), now: 0, host });
      const W = w.map.width, H = w.map.height;
      const start = region.entrances[0]!;
      const seen = new Set<number>([start.y * W + start.x]);
      const q: [number, number][] = [[start.x, start.y]];
      while (q.length) {
        const [x, y] = q.shift()!;
        for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]] as const) {
          const nx = x + dx, ny = y + dy;
          if (nx < 0 || ny < 0 || nx >= W || ny >= H) continue;
          const k = ny * W + nx;
          if (seen.has(k) || !passable(w.map.tiles[k]!, ['ground'])) continue;
          seen.add(k);
          q.push([nx, ny]);
        }
      }
      const points = [...region.entrances, ...region.exits, ...region.bases, ...region.boss_points, ...region.treasure_points, ...region.hidden_points, ...region.dungeon_entrances];
      const unreachable = points.filter((p) => !seen.has(p.y * W + p.x)).map((p) => p.id);
      expect(unreachable).toEqual([]);
      for (const e of region.exits) expect(w.map.tiles[e.y * W + e.x]).toBe(TILE.exit);
    });
  }

  it('every exit leads to an entrance that exists, and links come in pairs', () => {
    for (const region of content.region.values()) {
      for (const e of region.exits) {
        const to = content.region.get(e.to_region_id);
        expect(to, `${region.region_id}.${e.id}`).toBeDefined();
        expect(to!.entrances.some((x) => x.id === e.to_entrance_id), `${region.region_id}.${e.id}`).toBe(true);
        expect(to!.exits.some((x) => x.to_region_id === region.region_id), `return path ${e.to_region_id} -> ${region.region_id}`).toBe(true);
      }
    }
  });

  it('phase 1 areas exist with five common enemies, two rares and a boss each', () => {
    for (const id of ['region_wetland', 'region_desert', 'region_coast', 'region_cliff', 'region_cavern']) {
      const r = content.region.get(id)!;
      const classes = r.spawn_rules.filter((s) => !s.enemy_id.startsWith('enemy_e16_')).map((s) => content.enemy.get(s.enemy_id)!.enemy_class); // 資料16 core droppers are counted separately
      expect(classes.filter((c) => c === 'normal')).toHaveLength(5);
      expect(classes.filter((c) => c === 'rare')).toHaveLength(2);
      expect(r.boss_points.map((b) => content.enemy.get(b.enemy_id)!.enemy_class)).toEqual(['region_boss']);
    }
  });
});

describe('regions: phases 2-5 and dungeons (docs/spec/15)', () => {
  const ids = ['region_deepsea', 'region_snowfield', 'region_permafrost', 'region_volcano', 'region_ruins', 'region_necropolis', 'region_skyisles', 'region_temple', 'region_abyss', 'region_timerift', 'region_unborn'];
  it('eleven more areas, each with five common enemies, two rares and a boss', () => {
    for (const id of ids) {
      const r = content.region.get(id);
      expect(r, id).toBeDefined();
      const classes = r!.spawn_rules.filter((s) => !s.enemy_id.startsWith('enemy_e16_')).map((s) => content.enemy.get(s.enemy_id)!.enemy_class);
      expect(classes.filter((c) => c === 'normal'), id).toHaveLength(5);
      expect(classes.filter((c) => c === 'rare'), id).toHaveLength(2);
      expect(r!.boss_points.length, id).toBe(1);
    }
  });
  it('fifteen new dungeons, each entered from some region, with a final boss and first-clear reward', () => {
    const entered = new Set([...content.region.values()].flatMap((r) => r.dungeon_entrances.map((d) => d.dungeon_id)));
    // the event dungeons (ヒュプノスの試練 / クトゥルフの試練) are covered by hypnos.test.ts / cthulhu.test.ts
    const fresh = [...content.dungeon.values()].filter((d) => d.dungeon_id !== 'cave_1' && d.dungeon_id !== 'dungeon_hypnos_dream' && d.dungeon_id !== 'dungeon_cthulhu_rlyeh' && d.dungeon_id !== 'dungeon_monster_house' && d.dungeon_id !== 'dungeon_skyeye_trial' && d.dungeon_id !== 'dungeon_thor_trial'); // モンスターハウス・暗き天・トールの試練: own tests
    expect(fresh).toHaveLength(15);
    for (const d of fresh) {
      expect(entered.has(d.dungeon_id), d.dungeon_id).toBe(true);
      const last = d.floors[d.floors.length - 1]!;
      expect(last.boss_enemy_id, d.dungeon_id).toBeTruthy();
      expect(last.first_clear_reward?.length, d.dungeon_id).toBeGreaterThan(0);
    }
  });
  it('no locked way needs one particular species: every requirement can be met by items, discovery, time or terrain', () => {
    for (const r of content.region.values()) {
      for (const e of [...r.exits, ...r.dungeon_entrances]) {
        const rq = e.requires;
        if (!rq) continue;
        const ways = [rq, ...(rq.alternatives ?? [])];
        // a way that needs only traits must be backed by an item granting one of them, or have an alternative
        const ok = ways.some((w) => !w.traits_any?.length || w.traits_any.some((t) => [...content.item.values()].some((i) => i.effect_type === 'grant_trait' && i.effect_value?.trait === t)));
        expect(ok, `${r.region_id}.${e.id}`).toBe(true);
      }
    }
  });
});
