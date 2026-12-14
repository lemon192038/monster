// Bestiary / map / achievements / profile tabs.
import { api, API_BASE } from '../api.ts';
import { getAccessToken } from '../auth.ts';
import { G } from '../game/game.ts';
import { busy, fmtTime, h, mount, toast } from '../ui/dom.ts';
import { STAT_LABELS } from './character.ts';
import { drawSpritePreview } from '../game/sprites.ts';
import { findRoute, ELEMENT_LABELS, MOVEMENT_LABELS, EXISTENCE_RANK_LABELS, type Atlas, type AtlasNode } from '@monster/shared';
const lbl = (m: Record<string, string>, k: string) => m[k] ?? k;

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
      h('div', { class: 'row' }, cv, h('div', null, h('h3', { style: 'margin:0' }, d.display_name), h('div', { class: 'muted' }, `${d.category} / ${d.rarity_tier} / 存在格 ${lbl(EXISTENCE_RANK_LABELS, d.existence_rank)}`))),
      h('p', null, d.description),
      h('div', { class: 'kv' },
        h('span', null, '主属性'), h('span', null, lbl(ELEMENT_LABELS, d.primary_attribute)),
        h('span', null, '副属性'), h('span', null, (d.secondary_attributes ?? []).map((x: string) => lbl(ELEMENT_LABELS, x)).join('、') || 'なし'),
        h('span', null, '弱点'), h('span', null, (d.weaknesses ?? []).map((x: string) => lbl(ELEMENT_LABELS, x)).join('、') || 'なし'),
        h('span', null, '耐性'), h('span', null, Object.entries(d.resistances ?? {}).map(([k, v]) => `${lbl(ELEMENT_LABELS, k)} ${v}`).join('、') || 'なし'),
        h('span', null, '移動'), h('span', null, (d.movement_traits ?? []).map((x: string) => lbl(MOVEMENT_LABELS, x)).join('、')),
        h('span', null, '体格'), h('span', null, String(d.body_size)),
        h('span', null, '討伐数'), h('span', null, String(d.defeat_count ?? 0))),
      h('h3', { style: 'margin-top:0.8em' }, '基礎能力 / 成長'),
      h('table', null, h('thead', null, h('tr', null, h('th', null, ''), STAT_LABELS.map(([, n]) => h('th', { class: 'num' }, n)))),
        h('tbody', null, h('tr', null, h('th', null, '基礎'), STAT_LABELS.map(([k]) => h('td', { class: 'num' }, String(d.base_stats?.[k] ?? '')))),
          h('tr', null, h('th', null, '成長'), STAT_LABELS.map(([k]) => h('td', { class: 'num' }, String(d.growth_profile?.[k] ?? '')))))),
      h('h3', { style: 'margin-top:0.8em' }, 'スキル'), h('p', null, (d.skills ?? []).map((s: any) => s.display_name).join('、') || 'なし'),
      h('h3', null, '出現場所'),
      (d.encounters ?? []).some((e: any) => e.places.length)
        ? h('table', { id: 'bestiary-places' }, h('thead', null, h('tr', null, h('th', null, '敵'), h('th', null, '区分'), h('th', { class: 'num' }, 'レベル'), h('th', null, '場所'), h('th', null, '条件'))),
          h('tbody', null, (d.encounters ?? []).flatMap((e: any) => e.places.map((p: any) => h('tr', null,
            h('td', null, e.name), h('td', null, e.class), h('td', { class: 'num' }, e.level_min === e.level_max ? `${e.level_min}` : `${e.level_min}〜${e.level_max}`),
            h('td', null, p.kind === 'dungeon' ? `${p.name}（ダンジョン）` : p.name), h('td', null, p.note))))))
        : h('p', null, (d.habitats ?? []).map((x: any) => x.name).join('、') || '野生では出現しません'),
      h('h3', { style: 'margin-top:0.8em' }, 'ドロップ'),
      (d.drops ?? []).length
        ? h('table', { id: 'bestiary-drops' }, h('thead', null, h('tr', null, h('th', null, 'アイテム'), h('th', null, '種類'), h('th', { class: 'num' }, '確率'), h('th', { class: 'num' }, '個数'), h('th', null, '落とす敵'))),
          h('tbody', null, (d.drops ?? []).map((x: any) => h('tr', null,
            h('td', null, x.display_name), h('td', null, x.note ? `${x.type}（${x.note}）` : x.type), h('td', { class: 'num' }, `${x.chance_percent}%`),
            h('td', { class: 'num' }, x.min === x.max ? `${x.min}` : `${x.min}〜${x.max}`), h('td', null, x.enemy_name)))))
        : h('p', null, 'なし'),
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
  const local = h('div');
  const world = h('div');
  const bLocal = h('button', { class: 'on' }, '現在地');
  const bWorld = h('button', null, '全体マップ');
  let worldDone = false;
  const pick = (w: boolean) => {
    bLocal.classList.toggle('on', !w); bWorld.classList.toggle('on', w);
    local.style.display = w ? 'none' : ''; world.style.display = w ? '' : 'none';
    if (w && !worldDone) { worldDone = true; void renderAtlas(world).catch((e) => { worldDone = false; mount(world, h('p', { class: 'muted' }, String((e as Error).message ?? e))); }); }
  };
  bLocal.onclick = () => pick(false); bWorld.onclick = () => pick(true);
  world.style.display = 'none';
  mount(el, h('div', { class: 'tabs', id: 'map-tabs', style: 'margin-bottom:0.6em' }, bLocal, bWorld), local, world);
  await renderLocalMap(local);
}

// ---------------- world map: visited regions and known routes ----------------
async function renderAtlas(el: HTMLElement) {
  const g = G!;
  const a = await api<Atlas>('GET', `/world/atlas?character_id=${g.characterId}`);
  if (!a.nodes.length) { mount(el, h('p', { class: 'muted' }, '訪れた地域がまだありません。')); return; }
  const byId = new Map<string, AtlasNode>(a.nodes.map((n) => [n.region_id, n]));
  const name = (id: string) => byId.get(id)?.name ?? '';
  let from = a.current ?? a.nodes[0]!.region_id;
  let to = from;
  const opts = (sel: string) => [...a.nodes].sort((x, y) => x.name.localeCompare(y.name, 'ja')).map((n) => h('option', { value: n.region_id, selected: n.region_id === sel }, n.region_id === a.current ? `${n.name}（現在地）` : n.name));
  const selFrom = h('select', { 'aria-label': '出発地' }, opts(from));
  const selTo = h('select', { 'aria-label': '目的地' }, opts(to));
  const cv = h('canvas', { id: 'atlas', style: 'width:100%;height:56vh;background:#0f1114;border:1px solid var(--line);touch-action:none' });
  const route = h('div', { id: 'atlas-route' });
  const minX = Math.min(...a.nodes.map((n) => n.gx)), maxX = Math.max(...a.nodes.map((n) => n.gx));
  const minY = Math.min(...a.nodes.map((n) => n.gy)), maxY = Math.max(...a.nodes.map((n) => n.gy));
  let place: (n: AtlasNode) => { x: number; y: number } = () => ({ x: 0, y: 0 });
  let boxW = 0, boxH = 0;

  const draw = () => {
    const path = findRoute(a, from, to);
    const onPath = new Set<string>(); const pathEdges = new Set<string>();
    if (path) { onPath.add(from); for (const e of path) { onPath.add(e.to); pathEdges.add(`${e.from}>${e.to}`); pathEdges.add(`${e.to}>${e.from}`); } }
    const dpr = window.devicePixelRatio || 1;
    const W = cv.clientWidth, H = cv.clientHeight;
    if (!W || !H) return;
    cv.width = Math.round(W * dpr); cv.height = Math.round(H * dpr);
    const c = cv.getContext('2d')!;
    c.setTransform(dpr, 0, 0, dpr, 0, 0);
    c.clearRect(0, 0, W, H);
    const cols = maxX - minX + 1, rows = maxY - minY + 1;
    // boxes always fit inside the canvas: spacing is measured between box centres
    boxW = Math.min(150, (W - 8) / cols * 0.94); boxH = Math.min(34, (H - 8) / rows * 0.7);
    const sx = cols > 1 ? (W - 8 - boxW) / (cols - 1) : 0, sy = rows > 1 ? (H - 8 - boxH) / (rows - 1) : 0;
    const ox = cols > 1 ? 4 + boxW / 2 : W / 2, oy = rows > 1 ? 4 + boxH / 2 : H / 2;
    place = (n) => ({ x: ox + (n.gx - minX) * sx, y: oy + (n.gy - minY) * sy });
    // routes
    const drawn = new Set<string>();
    for (const e of a.edges) {
      const k = e.from < e.to ? `${e.from}|${e.to}` : `${e.to}|${e.from}`;
      if (drawn.has(k)) continue; drawn.add(k);
      const back = a.edges.find((x) => x.from === e.to && x.to === e.from);
      const p = place(byId.get(e.from)!), q = place(byId.get(e.to)!);
      const hl = pathEdges.has(`${e.from}>${e.to}`);
      c.strokeStyle = hl ? '#6aa7d8' : '#4a505c'; c.lineWidth = hl ? 4 : 2;
      c.setLineDash(e.hint || back?.hint ? [6, 5] : []);
      c.beginPath(); c.moveTo(p.x, p.y); c.lineTo(q.x, q.y); c.stroke();
    }
    c.setLineDash([]);
    // regions
    c.font = `${Math.max(10, Math.min(15, boxH * 0.42, boxW / 7))}px sans-serif`; c.textAlign = 'center'; c.textBaseline = 'middle';
    for (const n of a.nodes) {
      const p = place(n);
      const isCur = n.region_id === a.current, isTo = n.region_id === to && to !== from, isFrom = n.region_id === from;
      c.fillStyle = onPath.has(n.region_id) ? '#22303d' : '#1d2026';
      c.fillRect(p.x - boxW / 2, p.y - boxH / 2, boxW, boxH);
      c.strokeStyle = isTo ? '#d8b25a' : isFrom ? '#6aa7d8' : '#343944'; c.lineWidth = isTo || isFrom ? 2.5 : 1;
      c.strokeRect(p.x - boxW / 2, p.y - boxH / 2, boxW, boxH);
      c.fillStyle = '#e6e8ec';
      c.fillText(isCur ? `${n.name}（現在地）` : n.name, p.x, p.y, boxW - 6);
    }
    // route list
    if (from === to) { mount(route, h('p', { class: 'muted' }, '地図の地域をタップするか、目的地を選ぶと経路を表示します。')); return; }
    if (!path) { mount(route, h('p', null, `${name(from)}から${name(to)}への経路は、まだ分かっていません。`), h('p', { class: 'muted' }, '訪れた地域どうしのつながりだけを表示しています。')); return; }
    const via = path.slice(0, -1).map((e) => name(e.to));
    mount(route,
      h('div', { class: 'kv' },
        h('span', null, '経路'), h('span', null, [name(from), ...path.map((e) => name(e.to))].join(' → ')),
        h('span', null, '経由地'), h('span', null, via.length ? via.join('、') : 'なし（直接行けます）'),
        h('span', null, '移動回数'), h('span', null, `${path.length}回`)),
      h('ol', { class: 'list', style: 'margin-top:0.6em' }, path.map((e) => h('li', { style: 'display:block' },
        h('div', null, `${name(e.from)} → ${name(e.to)}`),
        e.hint ? h('div', { class: 'muted', style: 'font-size:0.85em' }, `通行条件: ${e.hint}`) : null))));
  };
  const hit = (ev: PointerEvent) => {
    const r = cv.getBoundingClientRect();
    const x = ev.clientX - r.left, y = ev.clientY - r.top;
    const n = a.nodes.find((m) => { const p = place(m); return Math.abs(p.x - x) <= boxW / 2 && Math.abs(p.y - y) <= boxH / 2 + 6; });
    if (!n) return;
    to = n.region_id; selTo.value = to; draw();
  };
  cv.addEventListener('pointerup', hit);
  selFrom.onchange = () => { from = selFrom.value; draw(); };
  selTo.onchange = () => { to = selTo.value; draw(); };
  const unknown = a.nodes.reduce((s, n) => s + n.unknown_exits, 0);
  mount(el, h('div', { class: 'cols', style: 'grid-template-columns:3fr 2fr' },
    h('div', null, cv, h('p', { class: 'muted' }, `訪れた地域 ${a.nodes.length}か所。点線は通行条件のある道です。${unknown ? `まだ先が分からない出口が${unknown}か所あります。` : ''}`)),
    h('div', null,
      h('div', { class: 'kv' }, h('span', null, '出発地'), selFrom, h('span', null, '目的地'), selTo),
      h('h3', { style: 'margin-top:0.8em' }, '経路'), route)));
  requestAnimationFrame(draw);
}

async function renderLocalMap(el: HTMLElement) {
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
