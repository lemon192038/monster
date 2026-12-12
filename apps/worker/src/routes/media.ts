// Profile images (upload -> moderation -> public) and licensed asset registry backed by R2 (§91, §asset管理).
import { GameError } from '@monster/shared';
import { q } from '../db.ts';
import { loadGame } from '../game.ts';
import { audit } from '../repo.ts';
import { rateLimit, type Ctx, type Router } from '../ctx.ts';
import { uuid } from '../http.ts';
import { requireRole } from './admin.ts';

export interface Sniffed { type: string; ext: string; width?: number; height?: number }

/** Detect the real format from magic bytes (rejects MIME spoofing) and read image dimensions. */
export function sniff(b: Uint8Array): Sniffed | null {
  const at = (i: number) => b[i] ?? 0;
  const u16be = (i: number) => (at(i) << 8) | at(i + 1);
  const u32be = (i: number) => ((at(i) << 24) >>> 0) + (at(i + 1) << 16) + (at(i + 2) << 8) + at(i + 3);
  const u16le = (i: number) => at(i) | (at(i + 1) << 8);
  if (b.length > 24 && at(0) === 0x89 && at(1) === 0x50 && at(2) === 0x4e && at(3) === 0x47) return { type: 'image/png', ext: 'png', width: u32be(16), height: u32be(20) };
  if (b.length > 4 && at(0) === 0xff && at(1) === 0xd8) {
    let i = 2;
    while (i + 9 < b.length) {
      if (at(i) !== 0xff) { i++; continue; }
      const m = at(i + 1);
      if (m >= 0xc0 && m <= 0xcf && m !== 0xc4 && m !== 0xc8 && m !== 0xcc) return { type: 'image/jpeg', ext: 'jpg', height: u16be(i + 5), width: u16be(i + 7) };
      i += 2 + u16be(i + 2);
    }
    return { type: 'image/jpeg', ext: 'jpg' };
  }
  if (b.length > 30 && String.fromCharCode(at(0), at(1), at(2), at(3)) === 'RIFF' && String.fromCharCode(at(8), at(9), at(10), at(11)) === 'WEBP') {
    const chunk = String.fromCharCode(at(12), at(13), at(14), at(15));
    if (chunk === 'VP8X') return { type: 'image/webp', ext: 'webp', width: 1 + (at(24) | (at(25) << 8) | (at(26) << 16)), height: 1 + (at(27) | (at(28) << 8) | (at(29) << 16)) };
    if (chunk === 'VP8 ') return { type: 'image/webp', ext: 'webp', width: u16le(26) & 0x3fff, height: u16le(28) & 0x3fff };
    if (chunk === 'VP8L') { const v = at(21) | (at(22) << 8) | (at(23) << 16) | (at(24) << 24); return { type: 'image/webp', ext: 'webp', width: (v & 0x3fff) + 1, height: ((v >> 14) & 0x3fff) + 1 }; }
    return null;
  }
  if (b.length > 4 && String.fromCharCode(at(0), at(1), at(2), at(3)) === 'OggS') return { type: 'audio/ogg', ext: 'ogg' };
  if (b.length > 12 && String.fromCharCode(at(0), at(1), at(2), at(3)) === 'RIFF' && String.fromCharCode(at(8), at(9), at(10), at(11)) === 'WAVE') return { type: 'audio/wav', ext: 'wav' };
  if (b.length > 3 && ((at(0) === 0x49 && at(1) === 0x44 && at(2) === 0x33) || (at(0) === 0xff && (at(1) & 0xe0) === 0xe0))) return { type: 'audio/mpeg', ext: 'mp3' };
  return null;
}

async function readUpload(c: Ctx, maxBytes: number): Promise<{ bytes: Uint8Array; fields: Record<string, string> }> {
  const len = Number(c.req.headers.get('content-length') ?? 0);
  if (len > maxBytes + 64 * 1024) throw new GameError('VALIDATION_ERROR', 'ファイルが大きすぎます');
  const ct = c.req.headers.get('content-type') ?? '';
  const fields: Record<string, string> = {};
  let bytes: Uint8Array;
  if (ct.startsWith('multipart/form-data')) {
    const form = await c.req.formData();
    const f = form.get('file');
    if (!f || typeof f === 'string') throw new GameError('VALIDATION_ERROR', 'ファイルがありません');
    bytes = new Uint8Array(await (f as unknown as Blob).arrayBuffer());
    for (const [k, v] of form.entries()) if (typeof v === 'string') fields[k] = v.slice(0, 500);
  } else {
    bytes = new Uint8Array(await c.req.arrayBuffer());
  }
  if (bytes.length === 0) throw new GameError('VALIDATION_ERROR', 'ファイルが空です');
  if (bytes.length > maxBytes) throw new GameError('VALIDATION_ERROR', 'ファイルが大きすぎます');
  return { bytes, fields };
}

function bucket(c: Ctx): R2Bucket {
  if (!c.env.ASSETS_BUCKET) throw new GameError('TEMPORARY_UNAVAILABLE', 'ファイル保存先(R2)が設定されていません');
  return c.env.ASSETS_BUCKET;
}

async function sha256Hex(b: Uint8Array) {
  const d = await crypto.subtle.digest('SHA-256', b);
  return [...new Uint8Array(d)].map((x) => x.toString(16).padStart(2, '0')).join('');
}

async function serveObject(c: Ctx, key: string) {
  const obj = await bucket(c).get(key);
  if (!obj) throw new GameError('NOT_FOUND');
  return new Response(obj.body, { headers: { 'content-type': obj.httpMetadata?.contentType ?? 'application/octet-stream', 'cache-control': 'public, max-age=300', 'x-content-type-options': 'nosniff' } });
}

export function registerMediaRoutes(r: Router) {
  r.add('POST', '/api/v1/profile/image', async (c) => {
    const me = (await c.user()).id;
    await c.account();
    await rateLimit(c, 'profile_img', me, 10, 3600);
    const game = await loadGame(c.db);
    const { bytes } = await readUpload(c, game.cfg.social.profile_image_max_bytes);
    const s = sniff(bytes);
    if (!s || !['image/png', 'image/jpeg', 'image/webp'].includes(s.type)) throw new GameError('VALIDATION_ERROR', 'PNG・JPEG・WebP画像のみ使用できます');
    const max = game.cfg.social.profile_image_max_dimension;
    if (!s.width || !s.height || s.width < 16 || s.height < 16 || s.width > max || s.height > max) throw new GameError('VALIDATION_ERROR', `画像サイズは16〜${max}pxにしてください`);
    const key = `profile/${me}/${crypto.randomUUID()}.${s.ext}`; // server-generated key: no user path components
    const old = await c.db.one<{ profile_image_key: string | null }>('accounts', `auth_user_id=eq.${q(me)}&select=profile_image_key`);
    await bucket(c).put(key, bytes, { httpMetadata: { contentType: s.type } });
    await c.db.update('accounts', `auth_user_id=eq.${q(me)}`, { profile_image_key: key, profile_image_status: 'pending' });
    if (old?.profile_image_key) await bucket(c).delete(old.profile_image_key);
    await audit(c.db, { actor: me, action: 'profile_image_upload', target: me, detail: { bytes: bytes.length, type: s.type } });
    return { status: 'pending' };
  }, true);

  r.add('DELETE', '/api/v1/profile/image', async (c) => {
    const me = (await c.user()).id;
    await c.account();
    const old = await c.db.one<{ profile_image_key: string | null }>('accounts', `auth_user_id=eq.${q(me)}&select=profile_image_key`);
    if (old?.profile_image_key && c.env.ASSETS_BUCKET) await c.env.ASSETS_BUCKET.delete(old.profile_image_key);
    await c.db.update('accounts', `auth_user_id=eq.${q(me)}`, { profile_image_key: null, profile_image_status: 'none' });
    return { status: 'none' };
  });

  r.add('GET', '/api/v1/profiles/:userId/image', async (c) => {
    const me = (await c.user()).id;
    const target = uuid(c.params.userId, 'プレイヤー');
    const row = await c.db.one<{ profile_image_key: string | null; profile_image_status: string }>('accounts', `auth_user_id=eq.${q(target)}&select=profile_image_key,profile_image_status`);
    if (!row?.profile_image_key) throw new GameError('NOT_FOUND');
    const visible = row.profile_image_status === 'approved' || (target === me && row.profile_image_status === 'pending');
    if (!visible) throw new GameError('NOT_FOUND');
    return serveObject(c, row.profile_image_key);
  }, true);

  // ---- public asset serving (active, licensed assets only) ----
  r.add('GET', '/api/v1/assets/:assetId', async (c) => {
    const row = await c.db.one<{ storage_key: string; status: string }>('assets', `asset_id=eq.${q(String(c.params.assetId).slice(0, 64))}&select=storage_key,status`);
    if (!row || row.status !== 'active') throw new GameError('NOT_FOUND');
    return serveObject(c, row.storage_key);
  }, true);

  // ---- admin: asset registry ----
  r.add('GET', '/api/v1/admin/assets', async (c) => {
    await requireRole(c, 'content.read');
    const rows = await c.db.select('assets', 'select=*&order=created_at.desc&limit=500');
    return { items: rows };
  });

  r.add('POST', '/api/v1/admin/assets', async (c) => {
    const admin = await requireRole(c, 'assets.write');
    const { bytes, fields } = await readUpload(c, 5 * 1024 * 1024);
    const s = sniff(bytes);
    if (!s || !['image/png', 'image/webp', 'audio/ogg', 'audio/mpeg', 'audio/wav'].includes(s.type)) throw new GameError('VALIDATION_ERROR', 'PNG/WebP画像、OGG/MP3/WAV音声のみ登録できます');
    const id = fields.asset_id ?? '';
    if (!/^[a-z0-9][a-z0-9_]{1,63}$/.test(id)) throw new GameError('VALIDATION_ERROR', 'asset_idは英小文字・数字・_で指定してください');
    for (const k of ['author', 'license', 'license_verified_at']) if (!fields[k]?.trim()) throw new GameError('VALIDATION_ERROR', `${k}は必須です(ライセンス確認)`);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(fields.license_verified_at!)) throw new GameError('VALIDATION_ERROR', 'license_verified_atはYYYY-MM-DDです');
    if (fields.source_url && !/^https:\/\//.test(fields.source_url)) throw new GameError('VALIDATION_ERROR', 'source_urlはhttpsのURLです');
    const key = `assets/${id}/${(await sha256Hex(bytes)).slice(0, 16)}.${s.ext}`;
    await bucket(c).put(key, bytes, { httpMetadata: { contentType: s.type } });
    await c.db.insert('assets', [{
      asset_id: id, kind: s.type.startsWith('image') ? 'image' : 'audio', storage_key: key, content_type: s.type, bytes: bytes.length,
      author: fields.author, source_url: fields.source_url || null, license: fields.license, license_verified_at: fields.license_verified_at,
      modified: fields.modified === 'true', status: 'active', created_by: admin,
    }], { upsert: true, onConflict: 'asset_id' });
    await audit(c.db, { actor: admin, action: 'asset_upload', target: id, detail: { bytes: bytes.length, type: s.type, license: fields.license } });
    return { asset_id: id, storage_key: key };
  }, true);

  r.add('POST', '/api/v1/admin/assets/:assetId/archive', async (c) => {
    const admin = await requireRole(c, 'assets.write');
    const rows = await c.db.update('assets', `asset_id=eq.${q(String(c.params.assetId))}`, { status: 'archived' });
    if (!rows.length) throw new GameError('NOT_FOUND');
    await audit(c.db, { actor: admin, action: 'asset_archive', target: c.params.assetId });
    return { archived: true };
  });

  // ---- admin: profile image moderation ----
  r.add('GET', '/api/v1/admin/profile-images', async (c) => {
    await requireRole(c, 'moderation');
    const status = c.url.searchParams.get('status') ?? 'pending';
    if (!['pending', 'approved', 'rejected'].includes(status)) throw new GameError('VALIDATION_ERROR');
    const rows = await c.db.select<{ auth_user_id: string; profile_image_status: string }>('accounts', `profile_image_status=eq.${status}&select=auth_user_id,profile_image_status&limit=200`);
    return { items: rows.map((x) => ({ user_id: x.auth_user_id, status: x.profile_image_status })) };
  });

  r.add('GET', '/api/v1/admin/profile-images/:userId', async (c) => {
    await requireRole(c, 'moderation');
    const row = await c.db.one<{ profile_image_key: string | null }>('accounts', `auth_user_id=eq.${q(uuid(c.params.userId, 'ユーザー'))}&select=profile_image_key`);
    if (!row?.profile_image_key) throw new GameError('NOT_FOUND');
    return serveObject(c, row.profile_image_key);
  }, true);

  r.add('POST', '/api/v1/admin/profile-images/:userId/:decision', async (c) => {
    const admin = await requireRole(c, 'moderation');
    const target = uuid(c.params.userId, 'ユーザー');
    const decision = c.params.decision;
    if (decision !== 'approve' && decision !== 'reject') throw new GameError('NOT_FOUND');
    const row = await c.db.one<{ profile_image_key: string | null }>('accounts', `auth_user_id=eq.${q(target)}&select=profile_image_key`);
    if (!row?.profile_image_key) throw new GameError('NOT_FOUND');
    if (decision === 'approve') await c.db.update('accounts', `auth_user_id=eq.${q(target)}`, { profile_image_status: 'approved' });
    else {
      await bucket(c).delete(row.profile_image_key); // removed image is replaced by the default image
      await c.db.update('accounts', `auth_user_id=eq.${q(target)}`, { profile_image_key: null, profile_image_status: 'rejected' });
    }
    await audit(c.db, { actor: admin, action: `profile_image_${decision}`, target });
    return { status: decision === 'approve' ? 'approved' : 'rejected' };
  });
}
