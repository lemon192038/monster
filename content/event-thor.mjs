// 神格種族「トール」と「トールの試練」(docs/spec/24_トール_神格種族_試練_ボス戦_ドット絵仕様書.docx).
// The material fixes the structure: no SAN — instead the combat gauge 雷電支力 (rises on lightning hits, decays, high = more
// lightning damage, max = 帯電過多 where each dodge discharges, 避雷柱 lower it); the way in (轟天の裂け目 → 嵐の楔 → 雷紋 →
// 雷嵐の王座), the stages (雷紋の読み取り / 帰還する槌 / 残像の連鎖 / 嵐の王座), failure by HP 0 or time limit, the boss's
// four forms at 75/50/25% with untouchable transitions, the normal loop 1→1→2→3, the returning hammer, the afterimage,
// the predicted strikes, skills S1–S5 with priority, エル・トール (instant kill, cooldown shrinking with HP), and the
// first-clear rewards (進化資格 via 王雷の核, title 嵐を越えし者; low-chance 砕けぬ雷鉄 / 嵐王の残響). Currency is a banned
// feature and is left out. Every number is an initial proposal and adjustable; TIER5 like the other gods.
import { build } from './areas-phase1.mjs';

const S = (hp, mp, attack, defense, magic_attack, magic_defense, speed, luck) => ({ hp, mp, attack, defense, magic_attack, magic_defense, speed, luck });
const fill = (a) => ({ active_ms: 150, cooldown_ms: 1600, dodgeable: true, parryable: true, ...a });

export const THOR_EVENT_ID = 'event_thor_trial';
export const THOR_DUNGEON_ID = 'dungeon_thor_trial';
export const THOR_CORE_ID = 'item_core_thor';
export const THOR_SPECIES_ID = 'sp_thor_god';
export const THOR_LOOK = 'proc:thor:#2c3a5c';
const IRON_ID = 'item_thor_iron';
const ECHO_ID = 'item_thor_echo';
const TITLE_ID = 'title_storm_crosser';

// ---------------------------------------------------------------- 試練の敵
const mobs = build([
  ['storm_spirit', '雷霆の精', '嵐の裂け目に漂う小さな雷の塊。近づく者へ放電する。', 'yokai', 'wisp', '#a8d8f0', ['thunder', 'wind'], ['earth'], 'fast', 'aggressive',
    [{ attack_id: 'spark', windup_ms: 800, power: 1.2, scaling: 'magic_attack', element: 'thunder', range: 1.8, shape: { kind: 'circle', radius: 1.4 } },
      { attack_id: 'arc', windup_ms: 1000, power: 1.1, scaling: 'magic_attack', element: 'thunder', range: 5, shape: { kind: 'line', length: 6, width: 0.8 }, cooldown_ms: 3200 }], [88, 92], {}],
  // 雷紋の読み取り: a stationary sigil that calls lightning on marked spots
  ['storm_sigil', '雷紋の柱', '床に刻まれた雷紋を守る石柱。紋の光る場所へ雷を呼ぶ。光の順番を読めば避けられる。', 'artificial', 'golem', '#5a6a8a', ['thunder', 'earth'], ['water'], 'tank', 'territorial',
    [{ attack_id: 'sigil_strike', windup_ms: 1300, power: 1.4, scaling: 'magic_attack', element: 'thunder', range: 14, shape: { kind: 'circle', radius: 0.5 }, cooldown_ms: 3000, volley: { count: 5, interval_ms: 350, radius: 1.5, spread: 4 } },
      { attack_id: 'sigil_ring', windup_ms: 1500, power: 1.2, scaling: 'magic_attack', element: 'thunder', range: 3, shape: { kind: 'circle', radius: 3 }, cooldown_ms: 6000, parryable: false }],
    [92, 92], { cls: 'dungeon_boss', speed: 0, sight: 14, pursuit: 30, respawn: 3600 }],
  // 帰還する槌: throws its hammer, which hits on the way out and on the way back
  ['hammer_wraith', '帰還する槌の亡霊', '雷神の槌に宿った戦士の亡霊。投げた槌は少し外側の軌道で必ず手元へ戻る。槌が戻るまでは無防備になる。', 'undead', 'wraith', '#8a9ab8', ['thunder'], ['holy'], 'tank', 'aggressive',
    [{ attack_id: 'wraith_swing', windup_ms: 900, power: 1.4, scaling: 'attack', element: 'thunder', range: 2, shape: { kind: 'cone', radius: 2.2, angle_deg: 100 } },
      { attack_id: 'wraith_throw', windup_ms: 1100, power: 1.5, scaling: 'attack', element: 'thunder', range: 10, shape: { kind: 'line', length: 11, width: 1.1 }, cooldown_ms: 4500, parryable: false, returns: { delay_ms: 1300, offset: 1.2, power_percent: 80 } }],
    [94, 94], { cls: 'dungeon_boss', speed: 1.8, sight: 14, pursuit: 30, respawn: 3600 }],
  // 残像の連鎖: every attack is replayed by its afterimage
  ['thunder_shade', '雷影の戦士', '稲妻の残像をまとった戦士。攻撃のたびに、少し遅れて残像が同じ攻撃をなぞる。', 'undead', 'wraith', '#c8d8f8', ['thunder', 'wind'], ['earth'], 'fast', 'aggressive',
    [{ attack_id: 'shade_slash', windup_ms: 800, power: 1.3, scaling: 'attack', element: 'thunder', range: 2.2, shape: { kind: 'cone', radius: 2.4, angle_deg: 90 } },
      { attack_id: 'shade_dash', windup_ms: 1000, power: 1.4, scaling: 'attack', element: 'thunder', range: 6, shape: { kind: 'line', length: 7, width: 1 }, cooldown_ms: 3500 }],
    [96, 96], { cls: 'dungeon_boss', speed: 2.6, sight: 14, pursuit: 30, respawn: 3600 }],
], THOR_DUNGEON_ID);
for (const sp of mobs.species) sp.data.habitat_ids = [];
for (const e of mobs.enemies) {
  // the stage guardians are bosses of the trial, not of the field: no extra drops, fixed HP
  if (e.data.enemy_class === 'dungeon_boss') { e.data.base_stats.hp = { enemy_storm_sigil: 10000, enemy_hammer_wraith: 11500, enemy_thunder_shade: 12500 }[e.id];
    // owner request 2026-12-15: the trial's bosses hit harder
    e.data.base_stats.attack = Math.round(e.data.base_stats.attack * 1.3); e.data.base_stats.magic_attack = Math.round(e.data.base_stats.magic_attack * 1.3); e.data.stat_growth_percent = 0; e.data.exp_reward = 3000; }
  if (e.id === 'enemy_thunder_shade') e.data.afterimage = { delay_ms: 500, power_percent: 45 };
}
const SPIRIT_ID = 'enemy_storm_spirit';

// ---------------------------------------------------------------- 種族（資料 §7）
const THUNDER = 'thunder';
const restrict = (sk, how) => ({
  kind: 'skill', id: sk.skill_id, status: 'review', data: {
    animation_id: null, sfx_id: null, vfx_id: null, category_restrictions: [], species_restrictions: [THOR_SPECIES_ID], ...sk,
    ...(how === 'species'
      ? { acquisition_methods: ['species'], sp_cost: null, min_level: 1, inheritance_class: 'species_bound', keep_on_evolve: true }
      : { acquisition_methods: ['sp'], inheritance_class: 'standard' }),
  },
});
const uniqueSkills = [
  {
    skill_id: 'us_thor_1', display_name: '雷神の器', category: 'passive', attribute: THUNDER, mp_cost: 0, cooldown_ms: 0,
    description: '雷を宿すための器。攻撃と速度がわずかに上がる。',
    effects: [{ type: 'passive', bonus_percent: { attack: 8, speed: 5 } }], range: 0, area_shape: null, target_type: 'self', cast_time_ms: 0, recovery_time_ms: 0,
  },
  {
    skill_id: 'us_thor_2', display_name: '雷槌招来', category: 'unique', attribute: THUNDER, mp_cost: 28, cooldown_ms: 8000,
    description: '雷槌を正面へ投げる。槌は往きと戻りの二度、直線上の敵を打つ。',
    effects: [{ type: 'area_damage', power: 1.1, scaling: 'attack', element: THUNDER, shape: { kind: 'line', length: 7, width: 1 }, range: 0, ticks: 2, interval_ms: 700, delay_ms: 0 }],
    range: 7, area_shape: { kind: 'line', length: 7, width: 1 }, target_type: 'area', cast_time_ms: 350, recovery_time_ms: 300,
  },
  {
    skill_id: 'us_thor_3', display_name: '雷閃', category: 'unique', attribute: THUNDER, mp_cost: 16, cooldown_ms: 6500,
    description: '稲妻となって短い距離を一瞬で移動する。移動の間は攻撃を受けない。',
    effects: [{ type: 'movement', kind: 'blink', distance: 5, iframes_ms: 300 }], range: 5, area_shape: null, target_type: 'self', cast_time_ms: 0, recovery_time_ms: 150,
  },
].map((s) => restrict(s, 'species'));
const spSkills = [
  ['sk_thor_return', '返雷の槌', '投げた槌を呼び戻し、戻る軌道上の敵をもう一度打つ。', 22, 1, 10000,
    [{ type: 'area_damage', power: 1.3, scaling: 'attack', element: THUNDER, shape: { kind: 'line', length: 8, width: 1.2 }, range: 0, ticks: 2, interval_ms: 600, delay_ms: 300 }], { kind: 'line', length: 8, width: 1.2 }, 'area', 20, 1],
  ['sk_thor_shadow', '雷影分身', '雷の残像を残す。残像は少し遅れて周囲をなぞるように攻撃する。', 26, 14000, 14000,
    [{ type: 'area_damage', power: 0.7, scaling: 'attack', element: THUNDER, shape: { kind: 'circle', radius: 2.5 }, range: 0, ticks: 3, interval_ms: 500, delay_ms: 500 }], { kind: 'circle', radius: 2.5 }, 'self', 24, 20],
  ['sk_thor_twin', '双槌旋舞', '二本の雷槌を構えて旋回し、周囲を連続で打つ。', 30, 15000, 15000,
    [{ type: 'area_damage', power: 0.6, scaling: 'attack', element: THUNDER, shape: { kind: 'circle', radius: 3 }, range: 0, ticks: 4, interval_ms: 300, delay_ms: 0 }], { kind: 'circle', radius: 3 }, 'self', 26, 30],
  ['sk_thor_spears', '雷槍陣', '周囲に雷の槍を放ち、範囲内の敵を打って痺れさせることがある。', 34, 15000, 15000,
    [{ type: 'area_damage', power: 1.1, scaling: 'magic_attack', element: THUNDER, shape: { kind: 'circle', radius: 4.5 }, range: 0, ticks: 1, interval_ms: 300, delay_ms: 200 },
      { type: 'status_apply', status: 'paralysis', chance: 0.3, duration_ms: 1000 }], { kind: 'circle', radius: 4.5 }, 'self', 28, 40],
  ['sk_thor_haste', '神速連撃', 'しばらくの間、速度が大きく上がる。', 24, 10000, 10000,
    [{ type: 'defense_effect', stat: 'speed', percent: 30, duration_ms: 5000, target: 'self' }], null, 'self', 22, 50],
  ['sk_thor_judgement', '天雷の裁き', '狙った場所へ少し遅れて巨大な落雷を落とす。即死はしない。', 48, 18000, 18000,
    [{ type: 'area_damage', power: 2.6, scaling: 'magic_attack', element: THUNDER, shape: { kind: 'circle', radius: 2.5 }, range: 6, ticks: 1, interval_ms: 300, delay_ms: 1200 }], { kind: 'circle', radius: 2.5 }, 'area', 34, 60],
  ['sk_thor_heart', '嵐の心臓', '胸の奥で嵐が脈打つ。攻撃と魔法攻撃が上がる。', 0, 0, 0,
    [{ type: 'passive', bonus_percent: { attack: 6, magic_attack: 6 } }], null, 'self', 30, 70],
  ['sk_thor_release', '王雷解放', '溜めた雷をすべて解き放ち、周囲一帯を打つ。', 80, 60000, 60000,
    [{ type: 'area_damage', power: 3.2, scaling: 'attack', element: THUNDER, shape: { kind: 'circle', radius: 5 }, range: 0, ticks: 1, interval_ms: 300, delay_ms: 600 }], { kind: 'circle', radius: 5 }, 'self', 40, 80],
].map(([skill_id, display_name, description, mp_cost, _cooldown, cd, effects, area_shape, target_type, sp_cost, min_level]) => restrict({
  skill_id, display_name, description, category: effects[0].type === 'passive' ? 'passive' : 'active', attribute: THUNDER, mp_cost, cooldown_ms: effects[0].type === 'passive' ? 0 : cd,
  effects, range: effects[0].range ?? 0, area_shape, target_type, cast_time_ms: skill_id === 'sk_thor_release' ? 1200 : effects[0].type === 'passive' ? 0 : 300, recovery_time_ms: effects[0].type === 'passive' ? 0 : 300,
  sp_cost, min_level,
}, 'sp'));

// 通常攻撃: 雷槌の振り下ろし（2段目で雷を落とす）
const combo = {
  kind: 'combo', id: 'atk_thor', status: 'review', data: {
    combo_definition_id: 'atk_thor', display_name: '雷槌連打',
    description: '雷槌の薙ぎ払いから振り下ろしへつなぐ。二段目は雷を伴い、周囲の敵を打って痺れを蓄積する。',
    reset_ms: 800, element_build: 30,
    steps: [
      { style: 'smash', power: 1.3, scaling: 'attack', recovery_ms: 520, element: THUNDER, shape: { kind: 'cone', radius: 1.5, angle_deg: 110 }, build: [{ kind: 'flinch', amount: 30 }] },
      { style: 'quake', power: 1.7, scaling: 'attack', recovery_ms: 720, element: THUNDER, shape: { kind: 'circle', radius: 1.6, offset: 0.8 }, build: [{ kind: 'flinch', amount: 40 }],
        follow_up: { delay_ms: 200, power: 0.5, scaling: 'magic_attack', element: THUNDER, style: 'lightburst', shape: { kind: 'circle', radius: 1.2, offset: 1 } } },
    ],
  },
};

// TIER5: every stat above the TIER4 maximum of 資料16, shaped by §7 (攻撃・HP 高め, 速度 中, 魔法防御 やや低め)
const species = {
  kind: 'species', id: THOR_SPECIES_ID, status: 'review', data: {
    species_id: THOR_SPECIES_ID, display_name: 'トール', category_id: 'humanoid', candidate_type: 'special', rarity_tier: 'EX', existence_rank: 'Divine',
    description: '雷と嵐を統べる北方の戦神。銀と金の長い髪と編んだ髭、紺と鉄の鎧に金の縁取り、青灰の外套をまとう。白く光る雷核を宿した大槌は、投げても必ず手元へ戻る。',
    base_stats: S(800, 300, 168, 132, 128, 116, 70, 46), growth_profile: S(64, 24, 13.4, 10.6, 10.2, 9.3, 5.6, 3.7), body_size: 0.9,
    primary_attribute: THUNDER, secondary_attributes: ['wind', 'earth'], resistances: { thunder: 0.4, wind: 0.2 },
    status_resistances: { paralysis: 0.6, flinch: 0.3 }, weaknesses: ['water'],
    movement_traits: ['ground'], combo_definition_id: 'atk_thor', exclusive_skill_ids: uniqueSkills.map((s) => s.id),
    habitat_ids: [], spawn_rule_ids: [], drop_table_id: null, discovery_policy: 'on_encounter', grade_down_species_id: null, data_version: 1,
    asset_set_id: THOR_LOOK,
  },
};

// ---------------------------------------------------------------- ボス（資料 §6）
const bossAttacks = [
  // 通常攻撃（ループ 1→1→2→3）
  { attack_id: 'thor_swing', windup_ms: 900, power: 1.5, scaling: 'attack', element: THUNDER, range: 2.6, shape: { kind: 'cone', radius: 2.8, angle_deg: 110 }, cooldown_ms: 600, active_ms: 250 },
  { attack_id: 'thor_throw', windup_ms: 1100, power: 1.6, scaling: 'attack', element: THUNDER, range: 11, shape: { kind: 'line', length: 12, width: 1.2 }, cooldown_ms: 600, parryable: false,
    returns: { delay_ms: 1400, offset: 1.3, power_percent: 80 } },
  { attack_id: 'thor_bolts', windup_ms: 1200, power: 1.4, scaling: 'magic_attack', element: THUNDER, range: 12, shape: { kind: 'circle', radius: 0.5 }, cooldown_ms: 600, parryable: false,
    volley: { count: 5, interval_ms: 250, radius: 1.5, spread: 4 } },
  // 第3形態からのスキル（優先度の高い順に S2 > S3 > S5 > S4 > S1）
  { attack_id: 'thor_blink', windup_ms: 600, power: 1.3, scaling: 'attack', element: THUNDER, range: 14, shape: { kind: 'circle', radius: 2 }, cooldown_ms: 6500, teleport: true, skill_priority: 1, untraceable: true },
  { attack_id: 'thor_shadow_boost', windup_ms: 600, power: 0, scaling: 'attack', element: THUNDER, range: 30, shape: { kind: 'circle', radius: 0.5 }, cooldown_ms: 15000, parryable: false, skill_priority: 5, untraceable: true,
    self_buff: { kind: 'afterimage', duration_ms: 10000, name: '雷影の加速（残像が強まった）' } },
  { attack_id: 'thor_twin_spin', windup_ms: 1300, power: 1.4, scaling: 'attack', element: THUNDER, range: 5, shape: { kind: 'circle', radius: 5 }, cooldown_ms: 15000, parryable: false, skill_priority: 4,
    safe_spots: { count: 3, fakes: 0, distance: 3.2, radius: 1.3 } },
  { attack_id: 'thor_haste', windup_ms: 600, power: 0, scaling: 'attack', element: THUNDER, range: 30, shape: { kind: 'circle', radius: 0.5 }, cooldown_ms: 10000, parryable: false, skill_priority: 2, untraceable: true,
    self_buff: { kind: 'haste', duration_ms: 5000, name: '神速の連打（攻撃が速くなった）' } },
  { attack_id: 'thor_spears', windup_ms: 1200, power: 1.5, scaling: 'magic_attack', element: THUNDER, range: 14, shape: { kind: 'line', length: 14, width: 1 }, cooldown_ms: 15000, parryable: false, skill_priority: 3,
    spokes: { count: 8 } },
  // 第4形態 エル・トール: 前方の巨大な円、1.5秒の予兆、被弾は即死。再使用はHPが減るほど短い（最短15秒）
  { attack_id: 'el_thor', windup_ms: 1500, power: 3, scaling: 'attack', element: THUNDER, range: 6, shape: { kind: 'circle', radius: 4.5, offset: 3 }, cooldown_ms: 60000, parryable: false, skill_priority: 10, untraceable: true,
    instant_kill: true, cooldown_by_hp: { max_ms: 60000, min_ms: 15000, from_percent: 25 } },
].map(fill);

const boss = {
  kind: 'enemy', id: 'enemy_thor', status: 'review', data: {
    enemy_id: 'enemy_thor', species_id: THOR_SPECIES_ID, display_name: 'トール', enemy_class: 'divine', level_range: [100, 100],
    base_stats: S(30000, 500, 340, 220, 280, 190, 12, 12), stat_growth_percent: 0, attributes: [THUNDER, 'wind'], resistances: { thunder: 0.5 }, weaknesses: ['water'],
    ai_profile: { tendency: 'territorial', sight_range: 16, pursuit_range: 40, flee_hp_percent: 0, group: false },
    move_speed: 2.2, attacks: bossAttacks,
    lethal_unless_mdef_alloc: 300,
    attack_loop: ['thor_swing', 'thor_swing', 'thor_throw', 'thor_bolts'],
    phase_names: ['第1形態：雷槌の戦神', '第2形態：雷影の戦神', '第3形態：嵐の戦神', '第4形態：王雷の戦神'],
    phases: [
      { hp_below_percent: 75, attack_ids: ['thor_swing', 'thor_throw', 'thor_bolts'], speed_multiplier: 1.05, summon: null, transition_ms: 2500,
        afterimage: { delay_ms: 500, power_percent: 40 }, predict_strike: { every_ms: 2000, delay_ms: 1000, radius: 1.3, power: 1.1 },
        announce: '雷光が弾け、トールの背後に雷の残像が立った。残像は直前の攻撃をなぞる。足元に印が出たら、その場を離れよう' },
      { hp_below_percent: 50, attack_ids: ['thor_swing', 'thor_throw', 'thor_bolts', 'thor_blink', 'thor_shadow_boost', 'thor_twin_spin', 'thor_haste', 'thor_spears'], speed_multiplier: 1.1, summon: null, transition_ms: 2500,
        announce: '嵐が王座を包んだ。トールが雷の技を使い始める。双槌の旋回と雷槍の放射には必ず隙間がある' },
      { hp_below_percent: 25, attack_ids: ['thor_swing', 'thor_throw', 'thor_bolts', 'thor_blink', 'thor_shadow_boost', 'thor_twin_spin', 'thor_haste', 'thor_spears', 'el_thor'], speed_multiplier: 1.15, summon: null, transition_ms: 3000,
        announce: '王雷が槌に集まっていく。エル・トールの予兆（前方の巨大な円）を見たら、すぐに円の外へ出よう。当たると即死する' },
    ],
    parry_resistance: 0.5, exp_reward: 6000, respawn_sec: 600, asset_set_id: THOR_LOOK,
    // 低確率の追加報酬（資料 §5）。通貨は禁止機能のため出さない
    drops: [{ item_id: IRON_ID, type: 'rare', chance: 0.08, min: 1, max: 1 }, { item_id: ECHO_ID, type: 'rare', chance: 0.03, min: 1, max: 1 }],
  },
};

const item = (item_id, display_name, description, extra = {}) => ({
  kind: 'item', id: item_id, status: 'review', data: {
    item_id, display_name, description, category: 'record', rarity: 'SR', stack_limit: 0, use_target: 'none', use_conditions: {}, effect_type: 'none', effect_value: {},
    consumed_on_use: false, progression_protected: false, event_only: true, asset_id: null, ...extra,
  },
});
const core = item(THOR_CORE_ID, '王雷の核', 'トールを初めて討伐したときに残る雷の核。所持しているだけでは進化しない。Lv.50以上で、トールへの進化を選べるようになる。', {
  category: 'evolution_material', rarity: 'UR', use_conditions: { in_combat: false }, progression_protected: true, evolution_target_species_id: THOR_SPECIES_ID,
});
const iron = item(IRON_ID, '砕けぬ雷鉄', '雷嵐の王座でまれに見つかる、決して砕けない鉄片。収集用の品。');
const echo = item(ECHO_ID, '嵐王の残響', '嵐の王が去った後に残る雷鳴のかけら。耳を近づけると遠い雷が聞こえる。収集用の品。', { rarity: 'UR' });

const title = { kind: 'title', id: TITLE_ID, status: 'review', data: { title_id: TITLE_ID, display_name: '嵐を越えし者', source: 'defeat' } };
const achievement = {
  kind: 'achievement', id: 'ach_thor', status: 'review', data: {
    achievement_id: 'ach_thor', display_name: '嵐を越えて', description: '雷嵐の王座でトールを討伐する', hidden: true,
    condition: { type: 'defeats', value: 1, target_id: 'enemy_thor' }, reward_title_ids: [TITLE_ID], reward_decoration_ids: [],
  },
};

// ---------------------------------------------------------------- 雷嵐の王座（5区画, 資料 §4）
const gen = (wall) => ({ kind: 'open', wall, water: 0, tree: 0, lava: 0 });
const floor = (n, spawn, rlyeh, extra = {}) => ({
  floor: n, width: 40, height: 32, seed: 9800 + n, generator: gen(n === 1 ? 0.06 : 0.02), randomize_each_entry: false,
  spawn_rules: spawn, boss_enemy_id: null, chests: [], first_clear_reward: [], special_exit: false, rlyeh: { signs: [], stairs_requires: [], ...rlyeh }, ...extra,
});
const rods = (...pts) => ({ rods: pts.map(([x, y], i) => ({ id: `rod${i + 1}`, x, y })) });
const MIN = 60000;
const dungeon = {
  kind: 'dungeon', id: THOR_DUNGEON_ID, status: 'review', data: {
    dungeon_id: THOR_DUNGEON_ID, name: '雷嵐の王座', region_id: 'region_cliff', structure: 'special', floor_count: 5, tile_set_id: 'storm', bgm_id: null,
    death_item_loss_percent: 0,
    // 雷電支力（資料 §3, 数値は初期提案）。SAN値ではない
    charge: {
      label: '雷電支力', element: THUNDER, per_hit: 18, decay_per_sec: 4, high: 60, high_damage_percent: 30,
      overload_ms: 6000, overload_power: 0.8, overload_radius: 2.2, rod_amount: 60, rod_cooldown_ms: 20000,
    },
    floors: [
      floor(1, [{ enemy_id: SPIRIT_ID, max: 3 }], {
        area: 'storm_rift', title: '轟天の裂け目', ...rods([6, 26], [34, 6]),
        intro: '雲の上まで続く断崖の裂け目。三本の嵐の楔が雷を地面へ縫い留めている。楔を調べ、刻まれた雷紋を読み取ろう。',
        stairs_requires: ['thor_wedge_1', 'thor_wedge_2', 'thor_wedge_3'], stairs_hint: '雷の壁が道を塞いでいる。三本の嵐の楔をすべて調べよう',
        signs: [
          { id: 'w1', x: 8, y: 8, label: '第一の嵐の楔', text: '楔に雷紋が刻まれている。「雷は光の順に落ちる。最初に光った場所から離れよ」', flag: 'thor_wedge_1' },
          { id: 'w2', x: 32, y: 24, label: '第二の嵐の楔', text: '楔に雷紋が刻まれている。「投げられた槌は、少し外を回って必ず戻る」', flag: 'thor_wedge_2' },
          { id: 'w3', x: 20, y: 16, label: '第三の嵐の楔', text: '楔に雷紋が刻まれている。「雷の影は、少し遅れて同じ技をなぞる」', flag: 'thor_wedge_3' },
        ],
      }),
      floor(2, [], {
        area: 'storm_stage', title: '雷紋の読み取り', ...rods([5, 5], [34, 26]),
        intro: '床一面に雷紋が光る広間。雷紋の柱が光った場所へ順番に雷を落とす。光の順番を読んで避けよう。雷に打たれるほど雷電支力がたまる。',
        stairs_requires: [], stairs_hint: '雷紋の柱が道を塞いでいる。柱を倒そう',
        signs: [{ id: 'lore', x: 20, y: 4, label: '雷紋の碑', text: '「雷電支力が高まるほど、雷はより深く身を焼く。避雷柱に触れれば雷を逃がせる」' }],
        clear_flag: 'thor_stage_sigil',
      }, { boss_enemy_id: 'enemy_storm_sigil' }),
      floor(3, [], {
        area: 'storm_stage', title: '帰還する槌', ...rods([5, 26], [34, 5]),
        intro: '槌の亡霊が待つ回廊。投げた槌は往きと帰りの二度当たる。槌が戻るまでの間、亡霊は無防備になる。',
        stairs_requires: [], stairs_hint: '槌の亡霊が道を塞いでいる。亡霊を倒そう',
        signs: [],
        clear_flag: 'thor_stage_hammer',
      }, { boss_enemy_id: 'enemy_hammer_wraith' }),
      floor(4, [], {
        area: 'storm_stage', title: '残像の連鎖', ...rods([5, 5], [34, 26]),
        intro: '雷影の戦士の攻撃は、少し遅れて残像が同じ場所をなぞる。一度避けても、すぐにもう一度来る。',
        stairs_requires: [], stairs_hint: '雷影の戦士が道を塞いでいる。戦士を倒そう',
        signs: [],
        clear_flag: 'thor_stage_shade',
      }, { boss_enemy_id: 'enemy_thunder_shade' }),
      floor(5, [], {
        area: 'storm_throne', title: '嵐の王座', time_limit_ms: 15 * MIN, ...rods([6, 6], [33, 6], [6, 25], [33, 25]),
        intro: '雷雲の上に浮かぶ王座。トールが槌を手に立ち上がった。制限時間は15分。四隅の避雷柱で雷電支力を逃がしながら戦おう。',
        stairs_requires: [], stairs_hint: '最下層です',
        signs: [],
      }, { boss_enemy_id: 'enemy_thor', first_clear_reward: [{ item_id: THOR_CORE_ID, qty: 1 }], special_exit: true }),
    ],
  },
};

const event = {
  kind: 'event', id: THOR_EVENT_ID, status: 'review', data: {
    event_id: THOR_EVENT_ID, name: 'トールの試練', category: 'permanent', start_at: '2026-12-15T00:00:00Z', end_at: '9999-12-31T23:59:59Z', timezone_policy: 'utc',
    trigger_conditions: [{ type: 'schedule' }], region_ids: ['region_cliff'], map_changes: [], spawn_overrides: [], boss_ids: ['enemy_thor'],
    reward_items: [{ item_id: THOR_CORE_ID, qty: 1 }],
    announcement_policy: null, rerun_policy: 'manual', end_cleanup_policy: 'remove_spawns', version: 1,
  },
};

/** 轟天の裂け目: added to 轟きの断崖, found once the character explores the cliff */
export const THOR_ENTRANCE = {
  region_id: 'region_cliff',
  entrance: {
    id: 'storm_rift', x: 64, y: 24, dungeon_id: THOR_DUNGEON_ID, event_id: THOR_EVENT_ID,
    discover: { flag: 'thor_trial_discovered', chance_per_min: 1, interval_ms: 10000, requires_visited: ['region_cliff'], text: '断崖の上で雷鳴が止まない。雲を裂く「轟天の裂け目」が口を開けた。' },
  },
};

export const THOR_RECORDS = [core, iron, echo, title, achievement, species, ...uniqueSkills, ...spSkills, combo, boss, ...mobs.species, ...mobs.enemies, dungeon, event];
