// Bestiary / map / achievements / profile tabs.
import { api, API_BASE } from '../api.ts';
import { getAccessToken } from '../auth.ts';
import { G } from '../game/game.ts';
import { busy, fmtTime, h, mount, toast } from '../ui/dom.ts';
import { STAT_LABELS } from './character.ts';
import { drawSpritePreview } from '../game/sprites.ts';

// ---------------- bestiary: discovered species only ----------------
export async function renderBestiary(el: HTMLElement) {
  const r = await api<{ items: { species_id: string; display_name: string; category: string; category_id: string; rarity_tier: string; asset_set_id: string }[] }>('GET', '/bestiary');
  const q = h('input', { placeholder: '発見済み種族を検索' });
  const cat = h('select', null, h('option', { value: '' }, 'すべての分類'), [...new Map(r.items.map((i) => [i.category_id, i.category])).entries()].map(([id, n]) => h('option', { value: id }, n)));
  const list = h('ul', { class: 'list' });
  const detail = h('div', { class: 'panel' }, h('p', { class: 'muted' }, '種族を選ぶと詳細を表示します'));
  const show = async (id: string) => {
    mount(detail, h('p', { class: 'muted' }, '読み込み中'));
    const d = await api<any>('GET', `/bestiary/${encodeURIComponent(id)}?character_id=${G!.characterId}`);
    const cv = h('canvas', { width: 64, height: 64, style: 'width:64px;height:64px;image-rendering:pixelated;background:#111317;border:1px solid var(--line)' });
    const parts = String(d.asset_set_id ?? 'proc:blob').split(':');
    drawSpritePreview(cv, parts[0] === 'proc' ? parts[1] ?? 'blob' : 'blob', parts[2] ?? '#888');
    mount(detail,
      h('div', { class: 'row' }, cv, h('div', null, h('h3', { style: 'margin:0' }, d.display_name), h('div', { class: 'muted' }, `${d.category} / ${d.rarity_tier} / 存在数 ${d.existence_rank}`))),
      h('p', null, d.description),
      h('div', { class: 'kv' },
        h('span', null, '主属性'), h('span', null, d.primary_attribute),
        h('span', null, '副属性'), h('span', null, (d.secondary_attributes ?? []).join('、') || 'なし'),
        h('span', null, '弱点'), h('span', null, (d.weaknesses ?? []).join('、') || 'なし'),
        h('span', null, '耐性'), h('span', null, Object.entries(d.resistances ?? {}).map(([k, v]) => `${k} ${v}`).join('、') || 'なし'),
        h('span', null, '移動'), h('span', null, (d.movement_traits ?? []).join('、')),
        h('span', null, '体格'), h('span', null, String(d.body_size)),
        h('span', null, '討伐数'), h('span', null, String(d.defeat_count ?? 0))),
      h('h3', { style: 'margin-top:0.8em' }, '基礎能力 / 成長'),
      h('table', null, h('thead', null, h('tr', null, h('th', null, ''), STAT_LABELS.map(([, n]) => h('th', { class: 'num' }, n)))),
        h('tbody', null, h('tr', null, h('th', null, '基礎'), STAT_LABELS.map(([k]) => h('td', { class: 'num' }, String(d.base_stats?.[k] ?? '')))),
          h('tr', null, h('th', null, '成長'), STAT_LABELS.map(([k]) => h('td', { class: 'num' }, String(d.growth_profile?.[k] ?? '')))))),
      h('h3', { style: 'margin-top:0.8em' }, 'スキル'), h('p', null, (d.skills ?? []).map((s: any) => s.display_name).join('、') || 'なし'),
      h('h3', null, 'ドロップ'), h('p', null, (d.drops ?? []).map((x: any) => x.display_name).join('、') || 'なし'),
      h('h3', null, '生息地'), h('p', null, (d.habitats ?? []).map((x: any) => x.name).join('、') || '不明'),
      h('h3', null, '進化経路（発見済み）'),
      h('p', null, [...(d.evolves_from_known ?? []).map((e: any) => `${e.from_name} → ${d.display_name}`), ...(d.evolutions_known ?? []).map((e: any) => `${d.display_name} → ${e.to_name}`)].join(' / ') || 'なし'));
  };
  const draw = () => {
    const items = r.items.filter((i) => (!q.value || i.display_name.includes(q.value)) && (!cat.value || i.category_id === cat.value));
    mount(list, items.map((i) => h('li', { class: 'click', on: { click: () => void show(i.species_id) } }, h('span', { class: 'grow' }, i.display_name), h('span', { class: 'muted' }, i.category), h('span', null, i.rarity_tier))));
  };
  q.oninput = draw; cat.onchange = draw;
  draw();
  mount(el, h('p', { class: 'muted' }, `発見済み ${r.items.length}種`), h('div', { class: 'cols' }, h('div', null, h('div', { class: 'row' }, q, cat), list), detail));
}

// ---------------- map ----------------
export async function renderMap(el: HTMLElement) {
  const g = G!;
  const cv = h('canvas', { style: 'width:100%;height:60vh;image-rendering:pixelated;background:#000;border:1px solid var(--line);object-fit:contain' });
  const info = h('div');
  mount(el, h('div', { class: 'cols' }, h('div', null, h('h3', null, g.region?.dungeon ? `${g.region.dungeon.name} ${g.region.dungeon.floor}階` : g.region?.name ?? ''), cv,
    h('p', { class: 'muted' }, '探索済みの地形だけを表示します。未探索の場所は黒く表示されます。')), info));
  requestAnimationFrame(() => g.renderer.drawFullMap(cv, g.snap ? { x: g.snap.you.x, y: g.snap.you.y } : null));
  const ds = await api<{ items: { dungeon_id: string; name: string; region_name: string; floor_count: number; highest_floor: number; death_item_loss_percent: number }[] }>('GET', `/dungeons?character_id=${g.characterId}`);
  mount(info, h('h3', null, '発見済みダンジョン'),
    ds.items.length ? h('table', null, h('thead', null, h('tr', null, h('th', null, '名前'), h('th', null, '地域'), h('th', { class: 'num' }, '最高到達'), h('th', { class: 'num' }, '死亡時損失'))),
      h('tbody', null, ds.items.map((d) => h('tr', null, h('td', null, d.name), h('td', null, d.region_name), h('td', { class: 'num' }, `${d.highest_floor} / ${d.floor_count}階`), h('td', { class: 'num' }, `${d.death_item_loss_percent}%`))))) : h('p', { class: 'muted' }, 'まだダンジョンを発見していません。'),
    h('h3', { style: 'margin-top:1em' }, '時間・天候'),
    h('p', null, `${({ dawn: '明け方', day: '昼', evening: '夕方', night: '夜' } as Record<string, string>)[g.renderer.period] ?? g.renderer.period}${g.renderer.weather ? ` / ${g.renderer.weather}` : ''}`));
}

// ---------------- achievements & titles ----------------
export async function renderAchievements(el: HTMLElement) {
  const g = G!;
  const r = await api<any>('GET', `/characters/${g.characterId}/achievements`);
  const rec = r.records ?? {};
  mount(el, h('div', { class: 'cols' },
    h('div', null,
      h('h3', null, `達成済み (${r.achieved.length})`),
      r.achieved.length ? h('ul', { class: 'list' }, r.achieved.map((a: any) => h('li', { style: 'display:block' }, h('div', null, a.display_name), h('div', { class: 'muted', style: 'font-size:0.85em' }, `${a.description} / ${fmtTime(a.achieved_at)}`), rewardLine(a.rewards)))) : h('p', { class: 'muted' }, 'まだありません'),
      h('h3', { style: 'margin-top:1em' }, '未達成'),
      h('ul', { class: 'list' }, r.open.map((a: any) => h('li', { style: 'display:block' }, h('div', null, a.display_name), h('div', { class: 'muted', style: 'font-size:0.85em' }, a.description), rewardLine(a.rewards)))),
      h('p', { class: 'muted' }, '隠し実績は達成するまで表示されません。報酬は称号とプロフィール装飾のみです。')),
    h('div', null,
      h('h3', null, '記録'),
      h('div', { class: 'kv' },
        h('span', null, '討伐数'), h('span', null, String(rec.total_defeats ?? 0)),
        h('span', null, 'ボス討伐'), h('span', null, String(rec.boss_defeats ?? 0)),
        h('span', null, '進化回数'), h('span', null, String(rec.evolutions ?? 0)),
        h('span', null, '死亡回数'), h('span', null, String(rec.deaths ?? 0)),
        h('span', null, '合成回数'), h('span', null, String(rec.synthesis ?? 0)),
        h('span', null, 'パリィ'), h('span', null, String(rec.parries ?? 0)),
        h('span', null, '決闘'), h('span', null, `${rec.duel_wins ?? 0}勝 ${rec.duel_losses ?? 0}敗`)))));
}

function rewardLine(rw: { titles: string[]; decorations: string[] }) {
  const parts = [...rw.titles.map((t) => `称号「${t}」`), ...rw.decorations.map((d) => `装飾「${d}」`)];
  return parts.length ? h('div', { style: 'font-size:0.85em' }, `報酬: ${parts.join('、')}`) : null;
}

// ---------------- profile ----------------
export async function renderProfile(el: HTMLElement) {
  const g = G!;
  const me = await api<any>('GET', '/account/me');
  const [ach, prof] = await Promise.all([api<any>('GET', `/characters/${g.characterId}/achievements`), api<any>('GET', `/profiles/${me.user_id}`)]);
  const main = h('select', { 'data-editing': '1' }, h('option', { value: '' }, 'なし'), ach.titles.map((t: any) => h('option', { value: t.title_id, selected: t.title_id === ach.main_title_id }, t.display_name)));
  const subs = h('div', null, ach.titles.map((t: any) => h('label', { class: 'row', style: 'color:var(--text)' }, h('input', { type: 'checkbox', value: t.title_id, checked: ach.sub_title_ids.includes(t.title_id), style: 'width:auto;min-height:0' }), t.display_name)));
  const saveTitles = h('button', { class: 'primary' }, '称号を保存');
  saveTitles.onclick = busy(saveTitles, async () => {
    const sub = [...subs.querySelectorAll<HTMLInputElement>('input:checked')].map((i) => i.value).filter((v) => v !== main.value);
    await api('PUT', '/profile/titles', { main_title_id: main.value || null, sub_title_ids: sub });
    toast('称号を更新しました');
  });
  const slots: ['frame' | 'background' | 'nameplate', string][] = [['frame', 'フレーム'], ['background', '背景'], ['nameplate', 'ネームプレート']];
  const decoSel = slots.map(([slot, n]) => {
    const s = h('select', { 'data-editing': '1' }, h('option', { value: '' }, 'なし'), ach.decorations.filter((d: any) => d.slot === slot).map((d: any) => h('option', { value: d.decoration_id, selected: ach.equipped_decorations?.[slot] === d.decoration_id }, d.display_name)));
    return { slot, n, s };
  });
  const saveDeco = h('button', { class: 'primary' }, '装飾を保存');
  saveDeco.onclick = busy(saveDeco, async () => {
    await api('PUT', '/profile/decorations', { decorations: Object.fromEntries(decoSel.map((d) => [d.slot, d.s.value || null])) });
    toast('装飾を更新しました');
  });
  const file = h('input', { type: 'file', accept: 'image/png,image/jpeg,image/webp' });
  const upload = h('button', null, '画像をアップロード');
  upload.onclick = busy(upload, async () => {
    const f = file.files?.[0];
    if (!f) { toast('画像を選んでください', 'warn'); return; }
    await api('POST', '/profile/image', undefined, { raw: f, contentType: f.type || 'application/octet-stream' });
    toast('アップロードしました。管理者の確認後に公開されます');
    await renderProfile(el);
  });
  const del = h('button', { class: 'danger', disabled: me.profile_image_status === 'none' }, '画像を削除');
  del.onclick = busy(del, async () => { await api('DELETE', '/profile/image'); toast('画像を削除しました'); await renderProfile(el); });
  const img = h('img', { alt: 'プロフィール画像', style: 'width:96px;height:96px;object-fit:cover;border:1px solid var(--line);border-radius:6px;background:#111317' });
  if (prof.has_image) {
    const t = await getAccessToken();
    const res = await fetch(`${API_BASE}/api/v1/profiles/${me.user_id}/image`, { headers: { authorization: `Bearer ${t}` } });
    if (res.ok) img.src = URL.createObjectURL(await res.blob());
  }
  const imgStatus = ({ none: '未設定（標準画像）', pending: '確認待ち（本人のみ表示）', approved: '公開中', rejected: '削除されました（標準画像）' } as Record<string, string>)[me.profile_image_status] ?? '';
  mount(el, h('div', { class: 'cols' },
    h('div', null,
      h('div', { class: 'row' }, img, h('div', null, h('h2', { style: 'margin:0' }, prof.name), h('div', { class: 'muted' }, `${prof.species_name ?? ''} Lv.${prof.level ?? ''}`), prof.main_title ? h('div', null, prof.main_title) : null)),
      h('p', { class: 'muted' }, `画像: ${imgStatus}`), file, h('div', { class: 'row', style: 'margin-top:0.5em' }, upload, del),
      h('h3', { style: 'margin-top:1em' }, '進化履歴'),
      h('ul', { class: 'list' }, prof.evolution_history.map((e: any) => h('li', null, h('span', { class: 'grow' }, e.species_name ?? ''), h('span', { class: 'muted' }, ({ start: '開始', evolve: '進化', grade_down: 'グレードダウン', death: '新しい個体', revive: '復活' } as Record<string, string>)[e.kind] ?? e.kind), h('span', { class: 'muted' }, fmtTime(e.at))))),
      h('p', null, `討伐数 ${prof.defeat_total} / 実績 ${prof.achievements.length}`)),
    h('div', null,
      h('h3', null, '称号'), h('label', null, 'メイン称号'), main, h('label', null, 'サブ称号（最大3）'), subs, h('div', { class: 'row', style: 'margin-top:0.5em' }, saveTitles),
      h('h3', { style: 'margin-top:1em' }, '装飾'), decoSel.map((d) => [h('label', null, d.n), d.s]), h('div', { class: 'row', style: 'margin-top:0.5em' }, saveDeco))));
}
