import { describe, expect, it } from 'vitest';
import { World, newExplored, mulberry32, newCharacter, characterView, chargeOf, CHARGE_LEVEL_CAP, type ServerMsg } from '../src/index.ts';
import { bundle, cfg, ctx, emptyAccountRecords } from './helpers.ts';

// 資料18: race normal attacks (style, build-up, charge, lunge, knockback, lifesteal, follow-up)
const content = bundle();
const spByName = (n: string) => [...content.species.values()].find((s) => s.display_name === n)!;

function setup(speciesName: string) {
  const region = { ...content.region.get('grassland')!, spawn_rules: [], boss_points: [] };
  const sent: ServerMsg[] = [];
  let now = Date.UTC(2026, 11, 12, 12);
  const w = new World({ instanceId: 'f', kind: 'field', region, content, cfg, rng: mulberry32(5), now, host: { send: (_i, m) => sent.push(m), markDirty() {}, markAccountDirty() {}, transfer() {}, audit() {} } });
  const st = newCharacter({ id: 'a', owner_user_id: 'u_a', name: 'a', color_id: 'color_moss' }, ctx(content));
  st.species_id = spByName(speciesName).species_id;
  st.pos = { x: 11.5, y: 34.5 };
  st.level = 30;
  const p = w.addPlayer(st, emptyAccountRecords(), newExplored(region.width, region.height), { id: null, members: [] });
  w.refreshDerived(p);
  p.faceVec = { x: 1, y: 0 }; p.dir = 'right';
  const anyW = w as unknown as Record<string, (...a: unknown[]) => unknown>;
  const spawn = (x = 12.5, y = 34.5) => {
    const e = anyW.spawnEnemy!.call(w, 'enemy_small_slime', x, y, 'test', null) as { id: string; hp: number; maxHp: number; x: number; y: number; state: string; statuses: Map<string, unknown>; debuffs: { stat: string }[]; build?: Map<string, number> };
    e.hp = e.maxHp = 1e6;
    return e;
  };
  const step = (ms: number) => { for (let t = 0; t < ms; t += 50) { now += 50; w.tick(now); } };
  let seq = 0;
  const press = () => w.handle('a', { t: 'attack', down: true, seq: ++seq });
  const release = () => w.handle('a', { t: 'attack', down: false, seq: ++seq });
  const afx = () => sent.filter((m): m is Extract<ServerMsg, { t: 'afx' }> => m.t === 'afx');
  return { w, p, st, sent, spawn, step, press, release, afx, anyW };
}

describe('資料18 mapping', () => {
  it('every species has a race normal attack; names map to the expected race', () => {
    for (const sp of content.species.values()) {
      expect(sp.combo_definition_id.startsWith('atk_'), sp.display_name).toBe(true);
      expect(content.combo.get(sp.combo_definition_id), sp.combo_definition_id).toBeTruthy();
    }
    const want: Record<string, string> = {
      原始生命体: 'slime', アシッドスライム: 'slime_acid', ヒューマン: 'human', エルフ: 'elf', ドワーフ: 'dwarf', ゴブリン: 'goblin', オーク: 'orc',
      ヴァンパイア: 'vampire', スケルトン: 'skeleton', ゴースト: 'wraith', 九尾狐: 'kitsune', ドライアド: 'dryad', ワイバーン: 'dragonewt',
      アークエンジェル: 'seraph', レッサーデーモン: 'fallen', ストーンゴーレム: 'automata', トロール: 'oni', ウンディーネ: 'elemental',
    };
    for (const [n, a] of Object.entries(want)) expect(spByName(n).combo_definition_id, n).toBe(`atk_${a}`);
  });
  it('the character view shows the attack name, build-ups and charge', () => {
    const t = setup('オーク');
    const v = characterView(t.st, content, cfg);
    expect(v.normal_attack?.name).toBe('突進・薙ぎ払い');
    expect(v.normal_attack?.builds).toContain('怯み');
    expect(characterView({ ...t.st, species_id: spByName('トロール').species_id }, content, cfg).normal_attack?.charge).toBe(true);
  });
});

describe('資料18 combat', () => {
  it('the attack event carries the style; hits build up and trigger only at the threshold', () => {
    const t = setup('ゴブリン');
    const e = t.spawn(12.5);
    t.press(); t.release();
    expect(t.afx().at(-1)?.style).toBe('stab');
    const b = e.build?.get('bleed') ?? 0;
    expect(b).toBeGreaterThan(0);
    expect(b).toBeLessThan(cfg.combat.build_threshold);
    expect(e.statuses.has('bleed')).toBe(false);
    t.anyW.addBuild!.call(t.w, t.p, e, 'bleed', 500);
    expect(e.statuses.has('bleed')).toBe(true);
    expect(t.sent.some((m) => m.t === 'fx' && m.kind === 'status' && m.text === '出血')).toBe(true);
    const hp = e.hp;
    t.step(1100);
    expect(e.hp).toBeLessThan(hp); // bleed deals damage over time
  });
  it('build-up decays when hits stop', () => {
    const t = setup('ゴブリン');
    const e = t.spawn(12.5);
    t.anyW.addBuild!.call(t.w, t.p, e, 'bleed', 40);
    const b = e.build!.get('bleed')!;
    t.step(2000);
    expect(e.build!.get('bleed') ?? 0).toBeLessThan(b);
  });
  it('charge: holding longer strikes harder and farther (oni), movement is slowed while charging', () => {
    const quick = setup('トロール'); const e1 = quick.spawn(12.6);
    quick.press(); quick.release();
    const d0 = 1e6 - e1.hp;
    const full = setup('トロール'); const e2 = full.spawn(12.6);
    full.press();
    expect(full.p.chargeSince).not.toBeNull();
    full.step(1100); full.release();
    const d2 = 1e6 - e2.hp;
    expect(d0).toBeGreaterThan(0);
    expect(d2).toBeGreaterThan(d0 * 1.5);
    expect(full.afx().at(-1)?.level).toBe(2);
    // a target out of the uncharged reach is hit only when charged
    const far = setup('トロール'); const e3 = far.spawn(14.2);
    far.press(); far.release();
    expect(e3.hp).toBe(1e6);
    far.step(800); far.press(); far.step(1100); far.release();
    expect(e3.hp).toBeLessThan(1e6);
  });
  it('charge stops at 溜め 30 (owner 2026-12-16), except the uncapped 紫天照射', () => {
    const ch = content.combo.get('atk_oni')!.charge!;
    const at30 = chargeOf(ch, 10 * 60000, cfg.combat.charge_range_max), more = chargeOf(ch, 60 * 60000, cfg.combat.charge_range_max);
    expect(at30.level).toBe(CHARGE_LEVEL_CAP);
    expect(more.power).toBe(at30.power);
    expect(more.frac).toBe(1);
    const sky = [...content.combo.values()].find((c) => c.charge?.uncapped)!;
    expect(sky).toBeTruthy();
    expect(chargeOf(sky.charge!, 60 * 60000, cfg.combat.charge_range_max).level).toBeGreaterThan(CHARGE_LEVEL_CAP);
  });
  it('charge keeps rising below the cap; reach stops at the configured multiple', () => {
    const ch = content.combo.get('atk_oni')!.charge!;
    const a = chargeOf(ch, 1000, cfg.combat.charge_range_max), b = chargeOf(ch, 5000, cfg.combat.charge_range_max), c = chargeOf(ch, 14000, cfg.combat.charge_range_max);
    expect(b.power).toBeGreaterThan(a.power);
    expect(c.power).toBeGreaterThan(b.power * 2);
    expect(c.level).toBeGreaterThan(b.level);
    expect(c.range).toBe(cfg.combat.charge_range_max);
    const long = setup('トロール'); const e = long.spawn(12.6);
    long.press(); long.step(5000);
    expect(long.p.chargeSince).not.toBeNull(); // still charging, never auto-released
    long.release();
    const short = setup('トロール'); const e2 = short.spawn(12.6);
    short.press(); short.step(1100); short.release();
    expect(1e6 - e.hp).toBeGreaterThan((1e6 - e2.hp) * 2);
  });
  it('資料19: the attack event carries the family motif, tier, body size and a variant number, never the species id', () => {
    const t = setup('アークエンジェル');
    t.press(); t.release();
    const m = t.afx().at(-1)!;
    const sp = spByName('アークエンジェル');
    expect(m.motif).toBe('angel');
    expect(m.tier).toBeGreaterThanOrEqual(1);
    expect(m.bs).toBe(sp.body_size);
    expect(typeof m.vs).toBe('number');
    expect(JSON.stringify(m)).not.toContain(sp.species_id);
    const other = setup('エルフ'); other.press(); other.release();
    expect(other.afx().at(-1)!.vs).not.toBe(m.vs);
  });
  it('knockback pushes a normal enemy away; lunge moves the attacker', () => {
    const t = setup('オーク');
    const e = t.spawn(12.6);
    const x0 = t.st.pos.x, ex = e.x;
    t.press(); t.release();
    expect(t.st.pos.x).toBeGreaterThan(x0);
    expect(e.x).toBeGreaterThan(ex);
  });
  it('lifesteal restores part of the damage dealt (vampire)', () => {
    const t = setup('ヴァンパイア');
    t.spawn(12.4);
    t.st.hp = 10;
    t.press(); t.release();
    expect(t.st.hp).toBeGreaterThan(10);
  });
  it('follow-up: a fox fire chases the target hit by the second claw after a short delay (kitsune)', () => {
    const t = setup('九尾狐');
    const e = t.spawn(12.4);
    t.press(); t.release(); t.step(400); t.press(); t.release();
    const hp = e.hp;
    expect(t.afx().some((m) => m.style === 'foxfire')).toBe(false);
    t.step(300);
    expect(t.afx().some((m) => m.style === 'foxfire')).toBe(true);
    expect(e.hp).toBeLessThan(hp);
  });
});
