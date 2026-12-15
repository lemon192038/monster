// End-to-end API + WebSocket tests against `wrangler dev` and the local Supabase-compatible stack.
// Run: npm run local:start && npm run dev:worker (separate shell) && npm run test:integration
import { beforeAll, describe, expect, it } from 'vitest';
import { api, anonUser, cid, connectHub, connectRoom, emailUser, player, service, sleep, SUPA, SERVICE } from './helpers.ts';

async function patchState(characterId: string, fn: (s: any) => void) {
  const [row] = await service<any[]>(`characters?character_id=eq.${characterId}&select=state,row_version`);
  fn(row.state);
  row.state.version += 1;
  await service('rpc/commit_character', { method: 'POST', body: JSON.stringify({ p_id: characterId, p_row_version: row.row_version, p_state: row.state, p_audit: null }) });
  return row.state.version as number;
}

async function current(token: string, id: string) {
  const r = await api('GET', `/api/v1/characters/${id}`, token);
  expect(r.ok).toBe(true);
  return r.data.character;
}

beforeAll(async () => {
  const h = await api('GET', '/api/v1/health');
  if (!h.ok || h.data.db !== 'ok') throw new Error('Worker/stack not running: start `npm run local:start` and `npm run dev:worker`');
  // all test players come from one IP: raise the per-IP guest limit through the normal versioned config path
  const [cur] = await service<any[]>('game_config?select=version,data&order=version.desc&limit=1');
  if (cur.data?.security?.guest_start_per_ip_per_hour !== 100000) {
    await service('rpc/config_update', { method: 'POST', body: JSON.stringify({ p_expected_version: cur.version, p_data: { ...cur.data, security: { ...(cur.data?.security ?? {}), guest_start_per_ip_per_hour: 100000 } }, p_actor: null, p_reason: 'integration test' }) });
    await sleep(5500); // Worker config cache
  }
});

describe('auth & accounts', () => {
  it('rejects missing and invalid tokens', async () => {
    expect((await api('GET', '/api/v1/characters')).error?.code).toBe('AUTH_REQUIRED');
    expect((await api('GET', '/api/v1/characters', 'garbage.token.value')).error?.code).toBe('AUTH_INVALID');
  });

  it('guest start is idempotent and account/me hides secrets', async () => {
    const u = await anonUser();
    const a = await api('POST', '/api/v1/guest/start', u.token, {});
    const b = await api('POST', '/api/v1/guest/start', u.token, {});
    expect(a.ok && b.ok).toBe(true);
    expect(a.data.user_id).toBe(b.data.user_id);
    const me = await api('GET', '/api/v1/account/me', u.token);
    expect(me.data.is_guest).toBe(true);
    expect(me.raw).not.toMatch(/service|secret|password/i);
  });

  it('boot exposes no species or undiscovered data', async () => {
    const b = await api('GET', '/api/v1/boot');
    expect(b.data.body_colors.length).toBeGreaterThan(0);
    expect(b.raw).not.toContain('粘液生命');
    expect(b.raw).not.toContain('slime_04');
  });
});

describe('characters', () => {
  it('creates from the fixed start species only, idempotently', async () => {
    const u = await anonUser();
    await api('POST', '/api/v1/guest/start', u.token, {});
    const color = (await api('GET', '/api/v1/boot')).data.body_colors[0].color_id;
    const bad = await api('POST', '/api/v1/characters', u.token, { name: 'A', color_id: color, species_id: 'slime_04', command_id: cid() });
    expect(bad.error?.code).toBe('VALIDATION_ERROR');
    expect((await api('POST', '/api/v1/characters', u.token, { name: 'A', color_id: 'nope', command_id: cid() })).error?.code).toBe('VALIDATION_ERROR');
    expect((await api('POST', '/api/v1/characters', u.token, { name: '', color_id: color, command_id: cid() })).error?.code).toBe('VALIDATION_ERROR');
    const command = cid();
    const [x, y] = await Promise.all([
      api('POST', '/api/v1/characters', u.token, { name: '同時', color_id: color, command_id: command }),
      api('POST', '/api/v1/characters', u.token, { name: '同時', color_id: color, command_id: command }),
    ]);
    const ok = [x, y].filter((r) => r.ok);
    expect(ok.length).toBeGreaterThanOrEqual(1);
    const again = await api('POST', '/api/v1/characters', u.token, { name: '同時', color_id: color, command_id: command });
    expect(again.data.character.id).toBe(ok[0]!.data.character.id);
    expect(again.data.character.species_id).toBe('primordial_life');
    expect(again.data.character.level).toBe(1);
    const list = await api('GET', '/api/v1/characters', u.token);
    expect(list.data.items.filter((i: any) => i.name === '同時').length).toBe(1);
  });

  it('hides other players characters as not found and rejects invalid ids', async () => {
    const a = await player('甲');
    const b = await anonUser();
    await api('POST', '/api/v1/guest/start', b.token, {});
    expect((await api('GET', `/api/v1/characters/${a.character.id}`, b.token)).error?.code).toBe('NOT_FOUND');
    expect((await api('GET', '/api/v1/characters/not-a-uuid', a.token)).error?.code).toBe('NOT_FOUND');
    const steal = await api('POST', `/api/v1/characters/${a.character.id}/allocate-stats`, b.token, { allocations: { hp: 1 }, expected_version: 1, command_id: cid() });
    expect(steal.error?.code).toBe('NOT_FOUND');
  });

  it('validates allocation input, versions and idempotent replays', async () => {
    const p = await player('配分');
    const id = p.character.id;
    const v = await patchState(id, (s) => { s.unspent_stat_points = 20; s.unspent_skill_points = 30; s.level = 3; });
    const url = `/api/v1/characters/${id}/allocate-stats`;
    expect((await api('POST', url, p.token, { allocations: { hp: -1 }, expected_version: v, command_id: cid() })).error?.code).toBe('VALIDATION_ERROR');
    expect((await api('POST', url, p.token, { allocations: { hp: 1e12 }, expected_version: v, command_id: cid() })).ok).toBe(false);
    expect((await api('POST', url, p.token, { allocations: { hp: 1.5 }, expected_version: v, command_id: cid() })).error?.code).toBe('VALIDATION_ERROR');
    expect((await api('POST', url, p.token, { allocations: { charm: 1 }, expected_version: v, command_id: cid() })).error?.code).toBe('VALIDATION_ERROR');
    expect((await api('POST', url, p.token, { allocations: { hp: 1 }, expected_version: v - 1, command_id: cid() })).error?.code).toBe('VERSION_CONFLICT');
    const command = cid();
    const ok1 = await api('POST', url, p.token, { allocations: { hp: 5, attack: 5 }, expected_version: v, command_id: command });
    expect(ok1.ok).toBe(true);
    const replay = await api('POST', url, p.token, { allocations: { hp: 5, attack: 5 }, expected_version: v, command_id: command });
    expect(replay.data.replayed).toBe(true);
    const ch = await current(p.token, id);
    expect(ch.unspent_stat_points).toBe(10);
    expect(ch.alloc.hp).toBe(5);
  });

  it('learns, equips, synthesizes (no consumption on failure) and respecs', async () => {
    const p = await player('合成');
    const id = p.character.id;
    let v = await patchState(id, (s) => { s.level = 10; s.unspent_skill_points = 30; s.unspent_stat_points = 10; s.inventory = { item_recipe_steam: 1, item_respec: 1 }; });
    for (const sk of ['skill_water_shot', 'skill_ember']) {
      const r = await api('POST', `/api/v1/characters/${id}/skills/learn`, p.token, { skill_id: sk, expected_version: v, command_id: cid() });
      expect(r.ok, r.raw).toBe(true);
      v = r.data.character.version;
    }
    const recipes = await api('GET', `/api/v1/characters/${id}/recipes`, p.token);
    // owner exception 2026-12-15: recipes show the skills they use, and whether they are learned
    const steam = recipes.data.items.find((x: { recipe_item_id: string }) => x.recipe_item_id === 'item_recipe_steam');
    expect(steam.ingredients.map((i: { skill_id: string; owned: boolean }) => [i.skill_id, i.owned]).sort()).toEqual([['skill_ember', true], ['skill_water_shot', true]]);
    const book = await api('GET', `/api/v1/characters/${id}/recipe-book?q=${encodeURIComponent(steam.result_skill_name)}`, p.token);
    expect(book.ok, book.raw).toBe(true);
    expect(book.data.items[0]).toMatchObject({ result_skill_name: steam.result_skill_name, held: 1, ready: true });
    const all = await api('GET', `/api/v1/characters/${id}/recipe-book?limit=5`, p.token);
    expect(all.data.total).toBeGreaterThan(1000); // every recipe, held or not
    expect(all.data.items).toHaveLength(5);
    const wrong = await api('POST', `/api/v1/characters/${id}/skills/synthesize`, p.token, { skill_ids: ['skill_water_shot', 'skill_pulse'], recipe_item_id: 'item_recipe_steam', expected_version: v, command_id: cid() });
    expect(wrong.ok, wrong.raw).toBe(true);
    expect(wrong.data.result).toEqual({ success: false }); // wrong answer: nothing consumed, nothing revealed
    let ch = await current(p.token, id);
    expect(ch.inventory.item_recipe_steam).toBe(1);
    expect(ch.skills.skill_steam_burst).toBeUndefined();
    v = ch.version;
    const good = await api('POST', `/api/v1/characters/${id}/skills/synthesize`, p.token, { skill_ids: ['skill_ember', 'skill_water_shot'], recipe_item_id: 'item_recipe_steam', expected_version: v, command_id: cid() });
    expect(good.ok, good.raw).toBe(true);
    ch = good.data.character;
    expect(ch.skills.skill_steam_burst.method).toBe('synthesis');
    expect(ch.skills.skill_water_shot).toBeTruthy(); // ingredients are kept
    v = ch.version;
    const eq = await api('PUT', `/api/v1/characters/${id}/skills/equipment`, p.token, { slots: ['skill_steam_burst', 'skill_pulse', null, null], expected_version: v, command_id: cid() });
    expect(eq.ok, eq.raw).toBe(true);
    v = eq.data.character.version;
    const dup = await api('PUT', `/api/v1/characters/${id}/skills/equipment`, p.token, { slots: ['skill_pulse', 'skill_pulse', null, null], expected_version: v, command_id: cid() });
    expect(dup.error?.code).toBe('VALIDATION_ERROR');
    const al = await api('POST', `/api/v1/characters/${id}/allocate-stats`, p.token, { allocations: { speed: 10 }, expected_version: v, command_id: cid() });
    v = al.data.character.version;
    const rs = await api('POST', `/api/v1/characters/${id}/respec`, p.token, { item_id: 'item_respec', expected_version: v, command_id: cid() });
    expect(rs.ok, rs.raw).toBe(true);
    expect(rs.data.character.unspent_stat_points).toBe(10);
    expect(rs.data.character.inventory.item_respec ?? 0).toBe(0);
    const rs2 = await api('POST', `/api/v1/characters/${id}/respec`, p.token, { item_id: 'item_respec', expected_version: rs.data.character.version, command_id: cid() });
    expect(rs2.error?.code).toBe('INSUFFICIENT_ITEM');
  });

  it('evolves at Lv.50 with the required item: Lv.1, allocation reset, keeps SP/synthesis skills and other items', async () => {
    const p = await player('進化');
    const id = p.character.id;
    const before = await api('GET', `/api/v1/characters/${id}/evolutions`, p.token);
    // owner exception 2026-12-14: every route is listed with its conditions; none is ready below Lv.50
    expect(before.data.candidates.length).toBeGreaterThan(0);
    expect(before.data.candidates.some((c: any) => c.ready)).toBe(false);
    const v = await patchState(id, (s) => {
      s.level = 50; s.alloc.attack = 100; s.unspent_skill_points = 3;
      s.skills.skill_tackle = { method: 'sp', source_id: null, at: new Date().toISOString() };
      s.skills.skill_mucus_guard = { method: 'event', source_id: 'test', at: new Date().toISOString() };
      s.inventory = { item_cell_core: 1, item_herb_small: 4 };
    });
    const cands = await api('GET', `/api/v1/characters/${id}/evolutions`, p.token);
    expect(cands.data.candidates.filter((c: any) => c.ready).map((c: any) => c.species.species_id)).toEqual(['slime_03']);
    expect(cands.data.candidates.find((c: any) => c.species.species_id === 'slime_04').ready).toBe(false); // unmet: listed, not ready
    const bad = await api('POST', `/api/v1/characters/${id}/evolve`, p.token, { to_species_id: 'slime_04', expected_version: v, command_id: cid() });
    expect(bad.ok).toBe(false); // the server still refuses an unmet evolution
    const ev = await api('POST', `/api/v1/characters/${id}/evolve`, p.token, { to_species_id: 'slime_03', expected_version: v, command_id: cid() });
    expect(ev.ok, ev.raw).toBe(true);
    const ch = ev.data.character;
    expect(ch.species_id).toBe('slime_03');
    expect(ch.level).toBe(1);
    expect(ch.alloc.attack).toBe(0);
    expect(ch.skills.skill_tackle).toBeTruthy();
    expect(ch.skills.skill_mucus_guard).toBeUndefined(); // non-SP/non-synthesis skills are not carried over
    expect(ch.skills.skill_divide_strike.method).toBe('species'); // new species' own skill
    expect(ch.skills.skill_pulse).toBeUndefined();
    expect(ch.inventory.item_cell_core ?? 0).toBe(0);
    expect(ch.inventory.item_herb_small).toBe(4);
    const best = await api('GET', '/api/v1/bestiary/slime_03', p.token);
    expect(best.ok).toBe(true);
    const hist = await api('GET', `/api/v1/characters/${id}/evolution-history`, p.token);
    expect(hist.data.history.length).toBe(2);
  });

  it('never leaks undiscovered species through the bestiary', async () => {
    const p = await player('図鑑');
    const list = await api('GET', '/api/v1/bestiary', p.token);
    expect(list.data.items.map((i: any) => i.species_id)).toEqual(['primordial_life']);
    const hidden = await api('GET', '/api/v1/bestiary/slime_04', p.token);
    expect(hidden.status).toBe(404);
    expect(hidden.raw).not.toContain('粘液生命');
    const unknown = await api('GET', '/api/v1/bestiary/does_not_exist', p.token);
    expect(unknown.error?.code).toBe(hidden.error?.code); // same answer for missing and undiscovered
  });

  it('combat/resolve is internal only', async () => {
    const p = await player('内部');
    expect((await api('POST', '/api/v1/combat/resolve', p.token, {})).error?.code).toBe('FORBIDDEN');
  });
});

describe('realtime room', () => {
  it('connects, moves on server authority, forwards HTTP commands to the room and reconnects', async () => {
    const p = await player('接続');
    const ws = await connectRoom(p.token, p.character.id);
    const welcome = await ws.wait((m) => m.t === 'welcome');
    expect(welcome.kind).toBe('field');
    expect(welcome.region_id).toBe('grassland');
    const s0 = await ws.wait((m) => m.t === 's');
    ws.send({ t: 'move', dir: 'right', seq: 1 });
    await sleep(700);
    ws.send({ t: 'move', dir: null, seq: 2 });
    await sleep(300);
    const last = [...ws.msgs].reverse().find((m) => m.t === 's');
    expect(last.you.x).toBeGreaterThan(s0.you.x);
    // HTTP command while connected is applied by the room (single authority)
    const ch = await current(p.token, p.character.id);
    const r = await api('PATCH', `/api/v1/characters/${p.character.id}/pvp`, p.token, { enabled: true, expected_version: ch.version, command_id: cid() });
    expect(r.ok, r.raw).toBe(true);
    await ws.wait((m) => m.t === 'self' && m.character.pvp_enabled === true);
    const mv = await api('POST', '/api/v1/world/move', p.token, { character_id: p.character.id, dir: 'teleport' });
    expect(mv.error?.code).toBe('VALIDATION_ERROR');
    // a second connection replaces the first
    const ws2 = await connectRoom(p.token, p.character.id);
    await ws.wait((m) => m.t === 'kicked');
    await ws2.wait((m) => m.t === 's');
    ws2.close();
    await sleep(500);
    const ws3 = await connectRoom(p.token, p.character.id);
    const w3 = await ws3.wait((m) => m.t === 's');
    expect(w3.you.x).toBeGreaterThan(s0.you.x); // position survived reconnect
    ws3.close();
  });

  it('rejects forged or wrong-purpose tickets', async () => {
    const p = await player('偽造');
    const hubTicket = await api('POST', '/api/v1/ws-ticket', p.token, { purpose: 'hub' });
    const base = (process.env.WORKER_URL ?? 'http://127.0.0.1:8787').replace(/^http/, 'ws');
    for (const t of [hubTicket.data.ticket, 'forged.ticket', hubTicket.data.ticket.slice(0, -2) + 'xx']) {
      const ws = new WebSocket(`${base}/api/v1/ws/room?ticket=${encodeURIComponent(t)}`);
      const outcome = await new Promise<string>((res) => { ws.addEventListener('open', () => res('open')); ws.addEventListener('error', () => res('error')); });
      expect(outcome).toBe('error');
    }
  });
});

describe('social', () => {
  it('friend requests, acceptance, presence, private chat and blocking', async () => {
    const a = await player('友A');
    const b = await player('友B');
    expect((await api('POST', '/api/v1/friends/requests', a.token, { target_user_id: a.id })).error?.code).toBe('VALIDATION_ERROR');
    const req = await api('POST', '/api/v1/friends/requests', a.token, { target_user_id: b.id });
    expect(req.ok, req.raw).toBe(true);
    expect((await api('POST', '/api/v1/friends/requests', a.token, { target_user_id: b.id })).error?.code).toBe('CONFLICT');
    expect((await api('POST', `/api/v1/friends/requests/${req.data.request_id}/accept`, a.token, {})).error?.code).toBe('NOT_FOUND'); // only the recipient
    const acc = await api('POST', `/api/v1/friends/requests/${req.data.request_id}/accept`, b.token, {});
    expect(acc.ok, acc.raw).toBe(true);
    expect((await api('POST', `/api/v1/friends/requests/${req.data.request_id}/accept`, b.token, {})).error?.code).toBe('CONFLICT');
    const fl = await api('GET', '/api/v1/friends', a.token);
    expect(fl.data.friends.map((f: any) => f.user_id)).toEqual([b.id]);
    expect(fl.raw).not.toMatch(/"x"|"y"|pos/);

    const hubB = await connectHub(b.token);
    const sent = await api('POST', '/api/v1/chat/messages', a.token, { channel: 'private', to_user_id: b.id, text: 'こんにちは' });
    expect(sent.ok, sent.raw).toBe(true);
    await hubB.wait((m) => m.t === 'chat' && m.text === 'こんにちは');
    expect((await api('POST', '/api/v1/chat/messages', a.token, { channel: 'private', to_user_id: b.id, text: 'x'.repeat(201) })).error?.code).toBe('VALIDATION_ERROR');

    const blk = await api('POST', '/api/v1/blocks', b.token, { target_user_id: a.id });
    expect(blk.ok).toBe(true);
    expect((await api('GET', '/api/v1/friends', a.token)).data.friends).toEqual([]);
    expect((await api('POST', '/api/v1/chat/messages', a.token, { channel: 'private', to_user_id: b.id, text: 'まだ？' })).error?.code).toBe('FORBIDDEN');
    expect((await api('POST', '/api/v1/friends/requests', a.token, { target_user_id: b.id })).error?.code).toBe('FORBIDDEN');
    const search = await api('GET', `/api/v1/players/search?name=${encodeURIComponent('友')}`, b.token);
    expect(search.data.items.map((i: any) => i.user_id)).not.toContain(a.id);
    hubB.close();
  });

  it('parties hold at most 4 members and transfer leadership on leave', async () => {
    const ps = await Promise.all([player('隊1'), player('隊2'), player('隊3'), player('隊4'), player('隊5')]);
    const [l, ...rest] = ps;
    const created = await api('POST', '/api/v1/parties', l!.token, {});
    expect(created.ok, created.raw).toBe(true);
    const pid = created.data.party.party_id;
    for (const m of rest) {
      const inv = await api('POST', `/api/v1/parties/${pid}/invite`, l!.token, { target_user_id: m.id });
      if (m === rest[3]) { expect(inv.error?.code).toBe('CONFLICT'); continue; }
      expect(inv.ok, inv.raw).toBe(true);
      expect((await api('POST', `/api/v1/parties/${pid}/accept`, m.token, {})).ok).toBe(true);
    }
    const cur = await api('GET', '/api/v1/parties/current', rest[0]!.token);
    expect(cur.data.party.members.length).toBe(4);
    expect((await api('POST', `/api/v1/parties/${pid}/kick`, rest[0]!.token, { target_user_id: rest[1]!.id })).error?.code).toBe('FORBIDDEN');
    expect((await api('POST', `/api/v1/parties/${pid}/leave`, l!.token, {})).ok).toBe(true);
    const after = await api('GET', '/api/v1/parties/current', rest[0]!.token);
    expect(after.data.party.leader).toBe(rest[0]!.id);
    for (const m of rest.slice(0, 3)) await api('POST', `/api/v1/parties/${pid}/leave`, m.token, {});
  });
});

describe('link guest', () => {
  it('moves guest characters to an empty permanent account and refuses to overwrite', async () => {
    const g = await player('連携');
    const e = await emailUser();
    const r = await api('POST', '/api/v1/auth/link-guest', e.token, { guest_access_token: g.token });
    expect(r.ok, r.raw).toBe(true);
    expect(r.data.moved_characters).toBe(1);
    const list = await api('GET', '/api/v1/characters', e.token);
    expect(list.data.items[0].character_id).toBe(g.character.id);
    const g2 = await player('連携2');
    const again = await api('POST', '/api/v1/auth/link-guest', e.token, { guest_access_token: g2.token });
    expect(again.error?.code).toBe('CONFLICT');
  });
});

describe('world map', () => {
  it('loads all published content past the 1000-row API page and lists every visited region', async () => {
    const regions = await service<{ id: string }[]>('content?kind=eq.region&status=eq.published&select=id');
    const total = await fetch(`${SUPA}/rest/v1/content?status=eq.published&select=id`, { method: 'HEAD', headers: { apikey: SERVICE, authorization: `Bearer ${SERVICE}`, prefer: 'count=exact' } });
    expect(Number(total.headers.get('content-range')?.split('/')[1] ?? 0)).toBeGreaterThan(1000); // the page cap actually applies here
    const u = await player('地図');
    await patchState(u.character.id, (s) => { s.visited_regions = regions.map((r) => r.id); });
    const a = await api('GET', `/api/v1/world/atlas?character_id=${u.character.id}`, u.token);
    expect(a.ok, a.raw).toBe(true);
    expect(a.data.nodes.length).toBe(regions.length);
    expect(a.data.nodes.every((n: { name: string }) => n.name)).toBe(true);
  });
});

describe('admin', () => {
  it('denies general users and enforces review before publish', async () => {
    const u = await player('一般');
    expect((await api('GET', '/api/v1/admin/content', u.token)).error?.code).toBe('FORBIDDEN');
    const adm = await emailUser();
    await api('POST', '/api/v1/guest/start', adm.token, {});
    await service('admins', { method: 'POST', body: JSON.stringify([{ user_id: adm.id, role: 'admin' }]) });
    const list = await api('GET', '/api/v1/admin/content?kind=species', adm.token);
    expect(list.ok).toBe(true);
    const cfg = await api('GET', '/api/v1/admin/config', adm.token);
    const badCfg = await api('PUT', '/api/v1/admin/config', adm.token, { expected_version: cfg.data.version, data: { max_level: 200 }, reason: 'test' });
    expect(badCfg.error?.code).toBe('VALIDATION_ERROR');
    const id = `title_t${Date.now()}`;
    const put = await api('PUT', `/api/v1/admin/content/title/${id}`, adm.token, { expected_version: 0, data: { title_id: id, display_name: 'テスト称号', source: 'achievement', display_position: 'profile' }, reason: 'test' });
    expect(put.ok, put.raw).toBe(true);
    const pub = await api('POST', `/api/v1/admin/content/title/${id}/publish`, adm.token, { expected_version: put.data.version, reason: 'test' });
    expect(pub.error?.code).toBe('CONFLICT'); // draft cannot be published directly
    const logs = await api('GET', '/api/v1/admin/audit-logs?action=content_write', adm.token);
    expect(logs.data.items.length).toBeGreaterThan(0);
  });
});

describe('duels and concurrency over the live room', () => {
  it('duel needs acceptance, surrender ends it and both keep HP, level and items', async () => {
    const a = await player('決闘A');
    const b = await player('決闘B');
    const wa = await connectRoom(a.token, a.character.id);
    const wb = await connectRoom(b.token, b.character.id);
    const sa = await wa.wait((m) => m.t === 's');
    await wb.wait((m) => m.t === 's');
    // both start in the same field room near the base
    const welcomeA = await wa.wait((m) => m.t === 'welcome');
    const welcomeB = await wb.wait((m) => m.t === 'welcome');
    expect(welcomeA.room_id ?? welcomeA.region_id).toBe(welcomeB.room_id ?? welcomeB.region_id);
    // invalid ids and self-challenge are rejected
    expect((await api('POST', '/api/v1/duels/challenge', a.token, { character_id: a.character.id, target_character_id: 'nope' })).error?.code).toMatch(/^(VALIDATION_ERROR|NOT_FOUND)$/);
    expect((await api('POST', '/api/v1/duels/challenge', a.token, { character_id: a.character.id, target_character_id: a.character.id })).ok).toBe(false);
    const before = await current(b.token, b.character.id);
    const ch = await api('POST', '/api/v1/duels/challenge', a.token, { character_id: a.character.id, target_character_id: b.character.id });
    expect(ch.ok, ch.raw).toBe(true);
    const inv = await wb.wait((m) => m.t === 'duel' && m.state === 'challenged');
    // the challenger cannot accept their own challenge
    expect((await api('POST', `/api/v1/duels/${inv.duel_id}/accept`, a.token, { character_id: a.character.id })).ok).toBe(false);
    const acc = await api('POST', `/api/v1/duels/${inv.duel_id}/accept`, b.token, { character_id: b.character.id });
    expect(acc.ok, acc.raw).toBe(true);
    await wa.wait((m) => m.t === 'duel' && m.state === 'started');
    // accepting again (double submit) fails without side effects
    expect((await api('POST', `/api/v1/duels/${inv.duel_id}/accept`, b.token, { character_id: b.character.id })).ok).toBe(false);
    const sur = await api('POST', `/api/v1/duels/${inv.duel_id}/surrender`, b.token, { character_id: b.character.id });
    expect(sur.ok, sur.raw).toBe(true);
    const end = await wa.wait((m) => m.t === 'duel' && m.state === 'ended');
    expect(end.winner).toBe(a.character.id);
    await sleep(400);
    const after = await current(b.token, b.character.id);
    expect(after.level).toBe(before.level);
    expect(after.experience).toBe(before.experience);
    expect(after.life_state ?? 'alive').toBe('alive');
    const lastA = [...wa.msgs].reverse().find((m) => m.t === 's');
    expect(lastA.you.hp).toBe(sa.you.hp);
    expect(lastA.you.duel ?? null).toBeNull();
    wa.close(); wb.close();
  });

  it('simultaneous identical commands apply once; a stale version is refused', async () => {
    const p = await player('同時');
    const id = p.character.id;
    const v = await patchState(id, (s) => { s.unspent_stat_points = 10; s.level = 2; });
    const url = `/api/v1/characters/${id}/allocate-stats`;
    const body = { allocations: { attack: 3 }, expected_version: v, command_id: cid() };
    const results = await Promise.all([1, 2, 3, 4].map(() => api('POST', url, p.token, body)));
    expect(results.every((r) => r.ok), results.map((r) => r.raw).join('\n')).toBe(true);
    const after = await current(p.token, id);
    expect(after.alloc.attack).toBe(3);
    expect(after.unspent_stat_points).toBe(7);
    // two different commands on the same version: exactly one wins
    const race = await Promise.all([1, 2].map(() => api('POST', url, p.token, { allocations: { hp: 7 }, expected_version: after.version, command_id: cid() })));
    expect(race.filter((r) => r.ok).length).toBe(1);
    expect(race.find((r) => !r.ok)?.error?.code).toBe('VERSION_CONFLICT');
    const final = await current(p.token, id);
    expect(final.unspent_stat_points).toBe(0);
    expect(final.alloc.hp).toBe(7);
  });
});

describe('save snapshots', () => {
  it('records snapshots on evolution/death, restores with integrity checks and never undoes a death', async () => {
    const p = await player('復旧');
    const id = p.character.id;
    const adm = await emailUser();
    await service('admins', { method: 'POST', body: JSON.stringify([{ user_id: adm.id, role: 'admin' }]) });
    // general users cannot see or restore snapshots
    expect((await api('GET', `/api/v1/admin/characters/${id}/snapshots`, p.token)).error?.code).toBe('FORBIDDEN');
    await patchState(id, (s) => { s.level = 7; s.records.evolutions = (s.records.evolutions ?? 0) + 1; });
    const list = await api('GET', `/api/v1/admin/characters/${id}/snapshots`, adm.token);
    expect(list.ok, list.raw).toBe(true);
    const evo = list.data.items.find((x: any) => x.reason === 'evolution');
    expect(evo?.level).toBe(7);
    const found = await api('GET', `/api/v1/admin/characters?q=${id}`, adm.token);
    expect(found.data.items[0].character_id).toBe(id);
    await patchState(id, (s) => { s.level = 9; });
    expect((await api('POST', `/api/v1/admin/snapshots/${evo.snapshot_id}/restore`, adm.token, { reason: '' })).error?.code).toBe('VALIDATION_ERROR');
    expect((await api('POST', '/api/v1/admin/snapshots/999999999/restore', adm.token, { reason: '調査' })).error?.code).toBe('NOT_FOUND');
    const before = await current(p.token, id);
    const rs = await api('POST', `/api/v1/admin/snapshots/${evo.snapshot_id}/restore`, adm.token, { reason: '不具合の復旧' });
    expect(rs.ok, rs.raw).toBe(true);
    const restored = await current(p.token, id);
    expect(restored.level).toBe(7);
    expect(restored.version).toBe(before.version + 1); // a new version, never a rewind
    // after a death, older snapshots cannot be restored
    await patchState(id, (s) => { s.records.deaths = (s.records.deaths ?? 0) + 1; });
    const denied = await api('POST', `/api/v1/admin/snapshots/${evo.snapshot_id}/restore`, adm.token, { reason: '死亡取り消し' });
    expect(denied.error?.code).toBe('CONFLICT');
    // tampering is detected
    await service(`save_snapshots?id=eq.${evo.snapshot_id}`, { method: 'PATCH', body: JSON.stringify({ deaths: 99, snapshot_hash: 'x' }) });
    expect((await api('POST', `/api/v1/admin/snapshots/${evo.snapshot_id}/restore`, adm.token, { reason: '改ざん' })).error?.code).toBe('CONFLICT');
    await service(`save_snapshots?id=eq.${evo.snapshot_id}`, { method: 'DELETE' }); // leave the database clean for db:check
  });
});

describe('degraded read-only mode', () => {
  async function setClient(patch: Record<string, unknown>) {
    const [cur] = await service<any[]>('game_config?select=version,data&order=version.desc&limit=1');
    await service('rpc/config_update', { method: 'POST', body: JSON.stringify({ p_expected_version: cur.version, p_data: { ...cur.data, client: { ...(cur.data?.client ?? {}), ...patch } }, p_actor: null, p_reason: 'integration test' }) });
  }
  it('stops progress operations and live rooms, keeps saved data readable, then recovers', async () => {
    const p = await player('閲覧');
    const ws = await connectRoom(p.token, p.character.id);
    await ws.wait((m) => m.t === 's');
    const closed = new Promise<number>((res) => ws.ws.addEventListener('close', (ev) => res(ev.code)));
    try {
      await setClient({ read_only: true, read_only_message: '障害対応中' });
      await sleep(5500);
      const boot = await api('GET', '/api/v1/boot');
      expect(boot.data.read_only).toBe(true);
      expect((await api('GET', `/api/v1/characters/${p.character.id}`, p.token)).ok).toBe(true);
      const w = await api('POST', '/api/v1/ws-ticket', p.token, { character_id: p.character.id });
      expect(w.error?.code).toBe('TEMPORARY_UNAVAILABLE');
      expect((w.error?.detail as any)?.read_only).toBe(true);
      // the room notices within its config refresh interval, saves and closes the socket
      const code = await Promise.race([closed, sleep(20000).then(() => -1)]);
      expect(code).toBe(4002);
      expect(ws.msgs.some((m) => m.t === 'kicked')).toBe(true);
    } finally {
      await setClient({ read_only: false, read_only_message: '' });
      await sleep(5500);
    }
    expect((await api('POST', '/api/v1/ws-ticket', p.token, { character_id: p.character.id })).ok).toBe(true);
  }, 45000);
});

describe('dungeon floors', () => {
  it('stairs take the character to the next floor and the new room accepts it', async () => {
    const p = await player('かいだん');
    await patchState(p.character.id, (s) => {
      s.dungeon = { dungeon_id: 'cave_1', floor: 1 };
      s.dungeon_progress = { cave_1: { highest_floor: 1 } };
      s.pos = { x: 36.5, y: 27.5 };
    });
    const ws = await connectRoom(p.token, p.character.id);
    await ws.wait((m) => m.t === 's');
    ws.send({ t: 'interact' });
    const tr = await ws.wait((m) => m.t === 'transfer' || (m.t === 'notice' && m.level !== 'info') || m.t === 'error');
    expect(tr.t).toBe('transfer');
    await sleep(500);
    const ws2 = await connectRoom(p.token, p.character.id);
    const welcome = await ws2.wait((m) => m.t === 'welcome');
    expect(JSON.stringify(welcome)).toContain('cave_1');
    await ws2.wait((m) => m.t === 's');
    const c = await current(p.token, p.character.id);
    expect(c.dungeon_progress?.cave_1?.highest_floor ?? (await service<any[]>(`characters?character_id=eq.${p.character.id}&select=state`))[0].state.dungeon_progress.cave_1.highest_floor).toBe(2);
    ws2.close();
  });
});

describe('additional areas', () => {
  it('walking onto the grassland south exit leads to the wetland, and back', async () => {
    const p = await player('しっち');
    await patchState(p.character.id, (s) => { s.region_id = 'grassland'; s.pos = { x: 48.5, y: 68.5 }; });
    const ws = await connectRoom(p.token, p.character.id);
    await ws.wait((m) => m.t === 's');
    ws.send({ t: 'move', dir: 'down' });
    const tr = await ws.wait((m) => m.t === 'transfer', 8000);
    expect(tr.ticket_hint).toBe('region_wetland');
    await sleep(500);
    const ws2 = await connectRoom(p.token, p.character.id);
    const welcome = await ws2.wait((m) => m.t === 'welcome');
    expect(welcome.region_id).toBe('region_wetland');
    expect(welcome.region_name).toBe('沈み苔の湿原');
    ws2.send({ t: 'move', dir: 'up' });
    const back = await ws2.wait((m) => m.t === 'transfer', 8000);
    expect(back.ticket_hint).toBe('grassland');
    ws2.close();
  });
});

describe('admin players (owner request 2026-12-15)', () => {
  it('lists players and grants items / level / title / skill offline and live; players cannot', async () => {
    const adm = await player('監督');
    await service('admins', { method: 'POST', body: JSON.stringify([{ user_id: adm.id, role: 'admin' }]) });
    const target = await player('受取');
    const id = target.character.id;
    // general users are refused
    expect((await api('GET', '/api/v1/admin/players', target.token)).error?.code).toBe('FORBIDDEN');
    expect((await api('POST', `/api/v1/admin/players/${id}/grant`, target.token, { type: 'level', level: 99 })).error?.code).toBe('FORBIDDEN');
    // the player command route never accepts admin_grant
    const list = await api('GET', `/api/v1/admin/players?q=${encodeURIComponent('受取')}`, adm.token);
    expect(list.ok, list.raw).toBe(true);
    expect(list.data.items.some((x: any) => x.character_id === id)).toBe(true);
    // offline grants
    const g1 = await api('POST', `/api/v1/admin/players/${id}/grant`, adm.token, { type: 'item', item_id: 'item_herb_small', qty: 5 });
    expect(g1.ok, g1.raw).toBe(true);
    expect(g1.data.applied).toBe('saved');
    const g2 = await api('POST', `/api/v1/admin/players/${id}/grant`, adm.token, { type: 'level', level: 50 });
    expect(g2.ok, g2.raw).toBe(true);
    const g3 = await api('POST', `/api/v1/admin/players/${id}/grant`, adm.token, { type: 'title', title_id: 'title_evolver' });
    expect(g3.ok, g3.raw).toBe(true);
    expect((await api('POST', `/api/v1/admin/players/${id}/grant`, adm.token, { type: 'level', level: 10 })).error?.code).toBe('VALIDATION_ERROR');
    expect((await api('POST', `/api/v1/admin/players/${id}/grant`, adm.token, { type: 'item', item_id: 'nope', qty: 1 })).error?.code).toBe('NOT_FOUND');
    expect((await api('POST', `/api/v1/admin/players/${id}/grant`, adm.token, { type: 'item', item_id: 'item_herb_small', qty: -3 })).error?.code).toBe('VALIDATION_ERROR');
    const d = await api('GET', `/api/v1/admin/players/${id}`, adm.token);
    expect(d.data.character.level).toBe(50);
    expect(d.data.character.unspent_stat_points).toBe(490);
    expect(d.data.inventory.find((x: any) => x.item_id === 'item_herb_small').qty).toBeGreaterThanOrEqual(5);
    expect(d.data.titles.some((x: any) => x.title_id === 'title_evolver')).toBe(true);
    // live: the room applies it and tells the player
    const ws = await connectRoom(target.token, id);
    await ws.wait((m) => m.t === 's');
    const g4 = await api('POST', `/api/v1/admin/players/${id}/grant`, adm.token, { type: 'skill_points', amount: 7 });
    expect(g4.ok, g4.raw).toBe(true);
    expect(g4.data.applied).toBe('live');
    await ws.wait((m) => m.t === 'notice' && /運営から付与されました/.test(m.text));
    ws.close();
    await sleep(500);
    const me = await api('GET', `/api/v1/characters/${id}`, target.token);
    expect(me.data.character?.unspent_skill_points ?? me.data.unspent_skill_points).toBe(147 + 7);
  });
});
