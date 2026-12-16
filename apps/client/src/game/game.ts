// Game screen: world canvas + HUD + input + room/hub connections + background/rotation/reconnect handling.
import { maybeShowFirstHelp } from '../ui/help.ts';
import type { MoveDir, HubServerMsg, PoiSnap, ServerMsg } from '@monster/shared';
import { INTERACT_RADIUS, STATUS_LABELS, shapeFromAsset } from '@monster/shared';
import { api } from '../api.ts';
import { app } from '../main.ts';
import { settings, onSettings } from '../settings.ts';
import { confirmDialog, dialog, h, mount, toast } from '../ui/dom.ts';
import { audio } from './audio.ts';
import { Input } from './input.ts';
import { HubConn, RoomConn } from './net.ts';
import { Renderer, type Snap } from './render.ts';
import { openMenu, closeMenu, menuOpen, refreshMenu } from '../menu/index.ts';
import { ChatBox } from './chat.ts';

export interface SkillInfo { skill_id: string; display_name: string; mp_cost?: number; cooldown_ms?: number; passive?: boolean; available?: boolean; description?: string; category?: string; attribute?: string; target_type?: string; range?: number; cast_time_ms?: number; acquired_method?: string; acquired_at?: string; equipped_slot?: number }

export interface GameState {
  characterId: string;
  character: any;
  skills: Map<string, SkillInfo>;
  room: RoomConn;
  hub: HubConn;
  renderer: Renderer;
  region: { id: string; name: string; kind: 'field' | 'dungeon'; dungeon: { dungeon_id: string; name: string; floor: number; floor_count: number; highest_floor: number } | null } | null;
  snap: Snap | null;
  party: { party_id: string; leader: string; members: { user_id: string; name: string; online: boolean }[] } | null;
  friends: { user_id: string; name: string; status: string; area: string | null; floor: number | null }[];
  duel: { duel_id: string; opponent: string; opponent_name: string } | null;
  chat: ChatBox;
  serverNow(): number;
}

export let G: GameState | null = null;

// per-frame HUD writes only touch the DOM when the value changes: rewriting a button's text every frame
// replaces the node under the finger and iPad Safari then drops the tap (調べる did nothing), and the
// constant style/layout work made movement stutter
const domCache = new WeakMap<HTMLElement, Map<string, string>>();
function memo(el: HTMLElement, key: string, v: string): boolean {
  let m = domCache.get(el);
  if (!m) { m = new Map(); domCache.set(el, m); }
  if (m.get(key) === v) return false;
  m.set(key, v); return true;
}
function setText(el: HTMLElement, v: string) { if (memo(el, '#text', v)) el.textContent = v; }
function setStyle(el: HTMLElement, prop: 'display' | 'width' | 'height', v: string) { if (memo(el, prop, v)) el.style[prop] = v; }

function nearestPoi(pois: PoiSnap[], x: number, y: number, inDungeon: boolean, keep?: string | null): PoiSnap | null {
  // the point already offered stays until the server's own reach (INTERACT_RADIUS + 0.4) is left: no flicker at the edge
  const held = keep ? pois.find((p) => p.id === keep) : undefined;
  if (held && Math.hypot(held.x + 0.5 - x, held.y + 0.5 - y) < INTERACT_RADIUS + 0.3) return held;
  let best: PoiSnap | null = null;
  let bd = INTERACT_RADIUS;
  for (const p of pois) {
    if (p.kind === 'boss') continue;
    if (p.kind === 'exit' && !inDungeon) continue; // field exits are walked through; dungeon floor exits use the button
    const d = Math.hypot(p.x + 0.5 - x, p.y + 0.5 - y);
    if (d < bd) { bd = d; best = p; }
  }
  return best;
}

export async function startGame(characterId: string) {
  audio.unlock();
  const canvas = h('canvas', { id: 'world', 'aria-label': 'ゲーム画面' });
  const minimap = h('canvas', { class: 'minimap', 'aria-label': 'ミニマップ', on: { click: () => openMenu('map') } });
  const hp = h('i', { style: 'background:var(--hp);width:0' });
  const mp = h('i', { style: 'background:var(--mp);width:0' });
  const ex = h('i', { style: 'background:var(--exp);width:0' });
  const lvl = h('span');
  const hpText = h('span', { class: 'muted' });
  const statusLine = h('div', { class: 'muted', style: 'font-size:0.85em' });
  const hudStatus = h('div', { class: 'hud-status' }, h('div', { class: 'row' }, lvl, h('span', { class: 'right' }, hpText)),
    h('div', { class: 'bar' }, hp), h('div', { class: 'bar' }, mp), h('div', { class: 'bar', style: 'height:5px' }, ex), statusLine);
  const areaName = h('div', { class: 'hud-top' }, '');
  // boss HP bar: shown only while a boss is hostile to this player (server sends its id in the snapshot)
  const bossName = h('span');
  const bossPct = h('span', { class: 'right muted' });
  const bossHp = h('i', { style: 'background:var(--hp);width:0' });
  const bossState = h('div', { class: 'muted boss-state' });
  const bossBar = h('div', { class: 'boss-bar', role: 'status', 'aria-label': 'ボスHP', style: 'display:none' }, h('div', { class: 'row' }, bossName, bossPct), h('div', { class: 'bar' }, bossHp), bossState);
  // 夢界: the four awakening conditions (achieved / not yet; answers are never shown here)
  const dreamLine = h('div', { class: 'dream-line', role: 'status', 'aria-label': '覚醒条件', style: 'display:none' });
  const connBadge = h('span', { class: 'warnc' });
  const menuBtn = h('button', { class: 'small', on: { click: () => { audio.ui(); openMenu(); } } }, 'メニュー');
  const chatBtn = h('button', { class: 'small', on: { click: () => chat.toggle() } }, 'チャット');
  const knob = h('i');
  const stick = h('div', { class: 'stick', 'aria-label': '移動スティック' }, knob);
  // the whole lower-left area accepts the stick; the drawn stick moves under the finger
  const stickZone = h('div', { class: 'stick-zone' }, stick);
  const attackBtn = h('button', { class: 'act attack', 'aria-label': '通常攻撃' }, h('span', { class: 'nm' }, '攻撃'));
  const dodgeBtn = h('button', { class: 'act dodge', 'aria-label': '回避' }, h('span', { class: 'nm' }, '回避'));
  const skillBtns = [0, 1, 2, 3].map((i) => h('button', { class: `act skill s${i}`, 'aria-label': `スキル${i + 1}` }, h('div', { class: 'cd', style: 'height:0' }), h('span', { class: 'nm' }, ''), h('span', { class: 'sub' }, '')));
  const actions = h('div', { class: 'actions' }, attackBtn, dodgeBtn, ...skillBtns);
  const interactBtn = h('button', { class: 'primary', style: 'display:none' }, '調べる');
  const escapeBtn = h('button', { style: 'display:none' }, '逃走');
  const restBtn = h('button', { style: 'display:none' }, '休息');
  const leaveBtn = h('button', { style: 'display:none' }, 'ダンジョンを出る');
  const surrenderBtn = h('button', { class: 'danger', style: 'display:none' }, '降参');
  const ctxBtns = h('div', { class: 'ctx-btns' }, interactBtn, restBtn, escapeBtn, leaveBtn, surrenderBtn);
  const chat = new ChatBox();
  const hud = h('div', { class: 'hud' }, hudStatus, areaName, dreamLine, bossBar, h('div', { class: 'hud-menu' }, connBadge, chatBtn, menuBtn), minimap, stickZone, actions, ctxBtns, chat.el);
  // shown until the first world snapshot arrives (connection, room transfer, reconnect)
  const loadingMsg = h('p', null, 'ワールドに接続しています');
  const loadingSub = h('p', { class: 'muted' }, '');
  const retryBtn = h('button', { class: 'primary', on: { click: () => { loadingStarted = performance.now(); room.reconnectNow(); } } }, '再接続');
  const backBtn = h('button', { on: { click: () => void backToSelect('') } }, 'キャラクター選択へ戻る');
  const loadingActions = h('div', { class: 'row', style: 'display:none;gap:8px;justify-content:center' }, retryBtn, backBtn);
  const loading = h('div', { class: 'loading-overlay', role: 'status' }, h('div', { class: 'panel' }, loadingMsg, loadingSub, loadingActions));
  let loadingStarted = performance.now();
  const root = h('div', { style: 'position:absolute;inset:0' }, canvas, hud, loading);
  mount(app.root, root);

  const renderer = new Renderer(canvas, minimap);
  const room = new RoomConn(characterId);
  const hub = new HubConn();
  const state: GameState = {
    characterId, character: null, skills: new Map(), room, hub, renderer, region: null, snap: null, party: null, friends: [], duel: null, chat,
    serverNow: () => performance.now() + renderer.offset,
  };
  G = state;
  (window as unknown as { __G: GameState }).__G = state; // read-only diagnostics hook used by E2E tests
  chat.bind(state);

  const applyHudVisibility = () => {
    hudStatus.style.display = settings.showHud ? '' : 'none';
    minimap.style.display = settings.showMinimap ? '' : 'none';
    chat.el.style.display = settings.showChat ? '' : 'none';
  };
  applyHudVisibility();
  onSettings(applyHudVisibility);

  // ---------- skills metadata for HUD ----------
  let skillsKey = '';
  const loadSkills = async () => {
    try {
      const r = await api<{ items: SkillInfo[] }>('GET', `/characters/${characterId}/skills`);
      state.skills = new Map(r.items.map((s) => [s.skill_id, s]));
    } catch { /* keep previous */ }
  };
  const onCharacter = (c: any) => {
    const prevSpecies = state.character?.species_id;
    const prevLevel = state.character?.level;
    state.character = c;
    const color = app.boot!.body_colors.find((b) => b.color_id === c.color_id)?.hex ?? '#888';
    const asset = String(c.species_asset_set_id ?? 'proc:blob');
    renderer.traits = Array.isArray(c.movement_traits) ? c.movement_traits : ['ground'];
    renderer.selfLook = { shape: shapeFromAsset(asset).shape, color };
    const key = JSON.stringify([Object.keys(c.skills).sort(), c.equipped]);
    if (key !== skillsKey) { skillsKey = key; void loadSkills(); }
    if (prevSpecies && prevSpecies !== c.species_id) audio.sfx('evolve');
    else if (prevLevel && c.level > prevLevel) audio.sfx('levelup');
    if (menuOpen()) refreshMenu();
  };

  // ---------- room messages ----------
  room.onMessage = (m: ServerMsg) => {
    switch (m.t) {
      case 'welcome':
        // sync the clock now: a pending death dialog can arrive before the first snapshot
        renderer.offset = m.server_now - performance.now();
        renderer.setMap(m.width, m.height, m.tiles, m.tile_set);
        renderer.pois = m.pois;
        state.region = { id: m.region_id, name: m.region_name, kind: m.kind, dungeon: m.dungeon };
        areaName.textContent = m.dungeon ? `${m.dungeon.name} ${m.dungeon.floor}階 / 最高${m.dungeon.highest_floor}階` : m.region_name;
        audio.playBgm(m.bgm ?? m.region_id);
        audio.ambient(m.kind === 'dungeon' ? 'cave' : 'field');
        void maybeShowFirstHelp();
        break;
      case 's':
        renderer.pushSnap(m);
        break;
      case 'tiles': renderer.setTiles(m.list); break;
      case 'pois': renderer.pois = m.pois; break;
      case 'self': onCharacter(m.character); break;
      case 'clock': renderer.period = m.period; renderer.weather = m.weather; break;
      case 'afx': renderer.fxe.attack(m, m.src === characterId); break;
      case 'fx':
        renderer.addFx(m.kind, m.x, m.y, m.value, m.text);
        if (m.kind === 'hit' || m.kind === 'crit' || m.kind === 'parry' || m.kind === 'dodge' || m.kind === 'miss') renderer.fxe.result(m.kind, m.x, m.y);
        if (m.target === characterId || m.kind === 'parry' || m.kind === 'crit' || m.kind === 'hit') audio.sfx(m.kind === 'hit' ? 'hit' : m.kind);
        break;
      case 'notice': toast(m.text, m.level === 'error' ? 'error' : m.level === 'warn' ? 'warn' : 'info'); break;
      case 'transfer':
        toast('移動しています');
        input.releaseAll();
        renderer.snaps = [];
        loadingStarted = performance.now();
        room.reconnectNow();
        break;
      case 'death': void deathDialog(m); break;
      case 'duel': onDuel(m); break;
      case 'chat': chat.add(m.channel, m.from_name, m.text, m.from); break;
      case 'item_result':
        if (!m.ok) toast(m.message ?? '使用できませんでした', 'warn'); else audio.sfx('heal');
        break;
      case 'dungeon_prompt': void dungeonPrompt(m); break;
      case 'exchange_prompt': void exchangePrompt(m); break;
      case 'puzzle': void puzzlePrompt(m); break;
      case 'kicked': toast(m.reason, 'warn', 6000); break;
      case 'pong': break;
    }
  };
  room.onState = (s, detail) => {
    connBadge.textContent = s === 'open' ? '' : s === 'reconnecting' ? '再接続中' : s === 'connecting' ? '接続中' : '切断';
    loadingSub.textContent = s === 'open' ? 'ワールドを読み込んでいます' : s === 'reconnecting' ? `再接続しています${detail ? `（${detail}）` : ''}` : s === 'connecting' ? 'サーバーに接続しています' : '';
    if (s === 'closed' && detail) { toast(detail, 'warn', 6000); void backToSelect(detail); }
  };

  hub.onMessage = (m: HubServerMsg) => {
    switch (m.t) {
      case 'presence': state.friends = m.friends; if (menuOpen()) refreshMenu(); break;
      case 'party': state.party = m.party; if (menuOpen()) refreshMenu(); break;
      case 'invite': void inviteDialog(m); break;
      case 'friend_request': toast(`${m.from_name || 'プレイヤー'} からフレンド申請が届きました`); break;
      case 'chat': chat.add(m.channel, m.from_name, m.text, m.from, m.to); break;
      case 'notice': toast(m.text); break;
    }
  };

  // ---------- dialogs ----------
  let deathOpen = false;
  async function deathDialog(m: Extract<ServerMsg, { t: 'death' }>) {
    if (deathOpen) return;
    deathOpen = true;
    audio.sfx('death');
    const remain = Math.max(0, Math.round((m.timeout_at - state.serverNow()) / 1000));
    const body = h('div', null,
      h('p', null, m.in_dungeon ? 'ダンジョン内で倒れました。復活アイテムを使わない場合、習得済みスキルを1つランダムに失い、保護されていない所持品の一部も失います。' : '倒れました。復活アイテムを使わない場合、習得済みスキルを1つランダムに失います。'),
      h('p', { class: 'muted' }, `${remain}秒以内に選ばない場合は自動で処理されます。`),
      m.options.length ? h('p', null, '使用できる復活アイテム:') : h('p', { class: 'muted' }, '復活アイテムを所持していません。'));
    const buttons = [...m.options.map((o) => ({ label: `${o.name}を使う`, value: o.item_id, kind: 'primary' })), { label: '拠点で再開', value: '__new__', kind: 'danger' }];
    const v = await dialog('死亡', body, buttons);
    deathOpen = false;
    if (v === '__new__') {
      const ok = await confirmDialog('拠点で再開', h('p', null, m.in_dungeon ? '習得済みスキルのうち1つをランダムに失い、保護されていない所持品の一部も失って拠点で再開します。種族の固有スキル、レベル、能力配分、図鑑・実績はそのまま残ります。' : '習得済みスキルのうち1つをランダムに失い、拠点で再開します。種族の固有スキル、レベル、能力配分、所持品、図鑑・実績はそのまま残ります。'), '再開する');
      if (!ok) return void deathDialog(m);
      room.send({ t: 'revive', item_id: null });
    } else room.send({ t: 'revive', item_id: v });
  }

  function onDuel(m: Extract<ServerMsg, { t: 'duel' }>) {
    if (m.state === 'challenged') {
      void (async () => {
        const v = await dialog('決闘の申請', h('div', null, h('p', null, `${m.opponent_name} から決闘を申し込まれました。`), h('p', { class: 'muted' }, '決闘は無罰則です。敗北してもアイテム・経験値・成長データは失われません。')), [{ label: '断る', value: 'no' }, { label: '受ける', value: 'yes', kind: 'primary' }]);
        room.send(v === 'yes' ? { t: 'duel_accept', duel_id: m.duel_id } : { t: 'duel_decline', duel_id: m.duel_id });
      })();
    } else if (m.state === 'started') {
      state.duel = { duel_id: m.duel_id, opponent: m.opponent, opponent_name: m.opponent_name };
      toast(`${m.opponent_name} との決闘開始（無罰則）`);
    } else {
      state.duel = null;
      if (m.state === 'ended') toast(m.winner === characterId ? '決闘に勝利しました' : '決闘が終了しました');
      if (m.state === 'declined') toast(`${m.opponent_name} は決闘を断りました`);
    }
  }

  async function inviteDialog(m: Extract<HubServerMsg, { t: 'invite' }>) {
    const v = await dialog('パーティ招待', h('p', null, `${m.from_name || 'プレイヤー'} からパーティに招待されました。`), [{ label: '断る', value: 'no' }, { label: '参加する', value: 'yes', kind: 'primary' }]);
    try {
      await api('POST', `/parties/${m.party_id}/${v === 'yes' ? 'accept' : 'decline'}`, {});
      if (v === 'yes') toast('パーティに参加しました');
    } catch (e) { toast(e instanceof Error ? e.message : String(e), 'error'); }
  }

  async function puzzlePrompt(m: Extract<ServerMsg, { t: 'puzzle' }>) {
    const body = h('div', null, m.lines.map((l) => h('p', null, l)));
    const v = await dialog(m.title, body, m.options.map((o) => ({ label: o.label, value: o.id, kind: o.id ? 'primary' : undefined })));
    if (m.key && v) room.send({ t: 'puzzle_answer', key: m.key, choice: v });
  }

  // 核交換所 (owner exception 2026-12-16): 同ランク2個 or 1つ上のランク1個 → 同ランクの好きな核1個. The server re-checks everything.
  async function exchangePrompt(m: Extract<ServerMsg, { t: 'exchange_prompt' }>) {
    let cat: { ranks: string[]; cores: { item_id: string; display_name: string; rank: string }[] };
    try { cat = await api('GET', `/characters/${characterId}/core-exchange`); } catch (e) { toast(e instanceof Error ? e.message : String(e), 'error'); return; }
    const byId = new Map(cat.cores.map((c) => [c.item_id, c]));
    const rankOf = (id: string) => cat.ranks.indexOf(byId.get(id)?.rank ?? '');
    const owned = m.owned.filter((o) => byId.has(o.item_id)).sort((a, b) => rankOf(a.item_id) - rankOf(b.item_id));
    if (!owned.length) {
      await dialog(m.label, h('p', null, '交換できる進化核を持っていません。同じランクの核2個、または1つ上のランクの核1個で、同じランクの好きな核1個と交換します。'), [{ label: '閉じる', value: '' }]);
      return;
    }
    const label = (id: string) => `${byId.get(id)!.display_name}（${byId.get(id)!.rank}）`;
    const mode = h('select', null, h('option', { value: '2' }, '同じランクの核を2個渡す'), h('option', { value: '1' }, '1つ上のランクの核を1個渡す'));
    const give1 = h('select', null, owned.map((o) => h('option', { value: o.item_id }, `${label(o.item_id)} 所持${o.qty}`)));
    const give2 = h('select');
    const give2Label = h('span', null, '2個目');
    const filter = h('input', { placeholder: '受け取る核を名前で絞り込む' });
    const want = h('select');
    const note = h('p', { class: 'muted' });
    const refresh = () => {
      const two = mode.value === '2';
      const r1 = rankOf(give1.value);
      give2.style.display = two ? '' : 'none';
      give2Label.style.display = two ? '' : 'none';
      if (two) {
        const keep = give2.value;
        mount(give2, owned.filter((o) => rankOf(o.item_id) === r1 && (o.item_id !== give1.value || o.qty >= 2)).map((o) => h('option', { value: o.item_id, selected: o.item_id === keep }, `${label(o.item_id)} 所持${o.qty}`)));
      }
      const target = two ? r1 : r1 - 1;
      const text = filter.value.trim();
      const keepW = want.value;
      const opts = target < 0 ? [] : cat.cores.filter((c) => rankOf(c.item_id) === target && c.item_id !== give1.value && (!two || c.item_id !== give2.value) && (!text || c.display_name.includes(text)));
      mount(want, opts.map((c) => h('option', { value: c.item_id, selected: c.item_id === keepW }, label(c.item_id))));
      if (target < 0) note.textContent = 'Nランクの核は1個では交換できません。2個渡してください。';
      else if (two && !give2.value) note.textContent = `同じランク（${cat.ranks[r1]}）の核があと1個必要です。`;
      else note.textContent = `受け取れるのは${cat.ranks[target]}ランクの核です（${opts.length}種）。`;
    };
    mode.onchange = refresh; give1.onchange = refresh; give2.onchange = refresh; filter.oninput = refresh;
    refresh();
    const body = h('div', { class: 'exchange' },
      h('p', null, '同じランクの進化核2個、または1つ上のランクの進化核1個を渡すと、同じランクの好きな進化核1個と交換します。神格の核は交換できません。'),
      h('div', { class: 'kv' }, h('span', null, '渡し方'), mode, h('span', null, '渡す核'), give1, give2Label, give2, h('span', null, '受け取る核'), h('div', null, filter, want)),
      note);
    const v = await dialog(m.label, body, [{ label: 'やめる', value: '' }, { label: '交換する', value: 'go', kind: 'primary' }]);
    if (v !== 'go') return;
    const give = mode.value === '2' ? [give1.value, give2.value] : [give1.value];
    if (!want.value || give.some((g) => !g)) { toast('交換する核を選んでください', 'error'); return; }
    room.send({ t: 'core_exchange', give, want: want.value });
  }

  async function dungeonPrompt(m: Extract<ServerMsg, { t: 'dungeon_prompt' }>) {
    const maxStart = m.can_start_from_highest ? Math.max(1, Math.min(m.highest_floor, m.floor_count)) : 1;
    const floors = Array.from({ length: maxStart }, (_, i) => i + 1);
    const body = h('div', null, h('p', null, `全${m.floor_count}階 / 最高到達 ${m.highest_floor}階`), h('p', { class: 'muted' }, 'ダンジョン内に回復地点はありません。脱出は入口へ戻る・脱出アイテム・能力転移・特殊出口のいずれかです。'));
    const v = await dialog(m.name, body, [{ label: 'やめる', value: '' }, ...floors.map((f) => ({ label: `${f}階から入る`, value: String(f), kind: 'primary' }))]);
    if (v) room.send({ t: 'dungeon_enter', dungeon_id: m.dungeon_id, floor: Number(v) });
  }

  // ---------- input ----------
  let seq = 0;
  const input = new Input(stick, knob, {
    move: (d: MoveDir | null, a?: number) => { renderer.setMove(d, a); room.send({ t: 'move', dir: d, ...(a !== undefined ? { a: Math.round(a * 1000) / 1000 } : {}), seq: ++seq }); },
    attack: (down) => { if (down) audio.sfx('attack'); room.send({ t: 'attack', down, seq: ++seq, at: state.serverNow() }); },
    dodge: (d, a) => room.send({ t: 'dodge', dir: d, ...(a !== undefined ? { a } : {}), seq: ++seq, at: state.serverNow() }),
    skill: (slot) => useSkill(slot),
    interact: () => room.send({ t: 'interact' }),
    menu: () => (menuOpen() ? closeMenu() : openMenu()),
    chat: () => chat.focus(),
  }, stickZone);
  input.bindAction(attackBtn, () => { audio.unlock(); audio.sfx('attack'); room.send({ t: 'attack', down: true, seq: ++seq, at: state.serverNow() }); }, () => room.send({ t: 'attack', down: false, seq: ++seq }));
  input.bindAction(dodgeBtn, () => { audio.sfx('dodge'); room.send({ t: 'dodge', dir: input.dir, ...(input.ang !== undefined ? { a: input.ang } : {}), seq: ++seq, at: state.serverNow() }); });
  skillBtns.forEach((b, i) => input.bindAction(b, () => useSkill(i)));
  // sent on touch-down like 攻撃: never lost to a re-render or to the double-tap guard
  interactBtn.addEventListener('pointerdown', (e) => { e.preventDefault(); room.send({ t: 'interact' }); });
  let shownPoi: string | null = null;
  escapeBtn.onclick = () => room.send({ t: 'escape' });
  restBtn.onclick = () => room.send({ t: 'base_rest' });
  leaveBtn.onclick = async () => { if (await confirmDialog('ダンジョンを出る', h('p', null, '入口へ戻ります。'), '出る')) room.send({ t: 'dungeon_leave' }); };
  surrenderBtn.onclick = async () => { if (await confirmDialog('降参', h('p', null, '決闘に降参します（無罰則）。'), '降参する')) room.send({ t: 'duel_surrender' }); };

  function useSkill(slot: number) {
    const id = state.character?.equipped?.[slot];
    if (!id) return;
    if (id.startsWith('item:')) { room.send({ t: 'skill', slot, seq: ++seq }); return; }
    const sk = state.skills.get(id);
    if (sk?.passive) { toast('パッシブスキルは常時発動です'); return; }
    room.send({ t: 'skill', slot, seq: ++seq });
  }

  // tap another player to challenge a duel
  canvas.addEventListener('pointerup', (e) => {
    const st = state.snap;
    if (!st) return;
    const r = canvas.getBoundingClientRect();
    const w = renderer.toWorld(e.clientX - r.left, e.clientY - r.top);
    const target = st.p.find((p) => Math.hypot(p.x - w.x, p.y - w.y) < 0.7 && !p.dead);
    if (!target || state.duel) return;
    void (async () => {
      const ok = await confirmDialog('決闘を申し込む', h('div', null, h('p', null, `${target.name ?? 'プレイヤー'} に決闘を申し込みますか。`), h('p', { class: 'muted' }, '相手の承認後に開始します。決闘は無罰則です。')), '申し込む');
      if (ok) room.send({ t: 'duel_challenge', target: target.id });
    })();
  });

  // ---------- frame loop & HUD ----------
  let raf = 0;
  const loop = () => {
    raf = requestAnimationFrame(loop);
    renderer.rtt = room.rtt;
    const st = renderer.frame();
    state.snap = st;
    if (!st) {
      setStyle(loading, 'display', '');
      const waited = performance.now() - loadingStarted;
      setText(loadingMsg, waited > 12000 ? '接続に時間がかかっています' : 'ワールドに接続しています');
      setStyle(loadingActions, 'display', waited > 12000 ? 'flex' : 'none');
      return;
    }
    setStyle(loading, 'display', 'none');
    const you = st.you;
    const c = state.character;
    setStyle(hp, 'width', `${(you.hp / Math.max(1, you.max_hp)) * 100}%`);
    setStyle(mp, 'width', `${(you.mp / Math.max(1, you.max_mp)) * 100}%`);
    setText(hpText, `HP ${Math.ceil(you.hp)}/${you.max_hp}  MP ${Math.floor(you.mp)}/${you.max_mp}`);
    if (c) {
      setText(lvl, `${c.name}  Lv.${c.level}`);
      setStyle(ex, 'width', `${c.level >= app.boot!.rules.max_level ? 100 : (c.experience / Math.max(1, c.exp_to_next)) * 100}%`);
    }
    setText(statusLine, [you.in_combat ? '戦闘中' : '', you.at_base ? '拠点' : '', you.statuses.length ? you.statuses.map((s) => STATUS_LABELS[s] ?? s).join(' ') : '', state.duel ? `決闘中: ${state.duel.opponent_name}` : '', c?.pvp_enabled ? 'PvP ON' : ''].filter(Boolean).join(' / '));
    const boss = you.boss ? st.e.find((e) => e.id === you.boss) : undefined;
    setStyle(bossBar, 'display', boss && !you.dead ? '' : 'none');
    document.body.classList.toggle('boss-on', !!boss && !you.dead);
    if (boss) {
      setText(bossName, `${boss.name ?? '未確認のボス'}  Lv.${boss.level}`);
      const pct = Math.max(0, Math.min(100, boss.hp_pct * 100));
      setText(bossPct, `${Math.ceil(pct)}%`);
      setStyle(bossHp, 'width', `${pct}%`);
      setText(bossState, you.boss_state ? `状態: ${you.boss_state}${you.boss_state === '不滅' ? '（HP1で固定。覚醒条件を満たすまで倒せない）' : ''}` : '');
      setStyle(bossState, 'display', you.boss_state ? '' : 'none');
    }
    const dr = you.dream;
    const rl = you.rlyeh;
    setStyle(dreamLine, 'display', (dr || rl) && !you.dead ? '' : 'none');
    if (dr) setText(dreamLine, `覚醒条件  残響 ${dr.echo ? '達成' : '未'} / 月 ${dr.moon ? '達成' : '未'} / 祭壇 ${dr.altar ? '達成' : '未'} / 現実の断片 ${dr.shards}/${dr.shards_needed}`);
    if (rl && !you.dead) {
      // 探索目的とギミック進行数（資料22 §10）: found things only; the tide is shown in words, never by colour alone
      const pr = rl.progress, ok = (b: boolean) => (b ? '済' : '未');
      const parts = rl.kind && rl.kind !== 'cthulhu' ? [rl.title] : [rl.title, `記録片 ${pr.records}/${pr.records_needed}`, `潮汐機関 ${ok(pr.tide)}`, `星辰 ${ok(pr.star)}`, `認識 ${ok(pr.perception)}`,
        `錨点 潮${ok(pr.anchors.tide)}・星${ok(pr.anchors.star)}・記憶${ok(pr.anchors.memory)}`];
      const sm = rl.storm;
      if (sm) {
        // 雷電支力 is a number and a word, never a colour alone
        parts.push(`${sm.label} ${sm.value}/100${sm.overload ? '（帯電過多: 回避で放電）' : sm.high ? '（高: 雷の被ダメージ増加）' : ''}`);
        if (sm.wedges) parts.push(`嵐の楔 ${sm.wedges.found}/${sm.wedges.total}`);
        if (sm.time_left_ms !== null) { const t = Math.ceil(sm.time_left_ms / 1000); parts.push(`残り ${Math.floor(t / 60)}:${String(t % 60).padStart(2, '0')}`); }
      }
      if (rl.tide) parts.push(`潮: ${rl.tide.phase}${rl.tide.next ? `（まもなく${rl.tide.next}）` : ''}`);
      if (rl.aligned !== null) parts.push(`光: ${rl.aligned ? '一直線' : 'ずれている'}`);
      if (rl.sealed) parts.push('封印柱: 未起動');
      if (rl.san) parts.push(`SAN ${Math.floor(rl.san.value)}/100（${rl.san.label}）${rl.san.low_mdef ? ' 魔法防御不足' : ''}${rl.san.skill ? ' 神に謁見せしもの: 有効' : ''}${rl.san.reason ? ` 直近: ${rl.san.reason}` : ''}`);
      setText(dreamLine, parts.join('  /  '));
    }
    const now = st.now;
    skillBtns.forEach((b, i) => {
      const id = c?.equipped?.[i] as string | null | undefined;
      const sk = id ? state.skills.get(id) : undefined;
      const nm = b.querySelector('.nm') as HTMLElement, sub = b.querySelector('.sub') as HTMLElement, cd = b.querySelector('.cd') as HTMLElement;
      b.classList.toggle('empty', !id);
      const it = id?.startsWith('item:') ? (you.slot_items?.[id] ?? { name: '…', qty: 0 }) : undefined;
      setText(nm, it ? it.name : sk?.display_name ?? (id ? '…' : '空き'));
      const ready = id ? (c?.cooldowns?.[id] ?? 0) : 0;
      const left = Math.max(0, ready - now);
      const cdTotal = it ? 1000 : sk?.cooldown_ms ?? 1;
      setStyle(cd, 'height', left > 0 ? `${Math.min(100, (left / cdTotal) * 100)}%` : '0');
      const noMp = !!sk && (sk.mp_cost ?? 0) > you.mp;
      b.classList.toggle('nomp', noMp);
      b.classList.toggle('nomp', it ? it.qty < 1 : noMp);
      if (it) { setText(sub, left > 0 ? `${(left / 1000).toFixed(1)}秒` : `残り${it.qty}`); return; }
      setText(sub, !sk ? '' : sk.passive ? '常時' : left > 0 ? `${(left / 1000).toFixed(1)}秒` : noMp ? 'MP不足' : `MP${sk.mp_cost ?? 0}`);
    });
    const poi = nearestPoi(renderer.pois, you.x, you.y, state.region?.kind === 'dungeon', shownPoi);
    shownPoi = poi && !you.dead && poi.kind !== 'base' ? poi.id : null;
    setStyle(interactBtn, 'display', poi && !you.dead && poi.kind !== 'base' ? '' : 'none');
    if (poi) setText(interactBtn, poi.kind === 'dungeon' ? '入場' : poi.kind === 'stairs' ? '次の階層へ' : poi.kind === 'treasure' || poi.kind === 'hidden' ? '開ける' : poi.kind === 'special_exit' ? '特殊出口' : poi.kind === 'exchange' ? '話す' : poi.kind === 'exit' ? poi.label : '調べる');
    setStyle(escapeBtn, 'display', you.in_combat && !you.dead && !state.duel ? '' : 'none');
    setStyle(restBtn, 'display', you.at_base && !you.dead && !you.in_combat ? '' : 'none');
    setStyle(leaveBtn, 'display', state.region?.kind === 'dungeon' && !you.dead ? '' : 'none');
    setStyle(surrenderBtn, 'display', state.duel ? '' : 'none');
    const bossNear = st.e.some((e) => e.boss && Math.hypot(e.x - you.x, e.y - you.y) < 12);
    audio.playBgm(state.region ? (state.region.dungeon?.dungeon_id ?? state.region.id) : null, bossNear);
  };
  raf = requestAnimationFrame(loop);

  // ---------- lifecycle: rotation, background, foreground ----------
  const onResize = () => renderer.resize();
  window.addEventListener('resize', onResize);
  window.addEventListener('orientationchange', onResize);
  const onVis = () => {
    if (document.hidden) {
      input.releaseAll();
      hub.status(true);
      audio.suspend();
    } else {
      audio.resume();
      hub.status(false);
      if (room.state !== 'open') room.reconnectNow();
      else room.send({ t: 'resync' });
      if (hub.state !== 'open') hub.reconnectNow();
    }
  };
  document.addEventListener('visibilitychange', onVis);
  window.addEventListener('blur', () => input.releaseAll());
  window.addEventListener('online', () => { if (room.state !== 'open') room.reconnectNow(); if (hub.state !== 'open') hub.reconnectNow(); });

  async function backToSelect(reason: string) {
    cancelAnimationFrame(raf);
    room.stop(); hub.stop(); input.destroy();
    audio.stopBgm(); audio.ambient(null);
    window.removeEventListener('resize', onResize);
    document.removeEventListener('visibilitychange', onVis);
    document.body.classList.remove('boss-on');
    G = null;
    const { start } = await import('../main.ts');
    await start(); // reloads boot: maintenance / read-only notices are shown there
    if (reason) toast(reason, 'warn', 6000);
  }
  (state as any).exit = () => backToSelect('');

  // initial data then connect
  try {
    const r = await api<{ character: any }>('GET', `/characters/${characterId}`);
    onCharacter(r.character);
  } catch (e) { toast(e instanceof Error ? e.message : String(e), 'error'); }
  void room.connect();
  void hub.connect();
}

export function exitGame() { (G as any)?.exit?.(); }
