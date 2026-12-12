// WebAudio: four independent volume channels (BGM, SFX, ambient, UI). Procedurally synthesized music/effects so no
// unlicensed audio files are shipped. iOS Safari requires resuming the context from a user gesture.
import { settings, onSettings } from '../settings.ts';

type Channel = 'bgm' | 'sfx' | 'ambient' | 'ui';

class Audio {
  ctx: AudioContext | null = null;
  gains = {} as Record<Channel, GainNode>;
  private bgmTimer: ReturnType<typeof setInterval> | null = null;
  private bgmId: string | null = null;
  private boss = false;
  private ambientNode: AudioBufferSourceNode | null = null;
  private step = 0;

  unlock() {
    if (!this.ctx) {
      const AC = window.AudioContext ?? (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      if (!AC) return;
      this.ctx = new AC();
      for (const ch of ['bgm', 'sfx', 'ambient', 'ui'] as Channel[]) {
        const g = this.ctx.createGain();
        g.connect(this.ctx.destination);
        this.gains[ch] = g;
      }
      this.applyVolumes();
      onSettings(() => this.applyVolumes());
    }
    if (this.ctx.state === 'suspended') void this.ctx.resume();
  }

  applyVolumes() {
    if (!this.ctx) return;
    for (const ch of Object.keys(this.gains) as Channel[]) this.gains[ch].gain.value = settings.volume[ch];
  }

  suspend() { if (this.ctx && this.ctx.state === 'running') void this.ctx.suspend(); }
  resume() { if (this.ctx && this.ctx.state === 'suspended') void this.ctx.resume(); }

  private tone(ch: Channel, freq: number, dur: number, type: OscillatorType = 'square', vol = 0.15, when = 0, slideTo?: number) {
    const c = this.ctx;
    if (!c) return;
    const t = c.currentTime + when;
    const o = c.createOscillator();
    const g = c.createGain();
    o.type = type;
    o.frequency.setValueAtTime(freq, t);
    if (slideTo) o.frequency.exponentialRampToValueAtTime(slideTo, t + dur);
    g.gain.setValueAtTime(vol, t);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    o.connect(g).connect(this.gains[ch]);
    o.start(t);
    o.stop(t + dur + 0.02);
  }

  private noise(ch: Channel, dur: number, vol = 0.2, freq = 1200) {
    const c = this.ctx;
    if (!c) return;
    const buf = c.createBuffer(1, Math.ceil(c.sampleRate * dur), c.sampleRate);
    const d = buf.getChannelData(0);
    for (let i = 0; i < d.length; i++) d[i] = (Math.random() * 2 - 1) * (1 - i / d.length);
    const s = c.createBufferSource();
    s.buffer = buf;
    const f = c.createBiquadFilter();
    f.type = 'bandpass';
    f.frequency.value = freq;
    const g = c.createGain();
    g.gain.value = vol;
    s.connect(f).connect(g).connect(this.gains[ch]);
    s.start();
  }

  sfx(kind: string) {
    if (!this.ctx) return;
    switch (kind) {
      case 'attack': this.noise('sfx', 0.08, 0.25, 2200); break;
      case 'hit': this.tone('sfx', 180, 0.09, 'square', 0.12, 0, 90); break;
      case 'crit': this.tone('sfx', 320, 0.12, 'square', 0.14, 0, 120); this.noise('sfx', 0.1, 0.2, 3000); break;
      case 'skill': this.tone('sfx', 520, 0.18, 'triangle', 0.14, 0, 880); break;
      case 'dodge': this.noise('sfx', 0.15, 0.15, 800); break;
      case 'parry': this.tone('sfx', 1320, 0.25, 'triangle', 0.16); this.tone('sfx', 1980, 0.2, 'sine', 0.08, 0.02); break;
      case 'heal': this.tone('sfx', 660, 0.15, 'sine', 0.12); this.tone('sfx', 880, 0.2, 'sine', 0.1, 0.08); break;
      case 'levelup': [523, 659, 784, 1046].forEach((f, i) => this.tone('sfx', f, 0.18, 'triangle', 0.12, i * 0.08)); break;
      case 'evolve': [262, 330, 392, 523, 659, 784, 1046].forEach((f, i) => this.tone('sfx', f, 0.35, 'triangle', 0.1, i * 0.1)); break;
      case 'death': this.tone('sfx', 300, 0.8, 'sawtooth', 0.1, 0, 60); break;
      case 'pickup': this.tone('sfx', 880, 0.08, 'square', 0.08); this.tone('sfx', 1175, 0.1, 'square', 0.08, 0.06); break;
      default: this.tone('sfx', 440, 0.06, 'square', 0.06);
    }
  }

  ui() { this.tone('ui', 700, 0.04, 'square', 0.06); }

  /** Region BGM: a quiet generative loop seeded by the bgm id; boss mode is faster and lower. */
  playBgm(id: string | null, boss = false) {
    if (!this.ctx) return;
    if (this.bgmId === id && this.boss === boss && this.bgmTimer) return;
    this.stopBgm();
    this.bgmId = id;
    this.boss = boss;
    if (!id && !boss) return;
    let h = 0;
    for (const ch of id ?? 'boss') h = (h * 31 + ch.charCodeAt(0)) >>> 0;
    const scales = [[0, 3, 5, 7, 10], [0, 2, 4, 7, 9], [0, 2, 3, 7, 8]];
    const scale = scales[h % scales.length]!;
    const root = boss ? 110 : 196 + (h % 5) * 11;
    const interval = boss ? 180 : 420;
    this.step = 0;
    this.bgmTimer = setInterval(() => {
      const s = this.step++;
      const deg = (scale[((h >>> (s % 16)) + s) % scale.length] ?? 0) + (s % 8 === 0 ? -12 : 0);
      const f = root * 2 ** (deg / 12);
      this.tone('bgm', f, interval / 1000 * 1.8, boss ? 'sawtooth' : 'triangle', boss ? 0.05 : 0.07);
      if (s % 4 === 0) this.tone('bgm', root / 2, interval / 1000 * 3.5, 'sine', 0.06);
    }, interval);
  }

  stopBgm() { if (this.bgmTimer) clearInterval(this.bgmTimer); this.bgmTimer = null; }

  ambient(kind: 'field' | 'cave' | null) {
    if (!this.ctx) return;
    this.ambientNode?.stop();
    this.ambientNode = null;
    if (!kind) return;
    const c = this.ctx;
    const buf = c.createBuffer(1, c.sampleRate * 2, c.sampleRate);
    const d = buf.getChannelData(0);
    let last = 0;
    for (let i = 0; i < d.length; i++) { last = last * 0.98 + (Math.random() * 2 - 1) * 0.02; d[i] = last * 3; }
    const s = c.createBufferSource();
    s.buffer = buf;
    s.loop = true;
    const f = c.createBiquadFilter();
    f.type = 'lowpass';
    f.frequency.value = kind === 'cave' ? 300 : 700;
    s.connect(f).connect(this.gains.ambient);
    s.start();
    this.ambientNode = s;
  }
}

export const audio = new Audio();
(window as unknown as { __audioState: () => string }).__audioState = () => audio.ctx?.state ?? 'none';
