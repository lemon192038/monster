// Durable Object (single "global" instance): online presence, parties (max 4), private/party chat, notifications.
import { areaStub } from '../do-stubs.ts';
import { ERROR_MESSAGES, GameError, FIXED_RULES, type HubServerMsg } from '@monster/shared';
import type { Env } from '../env.ts';
import { Db, q } from '../db.ts';
import { loadGame } from '../game.ts';

interface Presence { name: string; status: string; area: string | null; floor: number | null; room_id: string | null; sockets: Set<WebSocket>; away: boolean; lastSeen: number; offlineSince: number }
interface Party { party_id: string; leader: string; members: string[]; invites: Map<string, number> }

const INVITE_TTL = 120000;

export class SocialHub implements DurableObject {
  private db: Db;
  private online = new Map<string, Presence>();
  private parties = new Map<string, Party>();
  private userParty = new Map<string, string>();
  private friends = new Map<string, Set<string>>();
  private blocks = new Map<string, Set<string>>();
  private chatTimes = new Map<string, number[]>();
  private loaded: Promise<void> | null = null;
  private sweeper: ReturnType<typeof setInterval> | null = null;
  private awayMs = 180000;

  constructor(private state: DurableObjectState, private env: Env) {
    this.db = new Db(env);
  }

  private load(): Promise<void> {
    if (!this.loaded) {
      this.loaded = (async () => {
        const parties = await this.db.selectAll<{ party_id: string; leader_user_id: string }>('parties', 'disbanded_at=is.null&select=party_id,leader_user_id', 'party_id');
        const members = await this.db.selectAll<{ party_id: string; user_id: string }>('party_members', 'left_at=is.null&select=party_id,user_id', 'party_id,user_id');
        for (const p of parties) this.parties.set(p.party_id, { party_id: p.party_id, leader: p.leader_user_id, members: [], invites: new Map() });
        for (const m of members) {
          const p = this.parties.get(m.party_id);
          if (p) { p.members.push(m.user_id); this.userParty.set(m.user_id, p.party_id); }
        }
      })().catch((e) => { this.loaded = null; throw e; });
    }
    if (!this.sweeper) this.sweeper = setInterval(() => { void this.sweep(); }, 10000);
    return this.loaded;
  }

  async fetch(req: Request): Promise<Response> {
    const url = new URL(req.url);
    try {
      await this.load();
      const body = req.method === 'POST' ? ((await req.json()) as Record<string, unknown>) : {};
      const uid = String(body.user_id ?? url.searchParams.get('user_id') ?? '');
      switch (url.pathname) {
        case '/connect': return this.handleConnect(req);
        case '/presence': this.setPresence(uid, body); return Response.json({ ok: true });
        case '/party-of': {
          const p = this.partyOfUser(uid);
          return Response.json({ party_id: p?.party_id ?? null, members: p?.members ?? [] });
        }
        case '/party-rooms': {
          const p = this.partyOfUser(uid);
          return Response.json(Object.fromEntries((p?.members ?? []).filter((m) => m !== uid).map((m) => [m, this.online.get(m)?.room_id ?? null])));
        }
        case '/party': return ok(this.partyView(this.partyOfUser(uid)));
        case '/party/create': return ok(await this.createParty(uid));
        case '/party/invite': return ok(await this.invite(uid, String(body.target_user_id ?? ''), String(body.inviter_name ?? '')));
        case '/party/accept': return ok(await this.accept(uid, String(body.party_id ?? '')));
        case '/party/decline': { const p = this.parties.get(String(body.party_id ?? '')); p?.invites.delete(uid); return ok({ declined: true }); }
        case '/party/leave': return ok(await this.leave(uid, 'leave'));
        case '/party/kick': return ok(await this.kick(uid, String(body.target_user_id ?? '')));
        case '/party/disband': return ok(await this.disband(uid));
        case '/chat': return ok(await this.chat(uid, body));
        case '/relations-changed': {
          for (const u of (body.users as string[]) ?? []) { this.friends.delete(u); this.blocks.delete(u); }
          for (const u of (body.users as string[]) ?? []) await this.pushPresence(u);
          return Response.json({ ok: true });
        }
        case '/notify': { this.push(String(body.to ?? ''), body.msg as HubServerMsg); return Response.json({ ok: true }); }
        case '/presence-of': {
          const users = (url.searchParams.get('users') ?? '').split(',').filter(Boolean);
          return Response.json(Object.fromEntries(users.map((u) => [u, this.publicPresence(u)])));
        }
        case '/stats': return Response.json({ online: this.online.size, sockets: [...this.online.values()].reduce((a, p) => a + p.sockets.size, 0), parties: this.parties.size });
        default: return new Response('not found', { status: 404 });
      }
    } catch (e) {
      if (e instanceof GameError) return Response.json({ ok: false, error: { code: e.code, message: e.message } });
      console.error('hub error', e);
      return Response.json({ ok: false, error: { code: 'INTERNAL_ERROR', message: ERROR_MESSAGES.INTERNAL_ERROR } });
    }
  }

  // ------------------------------------------------------------ presence
  private handleConnect(req: Request): Response {
    if (req.headers.get('upgrade') !== 'websocket') return new Response('expected websocket', { status: 426 });
    const uid = req.headers.get('x-user-id')!;
    let name = '';
    try { name = decodeURIComponent(req.headers.get('x-user-name') ?? ''); } catch { name = ''; }
    const pair = new WebSocketPair();
    const server = pair[1];
    server.accept();
    const p = this.presenceOf(uid);
    if (name) p.name = name;
    p.sockets.add(server);
    p.offlineSince = 0;
    p.lastSeen = Date.now();
    server.addEventListener('message', (ev) => {
      try {
        const m = JSON.parse(String(ev.data)) as { t: string; at?: number; away?: boolean };
        p.lastSeen = Date.now();
        if (m.t === 'ping') server.send(JSON.stringify({ t: 'pong', at: m.at ?? 0 }));
        if (m.t === 'status' && typeof m.away === 'boolean' && m.away !== p.away) { p.away = m.away; void this.pushPresence(uid); }
      } catch { /* ignore malformed */ }
    });
    const close = () => {
      p.sockets.delete(server);
      if (p.sockets.size === 0 && !p.room_id) { p.offlineSince = Date.now(); void this.pushPresence(uid); }
    };
    server.addEventListener('close', close);
    server.addEventListener('error', close);
    void (async () => {
      this.push(uid, { t: 'party', party: this.partyView(this.partyOfUser(uid)) });
      await this.sendFriendPresence(uid);
      await this.pushPresence(uid);
    })();
    return new Response(null, { status: 101, webSocket: pair[0] });
  }

  private presenceOf(uid: string): Presence {
    let p = this.online.get(uid);
    if (!p) { p = { name: '', status: 'online', area: null, floor: null, room_id: null, sockets: new Set(), away: false, lastSeen: Date.now(), offlineSince: 0 }; this.online.set(uid, p); }
    return p;
  }

  private setPresence(uid: string, b: Record<string, unknown>) {
    const p = this.presenceOf(uid);
    const status = String(b.status ?? 'online');
    if (typeof b.name === 'string' && b.name) p.name = b.name;
    if (status === 'offline') {
      p.room_id = null; p.area = null; p.floor = null;
      if (p.sockets.size === 0) p.offlineSince = Date.now();
    } else {
      p.status = status;
      p.room_id = typeof b.room_id === 'string' ? b.room_id : null;
      p.area = typeof b.area === 'string' ? b.area : null;
      p.floor = typeof b.floor === 'number' ? b.floor : null;
      p.offlineSince = 0;
      p.lastSeen = Date.now();
    }
    void this.pushPresence(uid);
  }

  /** Only area name and dungeon floor are exposed; never coordinates (§45). */
  private publicPresence(uid: string) {
    const p = this.online.get(uid);
    const online = !!p && (p.sockets.size > 0 || !!p.room_id);
    if (!online) return { status: 'offline', area: null, floor: null };
    const away = p.away || Date.now() - p.lastSeen > this.awayMs;
    const status = away ? 'away' : p.room_id ? p.status : 'online';
    return { status, area: p.area, floor: p.floor };
  }

  private async relations(uid: string) {
    if (!this.friends.has(uid)) {
      const rows = await this.db.select<{ user_a: string; user_b: string }>('friendships', `or=(user_a.eq.${q(uid)},user_b.eq.${q(uid)})&select=user_a,user_b`);
      this.friends.set(uid, new Set(rows.map((r) => (r.user_a === uid ? r.user_b : r.user_a))));
    }
    if (!this.blocks.has(uid)) {
      const rows = await this.db.select<{ blocker: string; blocked: string }>('blocks', `or=(blocker.eq.${q(uid)},blocked.eq.${q(uid)})&select=blocker,blocked`);
      this.blocks.set(uid, new Set(rows.map((r) => (r.blocker === uid ? r.blocked : r.blocker))));
    }
    return { friends: this.friends.get(uid)!, blocks: this.blocks.get(uid)! };
  }

  private async sendFriendPresence(uid: string) {
    const { friends } = await this.relations(uid);
    const list = [...friends].map((f) => ({ user_id: f, name: this.online.get(f)?.name ?? '', ...this.publicPresence(f) }));
    this.push(uid, { t: 'presence', friends: list });
  }

  private async pushPresence(uid: string) {
    const { friends } = await this.relations(uid);
    for (const f of friends) if (this.online.get(f)?.sockets.size) await this.sendFriendPresence(f);
  }

  private push(uid: string, msg: HubServerMsg) {
    const p = this.online.get(uid);
    if (!p) return;
    const s = JSON.stringify(msg);
    for (const ws of p.sockets) { try { ws.send(s); } catch { /* closing */ } }
  }

  // ------------------------------------------------------------ parties (§16, §76)
  private partyOfUser(uid: string): Party | undefined {
    const id = this.userParty.get(uid);
    return id ? this.parties.get(id) : undefined;
  }

  private partyView(p: Party | undefined) {
    if (!p) return null;
    return { party_id: p.party_id, leader: p.leader, members: p.members.map((m) => ({ user_id: m, name: this.online.get(m)?.name ?? '', online: this.publicPresence(m).status !== 'offline' })) };
  }

  private async notifyParty(p: Party | undefined, extraUsers: string[] = []) {
    const users = new Set([...(p?.members ?? []), ...extraUsers]);
    for (const u of users) {
      const mine = this.partyOfUser(u);
      this.push(u, { t: 'party', party: this.partyView(mine) });
      const room = this.online.get(u)?.room_id;
      if (room) {
        try {
          await areaStub(this.env, room).fetch('https://room/party-update', {
            method: 'POST', headers: { 'x-room-id': room }, body: JSON.stringify({ user_id: u, party_id: mine?.party_id ?? null, members: mine?.members ?? [] }),
          });
        } catch { /* room gone */ }
      }
    }
  }

  private async createParty(uid: string) {
    if (this.partyOfUser(uid)) throw new GameError('CONFLICT', 'すでにパーティに参加しています');
    const [row] = await this.db.insert<{ party_id: string }>('parties', [{ leader_user_id: uid }]);
    await this.db.insert('party_members', [{ party_id: row!.party_id, user_id: uid }]);
    const p: Party = { party_id: row!.party_id, leader: uid, members: [uid], invites: new Map() };
    this.parties.set(p.party_id, p);
    this.userParty.set(uid, p.party_id);
    await this.notifyParty(p);
    return this.partyView(p);
  }

  private async invite(uid: string, target: string, inviterName: string) {
    const p = this.partyOfUser(uid);
    if (!p) throw new GameError('CONFLICT', 'パーティに参加していません');
    if (p.leader !== uid) throw new GameError('FORBIDDEN', '招待はリーダーのみ行えます');
    if (!target || target === uid) throw new GameError('VALIDATION_ERROR');
    if (p.members.length >= FIXED_RULES.party_max_members) throw new GameError('CONFLICT', 'パーティは最大4人です');
    const { blocks } = await this.relations(uid);
    if (blocks.has(target)) throw new GameError('CONFLICT', '招待できませんでした'); // blocked either way: do not reveal
    p.invites.set(target, Date.now() + INVITE_TTL);
    this.push(target, { t: 'invite', party_id: p.party_id, from: uid, from_name: inviterName || this.online.get(uid)?.name || '' });
    return { invited: target };
  }

  private async accept(uid: string, partyId: string) {
    const p = this.parties.get(partyId);
    const exp = p?.invites.get(uid);
    if (!p || !exp || exp < Date.now()) throw new GameError('NOT_FOUND', '招待が見つかりません');
    if (this.partyOfUser(uid)) throw new GameError('CONFLICT', 'すでにパーティに参加しています');
    if (p.members.length >= FIXED_RULES.party_max_members) throw new GameError('CONFLICT', 'パーティは最大4人です'); // 5th is refused (§170.3)
    p.invites.delete(uid);
    p.members.push(uid);
    this.userParty.set(uid, p.party_id);
    try {
      await this.db.insert('party_members', [{ party_id: p.party_id, user_id: uid }]);
    } catch (e) {
      p.members = p.members.filter((m) => m !== uid);
      this.userParty.delete(uid);
      throw e;
    }
    await this.notifyParty(p);
    return this.partyView(p);
  }

  private async removeMember(p: Party, uid: string) {
    p.members = p.members.filter((m) => m !== uid);
    this.userParty.delete(uid);
    await this.db.update('party_members', `party_id=eq.${q(p.party_id)}&user_id=eq.${q(uid)}&left_at=is.null`, { left_at: new Date().toISOString() });
    if (p.members.length === 0) {
      this.parties.delete(p.party_id);
      await this.db.update('parties', `party_id=eq.${q(p.party_id)}`, { disbanded_at: new Date().toISOString() });
    } else if (p.leader === uid) {
      p.leader = p.members[0]!; // §16 leader leaves -> transfer to a remaining member
      await this.db.update('parties', `party_id=eq.${q(p.party_id)}`, { leader_user_id: p.leader });
    }
  }

  private async leave(uid: string, _reason: string) {
    const p = this.partyOfUser(uid);
    if (!p) throw new GameError('CONFLICT', 'パーティに参加していません');
    await this.removeMember(p, uid);
    await this.notifyParty(this.parties.get(p.party_id), [uid]);
    return { left: true };
  }

  private async kick(uid: string, target: string) {
    const p = this.partyOfUser(uid);
    if (!p || p.leader !== uid) throw new GameError('FORBIDDEN', '除名はリーダーのみ行えます');
    if (!p.members.includes(target) || target === uid) throw new GameError('NOT_FOUND');
    await this.removeMember(p, target);
    await this.notifyParty(p, [target]);
    return { kicked: target };
  }

  private async disband(uid: string) {
    const p = this.partyOfUser(uid);
    if (!p || p.leader !== uid) throw new GameError('FORBIDDEN', '解散はリーダーのみ行えます');
    const members = [...p.members];
    for (const m of members) await this.removeMember(p, m);
    await this.notifyParty(undefined, members);
    return { disbanded: true };
  }

  private async sweep() {
    const game = await loadGame(this.db).catch(() => null);
    const timeout = (game?.cfg.world.party_disconnect_timeout_sec ?? 120) * 1000;
    if (game) this.awayMs = game.cfg.social.away_after_sec * 1000;
    const now = Date.now();
    for (const p of [...this.parties.values()]) {
      for (const [u, exp] of p.invites) if (exp < now) p.invites.delete(u);
      for (const m of [...p.members]) {
        const pr = this.online.get(m);
        const offlineFor = !pr ? Infinity : pr.offlineSince ? now - pr.offlineSince : 0;
        if (offlineFor > timeout) { await this.removeMember(p, m); await this.notifyParty(this.parties.get(p.party_id), [m]); }
      }
    }
  }

  // ------------------------------------------------------------ chat (§45, §82)
  private async chat(uid: string, b: Record<string, unknown>) {
    const game = await loadGame(this.db);
    const text = String(b.text ?? '').replace(/[\u0000-\u001f\u007f]/g, '').trim();
    if (!text || [...text].length > game.cfg.social.chat_max_length) throw new GameError('VALIDATION_ERROR', `チャットは1〜${game.cfg.social.chat_max_length}文字です`);
    const now = Date.now();
    const times = (this.chatTimes.get(uid) ?? []).filter((t) => t > now - 60000);
    if (times.length >= game.cfg.social.chat_rate_per_minute) throw new GameError('RATE_LIMITED');
    times.push(now);
    this.chatTimes.set(uid, times);
    const name = String(b.name ?? this.online.get(uid)?.name ?? '');
    const { blocks } = await this.relations(uid);
    if (b.channel === 'private') {
      const to = String(b.to ?? '');
      if (!to || to === uid) throw new GameError('VALIDATION_ERROR');
      if (blocks.has(to)) throw new GameError('FORBIDDEN', 'このプレイヤーにはメッセージを送れません');
      await this.db.insert('chat_messages', [{ channel: 'private', sender: uid, recipient: to, body: text }]);
      const msg: HubServerMsg = { t: 'chat', channel: 'private', from: uid, from_name: name, to, text, at: now };
      this.push(to, msg);
      this.push(uid, msg);
      return { delivered: true };
    }
    if (b.channel === 'party') {
      const p = this.partyOfUser(uid);
      if (!p) throw new GameError('CONFLICT', 'パーティに参加していません');
      await this.db.insert('chat_messages', [{ channel: 'party', sender: uid, party_id: p.party_id, body: text }]);
      for (const m of p.members) {
        if (m !== uid && blocks.has(m)) continue;
        this.push(m, { t: 'chat', channel: 'party', from: uid, from_name: name, text, at: now });
      }
      return { delivered: true };
    }
    throw new GameError('VALIDATION_ERROR');
  }
}

function ok(data: unknown) {
  return Response.json({ ok: true, data });
}
