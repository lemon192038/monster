import { describe, expect, it } from 'vitest';
import { World, newExplored, mulberry32, TILE, type ServerMsg, type TransferDest, expToNext, grantExperience, addItem, type CharacterState, INTERACT_RADIUS } from '../src/index.ts';
import { bundle, cfg, ctx, emptyAccountRecords } from './helpers.ts';
import { newCharacter } from '../src/index.ts';

function setup(kind: 'field' | 'dungeon' = 'field') {
  const content = bundle();
  // no random spawns in tests; we place enemies manually
  const region = { ...content.region.get('grassland')!, spawn_rules: [], boss_points: [] };
  content.region.set('grassland', region);
  const sent = new Map<string, ServerMsg[]>();
  const transfers: [string, TransferDest][] = [];
  const audits: string[] = [];
  let now = Date.UTC(2026, 11, 12, 12);
  const w = new World({
    instanceId: 'field:grassland:0', kind, region, content, cfg, rng: mulberry32(7), now,
    host: {
      send: (id, m) => { (sent.get(id) ?? sent.set(id, []).get(id)!).push(m); },
      markDirty: () => {}, markAccountDirty: () => {}, transfer: (id, d) => transfers.push([id, d]), audit: (a) => audits.push(a),
    },
  });
  const add = (id: string, party: string | null = null, members: string[] = []) => {
    const st = newCharacter({ id, owner_user_id: `u_${id}`, name: id, color_id: 'color_moss' }, ctx(content));
    st.pos = { x: 11.5, y: 34.5 };
    return w.addPlayer(st, emptyAccountRecords(), newExplored(region.width, region.height), { id: party, members });
  };
  const step = (ms: number) => { for (let t = 0; t < ms; t += 50) { now += 50; w.tick(now); } };
  const spawn = (enemyId: string, x: number, y: number) => (w as unknown as { spawnEnemy: (a: string, b: number, c: number, d: string, e: null) => { id: string; hp: number; maxHp: number; x: number; y: number } }).spawnEnemy(enemyId, x, y, 'test', null);
  return { w, content, sent, transfers, audits, add, step, spawn, get now() { return now; } };
}
const msgs = (sent: Map<string, ServerMsg[]>, id: string, t: string) => (sent.get(id) ?? []).filter((m) => m.t === t);

describe('world: first-touch drops', () => {
  it('only one of two simultaneous touchers receives the drop', () => {
    const t = setup();
    const a = t.add('a'), b = t.add('b');
    t.w.drops.set('d1', { id: 'd1', item_id: 'item_herb_small', qty: 1, x: 11.5, y: 34.5, expiresAt: t.now + 60000, claimedBy: null });
    t.step(50);
    const got = [a, b].filter((p) => (p.st.inventory.item_herb_small ?? 0) > 0);
    expect(got).toHaveLength(1);
    expect(t.w.drops.size).toBe(0);
  });
});

describe('world: experience sharing', () => {
  it('splits exp equally across present party members with deterministic remainder', () => {
    const t = setup();
    const a = t.add('a', 'p1'), b = t.add('b', 'p1'), c = t.add('c', 'p1');
    const e = t.spawn('enemy_small_slime', 12.5, 34.5);
    (e as { hp: number }).hp = 1;
    const exp = t.content.enemy.get('enemy_small_slime')!.exp_reward; // 12
    a.dir = 'right';
    t.w.handle('a', { t: 'attack', down: true, seq: 1 });
    t.w.handle('a', { t: 'attack', down: false, seq: 2 });
    const gained = [a, b, c].map((p) => p.st.experience + (p.st.level > 1 ? 999 : 0));
    expect(gained.reduce((x, y) => x + y, 0)).toBe(exp);
    expect(new Set(gained).size).toBe(1);
    expect(a.st.records.defeats.enemy_small_slime).toBe(1);
    expect(b.account.discovered_species).toContain('slime_05');
  });
});

describe('world: PvP and duels', () => {
  it('PvP OFF players cannot be damaged; ON/ON can', () => {
    const t = setup();
    const a = t.add('a'), b = t.add('b');
    b.st.pos = { x: 12.3, y: 34.5 };
    a.dir = 'right';
    const hp0 = b.st.hp;
    t.w.handle('a', { t: 'attack', down: true, seq: 1 });
    t.w.handle('a', { t: 'attack', down: false, seq: 2 });
    expect(b.st.hp).toBe(hp0);
    a.st.pvp_enabled = true; b.st.pvp_enabled = true;
    t.step(1000);
    t.w.handle('a', { t: 'attack', down: true, seq: 3 });
    t.w.handle('a', { t: 'attack', down: false, seq: 4 });
    expect(b.st.hp).toBeLessThan(hp0);
  });
  it('duel requires acceptance, ends at HP 0 with no penalty and restores HP', () => {
    const t = setup();
    const a = t.add('a'), b = t.add('b');
    b.st.pos = { x: 12.3, y: 34.5 };
    t.w.handle('a', { t: 'duel_challenge', target: 'b' });
    const ch = msgs(t.sent, 'b', 'duel')[0] as Extract<ServerMsg, { t: 'duel' }>;
    expect(ch.state).toBe('challenged');
    const hpB = b.st.hp, lvB = b.st.level, invB = JSON.stringify(b.st.inventory);
    t.w.handle('b', { t: 'duel_accept', duel_id: ch.duel_id });
    b.st.hp = 1;
    a.dir = 'right';
    t.w.handle('a', { t: 'attack', down: true, seq: 1 });
    t.w.handle('a', { t: 'attack', down: false, seq: 2 });
    const end = msgs(t.sent, 'b', 'duel').at(-1) as Extract<ServerMsg, { t: 'duel' }>;
    expect(end.state).toBe('ended');
    expect(end.winner).toBe('a');
    expect(b.st.life_state).toBe('alive');
    expect(b.st.hp).toBe(hpB);
    expect(b.st.level).toBe(lvB);
    expect(JSON.stringify(b.st.inventory)).toBe(invB);
    expect(b.st.records.deaths).toBe(0);
    expect(a.st.records.duel_wins).toBe(1);
  });
});

describe('world: dodge, parry, death', () => {
  const withEnemyAttack = (input: 'none' | 'dodge' | 'parry') => {
    const t = setup();
    const a = t.add('a');
    const e = t.spawn('enemy_small_slime', 12.5, 34.5) as unknown as { hp: number; maxHp: number };
    t.step(100); // enemy notices and starts windup
    const ent = [...t.w.enemies.values()][0]!;
    expect(ent.windup).not.toBeNull();
    const hitAt = ent.windup!.hitAt;
    const hp0 = a.st.hp;
    const lead = hitAt - t.now;
    t.step(Math.max(0, lead - 100));
    if (input === 'dodge') t.w.handle('a', { t: 'dodge', dir: 'left', seq: 1 });
    if (input === 'parry') { t.w.handle('a', { t: 'attack', down: true, seq: 1 }); t.w.handle('a', { t: 'attack', down: false, seq: 2 }); }
    t.step(200);
    return { a, hp0, e, t };
  };
  it('unavoided enemy attack deals damage after a visible windup', () => {
    const { a, hp0 } = withEnemyAttack('none');
    expect(a.st.hp).toBeLessThan(hp0);
  });
  it('dodge i-frames avoid the hit', () => {
    const { a, hp0 } = withEnemyAttack('dodge');
    expect(a.st.hp).toBe(hp0);
  });
  it('attacks send display-only effect events; enemy events do not reveal which enemy it is', () => {
    const { t } = withEnemyAttack('none');
    const afx = msgs(t.sent, 'a', 'afx') as Extract<ServerMsg, { t: 'afx' }>[];
    const enemy = afx.find((m) => m.kind === 'enemy')!;
    expect(enemy).toBeTruthy();
    expect(enemy.shape).toBeTruthy();
    expect(JSON.stringify(enemy)).not.toContain('enemy_small_slime');
    expect(JSON.stringify(enemy)).not.toContain('slime_05');
    const t2 = setup();
    const p = t2.add('a');
    p.dir = 'right';
    t2.w.handle('a', { t: 'attack', down: true, seq: 1 });
    t2.w.handle('a', { t: 'attack', down: false, seq: 2 });
    const combo = (msgs(t2.sent, 'a', 'afx') as Extract<ServerMsg, { t: 'afx' }>[]).find((m) => m.kind === 'combo')!;
    expect(combo).toMatchObject({ kind: 'combo', src: 'a', step: 0, last: false, fx: 1, fy: 0 });
  });
  it('pressing attack inside the parry window negates and counters', () => {
    const { a, hp0, e } = withEnemyAttack('parry');
    expect(a.st.hp).toBe(hp0);
    expect(a.st.records.parries).toBe(1);
    expect(e.hp).toBeLessThan(e.maxHp);
  });
  it('death is processed once and offers revival; respawning without an item keeps growth and loses one learned skill', () => {
    const t = setup();
    const a = t.add('a');
    let total = 0;
    for (let l = 1; l < 10; l++) total += expToNext(l, cfg);
    grantExperience(a.st, total, ctx(t.content));
    addItem(a.st, 'item_revive_full', 1, ctx(t.content));
    a.st.skills.skill_tackle = { method: 'sp', source_id: null, at: '2026-01-01' };
    (t.w as unknown as { damagePlayer: (p: unknown, d: number, c: boolean, s: unknown) => void }).damagePlayer(a, 99999, false, { kind: 'enemy', by: 'x' });
    (t.w as unknown as { damagePlayer: (p: unknown, d: number, c: boolean, s: unknown) => void }).damagePlayer(a, 99999, false, { kind: 'enemy', by: 'x' });
    expect(a.st.records.deaths).toBe(1);
    const death = msgs(t.sent, 'a', 'death');
    expect(death).toHaveLength(1);
    expect((death[0] as Extract<ServerMsg, { t: 'death' }>).options.map((o) => o.item_id)).toEqual(['item_revive_full']);
    t.w.handle('a', { t: 'revive', item_id: null });
    expect(a.st.life_state).toBe('alive');
    expect(a.st.level).toBe(10);
    expect(a.st.skills.skill_tackle).toBeUndefined();
    expect(Object.keys(a.st.skills).length).toBeGreaterThan(0); // species skill stays
    expect(msgs(t.sent, 'a', 'notice').some((m) => (m as { text: string }).text.includes('スキル「'))).toBe(true);
    expect(a.st.inventory.item_revive_full).toBe(1);
  });
});

describe('world: fog and discovery', () => {
  it('welcome only contains explored tiles and visible POIs', () => {
    const t = setup();
    t.add('a');
    const wel = msgs(t.sent, 'a', 'welcome')[0] as Extract<ServerMsg, { t: 'welcome' }>;
    const raw = Buffer.from(wel.tiles, 'base64');
    const known = [...raw].filter((x) => x !== 255).length;
    expect(known).toBeGreaterThan(100);
    expect(known).toBeLessThan(raw.length / 4);
    expect(wel.pois.some((p) => p.kind === 'treasure' || p.kind === 'boss')).toBe(false);
    expect(wel.pois.some((p) => p.kind === 'base')).toBe(true);
  });
  it('enemy names are only sent after discovery', () => {
    const t = setup();
    const a = t.add('a');
    const sp = t.content.species.get('slime_05')!;
    sp.discovery_policy = 'on_defeat';
    t.spawn('enemy_small_slime', 16.5, 34.5);
    const snap = t.w.snapshotFor(a) as Extract<ServerMsg, { t: 's' }>;
    expect(snap.e[0]!.name).toBeUndefined();
    expect(snap.e[0]!.species_id).toBeUndefined();
    expect(JSON.stringify(snap)).not.toContain('小型スライム');
  });
});

describe('world: movement', () => {
  it('diagonal movement is normalized (never faster than straight) and invalid directions are ignored', () => {
    const t = setup();
    const a = t.add('a');
    const start = { x: 8.5, y: 37.5 }; // inside the open landmark floor around the start base
    a.st.pos = { ...start };
    t.w.handle('a', { t: 'move', dir: 'right', seq: 1 });
    t.step(300);
    const straight = Math.hypot(a.st.pos.x - start.x, a.st.pos.y - start.y);
    a.st.pos = { ...start };
    t.w.handle('a', { t: 'move', dir: 'up_right', seq: 2 });
    t.step(300);
    const dx = a.st.pos.x - start.x, dy = a.st.pos.y - start.y;
    expect(straight).toBeGreaterThan(0.3);
    expect(dx).toBeGreaterThan(0.1);
    expect(dy).toBeLessThan(-0.1);
    expect(Math.hypot(dx, dy)).toBeCloseTo(straight, 1);
    a.st.pos = { ...start };
    t.w.handle('a', { t: 'move', dir: 'sideways' as never, seq: 3 });
    t.step(300);
    expect(a.st.pos).toEqual(start);
  });
  it('the stick angle moves in any direction at the same speed; a bad angle falls back to the 8-way direction', () => {
    const t = setup();
    const a = t.add('a');
    const start = { x: 8.5, y: 37.5 };
    a.st.pos = { ...start };
    t.w.handle('a', { t: 'move', dir: 'right', seq: 1 });
    t.step(300);
    const straight = Math.hypot(a.st.pos.x - start.x, a.st.pos.y - start.y);
    for (const deg of [20, -65, 160]) {
      a.st.pos = { ...start };
      const ang = (deg * Math.PI) / 180;
      t.w.handle('a', { t: 'move', dir: 'right', a: ang, seq: 2 });
      t.step(300);
      const dx = a.st.pos.x - start.x, dy = a.st.pos.y - start.y;
      expect(Math.hypot(dx, dy)).toBeCloseTo(straight, 1);
      expect(Math.atan2(dy, dx)).toBeCloseTo(ang, 1);
    }
    for (const bad of [Number.NaN, 1e9]) {
      a.st.pos = { ...start };
      t.w.handle('a', { t: 'move', dir: 'right', a: bad, seq: 3 });
      t.step(300);
      expect(a.st.pos.y).toBeCloseTo(start.y, 5);
      expect(a.st.pos.x).toBeGreaterThan(start.x);
    }
  });
});

describe('world: transitions', () => {
  it('walking onto an exit transfers to the connected region', () => {
    const t = setup();
    const a = t.add('a');
    a.st.pos = { x: 93.5, y: 36.5 };
    t.w.handle('a', { t: 'move', dir: 'right', seq: 1 });
    t.step(400);
    expect(t.transfers[0]?.[1]).toEqual({ kind: 'field', region_id: 'forest', entrance_id: 'from_grassland' });
  });
  it('dungeon entry is limited to reached floors', () => {
    const t = setup();
    const a = t.add('a');
    a.st.pos = { x: 52.5, y: 41.5 };
    t.w.handle('a', { t: 'dungeon_enter', dungeon_id: 'cave_1', floor: 2 });
    expect(t.transfers).toHaveLength(0);
    t.w.handle('a', { t: 'dungeon_enter', dungeon_id: 'cave_1', floor: 1 });
    expect(t.transfers[0]?.[1]).toEqual({ kind: 'dungeon', dungeon_id: 'cave_1', floor: 1 });
    expect((a.st as CharacterState).dungeon_progress.cave_1?.highest_floor).toBe(1);
  });
});

describe('world: snapshot size control', () => {
  it('sends only the nearest players up to the cap, always keeps party members, omits default flags and rounds positions', () => {
    const t = setup();
    t.w.cfg = { ...cfg, world: { ...cfg.world, max_snapshot_players: 2 } };
    const me = t.add('me', 'pt', ['me', 'far_friend']);
    const offsets: [string, number][] = [['n1', 0.5], ['n2', 1], ['n3', 1.5], ['far_friend', 3]];
    for (const [id, dx] of offsets) {
      const o = id === 'far_friend' ? t.add(id, 'pt', ['me', 'far_friend']) : t.add(id);
      o.st.pos = { x: 11.5 + dx + 0.123456, y: 34.5 };
    }
    const snap = t.w.snapshotFor(me) as Extract<ServerMsg, { t: 's' }>;
    expect(snap.p.map((p) => p.id)).toEqual(['far_friend', 'n1']);
    const n1 = snap.p.find((p) => p.id === 'n1')!;
    expect(n1.x).toBe(12.12);
    expect('dead' in n1 || 'pvp' in n1 || 'party' in n1 || 'statuses' in n1).toBe(false);
    expect(snap.p.find((p) => p.id === 'far_friend')!.party).toBe(true);
  });
});

describe('world: combat state', () => {
  it('approaching a monster makes it hostile (in combat); moving out of its pursuit range ends combat', () => {
    const t = setup();
    const a = t.add('a');
    t.spawn('enemy_small_slime', 14.5, 34.5); // sight 5, pursuit 12
    expect(t.w.inCombat(a)).toBe(false);
    t.step(200);
    expect(t.w.inCombat(a)).toBe(true);
    a.st.pos = { x: a.st.pos.x - 20, y: a.st.pos.y };
    t.step(200);
    expect(t.w.inCombat(a)).toBe(false);
  });

  it('defeating the last hostile enemy ends combat at once; another hostile enemy keeps it, and the view is re-sent', () => {
    const t = setup();
    const a = t.add('a');
    const e1 = t.spawn('enemy_small_slime', 12.5, 34.5);
    t.step(300);
    t.w.flushSelf();
    const views = () => msgs(t.sent, 'a', 'self') as { character: { in_combat: boolean } }[];
    expect(views().at(-1)?.character.in_combat).toBe(true);
    (e1 as { hp: number }).hp = 1;
    a.dir = 'right';
    t.w.handle('a', { t: 'attack', down: true, seq: 1 });
    t.w.handle('a', { t: 'attack', down: false, seq: 2 });
    expect(t.w.enemies.has(e1.id)).toBe(false);
    expect(t.w.inCombat(a)).toBe(false); // no waiting period
    t.step(300);
    t.w.flushSelf();
    expect(views().at(-1)?.character.in_combat).toBe(false);

    const e2 = t.spawn('enemy_small_slime', 12.5, 34.5);
    t.spawn('enemy_small_slime', 11.5, 36.5);
    t.step(200);
    (e2 as { hp: number }).hp = 1;
    t.w.handle('a', { t: 'attack', down: true, seq: 3 });
    t.w.handle('a', { t: 'attack', down: false, seq: 4 });
    expect(t.w.enemies.has(e2.id)).toBe(false);
    expect(t.w.inCombat(a)).toBe(true);
  });

  it('a hostile boss is sent for the HP bar; ordinary enemies are not', () => {
    const t = setup();
    const a = t.add('a');
    t.spawn('enemy_small_slime', 13.5, 34.5);
    t.step(200);
    expect((t.w.snapshotFor(a) as { you: { boss?: string } }).you.boss).toBeUndefined();
    const b = t.spawn('enemy_crown_slime', 11.5, 37.5);
    t.step(200);
    expect((t.w.snapshotFor(a) as { you: { boss?: string } }).you.boss).toBe(b.id);
    t.w.handle('a', { t: 'escape' });
    expect(t.w.inCombat(a)).toBe(false);
    expect((t.w.snapshotFor(a) as { you: { boss?: string } }).you.boss).toBeUndefined();
  });

  it('the stairs work from anywhere the client offers the button, even if the server position lags a little', () => {
    const content = bundle();
    const transfers: TransferDest[] = [];
    const w = new World({
      instanceId: 'dungeon:cave_1:1:g', kind: 'dungeon', region: content.region.get('grassland')!, dungeon: content.dungeon.get('cave_1')!, floor: 1, entryNonce: 1,
      content, cfg, rng: mulberry32(1), now: 0,
      host: { send() {}, markDirty() {}, markAccountDirty() {}, transfer: (_i, d) => transfers.push(d), audit() {} },
    });
    const st = newCharacter({ id: 'a', owner_user_id: 'u_a', name: 'a', color_id: 'color_moss' }, ctx(content));
    st.dungeon = { dungeon_id: 'cave_1', floor: 1 };
    const p = w.addPlayer(st, emptyAccountRecords(), newExplored(40, 32), { id: null, members: [] });
    const s = w.stairs!;
    const d = INTERACT_RADIUS + 0.3; // button shown at 1.5 from the predicted position, server copy slightly behind
    p.st.pos = { x: s.x + 0.5 - d / Math.SQRT2, y: s.y + 0.5 - d / Math.SQRT2 };
    w.handle('a', { t: 'interact' });
    expect(transfers).toEqual([{ kind: 'dungeon', dungeon_id: 'cave_1', floor: 2 }]);
    expect(p.st.dungeon_progress.cave_1?.highest_floor).toBe(2);
  });
});

describe('world: enemies do not warp home while fighting beside their target (owner fix 2026-12-16)', () => {
  it('a minute of fighting never jumps a boss back to its start point', () => {
    for (const id of ['enemy_crown_slime', 'enemy_cthulhu']) {
      const t = setup();
      const a = t.add('a');
      a.st.pos = { x: 30.5, y: 34.5 }; // outside the base (no aggro inside it)
      (a as unknown as { iframesUntil: number }).iframesUntil = Number.MAX_SAFE_INTEGER; // the player never dies here
      const e = t.spawn(id, 35.5, 34.5);
      let warps = 0, px = e.x, py = e.y;
      for (let k = 0; k < 1200; k++) { t.step(50); if (Math.hypot(e.x - px, e.y - py) > 1.5) warps++; px = e.x; py = e.y; }
      expect(warps).toBe(0);
      expect(Math.hypot(e.x - a.st.pos.x, e.y - a.st.pos.y)).toBeLessThan(10);
    }
  });
});

describe('world: 逃走 then attacking makes the enemy hostile again (owner fix 2026-12-16)', () => {
  it('a boss hit after 逃走 targets the attacker instead of walking home', () => {
    const t = setup();
    const a = t.add('a');
    a.st.pos = { x: 30.5, y: 34.5 };
    const e = t.spawn('enemy_crown_slime', 31.5, 34.5) as unknown as { target: string | null; state: string; hp: number; maxHp: number };
    e.hp = e.maxHp = 1e7;
    a.dir = 'right';
    t.w.handle('a', { t: 'attack', down: true, seq: 1 });
    t.w.handle('a', { t: 'attack', down: false, seq: 2 });
    t.step(200);
    expect(e.target).toBe('a');
    t.w.handle('a', { t: 'escape' });
    expect(e.target).toBe(null);
    t.step(800);
    t.w.handle('a', { t: 'attack', down: true, seq: 3 });
    t.w.handle('a', { t: 'attack', down: false, seq: 4 });
    t.step(100);
    expect(e.target).toBe('a');
    expect(e.state).not.toBe('return');
    expect(e.state).not.toBe('flee');
  });
});

describe('world: enemies go around walls instead of freezing at the edge (owner fix 2026-12-18)', () => {
  it('a chasing enemy reaches a player behind a wall, and an attacker past the territory edge is still chased', () => {
    for (const id of ['enemy_fire_slime', 'enemy_crown_slime']) {
      const t = setup();
      const map = (t.w as unknown as { map: { width: number; tiles: Uint8Array } }).map;
      for (let y = 22; y < 48; y++) for (let x = 26; x < 42; x++) map.tiles[y * map.width + x] = x === 33 && y < 44 ? TILE.wall : TILE.floor;
      const a = t.add('a');
      a.st.pos = { x: 30.5, y: 34.5 };
      (a as unknown as { iframesUntil: number }).iframesUntil = Number.MAX_SAFE_INTEGER;
      const e = t.spawn(id, 36.5, 34.5) as unknown as { x: number; y: number; target: string | null; state: string; lastHitAt?: number };
      e.target = 'a'; e.state = 'chase';
      let reached = false;
      for (let k = 0; k < 400 && !reached; k++) {
        t.step(50);
        e.lastHitAt = t.now; // the player keeps hitting it
        if (Math.hypot(e.x - a.st.pos.x, e.y - a.st.pos.y) < 3 && e.x < 33) reached = true; // on the player side of the wall
      }
      expect(reached, `${id} ended at ${e.x.toFixed(1)},${e.y.toFixed(1)} ${e.state}`).toBe(true);
      expect(e.target).toBe('a');
    }
  });
});
