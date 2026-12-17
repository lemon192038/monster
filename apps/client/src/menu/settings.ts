// Settings: 4 volume channels, HUD (size/visibility), controls size, display; account linking, character switch,
// data export, account deletion.
import { openHelp } from '../ui/help.ts';
import { api } from '../api.ts';
import { signOut } from '../auth.ts';
import { app } from '../main.ts';
import { settings, saveSettings } from '../settings.ts';
import { busy, confirmDialog, h, mount } from '../ui/dom.ts';
import { audio } from '../game/audio.ts';
import { exitGame } from '../game/game.ts';
import { linkPanel } from '../screens/title.ts';

function slider(label: string, value: number, min: number, max: number, step: number, onInput: (v: number) => void) {
  const out = h('span', { class: 'muted' }, String(value));
  const input = h('input', { type: 'range', min, max, step, value: String(value), style: 'min-height:32px' });
  input.oninput = () => { out.textContent = input.value; onInput(Number(input.value)); };
  return h('div', null, h('label', { class: 'row' }, h('span', { class: 'grow' }, label), out), input);
}

function toggle(label: string, value: boolean, onChange: (v: boolean) => void) {
  const cb = h('input', { type: 'checkbox', checked: value, style: 'width:auto;min-height:0' });
  cb.onchange = () => onChange(cb.checked);
  return h('label', { class: 'row', style: 'color:var(--text)' }, cb, label);
}

/** Language: the page reloads so every screen is rebuilt in the chosen language. */
function langSelect() {
  const sel = h('select', { 'data-notr': '', 'aria-label': '言語' },
    h('option', { value: 'ja' }, '日本語'), h('option', { value: 'en' }, 'English')) as HTMLSelectElement;
  sel.value = settings.lang;
  sel.onchange = () => { settings.lang = sel.value === 'en' ? 'en' : 'ja'; saveSettings(); location.reload(); };
  return h('label', { class: 'row' }, h('span', null, '表示言語'), sel);
}

export function renderSettings(el: HTMLElement) {
  const vol = settings.volume;
  const exportBtn = h('button', null, 'データをダウンロード');
  exportBtn.onclick = busy(exportBtn, async () => {
    const data = await api('GET', '/account/export');
    const a = h('a', { href: URL.createObjectURL(new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' })), download: 'account-export.json' });
    a.click();
  });
  const delBtn = h('button', { class: 'danger' }, 'アカウントを削除');
  delBtn.onclick = busy(delBtn, async () => {
    const input = h('input', { placeholder: 'DELETE と入力' });
    if (!(await confirmDialog('アカウント削除', h('div', null, h('p', null, 'すべてのキャラクター・図鑑・フレンドを含むアカウントを完全に削除します。元に戻せません。'), input), '削除する'))) return;
    await api('DELETE', '/account', { confirm: input.value });
    await signOut();
    location.reload();
  });
  const linkWrap = h('div');
  mount(linkWrap, linkPanel(() => renderSettings(el)));
  mount(el, h('div', { class: 'cols' },
    h('div', null,
      h('h3', null, '音量'),
      slider('BGM', vol.bgm, 0, 1, 0.05, (v) => { vol.bgm = v; saveSettings(); }),
      slider('効果音', vol.sfx, 0, 1, 0.05, (v) => { vol.sfx = v; saveSettings(); audio.sfx('hit'); }),
      slider('環境音', vol.ambient, 0, 1, 0.05, (v) => { vol.ambient = v; saveSettings(); }),
      slider('UI音', vol.ui, 0, 1, 0.05, (v) => { vol.ui = v; saveSettings(); audio.ui(); }),
      h('h3', { style: 'margin-top:1em' }, '言語'),
      langSelect(),
      h('h3', { style: 'margin-top:1em' }, 'HUD・操作・表示'),
      slider('HUDの大きさ', settings.hudScale, 0.7, 1.6, 0.1, (v) => { settings.hudScale = v; saveSettings(); }),
      slider('操作ボタンの大きさ', settings.controlScale, 0.7, 1.5, 0.1, (v) => { settings.controlScale = v; saveSettings(); }),
      slider('文字の大きさ', settings.uiScale, 0.8, 1.4, 0.1, (v) => { settings.uiScale = v; saveSettings(); }),
      toggle('HP/MP/レベル表示', settings.showHud, (v) => { settings.showHud = v; saveSettings(); }),
      toggle('ミニマップ', settings.showMinimap, (v) => { settings.showMinimap = v; saveSettings(); }),
      toggle('チャット欄', settings.showChat, (v) => { settings.showChat = v; saveSettings(); }),
      toggle('近くのプレイヤー名', settings.showNames, (v) => { settings.showNames = v; saveSettings(); }),
      h('button', { on: { click: () => void openHelp() } }, '操作説明・用語集')),
    h('div', null,
      h('h3', null, 'アカウント'),
      h('p', { class: 'muted' }, app.me?.is_guest ? 'ゲストで遊んでいます。' : 'アカウント連携済みです。'),
      linkWrap,
      h('div', { class: 'row', style: 'margin-top:1em' },
        h('button', { on: { click: () => exitGame() } }, 'キャラクター選択へ'),
        h('button', { on: { click: async () => { if (await confirmDialog('ログアウト', h('p', null, app.me?.is_guest ? 'ゲストのままログアウトすると、このデータには戻れなくなります。先にアカウント連携を行ってください。' : 'ログアウトします。'), 'ログアウト')) { await signOut(); location.reload(); } } } }, 'ログアウト')),
      h('h3', { style: 'margin-top:1em' }, 'データ'),
      h('div', { class: 'row' }, exportBtn, delBtn),
      h('p', { class: 'muted' }, `クライアント版 1.0.0 / コンテンツ版 ${app.boot?.content_revision ?? ''}`))));
}
