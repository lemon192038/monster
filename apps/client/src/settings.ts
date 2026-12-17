// Device-local settings only (volume, HUD, controls). Never progression data.
export interface Settings {
  volume: { bgm: number; sfx: number; ambient: number; ui: number };
  hudScale: number;
  controlScale: number;
  uiScale: number;
  showHud: boolean;
  showMinimap: boolean;
  showChat: boolean;
  showNames: boolean;
  lastCharacterId: string | null;
  /** display language: Japanese source text, or English applied on top */
  lang: 'ja' | 'en';
}

const KEY = 'monster-settings-v1';
const DEFAULTS: Settings = {
  volume: { bgm: 0.5, sfx: 0.7, ambient: 0.4, ui: 0.6 },
  hudScale: 1, controlScale: 1, uiScale: 1, showHud: true, showMinimap: true, showChat: true, showNames: true, lastCharacterId: null, lang: 'ja',
};

function load(): Settings {
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return structuredClone(DEFAULTS);
    const v = JSON.parse(raw);
    return { ...structuredClone(DEFAULTS), ...v, volume: { ...DEFAULTS.volume, ...(v.volume ?? {}) } };
  } catch { return structuredClone(DEFAULTS); }
}

export const settings: Settings = load();
const listeners = new Set<() => void>();

export function saveSettings() {
  try { localStorage.setItem(KEY, JSON.stringify(settings)); } catch { /* private mode */ }
  applyScales();
  for (const l of listeners) l();
}
export function onSettings(fn: () => void) { listeners.add(fn); return () => listeners.delete(fn); }

export function applyScales() {
  const r = document.documentElement.style;
  r.setProperty('--hud-scale', String(settings.hudScale));
  r.setProperty('--ctl-scale', String(settings.controlScale));
  r.setProperty('--ui-scale', String(settings.uiScale));
}
