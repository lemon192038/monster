// イベント「暗き天を照らす者の試練」(docs/spec/23_暗き天を照らす者_種族_試練_詳細仕様書.docx).
// Same principles as the Cthulhu trial: answers are derived on the server per character and per attempt
// (a new pattern after every expel / clear, 資料 §5-3), progress flags live in CharacterState.claimed and
// share the `skyeye_` prefix so a failed trial (SAN 100) can reset exactly them (資料 §4-2).
import type { CharacterState } from '../types.ts';
import { hash, shuffled } from './rlyeh.ts';

export const SKYEYE_PREFIX = 'skyeye_';
export const SKYEYE_KEYS = {
  discovered: 'skyeye_trial_discovered',
  beach: 'skyeye_beach_reflection',
  corridor: 'skyeye_corridor_shadow',
  tower: 'skyeye_tower_order',
  garden: 'skyeye_garden_device',
  altar: 'skyeye_altar_opened',
} as const;
/** one entry per finished attempt (expelled or cleared): the next attempt draws new answers */
export const SKYEYE_RUN = 'skyeye_run';
/** the discovery flag survives a reset: the observation point stays known */
export const SKYEYE_KEEP = [SKYEYE_KEYS.discovered];

export const LIGHT_LABELS = ['左の灯火', '中央の灯火', '右の灯火'] as const;
export const SHADOW_LABELS = ['東の影の通路', '中央の影の通路', '西の影の通路'] as const;
export const STAR_NAMES = ['紫輪星', '白鉤星', '双眸星', '沈黙星', '逆光星'] as const;
export const SKYEYE_SAN_LABELS = ['安定', '違和感', '観測汚染', '認識反転', '深淵接近', '観測限界'] as const;

export interface SkyeyeAnswers {
  /** the light that reflects in the water */
  light: number;
  /** the passage whose shadow follows the player */
  shadow: number;
  /** the projected star order (4 of 5) */
  stars: string[];
}

export function skyeyeRuns(st: Pick<CharacterState, 'claimed'>): number {
  return st.claimed.filter((k) => k === SKYEYE_RUN).length;
}

export function skyeyeAnswers(characterId: string, runs: number): SkyeyeAnswers {
  const h = hash(`skyeye:${characterId}:${runs}`);
  return { light: h % 3, shadow: (h >>> 7) % 3, stars: shuffled(STAR_NAMES, h >>> 11).slice(0, 4) };
}

/** what the observer sees at a light / a shadow (the rule never changes, 資料 §5-2) */
export function lightLines(a: SkyeyeAnswers, i: number): string[] {
  return i === a.light
    ? ['揺れる水面に、この灯火がはっきりと映り込んでいる。']
    : ['灯火は明るいのに、真下の水面には何も映っていない。'];
}
export function shadowLines(a: SkyeyeAnswers, i: number): string[] {
  return i === a.shadow
    ? ['あなたが一歩動くと、壁の影も同じ向きに傾いた。光源の位置とも食い違いがない。']
    : [(i + a.shadow) % 2 ? '影はあなたの動きに遅れ、逆の向きへ傾いていく。' : 'あなたが動いても、壁の影は止まったままだ。'];
}

/** staged altar hints after wrong answers: never the answer itself (資料 §5-5) */
export function altarHint(slot: 'reflection' | 'shadow' | 'star', misses: number): string {
  const h = {
    reflection: ['浜辺で、水面に映っていた灯火を思い出そう。', '水面に映らない灯火は、虚空が作った偽物だった。'],
    shadow: ['回廊で、あなたの動きと同じ向きに傾いた影を思い出そう。', '止まった影と逆に傾く影は、どちらも偽の通路だった。'],
    star: ['観測塔の星辰盤が投影した並びを思い出そう。', '台座が求めているのは、投影された並びの最後の星だ。'],
  }[slot];
  return h[Math.min(h.length - 1, misses - 1)]!;
}

/** the progress flags the trial clears on expel / clear (the discovery stays) */
export function resetSkyeye<T extends Pick<CharacterState, 'claimed'>>(st: T): void {
  st.claimed = st.claimed.filter((k) => !k.startsWith(SKYEYE_PREFIX) || SKYEYE_KEEP.includes(k as typeof SKYEYE_KEYS.discovered) || k === SKYEYE_RUN);
  st.claimed.push(SKYEYE_RUN);
}
