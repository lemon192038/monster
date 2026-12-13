// Backup / restore support (spec §114). DB, content definitions and asset metadata are backed up separately.
//   tsx scripts/backup.ts create [dir]   -> backups/<id>/{db.dump, content.json, config.json, assets.json, manifest.json}
//   tsx scripts/backup.ts verify <dir>   -> checks file hashes against the manifest
//   tsx scripts/backup.ts check          -> integrity check of the live database (run after every restore)
// Requires DATABASE_URL. Asset originals live in R2 and are copied separately (docs/OPERATIONS.md).
import { createHash, randomBytes } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync, existsSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import pg from 'pg';
import { validateContent } from '../packages/shared/src/content/validate.ts';
import { SCHEMA_VERSION } from '../packages/shared/src/release.ts';
import type { ContentRecord } from '../packages/shared/src/types.ts';

const url = process.env.DATABASE_URL ?? process.env.SUPABASE_DB_URL ?? 'postgres://postgres@127.0.0.1:54322/postgres';
const sha = (b: Buffer | string) => createHash('sha256').update(b).digest('hex');

async function withDb<T>(fn: (c: pg.Client) => Promise<T>): Promise<T> {
  const c = new pg.Client({ connectionString: url });
  await c.connect();
  try { return await fn(c); } finally { await c.end(); }
}

async function create(dirArg?: string) {
  const id = `${new Date().toISOString().replace(/[-:]/g, '').replace(/\..+/, '')}-${randomBytes(3).toString('hex')}`;
  const dir = dirArg ?? join('backups', id);
  mkdirSync(dir, { recursive: true });
  const files: Record<string, string> = {};
  const meta = await withDb(async (c) => {
    const schema = (await c.query('select max(version) as v from supabase_migrations.schema_migrations')).rows[0]?.v ?? null;
    const revision = Number((await c.query('select revision from public.content_meta where id = 1')).rows[0]?.revision ?? 0);
    const content = (await c.query('select kind, id, status, version, data, updated_at from public.content order by kind, id')).rows;
    const config = (await c.query('select version, data, reason, changed_at from public.game_config order by version desc limit 1')).rows[0] ?? null;
    const assets = (await c.query('select * from public.assets order by asset_id')).rows;
    for (const [name, value] of [['content.json', content], ['config.json', config], ['assets.json', assets]] as const) {
      const body = JSON.stringify(value, null, 1);
      writeFileSync(join(dir, name), body);
      files[name] = sha(body);
    }
    return { schema, revision, counts: { content: content.length, assets: assets.length } };
  });
  // full database dump (custom format, restorable with pg_restore). Contains player data: store with restricted access.
  execFileSync('pg_dump', ['--format=custom', '--no-owner', '--no-privileges', '--schema=public', '--schema=supabase_migrations', `--file=${join(dir, 'db.dump')}`, url], { stdio: 'inherit' });
  files['db.dump'] = sha(readFileSync(join(dir, 'db.dump')));
  const manifest = {
    backup_id: id, created_at: new Date().toISOString(), db_schema_version: meta.schema, app_schema_version: SCHEMA_VERSION,
    content_version: meta.revision, scope: ['db:public', 'db:supabase_migrations', 'content', 'config', 'asset_metadata'],
    excluded: ['auth schema (managed by Supabase backups)', 'asset originals in R2 (copy separately)'], counts: meta.counts, files,
  };
  writeFileSync(join(dir, 'manifest.json'), JSON.stringify(manifest, null, 2));
  console.log(`backup ${id} written to ${dir}`);
}

function verify(dir: string) {
  if (!dir || !existsSync(join(dir, 'manifest.json'))) throw new Error('usage: verify <backup dir>');
  const m = JSON.parse(readFileSync(join(dir, 'manifest.json'), 'utf8')) as { backup_id: string; files: Record<string, string> };
  let bad = 0;
  for (const [name, hash] of Object.entries(m.files)) {
    const p = join(dir, name);
    const ok = existsSync(p) && sha(readFileSync(p)) === hash;
    if (!ok) bad++;
    console.log(`${ok ? 'ok  ' : 'BAD '} ${name}`);
  }
  if (bad) { console.error(`backup ${m.backup_id}: ${bad} file(s) missing or corrupted`); process.exit(1); }
  console.log(`backup ${m.backup_id}: all files match`);
}

async function check() {
  const problems: string[] = [];
  await withDb(async (c) => {
    const applied = (await c.query('select version, name from supabase_migrations.schema_migrations')).rows as { version: string; name: string | null }[];
    const names = new Set(applied.map((r) => String(r.name ?? '').replace(/^\d+_/, '').replace(/\.sql$/, '')));
    const expected = readdirSync('supabase/migrations').filter((f) => f.endsWith('.sql')).sort();
    for (const f of expected) {
      if (!applied.some((r) => r.version === f.split('_')[0]) && !names.has(f.replace(/^\d+_/, '').replace(/\.sql$/, ''))) problems.push(`migration not applied: ${f}`);
    }
    if (!expected.at(-1)?.startsWith(SCHEMA_VERSION)) problems.push(`newest migration file does not match SCHEMA_VERSION ${SCHEMA_VERSION}`);
    const content = (await c.query('select kind, id, status, version, data from public.content')).rows as ContentRecord[];
    const assets = new Set((await c.query("select asset_id from public.assets where status = 'active'")).rows.map((r) => r.asset_id as string));
    const report = validateContent(content, { assetIds: assets });
    const liveErrors = report.errors.filter((e) => content.some((r) => r.kind === e.kind && r.id === e.id && (r.status === 'published' || r.status === 'disabled')));
    for (const e of liveErrors) problems.push(`content ${e.kind}:${e.id} ${e.path}: ${e.message}`);
    const live = (kind: string) => new Set(content.filter((r) => r.kind === kind && r.status !== 'draft' && r.status !== 'review').map((r) => r.id));
    const species = live('species'), items = live('item'), skills = live('skill');
    const q = async (sql: string) => (await c.query(sql)).rows;
    for (const r of await q('select character_id, species_id from public.characters where deleted_at is null')) if (!species.has(r.species_id)) problems.push(`character ${r.character_id}: unknown species ${r.species_id}`);
    for (const r of await q('select character_id, item_id from public.inventory')) if (!items.has(r.item_id)) problems.push(`inventory ${r.character_id}: unknown item ${r.item_id}`);
    for (const r of await q('select character_id, skill_id from public.learned_skills')) if (!skills.has(r.skill_id)) problems.push(`skills ${r.character_id}: unknown skill ${r.skill_id}`);
    for (const r of await q('select character_id from public.characters where deleted_at is null and (version is distinct from (state->>\'version\')::int or level is distinct from (state->>\'level\')::int)')) problems.push(`character ${r.character_id}: columns out of sync with state`);
    for (const r of await q('select character_id from public.characters c where deleted_at is null and not exists (select 1 from public.accounts a where a.auth_user_id = c.owner_user_id)')) problems.push(`character ${r.character_id}: owner account missing`);
    for (const r of await q('select party_id from public.parties p where p.disbanded_at is null and (select count(*) from public.party_members m where m.party_id = p.party_id and m.left_at is null) > 4')) problems.push(`party ${r.party_id}: more than 4 members`);
    for (const r of await q('select u from (select user_a as u from public.friendships union all select user_b from public.friendships) f group by u having count(*) > 100')) problems.push(`user ${r.u}: more than 100 friends`);
    for (const r of await q('select id from public.save_snapshots where snapshot_hash is not null and md5(state::text) <> snapshot_hash')) problems.push(`snapshot ${r.id}: hash mismatch`);
  });
  if (problems.length) { for (const p of problems) console.error(p); console.error(`integrity check: ${problems.length} problem(s)`); process.exit(1); }
  console.log('integrity check: ok');
}

const [cmd, arg] = process.argv.slice(2);
if (cmd === 'create') await create(arg);
else if (cmd === 'verify') verify(arg ?? '');
else if (cmd === 'check') await check();
else { console.log('commands: create [dir] | verify <dir> | check'); process.exit(cmd ? 1 : 0); }
