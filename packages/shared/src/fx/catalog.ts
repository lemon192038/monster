// Attack-effect catalog (docs/spec/13, 14): 500 presentation-only effects. Effects never decide hits or damage (§13-1, §13-5).
// Each ledger entry gets a drawing form derived from its name and category; skills may name one with vfx_id,
// otherwise one is chosen from the attack's element and shape.
import type { ShapeDef } from '../types.ts';
import { FX_ROWS } from './catalog.gen.ts';

export type FxForm = 'slash' | 'heavy' | 'lance' | 'impact' | 'projectile' | 'burst' | 'pillar' | 'ring' | 'wave' | 'rain' | 'vortex' | 'fall' | 'crack' | 'beam' | 'bolt' | 'cloud';
export type FxPriority = 0 | 1 | 2 | 3; // 低 / 標準 / 高 / 最優先
export type FxVariation = 'front' | 'up_diag' | 'down_diag' | 'left' | 'right' | 'rise' | 'fall' | 'circle' | 'spread' | 'converge';

export interface FxDef {
  id: string; name: string; category: string; attribute: string;
  variation: FxVariation; duration_ms: number; frames: number; loop: boolean; use: string; priority: FxPriority; form: FxForm;
}

const VARIATIONS: Record<string, FxVariation> = { 正面: 'front', 斜め上: 'up_diag', 斜め下: 'down_diag', 左向き: 'left', 右向き: 'right', 上昇: 'rise', 下降: 'fall', 円形: 'circle', 拡散: 'spread', 収束: 'converge' };
const PRIORITIES: Record<string, FxPriority> = { 低: 0, 標準: 1, 高: 2, 最優先: 3 };

/** Name keywords in priority order (the first match wins). */
const FORM_WORDS: [FxForm, string[]][] = [
  ['rain', ['雨']],
  ['pillar', ['柱', '隆起']],
  ['ring', ['輪', '陣', '紋章', '聖印', '呪印', '鎖', '拘束', '影縫い']],
  ['fall', ['墜', '落', '降臨', '流星', '彗星']],
  ['vortex', ['渦', '嵐', '竜巻', '旋風', '舞', '圏', '気流', '渦潮']],
  ['projectile', ['弾', '球', '矢', '投げ', '手裏剣', '回転刃', 'ブーメラン', '射出', '針', '花粉']],
  ['lance', ['槍', '突', '穿', '刺', '貫']],
  ['crack', ['裂', '割れ', '亀裂', '断絶', '裂け目']],
  ['burst', ['爆', '破裂', '砕', '粉砕', '飛沫']],
  ['wave', ['波', '衝撃', '波動', '羽撃']],
  ['cloud', ['霧', '煙', '瘴気', '黒炎', '胞子']],
  ['slash', ['斬', '刃', '薙', '一文字', '爪', '牙', '鞭', '袈裟']],
  ['impact', ['拳', '撃', '打', '掌', '脚', '崩', '手']],
  ['beam', ['光', '閃', '翼', '天蓋', '浄化', '鐘']],
];
const CATEGORY_FORM: Record<string, FxForm> = {
  通常斬撃: 'slash', 重斬撃: 'heavy', '刺突・突進': 'lance', '打撃・拳撃': 'impact', 飛び道具: 'projectile', 炎: 'burst', 水: 'wave', 氷: 'lance', 雷: 'bolt', 風: 'vortex',
  '土・岩': 'pillar', 光: 'beam', 闇: 'burst', '毒・腐食': 'cloud', '自然・植物': 'slash', '神聖・神罰': 'pillar', '魔界・呪詛': 'ring', '空間・時間': 'crack', '宇宙・星辰': 'burst', '複合・究極': 'burst',
};

export function formOf(name: string, category: string): FxForm {
  const base = name.split('・型')[0]!;
  for (const [form, words] of FORM_WORDS) if (words.some((w) => base.includes(w))) {
    if (category === '重斬撃' && (form === 'slash' || form === 'impact')) return 'heavy';
    if (category === '雷' && (form === 'fall' || form === 'beam' || form === 'slash')) return 'bolt';
    return form;
  }
  return CATEGORY_FORM[category] ?? 'burst';
}

export const FX_CATALOG: readonly FxDef[] = FX_ROWS.map(([id, name, category, attribute, variation, duration_ms, frames, loop, use, priority]) => ({
  id, name, category, attribute, variation: VARIATIONS[variation] ?? 'front', duration_ms, frames, loop, use, priority: PRIORITIES[priority] ?? 1, form: formOf(name, category),
}));
const BY_ID = new Map(FX_CATALOG.map((d) => [d.id, d]));
export function getFx(id: string | null | undefined): FxDef | undefined { return id ? BY_ID.get(id) : undefined; }

/** Palette per category: outline, dark, mid, light, highlight (+ accent). 4–12 colours per effect (§13-3). */
export const FX_PALETTES: Record<string, readonly string[]> = {
  物理: ['#1c1f26', '#5a6270', '#a8b0bc', '#e4e8ee', '#ffffff', '#ffd27a'],
  炎: ['#2a0e06', '#a8321a', '#e8742a', '#ffc048', '#fff3c0', '#6a6a6a'],
  水: ['#071a33', '#1f5fa8', '#3f9ae0', '#9ad8ff', '#eefaff', '#ffffff'],
  氷: ['#0d2233', '#4a8cb8', '#8fd0ee', '#d6f4ff', '#ffffff', '#b8e8ff'],
  雷: ['#1a1433', '#5a4ad8', '#8fb8ff', '#e8f0ff', '#ffffff', '#ffe45a'],
  風: ['#0e2a22', '#3a9a78', '#8fe0b8', '#dcfff0', '#ffffff', '#7ac85a'],
  土: ['#24180c', '#6e4a28', '#a8794a', '#d8b888', '#f4e8cc', '#8a8070'],
  光: ['#3a2c08', '#c8a030', '#ffe07a', '#fff6c8', '#ffffff', '#ffffff'],
  闇: ['#08040e', '#3a1a5a', '#6a3a9a', '#a878d8', '#e0c8ff', '#14081e'],
  毒: ['#10200a', '#4a7a1a', '#86c03a', '#c8f07a', '#f0ffd0', '#8a4ab8'],
  自然: ['#0c2210', '#2f7a2a', '#5fb848', '#b8e878', '#f6ffe0', '#f0a0c0'],
  神聖: ['#2a2208', '#c89a2a', '#f6d870', '#fff8d8', '#ffffff', '#ffffff'],
  呪詛: ['#12040a', '#5a0f2e', '#9a2a5a', '#d860a0', '#ffd0e8', '#1a0a14'],
  空間: ['#0a0a1e', '#3a3a8a', '#7a7ad8', '#c8c8ff', '#ffffff', '#e0e0ff'],
  宇宙: ['#05051a', '#2a2a6a', '#6a5ad8', '#b8a8ff', '#fff8e0', '#ffe8a0'],
  複合: ['#140a1a', '#a8321a', '#3f9ae0', '#ffe45a', '#ffffff', '#5fb848'],
};

/** Game element -> effect category (physical elements depend on the attack shape). */
const ELEMENT_CATEGORY: Record<string, string> = {
  fire: '炎', water: '水', ice: '氷', thunder: '雷', paralysis: '雷', wind: '風',
  earth: '土・岩', rock: '土・岩', sand: '土・岩', crystal: '氷', gravity: '土・岩',
  light: '光', blessing: '光', holy: '神聖・神罰', divine: '神聖・神罰',
  dark: '闇', death: '闇', void: '闇', demon: '魔界・呪詛', curse: '魔界・呪詛',
  poison: '毒・腐食', corrosion: '毒・腐食', bleed: '毒・腐食', plant: '自然・植物', life: '自然・植物',
  time: '空間・時間', space: '空間・時間', fate: '空間・時間', eternity: '宇宙・星辰', creation: '宇宙・星辰', chaos: '複合・究極',
};

export function categoryFor(element: string, shape: ShapeDef | null, opts: { range?: number; heavy?: boolean } = {}): string {
  const c = ELEMENT_CATEGORY[element];
  if (c) return c;
  if (!shape) return '打撃・拳撃';
  if (shape.kind === 'line') return '刺突・突進';
  if (shape.kind === 'cone') return opts.heavy ? '重斬撃' : '通常斬撃';
  return (opts.range ?? 0) >= 2 ? '飛び道具' : '打撃・拳撃';
}

function desiredForms(shape: ShapeDef | null, range: number): FxForm[] {
  if (!shape) return ['ring', 'pillar', 'beam'];
  if (shape.kind === 'line') return ['lance', 'beam', 'bolt', 'projectile'];
  if (shape.kind === 'cone') return ['wave', 'slash', 'heavy', 'vortex', 'bolt'];
  if (range >= 2) return ['projectile', 'burst', 'pillar', 'bolt'];
  return (shape.offset ?? 0) > 0 ? ['impact', 'burst', 'slash', 'heavy'] : ['burst', 'ring', 'vortex', 'impact', 'bolt'];
}

function hash(s: string): number { let h = 2166136261; for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619); return h >>> 0; }

/** Effect for an attack: the explicit vfx_id when it names a ledger entry, otherwise element + shape (deterministic per ref). */
/** the drawing form a skill's own name asks for (槍 -> lance, 雨 -> rain, 柱 -> pillar), or null */
export function nameForm(name: string | null | undefined): FxForm | null {
  if (!name) return null;
  let base = name.includes('「') ? name.slice(name.indexOf('・') + 1) : name;
  base = base.replace(/連鎖|追尾|目覚/g, '＿');
  for (const [form, words] of FORM_WORDS) if (words.some((w) => base.includes(w))) return form;
  return null;
}

export function chooseFx(input: { vfx?: string | null; element: string; shape: ShapeDef | null; range?: number; ref?: string; heavy?: boolean; name?: string | null }): FxDef {
  // owner decision 2026-12-16: the effect follows the skill's name; a ledger effect of another form is swapped for one that matches
  const want = nameForm(input.name);
  const explicit = getFx(input.vfx);
  if (explicit && (!want || explicit.form === want)) return explicit;
  const cat = explicit?.category ?? categoryFor(input.element, input.shape, input);
  const inCat = FX_CATALOG.filter((d) => d.category === cat);
  if (want) {
    const named = inCat.filter((d) => d.form === want);
    const any = named.length ? named : FX_CATALOG.filter((d) => d.form === want && d.category === categoryFor(input.element, input.shape, input));
    if (any.length) return any[hash(input.ref ?? cat) % any.length]!;
  }
  if (explicit) return explicit;
  for (const form of desiredForms(input.shape, input.range ?? 0)) {
    let pool = inCat.filter((d) => d.form === form);
    if (input.heavy) { const big = pool.filter((d) => d.priority >= 2); if (big.length) pool = big; }
    if (pool.length) return pool[hash(input.ref ?? cat) % pool.length]!;
  }
  return inCat[hash(input.ref ?? cat) % Math.max(1, inCat.length)] ?? FX_CATALOG[0]!;
}

const CATEGORY_PALETTE: Record<string, string> = {
  通常斬撃: '物理', 重斬撃: '物理', '刺突・突進': '物理', '打撃・拳撃': '物理', 飛び道具: '物理', 炎: '炎', 水: '水', 氷: '氷', 雷: '雷', 風: '風',
  '土・岩': '土', 光: '光', 闇: '闇', '毒・腐食': '毒', '自然・植物': '自然', '神聖・神罰': '神聖', '魔界・呪詛': '呪詛', '空間・時間': '空間', '宇宙・星辰': '宇宙', '複合・究極': '複合',
};
export function paletteFor(category: string): readonly string[] {
  return FX_PALETTES[CATEGORY_PALETTE[category] ?? '複合']!;
}

/** 資料20: ledger effect for a skill family — the element's category, first available form in order of preference */
export function pickFx(element: string, forms: FxForm[], ref: string): FxDef {
  const cat = categoryFor(element, null);
  const inCat = FX_CATALOG.filter((d) => d.category === cat);
  for (const form of forms) {
    const pool = inCat.filter((d) => d.form === form);
    if (pool.length) return pool[hash(ref) % pool.length]!;
  }
  return inCat[hash(ref) % Math.max(1, inCat.length)] ?? FX_CATALOG[0]!;
}
