// App shell: boot -> auth -> terms -> character select -> game. Boot order per §: server status, content version, auth.
import { api, ApiError } from './api.ts';
import { initAuth, currentSession } from './auth.ts';
import { applyScales } from './settings.ts';
import { initI18n } from './i18n/index.ts';
import { h, mount, toast } from './ui/dom.ts';
import { APP_VERSION } from '@monster/shared';
import { showTitle } from './screens/title.ts';
import { showCharacterSelect } from './screens/characters.ts';
import { startGame } from './game/game.ts';

export const CLIENT_VERSION = APP_VERSION;

export interface Boot {
  maintenance: boolean; maintenance_message: string; read_only: boolean; read_only_message: string; update_required: boolean; minimum_client_version: string;
  terms_version: string; terms_text: string; content_revision: number;
  body_colors: { color_id: string; display_name: string; hex: string }[];
  rules: { max_level: number; evolution_unlock_level: number; stat_points_per_level: number; skill_points_per_level: number; skill_slots: number; party_max_members: number; friend_limit: number; synthesis_min: number; synthesis_max: number; parry_input: string };
  chat_max_length: number; tick_hz: number; auth: { supabase_url: string; anon_key: string };
  release: { app_version: string; api_version: string; schema_version: string; content_version: number; minimum_client_version: string; update_available: boolean };
}
export interface Me { user_id: string; registered: boolean; is_guest: boolean; terms_accepted?: boolean; account_status?: string; linked_methods: string[] }

export const app = {
  root: document.getElementById('app')!,
  boot: null as Boot | null,
  me: null as Me | null,
};

function fatal(title: string, text: string, retry = true) {
  mount(app.root, h('div', { class: 'screen' }, h('div', { class: 'panel' }, h('h1', null, title), h('p', null, text),
    retry ? h('button', { class: 'primary', on: { click: () => void start() } }, '再試行') : null)));
}

export async function refreshMe(): Promise<Me> {
  app.me = await api<Me>('GET', '/account/me');
  return app.me;
}

/** After authentication: make sure the account row exists and terms are accepted, then go to character select. */
export async function afterAuth() {
  const me = await refreshMe();
  if (!me.registered || !me.terms_accepted) return showTitle({ mode: 'terms' });
  if (me.account_status && me.account_status !== 'active') return fatal('利用できません', 'このアカウントは現在利用できません。', false);
  return showCharacterSelect();
}

export async function enterGame(characterId: string) {
  await startGame(characterId);
}

export async function start() {
  applyScales();
  mount(app.root, h('div', { class: 'screen' }, h('div', { class: 'panel' }, h('p', { class: 'muted' }, '接続しています'))));
  try {
    app.boot = await api<Boot>('GET', `/boot?client_version=${CLIENT_VERSION}`, undefined, { auth: false });
  } catch (e) {
    return fatal('接続できません', e instanceof ApiError ? e.message : 'サーバーに接続できませんでした。');
  }
  if (app.boot.maintenance) return fatal('メンテナンス中', app.boot.maintenance_message || 'しばらくお待ちください。');
  if (app.boot.update_required) return fatal('更新が必要です', 'ページを再読み込みして最新版を取得してください。');
  if (app.boot.release?.update_available) toast('新しいバージョンがあります。再読み込みで更新できます。', 'info', 6000);
  initAuth(app.boot.auth.supabase_url, app.boot.auth.anon_key);
  const s = await currentSession();
  if (!s) return showTitle({ mode: 'start' });
  try {
    await afterAuth();
  } catch (e) {
    if (e instanceof ApiError && (e.code === 'AUTH_INVALID' || e.code === 'AUTH_REQUIRED')) return showTitle({ mode: 'start' });
    fatal('エラー', e instanceof Error ? e.message : String(e));
  }
}

document.addEventListener('gesturestart', (e) => e.preventDefault()); // iOS pinch zoom
// iOS Safari ignores user-scalable=no for double-tap zoom: swallow the second tap of a quick pair
// (text fields keep their native behaviour so the caret and selection still work)
let lastTouchEnd = 0;
document.addEventListener('touchend', (e) => {
  const now = e.timeStamp;
  const t = e.target as HTMLElement | null;
  const editable = !!t && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName));
  if (!editable && now - lastTouchEnd < 350) {
    e.preventDefault();
    if (t && t.closest('button, a, [role="button"], li.click, canvas')) t.click?.(); // the swallowed tap still counts as a tap
  }
  lastTouchEnd = now;
}, { passive: false });
document.addEventListener('dblclick', (e) => e.preventDefault(), { passive: false });
void initI18n().finally(() => void start());
