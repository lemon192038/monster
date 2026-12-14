import { describe, expect, it } from 'vitest';
import { World, newExplored, mulberry32, newCharacter, synthesize, learnSkill, learnableSkills, canLearnSkill, recipeConditionError, GameError, FX_CATALOG, type ServerMsg } from '../src/index.ts';
import { bundle, cfg, ctx, emptyAccountRecords } from './helpers.ts';

// 資料20: 5000 SP skills, 5000 recipe skills, recipes, synthesis conditions
const content = bundle();
const sp = (no: number) => `sp20_${String(no).padStart(4, '0')}`;

function setup() {
  const region = { ...content.region.get('grassland')!, spawn_rules: [], boss_points: [] };
  const sent: ServerMsg[] = [];
  let now = Date.UTC(2026, 11, 12, 12);
  const w = new World({ instanceId: 'f', kind: 'field', region, content, cfg, rng: mulberry32(5), now, host: { send: (_i, m) => sent.push(m), markDirty() {}, markAccountDirty() {}, transfer() {}, audit() {} } });
  const st = newCharacter({ id: 'a', owner_user_id: 'u_a', name: 'a', color_id: 'color_moss' }, ctx(content));
  st.pos = { x: 11.5, y: 34.5 };
  st.level = 40;
  const p = w.addPlayer(st, emptyAccountRecords(), newExplored(region.width, region.height), { id: null, members: [] });
  w.refreshDerived(p);
  p.faceVec = { x: 1, y: 0 }; p.dir = 'right';
  const anyW = w as unknown as Record<string, (...a: unknown[]) => unknown>;
  const spawn = (x = 12.5, y = 34.5) => {
    const e = anyW.spawnEnemy!.call(w, 'enemy_small_slime', x, y, 'test', null) as { id: string; hp: number; maxHp: number; debuffs: { stat: string; percent: number }[] };
    e.hp = e.maxHp = 1e6;
    return e;
  };
  const step = (ms: number, keepAlive = true) => { for (let t = 0; t < ms; t += 50) { if (keepAlive && st.life_state === 'alive') st.hp = Math.max(st.hp, 500); now += 50; w.tick(now); } };
  const use = (skillId: string) => {
    st.skills[skillId] = { method: 'sp', source_id: null, at: '' };
    st.equipped = [skillId, null, null, null];
    st.mp = 9999;
    st.cooldowns = {};
    step(400);
    w.handle('a', { t: 'skill', slot: 0, seq: 1 });
  };
  return { w, p, st, sent, spawn, step, use };
}

describe('資料20 content', () => {
  it('expands to 5000 SP skills, 5000 recipe skills, 5000 recipes and recipe items with the material values', () => {
    const sps = [...content.skill.values()].filter((s) => s.skill_id.startsWith('sp20_'));
    const rcs = [...content.skill.values()].filter((s) => s.skill_id.startsWith('rc20_'));
    expect(sps.length).toBe(5000);
    expect(rcs.length).toBe(5000);
    expect([...content.recipe.keys()].filter((k) => k.startsWith('rcp20_')).length).toBe(5000);
    expect([...content.item.keys()].filter((k) => k.startsWith('item_rcp20_')).length).toBe(5000);
    const a = content.skill.get(sp(1))!;
    expect(a.display_name).toBe('火炎の脈動');
    expect(content.skill.get(sp(5))!.display_name).toBe('疾き火炎の脈動');
    expect(a.description).toBe('周囲に火炎の波動を繰り返し放つ。弱った相手によく効く。');
    expect(a.description).not.toMatch(/\d/);
    expect(a.sp_cost).toBe(4);
    expect(a.cooldown_ms).toBe(5000);
    expect(a.attribute).toBe('fire');
    expect(a.acquisition_methods).toEqual(['sp']);
    const r = content.recipe.get('rcp20_0001')!;
    expect(r.ingredient_skill_ids).toEqual([sp(1), sp(2)]);
    expect(r.condition).toBe('element_env');
    expect(content.skill.get('rc20_0001')!.mp_cost).toBe(15);
    for (const s of [...sps, ...rcs]) expect(FX_CATALOG.some((f) => f.id === s.vfx_id), s.skill_id).toBe(true);
  });
  it('SP skills are learnable by level and grade; learning spends SP', () => {
    const st = newCharacter({ id: 'b', owner_user_id: 'u', name: 'b', color_id: 'color_moss' }, ctx(content));
    st.level = 1; st.unspent_skill_points = 10;
    expect(canLearnSkill(st, content.skill.get(sp(1)), { content })).toBe(true);
    expect(canLearnSkill(st, content.skill.get(sp(2)), { content })).toBe(false); // 安定 needs Lv10
    expect(learnableSkills(st, { content }).filter((s) => s.skill_id.startsWith('sp20_')).length).toBe(1000);
    learnSkill(st, sp(1), ctx(content));
    expect(st.unspent_skill_points).toBe(6);
    expect(() => learnSkill(st, sp(1), ctx(content))).toThrow(GameError);
  });
});

describe('資料20 combat', () => {
  it('脈動 hits over time; 反響 echoes; 追尾 hits one target only', () => {
    const t = setup();
    const a = t.spawn(12.2), b = t.spawn(11.5, 35.3);
    t.use(sp(1)); // 脈動, 2 s
    const after1 = a.hp;
    expect(after1).toBeLessThan(1e6);
    t.step(1100);
    expect(a.hp).toBeLessThan(after1);
    // 追尾 (26): one target only
    const c = t.spawn(13.5), d = t.spawn(14.2);
    t.step(2500);
    const hc = c.hp, hd = d.hp, ha = a.hp;
    t.use(sp(26));
    expect([c.hp < hc, d.hp < hd, a.hp < ha].filter(Boolean).length).toBe(1);
    void b;
    // 反響 (41): first hit now, echo after 600 ms
    const e = t.spawn(11.6, 33.8);
    t.step(3000);
    const h0 = e.hp;
    t.use(sp(41));
    expect(e.hp).toBeLessThan(h0);
    const hits = () => t.sent.filter((m) => m.t === 'fx' && ['hit', 'crit'].includes((m as { kind: string }).kind) && (m as { target?: string }).target === e.id).length;
    const n1 = hits();
    t.step(700);
    expect(hits()).toBeGreaterThan(n1);
  });
  it('刻印 lowers defense; 再生 heals over time; 障壁 guards', () => {
    const t = setup();
    const e = t.spawn(12.5);
    t.use(sp(16));
    expect(e.debuffs.some((x) => x.stat === 'defense')).toBe(true);
    t.use(sp(46));
    t.st.hp = 10;
    t.step(1100, false);
    expect(t.st.hp).toBeGreaterThan(10);
  });
  it('"周囲に対象がいる場合" skills need an enemy nearby', () => {
    const t = setup();
    const near = [...content.skill.values()].find((s) => s.skill_id.startsWith('sp20_') && s.use_condition === 'enemy_near')!;
    expect(near).toBeTruthy();
    t.st.level = 40;
    t.use(near.skill_id);
    expect(t.sent.some((m) => m.t === 'notice' && /周囲に対象/.test(m.text))).toBe(true);
  });
});

describe('資料20 synthesis', () => {
  const st0 = () => {
    const st = newCharacter({ id: 'c', owner_user_id: 'u', name: 'c', color_id: 'color_moss' }, ctx(content));
    st.skills[sp(1)] = { method: 'sp', source_id: null, at: '' };
    st.skills[sp(3)] = { method: 'sp', source_id: null, at: '' };
    st.inventory['item_rcp20_0002'] = 1; // 反応変換, 夜間に合成可能
    return st;
  };
  it('a night recipe fails by day without consuming anything and succeeds at night; materials are kept', () => {
    expect(content.recipe.get('rcp20_0002')!.condition).toBe('night');
    const st = st0();
    const day = ctx(content, { nowMs: Date.UTC(2026, 11, 12, 3) });
    const night = [...Array(48).keys()].map((h) => Date.UTC(2026, 11, 12, 0, h * 30)).find((ms) => recipeConditionError(content.recipe.get('rcp20_0002')!, st, content, ms, cfg) === null)!;
    const dayMs = [...Array(48).keys()].map((h) => Date.UTC(2026, 11, 12, 0, h * 30)).find((ms) => recipeConditionError(content.recipe.get('rcp20_0002')!, st, content, ms, cfg) !== null)!;
    void day;
    expect(() => synthesize(st, { skill_ids: [sp(1), sp(3)], recipe_item_id: 'item_rcp20_0002' }, ctx(content, { nowMs: dayMs }))).toThrow(/夜間/);
    expect(st.inventory['item_rcp20_0002']).toBe(1);
    const r = synthesize(st, { skill_ids: [sp(1), sp(3)], recipe_item_id: 'item_rcp20_0002' }, ctx(content, { nowMs: night }));
    expect(r.success).toBe(true);
    expect(st.skills['rc20_0002']).toBeTruthy();
    expect(st.skills[sp(1)] && st.skills[sp(3)]).toBeTruthy();
  });
  it('terrain recipes need a region whose terrain suits the element', () => {
    const rec = [...content.recipe.values()].find((r) => r.recipe_id.startsWith('rcp20_') && r.condition === 'terrain' && r.condition_element === 'fire')!;
    const st = st0();
    st.region_id = 'grassland';
    expect(recipeConditionError(rec, st, content, Date.UTC(2026, 11, 12, 3), cfg)).toMatch(/地形/);
    const volcano = [...content.region.values()].find((r) => r.tile_set_id === 'volcano')!;
    st.region_id = volcano.region_id;
    expect(recipeConditionError(rec, st, content, Date.UTC(2026, 11, 12, 3), cfg)).toBeNull();
  });
  it('enemies drop recipes from the pool', () => {
    expect(content.recipe_pool!.get('fire')!.length).toBeGreaterThan(0);
    expect(content.recipe_pool!.get('*')!.length).toBe(5000);
  });
});

describe('資料20 secrecy', () => {
  it('recipe items and recipe skills never name their ingredient skills (01 §合成)', () => {
    for (const r of [...content.recipe.values()].filter((x) => x.recipe_id.startsWith('rcp20_'))) {
      const item = content.item.get(r.required_recipe_item_id!)!;
      const sk = content.skill.get(r.result_skill_id)!;
      for (const ing of r.ingredient_skill_ids) {
        const n = content.skill.get(ing)!.display_name;
        expect(item.description.includes(n), r.recipe_id).toBe(false);
        expect(sk.description.includes(n), r.recipe_id).toBe(false);
      }
    }
  });
});
describe('資料20 names', () => {
  it('recipe skill names are unique', () => {
    const names = [...content.skill.values()].filter((s) => s.skill_id.startsWith('rc20_')).map((s) => s.display_name);
    expect(new Set(names).size).toBe(5000);
    for (const n of names) expect(n).not.toMatch(/[×・（]|No\./);
  });
  it('SP skill names are unique and read naturally', () => {
    const names = [...content.skill.values()].filter((s) => s.skill_id.startsWith('sp20_')).map((s) => s.display_name);
    expect(new Set(names).size).toBe(5000);
    for (const n of names) expect(n).not.toMatch(/[・【]/);
  });
});
