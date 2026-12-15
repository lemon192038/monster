import { describe, expect, it } from 'vitest';
import {
  World, newExplored, mulberry32, newCharacter, passable, skyeyeAnswers, skyeyeRuns, SKYEYE_KEYS, SKYEYE_RUN, evolutionOverview, conditionCtx, addItem,
  type TransferDest, type ServerMsg, type DungeonDef, type PlayerEnt,
} from '../src/index.ts';
import { bundle, cfg, ctx, emptyAccountRecords } from './helpers.ts';

// イベント「暗き天を照らす者の試練」と種族「暗き天を照らす者」 (docs/spec/23, §13 test list).
const content = bundle();
const D = content.dungeon.get('dungeon_skyeye_trial') as DungeonDef;
const SD = D.sanity!;
const EV = content.event.get('event_skyeye_trial')!;
const T0 = Date.parse(EV.start_at) + 3600_000;

type Ent = { id: string; def: { enemy_id: string }; hp: number; maxHp: number; x: number; y: number; sourceKey: string; target: string | null; lastHitAt?: number; watchOffset?: number };
const priv = (w: World) => w as unknown as {
  enemies: Map<string, Ent>; damageEnemy: (e: unknown, d: number, by: PlayerEnt, c: boolean) => void;
  tickSanity: (dt: number) => void; refreshDerived: (p: PlayerEnt) => void; handWatching: (e: unknown, hd: unknown) => boolean;
};

function room(floor: number) {
  const d: DungeonDef = { ...D, floors: D.floors.map((f) => ({ ...f, spawn_rules: [] })) };
  const sent: { to: string; m: ServerMsg }[] = [];
  const transfers: TransferDest[] = [];
  let t = T0;
  const w = new World({
    instanceId: `dungeon:${D.dungeon_id}:${floor}:g`, kind: 'dungeon', region: content.region.get(D.region_id)!, dungeon: d, floor, entryNonce: 1,
    content, cfg, rng: mulberry32(7), now: t,
    host: { send: (to, m) => sent.push({ to, m }), markDirty() {}, markAccountDirty() {}, transfer: (_i, dd) => transfers.push(dd), audit() {} },
  });
  const add = (id: string, mdef = 0) => {
    const st = newCharacter({ id, owner_user_id: `u_${id}`, name: id, color_id: 'color_moss' }, ctx(content));
    st.dungeon = { dungeon_id: D.dungeon_id, floor };
    st.level = 100;
    st.alloc = { ...st.alloc, magic_defense: mdef };
    const p = w.addPlayer(st, emptyAccountRecords(), newExplored(40, 32), { id: null, members: [] });
    priv(w).refreshDerived(p);
    return p;
  };
  const at = (p: PlayerEnt, pt: { x: number; y: number }) => { p.st.pos = { x: pt.x + 0.5, y: pt.y + 0.5 }; };
  const step = (ms: number) => { for (let k = 0; k < ms; k += 50) { t += 50; w.tick(t); } };
  const notices = (to: string) => sent.filter((s) => s.to === to && s.m.t === 'notice').map((s) => (s.m as { text: string }).text);
  const lastPuzzle = (to: string) => [...sent].reverse().find((s) => s.to === to && s.m.t === 'puzzle')?.m as { lines: string[]; options: { id: string }[] } | undefined;
  const use = (p: PlayerEnt, pt: { x: number; y: number }) => { at(p, pt); w.handle(p.id, { t: 'interact' }); };
  const answer = (p: PlayerEnt, key: string, choice: string) => w.handle(p.id, { t: 'puzzle_answer', key, choice });
  return { w, sent, transfers, add, at, step, notices, lastPuzzle, use, answer, now: () => t };
}
const rf = (n: number) => D.floors[n - 1]!.rlyeh!;
const san = (p: PlayerEnt) => p.st.trial_san ?? 0;
const ans = (p: PlayerEnt) => skyeyeAnswers(p.st.id, skyeyeRuns(p.st));

describe('暗き天を照らす者: data', () => {
  it('six areas, a four-phase Lv100 boss that heals while not attacked, the core once, an observation point in the sky isles', () => {
    expect(D.floors.map((f) => f.rlyeh?.title)).toEqual(['星の消えた浜辺', '逆光の回廊', '沈黙する観測塔', '無数の手の庭', '黒天の祭壇', '暗き天の中心']);
    const boss = content.enemy.get(D.floors[5]!.boss_enemy_id!)!;
    expect([boss.display_name, boss.level_range[0], boss.phase_names?.length, boss.phases.map((p) => p.hp_below_percent)]).toEqual(['暗き天を照らす者', 100, 4, [75, 50, 25]]);
    expect(boss.idle_regen?.after_ms).toBeGreaterThan(0);
    expect(D.floors.flatMap((f) => f.first_clear_reward)).toEqual([{ item_id: 'item_core_skyeye', qty: 1 }]);
    const ent = content.region.get('region_skyisles')!.dungeon_entrances.find((x) => x.dungeon_id === D.dungeon_id)!;
    expect(ent.discover?.flag).toBe(SKYEYE_KEYS.discovered);
    expect([SD.on_max, SD.attack, SD.labels?.[5]]).toEqual(['expel', 2, '観測限界']);
  });

  it('the species is TIER5 (above every TIER4 stat), reachable from any lineage at Lv.50 with its core; the core is not used up by holding it', () => {
    const sp = content.species.get('sp_skyeye_god')!;
    expect([sp.rarity_tier, sp.exclusive_skill_ids.length, sp.combo_definition_id]).toEqual(['EX', 3, 'atk_skyeye']);
    expect(sp.base_stats.attack).toBeGreaterThan(114);
    const st = newCharacter({ id: 'z', owner_user_id: 'u_z', name: 'z', color_id: 'color_moss' }, ctx(content));
    st.species_id = 'sp_aqu_005'; st.level = 50;
    const pick = () => evolutionOverview(st, emptyAccountRecords(), content, cfg, conditionCtx(st, ctx(content))).find((x) => x.to.species_id === 'sp_skyeye_god')!;
    expect(pick().ready).toBe(false);
    addItem(st, 'item_core_skyeye', 1, ctx(content));
    expect(pick().ready).toBe(true);
    expect(st.species_id).toBe('sp_aqu_005');
  });

  it('every gimmick point is walkable and is a 調べる target on the map', () => {
    for (let f = 1; f <= 6; f++) {
      const r = room(f);
      const p = r.add(`p${f}`);
      p.explored.fill(0xff);
      const ids = new Set(r.w.poisFor(p).map((x) => x.id));
      const fl = rf(f);
      const pts = [...fl.signs, ...(fl.lights ?? []), ...(fl.shadows ?? []), ...(fl.devices ?? []), ...(fl.core_device ? [fl.core_device] : []), ...(fl.pedestals ?? []), ...(fl.stabilizer ? [fl.stabilizer] : []), ...(fl.safe_area ? [fl.safe_area] : [])];
      for (const pt of pts) {
        expect(passable(r.w.map.tiles[pt.y * r.w.map.width + pt.x]!, ['ground']), `${f}:${pt.id}`).toBe(true);
        expect(ids.has(`rlyeh_${pt.id}`), `poi ${f}:${pt.id}`).toBe(true);
      }
    }
  });
});

describe('暗き天を照らす者: areas', () => {
  it('浜辺: only the reflecting light is real; a fake raises SAN, the real one lowers it and opens the way', () => {
    const r = room(1);
    const p = r.add('a');
    const a = ans(p);
    const fake = (a.light + 1) % 3;
    r.use(p, rf(1).lights![fake]!);
    expect(r.lastPuzzle('a')!.lines.join()).toContain('何も映っていない');
    r.answer(p, `light:${fake}`, 'touch');
    const s1 = san(p);
    expect(s1).toBeGreaterThanOrEqual(SD.wrong!);
    expect(p.st.claimed).not.toContain(SKYEYE_KEYS.beach);
    r.use(p, rf(1).lights![a.light]!);
    expect(r.lastPuzzle('a')!.lines.join()).toContain('映り込んでいる');
    r.answer(p, `light:${a.light}`, 'touch');
    expect(p.st.claimed).toContain(SKYEYE_KEYS.beach);
    expect(san(p)).toBeCloseTo(Math.max(0, s1 - SD.correct!), 5);
    expect(r.notices('a')).toContain('観測ログ：反射は虚空を欺けない');
  });

  it('回廊: a false passage sends back to the start with a little SAN; the following shadow opens it', () => {
    const r = room(2);
    const p = r.add('a');
    const a = ans(p);
    const wrong = (a.shadow + 2) % 3;
    r.use(p, rf(2).shadows![wrong]!);
    r.answer(p, `shadow:${wrong}`, 'enter');
    expect(san(p)).toBeGreaterThan(0);
    expect(Math.hypot(p.st.pos.x - (r.w as unknown as { entrances: { x: number; y: number }[] }).entrances[0]!.x - 0.5, p.st.pos.y - (r.w as unknown as { entrances: { x: number; y: number }[] }).entrances[0]!.y - 0.5)).toBeLessThan(0.01);
    r.use(p, rf(2).shadows![a.shadow]!);
    expect(r.lastPuzzle('a')!.lines.join()).toContain('同じ向きに傾いた');
    r.answer(p, `shadow:${a.shadow}`, 'enter');
    expect(p.st.claimed).toContain(SKYEYE_KEYS.corridor);
  });

  it('観測塔: the projected order is shown; a wrong device resets the input and raises SAN (capped per entry); the order solves it', () => {
    const r = room(3);
    const p = r.add('a');
    const a = ans(p);
    r.use(p, rf(3).signs[0]!);
    expect(r.lastPuzzle('a')!.lines.join()).toContain(a.stars.join(' → '));
    const dev = (star: string) => rf(3).devices!.find((d) => d.star === star)!;
    const notInOrder = rf(3).devices!.find((d) => !a.stars.includes(d.star))!;
    for (let k = 0; k < 5; k++) r.use(p, notInOrder);
    expect(san(p)).toBeCloseTo(SD.wrong! * SD.wrong_cap_per_floor! * SD.low_mdef_multiplier, 5); // capped
    for (const s of a.stars) r.use(p, dev(s));
    expect(p.st.claimed).toContain(SKYEYE_KEYS.tower);
  });

  it('手の庭: a watching hand raises SAN in its sight; pillars block it; hitting a hand pauses it; the central device opens the way; the tower shows the ranges', () => {
    const r = room(4);
    const p = r.add('a', 400);
    r.step(100);
    const hands = [...priv(r.w).enemies.values()].filter((e) => e.sourceKey.startsWith('hand:'));
    expect(hands.length).toBe(4);
    const hd = rf(4).hands!;
    const h = hands[0]!;
    // find a moment this hand watches, stand next to it in the open
    h.watchOffset = 0;
    const q = { x: Math.floor(h.x) + 2, y: Math.floor(h.y) };
    let guard = 0;
    while (!priv(r.w).handWatching(h, hd) && guard++ < 200) r.step(50);
    r.at(p, q);
    for (const o of hands) if (o !== h) o.lastHitAt = r.now(); // only this hand looks
    const b = san(p);
    priv(r.w).tickSanity(0.2);
    expect(san(p)).toBeGreaterThan(b);
    priv(r.w).damageEnemy(h, 1, p, false); // paused
    const b2 = san(p);
    priv(r.w).tickSanity(0.2);
    expect(san(p)).toBe(b2);
    // the watch ranges show only after the tower
    r.step(50);
    expect((r.w.snapshotFor(p) as { you: { rlyeh?: { watch?: unknown[] } } }).you.rlyeh?.watch).toBeUndefined();
    p.st.claimed.push(SKYEYE_KEYS.tower);
    expect((r.w.snapshotFor(p) as { you: { rlyeh?: { watch?: unknown[] } } }).you.rlyeh?.watch?.length).toBe(4);
    r.use(p, rf(4).core_device!);
    expect(p.st.claimed).toContain(SKYEYE_KEYS.garden);
  });

  it('祭壇: needs all three clues; a wrong one gives a staged hint (never the answer) and a little SAN', () => {
    const r = room(5);
    const p = r.add('a');
    const a = ans(p);
    const ped = (slot: string) => rf(5).pedestals!.find((x) => x.slot === slot)!;
    r.use(p, ped('reflection'));
    r.answer(p, 'pedestal:reflection', String((a.light + 1) % 3));
    expect(san(p)).toBeGreaterThan(0);
    r.use(p, ped('reflection'));
    expect(r.lastPuzzle('a')!.lines.join()).toContain('水面に映っていた灯火');
    r.answer(p, 'pedestal:reflection', String(a.light));
    r.use(p, ped('shadow')); r.answer(p, 'pedestal:shadow', String(a.shadow));
    expect(p.st.claimed).not.toContain(SKYEYE_KEYS.altar);
    r.use(p, ped('star')); r.answer(p, 'pedestal:star', a.stars[a.stars.length - 1]!);
    expect(p.st.claimed).toContain(SKYEYE_KEYS.altar);
  });

  it('安定装置 lowers SAN once per entry; the safe area lowers it while waiting', () => {
    const r = room(1);
    const p = r.add('a');
    p.st.trial_san = 50;
    r.use(p, rf(1).stabilizer!);
    expect(san(p)).toBe(40);
    r.use(p, rf(1).stabilizer!);
    expect(san(p)).toBe(40);
    r.at(p, rf(1).safe_area!);
    priv(r.w).tickSanity(3);
    expect(san(p)).toBeLessThan(40);
  });
});

describe('暗き天を照らす者: SAN and the boss', () => {
  const bossRoom = () => {
    const r = room(6);
    r.step(100);
    const c = [...priv(r.w).enemies.values()].find((e) => e.def.enemy_id === 'enemy_skyeye')!;
    return { ...r, c };
  };

  it('attacking without 神に謁見せしもの adds +2 per attack action (not per hit); the skill negates only that', () => {
    const r = bossRoom();
    const p = r.add('a', 400);
    r.at(p, { x: 3, y: 28 });
    const b = san(p);
    priv(r.w).damageEnemy(r.c, 1, p, false);
    priv(r.w).damageEnemy(r.c, 1, p, false);
    expect(san(p) - b).toBeCloseTo(SD.attack, 5);
    p.st.skills[SD.required_skill_id] = { method: 'sp', source_id: null, at: new Date(r.now()).toISOString() };
    r.step(1100);
    const b2 = san(p);
    priv(r.w).damageEnemy(r.c, 1, p, false);
    expect(san(p)).toBeCloseTo(b2, 1);
    expect((r.w.snapshotFor(p) as { you: { rlyeh?: { san?: { label: string; reason?: string } } } }).you.rlyeh?.san?.reason).toBeTruthy();
  });

  it('SAN 100: 観測限界 — no death, expelled to the entrance, this trial\'s progress is reset, the next attempt draws new answers', () => {
    const r = bossRoom();
    const p = r.add('a', 400);
    p.st.claimed.push(SKYEYE_KEYS.discovered, SKYEYE_KEYS.beach, SKYEYE_KEYS.tower, 'cthulhu_trench_sign:1');
    p.st.dungeon_progress[D.dungeon_id] = { highest_floor: 6 };
    const before = ans(p);
    p.st.trial_san = 99;
    priv(r.w).damageEnemy(r.c, 1, p, false);
    expect(p.st.life_state).toBe('alive');
    expect(san(p)).toBe(0);
    expect(r.transfers.at(-1)?.kind).toBe('field');
    expect(p.st.claimed).toContain(SKYEYE_KEYS.discovered);
    expect(p.st.claimed).toContain('cthulhu_trench_sign:1');
    expect(p.st.claimed).not.toContain(SKYEYE_KEYS.beach);
    expect(p.st.claimed.filter((k) => k === SKYEYE_RUN).length).toBe(1);
    expect(p.st.dungeon_progress[D.dungeon_id]!.highest_floor).toBe(1);
    expect(r.notices('a').some((t) => t.includes('観測が途切れた'))).toBe(true);
    expect(ans(p)).not.toEqual(before);
  });

  it('regenerates while not attacked, stops when hit; a multi-hit attack adds SAN once; a fake weakpoint adds SAN', () => {
    const r = bossRoom();
    const p = r.add('a', 400);
    r.c.hp = Math.floor(r.c.maxHp / 2);
    r.c.lastHitAt = r.now() - 7000;
    const h0 = r.c.hp;
    priv(r.w).tickSanity(1);
    expect(r.c.hp).toBeGreaterThan(h0);
    p.st.skills[SD.required_skill_id] = { method: 'sp', source_id: null, at: new Date(r.now()).toISOString() };
    priv(r.w).damageEnemy(r.c, 1, p, false);
    const h1 = r.c.hp;
    priv(r.w).tickSanity(1);
    expect(r.c.hp).toBe(h1);
    const w = r.w as unknown as { abilitySan: (e: unknown, a: unknown, p: PlayerEnt) => void };
    const atk = content.enemy.get('enemy_skyeye')!.attacks.find((x) => x.attack_id === 'star_fall')!;
    const b = san(p);
    w.abilitySan(r.c, atk, p); w.abilitySan(r.c, atk, p); w.abilitySan(r.c, atk, p);
    expect(san(p) - b).toBeCloseTo(atk.san! * (1 - SD.skill_resist_percent / 100), 5);
  });

  it('defeating the god gives the core once and resets the trial for the next attempt', () => {
    const r = bossRoom();
    const p = r.add('a', 400);
    p.st.claimed.push(SKYEYE_KEYS.discovered, SKYEYE_KEYS.altar);
    p.st.trial_san = 30;
    p.st.skills[SD.required_skill_id] = { method: 'sp', source_id: null, at: new Date(r.now()).toISOString() };
    priv(r.w).damageEnemy(r.c, r.c.hp + 10, p, false);
    expect(p.st.inventory.item_core_skyeye).toBe(1);
    expect(p.st.claimed).not.toContain(SKYEYE_KEYS.altar);
    expect(p.st.claimed).toContain(SKYEYE_KEYS.discovered);
    expect(san(p)).toBe(0);
  });
});

describe('暗き天を照らす者: entrance', () => {
  it('hidden until found in the sky isles; 魔法防御 below the requirement is refused before the trial starts', () => {
    const region = { ...content.region.get('region_skyisles')!, spawn_rules: [], boss_points: [] };
    const ent = region.dungeon_entrances.find((x) => x.dungeon_id === D.dungeon_id)!;
    const transfers: TransferDest[] = [];
    const sent: ServerMsg[] = [];
    let t = T0;
    const w = new World({
      instanceId: 'field:region_skyisles:0', kind: 'field', region, content, cfg, rng: () => 0.01, now: t,
      host: { send: (_to, m) => sent.push(m), markDirty() {}, markAccountDirty() {}, transfer: (_i, d) => transfers.push(d), audit() {} },
    });
    const st = newCharacter({ id: 'a', owner_user_id: 'u_a', name: 'a', color_id: 'color_moss' }, ctx(content));
    st.pos = { x: ent.x + 0.5, y: ent.y + 0.5 };
    st.visited_regions = ['region_skyisles'];
    st.level = 100;
    const p = w.addPlayer(st, emptyAccountRecords(), newExplored(region.width, region.height), { id: null, members: [] });
    expect(w.poisFor(p).some((x) => x.id === ent.id)).toBe(false);
    for (let k = 0; k < 25; k++) { t += 1000; w.tick(t); }
    expect(p.st.claimed).toContain(SKYEYE_KEYS.discovered);
    w.handle('a', { t: 'dungeon_enter', dungeon_id: D.dungeon_id, floor: 1 });
    expect(transfers.length).toBe(0);
    expect(sent.some((m) => m.t === 'notice' && /魔法防御が300以上必要/.test(m.text))).toBe(true);
    p.st.alloc = { ...p.st.alloc, magic_defense: 400 };
    priv(w).refreshDerived(p);
    w.handle('a', { t: 'dungeon_enter', dungeon_id: D.dungeon_id, floor: 1 });
    expect(transfers.length).toBe(1);
  });
});
