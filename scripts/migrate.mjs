// Applies supabase/migrations/*.sql in order, tracked in supabase_migrations.schema_migrations (same table as Supabase CLI).
// --dry-run: applies pending migrations inside a transaction and rolls back.
import pg from 'pg';
import { readdirSync, readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const dry = process.argv.includes('--dry-run');
const quiet = process.argv.includes('--quiet');
const url = process.env.DATABASE_URL ?? process.env.SUPABASE_DB_URL ?? 'postgres://postgres@127.0.0.1:54322/postgres';
const client = new pg.Client({ connectionString: url });
await client.connect();
await client.query('create schema if not exists supabase_migrations');
await client.query('create table if not exists supabase_migrations.schema_migrations (version text primary key, name text, statements text[], inserted_at timestamptz default now())');
const done = new Set((await client.query('select version from supabase_migrations.schema_migrations')).rows.map((r) => r.version));
const files = readdirSync(join(root, 'supabase/migrations')).filter((f) => /^\d+_.+\.sql$/.test(f)).sort();
const pending = files.filter((f) => !done.has(f.split('_')[0]));
if (!quiet) console.log(`${dry ? '[dry-run] ' : ''}applied=${done.size} pending=${pending.length}`);
try {
  await client.query('begin');
  for (const f of pending) {
    const sql = readFileSync(join(root, 'supabase/migrations', f), 'utf8');
    await client.query(sql);
    await client.query('insert into supabase_migrations.schema_migrations (version, name) values ($1, $2)', [f.split('_')[0], f]);
    if (!quiet) console.log(`  ${dry ? 'ok (rolled back)' : 'applied'}: ${f}`);
  }
  await client.query(dry ? 'rollback' : 'commit');
  if (!dry) await client.query("notify pgrst, 'reload schema'"); // PostgREST picks up new functions/tables
} catch (e) {
  await client.query('rollback');
  console.error('migration failed:', e.message);
  process.exitCode = 1;
}
await client.end();
