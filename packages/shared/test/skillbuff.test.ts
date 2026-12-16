import { describe, expect, it } from 'vitest';
import { World, newExplored, mulberry32, type ServerMsg, type SkillDef, DEFAULT_CONFIG, equipSkills } from '../src/index.ts';
import { bundle, ctx, emptyAccountRecords } from './helpers.ts';
import { newCharacter } from '../src/index.ts';

// owner decision 2026-12-16: skills are the main damage source (×10), regen heals at once, recovery items can sit in skill slots
function setup(mult = DEFAULT_CONFIG.combat.skill_power_multiplier) {
  const content = bundle();
  const cfg = { ...DEFAULT_CONFIG, combat: { ...DEFAULT_CONFIG.combat, skill_power_multiplier: mult } };
  const region = { ...content.region.get('grassland')!, spawn_rules: [], boss_points: [] };
  content.region.set('grassland', region);
  const sent = new Map<string, ServerMsg[]>();
  let now = Date.UTC(2026, 11, 12, 12);
  const w = new World({
    instanceId: 'field:grassland:0', kind: 'field', region, content, cfg, rng: mulberry32(7), now,
    host: { send: (id, m) => { (sent.get(id) ?? sent.set(id, []).get(id)!).push(m); }, markDirty: () => {}, markAccountDirty: () => {}, transfer: () => {}, audit: () => {} },
  });
  const st = newCharacter({ id: 'a', owner_user_id: 'u_a', name: 'a', color_id: 'color_moss' }, ctx(content));
  st.pos = { x: 30.5, y: 34.5 };
  const p = w.addPlayer(st, emptyAccountRecords(), newExplored(region.width, region.height), { id: null, members: [] });
  const spawn = (id: string, x: number, y: number) => (w as unknown as { spawnEnemy: (a: string, b: number, c: number, d: string, e: null) => { hp: number; maxHp: number } }).spawnEnemy(id, x, y, 'test', null);
  const step = (ms: number) => { for (let t = 0; t < ms; t += 50) { now += 50; w.tick(now); } };
  return { w, p, content, cfg, sent, spawn, step };
}

const pulse = (t: ReturnType<typeof setup>) => {
  t.p.st.skills.skill_pulse = { method: 'sp', at: '' } as never;
  t.p.st.equipped = ['skill_pulse', null, null, null];
  t.p.st.mp = 999;
  const e = t.spawn('enemy_crown_slime', 31.5, 34.5);
  e.hp = e.maxHp = 1e9;
  t.p.dir = 'right';
  t.w.handle('a', { t: 'skill', slot: 0, seq: 1 });
  t.step(1000);
  return 1e9 - e.hp;
};

describe('skills: owner buff 2026-12-16', () => {
  it('skill damage is about ten times what it was', () => {
    const base = pulse(setup(1));
    const buffed = pulse(setup(10));
    expect(base).toBeGreaterThan(0);
    expect(buffed / base).toBeGreaterThan(8);
    expect(buffed / base).toBeLessThan(12);
  });

  it('regen heals its whole amount at once', () => {
    const t = setup();
    const regen: SkillDef = { ...t.content.skill.get('skill_pulse')!, skill_id: 'skill_test_regen', effects: [{ type: 'regen', percent: 30, duration_ms: 10000, target: 'self' } as never] };
    t.content.skill.set('skill_test_regen', regen);
    t.p.st.skills.skill_test_regen = { method: 'sp', at: '' } as never;
    t.p.st.equipped = ['skill_test_regen', null, null, null];
    t.p.st.mp = 999;
    t.p.st.hp = 1;
    t.w.handle('a', { t: 'skill', slot: 0, seq: 1 });
    t.step(50);
    expect(t.p.st.hp).toBeGreaterThan(10);
  });

  it('a recovery item in a skill slot is used by the skill button', () => {
    const t = setup();
    t.p.st.inventory.item_herb_small = 2;
    const c = ctx(t.content, { atBase: true } as never);
    equipSkills(t.p.st, ['item:item_herb_small', null, null, null], c);
    expect(() => equipSkills(t.p.st, ['item:item_herb_small', 'item:item_herb_small', null, null], c)).toThrow();
    expect(() => equipSkills(t.p.st, ['item:item_core_cthulhu', null, null, null], c)).toThrow();
    t.p.st.hp = 1;
    t.w.handle('a', { t: 'skill', slot: 0, seq: 1 });
    expect(t.p.st.hp).toBeGreaterThan(1);
    expect(t.p.st.inventory.item_herb_small).toBe(1);
    // cooldown: an immediate second press does nothing
    t.w.handle('a', { t: 'skill', slot: 0, seq: 2 });
    expect(t.p.st.inventory.item_herb_small).toBe(1);
    t.step(1100);
    t.w.handle('a', { t: 'skill', slot: 0, seq: 3 });
    expect(t.p.st.inventory.item_herb_small ?? 0).toBe(0);
    t.step(1100);
    t.w.handle('a', { t: 'skill', slot: 0, seq: 4 });
    expect((t.sent.get('a') ?? []).some((m) => m.t === 'notice' && /ありません/.test((m as { text: string }).text))).toBe(true);
    expect(t.p.st.equipped[0]).toBe('item:item_herb_small');
  });
});
