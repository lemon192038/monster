// Tiny DOM helpers (no framework).
type Attrs = Record<string, unknown> & { class?: string; style?: string; on?: Record<string, (e: any) => void> };
type Child = Node | string | number | null | undefined | false | Child[];

export function h<K extends keyof HTMLElementTagNameMap>(tag: K, attrs: Attrs | null = null, ...children: Child[]): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag);
  if (attrs) {
    for (const [k, v] of Object.entries(attrs)) {
      if (v === undefined || v === null || v === false) continue;
      if (k === 'on') for (const [ev, fn] of Object.entries(v as Record<string, (e: Event) => void>)) el.addEventListener(ev, fn);
      else if (k === 'class') el.className = String(v);
      else if (k === 'style') el.setAttribute('style', String(v));
      else if (k in el && typeof v !== 'string') (el as any)[k] = v;
      else el.setAttribute(k, v === true ? '' : String(v));
    }
  }
  append(el, children);
  return el;
}

function append(el: Node, children: Child[]) {
  for (const c of children) {
    if (c === null || c === undefined || c === false) continue;
    if (Array.isArray(c)) append(el, c);
    else el.appendChild(typeof c === 'string' || typeof c === 'number' ? document.createTextNode(String(c)) : c);
  }
}

export function clear(el: Element) { while (el.firstChild) el.removeChild(el.firstChild); }
export function mount(el: Element, ...children: Child[]) { clear(el); append(el, children); }

export function toast(text: string, level: 'info' | 'warn' | 'error' = 'info', ms = 3200) {
  let wrap = document.querySelector('.toast-wrap');
  if (!wrap) { wrap = h('div', { class: 'toast-wrap', role: 'status', 'aria-live': 'polite' }); document.body.appendChild(wrap); }
  const t = h('div', { class: `toast ${level}` }, text);
  wrap.appendChild(t);
  setTimeout(() => t.remove(), ms);
}

/** Modal dialog; resolves with the clicked button value. */
export function dialog(title: string, body: Child, buttons: { label: string; value: string; kind?: string }[]): Promise<string> {
  return new Promise((resolve) => {
    const back = h('div', { class: 'modal-back' });
    const close = (v: string) => { back.remove(); resolve(v); };
    back.appendChild(h('div', { class: 'modal', role: 'dialog', 'aria-modal': 'true' },
      h('h2', null, title), body,
      h('div', { class: 'row', style: 'margin-top:1em;justify-content:flex-end' }, buttons.map((b) => h('button', { class: b.kind ?? '', on: { click: () => close(b.value) } }, b.label)))));
    (document.getElementById('app') ?? document.body).appendChild(back);
  });
}

export const confirmDialog = async (title: string, body: Child, ok = '確定') => (await dialog(title, body, [{ label: 'キャンセル', value: 'no' }, { label: ok, value: 'yes', kind: 'primary' }])) === 'yes';

/** Wrap an async button action: disables while submitting (prevents double send) and shows errors. */
export function busy(btn: HTMLButtonElement, fn: () => Promise<unknown>) {
  return async () => {
    if (btn.disabled) return;
    btn.disabled = true;
    try { await fn(); } catch (e) { toast(e instanceof Error ? e.message : String(e), 'error'); } finally { btn.disabled = false; }
  };
}

export function fmtTime(iso: string | null | undefined) {
  if (!iso) return '';
  const d = new Date(iso);
  return `${d.getFullYear()}/${d.getMonth() + 1}/${d.getDate()} ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}
