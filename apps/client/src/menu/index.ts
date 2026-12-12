// Menu overlay: one navigation system for all tabs (§48). The world keeps running underneath (server authoritative).
import { h, mount } from '../ui/dom.ts';
import { renderStatus, renderSkills, renderEvolution, renderItems } from './character.ts';
import { renderBestiary, renderMap, renderAchievements, renderProfile } from './world.ts';
import { renderSocial } from './social.ts';
import { renderSettings } from './settings.ts';

export type TabId = 'status' | 'skills' | 'evolution' | 'items' | 'bestiary' | 'map' | 'achievements' | 'social' | 'profile' | 'settings';
const TABS: [TabId, string, (el: HTMLElement) => Promise<void> | void][] = [
  ['status', 'ステータス', renderStatus],
  ['skills', 'スキル', renderSkills],
  ['evolution', '進化', renderEvolution],
  ['items', 'アイテム', renderItems],
  ['bestiary', '図鑑', renderBestiary],
  ['map', 'マップ', renderMap],
  ['achievements', '実績', renderAchievements],
  ['social', 'フレンド', renderSocial],
  ['profile', 'プロフィール', renderProfile],
  ['settings', '設定', renderSettings],
];

let panel: HTMLElement | null = null;
let current: TabId = 'status';
let body: HTMLElement | null = null;
let rendering = false;
let pending = false;

export function menuOpen() { return !!panel; }

export function openMenu(tab?: TabId) {
  if (tab) current = tab;
  if (!panel) {
    body = h('div', { class: 'body' });
    panel = h('div', { class: 'overlay-panel', role: 'dialog', 'aria-label': 'メニュー' },
      h('div', { class: 'head' }, h('div', { class: 'tabs grow', id: 'menu-tabs' }), h('button', { class: 'small', on: { click: closeMenu } }, '閉じる')),
      body);
    document.querySelector('.hud')?.appendChild(panel);
  }
  renderTabs();
  void renderBody();
}

export function closeMenu() {
  panel?.remove();
  panel = null;
  body = null;
}

function renderTabs() {
  const bar = panel?.querySelector('#menu-tabs');
  if (!bar) return;
  mount(bar, TABS.map(([id, name]) => h('button', { class: id === current ? 'on' : '', on: { click: () => { current = id; renderTabs(); void renderBody(); } } }, name)));
}

async function renderBody() {
  if (!body) return;
  if (rendering) { pending = true; return; }
  rendering = true;
  const tab = TABS.find((t) => t[0] === current)!;
  const el = body;
  try {
    await tab[2](el);
  } catch (e) {
    mount(el, h('p', { class: 'error' }, e instanceof Error ? e.message : String(e)), h('button', { on: { click: () => void renderBody() } }, '再読み込み'));
  } finally {
    rendering = false;
    if (pending) { pending = false; void renderBody(); }
  }
}

/** Re-render the open tab when server state changes (e.g. self update), except tabs with in-progress input. */
export function refreshMenu() {
  if (!panel || current === 'settings' || current === 'social' || current === 'profile' || current === 'bestiary') return;
  if (body?.querySelector('[data-editing="1"]')) return;
  void renderBody();
}
