// Admin console API: content lifecycle (draft -> review -> published / disabled / ended / archived), validation,
// bulk import (dry-run + hash-checked apply), tunable config with history, audit logs, roles, stats (§47, §86, §112, §173).
import { areaStub } from '../do-stubs.ts';
import {
  ADMIN_GRANT_TYPES, ADMIN_GRANT_LABELS, characterView, runCommand, isAtBase, maxHpMp,
  CONTENT_KINDS, ID_FIELD, DEFAULT_TUNABLES, FIXED_RULES, mergeTunables, buildConfig, validateContent, GameError,
  type ContentKind, type ContentRecord, type ContentStatus,
} from '@monster/shared';
import { q } from '../db.ts';
import { loadGame } from '../game.ts';
import { audit, commitCharacter, loadAccount, loadCharacter, mutateAccount, mergeAccountProgress, normalizeAccount } from '../repo.ts';
import { applyCharacterCommand } from '../commands.ts';
import { hubCall, liveRoomOf, roomCall, roomResult, type Ctx, type RoomReply, type Router } from '../ctx.ts';
import { uuid } from '../http.ts';

export type Permission = 'content.read' | 'content.write' | 'content.publish' | 'config.write' | 'assets.write' | 'moderation' | 'audit.read' | 'roles' | 'recovery' | 'players';
const ROLE_PERMS: Record<string, Permission[]> = {
  editor: ['content.read', 'content.write', 'assets.write'],
  reviewer: ['content.read', 'content.publish', 'moderation', 'audit.read'],
  admin: ['content.read', 'content.write', 'content.publish', 'config.write', 'assets.write', 'moderation', 'audit.read', 'recovery', 'players'],
  owner: ['content.read', 'content.write', 'content.publish', 'config.write', 'assets.write', 'moderation', 'audit.read', 'roles', 'recovery', 'players'],
};

export async function adminRole(c: Ctx): Promise<{ id: string; role: string } | null> {
  const user = await c.user();
  const row = await c.db.one<{ role: string }>('admins', `user_id=eq.${q(user.id)}&select=role`);
  return row ? { id: user.id, role: row.role } : null;
}

/** Throws FORBIDDEN for non-admins (never returns admin data to general users). Returns the admin's user id. */
export async function requireRole(c: Ctx, perm: Permission): Promise<string> {
  const a = await adminRole(c);
  if (!a || !(ROLE_PERMS[a.role] ?? []).includes(perm)) throw new GameError('FORBIDDEN');
  return a.id;
}

function kindParam(v: string | undefined): ContentKind {
  if (!v || !(CONTENT_KINDS as readonly string[]).includes(v)) throw new GameError('NOT_FOUND', '種別が見つかりません');
  return v as ContentKind;
}

function reasonOf(b: Record<string, unknown>): string {
  const r = typeof b.reason === 'string' ? b.reason.trim() : '';
  if (!r || r.length > 500) throw new GameError('VALIDATION_ERROR', '変更理由を入力してください');
  return r;
}

async function allRecords(c: Ctx): Promise<ContentRecord[]> {
  return c.db.selectAll<ContentRecord>('content', 'select=kind,id,status,version,data', 'kind,id');
}

async function assetIds(c: Ctx): Promise<Set<string>> {
  const rows = await c.db.select<{ asset_id: string }>('assets', 'status=eq.active&select=asset_id');
  return new Set(rows.map((r) => r.asset_id));
}

/** Validate the live set as it would be after applying `changes` (each change becomes live when `live` is true). */
async function validateAfter(c: Ctx, changes: ContentRecord[], live: boolean) {
  const recs = await allRecords(c);
  const map = new Map(recs.map((r) => [`${r.kind}:${r.id}`, r]));
  for (const ch of changes) map.set(`${ch.kind}:${ch.id}`, ch);
  const publishing = new Set(live ? changes.map((ch) => `${ch.kind}:${ch.id}`) : []);
  const set = [...map.values()].filter((r) => r.status === 'published' || r.status === 'disabled' || publishing.has(`${r.kind}:${r.id}`));
  const report = validateContent(set, { assetIds: await assetIds(c) }, publishing);
  return report;
}

async function getRecord(c: Ctx, kind: ContentKind, id: string) {
  const row = await c.db.one<ContentRecord & { updated_at: string; updated_by: string | null }>('content', `kind=eq.${kind}&id=eq.${q(id)}&select=kind,id,status,version,data,updated_at,updated_by`);
  if (!row) throw new GameError('NOT_FOUND', 'コンテンツが見つかりません');
  return row;
}

async function write(c: Ctx, actor: string, kind: ContentKind, id: string, expected: number | null, status: ContentStatus, data: unknown, reason: string) {
  return c.db.rpc<{ version: number; status: string }>('content_write', { p_kind: kind, p_id: id, p_expected_version: expected, p_status: status, p_data: data, p_actor: actor, p_reason: reason });
}

async function sha256(text: string) {
  const d = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return [...new Uint8Array(d)].map((x) => x.toString(16).padStart(2, '0')).join('');
}

function canonical(v: unknown): string {
  if (Array.isArray(v)) return `[${v.map(canonical).join(',')}]`;
  if (v && typeof v === 'object') return `{${Object.keys(v as object).sort().map((k) => `${JSON.stringify(k)}:${canonical((v as Record<string, unknown>)[k])}`).join(',')}}`;
  return JSON.stringify(v);
}

function parseImport(b: Record<string, unknown>): ContentRecord[] {
  if (!Array.isArray(b.records) || b.records.length === 0 || b.records.length > 5000) throw new GameError('VALIDATION_ERROR', 'recordsは1〜5000件の配列です');
  const seen = new Set<string>();
  return b.records.map((r, i) => {
    const o = r as Record<string, unknown>;
    const kind = o.kind as ContentKind;
    if (!(CONTENT_KINDS as readonly string[]).includes(kind)) throw new GameError('VALIDATION_ERROR', `${i}件目: 未知の種別です`);
    const data = o.data as Record<string, unknown>;
    if (!data || typeof data !== 'object') throw new GameError('VALIDATION_ERROR', `${i}件目: dataがありません`);
    const id = String(data[ID_FIELD[kind]] ?? o.id ?? '');
    if (!/^[a-z0-9][a-z0-9_]{1,63}$/.test(id)) throw new GameError('VALIDATION_ERROR', `${i}件目: IDが不正です`);
    const status = (o.status ?? 'draft') as ContentStatus;
    if (status !== 'draft' && status !== 'review') throw new GameError('VALIDATION_ERROR', `${i}件目: インポートできる状態はdraft/reviewのみです`);
    if (seen.has(`${kind}:${id}`)) throw new GameError('VALIDATION_ERROR', `${i}件目: 重複IDです`);
    seen.add(`${kind}:${id}`);
    return { kind, id, status, version: 0, data };
  });
}

async function importPlan(c: Ctx, records: ContentRecord[]) {
  const existing = new Map((await allRecords(c)).map((r) => [`${r.kind}:${r.id}`, r]));
  const added: string[] = [];
  const updated: string[] = [];
  const unchanged: string[] = [];
  const blocked: string[] = [];
  for (const r of records) {
    const cur = existing.get(`${r.kind}:${r.id}`);
    if (!cur) added.push(`${r.kind}:${r.id}`);
    else if (cur.status === 'published' || cur.status === 'disabled') blocked.push(`${r.kind}:${r.id}`); // never silently replace live data
    else if (canonical(cur.data) === canonical(r.data) && cur.status === r.status) unchanged.push(`${r.kind}:${r.id}`);
    else updated.push(`${r.kind}:${r.id}`);
  }
  // schema + reference check of the imported set itself (treated as if live) for early feedback
  const report = validateContent([...[...existing.values()].filter((r) => r.status === 'published' || r.status === 'disabled'), ...records], { assetIds: await assetIds(c) }, new Set(records.map((r) => `${r.kind}:${r.id}`)));
  return { added, updated, unchanged, blocked, errors: report.errors, warnings: report.warnings, existing };
}

export function registerAdminRoutes(r: Router) {
  r.add('GET', '/api/v1/admin/me', async (c) => {
    const a = await adminRole(c);
    if (!a) throw new GameError('FORBIDDEN');
    return { user_id: a.id, role: a.role, permissions: ROLE_PERMS[a.role] ?? [] };
  });

  r.add('GET', '/api/v1/admin/content', async (c) => {
    await requireRole(c, 'content.read');
    const kind = c.url.searchParams.get('kind');
    const status = c.url.searchParams.get('status');
    const text = (c.url.searchParams.get('q') ?? '').slice(0, 60);
    const limit = Math.min(500, Math.max(1, Number(c.url.searchParams.get('limit') ?? 100) || 100));
    const offset = Math.max(0, Number(c.url.searchParams.get('offset') ?? 0) || 0);
    let query = 'select=kind,id,status,version,updated_at,data&order=kind.asc,id.asc';
    if (kind) query += `&kind=eq.${kindParam(kind)}`;
    if (status) { if (!/^[a-z]+$/.test(status)) throw new GameError('VALIDATION_ERROR'); query += `&status=eq.${status}`; }
    if (text) query += `&id=ilike.*${encodeURIComponent(text.replace(/[%*,()\\]/g, ''))}*`;
    const rows = await c.db.select<ContentRecord & { updated_at: string }>('content', `${query}&limit=${limit}&offset=${offset}`);
    return {
      items: rows.map((x) => {
        const d = x.data as Record<string, unknown>;
        return { kind: x.kind, id: x.id, status: x.status, version: x.version, updated_at: x.updated_at, name: String(d.display_name ?? d.name ?? '') };
      }),
      limit, offset,
    };
  });

  r.add('GET', '/api/v1/admin/content/:kind/:id', async (c) => {
    await requireRole(c, 'content.read');
    return getRecord(c, kindParam(c.params.kind), String(c.params.id));
  });

  // Create/update. Draft/review edits return to draft. Live (published) edits require publish permission and a clean
  // validation of the live set; the record stays published (hot fix with history).
  r.add('PUT', '/api/v1/admin/content/:kind/:id', async (c) => {
    const actor = await requireRole(c, 'content.write');
    const kind = kindParam(c.params.kind);
    const id = String(c.params.id);
    const b = await c.body();
    const reason = reasonOf(b);
    const data = b.data as Record<string, unknown>;
    if (!data || typeof data !== 'object' || Array.isArray(data)) throw new GameError('VALIDATION_ERROR', 'dataが必要です');
    if (data[ID_FIELD[kind]] !== id) throw new GameError('VALIDATION_ERROR', `data.${ID_FIELD[kind]} がURLのIDと一致しません`);
    const expected = typeof b.expected_version === 'number' ? b.expected_version : null;
    if (expected === null) throw new GameError('VALIDATION_ERROR', 'expected_versionが必要です(新規は0)');
    const cur = expected === 0 ? null : await getRecord(c, kind, id);
    let status: ContentStatus = 'draft';
    if (cur && (cur.status === 'published' || cur.status === 'disabled')) {
      await requireRole(c, 'content.publish');
      const report = await validateAfter(c, [{ kind, id, status: cur.status, version: cur.version, data }], true);
      if (!report.ok) throw new GameError('VALIDATION_ERROR', '検証エラーがあるため公開中データを更新できません', report);
      status = cur.status;
    } else if (cur && (cur.status === 'ended' || cur.status === 'archived')) status = cur.status;
    const res = await write(c, actor, kind, id, expected, status, data, reason);
    return res;
  });

  r.add('POST', '/api/v1/admin/content/validate', async (c) => {
    await requireRole(c, 'content.read');
    const b = await c.body();
    if (b.kind && b.id) {
      const kind = kindParam(String(b.kind));
      const rec = await getRecord(c, kind, String(b.id));
      return validateAfter(c, [rec], true);
    }
    const recs = await allRecords(c);
    return validateContent(recs.filter((x) => x.status !== 'archived' && x.status !== 'ended'), { assetIds: await assetIds(c) }, new Set(recs.filter((x) => x.status === 'review' || x.status === 'draft').map((x) => `${x.kind}:${x.id}`)));
  });

  const transition = (to: ContentStatus, perm: 'content.write' | 'content.publish', from: ContentStatus[]) => async (c: Ctx) => {
    const actor = await requireRole(c, perm);
    const kind = kindParam(c.params.kind);
    const id = String(c.params.id);
    const b = await c.body();
    const reason = reasonOf(b);
    const cur = await getRecord(c, kind, id);
    if (typeof b.expected_version !== 'number' || b.expected_version !== cur.version) throw new GameError('VERSION_CONFLICT');
    if (!from.includes(cur.status)) throw new GameError('CONFLICT', `${cur.status} からは変更できません`);
    if (to === 'published') {
      // §47: only reviewed content with zero validation errors (references, assets, hidden-info rules, conditions)
      const report = await validateAfter(c, [{ ...cur, status: 'published' }], true);
      if (!report.ok) throw new GameError('VALIDATION_ERROR', '検証エラーがあるため公開できません', report);
    }
    if (to === 'disabled' || to === 'archived') {
      // disabling must not break live references (existing holdings/history remain readable)
      const report = await validateAfter(c, [{ ...cur, status: to }], false);
      if (to === 'archived' && !report.ok) throw new GameError('VALIDATION_ERROR', '公開中データから参照されているためアーカイブできません', report);
    }
    const res = await write(c, actor, kind, id, cur.version, to, null, reason);
    return res;
  };
  r.add('POST', '/api/v1/admin/content/:kind/:id/review', transition('review', 'content.write', ['draft']));
  r.add('POST', '/api/v1/admin/content/:kind/:id/reject', transition('draft', 'content.publish', ['review']));
  r.add('POST', '/api/v1/admin/content/:kind/:id/publish', transition('published', 'content.publish', ['review', 'disabled']));
  r.add('POST', '/api/v1/admin/content/:kind/:id/disable', transition('disabled', 'content.publish', ['published']));
  r.add('POST', '/api/v1/admin/content/:kind/:id/end', transition('ended', 'content.publish', ['published', 'disabled']));
  r.add('POST', '/api/v1/admin/content/:kind/:id/archive', transition('archived', 'content.publish', ['draft', 'review', 'disabled', 'ended']));

  r.add('GET', '/api/v1/admin/content/:kind/:id/history', async (c) => {
    await requireRole(c, 'content.read');
    const kind = kindParam(c.params.kind);
    const rows = await c.db.select('content_history', `kind=eq.${kind}&content_id=eq.${q(String(c.params.id))}&select=version,status,data,changed_by,reason,changed_at&order=version.desc&limit=100`);
    return { items: rows };
  });

  // Restore an old version's data as a new draft version (live records must be disabled first).
  r.add('POST', '/api/v1/admin/content/:kind/:id/restore', async (c) => {
    const actor = await requireRole(c, 'content.write');
    const kind = kindParam(c.params.kind);
    const id = String(c.params.id);
    const b = await c.body();
    const reason = reasonOf(b);
    const cur = await getRecord(c, kind, id);
    if (cur.status === 'published') throw new GameError('CONFLICT', '公開中のデータは停止してから復元してください');
    if (typeof b.expected_version !== 'number' || b.expected_version !== cur.version) throw new GameError('VERSION_CONFLICT');
    const h = await c.db.one<{ data: unknown }>('content_history', `kind=eq.${kind}&content_id=eq.${q(id)}&version=eq.${Number(b.version) | 0}&select=data`);
    if (!h) throw new GameError('NOT_FOUND', '指定バージョンがありません');
    return write(c, actor, kind, id, cur.version, cur.status === 'disabled' ? 'disabled' : 'draft', h.data, `restore v${Number(b.version) | 0}: ${reason}`);
  });

  // ---- bulk import (§112) ----
  r.add('POST', '/api/v1/admin/content/import/dry-run', async (c) => {
    await requireRole(c, 'content.write');
    const b = await c.body();
    const records = parseImport(b);
    const hash = await sha256(canonical(records));
    const plan = await importPlan(c, records);
    const [meta] = await c.db.select<{ revision: number }>('content_meta', 'id=eq.1&select=revision');
    const already = await c.db.one('content_imports', `hash=eq.${hash}&select=hash`);
    return { hash, revision: Number(meta?.revision ?? 0), already_applied: !!already, added: plan.added, updated: plan.updated, unchanged: plan.unchanged, blocked: plan.blocked, errors: plan.errors, warnings: plan.warnings };
  });

  r.add('POST', '/api/v1/admin/content/import/apply', async (c) => {
    const actor = await requireRole(c, 'content.publish');
    const b = await c.body();
    const reason = reasonOf(b);
    const records = parseImport(b);
    const hash = await sha256(canonical(records));
    if (b.hash !== hash) throw new GameError('CONFLICT', 'dry-run結果と内容が一致しません。再度dry-runしてください');
    const [meta] = await c.db.select<{ revision: number }>('content_meta', 'id=eq.1&select=revision');
    if (Number(b.revision) !== Number(meta?.revision ?? 0)) throw new GameError('VERSION_CONFLICT', 'dry-run後にコンテンツが変更されました。再度dry-runしてください');
    const plan = await importPlan(c, records);
    if (plan.blocked.length) throw new GameError('CONFLICT', '公開中データはインポートで上書きできません', { blocked: plan.blocked });
    const toWrite = records.filter((x) => !plan.unchanged.includes(`${x.kind}:${x.id}`));
    const previous = toWrite.map((x) => plan.existing.get(`${x.kind}:${x.id}`)).filter(Boolean).map((x) => ({ kind: x!.kind, id: x!.id, version: x!.version }));
    try {
      await c.db.insert('content_imports', [{ hash, actor, record_count: toWrite.length, previous }]);
    } catch (e) {
      if (e instanceof GameError && e.code === 'CONFLICT') throw new GameError('CONFLICT', 'このインポートは適用済みです');
      throw e;
    }
    try {
      const n = await c.db.rpc<number>('content_import', { p_records: toWrite.map((x) => ({ kind: x.kind, id: x.id, status: x.status, data: x.data })), p_actor: actor, p_reason: reason });
      return { applied: n, hash, rollback: previous };
    } catch (e) {
      await c.db.delete('content_imports', `hash=eq.${hash}`);
      throw e;
    }
  });

  // ---- tunable config (§173-174). Fixed rules are not editable. ----
  r.add('GET', '/api/v1/admin/config', async (c) => {
    await requireRole(c, 'content.read');
    const [cur] = await c.db.select<{ version: number; data: unknown; reason: string; changed_at: string }>('game_config', 'select=version,data,reason,changed_at&order=version.desc&limit=1');
    const history = await c.db.select('game_config', 'select=version,reason,changed_by,changed_at&order=version.desc&limit=50');
    return { version: cur?.version ?? 0, override: cur?.data ?? {}, effective: buildConfig(cur?.data ?? {}), defaults: DEFAULT_TUNABLES, fixed_rules: FIXED_RULES, history };
  });

  r.add('PUT', '/api/v1/admin/config', async (c) => {
    const actor = await requireRole(c, 'config.write');
    const b = await c.body();
    const reason = reasonOf(b);
    const { rejected } = mergeTunables(b.data);
    if (rejected.length) throw new GameError('VALIDATION_ERROR', '設定できない値が含まれています', { rejected });
    const version = await c.db.rpc<number>('config_update', { p_expected_version: Number(b.expected_version), p_data: b.data, p_actor: actor, p_reason: reason });
    await loadGame(c.db, true);
    return { version };
  });

  r.add('GET', '/api/v1/admin/config/:version', async (c) => {
    await requireRole(c, 'content.read');
    const row = await c.db.one('game_config', `version=eq.${Number(c.params.version) | 0}&select=version,data,reason,changed_by,changed_at`);
    if (!row) throw new GameError('NOT_FOUND');
    return row;
  });

  // ---- audit logs ----
  r.add('GET', '/api/v1/admin/audit-logs', async (c) => {
    const actor = await requireRole(c, 'audit.read');
    const p = c.url.searchParams;
    let query = 'select=id,actor,action,target,command_id,result,reason_code,detail,created_at&order=created_at.desc';
    const from = p.get('from'); const to = p.get('to'); const action = p.get('action'); const target = p.get('target'); const who = p.get('actor');
    if (from) { if (Number.isNaN(Date.parse(from))) throw new GameError('VALIDATION_ERROR'); query += `&created_at=gte.${encodeURIComponent(from)}`; }
    if (to) { if (Number.isNaN(Date.parse(to))) throw new GameError('VALIDATION_ERROR'); query += `&created_at=lte.${encodeURIComponent(to)}`; }
    if (action) query += `&action=eq.${q(action.slice(0, 60))}`;
    if (target) query += `&target=eq.${q(target.slice(0, 120))}`;
    if (who) query += `&actor=eq.${uuid(who, 'actor')}`;
    const limit = Math.min(500, Math.max(1, Number(p.get('limit') ?? 100) || 100));
    const offset = Math.max(0, Number(p.get('offset') ?? 0) || 0);
    const rows = await c.db.select('audit_logs', `${query}&limit=${limit}&offset=${offset}`);
    await audit(c.db, { actor, action: 'admin_view_audit_logs', detail: { from, to, action, target } }); // admin reads are logged too
    return { items: rows, limit, offset };
  });

  // ---- roles (owner only) ----
  r.add('GET', '/api/v1/admin/roles', async (c) => {
    await requireRole(c, 'roles');
    return { items: await c.db.select('admins', 'select=user_id,role,granted_by,granted_at&order=granted_at.asc') };
  });
  r.add('PUT', '/api/v1/admin/roles/:userId', async (c) => {
    const actor = await requireRole(c, 'roles');
    const target = uuid(c.params.userId, 'ユーザー');
    const b = await c.body();
    if (target === actor) throw new GameError('CONFLICT', '自分の権限は変更できません');
    if (b.role === null) await c.db.delete('admins', `user_id=eq.${target}`);
    else {
      if (typeof b.role !== 'string' || !ROLE_PERMS[b.role]) throw new GameError('VALIDATION_ERROR', '権限が不正です');
      await c.db.insert('admins', [{ user_id: target, role: b.role, granted_by: actor }], { upsert: true, onConflict: 'user_id' });
    }
    await audit(c.db, { actor, action: 'admin_role_change', target, detail: { role: b.role } });
    return { user_id: target, role: b.role };
  });

  r.add('GET', '/api/v1/admin/stats', async (c) => {
    await requireRole(c, 'content.read');
    let live: unknown = null;
    try { live = await hubCall(c.env, '/stats'); } catch { live = null; }
    const game = await loadGame(c.db);
    const counts: Record<string, number> = {};
    for (const k of CONTENT_KINDS) counts[k] = (game.content[k] as Map<string, unknown>).size;
    return { live, content_revision: game.revision, config_version: game.configVersion, published_counts: counts };
  });


  // ---- players (owner request 2026-12-15): list, detail and grants of items / level / titles / ... ----
  r.add('GET', '/api/v1/admin/players', async (c) => {
    await requireRole(c, 'players');
    const term = String(c.url.searchParams.get('q') ?? '').trim().slice(0, 40).replace(/[*%,()\\]/g, '');
    const offset = Math.max(0, Math.min(1_000_000, Number(c.url.searchParams.get('offset')) | 0));
    const filter = /^[0-9a-f-]{36}$/i.test(term) ? `character_id=eq.${q(term)}&` : term ? `name=ilike.${q(`*${term}*`)}&` : '';
    const rows = await c.db.select<{ character_id: string; owner_user_id: string; name: string; species_id: string; level: number; life_state: string; updated_at: string; room_seen_at: string | null; region_id: string | null }>(
      'characters', `${filter}deleted_at=is.null&select=character_id,owner_user_id,name,species_id,level,life_state,updated_at,room_seen_at,region_id:state->>region_id&order=updated_at.desc&limit=51&offset=${offset}`);
    const game = await loadGame(c.db);
    const now = Date.now();
    return {
      offset, has_more: rows.length > 50,
      items: rows.slice(0, 50).map((r) => ({
        character_id: r.character_id, owner_user_id: r.owner_user_id, name: r.name, level: r.level, life_state: r.life_state, updated_at: r.updated_at,
        species_name: game.content.species.get(r.species_id)?.display_name ?? r.species_id,
        region_name: (r.region_id && game.content.region.get(r.region_id)?.name) || r.region_id || '',
        online: !!r.room_seen_at && now - Date.parse(r.room_seen_at) < 45000,
      })),
    };
  });

  r.add('GET', '/api/v1/admin/players/:id', async (c) => {
    await requireRole(c, 'players');
    const row = await loadCharacter(c.db, uuid(c.params.id, 'キャラクター'));
    if (!row) throw new GameError('NOT_FOUND');
    const game = await loadGame(c.db);
    const acc = await loadAccount(c.db, row.owner_user_id);
    const records = normalizeAccount(acc?.records);
    const st = row.state;
    const name = (m: Map<string, { display_name?: string; name?: string }>, id: string) => m.get(id)?.display_name ?? m.get(id)?.name ?? id;
    return {
      character: characterView(st, game.content, game.cfg),
      max: maxHpMp(st, { content: game.content, cfg: game.cfg }),
      online: !!(await liveRoomOf(c.db, row.character_id)),
      account: { is_guest: acc?.is_guest ?? null, account_status: acc?.account_status ?? null },
      inventory: Object.entries(st.inventory).map(([id, n]) => ({ item_id: id, name: name(game.content.item as never, id), qty: n })),
      skills: Object.entries(st.skills).map(([id, s]) => ({ skill_id: id, name: name(game.content.skill as never, id), method: s.method })),
      titles: records.titles.map((id) => ({ title_id: id, name: name(game.content.title as never, id) })),
      decorations: records.decorations.map((id) => ({ decoration_id: id, name: name(game.content.decoration as never, id) })),
      discovered_species: records.discovered_species.length,
      grant_types: ADMIN_GRANT_TYPES.map((t) => ({ type: t, label: ADMIN_GRANT_LABELS[t] })),
    };
  });

  /** searchable choices for a grant (items, skills, titles, decorations, species), at most 50 */
  r.add('GET', '/api/v1/admin/grant-options', async (c) => {
    await requireRole(c, 'players');
    const kind = String(c.url.searchParams.get('kind') ?? '');
    const term = String(c.url.searchParams.get('q') ?? '').trim().slice(0, 40);
    const game = await loadGame(c.db);
    const maps: Record<string, Map<string, { display_name?: string }>> = { item: game.content.item as never, skill: game.content.skill as never, title: game.content.title as never, decoration: game.content.decoration as never, species: game.content.species as never };
    const m = maps[kind];
    if (!m) throw new GameError('VALIDATION_ERROR');
    const out: { id: string; name: string }[] = [];
    for (const [id, v] of m) {
      const n = v.display_name ?? id;
      if (!term || n.includes(term) || id.includes(term)) out.push({ id, name: n });
      if (out.length >= 50) break;
    }
    return { items: out };
  });

  r.add('POST', '/api/v1/admin/players/:id/grant', async (c) => {
    const actor = await requireRole(c, 'players');
    const id = uuid(c.params.id, 'キャラクター');
    const b = await c.body();
    if (!ADMIN_GRANT_TYPES.includes(b.type as never)) throw new GameError('VALIDATION_ERROR', '付与の種類が不正です');
    const first = await loadCharacter(c.db, id);
    if (!first) throw new GameError('NOT_FOUND');
    const body: Record<string, unknown> = { ...b, command_id: crypto.randomUUID(), actor };
    const room = await liveRoomOf(c.db, id);
    if (room) {
      const data = roomResult(await roomCall<RoomReply<{ result: { summary: string } }>>(c.env, room, '/command', { character_id: id, user_id: first.owner_user_id, name: 'admin_grant', body }));
      if (data !== null) return { result: data.result, applied: 'live' };
    }
    for (let attempt = 0; attempt < 3; attempt++) {
      const row = (await loadCharacter(c.db, id))!;
      const game = await loadGame(c.db);
      const acc = normalizeAccount((await loadAccount(c.db, row.owner_user_id))?.records);
      const accCopy = structuredClone(acc);
      const ctx = { content: game.content, cfg: game.cfg, nowMs: Date.now(), rng: Math.random, atBase: isAtBase(row.state, game.content), inCombat: false };
      const { state, outcome } = runCommand(row.state, body.command_id, row.state.version, (d) => applyCharacterCommand('admin_grant', body, d, accCopy, ctx));
      try {
        await commitCharacter(c.db, id, row.row_version, state, [{ actor, action: 'admin_grant', target: id, command_id: body.command_id, detail: { grant: outcome.result } }]);
      } catch (e) {
        if (e instanceof GameError && e.code === 'VERSION_CONFLICT' && attempt < 2) continue;
        throw e;
      }
      await mutateAccount(c.db, row.owner_user_id, (r) => mergeAccountProgress(r, accCopy));
      return { result: outcome.result, applied: 'saved' };
    }
    throw new GameError('VERSION_CONFLICT');
  });

  // ---- save snapshots (recovery / investigation; never used to undo a confirmed death) ----
  r.add('GET', '/api/v1/admin/characters', async (c) => {
    await requireRole(c, 'recovery');
    const term = String(c.url.searchParams.get('q') ?? '').trim().slice(0, 40);
    if (!term) throw new GameError('VALIDATION_ERROR', '検索語を入力してください');
    const isId = /^[0-9a-f-]{36}$/i.test(term);
    const filter = isId ? `character_id=eq.${q(term)}` : `name=ilike.${q(`*${term.replace(/[*%,()\\]/g, '')}*`)}`;
    const rows = await c.db.select<{ character_id: string; owner_user_id: string; name: string; species_id: string; level: number; life_state: string; updated_at: string }>(
      'characters', `${filter}&deleted_at=is.null&select=character_id,owner_user_id,name,species_id,level,life_state,updated_at&order=updated_at.desc&limit=20`);
    const game = await loadGame(c.db);
    return { items: rows.map((r) => ({ ...r, species_name: game.content.species.get(r.species_id)?.display_name ?? r.species_id })) };
  });

  r.add('GET', '/api/v1/admin/characters/:id/snapshots', async (c) => {
    await requireRole(c, 'recovery');
    const id = uuid(c.params.id, 'キャラクター');
    const rows = await c.db.select<{ id: number; reason: string; character_version: number | null; schema_version: number; deaths: number; snapshot_hash: string | null; created_at: string; state: { level?: number; species_id?: string } }>(
      'save_snapshots', `character_id=eq.${q(id)}&select=id,reason,character_version,schema_version,deaths,snapshot_hash,created_at,state->level,state->species_id&order=created_at.desc&limit=30`);
    const game = await loadGame(c.db);
    return {
      items: rows.map((r: any) => ({
        snapshot_id: r.id, reason: r.reason, character_version: r.character_version, schema_version: r.schema_version, deaths: r.deaths,
        snapshot_hash: r.snapshot_hash, created_at: r.created_at, level: r.level ?? null, species_name: game.content.species.get(r.species_id)?.display_name ?? r.species_id ?? null,
      })),
    };
  });

  r.add('POST', '/api/v1/admin/snapshots/:sid/restore', async (c) => {
    const actor = await requireRole(c, 'recovery');
    const sid = Number(c.params.sid);
    if (!Number.isSafeInteger(sid) || sid < 1) throw new GameError('NOT_FOUND');
    const b = await c.body();
    const reason = typeof b.reason === 'string' ? b.reason.trim() : '';
    if (reason.length < 2 || reason.length > 200) throw new GameError('VALIDATION_ERROR', '理由を2〜200文字で入力してください');
    const snap = await c.db.one<{ character_id: string }>('save_snapshots', `id=eq.${sid}&select=character_id`);
    if (!snap) throw new GameError('NOT_FOUND');
    if (await liveRoomOf(c.db, snap.character_id)) throw new GameError('CONFLICT', 'プレイ中のキャラクターは復元できません。切断後に再実行してください');
    return c.db.rpc('restore_snapshot', { p_snapshot_id: sid, p_actor: actor, p_reason: reason });
  });

  // ---- world load (§113): per-shard occupancy and tick processing time ----
  r.add('GET', '/api/v1/admin/rooms', async (c) => {
    await requireRole(c, 'content.read');
    const region = String(c.url.searchParams.get('region') ?? '');
    if (!/^[a-z0-9_]{1,64}$/.test(region)) throw new GameError('VALIDATION_ERROR', '地域IDが不正です');
    const reset = c.url.searchParams.get('reset') === '1' ? '?reset=1' : '';
    const rooms: unknown[] = [];
    for (let i = 0; i < 50; i++) {
      const room = `field:${region}:${i}`;
      const stub = areaStub(c.env, room);
      const occ = (await (await stub.fetch(`https://room/occupancy${reset}`, { headers: { 'x-room-id': room } })).json()) as { players: number; capacity: number; tick: unknown };
      rooms.push({ room_id: room, players: occ.players, capacity: occ.capacity, tick: occ.tick });
      if (occ.players === 0) break; // shards fill in order; the first empty one ends the list
    }
    return { region_id: region, rooms };
  });
}
