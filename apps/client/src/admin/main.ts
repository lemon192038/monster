// Admin console: content CRUD with draft -> review -> publish, validation, preview, disable/end/archive, history and
// restore, bulk import (dry-run + apply), tunable config, audit logs, assets with license info, profile image
// moderation, roles, stats. All authorization is enforced by the Worker.
import { api, API_BASE } from '../api.ts';
import { initAuth, currentSession, signInEmail, signOut, getAccessToken } from '../auth.ts';
import { busy, confirmDialog, fmtTime, h, mount, toast } from '../ui/dom.ts';

const root = document.getElementById('admin')!;
const KINDS = ['category', 'body_color', 'species', 'evolution', 'combo', 'skill', 'recipe', 'item', 'revival_profile', 'enemy', 'region', 'dungeon', 'achievement', 'title', 'decoration', 'event'];
const STATUS_JA: Record<string, string> = { draft: '下書き', review: 'レビュー待ち', published: '公開中', disabled: '停止中', ended: '終了', archived: 'アーカイブ' };
let me: { user_id: string; role: string; permissions: string[] } | null = null;
const can = (p: string) => !!me?.permissions.includes(p);

async function start() {
  const boot = await api<any>('GET', '/boot', undefined, { auth: false });
  initAuth(boot.auth.supabase_url, boot.auth.anon_key);
  if (!(await currentSession())) return loginView();
  try { me = await api('GET', '/admin/me'); } catch { return loginView('管理者権限がありません'); }
  shell();
}

function loginView(err = '') {
  const email = h('input', { type: 'email', autocomplete: 'email' });
  const pass = h('input', { type: 'password', autocomplete: 'current-password' });
  const go = h('button', { class: 'primary' }, 'ログイン');
  go.onclick = busy(go, async () => { await signInEmail(email.value.trim(), pass.value); await start(); });
  mount(root, h('div', { class: 'screen' }, h('div', { class: 'panel' }, h('h1', null, '管理コンソール'), err ? h('p', { class: 'error' }, err) : null,
    h('label', null, 'メールアドレス'), email, h('label', null, 'パスワード'), pass, h('div', { class: 'row', style: 'margin-top:1em' }, go,
      err ? h('button', { on: { click: async () => { await signOut(); location.reload(); } } }, 'ログアウト') : null))));
}

type Tab = [string, string, (el: HTMLElement) => Promise<void>];
function shell() {
  const tabs: Tab[] = [['content', 'コンテンツ', contentTab], ['import', 'インポート', importTab], ['config', '設定値', configTab], ['audit', '監査ログ', auditTab], ['assets', 'アセット', assetsTab], ['images', 'プロフィール画像', imagesTab], ['players', 'プレイヤー', playersTab], ['roles', '権限', rolesTab], ['recovery', '復旧', recoveryTab], ['stats', '稼働状況', statsTab]];
  const visible = tabs.filter(([id]) => (id === 'audit' ? can('audit.read') : id === 'images' ? can('moderation') : id === 'roles' ? can('roles') : id === 'players' ? can('players') : id === 'recovery' ? can('recovery') : id === 'import' ? can('content.write') : true));
  let cur = visible[0]![0];
  const bar = h('div', { class: 'tabs grow' });
  const body = h('div', { class: 'admin-body' });
  const render = async () => {
    mount(bar, visible.map(([id, n]) => h('button', { class: id === cur ? 'on' : '', on: { click: () => { cur = id; void render(); } } }, n)));
    mount(body, h('p', { class: 'muted' }, '読み込み中'));
    try { await visible.find((t) => t[0] === cur)![2](body); } catch (e) { mount(body, h('p', { class: 'error' }, e instanceof Error ? e.message : String(e))); }
  };
  mount(root, h('div', { class: 'admin-head' }, h('strong', null, '管理コンソール'), bar, h('span', { class: 'muted' }, `権限: ${me!.role}`), h('button', { class: 'small', on: { click: async () => { await signOut(); location.reload(); } } }, 'ログアウト')), body);
  void render();
}

// ---------------- content ----------------
async function contentTab(el: HTMLElement) {
  const kind = h('select', null, h('option', { value: '' }, 'すべての種別'), KINDS.map((k) => h('option', { value: k }, k)));
  const status = h('select', null, h('option', { value: '' }, 'すべての状態'), Object.entries(STATUS_JA).map(([k, n]) => h('option', { value: k }, n)));
  const q = h('input', { placeholder: 'IDで検索' });
  const list = h('tbody');
  const detail = h('div', { class: 'panel' }, h('p', { class: 'muted' }, '一覧から選択するか、新規作成してください'));
  const load = async () => {
    const p = new URLSearchParams({ limit: '500' });
    if (kind.value) p.set('kind', kind.value);
    if (status.value) p.set('status', status.value);
    if (q.value) p.set('q', q.value);
    const r = await api<{ items: any[] }>('GET', `/admin/content?${p}`);
    mount(list, r.items.map((x) => h('tr', { class: 'click', on: { click: () => void openRecord(x.kind, x.id) } }, h('td', null, x.kind), h('td', null, x.id), h('td', null, x.name), h('td', null, STATUS_JA[x.status] ?? x.status), h('td', { class: 'num' }, String(x.version)))));
  };
  const openRecord = async (k: string, id: string) => {
    const rec = await api<any>('GET', `/admin/content/${k}/${encodeURIComponent(id)}`);
    editor(detail, rec, load);
  };
  const newBtn = h('button', null, '新規作成');
  newBtn.onclick = () => {
    const k = kind.value || 'title';
    editor(detail, { kind: k, id: '', status: 'new', version: 0, data: {} }, load);
  };
  const validateAll = h('button', null, '全体を検証');
  validateAll.onclick = busy(validateAll, async () => { const rep = await api<any>('POST', '/admin/content/validate', {}); showReport(detail, rep, '全体検証（下書き・レビュー待ちを含めた仮公開状態）'); });
  kind.onchange = () => void load(); status.onchange = () => void load(); q.oninput = () => void load();
  mount(el, h('div', { class: 'admin-cols' },
    h('div', null, h('div', { class: 'row' }, kind, status, q), h('div', { class: 'row', style: 'margin:0.5em 0' }, can('content.write') ? newBtn : null, validateAll),
      h('div', { class: 'scroll' }, h('table', null, h('thead', null, h('tr', null, h('th', null, '種別'), h('th', null, 'ID'), h('th', null, '名前'), h('th', null, '状態'), h('th', { class: 'num' }, 'v'))), list))),
    detail));
  await load();
}

function showReport(el: HTMLElement, rep: any, title: string) {
  mount(el, h('h3', null, title), h('p', { class: rep.ok ? 'okc' : 'error' }, rep.ok ? 'エラーなし' : `エラー ${rep.errors.length}件`),
    h('table', null, h('tbody', null, [...rep.errors.map((e: any) => ({ ...e, lv: 'エラー' })), ...rep.warnings.map((w: any) => ({ ...w, lv: '警告' }))].slice(0, 300).map((i: any) =>
      h('tr', null, h('td', { class: i.lv === 'エラー' ? 'error' : 'warnc' }, i.lv), h('td', null, `${i.kind}:${i.id}`), h('td', null, i.path), h('td', null, i.message))))));
}

function editor(el: HTMLElement, rec: any, reload: () => Promise<void>) {
  const isNew = rec.status === 'new';
  const kindSel = h('select', { disabled: !isNew }, KINDS.map((k) => h('option', { value: k, selected: k === rec.kind }, k)));
  const idIn = h('input', { value: rec.id, disabled: !isNew, placeholder: '英小文字・数字・_' });
  const ta = h('textarea', { style: 'min-height:40vh;font-family:ui-monospace,monospace;font-size:0.85em', spellcheck: false });
  ta.value = JSON.stringify(rec.data, null, 2);
  const reason = h('input', { placeholder: '変更理由（必須）' });
  const out = h('div');
  const parse = () => { try { return JSON.parse(ta.value); } catch { throw new Error('JSONの形式が不正です'); } };
  const act = (label: string, perm: string, fn: () => Promise<unknown>, cls = '') => { const b = h('button', { class: cls, disabled: !can(perm) }, label); b.onclick = busy(b, async () => { await fn(); }); return b; };
  const save = act(isNew ? '下書きとして作成' : rec.status === 'published' || rec.status === 'disabled' ? '公開中データを更新（検証必須）' : '保存（下書き）', 'content.write', async () => {
    const data = parse();
    const r = await api<any>('PUT', `/admin/content/${kindSel.value}/${encodeURIComponent(idIn.value)}`, { expected_version: rec.version, data, reason: reason.value });
    toast(`保存しました v${r.version}`);
    await reload();
    editor(el, await api('GET', `/admin/content/${kindSel.value}/${encodeURIComponent(idIn.value)}`), reload);
  }, 'primary');
  const transition = (path: string, label: string, perm: string, confirmText: string, cls = '') => act(label, perm, async () => {
    if (!(await confirmDialog(label, h('p', null, confirmText), label))) return;
    try {
      await api('POST', `/admin/content/${rec.kind}/${encodeURIComponent(rec.id)}/${path}`, { expected_version: rec.version, reason: reason.value });
      toast(`${label}しました`);
      await reload();
      editor(el, await api('GET', `/admin/content/${rec.kind}/${encodeURIComponent(rec.id)}`), reload);
    } catch (e: any) {
      if (e.detail?.errors) showReport(out, e.detail, '検証結果');
      throw e;
    }
  }, cls);
  const validate = h('button', null, '検証');
  validate.onclick = busy(validate, async () => { const rep = await api<any>('POST', '/admin/content/validate', { kind: rec.kind, id: rec.id }); showReport(out, rep, '公開時検証'); });
  const preview = h('button', null, '管理者用プレビュー');
  preview.onclick = () => {
    const d = parse();
    mount(out, h('div', { class: 'preview-box' }, h('p', { class: 'warnc' }, '管理者用プレビュー（本番には公開されていません）'),
      h('h3', null, String(d.display_name ?? d.name ?? rec.id)), d.description ? h('p', null, String(d.description)) : null,
      h('table', null, h('tbody', null, Object.entries(d).filter(([, v]) => typeof v !== 'object').map(([k, v]) => h('tr', null, h('th', null, k), h('td', null, String(v))))))));
  };
  const history = h('button', null, '履歴');
  history.onclick = busy(history, async () => {
    const r = await api<{ items: any[] }>('GET', `/admin/content/${rec.kind}/${encodeURIComponent(rec.id)}/history`);
    mount(out, h('h3', null, '変更履歴'), h('table', null, h('tbody', null, r.items.map((x) => {
      const restore = h('button', { class: 'small', disabled: !can('content.write') || rec.status === 'published' }, 'この版を復元');
      restore.onclick = busy(restore, async () => {
        await api('POST', `/admin/content/${rec.kind}/${encodeURIComponent(rec.id)}/restore`, { version: x.version, expected_version: rec.version, reason: reason.value });
        toast('復元しました（下書き）');
        await reload();
        editor(el, await api('GET', `/admin/content/${rec.kind}/${encodeURIComponent(rec.id)}`), reload);
      });
      return h('tr', null, h('td', { class: 'num' }, `v${x.version}`), h('td', null, STATUS_JA[x.status] ?? x.status), h('td', null, fmtTime(x.changed_at)), h('td', null, x.reason ?? ''), h('td', null, restore));
    }))));
  });
  const s = rec.status;
  mount(el,
    h('div', { class: 'row' }, kindSel, idIn),
    h('p', { class: 'muted' }, isNew ? '新規' : `状態: ${STATUS_JA[s] ?? s} / version ${rec.version} / 更新 ${fmtTime(rec.updated_at)}`),
    ta, reason,
    h('div', { class: 'row', style: 'margin-top:0.5em' }, save, validate, preview, isNew ? null : history),
    isNew ? null : h('div', { class: 'row', style: 'margin-top:0.5em' },
      s === 'draft' ? transition('review', 'レビュー申請', 'content.write', 'レビュー待ちにします。公開はレビュー担当者が行います。') : null,
      s === 'review' ? transition('publish', '公開', 'content.publish', '検証エラーがない場合のみ公開します。公開後はプレイヤーに表示されます。', 'primary') : null,
      s === 'review' ? transition('reject', '差し戻し', 'content.publish', '下書きに戻します。') : null,
      s === 'published' ? transition('disable', '停止', 'content.publish', '新規出現・新規取得を停止します。既存の所持品・履歴・図鑑は残ります。', 'danger') : null,
      s === 'disabled' ? transition('publish', '再公開', 'content.publish', '検証後に再公開します。') : null,
      s === 'published' || s === 'disabled' ? transition('end', '終了', 'content.publish', 'イベント等を終了状態にします。') : null,
      ['draft', 'review', 'disabled', 'ended'].includes(s) ? transition('archive', 'アーカイブ', 'content.publish', '削除せずアーカイブします。公開中データから参照されている場合はできません。') : null),
    out);
}

// ---------------- import ----------------
async function importTab(el: HTMLElement) {
  const ta = h('textarea', { style: 'min-height:30vh;font-family:ui-monospace,monospace;font-size:0.85em', placeholder: '[{"kind":"species","status":"draft","data":{...}}, ...]' });
  const file = h('input', { type: 'file', accept: 'application/json,.json' });
  file.onchange = async () => { const f = file.files?.[0]; if (f) ta.value = await f.text(); };
  const reason = h('input', { placeholder: '変更理由（適用時必須）' });
  const out = h('div');
  let plan: any = null;
  const dry = h('button', { class: 'primary' }, 'dry-run（検証のみ）');
  dry.onclick = busy(dry, async () => {
    let records: unknown;
    try { records = JSON.parse(ta.value); } catch { throw new Error('JSONの形式が不正です'); }
    plan = await api('POST', '/admin/content/import/dry-run', { records });
    plan.records = records;
    mount(out, h('div', { class: 'kv' }, h('span', null, 'hash'), h('span', null, plan.hash), h('span', null, '追加'), h('span', null, String(plan.added.length)), h('span', null, '更新'), h('span', null, String(plan.updated.length)),
      h('span', null, '変更なし'), h('span', null, String(plan.unchanged.length)), h('span', null, '公開中のため対象外'), h('span', null, plan.blocked.join(', ') || 'なし'), h('span', null, '適用済み'), h('span', null, plan.already_applied ? 'はい' : 'いいえ')),
      h('div', { id: 'rep' }), apply);
    showReport(out.querySelector('#rep') as HTMLElement, { ok: plan.errors.length === 0, errors: plan.errors, warnings: plan.warnings }, '検証結果');
  });
  const apply = h('button', { class: 'danger', disabled: !can('content.publish') }, '適用（draft/reviewとして保存）');
  apply.onclick = busy(apply, async () => {
    if (!plan) return;
    if (!(await confirmDialog('インポート適用', h('p', null, `${plan.added.length + plan.updated.length}件を一括で保存します。公開は別途レビュー・公開操作が必要です。`), '適用'))) return;
    const r = await api<any>('POST', '/admin/content/import/apply', { records: plan.records, hash: plan.hash, revision: plan.revision, reason: reason.value });
    toast(`${r.applied}件を適用しました`);
    plan = null;
    mount(out, h('p', { class: 'okc' }, `適用完了: ${r.applied}件`), h('p', { class: 'muted' }, `ロールバック情報: ${JSON.stringify(r.rollback).slice(0, 500)}`));
  });
  mount(el, h('p', { class: 'muted' }, 'インポートできる状態は draft / review のみです。同じ内容（hash）は二重に適用されません。'), file, ta, reason, h('div', { class: 'row', style: 'margin-top:0.5em' }, dry), out);
}

// ---------------- config ----------------
async function configTab(el: HTMLElement) {
  const r = await api<any>('GET', '/admin/config');
  const ta = h('textarea', { style: 'min-height:35vh;font-family:ui-monospace,monospace;font-size:0.85em', spellcheck: false });
  ta.value = JSON.stringify(r.override, null, 2);
  const reason = h('input', { placeholder: '変更理由（必須）' });
  const save = h('button', { class: 'primary', disabled: !can('config.write') }, '保存（新しい版を作成）');
  save.onclick = busy(save, async () => {
    let data: unknown;
    try { data = JSON.parse(ta.value); } catch { throw new Error('JSONの形式が不正です'); }
    try {
      const res = await api<any>('PUT', '/admin/config', { expected_version: r.version, data, reason: reason.value });
      toast(`設定 v${res.version} を保存しました`);
      await configTab(el);
    } catch (e: any) { if (e.detail?.rejected) toast(`拒否: ${e.detail.rejected.join(', ')}`, 'error', 8000); throw e; }
  });
  mount(el, h('div', { class: 'admin-cols' },
    h('div', null, h('h3', null, `上書き設定 (v${r.version})`), h('p', { class: 'muted' }, '既定値との差分だけを記述します。確定ルール（固定値）は変更できません。'), ta, reason, h('div', { class: 'row', style: 'margin-top:0.5em' }, save),
      h('h3', { style: 'margin-top:1em' }, '変更履歴'), h('table', null, h('tbody', null, r.history.map((x: any) => h('tr', null, h('td', { class: 'num' }, `v${x.version}`), h('td', null, fmtTime(x.changed_at)), h('td', null, x.reason)))))),
    h('div', null, h('h3', null, '確定ルール（変更不可）'), h('pre', { class: 'pre' }, JSON.stringify(r.fixed_rules, null, 2)), h('h3', null, '有効な設定値'), h('pre', { class: 'pre' }, JSON.stringify({ ...r.effective, fixed: undefined }, null, 2)))));
}

// ---------------- audit ----------------
async function auditTab(el: HTMLElement) {
  const action = h('input', { placeholder: '操作 (例: content_write)' });
  const target = h('input', { placeholder: '対象' });
  const from = h('input', { type: 'datetime-local' });
  const to = h('input', { type: 'datetime-local' });
  const list = h('tbody');
  const load = async () => {
    const p = new URLSearchParams({ limit: '200' });
    if (action.value) p.set('action', action.value);
    if (target.value) p.set('target', target.value);
    if (from.value) p.set('from', new Date(from.value).toISOString());
    if (to.value) p.set('to', new Date(to.value).toISOString());
    const r = await api<{ items: any[] }>('GET', `/admin/audit-logs?${p}`);
    mount(list, r.items.map((x) => h('tr', null, h('td', null, fmtTime(x.created_at)), h('td', null, x.action), h('td', null, x.target ?? ''), h('td', null, x.actor ? x.actor.slice(0, 8) : 'system'), h('td', null, x.result), h('td', { style: 'font-size:0.8em' }, JSON.stringify(x.detail).slice(0, 160)))));
  };
  const go = h('button', { class: 'primary' }, '検索');
  go.onclick = busy(go, load);
  mount(el, h('div', { class: 'row' }, action, target, from, to, go), h('div', { class: 'scroll' }, h('table', null, h('thead', null, h('tr', null, h('th', null, '日時'), h('th', null, '操作'), h('th', null, '対象'), h('th', null, '実行者'), h('th', null, '結果'), h('th', null, '詳細'))), list)));
  await load();
}

// ---------------- recovery (save snapshots) ----------------
const SNAP_REASON: Record<string, string> = { evolution: '進化', death: '死亡', life_state: '生存状態の変化', periodic: '定期' };
async function recoveryTab(el: HTMLElement) {
  const term = h('input', { placeholder: 'キャラクターIDまたは名前' });
  const found = h('tbody');
  const snaps = h('div');
  const showSnaps = async (ch: any) => {
    const r = await api<{ items: any[] }>('GET', `/admin/characters/${ch.character_id}/snapshots`);
    mount(snaps, h('h3', null, `${ch.name} のスナップショット`),
      h('p', { class: 'muted' }, '復旧・調査用です。死亡確定より前の状態には戻せません。プレイ中のキャラクターは切断後に復元してください。'),
      r.items.length ? h('table', null, h('thead', null, h('tr', null, h('th', null, '日時'), h('th', null, '理由'), h('th', null, '種族'), h('th', null, 'Lv'), h('th', null, '版'), h('th', null, '死亡数'), h('th', null, ''))),
        h('tbody', null, r.items.map((x) => {
          const b = h('button', { class: 'small' }, '復元');
          b.onclick = busy(b, async () => {
            const reason = h('input', { placeholder: '理由（必須・監査ログに残ります）' });
            if (!(await confirmDialog('スナップショットを復元', h('div', null, h('p', null, `${fmtTime(x.created_at)} の状態を新しい版として保存します。`), reason), '復元する'))) return;
            await api('POST', `/admin/snapshots/${x.snapshot_id}/restore`, { reason: reason.value });
            toast('復元しました');
            await showSnaps(ch);
          });
          return h('tr', null, h('td', null, fmtTime(x.created_at)), h('td', null, SNAP_REASON[x.reason] ?? x.reason), h('td', null, x.species_name ?? ''), h('td', null, String(x.level ?? '')), h('td', null, String(x.character_version ?? '')), h('td', null, String(x.deaths)), h('td', null, b));
        }))) : h('p', null, 'スナップショットはまだありません'));
  };
  const go = h('button', { class: 'primary' }, '検索');
  go.onclick = busy(go, async () => {
    const r = await api<{ items: any[] }>('GET', `/admin/characters?q=${encodeURIComponent(term.value.trim())}`);
    mount(found, r.items.map((ch) => {
      const b = h('button', { class: 'small' }, '表示');
      b.onclick = busy(b, () => showSnaps(ch));
      return h('tr', null, h('td', null, ch.name), h('td', null, ch.species_name), h('td', null, String(ch.level)), h('td', null, ch.life_state), h('td', null, fmtTime(ch.updated_at)), h('td', null, b));
    }));
    if (!r.items.length) toast('見つかりません', 'warn');
  });
  mount(el, h('div', { class: 'row' }, term, go),
    h('div', { class: 'admin-cols' },
      h('div', { class: 'scroll' }, h('table', null, h('thead', null, h('tr', null, h('th', null, '名前'), h('th', null, '種族'), h('th', null, 'Lv'), h('th', null, '状態'), h('th', null, '更新'), h('th', null, ''))), found)),
      h('div', { class: 'scroll' }, snaps)));
}


// ---------------- players (list, detail, grants) ----------------
const GRANT_PICK: Record<string, { kind: string; field: string } | undefined> = {
  item: { kind: 'item', field: 'item_id' }, item_remove: { kind: 'item', field: 'item_id' }, skill: { kind: 'skill', field: 'skill_id' }, title: { kind: 'title', field: 'title_id' },
  decoration: { kind: 'decoration', field: 'decoration_id' }, discover_species: { kind: 'species', field: 'species_id' },
};
const GRANT_NUM: Record<string, { field: string; label: string; def: string } | undefined> = {
  item: { field: 'qty', label: '個数', def: '1' }, item_remove: { field: 'qty', label: '回収する個数（所持数まで）', def: '1' }, level: { field: 'level', label: '目標レベル', def: '50' }, experience: { field: 'amount', label: '経験値', def: '1000' },
  stat_points: { field: 'amount', label: 'ポイント', def: '10' }, skill_points: { field: 'amount', label: 'ポイント', def: '3' },
};
async function playersTab(el: HTMLElement) {
  const term = h('input', { placeholder: '名前またはキャラクターIDで絞り込み' });
  const list = h('tbody');
  const pager = h('div', { class: 'row' });
  const detail = h('div', { class: 'panel' }, h('p', { class: 'muted' }, 'プレイヤーを選ぶと詳細と付与メニューを表示します'));
  let offset = 0;
  const load = async () => {
    const r = await api<{ items: any[]; has_more: boolean; offset: number }>('GET', `/admin/players?q=${encodeURIComponent(term.value.trim())}&offset=${offset}`);
    mount(list, r.items.length ? r.items.map((p) => h('tr', { class: 'click', on: { click: () => void show(p.character_id) } },
      h('td', null, p.name), h('td', null, p.species_name), h('td', { class: 'num' }, String(p.level)), h('td', null, p.region_name),
      h('td', null, p.life_state === 'alive' ? (p.online ? 'プレイ中' : 'オフライン') : '死亡中'), h('td', null, fmtTime(p.updated_at))))
      : h('tr', null, h('td', { colspan: '6' }, '該当するプレイヤーはいません')));
    const prev = h('button', { class: 'small', disabled: offset === 0 }, '前へ');
    const next = h('button', { class: 'small', disabled: !r.has_more }, '次へ');
    prev.onclick = () => { offset = Math.max(0, offset - 50); void load(); };
    next.onclick = () => { offset += 50; void load(); };
    mount(pager, prev, h('span', { class: 'muted' }, `${offset + 1}〜${offset + r.items.length}件目`), next);
  };
  const show = async (id: string) => {
    const d = await api<any>('GET', `/admin/players/${id}`);
    const ch = d.character;
    const type = h('select', null, d.grant_types.map((t: any) => h('option', { value: t.type }, t.label)));
    const pickQ = h('input', { placeholder: '名前またはIDで検索' });
    const pickSel = h('select');
    const num = h('input', { type: 'number', min: '1' });
    const numLabel = h('label');
    const pickWrap = h('div', null, h('label', null, '対象'), h('div', { class: 'row' }, pickQ), pickSel);
    const numWrap = h('div', null, numLabel, num);
    const searchOpts = async () => {
      const pk = GRANT_PICK[type.value];
      if (!pk) return;
      const r = await api<{ items: { id: string; name: string }[] }>('GET', `/admin/grant-options?kind=${pk.kind}&q=${encodeURIComponent(pickQ.value.trim())}`);
      mount(pickSel, r.items.length ? r.items.map((o) => h('option', { value: o.id }, `${o.name}（${o.id}）`)) : h('option', { value: '' }, '該当なし'));
    };
    const sync = () => {
      const pk = GRANT_PICK[type.value], nm = GRANT_NUM[type.value];
      pickWrap.style.display = pk ? '' : 'none';
      numWrap.style.display = nm ? '' : 'none';
      if (nm) { numLabel.textContent = nm.label; num.value = type.value === 'level' ? String(Math.min(100, ch.level + 1)) : nm.def; }
      pickQ.value = '';
      if (pk) void searchOpts();
    };
    let t = 0;
    pickQ.oninput = () => { clearTimeout(t); t = window.setTimeout(() => void searchOpts(), 300); };
    type.onchange = sync;
    const go = h('button', { class: 'primary' }, '付与する');
    go.onclick = busy(go, async () => {
      const body: Record<string, unknown> = { type: type.value };
      const pk = GRANT_PICK[type.value], nm = GRANT_NUM[type.value];
      if (pk) { if (!pickSel.value) { toast('対象を選んでください', 'warn'); return; } body[pk.field] = pickSel.value; }
      if (nm) body[nm.field] = Number(num.value);
      const label = (type.selectedOptions[0]?.textContent ?? '') + (pk ? `: ${pickSel.selectedOptions[0]?.textContent ?? ''}` : '') + (nm ? ` ${num.value}` : '');
      if (!(await confirmDialog('付与の確認', h('div', null, h('p', null, `${ch.name} に付与します。`), h('p', null, label), h('p', { class: 'muted' }, '監査ログに記録されます。プレイ中の場合はすぐに反映されます。')), '付与する'))) return;
      const r = await api<{ result: { summary: string }; applied: string }>('POST', `/admin/players/${id}/grant`, body);
      toast(`付与しました: ${r.result.summary}`);
      await show(id);
      await load();
    });
    const kv = (k: string, v: string) => [h('span', null, k), h('span', null, v)];
    mount(detail,
      h('h3', null, ch.name, h('span', { class: 'muted', style: 'margin-left:0.6em;font-size:0.8em' }, d.online ? 'プレイ中' : 'オフライン')),
      h('div', { class: 'kv' }, ...kv('キャラクターID', ch.id ?? id), ...kv('アカウント', d.account.is_guest ? 'ゲスト' : '登録済み'), ...kv('種族', ch.species_name ?? ch.species_id ?? ''), ...kv('地域', ch.region_name ?? ''),
        ...kv('レベル', `Lv.${ch.level}`), ...kv('経験値', String(ch.experience ?? 0)), ...kv('HP / MP', `${ch.hp}/${d.max.hp} ・ ${ch.mp}/${d.max.mp}`),
        ...kv('未使用ステータスポイント', String(ch.unspent_stat_points)), ...kv('未使用スキルポイント', String(ch.unspent_skill_points)), ...kv('状態', ch.life_state === 'alive' ? '生存' : '死亡中'),
        ...kv('図鑑登録数', String(d.discovered_species))),
      h('h3', null, '付与'),
      h('label', null, '種類'), type, pickWrap, numWrap, h('div', { class: 'row', style: 'margin-top:0.6em' }, go),
      h('h3', null, `所持アイテム（${d.inventory.length}）`),
      d.inventory.length ? h('table', null, h('tbody', null, d.inventory.map((i: any) => h('tr', null, h('td', null, i.name), h('td', { class: 'num' }, String(i.qty)))))) : h('p', { class: 'muted' }, 'なし'),
      h('h3', null, `称号（${d.titles.length}）・装飾（${d.decorations.length}）`),
      h('p', null, [...d.titles.map((x: any) => x.name), ...d.decorations.map((x: any) => x.name)].join('、') || 'なし'),
      h('h3', null, `スキル（${d.skills.length}）`),
      h('p', null, d.skills.map((x: any) => x.name).join('、') || 'なし'));
    sync();
  };
  let tt = 0;
  term.oninput = () => { clearTimeout(tt); tt = window.setTimeout(() => { offset = 0; void load(); }, 300); };
  mount(el, h('div', { class: 'row' }, term),
    h('div', { class: 'admin-cols' },
      h('div', { class: 'scroll' }, h('table', null, h('thead', null, h('tr', null, h('th', null, '名前'), h('th', null, '種族'), h('th', { class: 'num' }, 'Lv'), h('th', null, '地域'), h('th', null, '状態'), h('th', null, '更新'))), list), pager),
      h('div', { class: 'scroll' }, detail)));
  await load();
}

// ---------------- assets ----------------
async function assetsTab(el: HTMLElement) {
  const r = await api<{ items: any[] }>('GET', '/admin/assets');
  const f = { file: h('input', { type: 'file', accept: 'image/png,image/webp,audio/ogg,audio/mpeg,audio/wav' }), asset_id: h('input', { placeholder: 'asset_id' }), author: h('input', { placeholder: '作者' }), source_url: h('input', { placeholder: '出典URL (https)' }), license: h('input', { placeholder: 'ライセンス (例: CC0)' }), license_verified_at: h('input', { type: 'date' }), modified: h('input', { type: 'checkbox', style: 'width:auto;min-height:0' }) };
  const up = h('button', { class: 'primary', disabled: !can('assets.write') }, '登録');
  up.onclick = busy(up, async () => {
    const file = f.file.files?.[0];
    if (!file) throw new Error('ファイルを選んでください');
    const fd = new FormData();
    fd.set('file', file);
    for (const k of ['asset_id', 'author', 'source_url', 'license', 'license_verified_at'] as const) fd.set(k, f[k].value);
    fd.set('modified', String(f.modified.checked));
    await api('POST', '/admin/assets', undefined, { raw: fd });
    toast('登録しました');
    await assetsTab(el);
  });
  mount(el, h('div', { class: 'admin-cols' },
    h('div', { class: 'scroll' }, h('table', null, h('thead', null, h('tr', null, h('th', null, 'ID'), h('th', null, '種類'), h('th', null, '作者'), h('th', null, 'ライセンス'), h('th', null, '確認日'), h('th', null, '状態'), h('th', null, ''))),
      h('tbody', null, r.items.map((a) => {
        const ar = h('button', { class: 'small', disabled: a.status !== 'active' || !can('assets.write') }, 'アーカイブ');
        ar.onclick = busy(ar, async () => { await api('POST', `/admin/assets/${a.asset_id}/archive`, {}); await assetsTab(el); });
        return h('tr', null, h('td', null, a.asset_id), h('td', null, a.kind), h('td', null, a.author), h('td', null, a.license), h('td', null, a.license_verified_at), h('td', null, a.status), h('td', null, ar));
      })))),
    h('div', { class: 'panel' }, h('h3', null, 'アセット登録'), h('p', { class: 'muted' }, 'ライセンス確認済みの素材のみ登録できます。作者・ライセンス・確認日は必須です。'),
      f.file, f.asset_id, f.author, f.source_url, f.license, h('label', null, 'ライセンス確認日'), f.license_verified_at, h('label', { class: 'row', style: 'color:var(--text)' }, f.modified, '改変あり'), h('div', { class: 'row', style: 'margin-top:0.5em' }, up))));
}

// ---------------- profile image moderation ----------------
async function imagesTab(el: HTMLElement) {
  const r = await api<{ items: { user_id: string }[] }>('GET', '/admin/profile-images?status=pending');
  const token = await getAccessToken();
  const rows = await Promise.all(r.items.map(async (x) => {
    const img = h('img', { style: 'width:96px;height:96px;object-fit:cover;border:1px solid var(--line)' });
    const res = await fetch(`${API_BASE}/api/v1/admin/profile-images/${x.user_id}`, { headers: { authorization: `Bearer ${token}` } });
    if (res.ok) img.src = URL.createObjectURL(await res.blob());
    const ok = h('button', { class: 'small primary' }, '承認');
    ok.onclick = busy(ok, async () => { await api('POST', `/admin/profile-images/${x.user_id}/approve`, {}); await imagesTab(el); });
    const ng = h('button', { class: 'small danger' }, '削除');
    ng.onclick = busy(ng, async () => { await api('POST', `/admin/profile-images/${x.user_id}/reject`, {}); await imagesTab(el); });
    return h('li', null, img, h('span', { class: 'grow muted' }, x.user_id), ok, ng);
  }));
  mount(el, h('h3', null, `確認待ち ${r.items.length}件`), h('ul', { class: 'list' }, rows.length ? rows : h('li', { class: 'muted' }, 'なし')));
}

// ---------------- roles ----------------
async function rolesTab(el: HTMLElement) {
  const r = await api<{ items: any[] }>('GET', '/admin/roles');
  const uid = h('input', { placeholder: 'ユーザーID (UUID)' });
  const role = h('select', null, ['editor', 'reviewer', 'admin', 'owner'].map((x) => h('option', { value: x }, x)));
  const grant = h('button', { class: 'primary' }, '付与');
  grant.onclick = busy(grant, async () => { await api('PUT', `/admin/roles/${uid.value.trim()}`, { role: role.value }); await rolesTab(el); });
  mount(el, h('table', null, h('tbody', null, r.items.map((x) => {
    const rm = h('button', { class: 'small danger', disabled: x.user_id === me!.user_id }, '剥奪');
    rm.onclick = busy(rm, async () => { await api('PUT', `/admin/roles/${x.user_id}`, { role: null }); await rolesTab(el); });
    return h('tr', null, h('td', null, x.user_id), h('td', null, x.role), h('td', null, fmtTime(x.granted_at)), h('td', null, rm));
  }))), h('div', { class: 'row', style: 'margin-top:1em' }, uid, role, grant),
  h('p', { class: 'muted' }, 'editor: 編集・インポート検証 / reviewer: 公開・停止・モデレーション / admin: 全操作（権限管理を除く） / owner: 権限管理'));
}

// ---------------- stats ----------------
async function statsTab(el: HTMLElement) {
  const r = await api<any>('GET', '/admin/stats');
  mount(el, h('div', { class: 'kv' },
    h('span', null, 'オンライン'), h('span', null, r.live ? String(r.live.online) : '取得不可'),
    h('span', null, 'ソーシャル接続'), h('span', null, r.live ? String(r.live.sockets) : '取得不可'),
    h('span', null, 'パーティ'), h('span', null, r.live ? String(r.live.parties) : '取得不可'),
    h('span', null, 'コンテンツ版'), h('span', null, String(r.content_revision)),
    h('span', null, '設定版'), h('span', null, String(r.config_version))),
  h('h3', { style: 'margin-top:1em' }, '公開中コンテンツ数'),
  h('table', null, h('tbody', null, Object.entries(r.published_counts).map(([k, v]) => h('tr', null, h('td', null, k), h('td', { class: 'num' }, String(v)))))),
  roomLoadPanel());
}

function roomLoadPanel() {
  const region = h('input', { placeholder: '地域ID (例: grassland)', value: 'grassland' });
  const out = h('tbody');
  const go = h('button', null, '部屋の負荷を表示');
  go.onclick = busy(go, async () => {
    const r = await api<{ rooms: { room_id: string; players: number; capacity: number; tick: { count: number; avg_interval_ms: number; max_interval_ms: number; late_ticks: number } }[] }>('GET', `/admin/rooms?region=${encodeURIComponent(region.value.trim())}`);
    mount(out, r.rooms.map((x) => h('tr', null, h('td', null, x.room_id), h('td', { class: 'num' }, `${x.players}/${x.capacity}`), h('td', { class: 'num' }, x.tick.avg_interval_ms.toFixed(1)), h('td', { class: 'num' }, String(x.tick.max_interval_ms)), h('td', { class: 'num' }, String(x.tick.late_ticks)))));
  });
  return h('div', null, h('h3', { style: 'margin-top:1em' }, '部屋の負荷'), h('div', { class: 'row' }, region, go),
    h('table', null, h('thead', null, h('tr', null, h('th', null, '部屋'), h('th', null, '人数'), h('th', null, 'tick間隔 平均ms'), h('th', null, '最大ms'), h('th', null, '遅延tick'))), out));
}

void start();
