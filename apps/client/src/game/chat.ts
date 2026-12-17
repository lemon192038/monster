// Chat box with area / private / party tabs (§45). Messages appear only after the server delivers them.
import { api } from '../api.ts';
import { app } from '../main.ts';
import { h, mount, toast } from '../ui/dom.ts';
import type { GameState } from './game.ts';

type Tab = 'area' | 'private' | 'party';
interface Line { channel: string; from: string; name: string; text: string; to?: string }

export class ChatBox {
  el: HTMLElement;
  private msgs: HTMLElement;
  private input: HTMLInputElement;
  private tabBar: HTMLElement;
  private target: HTMLSelectElement;
  private tab: Tab = 'area';
  private lines: Line[] = [];
  private g: GameState | null = null;
  private open = true;

  constructor() {
    this.msgs = h('div', { class: 'msgs', 'aria-live': 'polite' });
    this.input = h('input', { maxlength: 200, placeholder: 'メッセージ', enterkeyhint: 'send' });
    this.target = h('select', { style: 'display:none;max-width:40%' });
    this.tabBar = h('div', { class: 'tabs' });
    const form = h('form', { on: { submit: (e: Event) => { e.preventDefault(); void this.send(); } } }, this.target, this.input, h('button', { class: 'small', type: 'submit' }, '送信'));
    this.el = h('div', { class: 'chat-box' }, this.tabBar, this.msgs, form);
    this.renderTabs();
  }

  bind(g: GameState) {
    this.g = g;
    this.input.maxLength = app.boot?.chat_max_length ?? 200;
  }

  toggle() { this.open = !this.open; this.el.style.display = this.open ? '' : 'none'; }
  focus() { if (!this.open) this.toggle(); this.input.focus(); }

  private renderTabs() {
    const names: [Tab, string][] = [['area', 'エリア'], ['private', '個人'], ['party', 'パーティ']];
    mount(this.tabBar, names.map(([t, n]) => h('button', { class: `small${this.tab === t ? ' on' : ''}`, type: 'button', on: { click: () => { this.tab = t; this.renderTabs(); this.renderLines(); } } }, n)));
    this.target.style.display = this.tab === 'private' ? '' : 'none';
    if (this.tab === 'private') {
      const friends = this.g?.friends ?? [];
      const cur = this.target.value;
      mount(this.target, friends.length ? friends.map((f) => h('option', { value: f.user_id }, f.name || 'フレンド')) : h('option', { value: '' }, 'フレンドなし'));
      if (cur) this.target.value = cur;
    }
  }

  setPrivateTarget(userId: string, name: string) {
    this.tab = 'private';
    this.renderTabs();
    if (![...this.target.options].some((o) => o.value === userId)) this.target.appendChild(h('option', { value: userId }, name));
    this.target.value = userId;
    this.renderLines();
    this.focus();
  }

  add(channel: string, name: string, text: string, from: string, to?: string) {
    this.lines.push({ channel, name, text, from, to });
    if (this.lines.length > 200) this.lines.shift();
    this.renderLines();
  }

  private renderLines() {
    const show = this.lines.filter((l) => l.channel === this.tab || l.channel === 'system');
    mount(this.msgs, show.slice(-60).map((l) => h('div', l.channel === 'system' ? null : { 'data-notr': '' }, h('span', { class: 'muted' }, `${l.name}: `), l.text)));
    this.msgs.scrollTop = this.msgs.scrollHeight;
  }

  private async send() {
    const text = this.input.value.trim();
    if (!text || !this.g) return;
    try {
      if (this.tab === 'area') {
        if (!this.g.room.send({ t: 'chat', text })) throw new Error('接続していません');
      } else if (this.tab === 'private') {
        if (!this.target.value) throw new Error('宛先を選んでください');
        await api('POST', '/chat/messages', { channel: 'private', to_user_id: this.target.value, text });
      } else {
        await api('POST', '/chat/messages', { channel: 'party', text });
      }
      this.input.value = '';
    } catch (e) { toast(e instanceof Error ? e.message : String(e), 'warn'); }
  }
}
