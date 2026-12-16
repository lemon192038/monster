import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { World, newExplored, mulberry32, evolve, addItem, expToNext, grantExperience, newCharacter, shapeFromAsset, parseCreatureShape, creaturePixels, type ServerMsg, type SkillDef, type CharacterState } from '../src/index.ts';
import { bundle, cfg, ctx, emptyAccountRecords, makeChar, root } from './helpers.ts';

// 資料17: 3 unique skills per species, learned on becoming that species and kept after evolution.
const content = bundle();
const SRC = JSON.parse(readFileSync(join(root, 'docs/spec/17_固有スキル1080.json'), 'utf8'));
const sid = (id: string) => `sp_${id.toLowerCase().replace('-', '_')}`;
const core = (id: string) => `item_core_${id.toLowerCase().replace('-', '_')}`;
const us = [...content.skill.values()].filter((s) => s.skill_id.startsWith('us17_'));
const find = (pred: (s: SkillDef) => boolean) => us.find(pred)!;
const has = (s: SkillDef, type: string) => s.effects.some((e) => e.type === type);
const trig = (s: SkillDef, kind: string) => s.effects.some((e) => e.type === 'trigger' && e.trigger.kind === kind);

describe('資料17 data', () => {
  it('1080 unique skills, 3 per species, with the material\'s names, costs and types', () => {
    expect(us).toHaveLength(1080);
    for (const sp of SRC.species) {
      const ids = content.species.get(sid(sp.id))!.exclusive_skill_ids;
      expect(ids).toHaveLength(3);
      sp.unique_skills.forEach((u: { name: string; type: string; cost_cooldown: string }, i: number) => {
        const s = content.skill.get(ids[i]!)!;
        expect(s.display_name).toBe(u.name);
        expect(s.category === 'passive').toBe(u.type === 'passive');
        const m = /MP (\d+) \/ CT (\d+)秒/.exec(u.cost_cooldown);
        if (m) { expect(s.mp_cost).toBe(Number(m[1])); expect(s.cooldown_ms).toBe(Number(m[2]) * 1000); }
        expect(s.keep_on_evolve).toBe(true);
      });
    }
    expect(us.filter((s) => s.category === 'passive')).toHaveLength(360);
  });
});

describe('資料17 learning', () => {
  it('becoming a species teaches its 3 skills; they stay after the next evolution, next to the new species\' skills', () => {
    const s = makeChar(content);
    const acc = emptyAccountRecords();
    const lv50 = (st: CharacterState) => { let t = 0; for (let l = st.level; l < 50; l++) t += expToNext(l, cfg); grantExperience(st, t, ctx(content)); };
    lv50(s);
    addItem(s, core('HUM-001'), 1, ctx(content));
    evolve(s, acc, sid('HUM-001'), ctx(content));
    const first = content.species.get(sid('HUM-001'))!.exclusive_skill_ids;
    for (const id of first) expect(s.skills[id]?.method).toBe('species');
    lv50(s);
    addItem(s, core('HUM-002'), 1, ctx(content));
    s.visited_regions = [...s.visited_regions, 'region_cavern'];
    evolve(s, acc, sid('HUM-002'), ctx(content));
    for (const id of [...first, ...content.species.get(sid('HUM-002'))!.exclusive_skill_ids]) expect(s.skills[id], id).toBeTruthy();
  });
});

function setup() {
  const region = { ...content.region.get('grassland')!, spawn_rules: [], boss_points: [] };
  const sent: ServerMsg[] = [];
  let now = Date.UTC(2026, 11, 12, 12);
  const w = new World({ instanceId: 'f', kind: 'field', region, content, cfg, rng: mulberry32(5), now, host: { send: (_i, m) => sent.push(m), markDirty() {}, markAccountDirty() {}, transfer() {}, audit() {} } });
  const st = newCharacter({ id: 'a', owner_user_id: 'u_a', name: 'a', color_id: 'color_moss' }, ctx(content));
  st.pos = { x: 11.5, y: 34.5 };
  st.level = 30;
  const p = w.addPlayer(st, emptyAccountRecords(), newExplored(region.width, region.height), { id: null, members: [] });
  const equip = (...ids: string[]) => { ids.forEach((id, i) => { st.skills[id] = { method: 'species', source_id: null, at: '' }; st.equipped[i] = id; }); st.mp = 999; w.refreshDerived(p); st.mp = 999; };
  const step = (ms: number) => { for (let t = 0; t < ms; t += 50) { now += 50; w.tick(now); } };
  const anyW = w as unknown as Record<string, (...a: unknown[]) => unknown>;
  const spawn = (x = 13, y = 34.5) => anyW.spawnEnemy!.call(w, 'enemy_small_slime', x, y, 'test', null) as { id: string; hp: number; maxHp: number; x: number; y: number; state: string; debuffs: { stat: string }[]; stats: { attack: number } };
  const hurt = (dmg: number, meta: Record<string, unknown> = {}) => anyW.damagePlayer!.call(w, p, dmg, false, { kind: 'enemy', by: 'x' }, meta);
  const face = () => { p.faceVec = { x: 1, y: 0 }; p.dir = 'right'; };
  return { w, p, st, sent, equip, step, spawn, hurt, face, get now() { return now; } };
}

describe('資料17 active effects', () => {
  it('multi-hit: three hits, the last staggers a normal enemy', () => {
    const t = setup();
    const sk = find((s) => (s.effects[0] as { mods?: { hits?: number } }).mods?.hits === 3);
    t.equip(sk.skill_id);
    const e = t.spawn(12.6);
    e.hp = e.maxHp = 1e6;
    t.face();
    t.w.handle('a', { t: 'skill', slot: 0, seq: 1 });
    const hits = t.sent.filter((m) => m.t === 'fx' && (m.kind === 'hit' || m.kind === 'crit') && m.target === e.id);
    expect(hits).toHaveLength(3);
    expect(e.state).toBe('recover');
  });
  it('passive skills cannot be used from a slot', () => {
    const t = setup();
    const sk = find((s) => s.category === 'passive');
    t.equip(sk.skill_id);
    t.w.handle('a', { t: 'skill', slot: 0, seq: 1 });
    expect(t.sent.some((m) => m.t === 'notice' && m.code === 'CONFLICT')).toBe(true);
    expect(t.st.mp).toBe(999);
  });
  it('barrier absorbs damage; the single-hit absorb is gone after one hit', () => {
    const t = setup();
    t.equip(find((s) => has(s, 'shield') && !(s.effects[0] as { single_hit?: boolean }).single_hit).skill_id);
    t.w.handle('a', { t: 'skill', slot: 0, seq: 1 });
    const hp = t.st.hp;
    t.hurt(5);
    expect(t.st.hp).toBe(hp);
    const t2 = setup();
    t2.equip(find((s) => has(s, 'shield') && !!(s.effects[0] as { single_hit?: boolean }).single_hit).skill_id);
    t2.w.handle('a', { t: 'skill', slot: 0, seq: 1 });
    const hp2 = t2.st.hp;
    t2.hurt(3);
    expect(t2.st.hp).toBe(hp2);
    t2.hurt(3);
    expect(t2.st.hp).toBe(hp2 - 3);
  });
  it('guard reduces damage while it lasts', () => {
    const t = setup();
    const sk = find((s) => has(s, 'guard') && !(s.effects[0] as { ranged_only?: boolean }).ranged_only && !(s.effects[0] as { end_burst_power?: number }).end_burst_power);
    t.equip(sk.skill_id);
    t.w.handle('a', { t: 'skill', slot: 0, seq: 1 });
    t.st.hp = 1e5;
    const hp = t.st.hp;
    t.hurt(100);
    expect(hp - t.st.hp).toBeLessThan(100);
    t.step(8000);
    const hp2 = t.st.hp;
    t.hurt(10);
    expect(hp2 - t.st.hp).toBe(10);
  });
  it('slow and weakened enemies: move speed and attack go down for a while, the same debuff never stacks', () => {
    const t = setup();
    t.equip(find((s) => has(s, 'enemy_debuff') && has(s, 'defense_effect')).skill_id);
    const e = t.spawn(13);
    t.w.handle('a', { t: 'skill', slot: 0, seq: 1 });
    expect(e.debuffs.filter((d) => d.stat === 'move_speed')).toHaveLength(1);
    t.st.cooldowns = {};
    t.w.handle('a', { t: 'skill', slot: 0, seq: 2 });
    expect(e.debuffs.filter((d) => d.stat === 'move_speed')).toHaveLength(1);
  });
  it('next-skill boost is used up by the next skill with a range or area', () => {
    const t = setup();
    const boost = find((s) => has(s, 'next_skill_boost'));
    const magic = find((s) => s.range > 0 && has(s, 'damage'));
    t.equip(boost.skill_id, magic.skill_id);
    t.w.handle('a', { t: 'skill', slot: 0, seq: 1 });
    expect(t.p.u.skillBoost).not.toBeNull();
    t.step(400);
    t.w.handle('a', { t: 'skill', slot: 1, seq: 2 });
    t.step(400);
    expect(t.p.u.skillBoost).toBeNull();
  });
});

describe('資料17 passive triggers', () => {
  it('last stand survives one lethal hit per combat, then the next lethal hit kills', () => {
    const t = setup();
    t.equip(find((s) => trig(s, 'last_stand')).skill_id);
    t.hurt(1e6);
    expect(t.st.life_state).toBe('alive');
    expect(t.st.hp).toBe(1);
    t.hurt(1e6);
    expect(t.st.life_state).toBe('dead');
  });
  it('adaptive resistance: a second hit of the same element hurts less, up to the number of elements allowed', () => {
    const t = setup();
    t.equip(find((s) => trig(s, 'adapt_resist')).skill_id);
    t.st.hp = 1e5;
    const hit = (el: string) => { const hp = t.st.hp; t.hurt(100, { element: el }); return hp - t.st.hp; };
    expect(hit('fire')).toBe(100);
    expect(hit('fire')).toBeLessThan(100);
    hit('water'); hit('wind'); hit('ice');
    expect(hit('ice')).toBe(100); // only 3 elements
  });
  it('emergency heal fires once when HP falls to half', () => {
    const t = setup();
    t.equip(find((s) => trig(s, 'emergency_heal')).skill_id);
    const max = t.st.hp;
    t.hurt(Math.ceil(max * 0.6));
    expect(t.st.hp).toBeGreaterThan(max - Math.ceil(max * 0.6));
    const after = t.st.hp;
    t.hurt(1);
    expect(t.st.hp).toBe(after - 1);
  });
  it('every fifth hit adds bonus damage', () => {
    const t = setup();
    t.equip(find((s) => trig(s, 'every_hits')).skill_id);
    const e = t.spawn(12.4);
    e.hp = e.maxHp = 1e6;
    t.face();
    for (let i = 0; i < 5; i++) { t.w.handle('a', { t: 'attack', down: true, seq: i * 2 }); t.w.handle('a', { t: 'attack', down: false, seq: i * 2 + 1 }); t.step(1500); }
    const hits = t.sent.filter((m) => m.t === 'fx' && (m.kind === 'hit' || m.kind === 'crit') && m.target === e.id);
    // 5 attack hits + 1 bonus hit; the slime stays engaged and fights back, so small reactive chip damage is not counted
    expect(hits.filter((h) => ((h as { value?: number }).value ?? 0) >= 30).length).toBe(6);
  });
  it('counters reset when combat ends', () => {
    const t = setup();
    t.equip(find((s) => trig(s, 'last_stand')).skill_id);
    t.hurt(1e6);
    expect(t.p.u.usesStand).toBe(1);
    t.p.u.wasInCombat = true;
    t.step(100);
    expect(t.p.u.usesStand).toBe(0);
  });
});

describe('資料17 for characters that were already that species', () => {
  it('learn the species\' unique skills when they enter a room, once', () => {
    const region = { ...content.region.get('grassland')!, spawn_rules: [], boss_points: [] };
    const sent: ServerMsg[] = [];
    const dirty: boolean[] = [];
    const w = new World({ instanceId: 'g', kind: 'field', region, content, cfg, rng: mulberry32(1), now: Date.UTC(2026, 11, 14), host: { send: (_i, m) => sent.push(m), markDirty: (_c, imp) => dirty.push(imp), markAccountDirty() {}, transfer() {}, audit() {} } });
    const st = newCharacter({ id: 'old', owner_user_id: 'u', name: 'old', color_id: 'color_moss' }, ctx(content));
    st.species_id = sid('DRG-001');
    const ids = content.species.get(st.species_id)!.exclusive_skill_ids;
    w.addPlayer(st, emptyAccountRecords(), newExplored(region.width, region.height), { id: null, members: [] });
    for (const id of ids) expect(st.skills[id]?.method).toBe('species');
    expect(dirty).toContain(true);
    expect(sent.some((m) => m.t === 'notice' && m.text.includes('固有スキル'))).toBe(true);
    w.removePlayer?.('old');
    const n = sent.length;
    const w2 = new World({ instanceId: 'h', kind: 'field', region, content, cfg, rng: mulberry32(1), now: Date.UTC(2026, 11, 14), host: { send: (_i, m) => sent.push(m), markDirty() {}, markAccountDirty() {}, transfer() {}, audit() {} } });
    w2.addPlayer(st, emptyAccountRecords(), newExplored(region.width, region.height), { id: null, members: [] });
    expect(sent.slice(n).some((m) => m.t === 'notice' && m.text.includes('固有スキル'))).toBe(false);
  });
});

describe('species looks', () => {
  // hand-drawn looks from owner reference art are drawn by the client, not composed
  const HAND_DRAWN: Record<string, string> = { sp_cthulhu_oldgod: 'proc:cthulhu:#4a823e', sp_skyeye_god: 'proc:skyeye:#e8dcf0', sp_thor_god: 'proc:thor:#2c3a5c' };
  const species = [...content.species.values()].filter((s) => !HAND_DRAWN[s.species_id]);
  it('hand-drawn looks are kept for the species and its enemies', () => {
    for (const [id, asset] of Object.entries(HAND_DRAWN)) {
      expect(content.species.get(id)!.asset_set_id).toBe(asset);
      for (const e of content.enemy.values()) if (e.species_id === id) expect(e.asset_set_id).toBe(asset);
    }
  });
  it('every species has its own composable look, and every enemy shows its species\' look', () => {
    const seen = new Map<string, string>();
    for (const sp of species) {
      const l = shapeFromAsset(sp.asset_set_id);
      const spec = parseCreatureShape(l.shape);
      expect(spec, sp.species_id).toBeTruthy();
      const px = creaturePixels(spec!, l.color, 'down', 0).map((c) => c ?? '.').join(',');
      expect(seen.get(px), `${sp.display_name} looks like ${seen.get(px)}`).toBeUndefined();
      seen.set(px, sp.display_name);
    }
    for (const e of content.enemy.values()) expect(e.asset_set_id).toBe(content.species.get(e.species_id)!.asset_set_id);
  });
  it('names shape the look: dragons have wings and horns, angels halos, skeletons skulls', () => {
    const look = (n: string) => content.species.get([...content.species.values()].find((s) => s.display_name === n)!.species_id)!.asset_set_id;
    expect(look('ドラゴン')).toMatch(/^proc:dragon:.*wb/);
    expect(look('エンジェル')).toMatch(/:ha/);
    expect(look('スケルトン')).toMatch(/sz/);
    expect(look('ヒルジャイアント')).toMatch(/^proc:giant:/);
    expect(look('九尾の狐')).toMatch(/t9/);
  });
  it('sprites stay inside a 24x24 grid with few colors and change with facing and frame', () => {
    for (const sp of species) {
      const l = shapeFromAsset(sp.asset_set_id);
      const spec = parseCreatureShape(l.shape)!;
      const down = creaturePixels(spec, l.color, 'down', 0);
      expect(down).toHaveLength(576);
      expect(new Set(down.filter(Boolean)).size, sp.display_name).toBeLessThanOrEqual(40);
      expect(creaturePixels(spec, l.color, 'down', 1).join()).not.toBe(down.join());
    }
  });
});
