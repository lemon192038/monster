// Touch virtual stick (360 degrees, floating inside a large touch zone), attack (hold = repeated input, server enforces interval), dodge (once per press),
// 4 skill slots. Keyboard for desktop. No parry button (§: パリィ専用ボタンなし).
import { dirForAngle, type MoveDir } from '@monster/shared';

export interface InputHandlers {
  /** a: stick angle in radians (screen axes), undefined for keyboard 8-way input */
  move(dir: MoveDir | null, a?: number): void;
  attack(down: boolean): void;
  dodge(dir: MoveDir | null, a?: number): void;
  skill(slot: number): void;
  interact(): void;
  menu(): void;
  chat(): void;
}

export class Input {
  dir: MoveDir | null = null;
  ang: number | undefined = undefined;
  private sentAng: number | undefined = undefined;
  private sentAt = 0;
  private trail: ReturnType<typeof setTimeout> | null = null;
  private stickId: number | null = null;
  private origin = { x: 0, y: 0 };
  private keys = new Set<string>();
  private cleanup: (() => void)[] = [];

  /** zone: the large area that accepts stick touches; the stick base moves to where the finger lands. */
  constructor(private stick: HTMLElement, private knob: HTMLElement, private h: InputHandlers, private zone: HTMLElement = stick) {
    const onDown = (e: PointerEvent) => {
      e.preventDefault();
      if (this.stickId !== null) return;
      this.stickId = e.pointerId;
      zone.setPointerCapture(e.pointerId);
      stick.style.transform = '';
      const r = stick.getBoundingClientRect();
      const cx = r.left + r.width / 2, cy = r.top + r.height / 2;
      // touching outside the drawn stick re-centres it under the finger, so the stick is never missed
      if (Math.hypot(e.clientX - cx, e.clientY - cy) > r.width / 2) {
        stick.style.transform = `translate(${e.clientX - cx}px, ${e.clientY - cy}px)`;
        this.origin = { x: e.clientX, y: e.clientY };
      } else this.origin = { x: cx, y: cy };
      stick.classList.add('active');
      this.updateStick(e);
    };
    const onMove = (e: PointerEvent) => { if (e.pointerId === this.stickId) this.updateStick(e); };
    const onUp = (e: PointerEvent) => {
      if (e.pointerId !== this.stickId) return;
      this.stickId = null;
      knob.style.transform = '';
      stick.style.transform = '';
      stick.classList.remove('active');
      this.setDir(null);
    };
    zone.addEventListener('pointerdown', onDown);
    zone.addEventListener('pointermove', onMove);
    zone.addEventListener('pointerup', onUp);
    zone.addEventListener('pointercancel', onUp);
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
    const max = this.stick.offsetWidth / 2;
    const dx = e.clientX - this.origin.x;
    const dy = e.clientY - this.origin.y;
    const len = Math.hypot(dx, dy);
    const k = len > max ? max / len : 1;
    this.knob.style.transform = `translate(${dx * k}px, ${dy * k}px)`;
    if (len < max * 0.2) return this.setDir(null);
    // any angle: the 8-way direction is sent alongside for facing and older servers
    const a = Math.atan2(dy, dx);
    this.setDir(dirForAngle(a), a);
  }

  private setDir(d: MoveDir | null, a?: number) {
    this.ang = d ? a : undefined;
    const turned = a !== undefined && this.sentAng !== undefined && Math.abs(Math.atan2(Math.sin(a - this.sentAng), Math.cos(a - this.sentAng))) > (3 * Math.PI) / 180;
    if (d === this.dir && !turned && (a === undefined) === (this.sentAng === undefined)) return;
    const changedDir = d !== this.dir;
    this.dir = d;
    // small turns are sent at most ~12 times a second (the server allows 60 inputs/s); starts, stops and sector changes at once
    const now = performance.now();
    if (!changedDir && now - this.sentAt < 80) {
      if (!this.trail) this.trail = setTimeout(() => { this.trail = null; this.flush(); }, 80 - (now - this.sentAt));
      return;
    }
    this.flush();
  }

  private flush() {
    if (this.trail) { clearTimeout(this.trail); this.trail = null; }
    this.sentAt = performance.now();
    this.sentAng = this.ang;
    this.h.move(this.dir, this.ang);
  }

  private key(e: KeyboardEvent, down: boolean) {
    const t = e.target as HTMLElement | null;
    if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT')) return;
    const k = e.key.toLowerCase();
    const map: Record<string, 'up' | 'down' | 'left' | 'right'> = { w: 'up', arrowup: 'up', s: 'down', arrowdown: 'down', a: 'left', arrowleft: 'left', d: 'right', arrowright: 'right' };
    if (map[k]) {
      e.preventDefault();
      if (down) this.keys.add(k); else this.keys.delete(k);
      const held = new Set([...this.keys].map((x) => map[x]));
      const v = held.has('up') && !held.has('down') ? 'up' : held.has('down') && !held.has('up') ? 'down' : '';
      const hz = held.has('left') && !held.has('right') ? 'left' : held.has('right') && !held.has('left') ? 'right' : '';
      this.setDir(((v && hz ? `${v}_${hz}` : v || hz) || null) as MoveDir | null);
      return;
    }
    if (e.repeat) return;
    if (k === 'j' || k === ' ') { e.preventDefault(); this.h.attack(down); return; }
    if (!down) return;
    if (k === 'k' || k === 'shift') this.h.dodge(this.dir, this.ang);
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
    this.stick.style.transform = '';
    this.stick.classList.remove('active');
    this.setDir(null);
    this.h.attack(false);
  }

  destroy() { for (const c of this.cleanup) c(); }
}
