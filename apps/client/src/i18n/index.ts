// Display language. Japanese is the source text; English is applied on top by translating
// rendered text (DOM text nodes, a few attributes, canvas labels) with the dictionary in /i18n/en.json.
import { makeTranslator, hasJapanese, type Dict } from './translate.ts';
import { settings } from '../settings.ts';

let translate: ((s: string) => string) | null = null;

/** Translate a display string (identity when the language is Japanese). */
export function tr(s: string): string { return translate ? translate(s) : s; }

const ATTRS = ['placeholder', 'title', 'aria-label'];
const SKIP = new Set(['SCRIPT', 'STYLE', 'TEXTAREA', 'INPUT']);

function skip(el: Element | null): boolean {
  for (let e = el; e; e = e.parentElement) {
    if (SKIP.has(e.tagName) || e.hasAttribute('data-notr')) return true;
  }
  return false;
}

function fixText(n: Text) {
  const v = n.nodeValue;
  if (!v || !hasJapanese(v) || skip(n.parentElement)) return;
  const t = tr(v);
  if (t !== v) n.nodeValue = t;
}

function fixEl(el: Element) {
  if (skip(el)) return;
  for (const a of ATTRS) {
    const v = el.getAttribute(a);
    if (v && hasJapanese(v)) el.setAttribute(a, tr(v));
  }
  const w = document.createTreeWalker(el, NodeFilter.SHOW_TEXT | NodeFilter.SHOW_ELEMENT);
  for (let n: Node | null = w.nextNode(); n; n = w.nextNode()) {
    if (n.nodeType === Node.TEXT_NODE) fixText(n as Text);
    else for (const a of ATTRS) {
      const v = (n as Element).getAttribute(a);
      if (v && hasJapanese(v) && !skip(n as Element)) (n as Element).setAttribute(a, tr(v));
    }
  }
}

export async function initI18n(): Promise<void> {
  if (settings.lang !== 'en') { document.documentElement.lang = 'ja'; return; }
  try {
    const res = await fetch('/i18n/en.json', { cache: 'force-cache' });
    if (!res.ok) throw new Error(String(res.status));
    translate = makeTranslator((await res.json()) as Dict);
  } catch {
    return; // dictionary unavailable: stay in Japanese
  }
  document.documentElement.lang = 'en';
  document.title = tr(document.title);
  fixEl(document.body);
  new MutationObserver((list) => {
    for (const m of list) {
      if (m.type === 'characterData') fixText(m.target as Text);
      else if (m.type === 'attributes') { const el = m.target as Element; const v = el.getAttribute(m.attributeName!); if (v && hasJapanese(v) && !skip(el)) el.setAttribute(m.attributeName!, tr(v)); }
      else m.addedNodes.forEach((n) => { if (n.nodeType === Node.TEXT_NODE) fixText(n as Text); else if (n.nodeType === Node.ELEMENT_NODE) fixEl(n as Element); });
    }
  }).observe(document.body, { subtree: true, childList: true, characterData: true, attributes: true, attributeFilter: ATTRS });
}
