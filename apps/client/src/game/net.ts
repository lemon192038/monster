// WebSocket connections with tickets, automatic reconnect with backoff, room transfer and latency measurement.
import type { ClientMsg, HubServerMsg, ServerMsg } from '@monster/shared';
import { api, ApiError, wsUrl } from '../api.ts';

type State = 'connecting' | 'open' | 'reconnecting' | 'closed';

abstract class Conn<In> {
  ws: WebSocket | null = null;
  state: State = 'closed';
  private attempts = 0;
  private stopped = false;
  private pingTimer: ReturnType<typeof setInterval> | null = null;
  rtt = 0;
  onMessage: (m: In) => void = () => {};
  onState: (s: State, detail?: string) => void = () => {};

  protected abstract ticket(): Promise<string>;
  protected abstract path(): string;

  async connect() {
    this.stopped = false;
    this.setState(this.attempts === 0 ? 'connecting' : 'reconnecting');
    let t: string;
    try {
      t = await this.ticket();
    } catch (e) {
      if (e instanceof ApiError && (e.code === 'AUTH_INVALID' || e.code === 'AUTH_REQUIRED' || e.code === 'NOT_FOUND' || e.code === 'FORBIDDEN')) {
        this.setState('closed', e.message);
        return;
      }
      return this.retry(e instanceof Error ? e.message : '');
    }
    if (this.stopped) return;
    const ws = new WebSocket(`${wsUrl(this.path())}?ticket=${encodeURIComponent(t)}`);
    this.ws = ws;
    // a socket that never opens (mobile networks, Safari after sleep) is abandoned and retried instead of waiting forever
    const openTimer = setTimeout(() => { if (this.ws === ws && ws.readyState === WebSocket.CONNECTING) { try { ws.close(); } catch { /* closed */ } this.ws = null; void this.retry('応答がありません'); } }, 10000);
    ws.onopen = () => {
      clearTimeout(openTimer);
      this.attempts = 0;
      this.setState('open');
      this.pingTimer = setInterval(() => this.sendRaw({ t: 'ping', at: performance.now() }), 5000);
    };
    ws.onmessage = (ev) => {
      let m: any;
      try { m = JSON.parse(String(ev.data)); } catch { return; }
      if (m.t === 'pong') { this.rtt = performance.now() - m.at; }
      this.onMessage(m as In);
    };
    ws.onclose = (ev) => {
      clearTimeout(openTimer);
      if (this.pingTimer) clearInterval(this.pingTimer);
      this.pingTimer = null;
      if (this.ws !== ws) return;
      this.ws = null;
      if (this.stopped || ev.code === 4001 || ev.code === 4002 || ev.code === 4004) { this.setState('closed', ev.code === 4001 ? '別の接続でログインされました' : ev.code === 4002 ? '運用状態の変更により接続を終了しました' : undefined); return; }
      void this.retry('切断されました');
    };
  }

  private async retry(reason: string) {
    if (this.stopped) return;
    this.setState('reconnecting', reason);
    this.attempts++;
    const delay = Math.min(15000, 500 * 2 ** Math.min(this.attempts, 5)) * (0.75 + Math.random() * 0.5);
    setTimeout(() => { if (!this.stopped) void this.connect(); }, delay);
  }

  /** Close the current socket and immediately open a new one (room transfer / foreground return). */
  reconnectNow() {
    const old = this.ws;
    this.ws = null;
    if (old) { old.onclose = null; try { old.close(); } catch { /* closed */ } }
    if (this.pingTimer) clearInterval(this.pingTimer);
    this.attempts = 0;
    void this.connect();
  }

  stop() {
    this.stopped = true;
    if (this.pingTimer) clearInterval(this.pingTimer);
    const ws = this.ws;
    this.ws = null;
    if (ws) { ws.onclose = null; try { ws.close(); } catch { /* closed */ } }
    this.setState('closed');
  }

  protected sendRaw(m: unknown): boolean {
    if (this.ws && this.ws.readyState === WebSocket.OPEN) { this.ws.send(JSON.stringify(m)); return true; }
    return false;
  }

  private setState(s: State, detail?: string) { this.state = s; this.onState(s, detail); }
}

export class RoomConn extends Conn<ServerMsg> {
  constructor(public characterId: string) { super(); }
  protected async ticket() { return (await api<{ ticket: string }>('POST', '/ws-ticket', { character_id: this.characterId })).ticket; }
  protected path() { return '/ws/room'; }
  send(m: ClientMsg) { return this.sendRaw(m); }
}

export class HubConn extends Conn<HubServerMsg> {
  protected async ticket() { return (await api<{ ticket: string }>('POST', '/ws-ticket', { purpose: 'hub' })).ticket; }
  protected path() { return '/ws/hub'; }
  status(away: boolean) { this.sendRaw({ t: 'status', away }); }
}
