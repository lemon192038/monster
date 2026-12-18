// Generates content/seed/*.json.
// candidates.json: the 360 species candidate names from docs/spec/02 as draft (name + category only; never auto-published).
// starter.json: a minimal provisional set needed to run the game, status "review" (requires admin approval to publish).
import { readFileSync, writeFileSync } from 'node:fs';
import { PHASE1_RECORDS, PHASE1_REGIONS, PHASE1_EXISTING_LINKS } from './areas-phase1.mjs';
import { EVO16_RECORDS, EVO16_SPAWNS } from './evolution-360.mjs';
import { buildUniqueSkills } from './skills-360.mjs';
import { applyLooks } from './looks.mjs';
import { applyAttacks } from './attacks-24.mjs';
import { buildSkillPacks } from './skills-10000.mjs';
import { PHASE2_RECORDS, PHASE2_REGIONS, PHASE2_EXISTING, PHASE2_DUNGEONS, PHASE2_ITEMS } from './areas-phase2.mjs';
import { HYPNOS_RECORDS, HYPNOS_RIFT } from './event-hypnos.mjs';
import { CTHULHU_RECORDS, CTHULHU_ENTRANCE } from './event-cthulhu.mjs';
import { buildMonsterHouse, MH_ENTRANCE } from './monster-house.mjs';
import { SKYEYE_RECORDS, SKYEYE_ENTRANCE, SKYEYE_SPECIES_ID, SKYEYE_CORE_ID, SKYEYE_LOOK } from './event-skyeye.mjs';
import { THOR_RECORDS, THOR_ENTRANCE, THOR_SPECIES_ID, THOR_CORE_ID, THOR_LOOK } from './event-thor.mjs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const here = dirname(fileURLToPath(import.meta.url));
const spec = readFileSync(join(here, '../docs/spec/02_種族_進化資料.md'), 'utf8');

const CATS = [
  ['humanoid', '人族・亜人系'], ['beastfolk', '獣人系'], ['aquatic', '水棲・爬虫・虫系'], ['plant_spirit', '植物・精霊系'],
  ['demon', '悪魔系'], ['angel', '天使・神性系'], ['dragon', '竜・幻獣系'], ['giant_oni', '巨人・鬼系'], ['undead', 'アンデッド系'],
  ['slime', 'スライム・異形系'], ['yokai', '妖怪系'], ['artificial', '人工・宇宙・概念系'],
];
const rec = (kind, id, status, data) => ({ kind, id, status, data });
const out = { candidates: [], starter: [] };

// --- categories (names come straight from the material) ---
CATS.forEach(([id, name], i) => out.starter.push(rec('category', id, 'review', { category_id: id, display_name: name, sort: i + 1 })));

// --- 360 candidates as draft ---
const nameToId = new Map();
for (const [catId, catName] of CATS) {
  const re = new RegExp(`### ${catName.replace(/[・]/g, '.')}\\s*\\n\\s*\\n([^\\n]+)`);
  const m = spec.match(re);
  if (!m) throw new Error('category not found in spec: ' + catName);
  const names = m[1].replace(/。$/, '').split('、').map((s) => s.trim()).filter(Boolean);
  if (names.length !== 30) throw new Error(`${catName}: expected 30, got ${names.length}`);
  names.forEach((name, i) => {
    const id = name === '原始生命体' ? 'primordial_life' : `${catId}_${String(i + 1).padStart(2, '0')}`;
    nameToId.set(name, id);
    out.candidates.push(rec('species', id, 'draft', { species_id: id, display_name: name, category_id: catId }));
  });
}
if (out.candidates.length !== 360) throw new Error('expected 360 candidates');

// --- provisional starter content (status: review). Numbers are provisional and tunable in the admin console. ---
const S = (hp, mp, attack, defense, magic_attack, magic_defense, speed, luck) => ({ hp, mp, attack, defense, magic_attack, magic_defense, speed, luck });
const species = (name, o) => {
  const id = nameToId.get(name);
  return rec('species', id, 'review', {
    species_id: id, display_name: name, category_id: 'slime', candidate_type: 'normal', rarity_tier: 'N', existence_rank: 'none',
    description: '', secondary_attributes: [], resistances: {}, status_resistances: {}, weaknesses: [], movement_traits: ['ground'],
    exclusive_skill_ids: [], habitat_ids: ['grassland'], spawn_rule_ids: [], drop_table_id: null, discovery_policy: 'on_encounter',
    grade_down_species_id: null, data_version: 1, ...o,
  });
};
// replace candidate drafts for the starter species (same id) - starter wins at import time
out.starter.push(
  species('原始生命体', {
    description: '全ての個体が最初に宿る、形の定まらない原始の生命。', base_stats: S(60, 20, 8, 6, 6, 6, 10, 5), growth_profile: S(6, 2, 1.2, 1, 1, 1, 0.5, 0.3),
    body_size: 0.35, primary_attribute: 'life', combo_definition_id: 'combo_basic_2', exclusive_skill_ids: ['skill_pulse'], asset_set_id: 'proc:blob:#9ad06b',
    grade_down_species_id: nameToId.get('微生物'),
  }),
  species('微生物', {
    description: '原始生命体よりさらに小さな、肉眼では捉えにくい生命。', base_stats: S(40, 15, 6, 4, 5, 5, 12, 6), growth_profile: S(5, 2, 1, 0.8, 1, 0.8, 0.6, 0.4),
    body_size: 0.25, primary_attribute: 'life', combo_definition_id: 'combo_basic_2', asset_set_id: 'proc:dot:#c8e0a0', rarity_tier: 'N',
  }),
  species('単細胞生命', {
    description: '一つの細胞で完結した、分裂と吸着に長けた生命。', base_stats: S(110, 40, 16, 12, 14, 12, 14, 8), growth_profile: S(9, 3, 1.8, 1.5, 1.6, 1.4, 0.7, 0.4),
    body_size: 0.4, primary_attribute: 'life', combo_definition_id: 'combo_basic_3', exclusive_skill_ids: ['skill_divide_strike'], asset_set_id: 'proc:cell:#7fc8e8', rarity_tier: 'R',
    grade_down_species_id: 'primordial_life',
  }),
  species('粘液生命', {
    description: '粘る体で衝撃を受け流す、水辺に適応した生命。', base_stats: S(140, 30, 14, 18, 10, 16, 10, 6), growth_profile: S(11, 2.5, 1.6, 2, 1.2, 1.8, 0.5, 0.3),
    body_size: 0.45, primary_attribute: 'water', secondary_attributes: ['life'], resistances: { water: 0.3 }, weaknesses: ['thunder'], movement_traits: ['ground', 'water_walk'],
    combo_definition_id: 'combo_basic_3', exclusive_skill_ids: ['skill_mucus_guard'], asset_set_id: 'proc:slime:#5aa0d8', rarity_tier: 'R', grade_down_species_id: 'primordial_life',
  }),
  species('小型スライム', {
    description: '草原に広く棲む小さなスライム。', base_stats: S(30, 5, 6, 4, 2, 3, 6, 2), growth_profile: S(3, 0, 0.5, 0.4, 0, 0.2, 0.1, 0),
    body_size: 0.35, primary_attribute: 'water', combo_definition_id: 'combo_basic_2', asset_set_id: 'proc:slime:#6cc36c',
  }),
  species('火スライム', {
    description: '体内に熱を蓄えたスライム。触れると火傷を負う。', base_stats: S(55, 10, 11, 6, 8, 5, 7, 3), growth_profile: S(4, 0, 0.6, 0.4, 0.4, 0.3, 0.1, 0),
    body_size: 0.4, primary_attribute: 'fire', weaknesses: ['water'], resistances: { fire: 0.5 }, combo_definition_id: 'combo_basic_2', asset_set_id: 'proc:slime:#e0703c',
    habitat_ids: ['forest'],
  }),
  species('王冠スライム', {
    description: '草原の奥で群れを従える大型のスライム。', base_stats: S(900, 60, 30, 20, 20, 18, 8, 10), growth_profile: S(30, 2, 1, 1, 1, 1, 0.1, 0.1),
    body_size: 1.2, primary_attribute: 'water', combo_definition_id: 'combo_basic_3', asset_set_id: 'proc:crown:#4ab0a0', rarity_tier: 'SR',
  }),
  species('土精', {
    description: '洞窟の土に宿る精霊。', base_stats: S(70, 20, 12, 14, 8, 8, 6, 3), growth_profile: S(4, 1, 0.6, 0.6, 0.4, 0.4, 0.1, 0),
    body_size: 0.45, primary_attribute: 'earth', category_id: 'plant_spirit', combo_definition_id: 'combo_basic_2', asset_set_id: 'proc:spirit:#b08850', habitat_ids: ['cave_1'],
  }),
  species('岩鬼', {
    description: '洞窟の最奥を守る岩の鬼。', base_stats: S(1600, 50, 42, 34, 16, 20, 7, 8), growth_profile: S(40, 1, 1.5, 1.5, 0.5, 0.5, 0.1, 0.1),
    body_size: 1.1, primary_attribute: 'rock', category_id: 'giant_oni', combo_definition_id: 'combo_basic_3', asset_set_id: 'proc:golem:#8a8070', rarity_tier: 'SR', habitat_ids: ['cave_1'],
  }),
);
// starter species that are enemies should be in their real category
for (const r of out.starter) {
  if (r.kind !== 'species') continue;
  const cand = out.candidates.find((c) => c.id === r.id);
  if (cand) r.data.category_id = cand.data.category_id;
}

out.starter.push(
  rec('combo', 'combo_basic_2', 'review', { combo_definition_id: 'combo_basic_2', reset_ms: 700, steps: [
    { power: 1.0, scaling: 'attack', recovery_ms: 420, shape: { kind: 'circle', radius: 0.7, offset: 0.7 } },
    { power: 1.3, scaling: 'attack', recovery_ms: 560, shape: { kind: 'cone', radius: 1.4, angle_deg: 100 } },
  ] }),
  rec('combo', 'combo_basic_3', 'review', { combo_definition_id: 'combo_basic_3', reset_ms: 700, steps: [
    { power: 1.0, scaling: 'attack', recovery_ms: 380, shape: { kind: 'circle', radius: 0.8, offset: 0.7 } },
    { power: 1.1, scaling: 'attack', recovery_ms: 380, shape: { kind: 'cone', radius: 1.5, angle_deg: 110 } },
    { power: 1.6, scaling: 'attack', recovery_ms: 650, shape: { kind: 'line', length: 2.2, width: 0.9 } },
  ] }),
);

const skill = (id, o) => rec('skill', id, 'review', {
  skill_id: id, description: '', category: '物理', attribute: 'none', mp_cost: 0, cooldown_ms: 1000, range: 0, area_shape: null, cast_time_ms: 0,
  recovery_time_ms: 200, target_type: 'enemy', acquisition_methods: ['sp'], sp_cost: null, min_level: 1, species_restrictions: [], category_restrictions: [],
  inheritance_class: 'standard', animation_id: null, sfx_id: null, vfx_id: null, ...o,
});
out.starter.push(
  skill('skill_pulse', { display_name: '生命の脈動', description: '周囲に小さな衝撃を放つ。', category: '種族専用', attribute: 'life', mp_cost: 6, cooldown_ms: 4000,
    area_shape: { kind: 'circle', radius: 1.8 }, acquisition_methods: ['species'], inheritance_class: 'species_bound', effects: [{ type: 'damage', power: 1.4, scaling: 'magic_attack', element: 'life' }] }),
  skill('skill_divide_strike', { display_name: '分裂打', description: '分裂した体で前方を連続で打つ。', category: '種族専用', mp_cost: 10, cooldown_ms: 5000, range: 1,
    area_shape: { kind: 'line', length: 2.5, width: 1 }, acquisition_methods: ['species'], inheritance_class: 'species_bound', effects: [{ type: 'damage', power: 2.2, scaling: 'attack', element: 'none' }] }),
  skill('skill_mucus_guard', { display_name: '粘膜防御', description: '一定時間、防御が上昇する。', category: '防御', attribute: 'water', mp_cost: 12, cooldown_ms: 20000, target_type: 'self',
    acquisition_methods: ['species'], inheritance_class: 'species_bound', effects: [{ type: 'defense_effect', stat: 'defense', percent: 40, duration_ms: 10000, target: 'self' }] }),
  skill('skill_tackle', { display_name: '突進', description: '前方へ素早く移動し、短時間攻撃を受けない。', category: '移動・探索', mp_cost: 5, cooldown_ms: 3000, target_type: 'self', sp_cost: 3,
    effects: [{ type: 'movement', kind: 'dash', distance: 3, iframes_ms: 200 }] }),
  skill('skill_heavy_blow', { display_name: '強打', description: '前方の敵に強い一撃を与える。', mp_cost: 8, cooldown_ms: 3500, range: 0.8, area_shape: { kind: 'circle', radius: 1.0 }, sp_cost: 3,
    effects: [{ type: 'damage', power: 2.4, scaling: 'attack', element: 'none' }] }),
  skill('skill_regen', { display_name: '自己再生', description: '最大HPの25%を回復する。', category: '回復', attribute: 'life', mp_cost: 14, cooldown_ms: 15000, target_type: 'self', sp_cost: 6, min_level: 5,
    effects: [{ type: 'heal', percent: 25, target: 'self' }] }),
  skill('skill_water_shot', { display_name: '水弾', description: '前方へ水の弾を放つ。', category: '属性攻撃', attribute: 'water', mp_cost: 8, cooldown_ms: 2500, range: 3, area_shape: { kind: 'circle', radius: 0.9 }, sp_cost: 4, min_level: 3,
    effects: [{ type: 'damage', power: 1.8, scaling: 'magic_attack', element: 'water' }] }),
  skill('skill_ember', { display_name: '火の粉', description: '前方を焼き、火傷を与えることがある。', category: '属性攻撃', attribute: 'fire', mp_cost: 9, cooldown_ms: 3000, range: 0, area_shape: { kind: 'cone', radius: 2.5, angle_deg: 70 }, sp_cost: 4, min_level: 5,
    effects: [{ type: 'damage', power: 1.6, scaling: 'magic_attack', element: 'fire' }, { type: 'status_apply', status: 'burn', chance: 0.3, duration_ms: 4000 }] }),
  skill('skill_sense', { display_name: '感知', description: '周囲の地形を探り、隠された場所を見つける。', category: '移動・探索', mp_cost: 10, cooldown_ms: 20000, target_type: 'self', sp_cost: 3, min_level: 2,
    effects: [{ type: 'reveal', radius: 10 }] }),
  skill('skill_hardening', { display_name: '硬質化', description: '防御が常に10%上昇する（装備中）。', category: '防御', mp_cost: 0, cooldown_ms: 0, target_type: 'self', sp_cost: 5, min_level: 4,
    effects: [{ type: 'passive', bonus_percent: { defense: 10 } }] }),
  skill('skill_steam_burst', { display_name: '蒸気爆発', description: '水と火を合わせた爆発で周囲を攻撃する。', category: '属性攻撃', attribute: 'water', mp_cost: 20, cooldown_ms: 8000, area_shape: { kind: 'circle', radius: 2.6 },
    acquisition_methods: ['synthesis'], effects: [{ type: 'damage', power: 3.2, scaling: 'magic_attack', element: 'water' }, { type: 'status_apply', status: 'burn', chance: 0.4, duration_ms: 4000 }] }),
  skill('skill_lift', { display_name: '仲間起こし', description: '近くの倒れた仲間を蘇生する。', category: '回復', attribute: 'life', mp_cost: 30, cooldown_ms: 60000, target_type: 'ally_dead', sp_cost: 8, min_level: 10,
    effects: [{ type: 'revive', percent: 30 }] }),
  skill('skill_return_path', { display_name: '帰路の記憶', description: 'ダンジョンから入口の外へ転移する。', category: '移動・探索', mp_cost: 25, cooldown_ms: 120000, target_type: 'self', cast_time_ms: 1500, sp_cost: 6, min_level: 8,
    effects: [{ type: 'escape_dungeon' }] }),
);
out.starter.push(rec('recipe', 'recipe_steam_burst', 'review', {
  recipe_id: 'recipe_steam_burst', result_skill_id: 'skill_steam_burst', ingredient_skill_ids: ['skill_water_shot', 'skill_ember'], required_recipe_item_id: 'item_recipe_steam', allow_duplicate_ingredient: false,
}));

const item = (id, o) => rec('item', id, 'review', {
  item_id: id, description: '', rarity: 'N', stack_limit: 0, use_target: 'self', use_conditions: { in_combat: true }, effect_value: {}, consumed_on_use: true,
  progression_protected: false, event_only: false, asset_id: null, ...o,
});
out.starter.push(
  item('item_herb_small', { display_name: '回復草', description: 'HPを40回復する。', category: 'hp_recovery', effect_type: 'heal_hp', effect_value: { amount: 40 } }),
  item('item_herb_large', { display_name: '大回復草', description: '最大HPの50%を回復する。', category: 'hp_recovery', rarity: 'R', effect_type: 'heal_hp', effect_value: { percent: 50 } }),
  item('item_dew', { display_name: '魔力の雫', description: 'MPを30回復する。', category: 'mp_recovery', effect_type: 'heal_mp', effect_value: { amount: 30 } }),
  item('item_antidote', { display_name: '浄化の実', description: '状態異常をすべて解除する。', category: 'hp_recovery', effect_type: 'cleanse', effect_value: { statuses: 'all' } }),
  // owner decision 2026-12-14 (death penalty = lose one skill): only full revival remains usable; these stay in inventories but do nothing and no longer drop
  item('item_revive_low', { display_name: '再生の欠片', description: '現在は使用できません（2026-12-14 運営決定：復活アイテムは完全再生の核のみ）。', category: 'revival', rarity: 'R', use_target: 'self', use_conditions: { in_combat: false }, effect_type: 'none', effect_value: {} }),
  item('item_revive_mid', { display_name: '再生の結晶', description: '現在は使用できません（2026-12-14 運営決定：復活アイテムは完全再生の核のみ）。', category: 'revival', rarity: 'SR', use_conditions: { in_combat: false }, effect_type: 'none', effect_value: {} }),
  item('item_revive_high', { display_name: '再生の核', description: '現在は使用できません（2026-12-14 運営決定：復活アイテムは完全再生の核のみ）。', category: 'revival', rarity: 'SSR', use_conditions: { in_combat: false }, effect_type: 'none', effect_value: {} }),
  item('item_revive_full', { display_name: '完全再生の核', description: '死亡時に使用。死亡直前の状態へ完全に復元する。', category: 'revival', rarity: 'UR', use_conditions: { in_combat: false }, effect_type: 'revival', effect_value: { revival_profile_id: 'revival_full' } }),
  item('item_respec', { display_name: '忘却の水', description: '割り振った能力ポイントをすべて未使用に戻す。拠点で使用する。', category: 'respec', rarity: 'SR', use_conditions: { in_combat: false, at_base_only: true }, effect_type: 'respec' }),
  item('item_escape', { display_name: '脱出の羽', description: 'ダンジョンから入口の外へ脱出する。', category: 'escape', rarity: 'R', use_conditions: { in_combat: true, in_dungeon_only: true }, effect_type: 'escape_dungeon' }),
  item('item_recipe_steam', { display_name: 'レシピ: 蒸気爆発', description: '合成で「蒸気爆発」を習得するためのレシピ。素材の組み合わせは自分で見つける。', category: 'skill_recipe', rarity: 'SR', use_target: 'none', use_conditions: { in_combat: false }, effect_type: 'recipe', effect_value: { recipe_id: 'recipe_steam_burst' }, consumed_on_use: false }),
  item('item_cell_core', { display_name: '細胞核', description: '進化素材。単細胞生命への進化に必要。', category: 'evolution_material', rarity: 'R', use_target: 'none', use_conditions: { in_combat: false }, effect_type: 'none', consumed_on_use: false }),
  item('item_cave_key', { display_name: '洞窟の古鍵', description: '洞窟の最奥で得られる記録の鍵。', category: 'unlock_key', rarity: 'SR', use_target: 'none', use_conditions: { in_combat: false }, effect_type: 'none', consumed_on_use: false, progression_protected: true }),
);
const prof = (id, o, status = 'review') => rec('revival_profile', id, status, { revival_profile_id: id, keep_species: 'last_evolved', keep_level_percent: 0, keep_allocation_percent: 0, keep_skills: 'none', full_restore: false, hp_percent: 50, mp_percent: 50, ...o });
out.starter.push(
  // disabled by owner decision 2026-12-14: only full revival remains
  prof('revival_low', { display_name: '下位復活', priority: 10 }, 'disabled'),
  prof('revival_mid', { display_name: '中位復活', priority: 20, keep_species: 'current', keep_skills: 'partial_sp_synthesis' }, 'disabled'),
  prof('revival_high', { display_name: '上位復活', priority: 30, keep_species: 'current', keep_level_percent: 50, keep_allocation_percent: 50, keep_skills: 'sp_synthesis', hp_percent: 60 }, 'disabled'),
  prof('revival_full', { display_name: '完全復活', priority: 40, keep_species: 'current', keep_level_percent: 100, keep_allocation_percent: 100, keep_skills: 'all', full_restore: true, hp_percent: 100, mp_percent: 100 }),
);

const enemy = (id, o) => rec('enemy', id, 'review', {
  enemy_id: id, enemy_class: 'normal', stat_growth_percent: 8, attributes: ['none'], resistances: {}, weaknesses: [], phases: [], parry_resistance: 0, respawn_sec: 30,
  ai_profile: { tendency: 'aggressive', sight_range: 6, pursuit_range: 14, flee_hp_percent: 0, group: false }, move_speed: 2.2, drops: [], ...o,
});
const atk = (id, o) => ({ attack_id: id, windup_ms: 600, active_ms: 150, cooldown_ms: 1600, power: 1, scaling: 'attack', element: 'none', range: 1.2, dodgeable: true, parryable: true, shape: { kind: 'circle', radius: 0.9, offset: 0.6 }, ...o });
out.starter.push(
  enemy('enemy_small_slime', { species_id: nameToId.get('小型スライム'), display_name: '小型スライム', level_range: [1, 4], base_stats: S(30, 5, 6, 4, 2, 3, 6, 2), attributes: ['water'],
    ai_profile: { tendency: 'wander', sight_range: 5, pursuit_range: 12, flee_hp_percent: 0, group: true }, exp_reward: 12, asset_set_id: 'proc:slime:#6cc36c',
    attacks: [atk('bump', { windup_ms: 700 })], drops: [{ item_id: 'item_herb_small', type: 'chance', chance: 0.25, min: 1, max: 1 }, { item_id: 'item_dew', type: 'chance', chance: 0.1, min: 1, max: 1 }, { item_id: 'item_cell_core', type: 'rare', chance: 0.03, min: 1, max: 1 }] }),
  enemy('enemy_fire_slime', { species_id: nameToId.get('火スライム'), display_name: '火スライム', level_range: [6, 12], base_stats: S(55, 10, 11, 6, 8, 5, 7, 3), attributes: ['fire'], weaknesses: ['water'], resistances: { fire: 0.5 },
    ai_profile: { tendency: 'territorial', sight_range: 6, pursuit_range: 10, flee_hp_percent: 0, group: false }, exp_reward: 40, asset_set_id: 'proc:slime:#e0703c',
    attacks: [atk('flame', { windup_ms: 800, element: 'fire', scaling: 'magic_attack', power: 1.2, range: 2.4, shape: { kind: 'cone', radius: 2.4, angle_deg: 60 }, status: { status: 'burn', chance: 0.25, duration_ms: 3000 } })],
    drops: [{ item_id: 'item_herb_small', type: 'chance', chance: 0.3, min: 1, max: 2 }, { item_id: 'item_recipe_steam', type: 'rare', chance: 0.02, min: 1, max: 1 }] }),
  enemy('enemy_crown_slime', { species_id: nameToId.get('王冠スライム'), display_name: '王冠スライム', enemy_class: 'region_boss', level_range: [15, 15], base_stats: S(900, 60, 30, 20, 20, 18, 8, 10), attributes: ['water'],
    ai_profile: { tendency: 'territorial', sight_range: 8, pursuit_range: 14, flee_hp_percent: 0, group: false }, move_speed: 1.8, exp_reward: 600, respawn_sec: 600, parry_resistance: 0.3, asset_set_id: 'proc:crown:#4ab0a0',
    attacks: [atk('press', { windup_ms: 1000, power: 1.6, range: 2.5, shape: { kind: 'circle', radius: 2.2 } }), atk('wave', { windup_ms: 1300, power: 1.3, range: 5, scaling: 'magic_attack', element: 'water', shape: { kind: 'line', length: 6, width: 1.6 }, cooldown_ms: 4000 })],
    phases: [{ hp_below_percent: 50, attack_ids: ['press', 'wave'], speed_multiplier: 1.3, summon: { enemy_id: 'enemy_small_slime', count: 3 }, announce: '王冠スライムが仲間を呼んだ' }],
    drops: [{ item_id: 'item_cell_core', type: 'guaranteed', chance: 1, min: 1, max: 1 }, { item_id: 'item_herb_large', type: 'chance', chance: 0.5, min: 1, max: 2 }] }),
  enemy('enemy_earth_spirit', { species_id: nameToId.get('土精'), display_name: '土精', level_range: [8, 14], base_stats: S(70, 20, 12, 14, 8, 8, 6, 3), attributes: ['earth'], weaknesses: ['wind'],
    ai_profile: { tendency: 'ambush', sight_range: 6, pursuit_range: 12, flee_hp_percent: 20, group: false }, exp_reward: 55, asset_set_id: 'proc:spirit:#b08850',
    attacks: [atk('rockfall', { windup_ms: 900, element: 'earth', power: 1.3, range: 3.5, shape: { kind: 'circle', radius: 1.3, offset: 2 } })], drops: [{ item_id: 'item_dew', type: 'chance', chance: 0.25, min: 1, max: 1 }, { item_id: 'item_escape', type: 'chance', chance: 0.05, min: 1, max: 1 }] }),
  enemy('enemy_rock_oni', { species_id: nameToId.get('岩鬼'), display_name: '岩鬼', enemy_class: 'dungeon_boss', level_range: [20, 20], base_stats: S(1600, 50, 42, 34, 16, 20, 7, 8), attributes: ['rock'], weaknesses: ['water'],
    ai_profile: { tendency: 'aggressive', sight_range: 10, pursuit_range: 30, flee_hp_percent: 0, group: false }, move_speed: 2, exp_reward: 1500, respawn_sec: 3600, parry_resistance: 0.5, asset_set_id: 'proc:golem:#8a8070',
    attacks: [atk('smash', { windup_ms: 900, power: 1.8, range: 1.8, shape: { kind: 'cone', radius: 2.2, angle_deg: 90 } }), atk('quake', { windup_ms: 1500, power: 1.4, range: 4, shape: { kind: 'circle', radius: 3.5 }, cooldown_ms: 6000, parryable: false, status: { status: 'paralysis', chance: 0.3, duration_ms: 2000 } })],
    phases: [{ hp_below_percent: 40, attack_ids: ['smash', 'quake'], speed_multiplier: 1.4, summon: { enemy_id: 'enemy_earth_spirit', count: 2 }, announce: '岩鬼の体が赤熱し始めた' }],
    drops: [{ item_id: 'item_respec', type: 'first_kill', chance: 1, min: 1, max: 1 }] }),
);

const gen = (kind, wall, water, tree, lava = 0) => ({ kind, wall, water, tree, lava });
const region = (id, o) => rec('region', id, 'review', {
  region_id: id, map_asset_id: null, ambient_sfx: null, landmarks: [], spawn_rules: [], entrances: [], exits: [], bases: [], boss_points: [], treasure_points: [], hidden_points: [],
  dungeon_entrances: [], movement_requirements: {}, terrain_damage: {}, pvp_allowed: true, is_start_region: false, ...o,
});
out.starter.push(
  region('grassland', { name: '草原', tile_set_id: 'grass', bgm_id: 'bgm_field_calm', weather_profile: [{ weather_id: 'clear', weight: 5 }, { weather_id: 'cloudy', weight: 3 }, { weather_id: 'rain', weight: 2 }, { weather_id: 'fog', weight: 1 }],
    width: 96, height: 72, seed: 1001, generator: gen('field', 0.16, 0.18, 0.2), is_start_region: true,
    landmarks: [{ x: 6, y: 30, w: 10, h: 8, tile: 'floor' }],
    entrances: [{ id: 'start', x: 10, y: 34 }, { id: 'from_forest', x: 92, y: 36 }],
    bases: [{ id: 'base_grass', x: 11, y: 34, radius: 4 }],
    exits: [{ id: 'to_forest', x: 94, y: 36, to_region_id: 'forest', to_entrance_id: 'from_grassland' }],
    spawn_rules: [{ enemy_id: 'enemy_small_slime', max: 14 }],
    boss_points: [{ id: 'crown', x: 70, y: 58, enemy_id: 'enemy_crown_slime' }],
    treasure_points: [{ id: 't1', x: 40, y: 12, items: [{ item_id: 'item_herb_large', qty: 2 }] }],
    hidden_points: [{ id: 'h1', x: 26, y: 62, reveal_radius: 2.5, label: '草むらの窪み', items: [{ item_id: 'item_dew', qty: 3 }] }],
    // owner exception 2026-12-16: 核交換所 next to the start base
    exchange_points: [{ id: 'core_exchange', x: 15, y: 31, label: '核交換所' }],
    dungeon_entrances: [{ id: 'cave_gate', x: 52, y: 40, dungeon_id: 'cave_1' }] }),
  region('forest', { name: '森林', tile_set_id: 'forest', bgm_id: 'bgm_forest', weather_profile: [{ weather_id: 'clear', weight: 3 }, { weather_id: 'rain', weight: 3 }, { weather_id: 'heavy_rain', weight: 1 }, { weather_id: 'fog', weight: 2 }],
    width: 80, height: 80, seed: 2002, generator: gen('field', 0.18, 0.12, 0.32),
    entrances: [{ id: 'from_grassland', x: 3, y: 40 }], exits: [{ id: 'to_grassland', x: 1, y: 40, to_region_id: 'grassland', to_entrance_id: 'from_forest' }],
    bases: [{ id: 'base_forest', x: 8, y: 40, radius: 3 }],
    spawn_rules: [{ enemy_id: 'enemy_fire_slime', max: 10 }, { enemy_id: 'enemy_small_slime', max: 6, periods: ['night'] }],
    treasure_points: [{ id: 'ft1', x: 60, y: 60, items: [{ item_id: 'item_escape', qty: 1 }] }] }),
);
const floor = (n, o) => ({ floor: n, width: 40, height: 32, seed: 3000 + n, generator: gen('cave', 0.3, 0.05, 0.05), randomize_each_entry: true, spawn_rules: [{ enemy_id: 'enemy_earth_spirit', max: 4 + n * 2 }],
  boss_enemy_id: null, chests: [], first_clear_reward: [], special_exit: false, ...o });
out.starter.push(rec('dungeon', 'cave_1', 'review', {
  dungeon_id: 'cave_1', name: '浅い洞窟', region_id: 'grassland', structure: 'random', floor_count: 3, tile_set_id: 'cave', bgm_id: 'bgm_cave', death_item_loss_percent: 20,
  floors: [
    floor(1, { chests: [{ id: 'c1', x: 20, y: 6, items: [{ item_id: 'item_herb_small', qty: 3 }] }] }),
    floor(2, { chests: [{ id: 'c2', x: 8, y: 24, items: [{ item_id: 'item_escape', qty: 1 }] }] }),
    floor(3, { boss_enemy_id: 'enemy_rock_oni', spawn_rules: [], randomize_each_entry: false, generator: gen('open', 0, 0, 0), first_clear_reward: [{ item_id: 'item_cave_key', qty: 1 }], special_exit: true }),
  ],
}));

const evo = (id, from, to, g) => rec('evolution', id, 'review', { evolution_id: id, from_species_id: from, to_species_id: to, condition_group: { condition_group_id: `${id}_g`, condition_mode: 'AND', conditions: [], minimum_level: 50, ...g } });
out.starter.push(
  evo('evo_primordial_to_mucus', 'primordial_life', nameToId.get('粘液生命'), { defeat_records: [{ target_id: 'enemy_small_slime', count: 30 }] }),
  evo('evo_primordial_to_cell', 'primordial_life', nameToId.get('単細胞生命'), { required_items: [{ item_id: 'item_cell_core', qty: 1 }] }),
);

const ach = (id, name, desc, condition, titles = [], decos = [], hidden = false) => rec('achievement', id, 'review', { achievement_id: id, display_name: name, description: desc, hidden, condition, reward_title_ids: titles, reward_decoration_ids: decos });
out.starter.push(
  rec('title', 'title_first_steps', 'review', { title_id: 'title_first_steps', display_name: '目覚めた生命', source: 'achievement' }),
  rec('title', 'title_evolver', 'review', { title_id: 'title_evolver', display_name: '変容者', source: 'evolution' }),
  rec('title', 'title_crown_breaker', 'review', { title_id: 'title_crown_breaker', display_name: '王冠を砕く者', source: 'defeat' }),
  rec('decoration', 'deco_frame_moss', 'review', { decoration_id: 'deco_frame_moss', display_name: '苔の縁取り', slot: 'frame', color: '#5f7f4a' }),
  rec('decoration', 'deco_plate_stone', 'review', { decoration_id: 'deco_plate_stone', display_name: '石の名札', slot: 'nameplate', color: '#7a7468' }),
  ach('ach_level_10', '成長の兆し', 'レベル10に到達する', { type: 'level', value: 10 }, ['title_first_steps']),
  ach('ach_first_evolution', '最初の進化', '一度進化する', { type: 'evolutions', value: 1 }, ['title_evolver'], ['deco_frame_moss']),
  ach('ach_defeat_100', '百の戦い', '敵を100体倒す', { type: 'defeats', value: 100 }, [], ['deco_plate_stone']),
  ach('ach_crown', '王冠の終わり', '王冠スライムを倒す', { type: 'defeats', value: 1, target_id: 'enemy_crown_slime' }, ['title_crown_breaker'], [], true),
  ach('ach_cave_bottom', '洞窟の底', '浅い洞窟の3階に到達する', { type: 'dungeon_floor', dungeon_id: 'cave_1', value: 3 }),
);

const colors = [['moss', '苔', '#8fbf5a'], ['sea', '海', '#4f8fc0'], ['ember', '熾火', '#d0703a'], ['sand', '砂', '#c8b070'], ['violet', '菫', '#9a70c0'], ['ash', '灰', '#a0a0a0'], ['rose', '薔薇', '#c86080'], ['snow', '雪', '#e8eef0']];
colors.forEach(([id, n, hex], i) => out.starter.push(rec('body_color', `color_${id}`, 'review', { color_id: `color_${id}`, display_name: n, hex, sort: i + 1 })));

// event candidates from 07 are ideas only: draft, never published automatically
const evNames = ['星骸の落下', '異界の裂け目', '世界樹の覚醒', '深淵の侵食', '海底遺跡', '紅月の夜', '永久凍土', '火山大噴火', '星降る大地', '神域への門', '世界の脅威', '世界崩壊の前兆', '古代存在の目覚め', '存在しない階層', '反転した世界'];
evNames.forEach((n, i) => out.candidates.push(rec('event', `event_candidate_${String(i + 1).padStart(2, '0')}`, 'draft', { event_id: `event_candidate_${String(i + 1).padStart(2, '0')}`, name: n })));

// --- additional areas, phase 1 (docs/spec/15): provisional numbers, review only ---
out.starter.push(...PHASE1_RECORDS, ...PHASE1_REGIONS);
for (const [rid, l] of Object.entries(PHASE1_EXISTING_LINKS)) {
  const reg = out.starter.find((x) => x.kind === 'region' && x.id === rid);
  reg.data.entrances.push(l.entrance);
  reg.data.exits.push(l.exit);
}

// --- additional areas, phases 2-5 + 15 dungeons (docs/spec/15): provisional numbers, review only ---
out.starter.push(...PHASE2_ITEMS, ...PHASE2_RECORDS, ...PHASE2_REGIONS, ...PHASE2_DUNGEONS);
for (const [rid, add] of Object.entries(PHASE2_EXISTING)) {
  const reg = out.starter.find((x) => x.kind === 'region' && x.id === rid);
  if (!reg) throw new Error(`unknown region ${rid}`);
  for (const [key, list] of Object.entries(add)) reg.data[key] = [...(reg.data[key] ?? []), ...list];
}

// --- 資料16: 360 species from the starting species, evolution cores and the enemies that drop them (review) ---
out.starter.push(...EVO16_RECORDS);
// 資料17: 3 unique skills per species (learned on becoming that species, kept after evolution)
{
  const spRec = new Map(EVO16_RECORDS.filter((r) => r.kind === 'species').map((r) => [r.id, r]));
  const { skills, bySpecies } = buildUniqueSkills((id) => spRec.get(id)?.data.primary_attribute);
  for (const [id, ids] of Object.entries(bySpecies)) { const r = spRec.get(id); if (!r) throw new Error(`資料17: species ${id} not in 資料16`); r.data.exclusive_skill_ids = ids; }
  out.starter.push(...skills);
}
for (const [rid, rules] of Object.entries(EVO16_SPAWNS)) {
  const reg = out.starter.find((x) => x.kind === 'region' && x.id === rid);
  if (!reg) throw new Error(`unknown region ${rid}`);
  reg.data.spawn_rules.push(...rules);
}

// 資料20: SP skills and recipe skills as compact packs
out.starter.push(...buildSkillPacks('review'));

// イベント「ヒュプノスの試練」 (docs/spec/21): review until the owner approves; the rift exists only while the event runs
out.starter.push(...HYPNOS_RECORDS);
{
  const reg = out.starter.find((x) => x.kind === 'region' && x.id === HYPNOS_RIFT.region_id);
  if (!reg) throw new Error('ヒュプノスの試練: region missing');
  reg.data.dungeon_entrances.push(HYPNOS_RIFT.entrance);
}
// イベント「クトゥルフの試練」 (docs/spec/22): review until approved; the entrance is hidden per character until found
out.starter.push(...CTHULHU_RECORDS);
{
  const reg = out.starter.find((x) => x.kind === 'region' && x.id === CTHULHU_ENTRANCE.region_id);
  if (!reg) throw new Error('クトゥルフの試練: region missing');
  reg.data.dungeon_entrances.push(CTHULHU_ENTRANCE.entrance);
}

// ダンジョン「モンスターハウス」 (owner request 2026-12-15)
{
  out.starter.push(buildMonsterHouse(out.starter));
  const reg = out.starter.find((x) => x.kind === 'region' && x.id === MH_ENTRANCE.region_id);
  reg.data.dungeon_entrances.push(MH_ENTRANCE.entrance);
}
// 暗き天を照らす者の試練（資料23）
out.starter.push(...SKYEYE_RECORDS);
{
  const reg = out.starter.find((x) => x.kind === 'region' && x.id === SKYEYE_ENTRANCE.region_id);
  reg.data.dungeon_entrances.push(SKYEYE_ENTRANCE.entrance);
}
// トールの試練（資料24）
out.starter.push(...THOR_RECORDS);
{
  const reg = out.starter.find((x) => x.kind === 'region' && x.id === THOR_ENTRANCE.region_id);
  reg.data.dungeon_entrances.push(THOR_ENTRANCE.entrance);
}

// species looks from their names; enemies show their species' look
const attackCounts = applyAttacks(out.starter);
console.log('attacks', JSON.stringify(attackCounts));
applyLooks(out.starter);
// owner-supplied reference art 2026-12-15: クトゥルフ (旧神) uses its hand-drawn sprite
for (const r of out.starter) if ((r.kind === 'species' && r.id === 'sp_cthulhu_oldgod') || (r.kind === 'enemy' && r.data.species_id === 'sp_cthulhu_oldgod')) r.data.asset_set_id = 'proc:cthulhu:#4a823e';
// 暗き天を照らす者 (資料23 §1-2): hand-drawn single eye with hands; its own beam attack
for (const r of out.starter) if ((r.kind === 'species' && r.id === SKYEYE_SPECIES_ID) || (r.kind === 'enemy' && r.data.species_id === SKYEYE_SPECIES_ID)) {
  r.data.asset_set_id = SKYEYE_LOOK;
  if (r.kind === 'species') r.data.combo_definition_id = 'atk_skyeye';
}
// トール (資料24 §9): hand-drawn northern war god with the hammer; its own hammer combo
for (const r of out.starter) if ((r.kind === 'species' && r.id === THOR_SPECIES_ID) || (r.kind === 'enemy' && r.data.species_id === THOR_SPECIES_ID)) {
  r.data.asset_set_id = THOR_LOOK;
  if (r.kind === 'species') r.data.combo_definition_id = 'atk_thor';
}

writeFileSync(join(here, 'seed/candidates.json'), JSON.stringify(out.candidates, null, 1) + '\n');
// owner decision 2026-12-15: 原始生命体・夢界神・旧神 are evolution targets from every lineage (Lv.50; the two gods need their core)
const ANY = {
  primordial_life: [],
  sp_hypnos_dreamgod: [{ item_id: 'item_core_hypnos', qty: 1 }],
  sp_cthulhu_oldgod: [{ item_id: 'item_core_cthulhu', qty: 1 }],
  [SKYEYE_SPECIES_ID]: [{ item_id: SKYEYE_CORE_ID, qty: 1 }],
  [THOR_SPECIES_ID]: [{ item_id: THOR_CORE_ID, qty: 1 }],
};
for (const r of out.starter) if (r.kind === 'species' && ANY[r.id]) {
  r.data.evolve_from_any = { condition_group_id: `any_${r.id}`, condition_mode: 'AND', conditions: [], minimum_level: 50, required_items: ANY[r.id] };
}
// owner decision 2026-12-15: every enemy of 潮騒の海岸 drops 潜水の泡 at 5%
{
  const coast = out.starter.find((x) => x.kind === 'region' && x.id === 'region_coast');
  const ids = new Set([...coast.data.spawn_rules.map((s) => s.enemy_id), ...coast.data.boss_points.map((b) => b.enemy_id).filter(Boolean)]);
  for (const r of out.starter) if (r.kind === 'enemy' && ids.has(r.id) && !r.data.drops.some((d) => d.item_id === 'item_dive_bubble')) {
    r.data.drops.push({ item_id: 'item_dive_bubble', type: 'chance', chance: 0.05, min: 1, max: 1 });
  }
}
// owner decision 2026-12-16: every area boss (region_boss) drops 忘却の水 at 10%; the item is published
{
  const w = out.starter.find((x) => x.kind === 'item' && x.id === 'item_respec');
  w.status = 'published';
  for (const r of out.starter) if (r.kind === 'enemy' && r.data.enemy_class === 'region_boss' && !r.data.drops.some((d) => d.item_id === 'item_respec')) {
    r.data.drops.push({ item_id: 'item_respec', type: 'chance', chance: 0.1, min: 1, max: 1 });
  }
}
// owner decision 2026-12-16: every divine boss hits ten times harder (攻撃・魔法攻撃 ×10)
for (const r of out.starter) if (r.kind === 'enemy' && r.data.enemy_class === 'divine') {
  r.data.base_stats = { ...r.data.base_stats, attack: r.data.base_stats.attack * 10, magic_attack: r.data.base_stats.magic_attack * 10 };
}
// owner decision 2026-12-16: the four divine bosses get HP ×10 and every attack's cooldown halved (normal attacks, skills and finishers)
for (const r of out.starter) if (r.kind === 'enemy' && ['enemy_hypnos', 'enemy_cthulhu', 'enemy_skyeye', 'enemy_thor'].includes(r.id)) {
  r.data.base_stats = { ...r.data.base_stats, hp: r.data.base_stats.hp * 10 };
  // owner decision 2026-12-16 (later): Cthulhu's HP cut to three quarters (160000 → 120000)
  if (r.id === 'enemy_cthulhu') r.data.base_stats.hp = Math.round(r.data.base_stats.hp * 0.75);
  r.data.attacks = r.data.attacks.map((x) => ({ ...x, cooldown_ms: Math.round(x.cooldown_ms / 2),
    ...(x.cooldown_by_hp ? { cooldown_by_hp: { ...x.cooldown_by_hp, max_ms: Math.round(x.cooldown_by_hp.max_ms / 2), min_ms: Math.round(x.cooldown_by_hp.min_ms / 2) } } : {}) }));
}
// owner decision 2026-12-18: area bosses become as strong as the divine bosses were made (HP ×10, 攻撃・魔法攻撃 ×10,
// cooldowns halved); 希少種 and 上位種 get matching strength; the divine bosses go far past ordinary play
{
  const UPPER_DESC = 'この地の奥深くに棲む上位の個体。';
  const spDesc = new Map(out.starter.filter((x) => x.kind === 'species').map((x) => [x.id, x.data.description]));
  const scale = (r, hp, atk, def, cd) => {
    const b = r.data.base_stats;
    r.data.base_stats = { ...b, hp: Math.round(b.hp * hp), attack: Math.round(b.attack * atk), magic_attack: Math.round(b.magic_attack * atk),
      defense: Math.round(b.defense * def), magic_defense: Math.round(b.magic_defense * def) };
    if (cd !== 1) r.data.attacks = r.data.attacks.map((x) => ({ ...x, cooldown_ms: Math.round(x.cooldown_ms * cd),
      ...(x.cooldown_by_hp ? { cooldown_by_hp: { ...x.cooldown_by_hp, max_ms: Math.round(x.cooldown_by_hp.max_ms * cd), min_ms: Math.round(x.cooldown_by_hp.min_ms * cd) } } : {}) }));
  };
  for (const r of out.starter) {
    if (r.kind !== 'enemy') continue;
    const c = r.data.enemy_class;
    if (c === 'region_boss') scale(r, 10, 10, 1, 0.5);
    else if (['enemy_hypnos', 'enemy_cthulhu', 'enemy_skyeye', 'enemy_thor'].includes(r.id)) scale(r, 3, 3, 2, 1);
    else if (c === 'rare') scale(r, 4, 3, 1.5, 0.75);
    else if (c === 'normal' && spDesc.get(r.data.species_id) === UPPER_DESC) scale(r, 2.5, 2, 1.3, 0.85);
  }
}
// owner decision 2026-12-16: dungeon clear rewards repeat on every clear, so the god cores no longer say 「初めて」
for (const r of out.starter) if (r.kind === 'item' && r.data.description.includes('を初めて討伐したときに残る')) r.data.description = r.data.description.replace('を初めて討伐したときに残る', 'を討伐するたびに残る');
writeFileSync(join(here, 'seed/starter.json'), JSON.stringify(out.starter, null, 1) + '\n');
console.log(`candidates=${out.candidates.length} starter=${out.starter.length}`);
