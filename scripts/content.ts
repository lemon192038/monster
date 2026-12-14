// Content CLI: validate seed files, import them (draft/review), publish locally for development, grant admin roles.
//   tsx scripts/content.ts validate [file...]
//   tsx scripts/content.ts import <file> [--dev-publish]
//   tsx scripts/content.ts grant-admin <user_id> <owner|admin|reviewer|editor>
// Uses SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY from the environment, falling back to .local/keys.env (local stack).
// --dev-publish is refused unless SUPABASE_URL points at localhost: production publishing goes through the admin console.
import { readFileSync, existsSync } from 'node:fs';
import { validateContent } from '../packages/shared/src/content/validate.ts';
import type { ContentRecord } from '../packages/shared/src/types.ts';

function env(): { url: string; key: string } {
  const vars: Record<string, string> = {};
  if (existsSync('.local/keys.env')) {
    for (const line of readFileSync('.local/keys.env', 'utf8').split('\n')) {
      const m = /^([A-Z_]+)=(.*)$/.exec(line.trim());
      if (m) vars[m[1]!] = m[2]!;
    }
  }
  const url = process.env.SUPABASE_URL ?? vars.SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY ?? vars.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) throw new Error('SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY are required');
  return { url, key };
}

async function rest<T>(path: string, init: RequestInit = {}): Promise<T> {
  const { url, key } = env();
  const res = await fetch(`${url}/rest/v1/${path}`, { ...init, headers: { apikey: key, authorization: `Bearer ${key}`, 'content-type': 'application/json', prefer: 'return=representation', ...(init.headers ?? {}) } });
  const text = await res.text();
  if (!res.ok) throw new Error(`${res.status} ${text}`);
  return (text ? JSON.parse(text) : undefined) as T;
}

// PostgREST returns at most 1000 rows per request: read every row in pages
async function restAll<T>(path: string): Promise<T[]> {
  const out: T[] = [];
  for (let off = 0; ; off += 1000) {
    const page = await rest<T[]>(`${path}&order=kind,id&limit=1000&offset=${off}`);
    out.push(...page);
    if (page.length < 1000) return out;
  }
}

function load(file: string): ContentRecord[] {
  const recs = JSON.parse(readFileSync(file, 'utf8')) as ContentRecord[];
  if (!Array.isArray(recs)) throw new Error(`${file}: expected an array of records`);
  return recs.map((r) => ({ ...r, version: r.version ?? 0 }));
}

function printReport(rep: ReturnType<typeof validateContent>) {
  for (const e of rep.errors) console.log(`ERROR  ${e.kind}:${e.id} ${e.path} ${e.message}`);
  for (const w of rep.warnings) console.log(`WARN   ${w.kind}:${w.id} ${w.path} ${w.message}`);
  console.log(`errors=${rep.errors.length} warnings=${rep.warnings.length}`);
}

async function main() {
  const [cmd, ...args] = process.argv.slice(2);
  if (cmd === 'validate') {
    const files = args.length ? args : ['content/seed/starter.json'];
    const recs = files.flatMap(load).filter((r) => r.status !== 'archived');
    const rep = validateContent(recs, {}, new Set(recs.map((r) => `${r.kind}:${r.id}`)));
    printReport(rep);
    process.exit(rep.ok ? 0 : 1);
  }
  if (cmd === 'import') {
    const file = args.find((a) => !a.startsWith('--'));
    if (!file) throw new Error('usage: import <file> [--dev-publish]');
    const recs = load(file);
    // disabled = imported switched off (never visible to players); publishing still goes through the admin console
    for (const r of recs) if (r.status !== 'draft' && r.status !== 'review' && r.status !== 'disabled') throw new Error(`${r.kind}:${r.id}: import status must be draft, review or disabled`);
    const existing = await restAll<{ kind: string; id: string; status: string; data: unknown }>('content?select=kind,id,status,data');
    const live = new Set(existing.filter((e) => e.status === 'published' || e.status === 'disabled').map((e) => `${e.kind}:${e.id}`));
    const todo = recs.filter((r) => !live.has(`${r.kind}:${r.id}`));
    // live records are never overwritten by an import; list the ones whose file data differs so they can be reviewed in the admin console
    const canon = (v: unknown): string => JSON.stringify(v, (_k, x) => (x && typeof x === 'object' && !Array.isArray(x) ? Object.fromEntries(Object.entries(x).sort(([a], [b]) => a.localeCompare(b))) : x));
    const differ = recs.filter((r) => live.has(`${r.kind}:${r.id}`) && canon(existing.find((e) => e.kind === r.kind && e.id === r.id)?.data) !== canon(r.data));
    if (differ.length) console.log(`live records whose data differs from the file (not changed; update them in the admin console): ${differ.map((r) => `${r.kind}:${r.id}`).join(', ')}`);
    if (todo.length) {
      const n = await rest<number>('rpc/content_import', { method: 'POST', body: JSON.stringify({ p_records: todo.map((r) => ({ kind: r.kind, id: r.id, status: r.status, data: r.data })), p_actor: null, p_reason: `cli import ${file}` }) });
      console.log(`imported ${n} records (${recs.length - todo.length} already live, skipped)`);
    } else console.log('nothing to import (all live)');
    if (args.includes('--dev-publish')) {
      const { url } = env();
      if (!/^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?/.test(url)) throw new Error('--dev-publish is only allowed against the local stack');
      const all = await restAll<ContentRecord>('content?select=kind,id,status,version,data');
      const review = all.filter((r) => r.status === 'review');
      const rep = validateContent(all.filter((r) => r.status === 'published' || r.status === 'disabled' || r.status === 'review'), {}, new Set(review.map((r) => `${r.kind}:${r.id}`)));
      printReport(rep);
      if (!rep.ok) process.exit(1);
      for (const r of review) {
        await rest('rpc/content_write', { method: 'POST', body: JSON.stringify({ p_kind: r.kind, p_id: r.id, p_expected_version: r.version, p_status: 'published', p_data: null, p_actor: null, p_reason: 'local dev bootstrap' }) });
      }
      console.log(`published ${review.length} records (local only)`);
    }
    return;
  }
  if (cmd === 'grant-admin') {
    const [user, role] = args;
    if (!user || !/^[0-9a-f-]{36}$/.test(user) || !['owner', 'admin', 'reviewer', 'editor'].includes(role ?? '')) throw new Error('usage: grant-admin <user_id> <owner|admin|reviewer|editor>');
    await rest('admins?on_conflict=user_id', { method: 'POST', body: JSON.stringify([{ user_id: user, role }]), headers: { prefer: 'resolution=merge-duplicates,return=representation' } });
    await rest('audit_logs', { method: 'POST', body: JSON.stringify([{ action: 'admin_role_change', target: user, detail: { role, via: 'cli' } }]) });
    console.log(`granted ${role} to ${user}`);
    return;
  }
  console.log('commands: validate [file...] | import <file> [--dev-publish] | grant-admin <user_id> <role>');
  process.exit(2);
}

main().catch((e) => { console.error(e instanceof Error ? e.message : e); process.exit(1); });
