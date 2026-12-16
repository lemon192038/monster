import { describe, expect, it } from 'vitest';
import {
  World, newExplored, mulberry32, newCharacter, passable, evolutionOverview, conditionCtx, addItem,
  type TransferDest, type ServerMsg, type DungeonDef, type PlayerEnt, type EnemyAttackDef,
} from '../src/index.ts';
import { bundle, cfg, ctx, emptyAccountRecords } from './helpers.ts';

// 神格種族「トール」と「トールの試練」 (docs/spec/24, §8 確認項目).
const content = bundle();
const D = content.dungeon.get('dungeon_thor_trial') as DungeonDef;
const CG = D.charge!;
const EV = content.event.get('event_thor_trial')!;
const T0 = Date.parse(EV.start_at) + 3600_000;

type Ent = {
  id: string; def: { enemy_id: string }; hp: number; maxHp: number; x: number; y: number; phase: number; sourceKey: string; target: string | null; state: string;
  loopIdx?: number; afterLoop?: boolean; transitionUntil?: number; hasteUntil?: number; attackReady: Record<string, number>; recoverUntil: number;
  windup: { attack: EnemyAttackDef; hitAt: number; fx: number; fy: number; ox: number; oy: number; tgId: string } | null;
};
type Impact = { src: string; x: number; y: number; hitAt: number; fx?: number; fy?: number; power?: number; attack: EnemyAttackDef };
const priv = (w: World) => w as unknown as {
  enemies: Map<string, Ent>; impacts: Impact[];
  damageEnemy: (e: unknown, d: number, by: PlayerEnt, c: boolean) => void;
  damagePlayer: (o: PlayerEnt, dmg: number, crit: boolean, src: { kind: 'enemy'; by: string }, meta: { element?: string }) => void;
  refreshDerived: (p: PlayerEnt) => void; tryDodge: (p: PlayerEnt, v: { x: number; y: number } | null) => void;
  loopChoice: (e: unknown, a: EnemyAttackDef[], d: number) => EnemyAttackDef[]; enemyAttacks: (e: unknown) => EnemyAttackDef[];
  resolveEnemyAttack: (e: unknown) => void; onWindupStart: (e: unknown, a: EnemyAttackDef, t: PlayerEnt) => void; checkPhase: (e: unknown) => void;
};

function room(floor: number) {
  const d: DungeonDef = { ...D, floors: D.floors.map((f) => ({ ...f, spawn_rules: [] })) };
  const sent: { to: string; m: ServerMsg }[] = [];
  const transfers: TransferDest[] = [];
  let t = T0;
  const w = new World({
    instanceId: `dungeon:${D.dungeon_id}:${floor}:g`, kind: 'dungeon', region: content.region.get(D.region_id)!, dungeon: d, floor, entryNonce: 1,
    content, cfg, rng: mulberry32(11), now: t,
    host: { send: (to, m) => sent.push({ to, m }), markDirty() {}, markAccountDirty() {}, transfer: (_i, dd) => transfers.push(dd), audit() {} },
  });
  const add = (id: string) => {
    const st = newCharacter({ id, owner_user_id: `u_${id}`, name: id, color_id: 'color_moss' }, ctx(content));
    st.dungeon = { dungeon_id: D.dungeon_id, floor };
    st.level = 100;
    const p = w.addPlayer(st, emptyAccountRecords(), newExplored(40, 32), { id: null, members: [] });
    priv(w).refreshDerived(p);
    return p;
  };
  const at = (p: PlayerEnt, pt: { x: number; y: number }) => { p.st.pos = { x: pt.x + 0.5, y: pt.y + 0.5 }; };
  const step = (ms: number) => { for (let k = 0; k < ms; k += 50) { t += 50; w.tick(t); } };
  const notices = (to: string) => sent.filter((s) => s.to === to && s.m.t === 'notice').map((s) => (s.m as { text: string }).text);
  const use = (p: PlayerEnt, pt: { x: number; y: number }) => { at(p, pt); w.handle(p.id, { t: 'interact' }); };
  const boss = () => [...priv(w).enemies.values()].find((e) => e.sourceKey === 'dungeon_boss')!;
  return { w, sent, transfers, add, at, step, notices, use, boss, now: () => t };
}
const rf = (n: number) => D.floors[n - 1]!.rlyeh!;
const thor = content.enemy.get('enemy_thor')!;
const atk = (id: string) => thor.attacks.find((a) => a.attack_id === id)!;

describe('トール: data', () => {
  it('five areas, no SAN, a four-form Lv100 boss with the 1→1→2→3 loop, the core only on first clear, the rift on the cliff', () => {
    expect(D.floors.map((f) => f.rlyeh?.title)).toEqual(['轟天の裂け目', '雷紋の読み取り', '帰還する槌', '残像の連鎖', '嵐の王座']);
    expect(D.sanity).toBeUndefined();
    expect(CG.label).toBe('雷電支力');
    expect([thor.level_range[0], thor.phase_names?.length, thor.phases.map((p) => p.hp_below_percent)]).toEqual([100, 4, [75, 50, 25]]);
    expect(thor.attack_loop).toEqual(['thor_swing', 'thor_swing', 'thor_throw', 'thor_bolts']);
    expect(thor.phases.every((p) => (p.transition_ms ?? 0) > 0)).toBe(true);
    expect(D.floors.flatMap((f) => f.first_clear_reward)).toEqual([{ item_id: 'item_core_thor', qty: 1 }]);
    expect(D.floors[4]!.rlyeh!.time_limit_ms).toBeGreaterThan(0);
    const region = content.region.get('region_cliff')!;
    expect(region.dungeon_entrances.some((x) => x.dungeon_id === D.dungeon_id && x.discover)).toBe(true);
    expect(content.achievement.get('ach_thor')!.reward_title_ids).toEqual(['title_storm_crosser']);
    expect(content.title.get('title_storm_crosser')!.display_name).toBe('嵐を越えし者');
    // currency is a banned feature: no such drops
    expect(thor.drops.map((d) => d.item_id).sort()).toEqual(['item_thor_echo', 'item_thor_iron']);
  });

  it('the species is TIER5 with 雷神の器 and ten skills; reachable from any lineage at Lv.50 with 王雷の核', () => {
    const sp = content.species.get('sp_thor_god')!;
    expect([sp.rarity_tier, sp.combo_definition_id, sp.asset_set_id]).toEqual(['EX', 'atk_thor', 'proc:thor:#2c3a5c']);
    expect(sp.base_stats.attack).toBeGreaterThan(114);
    const names = [...content.skill.values()].filter((s) => s.species_restrictions.includes('sp_thor_god')).map((s) => s.display_name);
    expect(names).toEqual(expect.arrayContaining(['雷神の器', '雷槌招来', '雷閃', '返雷の槌', '雷影分身', '双槌旋舞', '雷槍陣', '神速連撃', '天雷の裁き', '嵐の心臓', '王雷解放']));
    const st = newCharacter({ id: 'z', owner_user_id: 'u_z', name: 'z', color_id: 'color_moss' }, ctx(content));
    st.species_id = 'sp_aqu_005'; st.level = 50;
    const pick = () => evolutionOverview(st, emptyAccountRecords(), content, cfg, conditionCtx(st, ctx(content))).find((x) => x.to.species_id === 'sp_thor_god')!;
    expect(pick().ready).toBe(false);
    addItem(st, 'item_core_thor', 1, ctx(content));
    expect(pick().ready).toBe(true);
  });

  it('every gimmick point is walkable and a 調べる target; the entrance is walkable', () => {
    for (let f = 1; f <= 5; f++) {
      const r = room(f);
      const p = r.add(`p${f}`);
      p.explored.fill(0xff);
      const ids = new Set(r.w.poisFor(p).map((x) => x.id));
      for (const pt of [...rf(f).signs, ...(rf(f).rods ?? [])]) {
        expect(passable(r.w.map.tiles[pt.y * r.w.map.width + pt.x]!, ['ground']), `${f}:${pt.id}`).toBe(true);
        expect(ids.has(`rlyeh_${pt.id}`), `poi ${f}:${pt.id}`).toBe(true);
      }
    }
  });
});

describe('トール: 轟天の裂け目', () => {
  it('the stairs open only after all three 嵐の楔 are read', () => {
    const r = room(1);
    const p = r.add('a');
    const [w1, w2, w3] = rf(1).signs;
    r.use(p, w1!); r.use(p, w2!);
    expect(p.st.claimed).toEqual(expect.arrayContaining(['thor_wedge_1', 'thor_wedge_2']));
    const snap = () => (r.w.snapshotFor(p) as { you: { rlyeh?: { storm?: { wedges: { found: number; total: number } | null } } } }).you.rlyeh?.storm;
    expect(snap()?.wedges).toEqual({ found: 2, total: 3 });
    r.use(p, w3!);
    expect(snap()?.wedges).toEqual({ found: 3, total: 3 });
  });
});

describe('トール: 雷電支力', () => {
  it('lightning hits raise it, other elements do not; high charge makes lightning hurt more; it decays', () => {
    const r = room(2);
    const p = r.add('a');
    const w = priv(r.w);
    w.damagePlayer(p, 10, false, { kind: 'enemy', by: 'x' }, { element: 'fire' });
    expect(p.st.trial_charge ?? 0).toBe(0);
    p.st.hp = 99999;
    w.damagePlayer(p, 10, false, { kind: 'enemy', by: 'x' }, { element: 'thunder' });
    expect(p.st.trial_charge).toBe(CG.per_hit);
    const lo = 99999 - p.st.hp;
    p.st.hp = 99999; p.st.trial_charge = CG.high;
    w.damagePlayer(p, 10, false, { kind: 'enemy', by: 'x' }, { element: 'thunder' });
    expect(99999 - p.st.hp).toBeGreaterThan(lo);
    p.st.trial_charge = 50;
    r.step(1000);
    expect(p.st.trial_charge).toBeLessThan(50);
  });

  it('max = 帯電過多: a dodge discharges onto nearby enemies; a 避雷柱 lowers it and then waits', () => {
    const r = room(2);
    r.step(100);
    const p = r.add('a');
    const w = priv(r.w);
    const b = r.boss();
    p.st.hp = 99999; p.st.trial_charge = 95;
    w.damagePlayer(p, 1, false, { kind: 'enemy', by: 'x' }, { element: 'thunder' });
    expect(p.st.trial_charge).toBe(100);
    expect(r.notices('a').some((t) => t.includes('帯電過多'))).toBe(true);
    p.st.pos = { x: b.x + 1, y: b.y };
    const hp0 = b.hp;
    w.tryDodge(p, { x: 1, y: 0 });
    expect(b.hp).toBeLessThan(hp0);
    const rod = rf(2).rods![0]!;
    r.use(p, rod);
    expect(p.st.trial_charge).toBe(100 - CG.rod_amount);
    r.use(p, rod);
    expect(p.st.trial_charge).toBe(100 - CG.rod_amount);
    expect(r.sent.some((s) => s.to === 'a' && s.m.t === 'puzzle' && JSON.stringify(s.m).includes('秒で使える'))).toBe(true);
  });

  it('resets on leaving the trial', () => {
    const r = room(2);
    const p = r.add('a');
    p.st.trial_charge = 70;
    const region = { ...content.region.get('region_cliff')!, spawn_rules: [], boss_points: [] };
    const w2 = new World({ instanceId: 'field:region_cliff:0', kind: 'field', region, content, cfg, rng: mulberry32(1), now: T0, host: { send() {}, markDirty() {}, markAccountDirty() {}, transfer() {}, audit() {} } });
    p.st.dungeon = null;
    w2.addPlayer(p.st, emptyAccountRecords(), newExplored(region.width, region.height), { id: null, members: [] });
    expect(p.st.trial_charge).toBeUndefined();
  });
});

describe('トール: boss', () => {
  const bossRoom = () => { const r = room(5); r.step(100); const p = r.add('a'); r.at(p, { x: 20, y: 20 }); const c = r.boss(); c.target = p.id; return { ...r, p, c }; };
  const fire = (r: ReturnType<typeof bossRoom>, a: EnemyAttackDef) => {
    const c = r.c;
    c.windup = { attack: a, hitAt: r.now(), fx: r.p.st.pos.x - c.x, fy: r.p.st.pos.y - c.y, ox: c.x, oy: c.y, tgId: 't' };
    priv(r.w).onWindupStart(c, a, r.p);
    priv(r.w).resolveEnemyAttack(c);
  };

  it('normal attacks run in the fixed loop 1→1→2→3; a skill comes right after a loop attack, highest priority first', () => {
    const r = bossRoom();
    const w = priv(r.w);
    const seq: string[] = [];
    for (let k = 0; k < 5; k++) {
      const pick = w.loopChoice(r.c, w.enemyAttacks(r.c), 1)[0]!;
      seq.push(pick.attack_id);
      r.c.loopIdx = (r.c.loopIdx ?? 0) + 1;
    }
    expect(seq).toEqual(['thor_swing', 'thor_swing', 'thor_throw', 'thor_bolts', 'thor_swing']);
    r.c.phase = 2; r.c.afterLoop = true;
    expect(w.loopChoice(r.c, w.enemyAttacks(r.c), 1)[0]!.attack_id).toBe('thor_shadow_boost');
    r.c.attackReady.thor_shadow_boost = r.now() + 99999;
    expect(w.loopChoice(r.c, w.enemyAttacks(r.c), 1)[0]!.attack_id).toBe('thor_twin_spin');
  });

  it('the thrown hammer comes back on an outer path (both ways hit) and leaves Thor open; form 2 adds an afterimage of the last attack', () => {
    const r = bossRoom();
    fire(r, atk('thor_throw'));
    const back = priv(r.w).impacts.filter((i) => i.attack.attack_id === 'thor_throw');
    expect(back.length).toBe(1);
    expect(back[0]!.power).toBeLessThan(atk('thor_throw').power);
    expect(r.c.recoverUntil).toBeGreaterThanOrEqual(r.now() + atk('thor_throw').returns!.delay_ms);
    priv(r.w).impacts.length = 0;
    r.c.phase = 1;
    fire(r, atk('thor_swing'));
    const echo = priv(r.w).impacts.filter((i) => i.attack.attack_id === 'thor_swing');
    expect(echo.length).toBe(1);
    expect(echo[0]!.hitAt - r.now()).toBe(thor.phases[0]!.afterimage!.delay_ms);
    priv(r.w).impacts.length = 0;
    fire(r, atk('thor_blink')); // skills are not traced
    expect(priv(r.w).impacts.filter((i) => i.attack.attack_id === 'thor_blink').length).toBe(0);
  });

  it('form 2 marks each player\'s spot and strikes it a moment later (it does not follow)', () => {
    const r = bossRoom();
    r.c.phase = 1;
    r.step(100);
    const ps = priv(r.w).impacts.filter((i) => i.attack.attack_id === 'predict_strike');
    expect(ps.length).toBe(1);
    expect([ps[0]!.x, ps[0]!.y]).toEqual([r.p.st.pos.x, r.p.st.pos.y]);
  });

  it('form changes are untouchable and silent; 雷槍放射 fires several spokes; 神速 halves the wind-up', () => {
    const r = bossRoom();
    r.c.hp = Math.floor(r.c.maxHp * 0.7);
    priv(r.w).checkPhase(r.c);
    expect(r.c.transitionUntil).toBeGreaterThan(r.now());
    const hp = r.c.hp;
    priv(r.w).damageEnemy(r.c, 500, r.p, false);
    expect(r.c.hp).toBe(hp);
    r.c.transitionUntil = 0;
    priv(r.w).impacts.length = 0;
    fire(r, atk('thor_spears'));
    expect(priv(r.w).impacts.filter((i) => i.attack.attack_id === 'thor_spears' && i.fx !== undefined && i.hitAt === r.now()).length + priv(r.w).impacts.filter((i) => i.attack.attack_id === 'thor_spears' && i.hitAt > r.now()).length)
      .toBeGreaterThanOrEqual(atk('thor_spears').spokes!.count - 1);
    fire(r, atk('thor_haste'));
    expect(r.c.hasteUntil).toBeGreaterThan(r.now());
  });

  it('エル・トール kills outright, and comes back sooner the lower Thor\'s HP', () => {
    const r = bossRoom();
    const el = atk('el_thor');
    r.c.phase = 3;
    r.p.st.pos = { x: r.c.x, y: r.c.y + 3 };
    r.p.iframesUntil = 0;
    r.c.hp = Math.floor(r.c.maxHp * 0.24);
    fire(r, el);
    expect(r.p.st.life_state).not.toBe('alive');
    const cdHigh = r.c.attackReady.el_thor! - r.now();
    r.c.hp = Math.floor(r.c.maxHp * 0.02);
    fire(r, el);
    const cdLow = r.c.attackReady.el_thor! - r.now();
    expect(cdLow).toBeLessThan(cdHigh);
    expect(cdLow).toBeGreaterThanOrEqual(el.cooldown_by_hp!.min_ms);
  });

  it('every Thor hit (normal swing included) is lethal without enough points in 魔法防御; with them it is an ordinary hit', () => {
    const need = thor.lethal_unless_mdef_alloc!;
    expect(need).toBeGreaterThan(0);
    const r = bossRoom();
    r.c.phase = 0;
    r.p.st.pos = { x: r.c.x, y: r.c.y + 1 };
    r.p.iframesUntil = 0;
    r.p.st.alloc.magic_defense = need - 1;
    fire(r, atk('thor_swing'));
    expect(r.p.st.life_state).not.toBe('alive');
    const r2 = bossRoom();
    r2.c.phase = 0;
    r2.p.st.pos = { x: r2.c.x, y: r2.c.y + 1 };
    r2.p.iframesUntil = 0;
    r2.p.st.alloc.magic_defense = need;
    priv(r2.w).refreshDerived(r2.p);
    r2.p.st.hp = 1_000_000;
    fire(r2, atk('thor_swing'));
    expect(r2.p.st.life_state).toBe('alive');
    expect(r2.p.st.hp).toBeGreaterThan(1_000_000 - 50_000);
  });

  it('defeat gives 王雷の核 on every clear and the title 嵐を越えし者; past the time limit the trial fails', () => {
    const r = bossRoom();
    priv(r.w).damageEnemy(r.c, r.c.hp + 10, r.p, false);
    expect(r.p.st.inventory.item_core_thor).toBe(1);
    expect(r.p.account.titles).toContain('title_storm_crosser');
    const r2 = bossRoom();
    r2.p.st.claimed = [...r.p.st.claimed];
    r2.c.transitionUntil = 0;
    priv(r2.w).damageEnemy(r2.c, r2.c.hp + 10, r2.p, false);
    expect(r2.p.st.inventory.item_core_thor ?? 0).toBe(1); // owner decision 2026-12-16: every clear
    const r3 = bossRoom();
    r3.step(rf(5).time_limit_ms! + 200);
    expect(r3.transfers.at(-1)?.kind).toBe('field');
    expect(r3.notices('a').some((t) => t.includes('試練失敗'))).toBe(true);
  });
});
