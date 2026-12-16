// Menu 「AI」 tab (owner request 2026-12-16): ask the in-game assistant about the game.
// The conversation lives only in memory for this session (never stored as progress data).
import { api, ApiError } from '../api.ts';
import { G } from '../game/game.ts';
import { h, mount } from '../ui/dom.ts';

interface Turn { role: 'user' | 'assistant'; text: string; error?: boolean }
const turns: Turn[] = [];
let pending = false;

export function renderAssistant(el: HTMLElement) {
  const log = h('div', { class: 'ai-log' });
  const input = h('textarea', { class: 'ai-input', rows: '2', maxlength: '600', placeholder: '例: 次はどこで何を倒せばいい？ 進化に必要なものは？' }) as HTMLTextAreaElement;
  const send = h('button', { class: 'primary' }, '送信');
  const clear = h('button', null, '会話を消す');
  const note = h('p', { class: 'muted' }, 'ゲーム内のことに答えます。答えはまちがえることがあるので、大事なことはステータスや図鑑でも確かめてください。');

  const draw = () => {
    mount(log, turns.length
      ? turns.map((t) => h('div', { class: `ai-msg ${t.role}${t.error ? ' error' : ''}` }, h('span', { class: 'ai-who' }, t.role === 'user' ? 'あなた' : 'AI'), h('div', { class: 'ai-text' }, t.text)))
      : [h('p', { class: 'muted' }, '質問を入力してください。')]);
    if (pending) log.appendChild(h('div', { class: 'ai-msg assistant' }, h('span', { class: 'ai-who' }, 'AI'), h('div', { class: 'ai-text muted' }, '調べています…')));
    log.scrollTop = log.scrollHeight;
    send.toggleAttribute('disabled', pending);
  };

  const ask = async () => {
    const q = input.value.trim();
    if (!q || pending || !G) return;
    const history = turns.filter((t) => !t.error).slice(-12).map((t) => ({ role: t.role, text: t.text }));
    turns.push({ role: 'user', text: q });
    input.value = '';
    pending = true;
    draw();
    try {
      const r = await api<{ answer: string }>('POST', '/assistant', { character_id: G.characterId, question: q, history });
      turns.push({ role: 'assistant', text: r.answer });
    } catch (e) {
      turns.push({ role: 'assistant', text: e instanceof ApiError ? e.message : 'AIが応答できませんでした', error: true });
    } finally {
      pending = false;
      if (log.isConnected) draw();
    }
  };
  send.onclick = () => void ask();
  input.onkeydown = (ev) => { if (ev.key === 'Enter' && !ev.shiftKey && !ev.isComposing) { ev.preventDefault(); void ask(); } };
  clear.onclick = () => { if (!pending) { turns.length = 0; draw(); } };

  mount(el, h('div', { class: 'panel ai-panel' }, note, log, h('div', { class: 'row ai-row' }, input, send, clear)));
  draw();
}
