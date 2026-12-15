// World, combat, dungeon, duel and area-chat endpoints, plus WebSocket routing to AreaRoom / SocialHub.
import { areaStub, hubStub } from '../do-stubs.ts';
import { buildAtlas, regionLayout, isActive, isExplored, base64ToBits, worldClock, eventRunning, GameError, type CharacterState, type ClientMsg, type Dir4 } from '@monster/shared';
import { q } from '../db.ts';
import { loadGame } from '../game.ts';
import { ownedCharacter } from '../repo.ts';
import { issueTicket, readTicket } from '../auth.ts';
import { hubCall, liveRoomOf, rateLimit, roomCall, roomResult, type Ctx, type RoomReply, type Router } from '../ctx.ts';
import { uuid } from '../http.ts';
import type { Env } from '../env.ts';
import { displayNames } from './account.ts';

const layouts = new WeakMap<object, ReturnType<typeof regionLayout>>();

const DIRS = new Set(['up', 'down', 'left', 'right']);
const MAX_FIELD_SHARDS = 50;

async function liveCharacter(c: Ctx): Promise<{ id: string; userId: string; room: string }> {
  const user = await c.user();
  await c.account();
  const b = await c.body();
  const id = uuid(b.character_id ?? c.url.searchParams.get('character_id'), 'キャラクター');
  await ownedCharacter(c.db, id, user.id);
  const room = await liveRoomOf(c.db, id);
  if (!room) throw new GameError('CONFLICT', 'ワールドに接続していません');
  return { id, userId: user.id, room };
}

/** HTTP form of real-time inputs: forwarded to the same authoritative simulation as WebSocket input. */
async function forwardInput(c: Ctx, msg: ClientMsg) {
  const { id, userId, room } = await liveCharacter(c);
  const r = await roomCall<RoomReply>(c.env, room, '/input', { character_id: id, user_id: userId, msg });
  const data = roomResult(r);
  if (data === null) throw new GameError('CONFLICT', 'ワールドに接続していません');
  return data;
}

function dir(v: unknown): Dir4 | null {
  if (v === null || v === undefined) return null;
  if (typeof v !== 'string' || !DIRS.has(v)) throw new GameError('VALIDATION_ERROR', '方向が不正です');
  return v as Dir4;
}

function seq(v: unknown): number {
  return typeof v === 'number' && Number.isInteger(v) && v >= 0 && v < 2 ** 31 ? v : 0;
}

/** Choose the AreaRoom for a character from its persisted location (§43 instances, §16 party share). */
export async function chooseRoom(env: Env, st: CharacterState, userId: string): Promise<string> {
  let party: { party_id: string | null; members: string[] } = { party_id: null, members: [] };
  try { party = await hubCall(env, `/party-of?user_id=${encodeURIComponent(userId)}`); } catch { /* hub unavailable: solo */ }
  if (st.dungeon) {
    const group = party.party_id ?? st.id;
    return `dungeon:${st.dungeon.dungeon_id}:${st.dungeon.floor}:${group}`;
  }
  const prefix = `field:${st.region_id}:`;
  const candidates: string[] = [];
  if (party.party_id) {
    try {
      const rooms = await hubCall<Record<string, string | null>>(env, '/party-rooms', { user_id: userId });
      for (const r of Object.values(rooms)) if (r && r.startsWith(prefix) && !candidates.includes(r)) candidates.push(r);
    } catch { /* ignore */ }
  }
  for (let i = 0; i < MAX_FIELD_SHARDS; i++) candidates.push(`${prefix}${i}`);
  for (const room of candidates) {
    const stub = areaStub(env, room);
    const occ = (await (await stub.fetch('https://room/occupancy', { headers: { 'x-room-id': room } })).json()) as { players: number; capacity: number; chars: string[] };
    if (occ.chars.includes(st.id) || occ.players < occ.capacity) return room;
  }
  throw new GameError('TEMPORARY_UNAVAILABLE', '地域が混雑しています。しばらくしてから再度お試しください');
}

export function registerWorldRoutes(r: Router) {
  r.add('POST', '/api/v1/ws-ticket', async (c) => {
    const user = await c.user();
    await c.account();
    const b = await c.body();
    await rateLimit(c, 'ticket', user.id, 60);
    if (b.purpose === 'hub') return { ticket: await issueTicket({ uid: user.id, cid: null, purpose: 'hub', sid: crypto.randomUUID() }, c.env) };
    const id = uuid(b.character_id, 'キャラクター');
    await ownedCharacter(c.db, id, user.id);
    const game = await loadGame(c.db);
    if (game.cfg.client.maintenance) throw new GameError('TEMPORARY_UNAVAILABLE', game.cfg.client.maintenance_message || 'メンテナンス中です', { maintenance: true });
    return { ticket: await issueTicket({ uid: user.id, cid: id, purpose: 'room', sid: crypto.randomUUID() }, c.env) };
  });

  // WebSocket upgrades (raw responses).
  r.add('GET', '/api/v1/ws/room', async (c) => {
    if (c.req.headers.get('upgrade') !== 'websocket') throw new GameError('VALIDATION_ERROR', 'WebSocketが必要です');
    const t = await readTicket(c.url.searchParams.get('ticket'), c.env, 'room');
    const row = await ownedCharacter(c.db, t.cid!, t.uid);
    const room = await chooseRoom(c.env, row.state, t.uid);
    const headers = new Headers(c.req.headers);
    headers.set('x-room-id', room);
    headers.set('x-character-id', t.cid!);
    headers.set('x-user-id', t.uid);
    const stub = areaStub(c.env, room);
    return stub.fetch(new Request('https://room/connect', { headers }));
  }, true);

  r.add('GET', '/api/v1/ws/hub', async (c) => {
    if (c.req.headers.get('upgrade') !== 'websocket') throw new GameError('VALIDATION_ERROR', 'WebSocketが必要です');
    const t = await readTicket(c.url.searchParams.get('ticket'), c.env, 'hub');
    const names = await displayNames(c.db, [t.uid]);
    const headers = new Headers(c.req.headers);
    headers.set('x-user-id', t.uid);
    headers.set('x-user-name', encodeURIComponent(names.get(t.uid) ?? ''));
    const stub = hubStub(c.env);
    return stub.fetch(new Request('https://hub/connect', { headers }));
  }, true);

  // Region info: only regions the character has visited; tiles are masked to explored cells.
  r.add('GET', '/api/v1/world/region/:regionId', async (c) => {
    const user = await c.user();
    await c.account();
    const id = uuid(c.url.searchParams.get('character_id'), 'キャラクター');
    const row = await ownedCharacter(c.db, id, user.id);
    const game = await loadGame(c.db);
    const region = game.content.region.get(c.params.regionId!);
    if (!region || !row.state.visited_regions.includes(region.region_id)) throw new GameError('NOT_FOUND', '地域が見つかりません');
    const ex = await c.db.one<{ bits: string }>('exploration', `character_id=eq.${q(id)}&map_key=eq.${q(`region:${region.region_id}`)}&select=bits`);
    const bits = base64ToBits(ex?.bits, region.width, region.height);
    const seen = (p: { x: number; y: number }) => isExplored(bits, p.y * region.width + p.x);
    const clock = worldClock(region.region_id, game.content, Date.now(), game.cfg);
    return {
      region_id: region.region_id, name: region.name, width: region.width, height: region.height, explored: ex?.bits ?? null,
      period: clock.period, weather: clock.weather, pvp_allowed: region.pvp_allowed,
      bases: region.bases.filter(seen).map((b) => ({ x: b.x, y: b.y, radius: b.radius })),
      exits: region.exits.filter(seen).map((e) => ({ x: e.x, y: e.y, to_region_name: row.state.visited_regions.includes(e.to_region_id) ? game.content.region.get(e.to_region_id)?.name ?? '' : '' })),
      dungeon_entrances: region.dungeon_entrances.filter((d) => seen(d) && (!d.discover || row.state.claimed.includes(d.discover.flag)) && (!d.event_id || eventRunning(game.content, d.event_id, Date.now(), region.region_id))).map((d) => ({ x: d.x, y: d.y, name: game.content.dungeon.get(d.dungeon_id)?.name ?? '' })),
    };
  });

  // World map: visited regions and the routes between them only (未探索マップを含めない).
  r.add('GET', '/api/v1/world/atlas', async (c) => {
    const user = await c.user();
    await c.account();
    const id = uuid(c.url.searchParams.get('character_id'), 'キャラクター');
    const row = await ownedCharacter(c.db, id, user.id);
    const game = await loadGame(c.db);
    let layout = layouts.get(game.content);
    if (!layout) { layout = regionLayout(game.content); layouts.set(game.content, layout); }
    return buildAtlas(game.content, row.state.visited_regions, row.state.region_id, layout);
  });

  r.add('POST', '/api/v1/world/move', async (c) => {
    const b = await c.body();
    return forwardInput(c, { t: 'move', dir: dir(b.dir), seq: seq(b.seq) });
  });
  r.add('POST', '/api/v1/combat/attack', async (c) => {
    const b = await c.body();
    return forwardInput(c, { t: 'attack', down: b.down !== false, seq: seq(b.seq) });
  });
  r.add('POST', '/api/v1/combat/dodge', async (c) => {
    const b = await c.body();
    return forwardInput(c, { t: 'dodge', dir: dir(b.dir), seq: seq(b.seq) });
  });
  r.add('POST', '/api/v1/combat/skill-use', async (c) => {
    const b = await c.body();
    const slot = b.slot;
    if (typeof slot !== 'number' || !Number.isInteger(slot) || slot < 0 || slot > 3) throw new GameError('VALIDATION_ERROR', 'スキル枠が不正です');
    return forwardInput(c, { t: 'skill', slot, seq: seq(b.seq) });
  });
  r.add('POST', '/api/v1/combat/escape', async (c) => forwardInput(c, { t: 'escape' }));
  // §120: results are produced by the server-side combat instance and pushed over WebSocket; never callable by clients.
  r.add('POST', '/api/v1/combat/resolve', async () => { throw new GameError('FORBIDDEN', 'この操作はサーバー内部専用です'); });
  r.add('POST', '/api/v1/characters/:id/revive', async (c) => {
    const b = await c.body();
    const item = b.item_id === null || b.item_id === undefined ? null : String(b.item_id).slice(0, 64);
    (await c.body()).character_id = c.params.id;
    return forwardInput(c, { t: 'revive', item_id: item });
  });
  r.add('POST', '/api/v1/characters/:id/save', async (c) => {
    (await c.body()).character_id = c.params.id;
    return forwardInput(c, { t: 'save' });
  });

  // ---- dungeons (§40-43) ----
  r.add('GET', '/api/v1/dungeons', async (c) => {
    const user = await c.user();
    await c.account();
    const id = uuid(c.url.searchParams.get('character_id'), 'キャラクター');
    const row = await ownedCharacter(c.db, id, user.id);
    const game = await loadGame(c.db);
    const out: unknown[] = [];
    for (const d of game.content.dungeon.values()) {
      if (!isActive(game.content, 'dungeon', d.dungeon_id)) continue;
      const evEnt = game.content.region.get(d.region_id)?.dungeon_entrances.find((e) => e.dungeon_id === d.dungeon_id);
      if (evEnt?.event_id && !eventRunning(game.content, evEnt.event_id, Date.now(), d.region_id)) continue; // event dungeons only while the event runs
      if (evEnt?.discover && !row.state.claimed.includes(evEnt.discover.flag)) continue; // 深海からの脈動: hidden until found
      const progress = row.state.dungeon_progress[d.dungeon_id];
      let known = !!progress;
      if (!known && row.state.visited_regions.includes(d.region_id)) {
        const region = game.content.region.get(d.region_id);
        const ent = region?.dungeon_entrances.find((e) => e.dungeon_id === d.dungeon_id);
        if (region && ent) {
          const ex = await c.db.one<{ bits: string }>('exploration', `character_id=eq.${q(id)}&map_key=eq.${q(`region:${region.region_id}`)}&select=bits`);
          known = isExplored(base64ToBits(ex?.bits, region.width, region.height), ent.y * region.width + ent.x);
        }
      }
      if (!known) continue; // undiscovered dungeons are not listed at all
      out.push({
        dungeon_id: d.dungeon_id, name: d.name, region_name: game.content.region.get(d.region_id)?.name ?? '', floor_count: d.floor_count,
        highest_floor: progress?.highest_floor ?? 0, can_start_from_highest: game.cfg.dungeon.allow_start_from_highest, death_item_loss_percent: d.death_item_loss_percent,
      });
    }
    return { items: out };
  });

  r.add('POST', '/api/v1/dungeons/:id/enter', async (c) => {
    const b = await c.body();
    const floor = b.floor === undefined ? 1 : b.floor;
    if (typeof floor !== 'number' || !Number.isInteger(floor) || floor < 1 || floor > 1000) throw new GameError('VALIDATION_ERROR', '階層が不正です');
    return forwardInput(c, { t: 'dungeon_enter', dungeon_id: String(c.params.id).slice(0, 64), floor });
  });
  r.add('POST', '/api/v1/dungeons/:id/advance', async (c) => forwardInput(c, { t: 'interact' })); // stairs after boss / special exit, validated by the room
  r.add('POST', '/api/v1/dungeons/:id/leave', async (c) => forwardInput(c, { t: 'dungeon_leave' }));

  // ---- duels (§44): approval required, no penalty ----
  r.add('POST', '/api/v1/duels/challenge', async (c) => {
    const b = await c.body();
    return forwardInput(c, { t: 'duel_challenge', target: uuid(b.target_character_id, '対象') });
  });
  r.add('POST', '/api/v1/duels/:id/accept', async (c) => forwardInput(c, { t: 'duel_accept', duel_id: String(c.params.id).slice(0, 80) }));
  r.add('POST', '/api/v1/duels/:id/decline', async (c) => forwardInput(c, { t: 'duel_decline', duel_id: String(c.params.id).slice(0, 80) }));
  r.add('POST', '/api/v1/duels/:id/surrender', async (c) => forwardInput(c, { t: 'duel_surrender' }));
}
