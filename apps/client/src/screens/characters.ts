// Character select / create (§4, §48): name + body color only; start species is fixed and shown.
import { api, commandId } from '../api.ts';
import { signOut } from '../auth.ts';
import { app, enterGame } from '../main.ts';
import { settings, saveSettings } from '../settings.ts';
import { busy, fmtTime, h, mount } from '../ui/dom.ts';
import { drawSpritePreview } from '../game/sprites.ts';
import { shapeFromAsset } from '@monster/shared';

interface CharItem { character_id: string; name: string; color_id: string; species_name: string | null; level: number; life_state: string; region_name: string | null; updated_at: string }

export async function showCharacterSelect() {
  const panel = h('div', { class: 'panel' }, h('p', { class: 'muted' }, '読み込み中'));
  mount(app.root, h('div', { class: 'screen' }, panel));
  let items: CharItem[] = [];
  try {
    items = (await api<{ items: CharItem[] }>('GET', '/characters?limit=50')).items;
  } catch (e) {
    mount(panel, h('p', { class: 'error' }, e instanceof Error ? e.message : String(e)), h('button', { on: { click: () => void showCharacterSelect() } }, '再試行'));
    return;
  }
  if (items.length === 0) return showCreate(false);
  const colorOf = (id: string) => app.boot!.body_colors.find((c) => c.color_id === id)?.hex ?? '#888';
  mount(panel,
    h('div', { class: 'row' }, h('h2', { class: 'grow', style: 'margin:0' }, 'キャラクター選択'),
      h('button', { class: 'small', on: { click: async () => { await signOut(); location.reload(); } } }, 'ログアウト')),
    app.boot!.read_only ? h('p', { class: 'error' }, app.boot!.read_only_message || '現在は閲覧のみ利用できます。ゲームの開始・進行はできません。') : null,
    h('ul', { class: 'list', style: 'margin-top:0.8em' }, items.map((c) => {
      const btn = h('button', { class: 'primary', disabled: !!app.boot!.read_only }, '開始');
      btn.onclick = busy(btn, async () => { settings.lastCharacterId = c.character_id; saveSettings(); await enterGame(c.character_id); });
      return h('li', { class: c.character_id === settings.lastCharacterId ? 'sel' : '' },
        h('span', { class: 'swatch', style: `background:${colorOf(c.color_id)}` }),
        h('div', { class: 'grow' }, h('div', null, `${c.name}  Lv.${c.level}`),
          h('div', { class: 'muted', style: 'font-size:0.85em' }, `${c.species_name ?? ''} / ${c.region_name ?? ''} / ${c.life_state === 'dead' ? '死亡中' : '活動可能'} / ${fmtTime(c.updated_at)}`)),
        btn);
    })),
    h('div', { class: 'row', style: 'margin-top:1em' }, h('button', { on: { click: () => showCreate(true) } }, '新しいキャラクターを作成')));
}

export function showCreate(canBack: boolean) {
  const boot = app.boot!;
  let color = boot.body_colors[0]?.color_id ?? '';
  const name = h('input', { maxlength: 16, placeholder: '1〜16文字', autocomplete: 'off' });
  const err = h('p', { class: 'error' });
  const preview = h('canvas', { width: 96, height: 96, style: 'width:96px;height:96px;image-rendering:pixelated;background:#111317;border:1px solid var(--line);border-radius:6px' });
  const startShape = shapeFromAsset(String((boot as { start_species_asset_set_id?: string }).start_species_asset_set_id ?? 'proc:blob')).shape;
  const redraw = () => drawSpritePreview(preview, startShape, boot.body_colors.find((c) => c.color_id === color)?.hex ?? '#888');
  const swatches = h('div', { class: 'row' });
  const renderSwatches = () => mount(swatches, boot.body_colors.map((c) => h('button', {
    class: `swatch${c.color_id === color ? ' on' : ''}`, title: c.display_name, 'aria-label': c.display_name,
    style: `background:${c.hex};min-height:0;padding:0;width:36px;height:36px`, on: { click: () => { color = c.color_id; renderSwatches(); redraw(); } },
  })));
  renderSwatches();
  const create = h('button', { class: 'primary' }, '作成する');
  const cid = commandId(); // stable for this form: re-sending never creates duplicates
  create.onclick = busy(create, async () => {
    err.textContent = '';
    try {
      const r = await api<{ character: { id: string } }>('POST', '/characters', { name: name.value.trim(), color_id: color, command_id: cid });
      settings.lastCharacterId = r.character.id;
      saveSettings();
      await enterGame(r.character.id);
    } catch (e) { err.textContent = e instanceof Error ? e.message : String(e); }
  });
  const panel = h('div', { class: 'panel' },
    h('h2', null, 'キャラクター作成'),
    h('div', { class: 'row', style: 'align-items:flex-start;gap:1em' }, preview,
      h('div', { class: 'grow' }, h('div', { class: 'kv' }, h('span', null, '初期種族'), h('span', null, '原始生命体（全員共通）')),
        h('p', { class: 'muted' }, '選べるのは名前と体色のみです。体色は見た目だけで能力には影響しません。'))),
    h('label', null, '名前'), name,
    h('label', null, '体色'), swatches, err,
    h('div', { class: 'row', style: 'margin-top:1em' }, canBack ? h('button', { on: { click: () => void showCharacterSelect() } }, '戻る') : null, create));
  mount(app.root, h('div', { class: 'screen' }, panel));
  redraw();
}
