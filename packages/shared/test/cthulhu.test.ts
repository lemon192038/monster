import { describe, expect, it } from 'vitest';
import {
  World, newExplored, mulberry32, newCharacter, passable, rlyehAnswers, RLYEH_KEYS, FLOW_WAVEFORMS, evolutionOverview, conditionCtx, addItem, tideAt,
  type TransferDest, type ServerMsg, type DungeonDef, type PlayerEnt, type EnemyAttackDef,
} from '../src/index.ts';
import { bundle, cfg, ctx, emptyAccountRecords } from './helpers.ts';

// イベント「クトゥルフの試練」 (docs/spec/22): areas, gimmicks, gatekeeper, Cthulhu, reward, discovery.
const content = bundle();
const D = content.dungeon.get('dungeon_cthulhu_rlyeh') as DungeonDef;
const EV = content.event.get('event_cthulhu_trial')!;
const T0 = Date.parse(EV.start_at) + 3600_000;

type Ent = { id: string; def: { enemy_id: string; display_name: string }; hp: number; maxHp: number; x: number; y: number; phase: number; sourceKey: string; target: string | null; state: string; windup: unknown; recoverUntil: number; expireAt?: number };
const priv = (w: World) => w as unknown as {
  enemies: Map<string, Ent>; damageEnemy: (e: unknown, d: number, by: PlayerEnt, c: boolean) => void; resolveEnemyAttack: (e: unknown) => void;
  onWindupStart: (e: unknown, a: EnemyAttackDef, t: PlayerEnt) => void; barriers: unknown[]; impacts: { hitAt: number }[]; tideHoldUntil: number;
};

function room(floor: number, opts: { noSpawns?: boolean; t?: number } = {}) {
  const d: DungeonDef = opts.noSpawns ? { ...D, floors: D.floors.map((f) => ({ ...f, spawn_rules: [] })) } : D;
  const sent: { to: string; m: ServerMsg }[] = [];
  let t = opts.t ?? T0;
  const w = new World({
    instanceId: `dungeon:${D.dungeon_id}:${floor}:g`, kind: 'dungeon', region: content.region.get(D.region_id)!, dungeon: d, floor, entryNonce: 1,
    content, cfg, rng: mulberry32(11), now: t,
    host: { send: (to, m) => sent.push({ to, m }), markDirty() {}, markAccountDirty() {}, transfer() {}, audit() {} },
  });
  const add = (id: string) => {
    const st = newCharacter({ id, owner_user_id: `u_${id}`, name: id, color_id: 'color_moss' }, ctx(content));
    st.dungeon = { dungeon_id: D.dungeon_id, floor };
    st.level = 100;
    return w.addPlayer(st, emptyAccountRecords(), newExplored(40, 32), { id: null, members: [] });
  };
  const at = (p: PlayerEnt, pt: { x: number; y: number }) => { p.st.pos = { x: pt.x + 0.5, y: pt.y + 0.5 }; };
  const step = (ms: number) => { for (let k = 0; k < ms; k += 50) { t += 50; w.tick(t); } };
  const now = () => t;
  const last = (to: string, t2: ServerMsg['t']) => [...sent].reverse().find((s) => s.to === to && s.m.t === t2)?.m;
  const notices = (to: string) => sent.filter((s) => s.to === to && s.m.t === 'notice').map((s) => (s.m as { text: string }).text);
  const use = (p: PlayerEnt, pt: { x: number; y: number }) => { at(p, pt); w.handle(p.id, { t: 'interact' }); };
  const answer = (p: PlayerEnt, key: string, choice: string) => w.handle(p.id, { t: 'puzzle_answer', key, choice });
  return { w, sent, add, at, step, now, last, notices, use, answer };
}
const rf = (n: number) => D.floors[n - 1]!.rlyeh!;
const stairs = { x: 36, y: 28 };

describe('クトゥルフの試練: data', () => {
  it('seven areas, gatekeeper, Lv100 Cthulhu with three forms, the core as the first-defeat reward, hidden entrance in the deep sea', () => {
    expect(D.floors.map((f) => f.rlyeh?.title)).toEqual(['沈黙の海溝', '沈没都市ネメア', '潮汐機関区', '星辰観測殿', '深淵の門', 'ルルイエ外縁', '旧き神の祭壇']);
    const boss = content.enemy.get(D.floors[6]!.boss_enemy_id!)!;
    expect([boss.display_name, boss.level_range[0], boss.phase_names?.length]).toEqual(['クトゥルフ', 100, 3]);
    expect(boss.awakening).toBeUndefined(); // no HP-1 / dream rules (§0)
    expect(D.floors.flatMap((f) => f.first_clear_reward)).toEqual([{ item_id: 'item_core_cthulhu', qty: 1 }]);
    expect(content.enemy.get(D.floors[4]!.boss_enemy_id!)!.display_name).toBe('深淵の門番');
    const ent = content.region.get('region_deepsea')!.dungeon_entrances.find((x) => x.dungeon_id === D.dungeon_id)!;
    expect(ent.discover?.flag).toBe(RLYEH_KEYS.discovered);
    expect(EV.reward_items.map((x) => x.item_id)).not.toContain('item_core_hypnos');
  });

  it('every gimmick point is on a walkable tile', () => {
    for (let fl = 1; fl <= 7; fl++) {
      const { w } = room(fl, { noSpawns: true });
      const r = rf(fl);
      const pts = [...r.signs, ...(r.records ?? []), ...(r.valves ?? []), ...(r.mirrors ?? []), ...(r.doors ?? []), ...(r.anchors ?? []), ...(r.pillars ?? []), ...(r.stones ?? []), ...(r.bonus ? [r.bonus] : [])];
      for (const pt of pts) expect(passable(w.map.tiles[pt.y * w.map.width + pt.x]!, ['ground']), `${fl}:${pt.id}`).toBe(true);
    }
  });

  it('the core is not used up by holding it; it opens the 旧神 candidate at evolution', () => {
    const st = newCharacter({ id: 'z', owner_user_id: 'u_z', name: 'z', color_id: 'color_moss' }, ctx(content));
    st.species_id = 'sp_aqu_005'; st.level = 50;
    const pick = () => evolutionOverview(st, emptyAccountRecords(), content, cfg, conditionCtx(st, ctx(content))).find((x) => x.to.species_id === 'sp_cthulhu_oldgod')!;
    expect(pick().ready).toBe(false);
    addItem(st, 'item_core_cthulhu', 1, ctx(content));
    expect(pick().ready).toBe(true);
    expect(st.species_id).toBe('sp_aqu_005');
  });
});

describe('クトゥルフの試練: exploration gimmicks', () => {
  it('海溝: the stairs open after the three signs; the area-cleared flag is saved; the current carries players', () => {
    const r = room(1, { noSpawns: true });
    const p = r.add('a');
    r.use(p, stairs);
    expect(r.notices('a').at(-1)).toMatch(/3つの標識/);
    for (const s of rf(1).signs) r.use(p, s);
    const x0 = 20.5; p.st.pos = { x: x0, y: 16.5 };
    r.step(1000);
    expect(p.st.pos.x).toBeGreaterThan(x0 + 0.3); // weak lateral flow
    r.use(p, stairs);
    expect(p.st.claimed).toContain(RLYEH_KEYS.trench);
    expect(p.st.dungeon?.floor).toBe(2);
  });

  it('沈没都市: three city records open the way; the tablet records the resonance order', () => {
    const r = room(2, { noSpawns: true });
    const p = r.add('a');
    for (const rec of rf(2).records!) r.use(p, rec);
    r.use(p, rf(2).signs.find((s) => s.id === 'tablet')!);
    const lines = (r.last('a', 'puzzle') as { lines: string[] }).lines.join('');
    for (const m of rlyehAnswers('a').stones) expect(lines).toContain(m);
    expect(p.st.claimed).toContain(RLYEH_KEYS.tablet);
    r.use(p, stairs);
    expect(p.st.dungeon?.floor).toBe(3);
  });

  it('潮汐記憶機関: wrong order → strong backflow and an extra enemy, no progress lost; the waveform order solves it', () => {
    const r = room(3, { noSpawns: true });
    const p = r.add('a');
    const a = rlyehAnswers('a');
    r.use(p, rf(3).signs[0]!);
    expect((r.last('a', 'puzzle') as { lines: string[] }).lines.join('')).toContain(a.tide.map((f) => FLOW_WAVEFORMS[f]).join(' → '));
    const valve = (f: string) => rf(3).valves!.findIndex((v) => v.flow === f);
    const wrong = rf(3).valves!.findIndex((v) => v.flow !== a.tide[0]);
    const before = priv(r.w).enemies.size;
    r.use(p, rf(3).valves![wrong]!); r.answer(p, `valve:${wrong}`, 'open');
    expect(r.notices('a').at(-1)).toMatch(/逆流/);
    expect(priv(r.w).enemies.size).toBe(before + 1);
    for (const f of a.tide) { const i = valve(f); r.use(p, rf(3).valves![i]!); r.answer(p, `valve:${i}`, 'open'); }
    expect(p.st.claimed).toContain(RLYEH_KEYS.tide);
  });

  it('星辰反射盤 and 認識ずれ回廊: wrong settings reset or send back to the entry only; the clues solve them', () => {
    const r = room(4, { noSpawns: true });
    const p = r.add('a');
    const a = rlyehAnswers('a');
    const ms = rf(4).mirrors!;
    const wrongDir = ['北', '東', '南', '西'].find((d) => d !== a.mirrors[0])!;
    const before = priv(r.w).enemies.size;
    r.use(p, ms[0]!); r.answer(p, 'mirror:0', wrongDir);
    for (const k of [1, 2]) { r.use(p, ms[k]!); r.answer(p, `mirror:${k}`, a.mirrors[k]!); }
    expect(priv(r.w).enemies.size).toBe(before + 1); // 守護像が起動
    expect(p.st.claimed).not.toContain(RLYEH_KEYS.star);
    for (const k of [0, 1, 2]) { r.use(p, ms[k]!); r.answer(p, `mirror:${k}`, a.mirrors[k]!); }
    expect(p.st.claimed).toContain(RLYEH_KEYS.star);
    const doors = rf(4).doors!;
    r.use(p, doors[1 - a.door]!); r.answer(p, `door:${1 - a.door}`, 'enter');
    expect(p.st.pos).toEqual({ x: 3.5, y: 3.5 });
    expect(p.st.claimed).toContain(RLYEH_KEYS.star); // kept
    r.use(p, doors[a.door]!); r.answer(p, `door:${a.door}`, 'enter');
    expect(p.st.claimed).toContain(RLYEH_KEYS.perception);
  });

  it('三つの錨点: any order, each needs its record and its moment; stabilised anchors are kept', () => {
    const phaseMs = rf(6).tide_arena!.phase_ms;
    let t = T0; while (tideAt(t, phaseMs).phase !== 'ebb') t += 500;
    const r = room(6, { noSpawns: true, t });
    const p = r.add('a');
    const a = rlyehAnswers('a');
    const an = (k: string) => rf(6).anchors!.find((x) => x.anchor === k)!;
    r.use(p, an('memory'));
    expect((r.last('a', 'puzzle') as { lines: string[] }).lines.join('')).toMatch(/認識補正片/);
    p.st.claimed.push(RLYEH_KEYS.tide, RLYEH_KEYS.star, RLYEH_KEYS.perception);
    // memory first (順番は自由)
    r.use(p, an('memory')); r.answer(p, 'anchor:memory', a.crest);
    expect(p.st.claimed).toContain(RLYEH_KEYS.anchorMemory);
    // tide: refused while the water flows, accepted when it stops
    r.use(p, an('tide')); r.answer(p, 'anchor:tide', 'start');
    expect(p.st.claimed).not.toContain(RLYEH_KEYS.anchorTide);
    while (tideAt(r.now(), phaseMs).phase !== 'still') r.step(250);
    r.use(p, an('tide')); r.answer(p, 'anchor:tide', 'start');
    expect(p.st.claimed).toContain(RLYEH_KEYS.anchorTide);
    while (r.now() % 9000 >= 2000) r.step(250);
    r.use(p, an('star')); r.answer(p, 'anchor:star', 'start');
    expect(p.st.claimed).toContain(RLYEH_KEYS.anchorStar);
    r.use(p, stairs);
    expect(p.st.dungeon?.floor).toBe(7);
  });

  it('深淵の呼び声 (optional): the tablet order opens the bonus room; a wrong stone resets and adds one enemy', () => {
    const r = room(6, { noSpawns: true });
    const p = r.add('a');
    const a = rlyehAnswers('a');
    const stone = (m: string) => rf(6).stones!.find((s) => s.mark === m)!;
    r.use(p, rf(6).bonus!);
    expect(p.st.inventory['item_rlyeh_fragment'] ?? 0).toBe(0);
    const before = priv(r.w).enemies.size;
    r.use(p, stone(a.stones[1]!));
    expect(priv(r.w).enemies.size).toBe(before + 1);
    for (const m of a.stones) r.use(p, stone(m));
    expect(p.st.claimed).toContain(RLYEH_KEYS.resonance);
    r.use(p, rf(6).bonus!);
    expect(p.st.inventory['item_rlyeh_fragment']).toBe(2);
  });
});

describe('クトゥルフの試練: gatekeeper and Cthulhu', () => {
  const find = (w: World, id: string) => [...priv(w).enemies.values()].find((e) => e.def.enemy_id === id)!;

  it('深淵の門番: the seal holds HP until both pillars are activated; defeating it saves the flag and opens the gate', () => {
    const r = room(5);
    const p = r.add('a');
    r.step(200);
    const g = find(r.w, 'enemy_abyss_gatekeeper');
    priv(r.w).damageEnemy(g, 1e9, p, false);
    expect(g.hp).toBe(Math.ceil(g.maxHp * 0.33));
    r.use(p, rf(5).pillars![0]!);
    priv(r.w).damageEnemy(g, 1e9, p, false);
    expect(g.hp).toBe(Math.ceil(g.maxHp * 0.33));
    r.use(p, rf(5).pillars![1]!);
    priv(r.w).damageEnemy(g, 1e9, p, false);
    expect(p.st.claimed).toContain(RLYEH_KEYS.gatekeeper);
    r.use(p, stairs);
    expect(p.st.dungeon?.floor).toBe(6);
  });

  it('潮汐位相 push players, 封鎖線 blocks movement for a while, the phase name follows HP', () => {
    const phaseMs = rf(7).tide_arena!.phase_ms;
    let t = T0; while (tideAt(t, phaseMs).phase !== 'rising' || tideAt(t, phaseMs).msToNext < 4000) t += 250;
    const r = room(7, { t });
    const p = r.add('a');
    r.step(100);
    const c = find(r.w, 'enemy_cthulhu');
    p.st.pos = { x: 33.5, y: 16.5 };
    r.step(600);
    expect(p.st.pos.x).toBeLessThan(33.3); // 満ちる: toward the centre
    // tentacle barrier between the player and the centre
    const ten = c.def as unknown as { attacks: EnemyAttackDef[] };
    const tentacle = ten.attacks.find((a) => a.attack_id === 'tentacle')!;
    c.x = 20.5; c.y = 10.5;
    c.windup = { attack: tentacle, hitAt: r.now(), fx: 0, fy: 1, ox: 20.5, oy: 10.5, tgId: 'x' };
    priv(r.w).resolveEnemyAttack(c);
    expect(priv(r.w).barriers.length).toBe(1);
    p.st.pos = { x: 18.5, y: 15.5 };
    p.moveVec = { x: 1, y: 0 };
    r.step(400);
    expect(p.st.pos.x).toBeLessThan(20.5 - 0.5); // cannot cross the line
    p.moveVec = null;
    r.step(5200);
    expect(priv(r.w).barriers.length).toBe(0);
    // phases
    priv(r.w).damageEnemy(c, Math.ceil(c.maxHp * 0.4), p, false);
    const snap = r.w.snapshotFor(p) as { you: { boss_state?: string } };
    c.target = p.id;
    expect((r.w.snapshotFor(p) as { you: { boss_state?: string } }).you.boss_state).toBe('第2形態：目覚めし旧神');
    expect(snap).toBeTruthy();
  });

  it('星辰照準 lands later at fixed points; the star record shows them from the start; decoys only fake and vanish', () => {
    const r = room(7);
    const p = r.add('a');
    const q = r.add('b');
    q.st.claimed.push(RLYEH_KEYS.star, RLYEH_KEYS.perception);
    r.step(100);
    const c = find(r.w, 'enemy_cthulhu');
    const atk = (id: string) => (c.def as unknown as { attacks: EnemyAttackDef[] }).attacks.find((a) => a.attack_id === id)!;
    c.target = p.id;
    p.st.pos = { x: 10.5, y: 16.5 }; q.st.pos = { x: 11.5, y: 16.5 };
    c.windup = { attack: atk('star_aim'), hitAt: r.now() + 1200, fx: -1, fy: 0, ox: c.x, oy: c.y, tgId: 't' };
    priv(r.w).onWindupStart(c, atk('star_aim'), p);
    expect(priv(r.w).impacts.length).toBe(3);
    const tgOf = (pl: PlayerEnt) => (r.w.snapshotFor(pl) as { tg: { id: string }[] }).tg.filter((x) => x.id.startsWith('im')).length;
    expect(tgOf(q)).toBe(3); // record holder sees them at once
    expect(tgOf(p)).toBe(0);
    const hp0 = p.st.hp;
    r.step(1300);
    expect(p.st.hp).toBeLessThan(hp0);
    // decoys
    c.windup = { attack: atk('rift'), hitAt: r.now() + 1300, fx: -1, fy: 0, ox: c.x, oy: c.y, tgId: 'r' };
    priv(r.w).onWindupStart(c, atk('rift'), p);
    const decoys = [...priv(r.w).enemies.values()].filter((e) => e.sourceKey.startsWith('decoy:'));
    expect(decoys.length).toBe(2);
    const es = (pl: PlayerEnt) => (r.w.snapshotFor(pl) as { e: { id: string; ripple?: boolean; faint?: boolean; name?: string }[] }).e;
    expect(es(p).filter((e) => e.ripple).map((e) => e.id)).toEqual([c.id]); // only the real one ripples
    expect(es(q).filter((e) => e.faint).length).toBe(2);
    expect(es(p).filter((e) => e.faint).length).toBe(0);
    const d0 = decoys[0]!;
    d0.windup = { attack: (d0.def as unknown as { attacks: EnemyAttackDef[] }).attacks[0]!, hitAt: r.now(), fx: 1, fy: 0, ox: p.st.pos.x, oy: p.st.pos.y, tgId: 'f' };
    const hp1 = p.st.hp;
    priv(r.w).resolveEnemyAttack(d0);
    expect(p.st.hp).toBe(hp1);
    r.step(9500);
    expect([...priv(r.w).enemies.values()].filter((e) => e.sourceKey.startsWith('decoy:')).length).toBe(0);
  });

  it('最終大技: tide stills, only closed rings protect, it never kills, a survivor opens the god; the core is given on every clear', () => {
    const r = room(7);
    const p = r.add('a');
    const q = r.add('b');
    r.step(100);
    const c = find(r.w, 'enemy_cthulhu');
    const atk = (c.def as unknown as { attacks: EnemyAttackDef[] }).attacks.find((a) => a.attack_id === 'authority')!;
    c.windup = { attack: atk, hitAt: r.now() + 4000, fx: 1, fy: 0, ox: c.x, oy: c.y, tgId: 'u' };
    priv(r.w).onWindupStart(c, atk, p);
    const zones = (r.w.snapshotFor(p) as { you: { rlyeh: { safe: { x: number; y: number; fake: boolean }[]; tide: { phase: string } } } }).you.rlyeh;
    expect(zones.safe.filter((z) => !z.fake).length).toBe(3);
    expect(zones.safe.filter((z) => z.fake).length).toBe(2);
    expect(zones.tide.phase).toBe('静止');
    const real = zones.safe.find((z) => !z.fake)!, fake = zones.safe.find((z) => z.fake)!;
    p.st.pos = { x: real.x, y: real.y }; q.st.pos = { x: fake.x, y: fake.y };
    const hp = p.st.hp;
    q.st.hp = 5;
    priv(r.w).resolveEnemyAttack(c);
    expect(p.st.hp).toBe(hp);
    expect(q.st.life_state).toBe('alive');
    expect(q.st.hp).toBe(1); // never the last point
    expect(c.recoverUntil).toBeGreaterThanOrEqual(r.now() + 4000);
    priv(r.w).damageEnemy(c, 1e9, p, false);
    for (const x of [p, q]) {
      expect(x.st.inventory['item_core_cthulhu']).toBe(1);
      expect(x.st.claimed).toEqual(expect.arrayContaining([RLYEH_KEYS.boss, RLYEH_KEYS.reward]));
    }
    // owner decision 2026-12-16: a second defeat (another entry) gives the core again
    const r2 = room(7);
    const p2 = r2.add('a');
    p2.st.claimed.push(...p.st.claimed);
    p2.st.inventory = { ...p.st.inventory };
    r2.step(100);
    priv(r2.w).damageEnemy(find(r2.w, 'enemy_cthulhu'), 1e9, p2, false);
    expect(p2.st.inventory['item_core_cthulhu']).toBe(2);
  });
});

describe('クトゥルフの試練: discovery', () => {
  it('沈黙の底 is hidden until 深海からの脈動 reveals it to that character, after exploring the sea areas', () => {
    const region = { ...content.region.get('region_deepsea')!, spawn_rules: [], boss_points: [] };
    const ent = region.dungeon_entrances.find((x) => x.dungeon_id === D.dungeon_id)!;
    const transfers: TransferDest[] = [];
    const sent: ServerMsg[] = [];
    let t = T0;
    const w = new World({
      instanceId: 'field:region_deepsea:0', kind: 'field', region, content, cfg, rng: () => 0.01, now: t,
      host: { send: (_to, m) => sent.push(m), markDirty() {}, markAccountDirty() {}, transfer: (_i, d) => transfers.push(d), audit() {} },
    });
    const st = newCharacter({ id: 'a', owner_user_id: 'u_a', name: 'a', color_id: 'color_moss' }, ctx(content));
    st.pos = { x: ent.x + 0.5, y: ent.y + 0.5 };
    st.visited_regions = ['region_deepsea'];
    st.temp_traits = { swim: T0 + 3_600_000 };
    const p = w.addPlayer(st, emptyAccountRecords(), newExplored(region.width, region.height), { id: null, members: [] });
    const tick = (ms: number) => { for (let k = 0; k < ms; k += 1000) { t += 1000; w.tick(t); } };
    tick(130_000);
    expect(w.poisFor(p).some((x) => x.id === ent.id)).toBe(false); // the coast has not been explored yet
    p.st.visited_regions.push('region_coast');
    tick(130_000);
    expect(p.st.claimed).toContain(RLYEH_KEYS.discovered);
    expect(sent.some((m) => m.t === 'notice' && /まだ終わっていない都市/.test(m.text))).toBe(true);
    expect(w.poisFor(p).some((x) => x.id === ent.id)).toBe(true);
    w.handle('a', { t: 'dungeon_enter', dungeon_id: D.dungeon_id, floor: 1 });
    expect(transfers.length).toBe(1);
  });
});

describe('クトゥルフの試練: SAN値 (2026-12-15)', () => {
  const SD = D.sanity!;
  const sanRoom = () => {
    const r = room(7, { noSpawns: true });
    r.step(100); // the god appears at the centre of the altar
    const c = [...priv(r.w).enemies.values()].find((e) => e.def.enemy_id === 'enemy_cthulhu') as Ent & { lastHitAt?: number };
    const add = (id: string, mdef = 0) => {
      const p = r.add(id);
      p.st.alloc = { ...p.st.alloc, magic_defense: mdef };
      (r.w as unknown as { refreshDerived: (p: PlayerEnt) => void }).refreshDerived(p);
      return p;
    };
    const tick = (dt: number) => (r.w as unknown as { tickSanity: (dt: number) => void }).tickSanity(dt);
    return { ...r, c, addP: add, tick };
  };
  const san = (p: PlayerEnt) => p.st.trial_san ?? 0;

  it('first sight, attacks without 神に謁見せしもの, low 魔法防御 multiplies; the skill stops attack SAN', () => {
    const r = sanRoom();
    const weak = r.addP('weak'), strong = r.addP('strong', 400);
    expect(weak.stats.magic_defense).toBeLessThan(SD.mdef_threshold);
    expect(strong.stats.magic_defense).toBeGreaterThanOrEqual(SD.mdef_threshold);
    r.at(weak, { x: 20, y: 6 }); r.at(strong, { x: 6, y: 16 }); // seen, outside the aura
    r.tick(0.01);
    expect(san(weak)).toBeGreaterThanOrEqual(SD.first_sight * SD.low_mdef_multiplier);
    expect(san(strong)).toBeGreaterThanOrEqual(SD.first_sight);
    expect(san(strong)).toBeLessThan(SD.first_sight + 0.5);
    const before = san(strong);
    priv(r.w).damageEnemy(r.c, 1, strong, false);
    expect(san(strong) - before).toBeCloseTo(SD.attack, 5);
    priv(r.w).damageEnemy(r.c, 1, strong, false); // within the same second: one rise only
    expect(san(strong) - before).toBeCloseTo(SD.attack, 5);
    strong.st.skills[SD.required_skill_id] = { method: 'sp', source_id: null, at: new Date(r.now()).toISOString() };
    r.step(1100);
    const b2 = san(strong);
    priv(r.w).damageEnemy(r.c, 1, strong, false);
    expect(san(strong)).toBeCloseTo(b2, 1);
  });

  it('SAN 100: 発狂 — the character dies, the trial fails, SAN is cleared', () => {
    const r = sanRoom();
    const p = r.addP('p');
    r.at(p, { x: 20, y: 6 }); r.tick(0.01);
    p.st.trial_san = 95;
    r.step(1100);
    priv(r.w).damageEnemy(r.c, 1, p, false);
    expect(p.st.life_state).toBe('dead');
    expect(san(p)).toBe(0);
    expect(r.notices('p').some((t) => t.includes('発狂'))).toBe(true);
  });

  it('深淵の視線 is blocked by the stone pillars; 精神汚染 grows near the god; SAN is gone outside the trial', () => {
    const r = sanRoom();
    const open = r.addP('open', 400), hid = r.addP('hid', 400);
    r.at(open, { x: 30, y: 16 }); r.at(hid, { x: 10, y: 7 }); // behind the pillar at (11,8)
    r.tick(0.01);
    expect(open.sanSawBoss).toBe(true);
    expect(hid.sanSawBoss).toBeFalsy();
    const g = (p: PlayerEnt) => { r.c.target = p.id; const b = san(p); r.tick(1); return san(p) - b; };
    expect(g(open)).toBeGreaterThan(g(hid));
    const near = r.addP('near', 400);
    r.at(near, { x: 20, y: 18 }); r.tick(0.01);
    r.c.target = null;
    const bn = san(near), bo = san(open);
    r.tick(1);
    expect(san(near) - bn).toBeGreaterThan(san(open) - bo);
    // a field room drops the trial's SAN
    const st = { ...near.st, dungeon: null, trial_san: 40 };
    const fw = new World({ instanceId: 'field:x', kind: 'field', region: content.region.get('region_deepsea')!, content, cfg, rng: mulberry32(1), now: r.now(),
      host: { send() {}, markDirty() {}, markAccountDirty() {}, transfer() {}, audit() {} } });
    expect(fw.addPlayer(st, emptyAccountRecords(), newExplored(80, 80), { id: null, members: [] }).st.trial_san).toBeUndefined();
  });

  it('永劫再生: HP comes back after a while without attacks and stops when attacked', () => {
    const r = sanRoom();
    const p = r.addP('p', 400);
    r.c.hp = Math.floor(r.c.maxHp / 2);
    r.c.lastHitAt = r.now() - 6000;
    const h0 = r.c.hp;
    r.tick(1);
    expect(r.c.hp - h0).toBe(Math.floor((r.c.maxHp * 0.6) / 100));
    priv(r.w).damageEnemy(r.c, 1, p, false);
    const h1 = r.c.hp;
    r.tick(1);
    expect(r.c.hp).toBe(h1);
  });

  it('no regen while a hit lands during a form change, or while a player holds a charge (owner fix 2026-12-16)', () => {
    const r = sanRoom();
    const p = r.addP('p', 400);
    r.c.hp = Math.floor(r.c.maxHp / 2);
    r.c.lastHitAt = r.now() - 6000;
    (r.c as unknown as { transitionUntil: number }).transitionUntil = r.now() + 3000;
    priv(r.w).damageEnemy(r.c, 1000, p, false); // absorbed by the form change, still counts as attacking
    const h0 = r.c.hp;
    r.tick(1);
    expect(r.c.hp).toBe(h0);
    r.c.lastHitAt = r.now() - 6000;
    r.at(p, { x: Math.round(r.c.x) + 3, y: Math.round(r.c.y) });
    p.chargeSince = r.now() - 7000;
    r.tick(1);
    expect(r.c.hp).toBe(h0);
    p.chargeSince = null;
    r.tick(1);
    expect(r.c.hp).toBeGreaterThan(h0);
  });

  it('back at full HP the boss is back in its first form (owner fix 2026-12-16)', () => {
    const r = sanRoom();
    r.addP('p', 400);
    r.c.phase = 2;
    r.c.hp = r.c.maxHp - 1;
    r.c.lastHitAt = r.now() - 6000;
    r.tick(1);
    expect(r.c.hp).toBe(r.c.maxHp);
    expect(r.c.phase).toBe(0);
  });

  it('snapshot shows SAN and its state; the skill delays perception effects and reveals phantoms; tablets add SAN once', () => {
    const r = sanRoom();
    const p = r.addP('p', 400), q = r.addP('q', 400);
    q.st.skills[SD.required_skill_id] = { method: 'sp', source_id: null, at: new Date(r.now()).toISOString() };
    p.st.trial_san = 45; q.st.trial_san = 45;
    const sn = (x: PlayerEnt) => (r.w.snapshotFor(x) as { you: { rlyeh: { san: { value: number; label: string; effect: number; skill: boolean } } } }).you.rlyeh.san;
    expect(sn(p)).toMatchObject({ value: 45, label: '精神侵食', effect: 2, skill: false });
    expect(sn(q)).toMatchObject({ value: 45, label: '精神侵食', effect: 1, skill: true });
    const rift = (r.c.def as unknown as { attacks: EnemyAttackDef[] }).attacks.find((a) => a.attack_id === 'rift')!;
    r.at(p, { x: 20, y: 12 }); r.at(q, { x: 20, y: 20 });
    (r.c as unknown as { windup: unknown }).windup = { attack: rift, hitAt: r.now() + 1300, fx: -1, fy: 0, ox: r.c.x, oy: r.c.y, tgId: 'p' };
    priv(r.w).onWindupStart(r.c, rift, p);
    const es = (x: PlayerEnt) => (r.w.snapshotFor(x) as { e: { faint?: boolean }[] }).e;
    expect(es(q).filter((e) => e.faint).length).toBe(2);
    expect(es(p).filter((e) => e.faint).length).toBe(0);
    // learnable with SP at Lv.50
    expect(content.skill.get(SD.required_skill_id)).toMatchObject({ display_name: '神に謁見せしもの', sp_cost: 30, min_level: 50 });
    // 狂気の石碑: reading a sign raises SAN once per entry
    const t = room(1, { noSpawns: true });
    const a = t.add('a');
    a.st.alloc = { ...a.st.alloc, magic_defense: 400 };
    (t.w as unknown as { refreshDerived: (p: PlayerEnt) => void }).refreshDerived(a);
    t.use(a, rf(1).signs[0]!);
    expect(a.st.trial_san).toBe(SD.tablet);
    t.use(a, rf(1).signs[0]!);
    expect(a.st.trial_san).toBe(SD.tablet);
  });
});

describe('クトゥルフの試練: 調べる targets are on the map (2026-12-15 report)', () => {
  it('every sign, record, valve, mirror, door, anchor, pillar, stone and bonus door is a POI once explored', () => {
    for (let f = 1; f <= 7; f++) {
      const r = room(f, { noSpawns: true });
      const p = r.add(`p${f}`);
      p.explored.fill(0xff);
      const ids = new Set((r.w.poisFor(p) as { id: string }[]).map((x) => x.id));
      const fl = rf(f);
      const pts = [...fl.signs, ...(fl.records ?? []), ...(fl.valves ?? []), ...(fl.mirrors ?? []), ...(fl.doors ?? []), ...(fl.anchors ?? []), ...(fl.pillars ?? []), ...(fl.stones ?? []), ...(fl.bonus ? [fl.bonus] : [])];
      for (const pt of pts) expect(ids.has(`rlyeh_${pt.id}`), `floor ${f} ${pt.id}`).toBe(true);
    }
  });
});
