import { describe, expect, it } from 'vitest';
import { World, newExplored, mulberry32, type ServerMsg, type SkillDef, DEFAULT_CONFIG, equipSkills, maxHpMp, skillDamageScale, skillTotalPower } from '../src/index.ts';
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
  it('every skill use beats normal attacks without runaway numbers (cooldown-based scale)', () => {
    const c = bundle();
    let n = 0;
    for (const sk of c.skill.values()) {
      const t = skillTotalPower(sk);
      if (!t) continue;
      n++;
      const perUse = t * skillDamageScale(sk, DEFAULT_CONFIG);
      expect(perUse).toBeGreaterThan(5); // a normal hit is about 1.05 power
      expect(perUse / (sk.cooldown_ms / 1000)).toBeLessThan(3.5); // a normal combo is about 2.5 power per second
    }
    expect(n).toBeGreaterThan(1000);
  });

  it('a skill hit on an enemy is several normal hits; config multiplier still scales it', () => {
    const base = pulse(setup(1));
    const doubled = pulse(setup(2));
    expect(doubled / base).toBeGreaterThan(1.6);
    expect(doubled / base).toBeLessThan(2.4);
  });

  it('skills aim themselves at the nearest enemy', () => {
    const t = setup();
    t.p.st.skills.skill_pulse = { method: 'sp', at: '' } as never;
    t.p.st.equipped = ['skill_pulse', null, null, null];
    t.p.st.mp = 999;
    const e = t.spawn('enemy_crown_slime', 30.5, 32.5); // straight above
    e.hp = e.maxHp = 1e9;
    t.p.dir = 'down'; // facing away
    t.w.handle('a', { t: 'skill', slot: 0, seq: 1 });
    t.step(800);
    expect(e.hp).toBeLessThan(1e9);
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

// owner decision 2026-12-16: every skill effect works in PvP, and PvP damage is scaled so skills decide fights without one-shots
describe('skills in PvP', () => {
  function duo() {
    const content = bundle();
    const region = { ...content.region.get('grassland')!, spawn_rules: [], boss_points: [] };
    content.region.set('grassland', region);
    let now = Date.UTC(2026, 11, 12, 12);
    const w = new World({
      instanceId: 'field:grassland:0', kind: 'field', region, content, cfg: DEFAULT_CONFIG, rng: mulberry32(3), now,
      host: { send: () => {}, markDirty: () => {}, markAccountDirty: () => {}, transfer: () => {}, audit: () => {} },
    });
    const mk = (id: string, x: number) => {
      const st = newCharacter({ id, owner_user_id: `u_${id}`, name: id, color_id: 'color_moss' }, ctx(content));
      st.level = 50; st.alloc = { ...st.alloc, hp: 150, attack: 100, magic_attack: 100, defense: 70, magic_defense: 70 };
      st.pvp_enabled = true;
      st.pos = { x, y: 34.5 };
      const p = w.addPlayer(st, emptyAccountRecords(), newExplored(region.width, region.height), { id: null, members: [] });
      p.st.hp = maxHpMp(p.st, ctx(content)).hp;
      return p;
    };
    const a = mk('a', 30.5), b = mk('b', 31.3);
    const step = (ms: number) => { for (let t = 0; t < ms; t += 50) { now += 50; w.tick(now); } };
    step(100);
    a.dir = 'right';
    const cast = (sk: SkillDef) => {
      content.skill.set(sk.skill_id, sk);
      a.st.skills[sk.skill_id] = { method: 'sp', at: '' } as never;
      a.st.equipped = [sk.skill_id, null, null, null];
      a.st.mp = 999;
      a.st.cooldowns = {};
      w.handle('a', { t: 'skill', slot: 0, seq: Math.random() });
      step(600);
    };
    return { w, content, a, b, step, cast };
  }

  it('a damage skill hits much harder than a normal attack but does not one-shot', () => {
    const t = duo();
    const max = t.b.st.hp;
    t.w.handle('a', { t: 'attack', down: true, seq: 1 });
    t.w.handle('a', { t: 'attack', down: false, seq: 2 });
    const normal = max - t.b.st.hp;
    t.step(1500);
    const before = t.b.st.hp;
    t.cast(t.content.skill.get('skill_pulse')!);
    const skill = before - t.b.st.hp;
    expect(normal).toBeGreaterThan(0);
    expect(skill).toBeGreaterThan(normal * 5);
    expect(skill).toBeLessThan(max * 0.5);
  });

  it('debuffs and lifesteal from skills apply to players', () => {
    const t = duo();
    const base = t.content.skill.get('skill_pulse')!;
    const def0 = t.b.stats.defense;
    t.cast({ ...base, skill_id: 'skill_t_debuff', effects: [...base.effects, { type: 'enemy_debuff', stat: 'defense', percent: 30, duration_ms: 8000, radius: 4 } as never] });
    expect(t.b.stats.defense).toBeLessThan(def0);
    t.a.st.hp = Math.floor(t.a.st.hp / 2);
    const hpA = t.a.st.hp;
    t.cast({ ...base, skill_id: 'skill_t_drain', effects: [{ ...(base.effects[0] as object), mods: { lifesteal: 0.5 } } as never] });
    expect(t.a.st.hp).toBeGreaterThan(hpA);
  });
});
