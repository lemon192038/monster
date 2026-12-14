// Account, guest start/linking, terms, profile, bestiary, export/delete (§3, §25, §45, §120).
import { applyAccountCommand } from '../commands.ts';
import { bestiaryEntry, isActive, GameError, FIXED_RULES, APP_VERSION, API_VERSION, SCHEMA_VERSION, type CharacterState } from '@monster/shared';
import { q } from '../db.ts';
import { loadGame } from '../game.ts';
import { loadAccount, mutateAccount, normalizeAccount, requireAccount, audit } from '../repo.ts';
import { verifyToken } from '../auth.ts';
import { clientIp, rateLimit, type Router } from '../ctx.ts';
import { uuid } from '../http.ts';

const CLIENT_VERSION_RE = /^\d+\.\d+\.\d+$/;

function cmpVersion(a: string, b: string) {
  const pa = a.split('.').map(Number);
  const pb = b.split('.').map(Number);
  for (let i = 0; i < 3; i++) if ((pa[i] ?? 0) !== (pb[i] ?? 0)) return (pa[i] ?? 0) - (pb[i] ?? 0);
  return 0;
}

/** Display name of a user = name of their most recently played character (users have no separate handle). */
export async function displayNames(db: import('../db.ts').Db, users: string[]): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  if (users.length === 0) return out;
  const rows = await db.select<{ owner_user_id: string; name: string }>('characters', `owner_user_id=in.(${users.map(q).join(',')})&deleted_at=is.null&select=owner_user_id,name,updated_at&order=updated_at.desc`);
  for (const r of rows) if (!out.has(r.owner_user_id)) out.set(r.owner_user_id, r.name);
  return out;
}

export function registerAccountRoutes(r: Router) {
  r.add('GET', '/api/v1/health', async (c) => {
    const started = Date.now();
    let db = 'ok';
    try { await c.db.select('content_meta', 'select=revision&limit=1'); } catch { db = 'unavailable'; }
    return { status: db === 'ok' ? 'ok' : 'degraded', db, environment: c.env.ENVIRONMENT ?? 'unknown', latency_ms: Date.now() - started };
  });

  // Public boot info: no character or undiscovered data.
  r.add('GET', '/api/v1/boot', async (c) => {
    const game = await loadGame(c.db);
    const v = c.url.searchParams.get('client_version') ?? '';
    const tooOld = CLIENT_VERSION_RE.test(v) && cmpVersion(v, game.cfg.client.minimum_client_version) < 0;
    return {
      maintenance: game.cfg.client.maintenance, maintenance_message: game.cfg.client.maintenance_message,
      read_only: game.cfg.client.read_only, read_only_message: game.cfg.client.read_only_message,
      minimum_client_version: game.cfg.client.minimum_client_version, update_required: tooOld,
      terms_version: game.cfg.client.terms_version, terms_text: game.cfg.client.terms_text, content_revision: game.revision,
      start_species_asset_set_id: game.content.species.get(FIXED_RULES.start_species_id)?.asset_set_id ?? 'proc:blob',
      body_colors: [...game.content.body_color.values()].filter((b) => isActive(game.content, 'body_color', b.color_id)).sort((a, b) => a.sort - b.sort),
      rules: { max_level: FIXED_RULES.max_level, evolution_unlock_level: FIXED_RULES.evolution_unlock_level, stat_points_per_level: FIXED_RULES.stat_points_per_level, skill_points_per_level: FIXED_RULES.skill_points_per_level, skill_slots: FIXED_RULES.skill_slots, party_max_members: FIXED_RULES.party_max_members, friend_limit: FIXED_RULES.friend_limit, synthesis_min: FIXED_RULES.synthesis_min, synthesis_max: FIXED_RULES.synthesis_max, parry_input: game.cfg.combat.parry_input },
      chat_max_length: game.cfg.social.chat_max_length,
      // public Supabase values (anon key is designed to be public; RLS + server checks protect data)
      auth: { supabase_url: c.env.SUPABASE_PUBLIC_URL || c.env.SUPABASE_URL, anon_key: c.env.SUPABASE_ANON_KEY },
      tick_hz: game.cfg.combat.tick_hz,
      release: {
        app_version: APP_VERSION, api_version: API_VERSION, schema_version: SCHEMA_VERSION, content_version: game.revision,
        minimum_client_version: game.cfg.client.minimum_client_version,
        update_available: CLIENT_VERSION_RE.test(v) && cmpVersion(v, APP_VERSION) < 0,
      },
    };
  });

  r.add('GET', '/api/v1/account/me', async (c) => {
    const user = await c.user();
    const acc = await loadAccount(c.db, user.id);
    if (!acc) return { user_id: user.id, registered: false, is_guest: user.isAnonymous, linked_methods: user.email ? ['email'] : [] };
    const game = await loadGame(c.db);
    const row = await c.db.one<{ created_at: string }>('accounts', `auth_user_id=eq.${q(user.id)}&select=created_at`);
    return {
      user_id: user.id, registered: true, account_status: acc.account_status, is_guest: acc.is_guest && user.isAnonymous,
      linked_methods: user.email ? ['email'] : [], created_at: row?.created_at ?? null,
      terms_accepted: acc.terms_version === game.cfg.client.terms_version, terms_version: game.cfg.client.terms_version,
      profile_image_status: (await c.db.one<{ profile_image_status: string }>('accounts', `auth_user_id=eq.${q(user.id)}&select=profile_image_status`))?.profile_image_status ?? 'none',
      main_title_id: acc.records.main_title_id, sub_title_ids: acc.records.sub_title_ids, equipped_decorations: acc.records.equipped_decorations,
    };
  });

  // The guest identity is issued by Supabase Auth (anonymous sign-in); the device never chooses the user id.
  // This endpoint registers the account row idempotently (same user => same account), with IP rate limiting.
  r.add('POST', '/api/v1/guest/start', async (c) => {
    const user = await c.user();
    const game = await loadGame(c.db);
    await rateLimit(c, 'guest_start', clientIp(c.req), game.cfg.security.guest_start_per_ip_per_hour, 3600);
    const b = await c.body();
    if (b.accept_terms_version !== undefined && b.accept_terms_version !== game.cfg.client.terms_version) throw new GameError('VALIDATION_ERROR', '利用規約が更新されています。再度確認してください');
    await c.db.insert('accounts', [{ auth_user_id: user.id, is_guest: user.isAnonymous, records: normalizeAccount(null), ...(b.accept_terms_version ? { terms_version: b.accept_terms_version } : {}) }], { upsert: true, onConflict: 'auth_user_id', ignoreDuplicates: true });
    await c.db.update('accounts', `auth_user_id=eq.${q(user.id)}`, { last_login_at: new Date().toISOString(), ...(b.accept_terms_version ? { terms_version: b.accept_terms_version } : {}) });
    const acc = await requireAccount(c.db, user.id);
    return { user_id: user.id, is_guest: acc.is_guest, terms_accepted: acc.terms_version === game.cfg.client.terms_version };
  });

  r.add('POST', '/api/v1/account/terms', async (c) => {
    const user = await c.user();
    await c.account();
    const b = await c.body();
    const game = await loadGame(c.db);
    if (b.terms_version !== game.cfg.client.terms_version) throw new GameError('VALIDATION_ERROR', '利用規約のバージョンが一致しません');
    await c.db.update('accounts', `auth_user_id=eq.${q(user.id)}`, { terms_version: b.terms_version });
    return { terms_accepted: true };
  });

  // §3/§120: link guest data to a permanent account. Same-user upgrade (anonymous -> email via Supabase updateUser)
  // just flips the flag. Cross-user link moves characters only when the target has none (never overwrites).
  r.add('POST', '/api/v1/auth/link-guest', async (c) => {
    const user = await c.user();
    if (user.isAnonymous) throw new GameError('AUTH_REQUIRED', 'メールアドレスでログインしてから連携してください');
    await rateLimit(c, 'link', user.id, 10, 3600);
    const b = await c.body();
    if (b.guest_access_token === undefined) {
      const acc = await loadAccount(c.db, user.id);
      if (!acc) await c.db.insert('accounts', [{ auth_user_id: user.id, is_guest: false, records: normalizeAccount(null) }]);
      else await c.db.update('accounts', `auth_user_id=eq.${q(user.id)}`, { is_guest: false, linked_at: new Date().toISOString() });
      return { linked: true, moved_characters: 0 };
    }
    if (typeof b.guest_access_token !== 'string' || b.guest_access_token.length > 4096) throw new GameError('VALIDATION_ERROR');
    let guest;
    try { guest = await verifyToken(b.guest_access_token, c.env); } catch { throw new GameError('AUTH_INVALID', 'ゲストのセッションが無効です'); }
    if (!guest.isAnonymous) throw new GameError('VALIDATION_ERROR', 'ゲストアカウントではありません');
    if (guest.id === user.id) return { linked: true, moved_characters: 0 };
    const gacc = await requireAccount(c.db, guest.id);
    let target = await loadAccount(c.db, user.id);
    if (!target) {
      await c.db.insert('accounts', [{ auth_user_id: user.id, is_guest: false, records: normalizeAccount(null), terms_version: gacc.terms_version }]);
      target = await requireAccount(c.db, user.id);
    }
    const merged = structuredClone(target.records);
    for (const k of ['discovered_species', 'discovered_evolutions', 'titles', 'decorations'] as const) for (const v of gacc.records[k]) if (!merged[k].includes(v)) merged[k].push(v);
    for (const [k, v] of Object.entries(gacc.records.achievements)) if (!merged.achievements[k]) merged.achievements[k] = v;
    const moved = await c.db.rpc<number>('link_guest', { p_guest: guest.id, p_target: user.id, p_records: merged });
    return { linked: true, moved_characters: moved };
  });

  // ---- profile (§91) ----
  r.add('PUT', '/api/v1/profile/titles', async (c) => {
    const user = await c.user();
    await c.account();
    const b = await c.body();
    const game = await loadGame(c.db);
    let out: unknown;
    await mutateAccount(c.db, user.id, (rec) => { out = applyAccountCommand('set_titles', b, rec, { content: game.content, cfg: game.cfg, nowMs: Date.now(), rng: Math.random, atBase: false, inCombat: false }); });
    return out;
  });
  r.add('PUT', '/api/v1/profile/decorations', async (c) => {
    const user = await c.user();
    await c.account();
    const b = await c.body();
    const game = await loadGame(c.db);
    let out: unknown;
    await mutateAccount(c.db, user.id, (rec) => { out = applyAccountCommand('set_decorations', b, rec, { content: game.content, cfg: game.cfg, nowMs: Date.now(), rng: Math.random, atBase: false, inCombat: false }); });
    return out;
  });

  // Public profile of another player: name, species (only if the viewer discovered it), level, history, records, titles.
  r.add('GET', '/api/v1/profiles/:userId', async (c) => {
    const me = await c.user();
    const viewer = await c.account();
    const target = uuid(c.params.userId, 'プレイヤー');
    const blocked = await c.db.select('blocks', `or=(and(blocker.eq.${q(me.id)},blocked.eq.${q(target)}),and(blocker.eq.${q(target)},blocked.eq.${q(me.id)}))&select=blocker`);
    if (blocked.length && target !== me.id) throw new GameError('NOT_FOUND');
    const acc = await loadAccount(c.db, target);
    if (!acc || acc.account_status !== 'active') throw new GameError('NOT_FOUND');
    const game = await loadGame(c.db);
    const rows = await c.db.select<{ character_id: string; state: CharacterState }>('characters', `owner_user_id=eq.${q(target)}&deleted_at=is.null&select=character_id,state&order=updated_at.desc&limit=1`);
    const st = rows[0]?.state;
    const known = (sp: string) => target === me.id || viewer.records.discovered_species.includes(sp);
    const imgRow = await c.db.one<{ profile_image_status: string }>('accounts', `auth_user_id=eq.${q(target)}&select=profile_image_status`);
    return {
      user_id: target,
      name: st?.name ?? '',
      species_name: st && known(st.species_id) ? game.content.species.get(st.species_id)?.display_name ?? null : null,
      level: st?.level ?? null,
      evolution_history: st ? st.evolution_history.map((h) => ({ at: h.at, kind: h.kind, species_name: known(h.species_id) ? game.content.species.get(h.species_id)?.display_name ?? null : null })) : [],
      defeat_total: st ? Object.values(st.records.defeats).reduce((a, b) => a + b, 0) : 0,
      achievements: Object.keys(acc.records.achievements).map((id) => game.content.achievement.get(id)?.display_name ?? '').filter(Boolean),
      main_title: acc.records.main_title_id ? game.content.title.get(acc.records.main_title_id)?.display_name ?? null : null,
      sub_titles: acc.records.sub_title_ids.map((t) => game.content.title.get(t)?.display_name ?? '').filter(Boolean),
      decorations: Object.fromEntries(Object.entries(acc.records.equipped_decorations).map(([slot, id]) => [slot, game.content.decoration.get(id!) ?? null])),
      has_image: imgRow?.profile_image_status === 'approved' || (target === me.id && imgRow?.profile_image_status === 'pending'),
    };
  });

  // ---- bestiary (§25): discovered species only; undiscovered => 404 without any detail ----
  r.add('GET', '/api/v1/bestiary', async (c) => {
    await c.user();
    const acc = await c.account();
    const game = await loadGame(c.db);
    const cat = c.url.searchParams.get('category');
    const qtext = (c.url.searchParams.get('q') ?? '').slice(0, 40);
    const items = acc.records.discovered_species
      .map((id) => game.content.species.get(id))
      .filter((s): s is NonNullable<typeof s> => !!s)
      .filter((s) => (!cat || s.category_id === cat) && (!qtext || s.display_name.includes(qtext)))
      .map((s) => ({ species_id: s.species_id, display_name: s.display_name, category_id: s.category_id, category: game.content.category.get(s.category_id)?.display_name ?? '', rarity_tier: s.rarity_tier, asset_set_id: s.asset_set_id }));
    return { items };
  });

  r.add('GET', '/api/v1/bestiary/:speciesId', async (c) => {
    await c.user();
    const acc = await c.account();
    const game = await loadGame(c.db);
    const id = String(c.params.speciesId).slice(0, 64);
    const cid = c.url.searchParams.get('character_id');
    let st: CharacterState | null = null;
    if (cid) {
      const row = await c.db.one<{ state: CharacterState; owner_user_id: string }>('characters', `character_id=eq.${q(uuid(cid, 'キャラクター'))}&deleted_at=is.null&select=state,owner_user_id`);
      if (row && row.owner_user_id === (await c.user()).id) st = row.state;
    }
    const e = bestiaryEntry(id, acc.records, game.content, st);
    if (!e) throw new GameError('NOT_FOUND', '図鑑に登録されていません');
    return e;
  });

  // ---- data export / deletion (§個人情報) ----
  r.add('GET', '/api/v1/account/export', async (c) => {
    const user = await c.user();
    const acc = await c.account();
    await rateLimit(c, 'export', user.id, 5, 3600);
    const [chars, friends, blocks, sent, received] = await Promise.all([
      c.db.select('characters', `owner_user_id=eq.${q(user.id)}&deleted_at=is.null&select=character_id,state,created_at,updated_at`),
      c.db.select('friendships', `or=(user_a.eq.${q(user.id)},user_b.eq.${q(user.id)})&select=user_a,user_b,created_at`),
      c.db.select('blocks', `blocker=eq.${q(user.id)}&select=blocked,created_at`),
      c.db.select('chat_messages', `sender=eq.${q(user.id)}&select=channel,recipient,party_id,body,created_at&order=created_at.desc&limit=1000`),
      c.db.select('chat_messages', `recipient=eq.${q(user.id)}&select=channel,sender,body,created_at&order=created_at.desc&limit=1000`),
    ]);
    await audit(c.db, { actor: user.id, action: 'account_export', target: user.id });
    return { exported_at: new Date().toISOString(), user_id: user.id, account: { is_guest: acc.is_guest, terms_version: acc.terms_version, records: acc.records }, characters: chars, friendships: friends, blocks, chat_sent: sent, chat_received: received };
  });

  r.add('DELETE', '/api/v1/account', async (c) => {
    const user = await c.user();
    await c.account();
    const b = await c.body();
    if (b.confirm !== 'DELETE') throw new GameError('VALIDATION_ERROR', '確認文字列を入力してください');
    await audit(c.db, { actor: user.id, action: 'account_delete', target: user.id });
    if (c.env.ASSETS_BUCKET) {
      const acc = await c.db.one<{ profile_image_key: string | null }>('accounts', `auth_user_id=eq.${q(user.id)}&select=profile_image_key`);
      if (acc?.profile_image_key) await c.env.ASSETS_BUCKET.delete(acc.profile_image_key);
    }
    const res = await c.db.authAdmin(`users/${user.id}`, { method: 'DELETE' }); // cascades to all user-owned rows
    if (!res.ok) throw new GameError('TEMPORARY_UNAVAILABLE');
    return { deleted: true };
  });
}

