// Friends (search, request, accept, decline, remove, status), party (4: invite/accept/leave/kick/disband), blocks.
import { api } from '../api.ts';
import { app } from '../main.ts';
import { G } from '../game/game.ts';
import { busy, confirmDialog, h, mount, toast } from '../ui/dom.ts';

const STATUS: Record<string, string> = { online: 'オンライン', away: '離席', offline: 'オフライン', exploring: '探索中', field: '探索中', combat: '戦闘中', boss: 'ボス戦中', pvp: 'PvP中', dungeon: 'ダンジョン', base: '拠点', party: 'パーティで探索中', dead: '死亡中' };

export async function renderSocial(el: HTMLElement) {
  let sub: 'friends' | 'party' | 'blocks' = (el.dataset.sub as any) || 'friends';
  const tabs = h('div', { class: 'tabs' });
  const area = h('div', { style: 'margin-top:0.8em' });
  const show = async () => {
    el.dataset.sub = sub;
    mount(tabs, ([['friends', 'フレンド'], ['party', 'パーティ'], ['blocks', 'ブロック']] as const).map(([k, n]) => h('button', { class: sub === k ? 'on' : '', on: { click: () => { sub = k; void show(); } } }, n)));
    mount(area, h('p', { class: 'muted' }, '読み込み中'));
    try {
      if (sub === 'friends') await friends(area, show);
      else if (sub === 'party') await party(area, show);
      else await blocks(area, show);
    } catch (e) { mount(area, h('p', { class: 'error' }, e instanceof Error ? e.message : String(e))); }
  };
  mount(el, tabs, area);
  await show();
}

async function friends(area: HTMLElement, reload: () => Promise<void>) {
  const r = await api<any>('GET', '/friends');
  const q = h('input', { placeholder: 'キャラクター名で検索', maxlength: 16 });
  const results = h('ul', { class: 'list' });
  const search = h('button', null, '検索');
  search.onclick = busy(search, async () => {
    const s = await api<{ items: { user_id: string; name: string }[] }>('GET', `/players/search?name=${encodeURIComponent(q.value.trim())}`);
    mount(results, s.items.length ? s.items.map((p) => {
      const add = h('button', { class: 'small' }, '申請');
      add.onclick = busy(add, async () => { await api('POST', '/friends/requests', { target_user_id: p.user_id }); toast('フレンド申請を送りました'); await reload(); });
      const block = h('button', { class: 'small danger' }, 'ブロック');
      block.onclick = busy(block, async () => { if (await confirmDialog('ブロック', h('p', null, `${p.name} をブロックします。チャット・招待・申請が届かなくなり、フレンド関係も解除されます。`), 'ブロック')) { await api('POST', '/blocks', { target_user_id: p.user_id }); toast('ブロックしました'); await reload(); } });
      return h('li', null, h('span', { class: 'grow' }, p.name), add, block);
    }) : h('li', { class: 'muted' }, '見つかりませんでした'));
  });
  const friendRows = r.friends.map((f: any) => {
    const msg = h('button', { class: 'small', on: { click: () => G?.chat.setPrivateTarget(f.user_id, f.name) } }, 'メッセージ');
    const inv = h('button', { class: 'small' }, '招待');
    inv.onclick = busy(inv, async () => { await partyInvite(f.user_id); });
    const rm = h('button', { class: 'small danger' }, '解除');
    rm.onclick = busy(rm, async () => { if (await confirmDialog('フレンド解除', h('p', null, `${f.name} とのフレンドを解除します。`), '解除')) { await api('DELETE', `/friends/${f.user_id}`); await reload(); } });
    const where = f.status === 'offline' ? '' : [f.area, f.floor ? `${f.floor}階` : ''].filter(Boolean).join(' ');
    return h('li', null, h('div', { class: 'grow' }, h('div', null, f.name || '(名前未設定)'), h('div', { class: 'muted', style: 'font-size:0.85em' }, `${STATUS[f.status] ?? f.status}${where ? ` / ${where}` : ''}`)), msg, inv, rm);
  });
  mount(area, h('div', { class: 'cols' },
    h('div', null,
      h('h3', null, `フレンド ${r.friends.length} / ${r.limit}`),
      h('ul', { class: 'list' }, friendRows.length ? friendRows : h('li', { class: 'muted' }, 'フレンドはいません')),
      h('p', { class: 'muted' }, '表示されるのはオンライン状態・エリア名・ダンジョン階層のみです。')),
    h('div', null,
      h('h3', null, '受信した申請'),
      h('ul', { class: 'list' }, r.incoming.length ? r.incoming.map((x: any) => {
        const ok = h('button', { class: 'small primary' }, '承認');
        ok.onclick = busy(ok, async () => { await api('POST', `/friends/requests/${x.request_id}/accept`, {}); toast('フレンドになりました'); await reload(); });
        const ng = h('button', { class: 'small' }, '拒否');
        ng.onclick = busy(ng, async () => { await api('POST', `/friends/requests/${x.request_id}/decline`, {}); await reload(); });
        return h('li', null, h('span', { class: 'grow' }, x.name || 'プレイヤー'), ok, ng);
      }) : h('li', { class: 'muted' }, 'なし')),
      h('h3', { style: 'margin-top:1em' }, '送信した申請'),
      h('ul', { class: 'list' }, r.outgoing.length ? r.outgoing.map((x: any) => {
        const cancel = h('button', { class: 'small' }, '取消');
        cancel.onclick = busy(cancel, async () => { await api('POST', `/friends/requests/${x.request_id}/cancel`, {}); await reload(); });
        return h('li', null, h('span', { class: 'grow' }, x.name || 'プレイヤー'), cancel);
      }) : h('li', { class: 'muted' }, 'なし')),
      h('h3', { style: 'margin-top:1em' }, 'プレイヤー検索'), h('div', { class: 'row' }, q, search), results)));
}

async function partyInvite(userId: string) {
  let p = (await api<{ party: any }>('GET', '/parties/current')).party;
  if (!p) p = (await api<{ party: any }>('POST', '/parties', {})).party;
  await api('POST', `/parties/${p.party_id}/invite`, { target_user_id: userId });
  toast('招待を送りました');
}

async function party(area: HTMLElement, reload: () => Promise<void>) {
  const p = (await api<{ party: any }>('GET', '/parties/current')).party;
  const me = app.me!.user_id;
  if (!p) {
    const create = h('button', { class: 'primary' }, 'パーティを作成');
    create.onclick = busy(create, async () => { await api('POST', '/parties', {}); await reload(); });
    mount(area, h('p', null, 'パーティに参加していません。'), h('p', { class: 'muted' }, `最大${app.boot!.rules.party_max_members}人。撃破経験値は近くにいるメンバーで均等に分配されます。`), create);
    return;
  }
  const leader = p.leader === me;
  const leave = h('button', null, '離脱');
  leave.onclick = busy(leave, async () => { if (await confirmDialog('パーティ離脱', h('p', null, leader ? 'リーダーが離脱すると残りのメンバーにリーダーが移ります。' : 'パーティから離脱します。'), '離脱')) { await api('POST', `/parties/${p.party_id}/leave`, {}); await reload(); } });
  const disband = h('button', { class: 'danger', disabled: !leader }, '解散');
  disband.onclick = busy(disband, async () => { if (await confirmDialog('パーティ解散', h('p', null, '全員をパーティから外します。'), '解散')) { await api('POST', `/parties/${p.party_id}/disband`, {}); await reload(); } });
  mount(area,
    h('h3', null, `パーティ ${p.members.length} / ${app.boot!.rules.party_max_members}`),
    h('ul', { class: 'list' }, p.members.map((m: any) => {
      const kick = leader && m.user_id !== me ? h('button', { class: 'small danger' }, '除名') : null;
      if (kick) kick.onclick = busy(kick, async () => { if (await confirmDialog('除名', h('p', null, `${m.name} をパーティから外します。`), '除名')) { await api('POST', `/parties/${p.party_id}/kick`, { target_user_id: m.user_id }); await reload(); } });
      return h('li', null, h('span', { class: 'grow' }, `${m.name || 'メンバー'}${m.user_id === p.leader ? '（リーダー）' : ''}`), h('span', { class: 'muted' }, m.online ? 'オンライン' : 'オフライン'), kick);
    })),
    h('p', { class: 'muted' }, '招待はフレンド一覧から行えます。'),
    h('div', { class: 'row', style: 'margin-top:0.8em' }, leave, disband));
}

async function blocks(area: HTMLElement, reload: () => Promise<void>) {
  const r = await api<{ items: { user_id: string; name: string }[] }>('GET', '/blocks');
  mount(area, h('ul', { class: 'list' }, r.items.length ? r.items.map((b) => {
    const un = h('button', { class: 'small' }, '解除');
    un.onclick = busy(un, async () => { await api('DELETE', `/blocks/${b.user_id}`); toast('ブロックを解除しました'); await reload(); });
    return h('li', null, h('span', { class: 'grow' }, b.name || 'プレイヤー'), un);
  }) : h('li', { class: 'muted' }, 'ブロックしているプレイヤーはいません')),
  h('p', { class: 'muted' }, 'ブロックを解除しても、過去の申請やチャットは復活しません。'));
}
