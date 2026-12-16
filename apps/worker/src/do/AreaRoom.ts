// Durable Object: one world instance (field shard or dungeon floor). Orders concurrent actions (drops, combat, PvP).
import { hubStub } from '../do-stubs.ts';
import {
  World, base64ToBits, bitsToBase64, newExplored, runCommand, mulberry32, GameError, ERROR_MESSAGES, characterView,
  type ClientMsg, type ServerMsg, type TransferDest, type CharacterState, type AccountRecords,
} from '@monster/shared';
import type { Env } from '../env.ts';
import { Db, q } from '../db.ts';
import { loadGame, type Game } from '../game.ts';
import { loadCharacter, commitCharacter, loadAccount, mergeAccountProgress, normalizeAccount } from '../repo.ts';
import { applyCharacterCommand, type CharacterCommand } from '../commands.ts';

interface Conn {
  charId: string;
  userId: string;
  ws: WebSocket | null;
  rowVersion: number;
  accountVersion: number;
  dirty: boolean;
  important: boolean;
  accountDirty: boolean;
  lastFlush: number;
  audits: Record<string, unknown>[];
  blocks: Set<string>; // users this player blocked or was blocked by
  chatTimes: number[];
  inputTimes: number[];
  disconnectedAt: number;
  lastStatus: string;
  lastHeartbeat: number;
  mapKey: string | null;
  flushing: Promise<void> | null;
}

const FLUSH_MS = 5000;
const GRACE_MS = 15000;

export function parseRoomId(id: string): { kind: 'field'; region: string; shard: number } | { kind: 'dungeon'; dungeon: string; floor: number; group: string } | null {
  const p = id.split(':');
  if (p[0] === 'field' && p.length === 3) return { kind: 'field', region: p[1]!, shard: Number(p[2]) };
  if (p[0] === 'dungeon' && p.length === 4) return { kind: 'dungeon', dungeon: p[1]!, floor: Number(p[2]), group: p[3]! };
  return null;
}

export class AreaRoom implements DurableObject {
  private db: Db;
  private roomId = '';
  private game: Game | null = null;
  private world: World | null = null;
  private conns = new Map<string, Conn>();
  private timer: ReturnType<typeof setInterval> | null = null;
  // tick interval monitoring (workerd freezes timers during synchronous work, so the gap between tick starts is measured)
  private tickStats = { n: 0, sum: 0, max: 0, late: 0, last: 0 };
  private tickN = 0;
  private lastGameCheck = 0;
  private emptySince = 0;

  constructor(private state: DurableObjectState, private env: Env) {
    this.db = new Db(env);
  }

  async fetch(req: Request): Promise<Response> {
    const url = new URL(req.url);
    this.roomId = req.headers.get('x-room-id') ?? this.roomId;
    try {
      if (url.pathname === '/connect') return await this.handleConnect(req);
      if (url.pathname === '/occupancy') {
        const ts = this.tickStats;
        const out = { players: this.conns.size, capacity: (await this.getGame()).cfg.world.region_instance_limit, chars: [...this.conns.keys()], tick: { count: ts.n, avg_interval_ms: ts.n ? ts.sum / ts.n : 0, max_interval_ms: ts.max, late_ticks: ts.late } };
        if (url.searchParams.get('reset') === '1') this.tickStats = { n: 0, sum: 0, max: 0, late: 0, last: 0 };
        return Response.json(out);
      }
      if (url.pathname === '/command') return await this.command(await req.json());
      if (url.pathname === '/input') return await this.input(await req.json());
      if (url.pathname === '/party-update') {
        const b = (await req.json()) as { user_id: string; party_id: string | null; members: string[] };
        for (const c of this.conns.values()) if (c.userId === b.user_id) this.world?.setParty(c.charId, b.party_id, b.members);
        return Response.json({ ok: true });
      }
      if (url.pathname === '/blocks-changed') {
        const b = (await req.json()) as { user_id: string };
        for (const c of this.conns.values()) if (c.userId === b.user_id || c.blocks.has(b.user_id)) c.blocks = await this.loadBlocks(c.userId);
        return Response.json({ ok: true });
      }
      if (url.pathname === '/chat') {
        const b = (await req.json()) as { character_id: string; text: string };
        this.areaChat(b.character_id, b.text);
        return Response.json({ ok: true });
      }
      return new Response('not found', { status: 404 });
    } catch (e) {
      if (e instanceof GameError) return Response.json({ ok: false, error: { code: e.code, message: e.message } }, { status: 200 });
      console.error('room error', e);
      return Response.json({ ok: false, error: { code: 'INTERNAL_ERROR', message: ERROR_MESSAGES.INTERNAL_ERROR } }, { status: 200 });
    }
  }

  private async getGame(): Promise<Game> {
    if (!this.game || Date.now() - this.lastGameCheck > 10000) {
      this.lastGameCheck = Date.now();
      const g = await loadGame(this.db);
      if (this.game && this.world && g.revision !== this.game.revision) { this.world.content = g.content; this.world.cfg = g.cfg; }
      if (this.world && g.configVersion !== this.game?.configVersion) this.world.cfg = g.cfg;
      this.game = g;
      if ((g.cfg.client.read_only || g.cfg.client.maintenance) && this.conns.size) void this.closeAllForOperations(g.cfg.client.maintenance ? 'メンテナンスのため接続を終了しました' : '閲覧のみの運用に切り替わったため接続を終了しました');
    }
    return this.game;
  }

  /** Read-only / maintenance: save every connected character, then close with 4002 (client returns to the start screen). */
  private async closeAllForOperations(reason: string) {
    for (const c of [...this.conns.values()]) {
      try { await this.flush(c.charId); } catch (e) { console.error('flush before close failed', e); }
      if (c.ws) { try { c.ws.send(JSON.stringify({ t: 'kicked', reason })); c.ws.close(4002, 'operations'); } catch { /* closed */ } }
    }
  }

  private ensureWorld(game: Game): World {
    if (this.world) return this.world;
    const r = parseRoomId(this.roomId);
    if (!r) throw new GameError('NOT_FOUND');
    const host = {
      send: (id: string, m: ServerMsg) => this.send(id, m),
      markDirty: (id: string, important: boolean) => { const c = this.conns.get(id); if (c) { c.dirty = true; if (important) c.important = true; } },
      markAccountDirty: (uid: string) => { for (const c of this.conns.values()) if (c.userId === uid) c.accountDirty = true; },
      transfer: (id: string, dest: TransferDest) => { void this.transfer(id, dest); },
      audit: (action: string, id: string, detail: Record<string, unknown>) => this.onAudit(action, id, detail),
    };
    const seed = Math.floor(Math.random() * 2 ** 31);
    if (r.kind === 'field') {
      const region = game.content.region.get(r.region);
      if (!region) throw new GameError('NOT_FOUND', '地域が公開されていません');
      this.world = new World({ instanceId: this.roomId, kind: 'field', region, content: game.content, cfg: game.cfg, rng: mulberry32(seed), now: Date.now(), host });
    } else {
      const dungeon = game.content.dungeon.get(r.dungeon);
      const region = dungeon ? game.content.region.get(dungeon.region_id) : undefined;
      if (!dungeon || !region || r.floor < 1 || r.floor > dungeon.floor_count) throw new GameError('NOT_FOUND', 'ダンジョンが公開されていません');
      this.world = new World({ instanceId: this.roomId, kind: 'dungeon', region, dungeon, floor: r.floor, entryNonce: seed, content: game.content, cfg: game.cfg, rng: mulberry32(seed), now: Date.now(), host });
    }
    return this.world;
  }

  private startLoop(game: Game) {
    if (this.timer) return;
    const interval = Math.max(25, Math.floor(1000 / game.cfg.combat.tick_hz));
    this.timer = setInterval(() => { void this.loop(); }, interval);
  }

  private async loop() {
    const w = this.world;
    if (!w) return;
    const now = Date.now();
    try {
      w.tick(now);
      w.flushSelf();
      this.tickN++;
      if (this.tickN % 2 === 0) for (const c of this.conns.values()) {
        const p = w.players.get(c.charId);
        if (p && c.ws) this.send(c.charId, w.snapshotFor(p));
      }
      const ts = this.tickStats;
      if (ts.last) {
        const gap = now - ts.last;
        ts.n++; ts.sum += gap; ts.max = Math.max(ts.max, gap);
        if (gap > 2 * Math.floor(1000 / (this.game?.cfg.combat.tick_hz ?? 20))) ts.late++;
      }
      ts.last = now;
      for (const c of this.conns.values()) {
        if (!c.ws && now - c.disconnectedAt > GRACE_MS) { void this.leave(c.charId, 'disconnect'); continue; }
        if (c.dirty && (c.important || now - c.lastFlush > FLUSH_MS) && !c.flushing) void this.flush(c.charId);
        if (now - c.lastHeartbeat > 15000) { c.lastHeartbeat = now; void this.heartbeat(c); }
        if (this.tickN % 40 === 0) {
          const p = w.players.get(c.charId);
          const st = p ? w.activityStatus(p) : 'offline';
          if (st !== c.lastStatus) { c.lastStatus = st; void this.presence(c, st); }
        }
      }
      if (this.tickN % 200 === 0) void this.getGame();
      if (this.conns.size === 0) {
        if (!this.emptySince) this.emptySince = now;
        if (now - this.emptySince > 60000) this.shutdown();
      } else this.emptySince = 0;
    } catch (e) {
      console.error('tick error', e);
    }
  }

  private shutdown() {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
    this.world = null; // next entry regenerates enemies and bosses (§43)
  }

  // ------------------------------------------------------------ connect
  private async handleConnect(req: Request): Promise<Response> {
    if (req.headers.get('upgrade') !== 'websocket') return new Response('expected websocket', { status: 426 });
    const charId = req.headers.get('x-character-id')!;
    const userId = req.headers.get('x-user-id')!;
    const game = await this.getGame();
    const world = this.ensureWorld(game);
    const pair = new WebSocketPair();
    const [client, server] = [pair[0], pair[1]];
    server.accept();
    const existing = this.conns.get(charId);
    if (existing) {
      // reconnect or second device: the older socket is closed (§56)
      if (existing.ws) { try { existing.ws.send(JSON.stringify({ t: 'kicked', reason: '別の接続でログインされました' })); existing.ws.close(4001, 'replaced'); } catch { /* closed */ } }
      existing.ws = server;
      existing.disconnectedAt = 0;
      const p = world.players.get(charId);
      if (p) { world.handle(charId, { t: 'resync' }); }
    } else {
      // independent loads run together: connection time is bounded by the slowest one, not their sum
      const mapKey = this.mapKey(world);
      const [row, acc, explored, party, blocks] = await Promise.all([
        loadCharacter(this.db, charId), loadAccount(this.db, userId), this.loadExplored(charId, mapKey, world), this.partyOf(userId), this.loadBlocks(userId),
      ]);
      if (!row || !acc || row.owner_user_id !== userId) { server.close(4004, 'not found'); return new Response(null, { status: 101, webSocket: client }); }
      const st = row.state as CharacterState;
      const c: Conn = {
        charId, userId, ws: server, rowVersion: row.row_version, accountVersion: acc.records_version, dirty: true, important: true, accountDirty: false,
        lastFlush: 0, audits: [], blocks, chatTimes: [], inputTimes: [], disconnectedAt: 0, lastStatus: '', lastHeartbeat: 0, mapKey, flushing: null,
      };
      this.conns.set(charId, c);
      // position for a fresh dungeon floor / unknown position is fixed by World
      world.addPlayer(st, normalizeAccount(acc.records), explored, { id: party.party_id, members: party.members });
      void this.heartbeat(c);
    }
    this.startLoop(game);
    server.addEventListener('message', (ev) => this.onMessage(charId, server, ev.data));
    server.addEventListener('close', () => this.onClose(charId, server));
    server.addEventListener('error', () => this.onClose(charId, server));
    return new Response(null, { status: 101, webSocket: client });
  }

  private mapKey(w: World): string | null {
    if (w.kind === 'field') return `region:${w.region.region_id}`;
    const f = w.dungeon?.floors[w.floor - 1];
    return f && !f.randomize_each_entry ? `dungeon:${w.dungeon!.dungeon_id}:${w.floor}` : null;
  }

  private async loadExplored(charId: string, key: string | null, w: World): Promise<Uint8Array> {
    if (!key) return newExplored(w.map.width, w.map.height);
    const row = await this.db.one<{ bits: string }>('exploration', `character_id=eq.${q(charId)}&map_key=eq.${q(key)}&select=bits`);
    return base64ToBits(row?.bits, w.map.width, w.map.height);
  }

  private async loadBlocks(userId: string): Promise<Set<string>> {
    const rows = await this.db.select<{ blocker: string; blocked: string }>('blocks', `or=(blocker.eq.${q(userId)},blocked.eq.${q(userId)})&select=blocker,blocked`);
    return new Set(rows.map((r) => (r.blocker === userId ? r.blocked : r.blocker)));
  }

  private async partyOf(userId: string): Promise<{ party_id: string | null; members: string[] }> {
    try {
      const stub = hubStub(this.env);
      const r = await stub.fetch(`https://hub/party-of?user_id=${encodeURIComponent(userId)}`);
      return (await r.json()) as { party_id: string | null; members: string[] };
    } catch {
      return { party_id: null, members: [] };
    }
  }

  private async presence(c: Conn, status: string) {
    const w = this.world;
    const p = w?.players.get(c.charId);
    try {
      const stub = hubStub(this.env);
      await stub.fetch('https://hub/presence', {
        method: 'POST',
        body: JSON.stringify({ user_id: c.userId, name: p?.st.name ?? '', status, room_id: this.roomId, area: w?.dungeon ? w.dungeon.name : w?.region.name ?? null, floor: w?.dungeon ? w.floor : null, region_id: w?.region.region_id ?? null }),
      });
    } catch { /* presence is best-effort */ }
  }

  private async heartbeat(c: Conn) {
    try {
      await this.db.update('characters', `character_id=eq.${q(c.charId)}`, { room_id: this.roomId, room_seen_at: new Date().toISOString() });
    } catch { /* retried next beat */ }
  }

  // ------------------------------------------------------------ messages
  private onMessage(charId: string, ws: WebSocket, data: unknown) {
    const c = this.conns.get(charId);
    if (!c || c.ws !== ws || !this.world) return;
    if (typeof data !== 'string' || data.length > 4096) return;
    const now = Date.now();
    c.inputTimes = c.inputTimes.filter((t) => t > now - 1000);
    if (c.inputTimes.length > 60) return; // per-second input rate limit
    c.inputTimes.push(now);
    let msg: ClientMsg;
    try { msg = JSON.parse(data) as ClientMsg; } catch { return; }
    if (!msg || typeof msg !== 'object' || typeof msg.t !== 'string') return;
    if (msg.t === 'chat') return this.areaChat(charId, msg.text);
    this.world.handle(charId, msg);
  }

  private onClose(charId: string, ws: WebSocket) {
    const c = this.conns.get(charId);
    if (!c || c.ws !== ws) return;
    c.ws = null;
    c.disconnectedAt = Date.now();
    const p = this.world?.players.get(charId);
    if (p) { p.moveDir = null; p.attackHeld = false; }
    c.important = true;
    c.dirty = true;
  }

  private send(charId: string, m: ServerMsg) {
    const c = this.conns.get(charId);
    if (!c?.ws) return;
    try { c.ws.send(JSON.stringify(m)); } catch { /* socket closing */ }
  }

  private areaChat(charId: string, text: unknown) {
    const c = this.conns.get(charId);
    const w = this.world;
    const p = w?.players.get(charId);
    if (!c || !w || !p || !this.game) return;
    if (typeof text !== 'string') return;
    const body = text.replace(/[\u0000-\u001f\u007f]/g, '').trim();
    if (!body || [...body].length > this.game.cfg.social.chat_max_length) { this.send(charId, { t: 'notice', level: 'warn', text: `チャットは1〜${this.game.cfg.social.chat_max_length}文字です` }); return; }
    const now = Date.now();
    c.chatTimes = c.chatTimes.filter((t) => t > now - 60000);
    if (c.chatTimes.length >= this.game.cfg.social.chat_rate_per_minute) { this.send(charId, { t: 'notice', level: 'warn', text: ERROR_MESSAGES.RATE_LIMITED, code: 'RATE_LIMITED' }); return; }
    c.chatTimes.push(now);
    for (const o of this.conns.values()) {
      if (o.blocks.has(c.userId) || c.blocks.has(o.userId)) continue; // §45 block filters both directions
      this.send(o.charId, { t: 'chat', channel: 'area', from: c.userId, from_name: p.st.name, text: body, at: now });
    }
  }

  // ------------------------------------------------------------ HTTP-forwarded commands (single authority while connected)
  private async command(b: { character_id: string; user_id: string; name: CharacterCommand; body: Record<string, unknown> }): Promise<Response> {
    const c = this.conns.get(b.character_id);
    const w = this.world;
    const p = w?.players.get(b.character_id);
    if (!c || !w || !p || c.userId !== b.user_id) return Response.json({ ok: false, not_present: true });
    const game = await this.getGame();
    if (b.name === 'use_item') {
      if (b.body.expected_version !== p.st.version && !p.st.recent_commands.some((x) => x.id === b.body.command_id)) throw new GameError('VERSION_CONFLICT');
      const result = w.itemUse(p, String(b.body.item_id ?? ''), typeof b.body.target === 'string' ? b.body.target : null, String(b.body.command_id ?? ''));
      await this.flush(c.charId);
      return Response.json({ ok: true, data: { result, character: w.characterView(p) } });
    }
    const ctx = { content: game.content, cfg: game.cfg, nowMs: Date.now(), rng: Math.random, atBase: w.atBase(p), inCombat: w.inCombat(p) };
    if (b.name === 'admin_grant') b.body.expected_version = p.st.version; // the admin acts on the live state
    const account = structuredClone(p.account);
    const { state, outcome } = runCommand(p.st, b.body.command_id, b.body.expected_version, (d) => applyCharacterCommand(b.name, b.body, d, account, ctx));
    if (!outcome.replayed) {
      p.st = state;
      mergeAccountProgress(p.account, account);
      Object.assign(p.account, { main_title_id: account.main_title_id, sub_title_ids: account.sub_title_ids, equipped_decorations: account.equipped_decorations });
      w.refreshDerived(p);
      c.dirty = true;
      c.important = true;
      c.accountDirty = true;
      c.audits.push(b.name === 'admin_grant'
        ? { actor: String(b.body.actor ?? ''), action: 'admin_grant', command_id: b.body.command_id, detail: { grant: outcome.result } }
        : { actor: c.userId, action: `character_${b.name}`, command_id: b.body.command_id, detail: {} });
      await this.flush(c.charId);
      w.sendSelf(p);
      if (b.name === 'admin_grant') this.send(c.charId, { t: 'notice', level: 'info', text: `${(outcome.result as { type?: string }).type === 'item_remove' ? '運営による変更' : '運営から付与されました'}: ${(outcome.result as { summary?: string }).summary ?? ''}` });
    }
    return Response.json({ ok: true, data: { result: outcome.result, replayed: outcome.replayed, character: characterView(p.st, game.content, game.cfg, { atBase: w.atBase(p), inCombat: w.inCombat(p), inDungeon: w.kind === 'dungeon' }) } });
  }

  private async input(b: { character_id: string; user_id: string; msg: ClientMsg }): Promise<Response> {
    const c = this.conns.get(b.character_id);
    if (!c || c.userId !== b.user_id || !this.world) return Response.json({ ok: false, not_present: true });
    if (b.msg.t === 'chat') this.areaChat(b.character_id, b.msg.text);
    else this.world.handleStrict(b.character_id, b.msg);
    const p = this.world.players.get(b.character_id)!;
    return Response.json({ ok: true, data: { self: this.world.snapshotFor(p) } });
  }

  // ------------------------------------------------------------ persistence
  private flush(charId: string): Promise<void> {
    const c = this.conns.get(charId);
    if (!c) return Promise.resolve();
    if (c.flushing) return c.flushing.then(() => (c.dirty ? this.flush(charId) : undefined));
    c.flushing = this.doFlush(c).finally(() => { c.flushing = null; });
    return c.flushing;
  }

  private async doFlush(c: Conn) {
    const w = this.world;
    const p = w?.players.get(c.charId);
    if (!w || !p) return;
    c.dirty = false;
    c.important = false;
    c.lastFlush = Date.now();
    const audits = c.audits.splice(0);
    const snapshot = structuredClone(p.st);
    try {
      c.rowVersion = await commitCharacter(this.db, c.charId, c.rowVersion, snapshot, audits);
    } catch (e) {
      if (e instanceof GameError && e.code === 'VERSION_CONFLICT') {
        // someone wrote outside this room; reload authoritative state and resync
        const row = await loadCharacter(this.db, c.charId);
        if (row) {
          console.warn('room version conflict, reloading', c.charId);
          c.rowVersion = row.row_version;
          p.st = row.state;
          w.refreshDerived(p);
          w.handle(c.charId, { t: 'resync' });
        }
      } else {
        c.audits.unshift(...audits);
        c.dirty = true;
        console.error('flush failed', e);
      }
    }
    if (p.exploredDirty && c.mapKey) {
      p.exploredDirty = false;
      try {
        await this.db.insert('exploration', [{ character_id: c.charId, map_key: c.mapKey, bits: bitsToBase64(p.explored), updated_at: new Date().toISOString() }], { upsert: true, onConflict: 'character_id,map_key' });
      } catch { p.exploredDirty = true; }
    }
    if (c.accountDirty) {
      c.accountDirty = false;
      await this.flushAccount(c, p.account);
    }
  }

  private async flushAccount(c: Conn, mine: AccountRecords) {
    for (let i = 0; i < 4; i++) {
      try {
        c.accountVersion = await this.db.rpc<number>('commit_account', { p_user: c.userId, p_records_version: c.accountVersion, p_records: mine });
        return;
      } catch (e) {
        if (!(e instanceof GameError && e.code === 'VERSION_CONFLICT')) { c.accountDirty = true; return; }
        const fresh = await loadAccount(this.db, c.userId);
        if (!fresh) return;
        mergeAccountProgress(fresh.records, mine);
        const sel = { main_title_id: fresh.records.main_title_id, sub_title_ids: fresh.records.sub_title_ids, equipped_decorations: fresh.records.equipped_decorations };
        Object.assign(mine, fresh.records, sel);
        c.accountVersion = fresh.records_version;
      }
    }
  }

  private onAudit(action: string, charId: string, detail: Record<string, unknown>) {
    const c = this.conns.get(charId);
    if (action === 'duel_end') {
      const users = detail.users as (string | null)[];
      if (users[0] && users[1]) {
        void this.db.insert('duel_sessions', [{ duel_id: String(detail.duel_id), challenger: users[0], target: users[1], status: detail.winner ? 'ended' : 'cancelled', winner: detail.winner_user ?? null, reason: String(detail.reason ?? '') }]).catch(() => undefined);
      }
      return;
    }
    if (c) { c.audits.push({ actor: c.userId, action, detail }); c.dirty = true; c.important = true; }
  }

  private async transfer(charId: string, dest: TransferDest) {
    const c = this.conns.get(charId);
    const w = this.world;
    const p = w?.players.get(charId);
    if (!c || !w || !p || !this.game) return;
    const st = p.st;
    if (dest.kind === 'field') {
      const region = this.game.content.region.get(dest.region_id);
      if (!region) return;
      const ent = dest.entrance_id ? region.entrances.find((e) => e.id === dest.entrance_id) : undefined;
      st.region_id = region.region_id;
      st.dungeon = null;
      st.pos = ent ? { x: ent.x + 0.5, y: ent.y + 0.5 } : { x: dest.x ?? region.entrances[0]!.x + 0.5, y: dest.y ?? region.entrances[0]!.y + 0.5 };
      if (!st.visited_regions.includes(region.region_id)) st.visited_regions.push(region.region_id);
    } else {
      st.dungeon = { dungeon_id: dest.dungeon_id, floor: dest.floor };
      st.pos = { x: 3.5, y: 3.5 };
    }
    c.dirty = true;
    c.audits.push({ actor: c.userId, action: 'transfer', detail: dest });
    await this.flush(charId);
    this.send(charId, { t: 'transfer', reason: dest.kind, ticket_hint: dest.kind === 'field' ? dest.region_id : `${dest.dungeon_id}:${dest.floor}` });
    await this.leave(charId, 'transfer');
  }

  private async leave(charId: string, reason: string) {
    const c = this.conns.get(charId);
    if (!c) return;
    await this.flush(charId);
    this.world?.removePlayer(charId);
    this.conns.delete(charId);
    try { c.ws?.close(1000, reason); } catch { /* closed */ }
    try { await this.db.update('characters', `character_id=eq.${q(charId)}&room_id=eq.${q(this.roomId)}`, { room_id: null }); } catch { /* best effort */ }
    if (reason !== 'transfer') void this.presence(c, 'offline');
  }
}
