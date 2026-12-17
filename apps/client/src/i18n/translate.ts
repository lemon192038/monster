// Pure Japanese → English translator (no DOM). Used by the client and by tools/i18n coverage checks.
// Dictionary: exact strings, plus templates where `{}` is a translatable part and `{n}` a number.
// English templates fill `{}`/`{n}` in order, or `{1}`, `{2}`… by position for reordering.
export interface Dict { exact: Record<string, string>; templates: [string, string][] }

const JP = /[ぁ-んァ-ヶ一-龠々ー]/;
const NUM = /\d+(?:\.\d+)?/g;
const esc = (s: string) => s.replace(/[.*+?^$()|[\]\\]/g, '\\$&');

interface Tpl { re: RegExp; kinds: ('t' | 'n')[]; en: string; weight: number }

export function hasJapanese(s: string) { return JP.test(s); }

export function makeTranslator(dict: Dict, maxCache = 20000, onMiss?: (s: string) => void) {
  const exact = new Map<string, string>(Object.entries(dict.exact));
  const byNum = new Map<string, string>();
  for (const [k, v] of exact) if (/\d/.test(k)) byNum.set(k.replace(NUM, '{n}'), v.replace(NUM, '{n}'));
  const tpls: Tpl[] = [];
  for (const [ja, en] of dict.templates) {
    const kinds: ('t' | 'n')[] = [];
    const src = ja.split(/(\{\}|\{n\})/).map((p) => {
      if (p === '{}') { kinds.push('t'); return '([^。]+?)'; }
      if (p === '{n}') { kinds.push('n'); return '(-?\\d+(?:\\.\\d+)?)'; }
      return esc(p);
    }).join('');
    const literal = ja.replace(/\{n?\}/g, '');
    if (!kinds.length) { if (!exact.has(ja)) byNum.set(ja, en); continue; }
    tpls.push({ re: new RegExp('^' + src + '$'), kinds, en, weight: literal.length });
  }
  tpls.sort((a, b) => b.weight - a.weight);
  // names for the last-resort phrase replacement: short exact entries, longest first
  const phraseKeys = [...exact.keys()].filter((k) => k.length >= 2 && k.length <= 24 && JP.test(k) && !/[。、\s]/.test(k)).sort((a, b) => b.length - a.length);
  const phraseRe = phraseKeys.length ? new RegExp(phraseKeys.map(esc).join('|'), 'g') : null;
  const cache = new Map<string, string>();

  function fill(en: string, vals: string[]) {
    if (/\{\d\}/.test(en)) return en.replace(/\{(\d)\}/g, (_, i) => vals[Number(i) - 1] ?? '');
    let ti = 0;
    return en.replace(/\{n?\}/g, () => vals[ti++] ?? '');
  }

  function core(s: string, depth: number): string {
    const hit = exact.get(s);
    if (hit !== undefined) return hit;
    const nums = s.match(NUM);
    if (nums) {
      const v = byNum.get(s.replace(NUM, '{n}'));
      if (v !== undefined) { let i = 0; return v.replace(/\{n\}/g, () => nums[i++] ?? ''); }
    } else {
      const v = byNum.get(s);
      if (v !== undefined) return v;
    }
    if (depth > 6) return phrase(s);
    // several sentences or lines: translate each
    const parts = s.split(/(?<=[。！？])\s*|\n/);
    if (parts.filter(Boolean).length > 1) {
      const sep = s.includes('\n') ? '\n' : ' ';
      return s.split('\n').map((line) => line.split(/(?<=[。！？])\s*/).filter(Boolean).map((p) => core(p, depth + 1)).join(' ')).join(sep);
    }
    for (const t of tpls) {
      const m = t.re.exec(s);
      if (!m) continue;
      const vals = t.kinds.map((k, i) => (k === 'n' ? m[i + 1] ?? '' : tr1(m[i + 1] ?? '', depth + 1)));
      return fill(t.en, vals);
    }
    return phrase(s);
  }

  function phrase(s: string) {
    onMiss?.(s);
    if (!phraseRe) return s;
    return s.replace(phraseRe, (w) => {
      const v = exact.get(w) ?? w;
      return /^[A-Za-z]/.test(v) ? ` ${v} ` : v;
    }).replace(/\s{2,}/g, ' ').replace(/^ | $/g, '');
  }

  function tr1(s: string, depth: number): string {
    if (!JP.test(s)) return s;
    const lead = /^\s*/.exec(s)![0];
    const trail = /\s*$/.exec(s)![0];
    const body = s.slice(lead.length, s.length - trail.length);
    return lead + core(body, depth) + trail;
  }

  return function tr(s: string): string {
    if (!s || !JP.test(s)) return s;
    const c = cache.get(s);
    if (c !== undefined) return c;
    const out = tr1(s, 0);
    if (cache.size > maxCache) cache.clear();
    cache.set(s, out);
    return out;
  };
}
