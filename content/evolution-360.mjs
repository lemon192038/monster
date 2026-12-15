// 資料16 (docs/spec/16_進化アイテム_ドロップ資料.md + 16_進化アイテム_ドロップデータ.json):
// 360 species reachable from the starting species, one evolution core per species, the enemies that drop them,
// and drop rates. Names, routes, stages, predecessors, base stats, attributes, regions, target enemies and rates come
// from the material. Everything the material leaves open (growth, condition details per stage, enemy levels/stats,
// spawn counts, respawn times) is PROVISIONAL (資料16 §8) — all records are "review" and must be approved first.
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { build, A } from './areas-phase1.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const SRC = JSON.parse(readFileSync(join(here, '../docs/spec/16_進化アイテム_ドロップデータ.json'), 'utf8'));

const CAT = {
  '人間・亜人系': 'humanoid', '獣人系': 'beastfolk', '水棲・爬虫類・昆虫系': 'aquatic', '植物・精霊系': 'plant_spirit', '魔族系': 'demon', '天使・神聖系': 'angel',
  '竜・幻獣系': 'dragon', '巨人・鬼系': 'giant_oni', 'アンデッド系': 'undead', 'スライム・異形系': 'slime', '妖怪系': 'yokai', '人工生命・宇宙・概念系': 'artificial',
};
// the game's element list has no "dragon" or "illusion": the closest existing element is used (see PROGRESS.md)
const EL = { 水: 'water', 無属性: 'none', 獣: 'beast', 植物: 'plant', 闇: 'dark', 光: 'light', 竜: 'fire', 土: 'earth', 死: 'death', 幻: 'curse', 金属: 'metal', 風: 'wind', 炎: 'fire', 魔力: 'none', 毒: 'poison', 生命: 'life', 聖: 'holy', 虚無: 'void', 時空: 'time' };
const STAT = { HP: 'hp', MP: 'mp', 攻撃: 'attack', 防御: 'defense', 魔攻: 'magic_attack', 魔防: 'magic_defense', 速度: 'speed', 運: 'luck' };
const SHAPE = { humanoid: 'humanoid', beastfolk: 'beast', aquatic: 'fish', plant_spirit: 'plant', demon: 'humanoid', angel: 'spirit', dragon: 'serpent', giant_oni: 'golem', undead: 'humanoid', slime: 'slime', yokai: 'spirit', artificial: 'golem' };
const COLOR = { water: '#4f8fc0', none: '#a0a0a0', beast: '#a07848', plant: '#6aa050', dark: '#5a4a70', light: '#e8d890', fire: '#d0703a', earth: '#9a7a50', death: '#6a6a78', curse: '#8a5aa0', metal: '#9aa4b0' };
const REGION = {
  草原: 'grassland', 森林: 'forest', 沈み苔の湿原: 'region_wetland', 風紋の大砂海: 'region_desert', 砕波の海岸: 'region_coast', 轟きの断崖: 'region_cliff', 地脈の大空洞: 'region_cavern',
  蒼暗の深海: 'region_deepsea', 白息の雪原: 'region_snowfield', 永久凍結層: 'region_permafrost', 紅蓮の火口群: 'region_volcano', 忘却された機構都市: 'region_ruins',
  灰燼の霊墓: 'region_necropolis', 天翔ける浮遊群島: 'region_skyisles', 白光の天蓋神殿: 'region_temple', 底なしの異界: 'region_abyss', 時の狭間: 'region_timerift', 未生の原野: 'region_unborn',
};
// level band of each region's ordinary enemies (from the area data) and its region boss
const BAND = {
  forest: [1, 12, null], region_wetland: [8, 14, 'enemy_venom_mother'], region_desert: [16, 26, 'enemy_dune_tyrant'], region_coast: [10, 17, 'enemy_reef_crown'],
  region_cliff: [24, 33, 'enemy_crag_behemoth'], region_cavern: [26, 34, 'enemy_terra_core'], region_deepsea: [42, 52, 'enemy_abyss_levia'], region_snowfield: [30, 40, 'enemy_frost_magna'],
  region_volcano: [46, 55, 'enemy_ignis_drake'], region_ruins: [48, 57, 'enemy_archive_guardian'], region_necropolis: [50, 59, 'enemy_necro_regalia'],
  region_skyisles: [52, 62, 'enemy_vol_tempest'], region_temple: [60, 70, 'enemy_seraphim_zero'], region_abyss: [70, 80, 'enemy_nox_abyssal'], region_timerift: [74, 84, 'enemy_chrono_archive'], region_unborn: [85, 95, 'enemy_archi_genesis'],
};
const RARITY_N = ['N', 'R', 'SR', 'SSR', 'UR'];
const RARITY_S = ['SR', 'SSR', 'UR', 'LR', 'EX'];

const sid = (id) => `sp_${id.toLowerCase().replace('-', '_')}`;
const coreId = (id) => `item_core_${id.toLowerCase().replace('-', '_')}`;
const round1 = (n) => Math.max(0.1, Math.round(n * 10) / 10);

const items = SRC.evolution_item_system.items;
const regionOf = (label) => {
  const r = REGION[label.split('・')[0]];
  if (!r) throw new Error(`unknown region ${label}`);
  return r;
};

// owner decision 2026-12-15: hidden evolutions (special routes) are one tier stronger —
// TIER1→TIER2, TIER2→TIER3, TIER3→TIER4 (average of the next tier's normal species), TIER4→TIER5 (the gods 夢界神・旧神).
// Each species keeps its own profile: stat × (next-tier average / own-tier special average).
const TIER5_REF = { hp: 750, mp: 330, attack: 136, defense: 128, magic_attack: 146, magic_defense: 134, speed: 70, luck: 48 };
const tierAvg = (tier, type) => {
  const xs = SRC.species.filter((x) => x.tier === tier && (type === 'normal' ? x.candidate_type === 'normal' : x.candidate_type !== 'normal'));
  const out = {};
  for (const [k, v] of Object.entries(STAT)) out[v] = xs.reduce((a, x) => a + x.base_stats[k], 0) / xs.length;
  return out;
};
const HIDDEN_BOOST = {};
for (const [t, next] of [['TIER1', 'TIER2'], ['TIER2', 'TIER3'], ['TIER3', 'TIER4'], ['TIER4', null]]) {
  const own = tierAvg(t, 'special'), to = next ? tierAvg(next, 'normal') : TIER5_REF;
  HIDDEN_BOOST[t] = Object.fromEntries(Object.keys(own).map((k) => [k, to[k] / own[k]]));
}
export const HIDDEN_TIER_UP = { TIER1: 'TIER2', TIER2: 'TIER3', TIER3: 'TIER4', TIER4: 'TIER5' };

// ---------------------------------------------------------------- species (360)
const species = SRC.species.map((s) => {
  const cat = CAT[s.category];
  if (!cat) throw new Error(`category ${s.category}`);
  const special = s.candidate_type !== 'normal';
  const stage = s.evolution.stage;
  const base = Object.fromEntries(Object.entries(s.base_stats).map(([k, v]) => [STAT[k], special ? Math.round(v * HIDDEN_BOOST[s.tier][STAT[k]]) : v]));
  const primary = EL[s.attributes.primary] ?? 'none';
  const sec = EL[s.attributes.secondary];
  return {
    kind: 'species', id: sid(s.id), status: 'review', data: {
      species_id: sid(s.id), display_name: s.name, category_id: cat, candidate_type: special ? 'special' : 'normal',
      rarity_tier: (special ? RARITY_S : RARITY_N)[stage - 1], existence_rank: 'none',
      description: `${s.category}・${s.evolution.route}の第${stage}段階${special ? `（隠し進化：${HIDDEN_TIER_UP[s.tier]}相当）` : ''}。戦闘スタイル：${s.combat.style}。${s.combat.normal_combo_description}`,
      base_stats: base,
      // growth is not in the material: provisional, proportional to the fixed base stats (same ratio as existing species)
      growth_profile: Object.fromEntries(Object.entries(base).map(([k, v]) => [k, round1(v * 0.085)])),
      body_size: Math.round((0.4 + stage * 0.08) * 100) / 100,
      primary_attribute: primary, secondary_attributes: sec && sec !== primary && sec !== 'none' ? [sec] : [], resistances: {}, status_resistances: {}, weaknesses: [],
      movement_traits: cat === 'aquatic' ? ['ground', 'swim'] : ['ground'],
      combo_definition_id: stage <= 2 ? 'combo_basic_2' : 'combo_basic_3', exclusive_skill_ids: [], habitat_ids: [], spawn_rule_ids: [], drop_table_id: null,
      discovery_policy: 'on_evolve', grade_down_species_id: null, data_version: 1, asset_set_id: `proc:${SHAPE[cat]}:${COLOR[primary] ?? '#a0a0a0'}`,
    },
  };
});

// ---------------------------------------------------------------- evolution cores (360)
const cores = items.map((it) => {
  const s = SRC.species.find((x) => x.id === it.species_id);
  return {
    kind: 'item', id: coreId(it.species_id), status: 'review', data: {
      item_id: coreId(it.species_id), display_name: it.item_name,
      description: `${it.target_species}への進化に使う核。進化に成功したときに1個消費する。`,
      category: 'evolution_material', rarity: (it.item_type === '特殊進化核' ? RARITY_S : RARITY_N)[it.stage - 1], stack_limit: 0, use_target: 'none',
      use_conditions: { in_combat: false }, effect_type: 'none', effect_value: {}, consumed_on_use: false, progression_protected: true, event_only: false, asset_id: null,
      evolution_target_species_id: sid(s.id),
    },
  };
});

// ---------------------------------------------------------------- evolutions (360)
// The material names one condition family per route stage (資料16 §7 / evolution_routes.requirement_text);
// the concrete values below are provisional. Every evolution needs Lv.50 and its core (consumed on success).
const evolutions = SRC.species.map((s) => {
  const it = items.find((x) => x.species_id === s.id);
  const region = regionOf(it.drop_region);
  const [, , boss] = BAND[region] ?? [0, 0, null];
  const special = s.candidate_type !== 'normal';
  const stage = s.evolution.stage;
  const from = s.evolution.predecessor_id ? sid(s.evolution.predecessor_id) : 'primordial_life';
  const g = { condition_group_id: `evo16_${s.id}_g`, condition_mode: 'AND', conditions: [], minimum_level: 50, required_items: [{ item_id: coreId(s.id), qty: 1 }] };
  const bossOrAny = boss ? { defeat_records: [{ target_id: boss, count: 1 }] } : { combat_constraints: [{ type: 'min_boss_defeats', value: 1 }] };
  if (!special) {
    if (stage === 2) g.visited_region_ids = [region]; // 対応環境への到達
    if (stage === 3) { // 指定属性または能力条件: the new form's strongest base stat
      const [k, v] = Object.entries(s.base_stats).sort((a, b) => b[1] - a[1])[0];
      g.attribute_constraints = [{ stat: STAT[k], op: '>=', value: v }];
    }
    if (stage === 4) Object.assign(g, bossOrAny); // 対象強敵の撃破記録
    if (stage === 5) g.combat_constraints = [{ type: 'min_boss_defeats', value: 5 }]; // 高位進化条件
  } else {
    g.is_hidden = true;
    g.discovery_key = `evo16_${s.id}`;
    if (stage === 2) Object.assign(g, bossOrAny); // 指定属性で対象ボスを撃破 (the attack's attribute is not recorded: boss defeat only)
    if (stage === 3) { g.allowed_region_ids = [region]; g.time_windows = ['night']; } // 指定地域・時間の複合条件
    if (stage === 4) g.combat_constraints = [{ type: 'min_skill_uses', value: 300 }]; // 指定スキル使用 (no rare recipes exist yet)
    if (stage === 5) g.combat_constraints = [{ type: 'min_boss_defeats', value: 10 }, { type: 'min_parries', value: 30 }]; // 複数の隠し条件
  }
  return { kind: 'evolution', id: `evo16_${s.id.toLowerCase().replace('-', '_')}`, status: 'review', data: { evolution_id: `evo16_${s.id.toLowerCase().replace('-', '_')}`, from_species_id: from, to_species_id: sid(s.id), condition_group: g } };
});

// ---------------------------------------------------------------- target enemies (one per name in the material)
const enemyRows = new Map(); // name -> { region, deep, rare, cat, drops: [] }
for (const it of items) {
  const region = regionOf(it.drop_region);
  const target = SRC.species.find((x) => x.id === it.species_id);
  const key = it.drop_enemy;
  const row = enemyRows.get(key) ?? { name: key, region, rare: key.startsWith('希少種・'), deep: /深部/.test(it.drop_region), cat: CAT[target.category], el: EL[target.attributes.primary] ?? 'none', drops: [] };
  const chance = it.drop_rate_percent / 100;
  row.drops.push({ item_id: coreId(it.species_id), type: chance < 0.05 ? 'rare' : 'chance', chance, min: 1, max: 1 });
  enemyRows.set(key, row);
}
const ROLE = { humanoid: 'ambush', beastfolk: 'fast', aquatic: 'tank', plant_spirit: 'support', demon: 'ranged', angel: 'ranged', dragon: 'tank', giant_oni: 'tank', undead: 'ambush', slime: 'tank', yokai: 'fast', artificial: 'ranged' };
const ATTACK = { ranged: (el) => [A.shot(el)], support: (el) => [A.shot(el), A.bump(el)], tank: (el) => [A.bump(el, { power: 1.2 }), A.slam(el)], fast: (el) => [A.charge(el)], ambush: (el) => [A.bump(el), A.charge(el)] };
const enemySets = [];
let n = 0;
for (const r of enemyRows.values()) {
  n += 1;
  const [lo, hi] = BAND[r.region] ?? [1, 12];
  const role = ROLE[r.cat];
  const el = r.el === 'none' ? 'none' : r.el;
  const lv = r.rare ? [hi + 1, hi + 3] : r.deep ? [Math.round((lo + hi) / 2) + 2, hi + 2] : [lo + 2, Math.round((lo + hi) / 2) + 2];
  const id = `e16_${String(n).padStart(3, '0')}`;
  const desc = r.rare ? `${r.region === 'forest' ? '森' : 'この地'}の隠れた場所にまれに現れる個体。` : r.deep ? 'この地の奥深くに棲む上位の個体。' : 'この地に棲む個体。';
  enemySets.push({ region: r.region, rare: r.rare, deep: r.deep, ...build([[id, r.name, desc, r.cat, SHAPE[r.cat], COLOR[el] ?? '#a0a0a0', [el], [], role, 'territorial', ATTACK[role](el), lv,
    { cls: r.rare ? 'rare' : 'normal', sight: 6, drops: r.drops, respawn: r.rare ? 180 : 45, move: r.cat === 'aquatic' ? ['ground', 'swim'] : ['ground'] }]], r.region) });
}

export const EVO16_RECORDS = [...species, ...cores, ...evolutions, ...enemySets.flatMap((s) => [...s.species, ...s.enemies])];
/** spawn rules to add to existing regions: ordinary targets 1 each, deep variants 1, rare variants 1 (provisional) */
export const EVO16_SPAWNS = {};
// natural mix (owner request 2026-12-15): ordinary core carriers are common (2 each, refilled at once),
// 上位 (deep) variants appear now and then (about 40 s on average per free place, at most 3 per area),
// 希少種 are rare (about 200 s on average, never more than one in an area at a time)
for (const s of enemySets) (EVO16_SPAWNS[s.region] ??= []).push(
  s.rare ? { enemy_id: s.enemies[0].id, max: 1, chance: 0.01, pool: { id: 'rare16', max: 1 } }
    : s.deep ? { enemy_id: s.enemies[0].id, max: 1, chance: 0.05, pool: { id: 'upper16', max: 3 } }
      : { enemy_id: s.enemies[0].id, max: 2 });
