// Touch virtual stick (4 directions), attack (hold = repeated input, server enforces interval), dodge (once per press),
// 4 skill slots. Keyboard for desktop. No parry button (§: パリィ専用ボタンなし).
import type { Dir4 } from '@monster/shared';

export interface InputHandlers {
  move(dir: Dir4 | null): void;
  attack(down: boolean): void;
  dodge(dir: Dir4 | null): void;
  skill(slot: number): void;
  interact(): void;
  menu(): void;
  chat(): void;
}

export class Input {
  dir: Dir4 | null = null;
  private stickId: number | null = null;
  private keys = new Set<string>();
  private cleanup: (() => void)[] = [];

  constructor(private stick: HTMLElement, private knob: HTMLElement, private h: InputHandlers) {
    const onDown = (e: PointerEvent) => {
      e.preventDefault();
      this.stickId = e.pointerId;
      stick.setPointerCapture(e.pointerId);
      this.updateStick(e);
    };
    const onMove = (e: PointerEvent) => { if (e.pointerId === this.stickId) this.updateStick(e); };
    const onUp = (e: PointerEvent) => {
      if (e.pointerId !== this.stickId) return;
      this.stickId = null;
      knob.style.transform = '';
      this.setDir(null);
    };
    stick.addEventListener('pointerdown', onDown);
    stick.addEventListener('pointermove', onMove);
    stick.addEventListener('pointerup', onUp);
    stick.addEventListener('pointercancel', onUp);
    const kd = (e: KeyboardEvent) => this.key(e, true);
    const ku = (e: KeyboardEvent) => this.key(e, false);
    window.addEventListener('keydown', kd);
    window.addEventListener('keyup', ku);
    this.cleanup.push(() => { window.removeEventListener('keydown', kd); window.removeEventListener('keyup', ku); });
  }

  bindAction(el: HTMLElement, onDown: () => void, onUp?: () => void) {
    let active: number | null = null;
    el.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      if (active !== null) return;
      active = e.pointerId;
      el.setPointerCapture(e.pointerId);
      el.classList.add('pressed');
      onDown();
    });
    const up = (e: PointerEvent) => {
      if (e.pointerId !== active) return;
      active = null;
      el.classList.remove('pressed');
      onUp?.();
    };
    el.addEventListener('pointerup', up);
    el.addEventListener('pointercancel', up);
    el.addEventListener('contextmenu', (e) => e.preventDefault());
  }

  private updateStick(e: PointerEvent) {
    const r = this.stick.getBoundingClientRect();
    const dx = e.clientX - (r.left + r.width / 2);
    const dy = e.clientY - (r.top + r.height / 2);
    const max = r.width / 2;
    const len = Math.hypot(dx, dy);
    const k = len > max ? max / len : 1;
    this.knob.style.transform = `translate(${dx * k}px, ${dy * k}px)`;
    if (len < max * 0.25) return this.setDir(null);
    this.setDir(Math.abs(dx) > Math.abs(dy) ? (dx > 0 ? 'right' : 'left') : dy > 0 ? 'down' : 'up');
  }

  private setDir(d: Dir4 | null) {
    if (d === this.dir) return;
    this.dir = d;
    this.h.move(d);
  }

  private key(e: KeyboardEvent, down: boolean) {
    const t = e.target as HTMLElement | null;
    if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT')) return;
    const k = e.key.toLowerCase();
    const map: Record<string, Dir4> = { w: 'up', arrowup: 'up', s: 'down', arrowdown: 'down', a: 'left', arrowleft: 'left', d: 'right', arrowright: 'right' };
    if (map[k]) {
      e.preventDefault();
      if (down) this.keys.add(k); else this.keys.delete(k);
      const last = [...this.keys].reverse().find((x) => map[x]);
      this.setDir(last ? map[last]! : null);
      return;
    }
    if (e.repeat) return;
    if (k === 'j' || k === ' ') { e.preventDefault(); this.h.attack(down); return; }
    if (!down) return;
    if (k === 'k' || k === 'shift') this.h.dodge(this.dir);
    else if (['1', '2', '3', '4'].includes(k)) this.h.skill(Number(k) - 1);
    else if (k === 'e') this.h.interact();
    else if (k === 'm' || k === 'escape') this.h.menu();
    else if (k === 'enter') this.h.chat();
  }

  /** Release everything (background / blur): never leave attack held or movement running. */
  releaseAll() {
    this.keys.clear();
    this.stickId = null;
    this.knob.style.transform = '';
    this.setDir(null);
    this.h.attack(false);
  }

  destroy() { for (const c of this.cleanup) c(); }
}
