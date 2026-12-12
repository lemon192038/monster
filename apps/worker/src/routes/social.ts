// Friends (100), blocks, parties (4), chat (§16, §45, §81, §82). Parties and private/party chat live in SocialHub.
import { FIXED_RULES, GameError } from '@monster/shared';
import { q } from '../db.ts';
import { audit } from '../repo.ts';
import { hubCall, rateLimit, roomCall, roomsOfUsers, liveRoomOf, type Ctx, type Router } from '../ctx.ts';
import { uuid } from '../http.ts';
import { displayNames } from './account.ts';
import { ownedCharacter } from '../repo.ts';

async function isBlockedEither(c: Ctx, a: string, b: string) {
  const rows = await c.db.select('blocks', `or=(and(blocker.eq.${q(a)},blocked.eq.${q(b)}),and(blocker.eq.${q(b)},blocked.eq.${q(a)}))&select=blocker`);
  return rows.length > 0;
}

async function friendCount(c: Ctx, u: string) {
  const rows = await c.db.select('friendships', `or=(user_a.eq.${q(u)},user_b.eq.${q(u)})&select=user_a`);
  return rows.length;
}

async function activeAccount(c: Ctx, u: string) {
  const row = await c.db.one<{ account_status: string }>('accounts', `auth_user_id=eq.${q(u)}&select=account_status`);
  if (!row || row.account_status !== 'active') throw new GameError('NOT_FOUND', 'プレイヤーが見つかりません');
}

async function relationsChanged(c: Ctx, users: string[]) {
  try { await hubCall(c.env, '/relations-changed', { users }); } catch { /* hub reloads lazily */ }
  for (const room of await roomsOfUsers(c.db, users)) {
    for (const u of users) { try { await roomCall(c.env, room, '/blocks-changed', { user_id: u }); } catch { /* room gone */ } }
  }
}

async function myName(c: Ctx, u: string) {
  return (await displayNames(c.db, [u])).get(u) ?? '';
}

export function registerSocialRoutes(r: Router) {
  // ---- friends ----
  r.add('GET', '/api/v1/friends', async (c) => {
    const me = (await c.user()).id;
    await c.account();
    const rows = await c.db.select<{ user_a: string; user_b: string; created_at: string }>('friendships', `or=(user_a.eq.${q(me)},user_b.eq.${q(me)})&select=user_a,user_b,created_at`);
    const ids = rows.map((x) => (x.user_a === me ? x.user_b : x.user_a));
    const names = await displayNames(c.db, ids);
    let pres: Record<string, { status: string; area: string | null; floor: number | null }> = {};
    if (ids.length) { try { pres = await hubCall(c.env, `/presence-of?users=${ids.join(',')}`); } catch { /* offline view */ } }
    const incoming = await c.db.select<{ request_id: string; from_user: string; created_at: string }>('friend_requests', `to_user=eq.${q(me)}&status=eq.pending&select=request_id,from_user,created_at&order=created_at.desc`);
    const outgoing = await c.db.select<{ request_id: string; to_user: string; created_at: string }>('friend_requests', `from_user=eq.${q(me)}&status=eq.pending&select=request_id,to_user,created_at&order=created_at.desc`);
    const reqNames = await displayNames(c.db, [...incoming.map((x) => x.from_user), ...outgoing.map((x) => x.to_user)]);
    return {
      limit: FIXED_RULES.friend_limit,
      friends: ids.map((id, i) => ({ user_id: id, name: names.get(id) ?? '', since: rows[i]!.created_at, ...(pres[id] ?? { status: 'offline', area: null, floor: null }) })),
      incoming: incoming.map((x) => ({ request_id: x.request_id, user_id: x.from_user, name: reqNames.get(x.from_user) ?? '', created_at: x.created_at })),
      outgoing: outgoing.map((x) => ({ request_id: x.request_id, user_id: x.to_user, name: reqNames.get(x.to_user) ?? '', created_at: x.created_at })),
    };
  });

  r.add('POST', '/api/v1/friends/requests', async (c) => {
    const me = (await c.user()).id;
    await c.account();
    const b = await c.body();
    const target = uuid(b.target_user_id, 'プレイヤー');
    if (target === me) throw new GameError('VALIDATION_ERROR', '自分には申請できません');
    await rateLimit(c, 'friend_req', me, 30, 3600);
    await activeAccount(c, target);
    if (await isBlockedEither(c, me, target)) throw new GameError('FORBIDDEN', '申請できません');
    const [a, bb] = me < target ? [me, target] : [target, me];
    if ((await c.db.select('friendships', `user_a=eq.${a}&user_b=eq.${bb}&select=user_a`)).length) throw new GameError('CONFLICT', 'すでにフレンドです');
    if ((await friendCount(c, me)) >= FIXED_RULES.friend_limit) throw new GameError('CONFLICT', 'フレンド数が上限(100人)です');
    const reverse = await c.db.one<{ request_id: string }>('friend_requests', `from_user=eq.${q(target)}&to_user=eq.${q(me)}&status=eq.pending&select=request_id`);
    if (reverse) throw new GameError('CONFLICT', '相手から申請が届いています。受信一覧から承認してください');
    let row;
    try {
      [row] = await c.db.insert<{ request_id: string }>('friend_requests', [{ from_user: me, to_user: target }]);
    } catch (e) {
      if (e instanceof GameError && e.code === 'CONFLICT') throw new GameError('CONFLICT', 'すでに申請済みです');
      throw e;
    }
    try { await hubCall(c.env, '/notify', { to: target, msg: { t: 'friend_request', from: me, from_name: await myName(c, me) } }); } catch { /* offline */ }
    return { request_id: row!.request_id };
  });

  r.add('POST', '/api/v1/friends/requests/:id/accept', async (c) => {
    const me = (await c.user()).id;
    await c.account();
    const res = await c.db.rpc<{ user_a: string; user_b: string }>('accept_friend_request', { p_request: uuid(c.params.id, '申請'), p_user: me, p_limit: FIXED_RULES.friend_limit });
    await relationsChanged(c, [res.user_a, res.user_b]);
    return { accepted: true };
  });

  r.add('POST', '/api/v1/friends/requests/:id/decline', async (c) => {
    const me = (await c.user()).id;
    await c.account();
    const rows = await c.db.update('friend_requests', `request_id=eq.${q(uuid(c.params.id, '申請'))}&to_user=eq.${q(me)}&status=eq.pending`, { status: 'declined', responded_at: new Date().toISOString() });
    if (!rows.length) throw new GameError('NOT_FOUND', '申請が見つかりません');
    return { declined: true };
  });

  r.add('POST', '/api/v1/friends/requests/:id/cancel', async (c) => {
    const me = (await c.user()).id;
    await c.account();
    const rows = await c.db.update('friend_requests', `request_id=eq.${q(uuid(c.params.id, '申請'))}&from_user=eq.${q(me)}&status=eq.pending`, { status: 'cancelled', responded_at: new Date().toISOString() });
    if (!rows.length) throw new GameError('NOT_FOUND', '申請が見つかりません');
    return { cancelled: true };
  });

  r.add('DELETE', '/api/v1/friends/:id', async (c) => {
    const me = (await c.user()).id;
    await c.account();
    const other = uuid(c.params.id, 'フレンド');
    const [a, b] = me < other ? [me, other] : [other, me];
    await c.db.delete('friendships', `user_a=eq.${a}&user_b=eq.${b}`); // only the caller's own relation
    await relationsChanged(c, [me, other]);
    return { removed: true };
  });

  // Player search by character name (prefix). Returns only names and user ids; blocked users are excluded.
  r.add('GET', '/api/v1/players/search', async (c) => {
    const me = (await c.user()).id;
    await c.account();
    await rateLimit(c, 'search', me, 30);
    const name = (c.url.searchParams.get('name') ?? '').trim();
    if ([...name].length < 1 || [...name].length > 16) throw new GameError('VALIDATION_ERROR', '名前を1〜16文字で入力してください');
    const escaped = name.replace(/[%_*,()\\]/g, '');
    if (!escaped) return { items: [] };
    const rows = await c.db.select<{ owner_user_id: string; name: string }>('characters', `name=ilike.${encodeURIComponent(escaped)}*&deleted_at=is.null&select=owner_user_id,name&limit=40`);
    const blocks = await c.db.select<{ blocker: string; blocked: string }>('blocks', `or=(blocker.eq.${q(me)},blocked.eq.${q(me)})&select=blocker,blocked`);
    const hidden = new Set(blocks.map((x) => (x.blocker === me ? x.blocked : x.blocker)));
    const seen = new Set<string>();
    const items: { user_id: string; name: string }[] = [];
    for (const x of rows) {
      if (x.owner_user_id === me || hidden.has(x.owner_user_id) || seen.has(x.owner_user_id)) continue;
      seen.add(x.owner_user_id);
      items.push({ user_id: x.owner_user_id, name: x.name });
    }
    return { items: items.slice(0, 20) };
  });

  // ---- blocks ----
  r.add('GET', '/api/v1/blocks', async (c) => {
    const me = (await c.user()).id;
    await c.account();
    const rows = await c.db.select<{ blocked: string; created_at: string }>('blocks', `blocker=eq.${q(me)}&select=blocked,created_at&order=created_at.desc`);
    const names = await displayNames(c.db, rows.map((x) => x.blocked));
    return { items: rows.map((x) => ({ user_id: x.blocked, name: names.get(x.blocked) ?? '', created_at: x.created_at })) };
  });

  r.add('POST', '/api/v1/blocks', async (c) => {
    const me = (await c.user()).id;
    await c.account();
    const b = await c.body();
    const target = uuid(b.target_user_id, 'プレイヤー');
    if (target === me) throw new GameError('VALIDATION_ERROR', '自分はブロックできません');
    await activeAccount(c, target);
    await c.db.rpc('block_user', { p_blocker: me, p_blocked: target });
    await audit(c.db, { actor: me, action: 'block', target });
    await relationsChanged(c, [me, target]);
    return { blocked: true };
  });

  r.add('DELETE', '/api/v1/blocks/:id', async (c) => {
    const me = (await c.user()).id;
    await c.account();
    const target = uuid(c.params.id, 'プレイヤー');
    await c.db.delete('blocks', `blocker=eq.${q(me)}&blocked=eq.${q(target)}`); // only blocks created by the caller
    await relationsChanged(c, [me, target]);
    return { unblocked: true };
  });

  // ---- parties ----
  r.add('GET', '/api/v1/parties/current', async (c) => {
    const me = (await c.user()).id;
    await c.account();
    return { party: await hubCall(c.env, `/party?user_id=${encodeURIComponent(me)}`) };
  });
  r.add('POST', '/api/v1/parties', async (c) => {
    const me = (await c.user()).id;
    await c.account();
    return { party: await hubCall(c.env, '/party/create', { user_id: me }) };
  });
  const partyOp = (op: string, needsTarget: boolean) => async (c: Ctx) => {
    const me = (await c.user()).id;
    await c.account();
    const b = await c.body();
    const partyId = uuid(c.params.id, 'パーティ');
    const body: Record<string, unknown> = { user_id: me, party_id: partyId };
    if (op !== 'accept' && op !== 'decline') {
      const cur = await hubCall<{ party_id: string } | null>(c.env, `/party?user_id=${encodeURIComponent(me)}`);
      if (!cur || cur.party_id !== partyId) throw new GameError('NOT_FOUND', 'パーティが見つかりません');
    }
    if (needsTarget) body.target_user_id = uuid(b.target_user_id, '対象');
    if (op === 'invite') { await rateLimit(c, 'party_invite', me, 30); body.inviter_name = await myName(c, me); }
    const res = await hubCall(c.env, `/party/${op}`, body);
    await audit(c.db, { actor: me, action: `party_${op}`, target: partyId, detail: needsTarget ? { target: body.target_user_id, reason: typeof b.reason === 'string' ? b.reason.slice(0, 100) : null } : {} });
    return res;
  };
  r.add('POST', '/api/v1/parties/:id/invite', partyOp('invite', true));
  r.add('POST', '/api/v1/parties/:id/accept', partyOp('accept', false));
  r.add('POST', '/api/v1/parties/:id/decline', partyOp('decline', false));
  r.add('POST', '/api/v1/parties/:id/leave', partyOp('leave', false));
  r.add('POST', '/api/v1/parties/:id/kick', partyOp('kick', true));
  r.add('POST', '/api/v1/parties/:id/disband', partyOp('disband', false));

  // ---- chat (§45): area via the room, private/party via the hub. Success only after delivery is confirmed. ----
  r.add('POST', '/api/v1/chat/messages', async (c) => {
    const me = (await c.user()).id;
    await c.account();
    const b = await c.body();
    const text = typeof b.text === 'string' ? b.text : '';
    if (b.channel === 'area') {
      const id = uuid(b.character_id, 'キャラクター');
      await ownedCharacter(c.db, id, me);
      const room = await liveRoomOf(c.db, id);
      if (!room) throw new GameError('CONFLICT', 'ワールドに接続していません');
      await roomCall(c.env, room, '/chat', { character_id: id, text });
      return { delivered: true };
    }
    if (b.channel === 'private' || b.channel === 'party') {
      const to = b.channel === 'private' ? uuid(b.to_user_id, '宛先') : undefined;
      if (to) await activeAccount(c, to);
      return hubCall(c.env, '/chat', { user_id: me, channel: b.channel, to, text, name: await myName(c, me) });
    }
    throw new GameError('VALIDATION_ERROR', 'チャット範囲が不正です');
  });

  // Recent private messages with one user (both directions), newest first, blocked pairs excluded.
  r.add('GET', '/api/v1/chat/private/:userId', async (c) => {
    const me = (await c.user()).id;
    await c.account();
    const other = uuid(c.params.userId, 'プレイヤー');
    if (await isBlockedEither(c, me, other)) return { items: [] };
    const rows = await c.db.select<{ sender: string; recipient: string; body: string; created_at: string }>('chat_messages', `channel=eq.private&or=(and(sender.eq.${q(me)},recipient.eq.${q(other)}),and(sender.eq.${q(other)},recipient.eq.${q(me)}))&select=sender,recipient,body,created_at&order=created_at.desc&limit=50`);
    return { items: rows };
  });
}
