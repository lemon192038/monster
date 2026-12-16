// Status / skills (+learn, equip, synthesis) / evolution / items tabs.
import { api, commandId } from '../api.ts';
import { app } from '../main.ts';
import { G, type SkillInfo } from '../game/game.ts';
import { busy, confirmDialog, h, mount, toast } from '../ui/dom.ts';
import { audio } from '../game/audio.ts';
import { ELEMENT_LABELS } from '@monster/shared';

export const STAT_LABELS: [string, string][] = [['hp', 'HP'], ['mp', 'MP'], ['attack', '攻撃'], ['defense', '防御'], ['magic_attack', '魔法攻撃'], ['magic_defense', '魔法防御'], ['speed', '速度'], ['luck', '運']];

/** Character command with command_id + expected_version; applies the confirmed state from the server. */
export async function charCmd(method: string, path: string, body: Record<string, unknown>) {
  const g = G!;
  const r = await api<{ result: any; character: any; replayed?: boolean }>(method, `/characters/${g.characterId}${path}`, { ...body, expected_version: g.character.version, command_id: commandId() });
  g.character = r.character;
  return r.result;
}

function baseOnly(action: string): string | null {
  const c = G!.character;
  if (c.life_state !== 'alive') return '死亡中は実行できません';
  if (G!.snap ? G!.snap.you.in_combat : c.in_combat) return '戦闘中は実行できません';
  if (!c.at_base && !(G!.snap?.you.at_base)) return `${action}は拠点で行えます`;
  return null;
}

// ---------------- status ----------------
export async function renderStatus(el: HTMLElement) {
  const c = G!.character;
  if (!c) { mount(el, h('p', { class: 'muted' }, '読み込み中')); return; }
  const add: Record<string, number> = {};
  const rows = h('tbody');
  const left = h('span');
  const redraw = () => {
    const used = Object.values(add).reduce((a, b) => a + b, 0);
    left.textContent = `未使用ポイント ${c.unspent_stat_points - used}`;
    mount(rows, STAT_LABELS.map(([k, n]) => {
      const minus = h('button', { class: 'small', disabled: !add[k], on: { click: () => { add[k] = Math.max(0, (add[k] ?? 0) - 1); redraw(); } } }, '−');
      const plus = h('button', { class: 'small', disabled: used >= c.unspent_stat_points, on: { click: () => { add[k] = (add[k] ?? 0) + 1; redraw(); } } }, '+');
      const plus10 = h('button', { class: 'small', disabled: used >= c.unspent_stat_points, on: { click: () => { add[k] = (add[k] ?? 0) + Math.min(10, c.unspent_stat_points - used); redraw(); } } }, '+10');
      return h('tr', null, h('td', null, n), h('td', { class: 'num' }, String(c.base_stats_now?.[k] ?? '')), h('td', { class: 'num' }, String(c.alloc?.[k] ?? 0) + (add[k] ? ` +${add[k]}` : '')),
        h('td', { class: 'num' }, String(c.stats?.[k] ?? '')), h('td', { class: 'num' }, String(Math.round((c.effective_stats?.[k] ?? 0) * 10) / 10)),
        h('td', null, h('div', { class: 'row' }, minus, plus, plus10)));
    }));
  };
  redraw();
  const apply = h('button', { class: 'primary' }, '配分を確定');
  apply.onclick = busy(apply, async () => {
    const allocations = Object.fromEntries(Object.entries(add).filter(([, v]) => v > 0));
    if (!Object.keys(allocations).length) return;
    await charCmd('POST', '/allocate-stats', { allocations });
    toast('能力を配分しました');
    await renderStatus(el);
  });
  const respecHeld = c.inventory?.item_respec ?? 0;
  const respecItems = Object.keys(c.inventory ?? {}).filter((id) => id.includes('respec'));
  const respec = h('button', { disabled: respecItems.length === 0 }, `再配分アイテムを使う (${respecHeld})`);
  respec.onclick = busy(respec, async () => {
    const reason = baseOnly('再配分');
    if (reason) { toast(reason, 'warn'); return; }
    if (!(await confirmDialog('能力の再配分', h('p', null, '配分済みのポイントをすべて未使用に戻します。アイテムを1つ消費します。')))) return;
    await charCmd('POST', '/respec', { item_id: respecItems[0] });
    toast('配分をリセットしました');
    await renderStatus(el);
  });
  const pvp = h('button', null, c.pvp_enabled ? 'PvPをOFFにする' : 'PvPをONにする');
  pvp.onclick = busy(pvp, async () => {
    await charCmd('PATCH', '/pvp', { enabled: !c.pvp_enabled });
    toast(`PvP: ${G!.character.pvp_enabled ? 'ON' : 'OFF'}（全地域共通）`);
    await renderStatus(el);
  });
  const save = h('button', null, 'セーブ');
  save.onclick = () => G!.room.send({ t: 'save' });
  mount(el,
    h('div', { class: 'cols' },
      h('div', null,
        h('h2', null, c.name),
        h('div', { class: 'kv' },
          h('span', null, '種族'), h('span', null, c.species_name ?? ''),
          h('span', null, 'レベル'), h('span', null, `${c.level} / ${app.boot!.rules.max_level}`),
          h('span', null, '経験値'), h('span', null, c.level >= app.boot!.rules.max_level ? '最大' : `${c.experience} / ${c.exp_to_next}`),
          h('span', null, 'スキルポイント'), h('span', null, String(c.unspent_skill_points)),
          h('span', null, '地域'), h('span', null, c.region_name ?? ''),
          h('span', null, 'PvP'), h('span', null, c.pvp_enabled ? 'ON' : 'OFF'),
          h('span', null, '状態'), h('span', null, c.life_state === 'dead' ? '死亡中' : (G?.snap ? G.snap.you.in_combat : c.in_combat) ? '戦闘中' : c.at_base ? '拠点' : '探索中')),
        c.normal_attack ? h('div', { style: 'margin-top:0.8em' },
          h('div', { class: 'kv' },
            h('span', null, '通常攻撃'), h('span', null, c.normal_attack.name),
            h('span', null, '蓄積'), h('span', null, c.normal_attack.builds.length ? c.normal_attack.builds.join('・') : 'なし')),
          h('p', { class: 'muted' }, c.normal_attack.description)) : null,
        h('div', { class: 'row', style: 'margin-top:1em' }, pvp, save),
        h('p', { class: 'muted' }, 'PvPがOFFのプレイヤーは通常PvPの対象になりません。戦闘中は切り替えられません。')),
      h('div', null,
        h('table', null, h('thead', null, h('tr', null, h('th', null, '能力'), h('th', { class: 'num' }, '基礎'), h('th', { class: 'num' }, '配分'), h('th', { class: 'num' }, '現在'), h('th', { class: 'num' }, '補正後'), h('th', null, ''))), rows),
        h('div', { class: 'row', style: 'margin-top:0.8em' }, left, h('span', { class: 'grow' }), respec, apply))));
}

// ---------------- skills ----------------
type Learnable = { unspent_skill_points: number; total: number; offset: number; limit: number; facets?: { systems: string[]; classes: string[]; grades: string[] }; items: (SkillInfo & { sp_cost: number })[] };
const learnFilter = { system: '', class: '', grade: '', q: '', offset: 0 };
export async function renderSkills(el: HTMLElement) {
  const g = G!;
  const c = g.character;
  const [owned, learnable, recipes] = await Promise.all([
    api<{ items: SkillInfo[]; equipped: (string | null)[]; slot_items?: { key: string; name: string; qty: number }[] }>('GET', `/characters/${g.characterId}/skills`),
    api<Learnable>('GET', `/characters/${g.characterId}/skills/learnable?limit=30`),
    api<{ items: { recipe_item_id: string; item_name: string; result_skill_name: string; quantity: number; condition?: string; condition_met?: boolean; ingredients?: { skill_id: string; name: string; owned: boolean }[] }[] }>('GET', `/characters/${g.characterId}/recipes`),
  ]);
  let sub: 'owned' | 'equip' | 'learn' | 'synth' | 'book' = (el.dataset.sub as any) || 'owned';
  const subTabs = h('div', { class: 'tabs' });
  const area = h('div', { style: 'margin-top:0.8em' });
  const showSub = () => {
    el.dataset.sub = sub;
    mount(subTabs, ([['owned', '所持スキル'], ['equip', '装備(4枠)'], ['learn', 'SP習得'], ['synth', '合成'], ['book', 'レシピ一覧']] as const).map(([k, n]) => h('button', { class: sub === k ? 'on' : '', on: { click: () => { sub = k; showSub(); } } }, n)));
    if (sub === 'owned') ownedView();
    else if (sub === 'equip') equipView();
    else if (sub === 'learn') learnView();
    else if (sub === 'book') bookView();
    else synthView();
  };
  const method = (m?: string) => ({ species: '種族固有', sp: 'SP習得', synthesis: '合成', item: 'アイテム', event: 'イベント', achievement: '実績' } as Record<string, string>)[m ?? ''] ?? (m ?? '');

  function ownedView() {
    const q = h('input', { placeholder: '名前で検索' });
    const cat = h('select', null, h('option', { value: '' }, 'すべてのカテゴリ'), [...new Set(owned.items.map((s) => s.category).filter(Boolean))].map((x) => h('option', { value: x! }, x!)));
    const list = h('ul', { class: 'list' });
    const detail = h('div', { class: 'panel' }, h('p', { class: 'muted' }, 'スキルを選ぶと詳細を表示します'));
    const draw = () => mount(list, owned.items.filter((s) => (!q.value || s.display_name.includes(q.value)) && (!cat.value || s.category === cat.value)).map((s) =>
      h('li', { class: 'click', on: { click: () => mount(detail, skillDetail(s)) } }, h('span', { class: 'grow' }, s.display_name), h('span', { class: 'muted' }, method(s.acquired_method)), (s.equipped_slot ?? -1) >= 0 ? h('span', null, `枠${(s.equipped_slot ?? 0) + 1}`) : null)));
    q.oninput = draw; cat.onchange = draw;
    draw();
    mount(area, h('div', { class: 'cols' }, h('div', null, h('div', { class: 'row' }, q, cat), list), detail));
  }

  function skillDetail(s: SkillInfo) {
    return h('div', null, h('h3', null, s.display_name), h('p', null, s.description ?? ''),
      h('div', { class: 'kv' }, h('span', null, '取得方法'), h('span', null, method(s.acquired_method)), h('span', null, '属性'), h('span', null, s.attribute ?? ''),
        h('span', null, '消費MP'), h('span', null, String(s.mp_cost ?? 0)), h('span', null, 'クールダウン'), h('span', null, `${((s.cooldown_ms ?? 0) / 1000).toFixed(1)}秒`),
        h('span', null, '射程'), h('span', null, String(s.range ?? 0)), h('span', null, '詠唱'), h('span', null, `${((s.cast_time_ms ?? 0) / 1000).toFixed(1)}秒`),
        h('span', null, '種別'), h('span', null, s.passive ? 'パッシブ' : 'アクティブ'), h('span', null, '状態'), h('span', null, s.available === false ? '提供終了（使用不可）' : '使用可能')));
  }

  function equipView() {
    const slots: (string | null)[] = [...(c.equipped ?? [null, null, null, null])];
    const wrap = h('div');
    const draw = () => {
      mount(wrap, h('table', null, h('tbody', null, slots.map((sid, i) => {
        const items = owned.slot_items ?? [];
        const sel = h('select', { 'data-editing': '1' }, h('option', { value: '' }, '空き'), owned.items.filter((s) => s.available !== false).map((s) => h('option', { value: s.skill_id, selected: s.skill_id === sid }, s.display_name)),
          items.length ? h('optgroup', { label: 'アイテム' }, items.map((it) => h('option', { value: it.key, selected: it.key === sid }, `${it.name}（所持${it.qty}）`))) : null,
          sid?.startsWith('item:') && !items.some((it) => it.key === sid) ? h('option', { value: sid, selected: true }, 'アイテム（所持0）') : null);
        sel.onchange = () => { slots[i] = sel.value || null; };
        return h('tr', null, h('th', null, `枠${i + 1}`), h('td', null, sel));
      }))));
    };
    draw();
    const save = h('button', { class: 'primary' }, '4枠を保存');
    save.onclick = busy(save, async () => {
      const reason = baseOnly('スキル装備');
      if (reason) { toast(reason, 'warn'); return; }
      await charCmd('PUT', '/skills/equipment', { slots });
      toast('スキル装備を更新しました');
      await renderSkills(el);
    });
    mount(area, wrap, h('p', { class: 'muted' }, '同じスキルを複数の枠に装備できません。回復草・大回復草・魔力の雫などの戦闘中に使える回復アイテムも枠に装備でき、スキルボタンで1個使います。4枠は一括で更新されます。'), save);
  }

  function learnView() {
    const f = learnFilter;
    const opt = (label: string, xs: string[], v: string) => [h('option', { value: '' }, label), ...xs.map((x) => h('option', { value: x, selected: x === v }, x))];
    const sys = h('select', { 'data-editing': '1' }, opt('すべての系統', learnable.facets?.systems ?? [], f.system));
    const cls = h('select', { 'data-editing': '1' }, opt('すべての分類', learnable.facets?.classes ?? [], f.class));
    const grd = h('select', { 'data-editing': '1' }, opt('すべての段階', learnable.facets?.grades ?? [], f.grade));
    const q = h('input', { placeholder: '名前で検索', value: f.q });
    const list = h('ul', { class: 'list' });
    const pager = h('div', { class: 'row' });
    const load = async () => {
      const qs = new URLSearchParams({ system: f.system, class: f.class, grade: f.grade, q: f.q, offset: String(f.offset), limit: '30' });
      const r = await api<Learnable>('GET', `/characters/${g.characterId}/skills/learnable?${qs}`);
      if (!list.isConnected) return;
      mount(list, r.items.length === 0 ? h('li', { class: 'muted' }, '条件に合う習得可能なスキルはありません。') : r.items.map((s) => {
        const b = h('button', { class: 'small', disabled: s.sp_cost > r.unspent_skill_points }, `習得 (SP${s.sp_cost})`);
        b.onclick = busy(b, async () => {
          const reason = baseOnly('スキル習得');
          if (reason) { toast(reason, 'warn'); return; }
          await charCmd('POST', '/skills/learn', { skill_id: s.skill_id });
          toast(`${s.display_name}を習得しました`);
          await renderSkills(el);
        });
        return h('li', null, h('div', { class: 'grow' }, h('div', null, s.display_name, h('span', { class: 'muted' }, ` 消費MP${s.mp_cost ?? 0}・待機${((s.cooldown_ms ?? 0) / 1000).toFixed(0)}秒`)), h('div', { class: 'muted', style: 'font-size:0.85em' }, s.description ?? '')), b);
      }));
      const prev = h('button', { class: 'small', disabled: f.offset === 0 }, '前へ');
      const next = h('button', { class: 'small', disabled: f.offset + r.limit >= r.total }, '次へ');
      prev.onclick = () => { f.offset = Math.max(0, f.offset - 30); void load(); };
      next.onclick = () => { f.offset += 30; void load(); };
      mount(pager, prev, h('span', { class: 'muted' }, r.total ? `${f.offset + 1}〜${Math.min(r.total, f.offset + r.limit)} / ${r.total}件` : '0件'), next);
    };
    const apply = () => { f.system = sys.value; f.class = cls.value; f.grade = grd.value; f.q = q.value; f.offset = 0; void load(); };
    sys.onchange = apply; cls.onchange = apply; grd.onchange = apply;
    let t = 0; q.oninput = () => { clearTimeout(t); t = window.setTimeout(apply, 300); };
    for (const x of [sys, cls, grd, q]) x.setAttribute('style', 'width:auto;flex:1 1 0;min-width:0');
    mount(area, h('p', null, `スキルポイント: ${learnable.unspent_skill_points}`), h('div', { class: 'row', style: 'flex-wrap:nowrap' }, sys, cls, grd, q), list, pager);
    void load();
  }

  function synthView() {
    const picked: string[] = [];
    const recipeSel = h('select', { 'data-editing': '1' }, recipes.items.length ? recipes.items.map((r) => h('option', { value: r.recipe_item_id }, `${r.result_skill_name} (所持${r.quantity})${r.condition && r.condition !== '条件なし' ? `・${r.condition}${r.condition_met ? '' : '（今は不可）'}` : ''}`)) : h('option', { value: '' }, 'レシピを所持していません'));
    const pickList = h('ul', { class: 'list' });
    const status = h('p', { class: 'muted' });
    const need = h('p', null);
    // the selected recipe shows the skills it uses and picks the ones already learned
    const showNeed = () => {
      const rec = recipes.items.find((r) => r.recipe_item_id === recipeSel.value);
      const ings = rec?.ingredients ?? [];
      need.textContent = ings.length ? `使用スキル: ${ings.map((i) => `${i.name}${i.owned ? '' : '（未習得）'}`).join('、')}` : '';
      picked.splice(0, picked.length, ...ings.filter((i) => i.owned).map((i) => i.skill_id));
    };
    recipeSel.onchange = () => { showNeed(); drawPick(); };
    const drawPick = () => {
      status.textContent = `素材 ${picked.length}個選択中（${app.boot!.rules.synthesis_min}〜${app.boot!.rules.synthesis_max}個）`;
      mount(pickList, owned.items.map((s) => {
        const on = picked.includes(s.skill_id);
        return h('li', { class: `click${on ? ' sel' : ''}`, on: { click: () => { if (on) picked.splice(picked.indexOf(s.skill_id), 1); else if (picked.length < app.boot!.rules.synthesis_max) picked.push(s.skill_id); drawPick(); } } }, h('span', { class: 'grow' }, s.display_name), on ? h('span', null, '選択中') : null);
      }));
    };
    showNeed();
    drawPick();
    const go = h('button', { class: 'primary', disabled: recipes.items.length === 0 }, '合成する');
    go.onclick = busy(go, async () => {
      const reason = baseOnly('スキル合成');
      if (reason) { toast(reason, 'warn'); return; }
      if (picked.length < app.boot!.rules.synthesis_min) { toast(`素材を${app.boot!.rules.synthesis_min}個以上選んでください`, 'warn'); return; }
      const names = picked.map((id) => owned.items.find((s) => s.skill_id === id)?.display_name ?? id).join('、');
      if (!(await confirmDialog('スキル合成', h('div', null, h('p', null, `素材: ${names}`), h('p', { class: 'muted' }, '素材スキルは消費されません。成功時のみレシピを1つ消費します。失敗時は何も消費しません。'))))) return;
      const res = await charCmd('POST', '/skills/synthesize', { skill_ids: picked, recipe_item_id: recipeSel.value });
      if (res?.success) { audio.sfx('skill'); toast('合成に成功しました'); } else toast('合成に失敗しました（消費なし）', 'warn');
      await renderSkills(el);
    });
    mount(area, h('label', null, 'レシピ'), recipeSel, need, status, pickList, h('div', { class: 'row', style: 'margin-top:0.8em' }, go));
  }

  function bookView() {
    const q = h('input', { placeholder: 'スキル名で検索（完成・素材）' });
    const only = h('select', { 'data-editing': '1' }, h('option', { value: '' }, 'すべてのレシピ'), h('option', { value: 'held' }, 'レシピ所持のみ'), h('option', { value: 'ready' }, '素材がそろっているもの'));
    for (const x of [q, only]) x.setAttribute('style', 'width:auto;flex:1 1 0;min-width:0');
    const list = h('ul', { class: 'list' });
    const pager = h('div', { class: 'row' });
    let offset = 0;
    type Book = { total: number; limit: number; items: { recipe_id: string; result_skill_name: string; learned: boolean; recipe_item_name: string; held: number; condition: string; ready: boolean; ingredients: { name: string; owned: boolean }[] }[] };
    const load = async () => {
      const r = await api<Book>('GET', `/characters/${g.characterId}/recipe-book?${new URLSearchParams({ q: q.value, only: only.value, offset: String(offset), limit: '30' })}`);
      if (!list.isConnected) return;
      mount(list, r.items.length === 0 ? h('li', { class: 'muted' }, '条件に合うレシピはありません。') : r.items.map((x) => h('li', null, h('div', { class: 'grow' },
        h('div', null, x.result_skill_name, h('span', { class: 'muted' }, `${x.learned ? ' 習得済み' : ''} ・ ${x.recipe_item_name} 所持${x.held}${x.condition && x.condition !== '条件なし' ? ` ・ ${x.condition}` : ''}`)),
        h('div', { class: 'muted', style: 'font-size:0.85em' }, `使用スキル: ${x.ingredients.map((i) => `${i.name}${i.owned ? '（習得済み）' : '（未習得）'}`).join('、')}`)),
        h('span', null, x.ready ? '素材あり' : '素材不足'))));
      const prev = h('button', { class: 'small', disabled: offset === 0 }, '前へ');
      const next = h('button', { class: 'small', disabled: offset + r.limit >= r.total }, '次へ');
      prev.onclick = () => { offset = Math.max(0, offset - 30); void load(); };
      next.onclick = () => { offset += 30; void load(); };
      mount(pager, prev, h('span', { class: 'muted' }, r.total ? `${offset + 1}〜${Math.min(r.total, offset + r.limit)} / ${r.total}件` : '0件'), next);
    };
    let t = 0; q.oninput = () => { clearTimeout(t); t = window.setTimeout(() => { offset = 0; void load(); }, 300); };
    only.onchange = () => { offset = 0; void load(); };
    mount(area, h('p', { class: 'muted' }, 'レシピは敵からドロップします。合成にはレシピと、使用スキルをすべて習得していることが必要です。'), h('div', { class: 'row', style: 'flex-wrap:nowrap' }, q, only), list, pager);
    void load();
  }

  mount(el, subTabs, area);
  showSub();
}

// ---------------- evolution ----------------
export async function renderEvolution(el: HTMLElement) {
  const g = G!;
  const c = g.character;
  const r = await api<{ unlock_level: number; candidates: { evolution_id: string; ready: boolean; hidden: boolean; requirements: { label: string; met: boolean; current?: string }[]; species: any; required_items: { item_id: string; name: string; qty: number; held: number }[] }[]; past?: any[] }>('GET', `/characters/${g.characterId}/evolutions`);
  const pastBox = pastSpeciesView(el, r.past ?? []);
  if (r.candidates.length === 0) {
    mount(el, h('p', null, 'この種族からの進化先はありません。'), pastBox);
    return;
  }
  const head = h('p', { class: 'muted' }, c.level < r.unlock_level
    ? `進化はLv.${r.unlock_level}で解放されます（現在Lv.${c.level}）。進化先と条件は今から確認できます。`
    : `進化先 ${r.candidates.length}件（条件達成 ${r.candidates.filter((x) => x.ready).length}件）`);
  const kept = Object.entries(c.skills as Record<string, { method: string }>).filter(([, s]) => s.method === 'sp' || s.method === 'synthesis').length;
  const lost = Object.entries(c.skills as Record<string, { method: string }>).filter(([, s]) => s.method !== 'sp' && s.method !== 'synthesis').length;
  mount(el, head, h('ul', { class: 'list' }, r.candidates.map((cand) => {
    const sp = cand.species;
    const btn = h('button', { class: 'primary', disabled: !cand.ready }, cand.ready ? 'この種族へ進化' : '条件未達成');
    btn.onclick = busy(btn, async () => {
      const reason = baseOnly('進化');
      if (reason) { toast(reason, 'warn'); return; }
      const ok = await confirmDialog(`${sp.display_name}へ進化`, h('div', null,
        h('table', null, h('tbody', null,
          h('tr', null, h('th', null, 'レベル'), h('td', null, `Lv.${c.level} → Lv.1`)),
          h('tr', null, h('th', null, '能力配分'), h('td', null, 'リセット（未使用ポイントも含め新種族で再出発）')),
          h('tr', null, h('th', null, '保持スキル'), h('td', null, `SP習得・合成スキル ${kept}個`)),
          h('tr', null, h('th', null, '保持しないスキル'), h('td', null, `${lost}個（種族固有など）`)),
          h('tr', null, h('th', null, '必要アイテム'), h('td', null, cand.required_items.length ? cand.required_items.map((i) => `${i.name}×${i.qty}（消費）`).join('、') : 'なし')),
          h('tr', null, h('th', null, '所持品'), h('td', null, '進化素材以外はすべて保持'))))), '進化する');
      if (!ok) return;
      await charCmd('POST', '/evolve', { to_species_id: sp.species_id });
      audio.sfx('evolve');
      toast(`${sp.display_name}へ進化しました`);
      await renderEvolution(el);
    });
    return h('li', { style: 'display:block' },
      h('div', { class: 'row' }, h('h3', { class: 'grow', style: 'margin:0' }, sp.display_name, cand.hidden ? h('span', { class: 'muted', style: 'font-size:0.75em;margin-left:0.6em' }, '隠し進化') : null), btn),
      h('p', { class: 'muted' }, `${sp.category} / ${sp.rarity_tier} / 主属性 ${(ELEMENT_LABELS as Record<string, string>)[sp.primary_attribute] ?? sp.primary_attribute}`),
      h('p', null, sp.description),
      h('table', null, h('thead', null, h('tr', null, STAT_LABELS.map(([, n]) => h('th', { class: 'num' }, n)))), h('tbody', null, h('tr', null, STAT_LABELS.map(([k]) => h('td', { class: 'num' }, String(sp.base_stats?.[k] ?? '')))))),
      h('table', null, h('thead', null, h('tr', null, h('th', null, '条件'), h('th', null, '現在'), h('th', null, '状態'))),
        h('tbody', null, cand.requirements.map((q) => h('tr', null, h('td', null, q.label), h('td', null, q.current ?? ''), h('td', { class: q.met ? '' : 'warnc' }, q.met ? '達成' : '未達成'))))));
  })), pastBox);
}

/** owner decision 2026-12-16: go back (or down) to any species this character has been, at any level, starting again at Lv.1 */
function pastSpeciesView(el: HTMLElement, past: any[]) {
  const g = G!;
  const c = g.character;
  if (!past.length) return null;
  return h('div', { style: 'margin-top:1.2em' }, h('h3', null, '過去の種族へ戻る'),
    h('p', { class: 'muted' }, 'これまでに進化したことのある種族へ、レベルに関係なくLv.1で戻れます。必要アイテムはありません。'),
    h('ul', { class: 'list' }, past.map((sp) => {
      const btn = h('button', null, 'この種族へ戻る');
      btn.onclick = busy(btn, async () => {
        const reason = baseOnly('進化');
        if (reason) { toast(reason, 'warn'); return; }
        const ok = await confirmDialog(`${sp.display_name}へ戻る`, h('div', null, h('table', null, h('tbody', null,
          h('tr', null, h('th', null, 'レベル'), h('td', null, `Lv.${c.level} → Lv.1`)),
          h('tr', null, h('th', null, '能力配分'), h('td', null, 'リセット')),
          h('tr', null, h('th', null, 'スキル'), h('td', null, '進化と同じ（SP習得・合成スキルなどを保持）')),
          h('tr', null, h('th', null, '必要アイテム'), h('td', null, 'なし'))))), '戻る');
        if (!ok) return;
        await charCmd('POST', '/revert', { to_species_id: sp.species_id });
        audio.sfx('evolve');
        toast(`${sp.display_name}へ戻りました`);
        await renderEvolution(el);
      });
      return h('li', null, h('span', { class: 'grow' }, sp.display_name, h('span', { class: 'muted', style: 'margin-left:0.6em' }, `${sp.category} / ${sp.rarity_tier}`)), btn);
    })));
}

// ---------------- items ----------------
const CATS: Record<string, string> = { hp_recovery: 'HP回復', mp_recovery: 'MP回復', revival: '復活', evolution_material: '進化素材', skill_recipe: 'スキルレシピ', respec: '再配分', escape: '脱出', unlock_key: '鍵', unknown: '提供終了' };

export async function renderItems(el: HTMLElement) {
  let sub: 'owned' | 'search' = (el.dataset.sub as any) || 'owned';
  const subTabs = h('div', { class: 'tabs' });
  const area = h('div', { style: 'margin-top:0.8em' });
  const showSub = () => {
    el.dataset.sub = sub;
    mount(subTabs, ([['owned', '所持品'], ['search', '素材検索']] as const).map(([k, n]) => h('button', { class: sub === k ? 'on' : '', on: { click: () => { sub = k; showSub(); } } }, n)));
    const box = h('div'); // fresh container so a slow load of the other sub-tab cannot overwrite this one
    mount(area, box);
    void (sub === 'owned' ? renderOwnedItems(box, () => void renderItems(el)) : renderItemSearch(box));
  };
  mount(el, subTabs, area);
  showSub();
}

// 素材検索 (owner request 2026-12-16): all items, owned or not, with every source and use
const itemSearchState = { q: '', category: '', offset: 0 };
async function renderItemSearch(el: HTMLElement) {
  const g = G!;
  const q = h('input', { placeholder: '名前・説明で検索', value: itemSearchState.q });
  const cat = h('select', null, h('option', { value: '' }, 'すべての分類'), Object.entries(CATS).filter(([k]) => k !== 'unknown').map(([k, n]) => h('option', { value: k, selected: itemSearchState.category === k }, n)));
  const list = h('ul', { class: 'list' });
  const pager = h('div', { class: 'row' });
  const detail = h('div', { class: 'panel item-guide' }, h('p', { class: 'muted' }, '素材を選ぶと、入手方法と使い道をすべて表示します'));
  let showSeq = 0, loadSeq = 0; // only the newest request may draw (a slow older answer must not overwrite it)
  const show = async (id: string) => {
    const my = ++showSeq;
    const d = await api<any>('GET', `/characters/${g.characterId}/item-guide/${encodeURIComponent(id)}`);
    if (my !== showSeq) return;
    const table = (head: string[], rows: (string | number)[][]) => h('table', null, h('thead', null, h('tr', null, head.map((x) => h('th', null, x)))), h('tbody', null, rows.map((r) => h('tr', null, r.map((x) => h('td', null, String(x)))))));
    mount(detail,
      h('h3', null, d.display_name), h('p', null, d.description ?? ''),
      h('div', { class: 'kv' }, h('span', null, '分類'), h('span', null, d.category_label), h('span', null, 'レア度'), h('span', null, d.rarity ?? ''),
        h('span', null, '所持数'), h('span', null, String(d.owned)), h('span', null, '死亡時保護'), h('span', null, d.progression_protected ? 'あり' : 'なし'),
        ...(d.evolution_target ? [h('span', null, '進化先'), h('span', null, d.evolution_target)] : [])),
      h('h4', null, '落とす敵'),
      d.drops.length ? table(['敵', '種別', 'Lv', 'ドロップ', '確率', '個数', '出現場所'], d.drops.map((x: any) => [x.enemy, x.class, x.level_min === x.level_max ? x.level_min : `${x.level_min}〜${x.level_max}`, x.type, `${x.chance_percent}%`, x.min === x.max ? x.min : `${x.min}〜${x.max}`, x.places.join('、') || '出現場所なし'])) : h('p', { class: 'muted' }, 'なし'),
      h('h4', null, 'その他の入手方法'),
      d.sources.length ? table(['方法', '場所', '個数'], d.sources.map((x: any) => [x.kind, x.where, x.qty])) : h('p', { class: 'muted' }, 'なし'),
      h('h4', null, '使い道'),
      d.uses.length ? table(['用途', '内容', '必要数'], d.uses.map((x: any) => [x.kind, x.text, x.qty])) : h('p', { class: 'muted' }, 'なし'));
  };
  const load = async () => {
    const my = ++loadSeq;
    const r = await api<{ items: any[]; total: number; offset: number }>('GET', `/characters/${g.characterId}/item-search?q=${encodeURIComponent(itemSearchState.q)}&category=${encodeURIComponent(itemSearchState.category)}&offset=${itemSearchState.offset}&limit=30`);
    if (my !== loadSeq) return;
    mount(list, r.items.length ? r.items.map((it) => h('li', { class: 'click', on: { click: () => void show(it.item_id) } }, h('span', { class: 'grow' }, it.display_name), h('span', { class: 'muted' }, it.category_label), h('span', { class: 'num' }, it.owned ? `所持${it.owned}` : '未所持')))
      : h('li', { class: 'muted' }, '該当する素材はありません'));
    const prev = h('button', { class: 'small', disabled: r.offset === 0 }, '前へ');
    const next = h('button', { class: 'small', disabled: r.offset + r.items.length >= r.total }, '次へ');
    prev.onclick = () => { itemSearchState.offset = Math.max(0, itemSearchState.offset - 30); void load(); };
    next.onclick = () => { itemSearchState.offset += 30; void load(); };
    mount(pager, prev, h('span', { class: 'muted' }, r.total ? `${r.offset + 1}〜${r.offset + r.items.length} / ${r.total}件` : '0件'), next);
  };
  let t = 0;
  q.oninput = () => { clearTimeout(t); t = window.setTimeout(() => { itemSearchState.q = q.value.trim(); itemSearchState.offset = 0; void load(); }, 300); };
  cat.onchange = () => { itemSearchState.category = cat.value; itemSearchState.offset = 0; void load(); };
  mount(el, h('div', { class: 'cols' }, h('div', null, h('div', { class: 'row' }, q, cat), list, pager), detail));
  await load();
}

async function renderOwnedItems(el: HTMLElement, reload: () => void) {
  const g = G!;
  const r = await api<{ items: any[] }>('GET', `/characters/${g.characterId}/inventory`);
  const q = h('input', { placeholder: '名前で検索' });
  const cat = h('select', null, h('option', { value: '' }, 'すべて'), Object.entries(CATS).filter(([k]) => r.items.some((i) => i.category === k)).map(([k, n]) => h('option', { value: k }, n)));
  const list = h('ul', { class: 'list' });
  const detail = h('div', { class: 'panel' }, h('p', { class: 'muted' }, 'アイテムを選ぶと詳細を表示します'));
  const show = (it: any) => {
    const useBtn = h('button', { class: 'primary', disabled: !it.usable || it.effect_type === 'revival' || it.effect_type === 'recipe' }, '使う');
    useBtn.onclick = busy(useBtn, async () => {
      if (!(await confirmDialog(`${it.display_name}を使う`, h('div', null, h('p', null, it.description), h('p', { class: 'muted' }, `数量: 1 / 対象: 自分 / 所持 ${it.quantity}`)), '使う'))) return;
      const res = await charCmd('POST', '/items/use', { item_id: it.item_id });
      audio.sfx('heal');
      toast(res?.message ?? `${it.display_name}を使いました`);
      reload();
    });
    const note = it.effect_type === 'revival' ? '死亡時に選択して使用します' : it.effect_type === 'recipe' ? 'スキル合成で使用します' : it.category === 'evolution_material' ? '進化時に消費されます' : !it.usable ? '現在は使用できません' : it.use_conditions?.in_combat === false ? '戦闘中は使用できません' : '';
    mount(detail, h('h3', null, it.display_name), h('p', null, it.description ?? ''),
      h('div', { class: 'kv' }, h('span', null, '分類'), h('span', null, CATS[it.category] ?? it.category), h('span', null, '所持数'), h('span', null, String(it.quantity)),
        h('span', null, 'レア度'), h('span', null, it.rarity ?? ''), h('span', null, '死亡時保護'), h('span', null, it.progression_protected ? 'あり' : 'なし')),
      note ? h('p', { class: 'muted' }, note) : null, h('div', { class: 'row', style: 'margin-top:0.8em' }, useBtn));
  };
  const draw = () => {
    const items = r.items.filter((i) => (!q.value || i.display_name.includes(q.value)) && (!cat.value || i.category === cat.value));
    mount(list, items.length ? items.map((it) => h('li', { class: 'click', on: { click: () => show(it) } }, h('span', { class: 'grow' }, it.display_name), h('span', { class: 'muted' }, CATS[it.category] ?? ''), h('span', { class: 'num' }, `×${it.quantity}`))) : h('li', { class: 'muted' }, 'アイテムはありません'));
  };
  q.oninput = draw; cat.onchange = draw;
  draw();
  mount(el, h('div', { class: 'cols' }, h('div', null, h('div', { class: 'row' }, q, cat), list), detail));
}
