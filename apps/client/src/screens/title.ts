// Title: guest start, login, account creation, linking, terms (§48).
import { api, ApiError } from '../api.ts';
import { getAccessToken, isAnonymous, signInEmail, signInGuest, signOut, signUpEmail, tokenForEmail, upgradeGuest } from '../auth.ts';
import { app, afterAuth, refreshMe, start } from '../main.ts';
import { busy, h, mount, toast } from '../ui/dom.ts';

type Mode = 'start' | 'login' | 'signup' | 'terms' | 'link';

export function showTitle(opts: { mode: Mode }) {
  const boot = app.boot!;
  const panel = h('div', { class: 'panel' });
  const screen = h('div', { class: 'screen' }, panel);
  mount(app.root, screen);

  const termsBlock = () => h('div', null,
    h('h3', null, `利用規約 (版 ${boot.terms_version})`),
    h('div', { class: 'panel', style: 'max-height:30vh;overflow:auto;white-space:pre-wrap;background:#111317' }, boot.terms_text));

  const render = (mode: Mode) => {
    if (mode === 'start') {
      const guest = h('button', { class: 'primary' }, 'ゲストで始める');
      guest.onclick = busy(guest, async () => { render('terms-guest' as Mode); });
      mount(panel,
        h('h1', null, '生物進化ゲーム'),
        h('p', { class: 'muted' }, '微生物・原始生命体から始まる生命を育て、進化させる2DトップダウンRPG'),
        h('div', { class: 'row', style: 'margin-top:1em' }, guest,
          h('button', { on: { click: () => render('login') } }, 'ログイン'),
          h('button', { on: { click: () => render('signup') } }, 'アカウント作成')),
        h('p', { class: 'muted', style: 'margin-top:1em' }, 'ゲストのデータはこの端末のログイン状態に保存されます。引き継ぐにはゲーム内の設定からアカウント連携を行ってください。'));
      return;
    }
    if ((mode as string) === 'terms-guest' || mode === 'terms') {
      const accept = h('button', { class: 'primary' }, '同意して開始');
      accept.onclick = busy(accept, async () => {
        if (!(await getAccessToken())) await signInGuest();
        await api('POST', '/guest/start', { accept_terms_version: boot.terms_version });
        await afterAuth();
      });
      mount(panel, termsBlock(),
        h('div', { class: 'row', style: 'margin-top:1em' },
          h('button', { on: { click: async () => { if (mode === 'terms') { await signOut(); } render('start'); } } }, '戻る'), accept));
      return;
    }
    if (mode === 'login' || mode === 'signup') {
      const email = h('input', { type: 'email', autocomplete: 'email', placeholder: 'mail@example.com' });
      const pass = h('input', { type: 'password', autocomplete: mode === 'login' ? 'current-password' : 'new-password' });
      const err = h('p', { class: 'error' });
      const go = h('button', { class: 'primary' }, mode === 'login' ? 'ログイン' : '作成');
      go.onclick = busy(go, async () => {
        err.textContent = '';
        try {
          if (mode === 'login') await signInEmail(email.value.trim(), pass.value);
          else {
            const r = await signUpEmail(email.value.trim(), pass.value);
            if (r.needsConfirmation) { err.textContent = '確認メールを送信しました。メール内のリンクで確認後にログインしてください。'; return; }
          }
          await afterAuth();
        } catch (e) { err.textContent = e instanceof Error ? e.message : String(e); }
      });
      mount(panel, h('h2', null, mode === 'login' ? 'ログイン' : 'アカウント作成'),
        h('label', null, 'メールアドレス'), email, h('label', null, 'パスワード'), pass, err,
        h('div', { class: 'row', style: 'margin-top:1em' }, h('button', { on: { click: () => render('start') } }, '戻る'), go));
      return;
    }
  };
  render(opts.mode);
}

/** Account linking for guests (§3): upgrade in place, or move guest data into an existing empty account. */
export function linkPanel(onDone: () => void): HTMLElement {
  const wrap = h('div');
  const guestNow = isAnonymous();
  if (!guestNow) {
    mount(wrap, h('p', null, 'このアカウントは連携済みです。'),
      h('button', { on: { click: async () => { await signOut(); location.reload(); } } }, 'ログアウト'));
    return wrap;
  }
  const email = h('input', { type: 'email', autocomplete: 'email' });
  const pass = h('input', { type: 'password', autocomplete: 'new-password' });
  const msg = h('p', { class: 'muted' });
  const upgrade = h('button', { class: 'primary' }, 'このデータで新規アカウント登録');
  upgrade.onclick = busy(upgrade, async () => {
    await upgradeGuest(email.value.trim(), pass.value);
    try {
      await api('POST', '/auth/link-guest', {});
      await refreshMe();
      toast('アカウント連携が完了しました');
      onDone();
    } catch (e) {
      if (e instanceof ApiError && e.code === 'AUTH_REQUIRED') msg.textContent = '確認メールを送信しました。メールのリンクで確認後、もう一度このボタンを押してください。';
      else throw e;
    }
  });
  const moveBtn = h('button', null, '既存アカウントへ移行');
  moveBtn.onclick = busy(moveBtn, async () => {
    const guestToken = await getAccessToken();
    const target = await tokenForEmail(email.value.trim(), pass.value); // guest session stays signed in until success
    try {
      const r = await api<{ moved_characters: number }>('POST', '/auth/link-guest', { guest_access_token: guestToken }, { token: target });
      await signInEmail(email.value.trim(), pass.value);
      toast(`移行しました (${r.moved_characters}体)`);
      await start();
    } catch (e) {
      if (e instanceof ApiError && e.code === 'CONFLICT') msg.textContent = '移行先のアカウントに既にキャラクターがあるため、自動で上書きしません。ゲストのデータはそのまま残っています。';
      else msg.textContent = e instanceof Error ? e.message : String(e);
    }
  });
  mount(wrap,
    h('p', null, 'ゲストのデータをメールアドレスのアカウントに連携します。'),
    h('label', null, 'メールアドレス'), email, h('label', null, 'パスワード'), pass, msg,
    h('div', { class: 'row', style: 'margin-top:0.8em' }, upgrade, moveBtn));
  return wrap;
}
