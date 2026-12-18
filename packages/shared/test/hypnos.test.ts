import { describe, expect, it } from 'vitest';
import {
  World, newExplored, mulberry32, newCharacter, passable, dreamAnswers, DREAM_KEYS, MOON_NAMES, ALTAR_CLUES, evolutionOverview, conditionCtx, addItem,
  type TransferDest, type ServerMsg, type DungeonDef, type PlayerEnt,
} from '../src/index.ts';
import { bundle, cfg, ctx, emptyAccountRecords } from './helpers.ts';

// イベント「ヒュプノスの試練」 (docs/spec/21): dream gimmicks, HP-1 immortality, awakening, the single reward.
const content = bundle();
const D = content.dungeon.get('dungeon_hypnos_dream') as DungeonDef;
const EV = content.event.get('event_hypnos_trial')!;
const IN_EVENT = Date.parse(EV.start_at) + 3600_000;

function room(floor: number, opts: { noSpawns?: boolean } = {}) {
  const d: DungeonDef = opts.noSpawns ? { ...D, floors: D.floors.map((f) => ({ ...f, spawn_rules: [] })) } : D;
  const sent: { to: string; m: ServerMsg }[] = [];
  const transfers: TransferDest[] = [];
  let t = IN_EVENT;
  const w = new World({
    instanceId: `dungeon:${D.dungeon_id}:${floor}:g`, kind: 'dungeon', region: content.region.get(D.region_id)!, dungeon: d, floor, entryNonce: 1,
    content, cfg, rng: mulberry32(7), now: t,
    host: { send: (to, m) => sent.push({ to, m }), markDirty() {}, markAccountDirty() {}, transfer: (_i, x) => transfers.push(x), audit() {} },
  });
  const add = (id: string) => {
    const st = newCharacter({ id, owner_user_id: `u_${id}`, name: id, color_id: 'color_moss' }, ctx(content));
    st.dungeon = { dungeon_id: D.dungeon_id, floor };
    st.level = 100;
    return w.addPlayer(st, emptyAccountRecords(), newExplored(40, 32), { id: null, members: [] });
  };
  const at = (p: PlayerEnt, pt: { x: number; y: number }) => { p.st.pos = { x: pt.x + 0.5, y: pt.y + 0.5 }; };
  const step = (ms: number) => { for (let k = 0; k < ms; k += 50) { t += 50; w.tick(t); } };
  const last = (to: string, t2: ServerMsg['t']) => [...sent].reverse().find((s) => s.to === to && s.m.t === t2)?.m;
  return { w, sent, transfers, add, at, step, last };
}

describe('ヒュプノスの試練: data', () => {
  it('5 layers, Hypnos LV100 at the end, the only reward is his core, event-gated rift in the temple', () => {
    expect(D.floor_count).toBe(5);
    expect(D.floors.map((f) => f.dream?.title)).toEqual(['微睡みの庭園', '忘却の回廊', '逆さ時計の湖', '偽りの月宮', '眠りの祭壇']);
    const boss = content.enemy.get(D.floors[4]!.boss_enemy_id!)!;
    expect(boss.display_name).toBe('ヒュプノス');
    expect(boss.level_range).toEqual([100, 100]);
    expect(boss.awakening).toBeTruthy();
    expect(boss.drops).toEqual([]);
    expect(boss.exp_reward).toBe(0);
    expect(D.floors.flatMap((f) => f.first_clear_reward)).toEqual([{ item_id: 'item_core_hypnos', qty: 1 }]);
    expect(D.floors.flatMap((f) => f.chests)).toEqual([]);
    for (const f of D.floors) for (const r of f.spawn_rules) { const e = content.enemy.get(r.enemy_id)!; expect(e.drops).toEqual([]); expect(e.exp_reward).toBe(0); }
    const rift = content.region.get('region_temple')!.dungeon_entrances.find((x) => x.dungeon_id === D.dungeon_id)!;
    expect(rift.event_id).toBe('event_hypnos_trial');
    expect(EV.reward_items).toEqual([{ item_id: 'item_core_hypnos', qty: 1 }]);
  });

  it('every dream point is on a walkable tile', () => {
    for (let fl = 1; fl <= 5; fl++) {
      const { w } = room(fl, { noSpawns: true });
      const dr = D.floors[fl - 1]!.dream!;
      const pts = [...(dr.shard ? [dr.shard] : []), ...dr.signs, ...(dr.echo ? [dr.echo.point, ...dr.echo.glyphs] : []), ...(dr.moons ?? []), ...(dr.altar ?? [])];
      for (const pt of pts) expect(passable(w.map.tiles[pt.y * w.map.width + pt.x]!, ['ground']), `${fl}:${pt.id}`).toBe(true);
    }
  });

  it('調べる: a dream point outside the entry view joins the POI list once walked into view (owner bug 2026-12-15)', () => {
    const { w, sent, add, at, step } = room(1, { noSpawns: true });
    const p = add('a');
    const shard = D.floors[0]!.dream!.shard!;
    const ids = () => ([...sent].reverse().find((s) => s.to === 'a' && s.m.t === 'pois')?.m as Extract<ServerMsg, { t: 'pois' }> | undefined)?.pois.map((x) => x.id) ?? [];
    expect(w.poisFor(p).map((x) => x.id)).not.toContain('dream_shard');
    at(p, { x: shard.x - 2, y: shard.y });
    w.handle('a', { t: 'move', dir: 'right', seq: 1 });
    step(300);
    w.handle('a', { t: 'move', dir: null, seq: 2 });
    expect(ids()).toContain('dream_shard');
    w.handle('a', { t: 'interact' });
    expect(sent.some((s) => s.to === 'a' && s.m.t === 'puzzle' && s.m.title === shard.label)).toBe(true);
  });

  it('answers differ between characters but never change for one character', () => {
    expect(dreamAnswers('a')).toEqual(dreamAnswers('a'));
    const many = new Set(Array.from({ length: 30 }, (_, i) => JSON.stringify(dreamAnswers(`c${i}`))));
    expect(many.size).toBeGreaterThan(10);
    const a = dreamAnswers('a');
    expect([...a.echo].sort()).toEqual(['水滴', '足音', '鐘', '風'].sort());
  });

  it('the core opens the 夢界神 evolution from the dream-themed species (shown with its real name)', () => {
    const st = newCharacter({ id: 'z', owner_user_id: 'u_z', name: 'z', color_id: 'color_moss' }, ctx(content));
    st.species_id = 'sp_dem_014'; st.level = 50;
    const acc = emptyAccountRecords();
    let r = evolutionOverview(st, acc, content, cfg, conditionCtx(st, ctx(content))).find((x) => x.to.species_id === 'sp_hypnos_dreamgod')!;
    expect(r.ready).toBe(false);
    expect(r.required_items[0]!.name).toBe('ヒュプノスの進化核');
    addItem(st, 'item_core_hypnos', 1, ctx(content));
    r = evolutionOverview(st, acc, content, cfg, conditionCtx(st, ctx(content))).find((x) => x.to.species_id === 'sp_hypnos_dreamgod')!;
    expect(r.ready).toBe(true);
  });
});

describe('ヒュプノスの試練: gimmicks', () => {
  it('reality shard: registered once and shared with everyone in the instance', () => {
    const r = room(1, { noSpawns: true });
    const a = r.add('a'), b = r.add('b');
    r.at(a, D.floors[0]!.dream!.shard!);
    r.w.handle('a', { t: 'interact' });
    expect(a.st.claimed).toContain(DREAM_KEYS.shard(1));
    expect(b.st.claimed).toContain(DREAM_KEYS.shard(1));
  });

  it('dream echo: stepping in the heard order opens the stairs; a wrong glyph sends you back and resets', () => {
    const r = room(2, { noSpawns: true });
    const p = r.add('a');
    const dr = D.floors[1]!.dream!;
    const order = dreamAnswers('a').echo;
    const glyph = (s: string) => dr.echo!.glyphs.find((g) => g.sound === s)!;
    // stairs are closed until the echo is solved
    r.at(p, r.w.stairs!);
    expect(() => r.w.handleStrict('a', { t: 'interact' })).toThrow(/残響/);
    // the echo point plays the order as subtitles
    r.at(p, dr.echo!.point);
    r.w.handle('a', { t: 'interact' });
    const shown = r.last('a', 'puzzle') as Extract<ServerMsg, { t: 'puzzle' }>;
    expect(shown.lines.join()).toContain(order.map((x) => `「${x}」`).join(' → '));
    // wrong second glyph
    r.at(p, glyph(order[0]!)); r.w.handle('a', { t: 'interact' });
    r.at(p, glyph(order[2]!)); r.w.handle('a', { t: 'interact' });
    expect(p.st.pos).toEqual({ x: 3.5, y: 3.5 });
    expect(p.dreamEcho).toBe(0);
    for (const s of order) { r.at(p, glyph(s)); r.w.handle('a', { t: 'interact' }); }
    expect(p.st.claimed).toContain(DREAM_KEYS.echo);
    r.at(p, r.w.stairs!);
    r.w.handle('a', { t: 'interact' });
    expect(r.transfers).toEqual([{ kind: 'dungeon', dungeon_id: D.dungeon_id, floor: 3 }]);
  });

  it('false moons: each false moon shows a physical contradiction; choosing one pushes you back, the true one breaks the seal', () => {
    const r = room(4, { noSpawns: true });
    const p = r.add('a');
    const a = dreamAnswers('a');
    const moons = D.floors[3]!.dream!.moons!;
    const wrong = (a.moon + 1) % 4;
    r.at(p, moons[wrong]!); r.w.handle('a', { t: 'interact' });
    const obs = r.last('a', 'puzzle') as Extract<ServerMsg, { t: 'puzzle' }>;
    expect(obs.title).toBe(MOON_NAMES[wrong]);
    expect(obs.lines.join()).toMatch(/映っていない|影を落としていない|逆向き/);
    r.w.handle('a', { t: 'puzzle_answer', key: `moon:${wrong}`, choice: 'choose' });
    expect(p.st.claimed).not.toContain(DREAM_KEYS.moon);
    expect(p.st.pos).toEqual({ x: 3.5, y: 3.5 });
    // answering from far away is refused
    expect(() => r.w.handleStrict('a', { t: 'puzzle_answer', key: `moon:${a.moon}`, choice: 'choose' })).toThrow();
    r.at(p, moons[a.moon]!);
    r.w.handle('a', { t: 'puzzle_answer', key: `moon:${a.moon}`, choice: 'choose' });
    expect(p.st.claimed).toContain(DREAM_KEYS.moon);
  });

  it('the clock sign records the time clue', () => {
    const r = room(3, { noSpawns: true });
    const p = r.add('a');
    r.at(p, D.floors[2]!.dream!.signs.find((s) => s.clue === 'clock')!);
    r.w.handle('a', { t: 'interact' });
    expect(p.st.claimed).toContain(DREAM_KEYS.clock);
    expect((r.last('a', 'puzzle') as Extract<ServerMsg, { t: 'puzzle' }>).lines.join()).toContain(dreamAnswers('a').clock);
  });
});

function solvedBefore(p: PlayerEnt) {
  p.st.claimed.push(DREAM_KEYS.echo, DREAM_KEYS.moon, DREAM_KEYS.clock, ...[1, 2, 3, 4].map(DREAM_KEYS.shard));
}

describe('ヒュプノスの試練: boss', () => {
  const bossOf = (w: World) => [...(w as unknown as { enemies: Map<string, { def: { enemy_id: string }; hp: number; maxHp: number; awake?: string; x: number; y: number }> }).enemies.values()].find((e) => e.def.enemy_id === 'enemy_hypnos')!;
  const hit = (w: World, p: PlayerEnt, dmg: number) => (w as unknown as { damageEnemy: (e: unknown, d: number, by: PlayerEnt, c: boolean) => void }).damageEnemy(bossOf(w), dmg, p, false);

  it('HP stops at 1 against every kind of damage until the four conditions are met; then he restores full HP and can be defeated and only the core is given, on every clear', () => {
    const r = room(5);
    const p = r.add('a');
    (p as unknown as { iframesUntil: number }).iframesUntil = Number.MAX_SAFE_INTEGER; // Hypnos now kills in one hit (owner 2026-12-18)
    r.step(200); // spawns Hypnos
    const b = bossOf(r.w);
    expect(b.awake).toBe('sleeping');
    hit(r.w, p, b.maxHp * 5);
    expect(b.hp).toBe(1);
    expect(b.awake).toBe('immortal');
    hit(r.w, p, 1e9);
    expect(b.hp).toBe(1);
    // damage over time keeps the floor too
    (b as unknown as { statuses: Map<string, { until: number; nextTick: number }> }).statuses.set('poison', { until: Number.MAX_SAFE_INTEGER, nextTick: 0 });
    r.step(3000);
    expect(bossOf(r.w).hp).toBe(1);
    // the altar refuses clues the player does not have
    const alt = D.floors[4]!.dream!.altar!;
    r.at(p, alt.find((x) => x.slot === 'memory')!);
    r.w.handle('a', { t: 'interact' });
    expect((r.last('a', 'puzzle') as Extract<ServerMsg, { t: 'puzzle' }>).options.length).toBe(1);
    // gather the other conditions, then place the four clues
    solvedBefore(p);
    const ans = dreamAnswers('a');
    const correct = { memory: ans.echo[0], time: ans.clock, shadow: MOON_NAMES[ans.moon], reality: '落ち続ける石' } as const;
    for (const a of alt) {
      r.at(p, a);
      r.w.handle('a', { t: 'interact' });
      const q = r.last('a', 'puzzle') as Extract<ServerMsg, { t: 'puzzle' }>;
      expect(q.key).toBe(`altar:${a.slot}`);
      expect(q.options.map((o) => o.label)).toContain(correct[a.slot]);
      expect(bossOf(r.w).awake).not.toBe('awakened');
      r.w.handle('a', { t: 'puzzle_answer', key: q.key, choice: correct[a.slot]! });
    }
    expect(p.st.claimed).toContain(DREAM_KEYS.altar);
    expect(bossOf(r.w).awake).toBe('awakened');
    expect(r.sent.some((s) => s.m.t === 'notice' && /目が開いた/.test(s.m.text))).toBe(true);
    expect(bossOf(r.w).hp).toBe(bossOf(r.w).maxHp); // owner decision 2026-12-15: full HP on awakening
    const before = { ...p.st.inventory }, exp = p.st.experience, lv = p.st.level;
    hit(r.w, p, bossOf(r.w).maxHp + 1);
    expect(bossOf(r.w)).toBeUndefined();
    const gained = Object.entries(p.st.inventory).filter(([k, v]) => v !== (before[k] ?? 0));
    expect(gained).toEqual([['item_core_hypnos', 1]]);
    expect([p.st.experience, p.st.level]).toEqual([exp, lv]);
    expect((r.w as unknown as { drops: Map<string, unknown> }).drops.size).toBe(0);
    // owner decision 2026-12-16: a second clear in a new instance gives the core again
    const r2 = room(5);
    const p2 = r2.add('a');
    p2.st.claimed = [...p.st.claimed];
    p2.st.inventory = { ...p.st.inventory };
    r2.step(200);
    hit(r2.w, p2, 1e9);
    r2.w.checkAwakening();
    hit(r2.w, p2, 1e9);
    expect(bossOf(r2.w)).toBeUndefined();
    expect(p2.st.inventory.item_core_hypnos).toBe(2);
  });

  it('a wrong clue on the altar pushes the player back and places nothing', () => {
    const r = room(5, { noSpawns: true });
    const p = r.add('a');
    solvedBefore(p);
    const al = D.floors[4]!.dream!.altar!.find((x) => x.slot === 'time')!;
    r.at(p, al);
    const wrong = ['三時', '五時', '七時', '十時'].find((x) => x !== dreamAnswers('a').clock)!;
    r.w.handle('a', { t: 'puzzle_answer', key: 'altar:time', choice: wrong });
    expect(p.st.pos).toEqual({ x: 3.5, y: 3.5 });
    expect(p.st.claimed).not.toContain(DREAM_KEYS.altar);
    expect(ALTAR_CLUES.time.label).toBe('逆さ時計の時刻');
  });

  it('progress is shared: a party member who solved the conditions lets the boss awaken for everyone present', () => {
    const r = room(5);
    const a = r.add('a'), b = r.add('b');
    r.step(200);
    a.st.claimed.push(DREAM_KEYS.altar, DREAM_KEYS.echo, DREAM_KEYS.moon, ...[1, 2, 3, 4].map(DREAM_KEYS.shard));
    hit(r.w, b, 1e9);
    expect(bossOf(r.w).awake).toBe('awakened');
    const snap = r.w.snapshotFor(b) as Extract<ServerMsg, { t: 's' }>;
    expect(snap.you.dream).toMatchObject({ echo: true, moon: true, altar: true, shards: 4 });
  });

  it('mind attacks cannot chain: the same status cannot be reapplied during its immunity time', () => {
    const r = room(5, { noSpawns: true });
    const p = r.add('a');
    r.w.applyStatus('a', 'paralysis', 1, 1000, 6000);
    expect(p.statuses.has('paralysis')).toBe(true);
    r.step(1200);
    expect(p.statuses.has('paralysis')).toBe(false);
    r.w.applyStatus('a', 'paralysis', 1, 1000, 6000);
    expect(p.statuses.has('paralysis')).toBe(false);
    r.step(6000);
    r.w.applyStatus('a', 'paralysis', 1, 1000, 6000);
    expect(p.statuses.has('paralysis')).toBe(true);
  });

  it('the rift (event entrance) is shown and usable from the start of the (permanent) event and never before', () => {
    const region = { ...content.region.get('region_temple')!, spawn_rules: [], boss_points: [] };
    const rift = region.dungeon_entrances.find((x) => x.dungeon_id === D.dungeon_id)!;
    for (const [now, open] of [[IN_EVENT, true], [Date.parse('2099-01-01T00:00:00Z'), true], [Date.parse(EV.start_at) - 1000, false]] as const) {
      const transfers: TransferDest[] = [];
      const w = new World({
        instanceId: 'field:region_temple:0', kind: 'field', region, content, cfg, rng: mulberry32(3), now,
        host: { send() {}, markDirty() {}, markAccountDirty() {}, transfer: (_i, d) => transfers.push(d), audit() {} },
      });
      const st = newCharacter({ id: 'a', owner_user_id: 'u_a', name: 'a', color_id: 'color_moss' }, ctx(content));
      st.pos = { x: rift.x + 0.5, y: rift.y + 0.5 };
      const p = w.addPlayer(st, emptyAccountRecords(), newExplored(region.width, region.height), { id: null, members: [] });
      expect(w.poisFor(p).some((x) => x.id === rift.id)).toBe(open);
      w.handle('a', { t: 'dungeon_enter', dungeon_id: D.dungeon_id, floor: 1 });
      expect(transfers.length).toBe(open ? 1 : 0);
    }
  });
});
