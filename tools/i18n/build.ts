// Builds apps/client/public/i18n/en.json from the UI translations (ui_keys.json + ui_en_*.txt)
// and the content glossaries (content/*.tsv: "日本語<TAB>English", `{}` = translatable part, `{n}` = number).
// `--coverage [out]` also runs the translator over every content string and lists what is still Japanese.
import { readFileSync, readdirSync, writeFileSync, mkdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { makeTranslator, hasJapanese, type Dict } from '../../apps/client/src/i18n/translate.ts';
import { expandPacks } from '../../packages/shared/src/content/packs.ts';

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, '../..');
const dict: Dict = { exact: {}, templates: [] };
const onlyGlue = (ja: string) => ja.replace(/\{n?\}/g, '').replace(/[のがをとにで・\s/（）()「」]/g, '') === '';

function add(ja: string, en: string) {
  if (!ja || !en) return;
  if (/\{n?\}/.test(ja)) { if (!onlyGlue(ja)) dict.templates.push([ja, en]); }
  else dict.exact[ja] = en;
}

// UI strings
const keys: [string, string][] = JSON.parse(readFileSync(join(here, 'ui_keys.json'), 'utf8'));
for (const f of readdirSync(here).filter((n) => /^ui_en_\d+\.txt$/.test(n)).sort()) {
  const start = Number(/\d+/.exec(f)![0]);
  readFileSync(join(here, f), 'utf8').split('\n').forEach((line, i) => {
    const k = keys[start + i];
    if (k && line.trim()) add(k[0], line.replace(/\\n/g, '\n'));
  });
}
// content glossaries (later files override earlier ones)
for (const f of readdirSync(join(here, 'content')).filter((n) => n.endsWith('.tsv')).sort()) {
  for (const line of readFileSync(join(here, 'content', f), 'utf8').split('\n')) {
    if (!line.trim() || line.startsWith('#')) continue;
    const [ja, en] = line.split('\t');
    add(ja, (en ?? '').trim());
  }
}
// line-aligned pairs: content/NN_name.ja.txt + NN_name.en.txt
for (const f of readdirSync(join(here, 'content')).filter((n) => n.endsWith('.ja.txt')).sort()) {
  const ja = readFileSync(join(here, 'content', f), 'utf8').split('\n');
  let en: string[] = [];
  try { en = readFileSync(join(here, 'content', f.replace('.ja.txt', '.en.txt')), 'utf8').split('\n'); } catch { /* not translated yet */ }
  ja.forEach((k, i) => { if (k.trim() && en[i]?.trim()) add(k, en[i]!.trim()); });
}
const out = join(root, 'apps/client/public/i18n/en.json');
mkdirSync(dirname(out), { recursive: true });
writeFileSync(out, JSON.stringify(dict));
console.log(`en.json: ${Object.keys(dict.exact).length} exact, ${dict.templates.length} templates`);

const ci = process.argv.indexOf('--coverage');
if (ci >= 0) {
  const atoms = new Map<string, number>();
  const tr = makeTranslator(dict, 1e9, (a) => { if (hasJapanese(a)) { const k = a.replace(/\d+(?:\.\d+)?/g, '{n}'); atoms.set(k, (atoms.get(k) ?? 0) + 1); } });
  const recs: { kind: string; id: string; data: unknown }[] = JSON.parse(readFileSync(join(root, 'content/seed/starter.json'), 'utf8'));
  const strings: string[] = [];
  const walk = (o: unknown) => {
    if (typeof o === 'string') { if (hasJapanese(o)) strings.push(o); }
    else if (Array.isArray(o)) o.forEach(walk);
    else if (o && typeof o === 'object') Object.values(o).forEach(walk);
  };
  const packs = recs.filter((r) => r.kind === 'skill_pack').map((r) => r.data);
  for (const r of recs) if (r.kind !== 'skill_pack') walk(r.data);
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const ex = expandPacks(packs as any);
  for (const s of ex.skills) { strings.push(s.display_name, s.description); }
  for (const s of ex.items) { strings.push(s.display_name, s.description); }
  let bad = 0;
  for (const s of new Set(strings)) if (hasJapanese(tr(s))) bad++;
  const miss = atoms;
  const total = new Set(strings).size;
  console.log(`coverage: ${total - bad}/${total} strings fully English; ${miss.size} untranslated atoms`);
  const file = process.argv[ci + 1];
  if (file) writeFileSync(file, [...miss].sort((a, b) => b[1] - a[1]).map(([k, c]) => `${c}\t${k}`).join('\n'));
}
