// 資料17 (docs/spec/17_固有スキル資料.md + 17_固有スキル1080.json): 3 unique skills for each of the 360 species.
// Names, descriptions, effect values, MP cost and cooldown come from the material. The material gives no range,
// area or cast time: those are PROVISIONAL per effect template (melee cone / magic circle / beam line), and so is
// the interpretation of "環境一致・地形一致" (weather or the ground under the caster) and of "蓄積値"
// (chance in % to inflict the status of the skill's element). All records are "review" until approved.
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const SRC = JSON.parse(readFileSync(join(here, '../docs/spec/17_固有スキル1080.json'), 'utf8'));

export const speciesIdOf = (id) => `sp_${id.toLowerCase().replace('-', '_')}`;
export const uniqueSkillId = (id, n) => `us17_${id.toLowerCase().replace('-', '_')}_${n}`;

const CONE = { kind: 'cone', radius: 2.2, angle_deg: 100 };
const CIRCLE = { kind: 'circle', radius: 1.6 };
const LINE = { kind: 'line', length: 5, width: 1.2 };
const pct = (n) => Math.round(n) / 100;
const sec = (n) => Math.round(n * 1000);

// effect text (numbers replaced by N) -> skill body. n = the numbers in the effect text, in order.
const ACTIVE = [
  [/^攻撃力のN%×N段。最終段は小ひるみ。$/, (n, el) => melee([{ type: 'damage', power: pct(n[0]), scaling: 'attack', element: el, mods: { hits: n[1], flinch_ms: 600 } }])],
  [/^次スキルの射程・範囲をN%拡張。効果時間N秒。$/, (n) => self([{ type: 'next_skill_boost', percent: n[0], duration_ms: sec(n[1]) }])],
  [/^攻撃力のN%＋対象の失ったHP割合×N%。$/, (n, el) => melee([{ type: 'damage', power: pct(n[0]), scaling: 'attack', element: el, mods: { missing_hp_power: pct(n[1]) } }])],
  [/^回避距離\+N%。成功後の次攻撃\+N%。$/, (n) => self([{ type: 'dodge_boost', distance_percent: n[0], next_attack_percent: n[1], duration_ms: 8000 }])],
  [/^攻撃力のN%。状態異常の蓄積値N。$/, (n, el) => melee([{ type: 'damage', power: pct(n[0]), scaling: 'attack', element: el }, { type: 'status_build', amount: n[1] }])],
  [/^被ダメージをN%軽減。環境一致時は追加でN%。$/, (n) => self([{ type: 'guard', percent: n[0], duration_ms: 6000, env_bonus: n[1] }])],
  [/^魔攻のN%。地形一致時に追加でN%。$/, (n, el) => magic([{ type: 'damage', power: pct(n[0]), scaling: 'magic_attack', element: el, mods: { env_bonus: pct(n[1]) } }])],
  [/^味方を最大HPのN%回復。敵の移動速度-N%。N秒。$/, (n) => self([{ type: 'heal', percent: n[0], target: 'party' }, { type: 'enemy_debuff', stat: 'move_speed', percent: n[1], duration_ms: sec(n[2]), radius: 4 }], 'ally')],
  [/^魔攻のN%。弱体効果Nつにつき威力\+N%（最大Nつ）。$/, (n, el) => magic([{ type: 'damage', power: pct(n[0]), scaling: 'magic_attack', element: el, mods: { per_debuff: { power: pct(n[2]), max: n[3] } } }])],
  [/^最大HPのN%を消費し、最大HPのN%分の障壁。$/, (n) => self([{ type: 'shield', percent: n[1], duration_ms: 8000, hp_cost_percent: n[0] }])],
  [/^魔攻のN%。弱体中の敵には追加でN%。$/, (n, el) => magic([{ type: 'damage', power: pct(n[0]), scaling: 'magic_attack', element: el, mods: { bonus_vs_debuffed: pct(n[1]) } }])],
  [/^次に受ける攻撃を最大HPのN%分まで吸収。N秒持続。$/, (n) => self([{ type: 'shield', percent: n[0], duration_ms: sec(n[1]), single_hit: true }])],
  [/^魔攻のN%。属性蓄積値N。$/, (n, el) => magic([{ type: 'damage', power: pct(n[0]), scaling: 'magic_attack', element: el }, { type: 'status_build', amount: n[1] }])],
  // "Nm相当": 4 m per tile (provisional)
  [/^移動距離Nm相当。回避判定N秒。$/, (n) => self([{ type: 'evade', duration_ms: sec(n[1]), dash: Math.min(6, n[0] / 4) }])],
  [/^攻撃力のN%。防御をN%無視。$/, (n, el) => beam([{ type: 'damage', power: pct(n[0]), scaling: 'attack', element: el, mods: { ignore_defense: pct(n[1]) } }])],
  [/^被ダメージ-N%。終了時に攻撃力のN%の範囲攻撃。$/, (n) => self([{ type: 'guard', percent: n[0], duration_ms: 5000, end_burst_power: pct(n[1]) }])],
  [/^攻撃力または魔攻の高い方のN%。与ダメージのN%を回復。$/, (n, el) => melee([{ type: 'damage', power: pct(n[0]), scaling: 'attack', element: el, mods: { best_of: true, lifesteal: pct(n[1]) } }])],
  [/^回避時間N秒。敵の移動速度-N%をN秒。$/, (n) => self([{ type: 'evade', duration_ms: sec(n[0]) }, { type: 'enemy_debuff', stat: 'move_speed', percent: n[1], duration_ms: sec(n[2]), radius: 4 }])],
  [/^攻撃力のN%。直前属性をN%の追加属性ダメージに変換。$/, (n, el) => melee([{ type: 'damage', power: pct(n[0]), scaling: 'attack', element: el, mods: { convert_last_element: pct(n[1]) } }])],
  [/^回避時間N秒。反撃は攻撃力のN%。$/, (n) => self([{ type: 'evade', duration_ms: sec(n[0]), counter_power: pct(n[1]) }])],
  [/^魔攻のN%。敵の命中率-N%をN秒。$/, (n, el) => magic([{ type: 'damage', power: pct(n[0]), scaling: 'magic_attack', element: el }, { type: 'enemy_debuff', stat: 'accuracy', percent: n[1], duration_ms: sec(n[2]), radius: 0 }])],
  [/^飛び道具ダメージ-N%。結界N秒。$/, (n) => self([{ type: 'guard', percent: n[0], duration_ms: sec(n[1]), ranged_only: true }])],
  [/^攻撃力または魔攻の高い方のN%。対象耐性をN%無視。$/, (n, el) => beam([{ type: 'damage', power: pct(n[0]), scaling: 'attack', element: el, mods: { best_of: true, ignore_resist: pct(n[1]) } }])],
  [/^敵の移動速度-N%、自身の行動速度\+N%。N秒。$/, (n) => self([{ type: 'enemy_debuff', stat: 'move_speed', percent: n[0], duration_ms: sec(n[2]), radius: 4 }, { type: 'defense_effect', stat: 'speed', percent: n[1], duration_ms: sec(n[2]), target: 'self' }])],
];
const PASSIVE = [
  [/^異なる属性を受けるたび対応耐性\+N%。最大N属性。$/, (n) => ({ kind: 'adapt_resist', percent: n[0], max: n[1] })],
  [/^戦闘中N回、HPを最大値のN%回復。速度\+N%をN秒。$/, (n) => ({ kind: 'emergency_heal', uses: n[0], heal_percent: n[1], speed_percent: n[2], duration_ms: sec(n[3]) })],
  [/^N回命中ごとに追加ダメージ攻撃力のN%。$/, (n) => ({ kind: 'every_hits', n: n[0], power: pct(n[1]) })],
  [/^スキルN回使用ごとにHP・MPを最大値のN%回復。$/, (n) => ({ kind: 'skill_uses_restore', n: n[0], percent: n[1] })],
  [/^N回命中で敵の攻撃力-N%をN秒。ボスには半減。$/, (n) => ({ kind: 'hits_weaken', n: n[0], percent: n[1], duration_ms: sec(n[2]) })],
  [/^回避後N秒以内の攻撃\+N%。回復効果\+N%。$/, (n) => ({ kind: 'after_dodge', window_ms: sec(n[0]), attack_percent: n[1], heal_percent: n[2] })],
  [/^被ダメージをN%軽減。次の属性攻撃\+N%。CT N秒。$/, (n) => ({ kind: 'auto_guard', percent: n[0], next_element_percent: n[1], cooldown_ms: sec(n[2]) })],
  [/^近距離からの通常攻撃被害-N%。被弾後の次攻撃\+N%。$/, (n) => ({ kind: 'melee_guard', percent: n[0], next_attack_percent: n[1] })],
  [/^戦闘中N回、致死ダメージをHPNで耐える。回復効果-N%をN秒。$/, (n) => ({ kind: 'last_stand', uses: n[0], hp: n[1], heal_down_percent: n[2], duration_ms: sec(n[3]) })],
  [/^同一対象へ命中するごとに与ダメージ\+N%、最大N段階。$/, (n) => ({ kind: 'focus_stack', percent: n[0], max: n[1] })],
  [/^同一敵との交戦N秒ごとに追加ダメージ魔攻のN%。$/, (n) => ({ kind: 'engage_tick', every_ms: sec(n[0]), power: pct(n[1]) })],
  [/^被弾なしN秒でHP・MPを最大値のN%回復。$/, (n) => ({ kind: 'calm_regen', after_ms: sec(n[0]), percent: n[1] })],
];

function melee(effects) { return { effects, range: 0, area_shape: CONE, target_type: 'area', cast_time_ms: 0, recovery_time_ms: 400 }; }
function magic(effects) { return { effects, range: 3.5, area_shape: CIRCLE, target_type: 'area', cast_time_ms: 300, recovery_time_ms: 300 }; }
function beam(effects) { return { effects, range: 0, area_shape: LINE, target_type: 'area', cast_time_ms: 200, recovery_time_ms: 400 }; }
function self(effects, target = 'self') { return { effects, range: 0, area_shape: null, target_type: target, cast_time_ms: 0, recovery_time_ms: 200 }; }

const nums = (t) => (t.match(/[0-9]+(?:\.[0-9]+)?/g) ?? []).map(Number);
const shapeOf = (t) => t.replace(/[0-9]+(?:\.[0-9]+)?/g, 'N');

function cost(text) {
  const m = /MP\s*([0-9]+)\s*\/\s*CT\s*([0-9]+(?:\.[0-9]+)?)秒/.exec(text);
  if (m) return { mp_cost: Number(m[1]), cooldown_ms: sec(Number(m[2])) };
  const h = /HP消費\s*\/\s*CT\s*([0-9]+(?:\.[0-9]+)?)秒/.exec(text);
  if (h) return { mp_cost: 0, cooldown_ms: sec(Number(h[1])) };
  return { mp_cost: 0, cooldown_ms: 0 };
}

/**
 * @param attributeOf species_id -> primary element of that species
 * @returns { skills: content records, bySpecies: species_id -> skill ids }
 */
export function buildUniqueSkills(attributeOf) {
  const skills = [];
  const bySpecies = {};
  for (const sp of SRC.species) {
    const species = speciesIdOf(sp.id);
    const el = attributeOf(species) ?? 'none';
    bySpecies[species] = [];
    sp.unique_skills.forEach((u, i) => {
      const id = uniqueSkillId(sp.id, i + 1);
      const n = nums(u.effect);
      const shape = shapeOf(u.effect);
      let body;
      if (u.type === 'passive') {
        const t = PASSIVE.find(([re]) => re.test(shape));
        if (!t) throw new Error(`資料17: unknown passive effect for ${sp.id}: ${u.effect}`);
        body = { effects: [{ type: 'trigger', trigger: t[1](n) }], range: 0, area_shape: null, target_type: 'self', cast_time_ms: 0, recovery_time_ms: 0 };
      } else {
        const t = ACTIVE.find(([re]) => re.test(shape));
        if (!t) throw new Error(`資料17: unknown active effect for ${sp.id}: ${u.effect}`);
        body = t[1](n, el);
      }
      const c = u.type === 'passive' ? { mp_cost: 0, cooldown_ms: 0 } : cost(u.cost_cooldown);
      skills.push({
        kind: 'skill', id, status: 'review',
        data: {
          skill_id: id, display_name: u.name, description: `${u.effect} ${u.description}`.trim(),
          category: u.type === 'passive' ? 'passive' : 'unique', attribute: el, ...c, ...body,
          acquisition_methods: ['species'], sp_cost: null, min_level: 1, species_restrictions: [species], category_restrictions: [],
          inheritance_class: 'species_bound', keep_on_evolve: true, animation_id: null, sfx_id: null, vfx_id: null,
        },
      });
      bySpecies[species].push(id);
    });
  }
  return { skills, bySpecies };
}
