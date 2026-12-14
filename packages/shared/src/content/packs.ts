// 資料20「スキル大規模資料10000種」: SP skills and recipe skills are stored as compact packs (one per 系統 / per 50 recipes)
// and expanded here into ordinary skill / recipe / item records when the content bundle is built. The rows keep the
// material's values (SP cost, duration, cooldown, base value, radius, MP cost, A/B ratios); how a value becomes damage,
// tiles or percent is fixed below (provisional conversions, documented in PROGRESS.md).
import type { DamageMods, EffectNode, Element, ItemDef, RecipeDef, ShapeDef, SkillDef, SkillPackDef } from '../types.ts';
import { pickFx, type FxForm } from '../fx/catalog.ts';

/** metres in the material -> tiles (provisional: 2 m = 1.3 tiles, 4.5 m = 2.2 tiles) */
export const mToTiles = (m: number) => Math.round((0.6 + m * 0.35) * 100) / 100;
const MIN_LEVEL: Record<string, number> = { 初歩: 1, 安定: 10, 強化: 20, 拡張: 30, 高速: 15 };
const CLASS_FORMS: Record<string, FxForm[]> = {
  脈動: ['ring', 'wave', 'burst'], 奔流: ['beam', 'wave', 'lance'], 障壁: ['ring', 'pillar'], 刻印: ['ring', 'burst', 'impact'], 領域: ['cloud', 'ring', 'rain'],
  追尾: ['projectile', 'bolt', 'lance'], 分岐: ['bolt', 'projectile', 'burst'], 蓄積: ['vortex', 'ring'], 反響: ['burst', 'wave', 'ring'], 再生: ['rain', 'ring', 'pillar'],
};
const num = (re: RegExp, s: string, d = 0) => { const m = re.exec(s); return m ? Number(m[1]) : d; };
const r2 = (v: number) => Math.round(v * 100) / 100;


// ---- player-facing names and descriptions (owner request 2026-12-14): natural unique names, short vague texts like the
// first skills (「周囲に小さな衝撃を放つ。」). The material's exact numbers stay in the effects, not in the text.
const GRADE_PREFIX: Record<string, string> = { 初歩: '', 安定: '確かなる', 強化: '強き', 拡張: '広がる', 高速: '疾き' };
const CLASS_TEXT: Record<string, (f: string) => string> = {
  脈動: (f) => `周囲に${f}の波動を繰り返し放つ。`,
  奔流: (f) => `前方へ${f}の奔流を放つ。`,
  障壁: (f) => `${f}の障壁をまとい、受けるダメージを和らげる。`,
  刻印: (f) => `前方の敵に${f}の刻印を刻み、守りを弱める。`,
  領域: (f) => `前方に${f}の領域を広げ、中の敵を攻撃し続ける。`,
  追尾: (f) => `${f}の弾で前方の敵一体を狙い撃つ。`,
  分岐: (f) => `${f}の力を枝分かれさせ、近くの敵を何体か攻撃する。`,
  蓄積: (f) => `${f}の力を溜め、しばらく攻撃と魔法攻撃が上がる。`,
  反響: (f) => `周囲に${f}の衝撃を放ち、少し遅れてもう一度響かせる。`,
  再生: (f) => `${f}の力で自分と近くの仲間を少しずつ癒やす。`,
};
function spText(prefix: string, cls: string, m: DamageMods | undefined, near: boolean): string {
  let t = (CLASS_TEXT[cls] ?? ((f: string) => `${f}の力を放つ。`))(prefix);
  if (m?.bonus_vs_debuffed && !['障壁', '蓄積', '再生'].includes(cls)) t += '弱った相手によく効く。';
  if (m?.env_bonus) t += '環境が合うと威力が増す。';
  if (near) t += '近くに敵がいるときだけ使える。';
  return t;
}
const RC_ADJ = ['静かなる', '猛き', '深き', '遥かなる', '鋭き', '古の', '揺らぐ', '澄んだ', '荒ぶる', '秘めたる', '眠れる', '目覚めし', '果てなき', '儚き', '気高き', '渦巻く', '舞い散る', '交わる', '砕ける', '満ちる', '煌めく', '翳る', '響く', '尽きぬ', '還る'];
const RC_FLAVOR: Partial<Record<Element, string[]>> & { _: string[] } = {
  fire: ['紅蓮', '焔', '灼熱', '陽炎', '煉獄', '火輪', '熾火', '業火', '火焔', '烈火', '炎環', '残り火', '炎舞', '緋', '朱炎', '篝火', '火柱', '炎刃', '火花', '炎嵐'],
  water: ['蒼波', '水鏡', '潮騒', '清流', '渦潮', '霧雨', '深海', '水泡', '雫', '激流', '水面', '波濤', '水環', '湧水', '滝', '潮流', '水刃', '碧水', '白波', '雨垂れ'],
  _: ['星火', '光輪', '影', '嵐', '雷鳴', '大地', '樹海', '結晶', '鋼', '砂塵', '霜', '霊', '夢', '刻', '虚空', '天球', '花', '風花', '月', '陽'],
};
const RC_NOUN: Record<string, string[]> = {
  複合領域: ['陣', '結界', '領域', '庭', '円環', '聖域', '檻', '渦域', '帳', '野'],
  反応変換: ['転化', '変成', '反転', '昇華', '転生', '変容', '溶解', '反応', '錬成', '転移'],
  共鳴連携: ['共鳴', '和音', '呼応', '響き', '合唱', '律動', '交響', '調べ', '共振', '余韻'],
  交互発動: ['交差', '双撃', '輪舞', '連舞', '往復', '双閃', '交響撃', '二重奏', '対舞', '双波'],
  連鎖融合: ['連鎖', '連環', '融合', '連撃', '波及', '伝播', '連星', '鎖', '連結', '奔連'],
};
const RC_TEXT: Record<string, string> = {
  複合領域: '二つの力を重ね、周囲を巻き込む。',
  反応変換: '異なる力をひとつの属性に変えて解き放つ。',
  共鳴連携: '二つの力が響き合い、続けて襲いかかる。',
  交互発動: '二つの力を時間差で交互に放つ。',
  連鎖融合: '融け合った力が敵から敵へ連なる。',
};
/** unique by construction: (no-1) % 25 picks the adjective, / 25 % 20 the flavor word, / 500 the noun */
function rcName(no: number, cat: string, el: Element): string {
  const i = no - 1;
  const fl = RC_FLAVOR[el] ?? RC_FLAVOR._;
  return `${RC_ADJ[i % 25]}${fl[Math.floor(i / 25) % 20]}の${(RC_NOUN[cat] ?? RC_NOUN.複合領域!)[Math.floor(i / 500) % 10]}`;
}

export const SP_ID = (no: number | string) => `sp20_${String(no).padStart(4, '0')}`;
export const RC_ID = (no: number | string) => `rc20_${String(no).padStart(4, '0')}`;

function area(power: number, scaling: 'attack' | 'magic_attack', element: Element, shape: ShapeDef, range: number, o: { ticks?: number; interval_ms?: number; delay_ms?: number; mods?: DamageMods } = {}): EffectNode {
  return { type: 'area_damage', power: r2(power), scaling, element, shape, range, ticks: o.ticks ?? 1, interval_ms: o.interval_ms ?? 1000, delay_ms: o.delay_ms ?? 0, ...(o.mods ? { mods: o.mods } : {}) };
}

/** one SP row -> skill */
export function expandSpRow(pack: SkillPackDef, row: (string | number)[]): SkillDef {
  const [no, name, cls, grade, sp, _target, desc, dur, cd, value, radius, cond] = row as [number, string, string, string, number, string, string, number, number, number, number, string];
  const el = (pack.element ?? 'none') as Element;
  const scaling = (pack as { scaling?: 'attack' | 'magic_attack' }).scaling ?? 'magic_attack';
  const R = mToTiles(radius);
  const mods: DamageMods = {};
  if (/状態の相手への効果が上昇/.test(desc)) mods.bonus_vs_debuffed = 0.15;
  if (/対応環境で追加効果/.test(cond)) mods.env_bonus = 0.3;
  const m = Object.keys(mods).length ? mods : undefined;
  const ms = (s: number) => Math.round(s * 1000);
  let effects: EffectNode[]; let shape: ShapeDef | null = null; let range = 0; let tt: SkillDef['target_type'] = 'area';
  switch (cls) {
    case '脈動': shape = { kind: 'circle', radius: R, offset: 0 }; effects = [area(value / 12, scaling, el, shape, 0, { ticks: Math.max(1, Math.round(dur)), interval_ms: 1000, mods: m })]; break;
    case '奔流': shape = { kind: 'line', length: r2(2 + R * 1.5), width: 0.9 }; effects = [area(value / 16, scaling, el, shape, 0, { ticks: 2, interval_ms: 250, mods: m })]; break;
    case '障壁': tt = 'self'; effects = [{ type: 'guard', percent: Math.min(80, num(/(\d+)%軽減/, desc, 15)), duration_ms: ms(dur) }]; break;
    case '刻印': shape = { kind: 'line', length: 4, width: 0.8 }; effects = [area(value / 12, scaling, el, shape, 0, { mods: { ...m, max_targets: 1 } }), { type: 'enemy_debuff', stat: 'defense', percent: Math.min(60, num(/(\d+)%増幅/, desc, 12)), duration_ms: ms(dur), radius: 0 }]; break;
    case '領域': { range = 3; shape = { kind: 'circle', radius: R, offset: 0 }; const secs = num(/(\d+(?:\.\d+)?)秒設置/, desc, 4); effects = [area(num(/毎秒(\d+(?:\.\d+)?)相当/, desc, value) / 30, scaling, el, shape, range, { ticks: Math.max(1, Math.round(secs)), interval_ms: 1000, mods: m })]; break; }
    case '追尾': shape = { kind: 'line', length: 6, width: 1.2 }; effects = [area(value / 10, scaling, el, shape, 0, { mods: { ...m, max_targets: 1 } })]; break;
    case '分岐': range = 2.5; shape = { kind: 'circle', radius: r2(R + 0.8), offset: 0 }; effects = [area(value / 14, scaling, el, shape, range, { mods: { ...m, max_targets: 3 } })]; break;
    case '蓄積': { tt = 'self'; const pct = num(/最大(\d+)%/, desc, 20), prep = num(/最大(\d+)秒の準備/, desc, 2); effects = [{ type: 'defense_effect', stat: 'attack', percent: pct, duration_ms: ms(prep + 6), target: 'self' }, { type: 'defense_effect', stat: 'magic_attack', percent: pct, duration_ms: ms(prep + 6), target: 'self' }]; break; }
    case '反響': shape = { kind: 'circle', radius: R, offset: 0 }; effects = [area(value / 16, scaling, el, shape, 0, { mods: m }), area(value / 32, scaling, el, shape, 0, { delay_ms: 600, mods: m })]; break;
    case '再生': tt = 'self'; effects = [{ type: 'regen', percent: Math.min(40, r2(value / 4)), duration_ms: ms(dur), target: 'party' }]; break;
    default: throw new Error(`unknown class ${cls}`);
  }
  const id = SP_ID(no);
  const g = grade.replace(/[【】]/g, '');
  return {
    skill_id: id, display_name: `${GRADE_PREFIX[g] ?? ''}${name.split('・')[0]}の${cls}`, description: spText(name.split('・')[0]!, cls, m, /周囲に対象がいる場合/.test(cond)), category: `${pack.system ?? ''}・${cls}`, attribute: el,
    mp_cost: Math.round(3 + value * 0.5 + sp * 0.5), cooldown_ms: ms(cd), range, area_shape: shape, cast_time_ms: 0, recovery_time_ms: 300, target_type: tt,
    effects, acquisition_methods: ['sp'], sp_cost: sp, min_level: MIN_LEVEL[g] ?? 1, species_restrictions: [], category_restrictions: [],
    inheritance_class: 'standard', animation_id: null, sfx_id: null, vfx_id: pickFx(el, CLASS_FORMS[cls] ?? ['burst'], id).id,
    system: pack.system, skill_class: cls, grade: g, source_id: `SP-${String(no).padStart(4, '0')}`, ...(/周囲に対象がいる場合/.test(cond) ? { use_condition: 'enemy_near' as const } : {}),
  };
}

const scaleNode = (e: EffectNode, k: number, element: Element | null, extraDelay: number): EffectNode => {
  switch (e.type) {
    case 'area_damage': return { ...e, power: r2(Math.max(0.1, e.power * k)), element: element ?? e.element, delay_ms: e.delay_ms + extraDelay };
    case 'guard': return { ...e, percent: Math.max(1, Math.round(e.percent * k)) };
    case 'enemy_debuff': return { ...e, percent: Math.max(1, Math.round(e.percent * k)) };
    case 'defense_effect': return { ...e, percent: Math.max(1, Math.round(e.percent * k)) };
    case 'regen': return { ...e, percent: Math.max(1, r2(e.percent * k)) };
    default: return e;
  }
};
const RC_CONDITION: Record<string, RecipeDef['condition']> = { 対応属性の環境で合成可能: 'element_env', 夜間に合成可能: 'night', 特定地形で合成可能: 'terrain' };

/** one recipe row -> result skill, recipe and recipe item */
export function expandRcRow(row: (string | number)[], sp: Map<string, SkillDef>): { skill: SkillDef; recipe: RecipeDef; item: ItemDef } | null {
  const [no, _name, cat, aNo, bNo, pa, pb, subR, cond, cost, _dur, cd, _desc] = row as [number, string, string, number, number, number, number, number, string, number, number, number, string];
  const A = sp.get(SP_ID(aNo)), B = sp.get(SP_ID(bNo));
  if (!A || !B) return null;
  const el = A.attribute;
  // 合成分類: 反応変換 = B in A's element, 共鳴連携 / 交互発動 = B follows after a beat, 連鎖融合 = B reaches one more target
  const bDelay = cat === '共鳴連携' ? 400 : cat === '交互発動' ? 800 : 0;
  const bEl = cat === '反応変換' ? el : null;
  let bFx = B.effects.map((e) => scaleNode(e, pb / 100, bEl, bDelay));
  if (cat === '連鎖融合') bFx = bFx.map((e) => (e.type === 'area_damage' ? { ...e, mods: { ...e.mods, max_targets: (e.mods?.max_targets ?? 0) ? e.mods!.max_targets! + 1 : undefined } } : e));
  const sub = mToTiles(subR);
  const effects: EffectNode[] = [...A.effects.map((e) => scaleNode(e, pa / 100, null, 0)), ...bFx, area(0.4, 'magic_attack', el, { kind: 'circle', radius: sub, offset: 0 }, 0, { mods: { env_only: true } })];
  const id = RC_ID(no), rid = `rcp20_${String(no).padStart(4, '0')}`, iid = `item_rcp20_${String(no).padStart(4, '0')}`;
  const shape = A.area_shape ?? B.area_shape ?? { kind: 'circle', radius: sub, offset: 0 };
  const skill: SkillDef = {
    skill_id: id, display_name: rcName(no, cat, el), description: `${RC_TEXT[cat] ?? '二つの力を合わせて放つ。'}環境が合うと周囲に追加の効果が出る。`, category: `合成・${cat}`, attribute: el,
    mp_cost: cost, cooldown_ms: Math.round(cd * 1000), range: A.area_shape ? A.range : B.range, area_shape: shape, cast_time_ms: 0, recovery_time_ms: 350,
    target_type: effects.some((e) => e.type === 'area_damage' && !e.mods?.env_only) ? 'area' : 'self', effects, acquisition_methods: ['synthesis'], sp_cost: null, min_level: 1,
    species_restrictions: [], category_restrictions: [], inheritance_class: 'standard', animation_id: null, sfx_id: null,
    vfx_id: pickFx(el, cat === '複合領域' ? ['vortex', 'ring', 'burst'] : cat === '反応変換' ? ['burst', 'impact'] : cat === '共鳴連携' ? ['wave', 'ring'] : cat === '交互発動' ? ['slash', 'bolt'] : ['bolt', 'beam'], id).id,
    system: A.system, skill_class: cat, source_id: `RC-${String(no).padStart(4, '0')}`,
  };
  const recipe: RecipeDef = { recipe_id: rid, result_skill_id: id, ingredient_skill_ids: [A.skill_id, B.skill_id], required_recipe_item_id: iid, allow_duplicate_ingredient: false, condition: RC_CONDITION[cond] ?? 'any', condition_element: el };
  const item: ItemDef = {
    item_id: iid, display_name: `レシピ: ${skill.display_name}`, description: `合成で「${skill.display_name}」を習得するためのレシピ。${cond}。素材の組み合わせは自分で見つける必要があります。`,
    category: 'skill_recipe', rarity: 'SR', stack_limit: 0, use_target: 'none', use_conditions: { in_combat: false }, effect_type: 'recipe', effect_value: { recipe_id: rid },
    consumed_on_use: false, progression_protected: false, event_only: false, asset_id: null,
  } as ItemDef;
  return { skill, recipe, item };
}

/** expand all packs (sp first: recipes refer to sp skills); the caller merges the result into the bundle */
export function expandPacks(packs: SkillPackDef[]): { skills: SkillDef[]; recipes: RecipeDef[]; items: ItemDef[]; errors: string[] } {
  const out = { skills: [] as SkillDef[], recipes: [] as RecipeDef[], items: [] as ItemDef[], errors: [] as string[] };
  const sp = new Map<string, SkillDef>();
  for (const p of packs.filter((x) => x.type === 'sp')) for (const r of p.rows) {
    try { const s = expandSpRow(p, r); sp.set(s.skill_id, s); out.skills.push(s); } catch (e) { out.errors.push(`${p.pack_id}: ${(e as Error).message}`); }
  }
  for (const p of packs.filter((x) => x.type === 'recipe')) for (const r of p.rows) {
    const x = expandRcRow(r, sp);
    if (!x) { out.errors.push(`${p.pack_id}: 素材スキル SP-${r[3]} / SP-${r[4]} がありません`); continue; }
    out.skills.push(x.skill); out.recipes.push(x.recipe); out.items.push(x.item);
  }
  return out;
}
