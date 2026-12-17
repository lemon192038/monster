import ts from 'typescript';
import fs from 'fs';
import path from 'path';
const roots = process.argv.slice(2);
const JA = /[\u3040-\u30ff\u4e00-\u9fff]/;
const out = new Map();
function walk(d) { for (const f of fs.readdirSync(d)) { const p = path.join(d, f); const st = fs.statSync(p); if (st.isDirectory()) { if (!/node_modules|dist|test/.test(f)) walk(p); } else if (p.endsWith('.ts')) scan(p); } }
function scan(file) {
  const src = ts.createSourceFile(file, fs.readFileSync(file, 'utf8'), ts.ScriptTarget.Latest, true);
  const visit = (n) => {
    if (ts.isStringLiteral(n) || ts.isNoSubstitutionTemplateLiteral(n)) { if (JA.test(n.text)) add(n.text, file); }
    else if (ts.isTemplateExpression(n)) { let s = n.head.text; for (const sp of n.templateSpans) s += '{}' + sp.literal.text; if (JA.test(s)) add(s, file); }
    ts.forEachChild(n, visit);
  };
  visit(src);
}
function add(s, f) { const k = s; if (!out.has(k)) out.set(k, f.replace(/^.*?(apps|packages)\//, '$1/')); }
for (const r of roots) walk(r);
fs.writeFileSync('/tmp/claude-0/s/927542178937/scratchpad/strings.json', JSON.stringify([...out.entries()], null, 0));
console.log(out.size);
