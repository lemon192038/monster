// イベント「クトゥルフの試練」 (docs/spec/22_クトゥルフの試練_詳細実装指示書.docx).
// The material fixes the structure: seven areas A–G, the gimmicks (潮汐記憶機関・星辰反射盤・認識ずれ回廊・三つの錨点・
// 深淵の呼び声), the enemies, 深淵の門番, Cthulhu with four phases / tidal phases / 認識汚染 / 触腕の封鎖線 / eight attacks,
// and クトゥルフの進化核 as the first-defeat reward. Its numbers are 初期提案値 (§16): every number here is provisional and
// every record is status "review" until the owner approves it. Separate from ヒュプノスの試練 (no HP-1, no dream rules).
import { build } from './areas-phase1.mjs';

const S = (hp, mp, attack, defense, magic_attack, magic_defense, speed, luck) => ({ hp, mp, attack, defense, magic_attack, magic_defense, speed, luck });
const fill = (a) => ({ active_ms: 150, cooldown_ms: 1600, dodgeable: true, parryable: true, ...a });

export const CTHULHU_EVENT_ID = 'event_cthulhu_trial';
export const CTHULHU_DUNGEON_ID = 'dungeon_cthulhu_rlyeh';
export const CTHULHU_CORE_ID = 'item_core_cthulhu';
export const AUDIENCE_SKILL_ID = 'skill_god_audience';
export const RLYEH_FRAGMENT_ID = 'item_rlyeh_fragment';
export const OLDGOD_ID = 'sp_cthulhu_oldgod';
const K = {
  trench: 'cthulhu_area_trench_cleared', sign: (n) => `cthulhu_trench_sign:${n}`, city: (n) => `cthulhu_city_record:${n}`,
  tide: 'cthulhu_tide_engine_solved', star: 'cthulhu_star_mirror_solved', perception: 'cthulhu_perception_corridor_solved',
  anchorTide: 'cthulhu_anchor_tide', anchorStar: 'cthulhu_anchor_star', anchorMemory: 'cthulhu_anchor_memory', tablet: 'cthulhu_deep_tablet',
};
const fragment = (c) => ({ item_id: RLYEH_FRAGMENT_ID, type: 'rare', chance: c, min: 1, max: 1 });

// ---------------------------------------------------------------- 敵（資料 §6）
const mobs = build([
  ['deep_patroller', '深海巡回者', '海溝を巡回する発光生物。突進の直前に体が強く光る。', 'aquatic', 'fish', '#3a6a8a', ['water', 'dark'], ['thunder'], 'fast', 'aggressive',
    [{ attack_id: 'rush', windup_ms: 900, power: 1.4, scaling: 'attack', element: 'water', range: 4.5, shape: { kind: 'line', length: 5, width: 1 } },
      { attack_id: 'pulse', windup_ms: 1000, power: 1.0, scaling: 'magic_attack', element: 'water', range: 1.8, shape: { kind: 'circle', radius: 1.8 }, cooldown_ms: 3000 }], [80, 84], { drops: [fragment(0.02)] }],
  ['shell_guardian', '石殻の守護像', '正面を石の殻で守る守護像。床を打つ衝撃は広いが、攻撃の後は背面ががら空きになる。', 'artificial', 'golem', '#6a7078', ['rock', 'water'], ['thunder'], 'tank', 'territorial',
    [{ attack_id: 'quake', windup_ms: 1300, power: 1.5, scaling: 'attack', element: 'rock', range: 2.4, shape: { kind: 'circle', radius: 2.4 }, cooldown_ms: 3200 }], [82, 86], { speed: 1.2, drops: [fragment(0.04)] }],
  ['bubble_eater', '泡喰らい', '泡の弾を吐き、当たった相手の足を鈍らせる。吐く前に頬がふくらむ。', 'aquatic', 'fish', '#7ab0c0', ['water'], ['thunder'], 'ranged', 'cautious',
    [{ attack_id: 'bubble', windup_ms: 900, power: 1.0, scaling: 'magic_attack', element: 'water', range: 5, shape: { kind: 'circle', radius: 1, offset: 4 }, status: { status: 'freeze', chance: 0.2, duration_ms: 1000, immune_ms: 6000 } }], [80, 85], { drops: [fragment(0.02)] }],
  ['star_watcher', '星辰観測獣', '星の配置を読む獣。床に照準を描き、確定すると光弾を落とす。', 'aquatic', 'crab', '#b0a0e0', ['light', 'water'], ['dark'], 'ranged', 'territorial',
    [{ attack_id: 'starfall', windup_ms: 1500, power: 1.5, scaling: 'magic_attack', element: 'light', range: 7, shape: { kind: 'circle', radius: 1.4, offset: 6 }, cooldown_ms: 3500 }], [84, 88], { drops: [fragment(0.04)] }],
], CTHULHU_DUNGEON_ID);

// 深淵の門番（中ボス）: 正面の大振り → 水流レーン → 封印柱で防御解除（資料 §6-1）
const gk = build([
  ['abyss_gatekeeper', '深淵の門番', '深淵の門を守る巨大な守護者。大振りの後は背面が弱点になる。終盤は封印柱の力で守りを固める。', 'artificial', 'golem', '#4a5a6a', ['water', 'rock'], ['thunder'], 'tank', 'territorial',
    [{ attack_id: 'swing', windup_ms: 1100, power: 1.7, scaling: 'attack', element: 'water', range: 2.2, shape: { kind: 'cone', radius: 2.6, angle_deg: 110 }, cooldown_ms: 2200 },
      { attack_id: 'dash', windup_ms: 1000, power: 1.5, scaling: 'attack', element: 'water', range: 5, shape: { kind: 'line', length: 6, width: 1.2 }, cooldown_ms: 4000 },
      { attack_id: 'lane', windup_ms: 1400, power: 1.4, scaling: 'magic_attack', element: 'water', range: 9, shape: { kind: 'line', length: 12, width: 2 }, cooldown_ms: 5000, parryable: false, pull: -2 },
      { attack_id: 'wave', windup_ms: 1500, power: 1.3, scaling: 'magic_attack', element: 'water', range: 3.5, shape: { kind: 'circle', radius: 3.5 }, cooldown_ms: 7000, parryable: false }], [90, 90],
    { cls: 'dungeon_boss', speed: 1.6, pursuit: 30, drops: [fragment(0.3)],
      phases: [
        { hp_below_percent: 66, attack_ids: ['swing', 'dash', 'lane'], speed_multiplier: 1.1, summon: null, announce: '門番が床に水流のレーンを作った。流れに乗って危険範囲を抜けよう' },
        { hp_below_percent: 40, attack_ids: ['swing', 'dash', 'lane', 'wave'], speed_multiplier: 1.2, summon: null, announce: '門番が封印柱の力をまとった' },
      ] }],
], CTHULHU_DUNGEON_ID);

// ---------------------------------------------------------------- 旧神（種族）とクトゥルフ（資料 §7, §9）
const oldgodSkills = [
  {
    skill_id: 'us_cthulhu_1', display_name: '深淵の触腕', category: 'unique', attribute: 'water', mp_cost: 30, cooldown_ms: 10000,
    description: '前方の床へ触腕を叩きつけ、一直線に打ちすえる。',
    effects: [{ type: 'damage', power: 1.6, scaling: 'attack', element: 'water' }],
    range: 4, area_shape: { kind: 'line', length: 6, width: 1.2 }, target_type: 'area', cast_time_ms: 400, recovery_time_ms: 300,
  },
  {
    skill_id: 'us_cthulhu_2', display_name: '潮流圧壊', category: 'unique', attribute: 'water', mp_cost: 36, cooldown_ms: 16000,
    description: '周囲の水を押し潰すように渦巻かせ、近くの敵の足を鈍らせる。',
    effects: [
      { type: 'area_damage', power: 0.7, scaling: 'magic_attack', element: 'water', shape: { kind: 'circle', radius: 2.8 }, range: 0, ticks: 3, interval_ms: 1000, delay_ms: 0 },
      { type: 'enemy_debuff', stat: 'move_speed', percent: 35, duration_ms: 4000, radius: 2.8 },
    ],
    range: 0, area_shape: { kind: 'circle', radius: 2.8 }, target_type: 'self', cast_time_ms: 400, recovery_time_ms: 300,
  },
  {
    skill_id: 'us_cthulhu_3', display_name: '旧き神の一瞥', category: 'passive', attribute: 'dark', mp_cost: 0, cooldown_ms: 0,
    description: '同じ相手に攻撃を重ねると、相手の攻撃の勢いがしばらく弱まる。強敵には効きが弱い。',
    effects: [{ type: 'trigger', trigger: { kind: 'hits_weaken', n: 6, percent: 30, duration_ms: 2500, stat: 'attack' } }],
    range: 0, area_shape: null, target_type: 'self', cast_time_ms: 0, recovery_time_ms: 0,
  },
].map((sk) => ({
  kind: 'skill', id: sk.skill_id, status: 'review', data: {
    ...sk, acquisition_methods: ['species'], sp_cost: null, min_level: 1, species_restrictions: [OLDGOD_ID], category_restrictions: [],
    inheritance_class: 'species_bound', keep_on_evolve: true, animation_id: null, sfx_id: null, vfx_id: null,
  },
}));

const oldgod = {
  kind: 'species', id: OLDGOD_ID, status: 'review', data: {
    species_id: OLDGOD_ID, display_name: '旧神', category_id: 'demon', candidate_type: 'special', rarity_tier: 'EX', existence_rank: 'Divine', // TIER5 (owner 2026-12-15): every stat above the TIER4 maximum of 資料16
    description: '海底都市ルルイエの最深部に眠る旧き神の種族。クトゥルフはこの種族の個体。巨大な人型の上半身、翼状の外套、複数の触腕を持つ。',
    base_stats: S(780, 320, 144, 132, 140, 128, 66, 44), growth_profile: S(62, 26, 12, 10.8, 11.6, 10.4, 5.6, 3.8), body_size: 0.85,
    primary_attribute: 'water', secondary_attributes: ['dark', 'chaos'], resistances: { water: 0.3, dark: 0.2 },
    status_resistances: { fear: 0.5, freeze: 0.3, curse: 0.2 }, weaknesses: ['thunder'],
    movement_traits: ['ground', 'swim'], combo_definition_id: 'combo_basic_2', exclusive_skill_ids: oldgodSkills.map((s) => s.id),
    habitat_ids: [], spawn_rule_ids: [], drop_table_id: null, discovery_policy: 'on_encounter', grade_down_species_id: null, data_version: 1,
    asset_set_id: 'proc:crown:#2e5a5a:#a0e0c0:cr.hn:0',
  },
};

const cthulhuAttacks = [
  // フェーズ1
  { attack_id: 'tentacle', san: 5, windup_ms: 1100, power: 1.4, scaling: 'attack', element: 'water', range: 8, shape: { kind: 'line', length: 9, width: 1 }, cooldown_ms: 3500, barrier_ms: 5000 },
  { attack_id: 'crush', san: 8, windup_ms: 1500, power: 1.1, scaling: 'magic_attack', element: 'water', range: 6, shape: { kind: 'circle', radius: 6 }, cooldown_ms: 8000, parryable: false, pull: 2.5 },
  { attack_id: 'upheaval', san: 6, windup_ms: 1300, power: 1.6, scaling: 'attack', element: 'rock', range: 12, shape: { kind: 'line', length: 14, width: 1.2 }, cooldown_ms: 6000, parryable: false },
  // フェーズ2
  { attack_id: 'star_aim', san: 4, windup_ms: 1200, power: 1.5, scaling: 'magic_attack', element: 'light', range: 14, shape: { kind: 'circle', radius: 0.5 }, cooldown_ms: 7000, volley: { count: 3, interval_ms: 600, radius: 1.6, spread: 3 } },
  { attack_id: 'rift', san: 10, windup_ms: 1300, power: 1.6, scaling: 'magic_attack', element: 'dark', range: 14, shape: { kind: 'circle', radius: 1.8 }, cooldown_ms: 14000, decoys: { enemy_id: 'enemy_cthulhu_image', count: 2, life_ms: 9000 } },
  { attack_id: 'roar', san: 8, windup_ms: 1200, power: 1.5, scaling: 'magic_attack', element: 'water', range: 5, shape: { kind: 'cone', radius: 6, angle_deg: 80 }, cooldown_ms: 5000, parryable: false },
  // フェーズ3
  { attack_id: 'cage', san: 12, windup_ms: 3500, power: 1.6, scaling: 'magic_attack', element: 'water', range: 20, shape: { kind: 'circle', radius: 20 }, cooldown_ms: 16000, parryable: false, dodgeable: false, safe_spots: { count: 2, distance: 9, radius: 2.4, fakes: 0, drift: true } },
  // フェーズ4
  { attack_id: 'gaze', san: 15, windup_ms: 1800, power: 2.4, scaling: 'magic_attack', element: 'chaos', range: 14, shape: { kind: 'circle', radius: 0.5 }, cooldown_ms: 9000, parryable: false, volley: { count: 1, interval_ms: 100, radius: 3, spread: 0 } },
  { attack_id: 'authority', san: 15, windup_ms: 4000, power: 3.0, scaling: 'magic_attack', element: 'chaos', range: 20, shape: { kind: 'circle', radius: 20 }, cooldown_ms: 25000, parryable: false, dodgeable: false, nonlethal_percent: 60, opening_ms: 4500, safe_spots: { count: 3, distance: 11, radius: 2.4, fakes: 2 } },
  // SAN値の仕様（2026-12-15）: 狂気の波動・神性再生
  { attack_id: 'madness_wave', san: 10, windup_ms: 1200, power: 0.6, scaling: 'magic_attack', element: 'chaos', range: 7, shape: { kind: 'circle', radius: 7 }, cooldown_ms: 9000, parryable: false },
  { attack_id: 'divine_regen', windup_ms: 2600, power: 0, scaling: 'magic_attack', element: 'chaos', range: 20, shape: { kind: 'circle', radius: 0.5 }, cooldown_ms: 30000, parryable: false, dodgeable: false, self_heal_percent: 8 },
].map(fill);

const cthulhu = {
  kind: 'enemy', id: 'enemy_cthulhu', status: 'review', data: {
    enemy_id: 'enemy_cthulhu', species_id: OLDGOD_ID, display_name: 'クトゥルフ', enemy_class: 'divine', level_range: [100, 100],
    base_stats: S(16000, 500, 230, 190, 240, 190, 10, 12), stat_growth_percent: 0, attributes: ['water', 'dark', 'chaos'], resistances: { water: 0.3 }, weaknesses: ['thunder'],
    ai_profile: { tendency: 'territorial', sight_range: 14, pursuit_range: 40, flee_hp_percent: 0, group: false },
    move_speed: 1.6, attacks: cthulhuAttacks,
    // 戦闘形態 3段階（2026-12-15 仕様）: 深淵の眠り手 → 目覚めし旧神 → 深淵の顕現
    opening_attack_ids: ['tentacle', 'crush', 'upheaval', 'gaze', 'madness_wave'],
    phase_names: ['第1形態：深淵の眠り手', '第2形態：目覚めし旧神', '第3形態：深淵の顕現'],
    phases: [
      { hp_below_percent: 66, attack_ids: ['tentacle', 'star_aim', 'rift', 'roar', 'cage', 'madness_wave', 'divine_regen'], speed_multiplier: 1.08, summon: null, announce: '神性が再構築され、クトゥルフが目覚めた。異界の攻撃と幻影が現れる（第2形態：目覚めし旧神）' },
      { hp_below_percent: 33, attack_ids: ['tentacle', 'crush', 'roar', 'rift', 'gaze', 'authority', 'madness_wave', 'divine_regen'], speed_multiplier: 1.15, summon: null, announce: '深淵そのものが顕現した。閉じた円環の水紋だけが本物の安全地帯だ（第3形態：深淵の顕現）' },
    ],
    // 永劫再生: 5秒間攻撃されないと毎秒最大HPの0.6%回復（攻撃を再開すると止まる）
    idle_regen: { after_ms: 5000, percent_per_sec: 0.6 },
    parry_resistance: 0.5, exp_reward: 5000, respawn_sec: 600, asset_set_id: oldgod.data.asset_set_id, drops: [fragment(0.5)],
  },
};

// 偽像: same look and name as the god; acts only with flickering fake previews (§7-4). Never in the dex as a separate entry.
const image = {
  kind: 'enemy', id: 'enemy_cthulhu_image', status: 'review', data: {
    enemy_id: 'enemy_cthulhu_image', species_id: OLDGOD_ID, display_name: 'クトゥルフ', enemy_class: 'divine', level_range: [100, 100],
    base_stats: S(1200, 0, 1, 60, 1, 60, 10, 0), stat_growth_percent: 0, attributes: ['water', 'dark', 'chaos'], resistances: {}, weaknesses: ['thunder'],
    ai_profile: { tendency: 'aggressive', sight_range: 14, pursuit_range: 40, flee_hp_percent: 0, group: false },
    move_speed: 1.6, attacks: [fill({ attack_id: 'false_strike', windup_ms: 1300, power: 0, scaling: 'magic_attack', element: 'dark', range: 3, shape: { kind: 'circle', radius: 1.8 }, cooldown_ms: 3000, fake: true })],
    phases: [], parry_resistance: 0, exp_reward: 0, respawn_sec: 3600, asset_set_id: oldgod.data.asset_set_id, drops: [], no_extra_rewards: true,
  },
};

const core = {
  kind: 'item', id: CTHULHU_CORE_ID, status: 'review', data: {
    item_id: CTHULHU_CORE_ID, display_name: 'クトゥルフの進化核', description: 'クトゥルフを初めて討伐したときに残る旧き神の核。所持しているだけでは進化しない。進化時に旧神への特殊進化候補を解禁し、進化に成功したときに1個消費する。',
    category: 'evolution_material', rarity: 'UR', stack_limit: 0, use_target: 'none', use_conditions: { in_combat: false }, effect_type: 'none', effect_value: {},
    consumed_on_use: false, progression_protected: true, event_only: true, asset_id: null, evolution_target_species_id: OLDGOD_ID,
  },
};
const fragmentItem = {
  kind: 'item', id: RLYEH_FRAGMENT_ID, status: 'review', data: {
    item_id: RLYEH_FRAGMENT_ID, display_name: 'ルルイエの断章', description: '海底都市ルルイエの記録が刻まれた石片。収集用の品。',
    category: 'record', rarity: 'SR', stack_limit: 0, use_target: 'none', use_conditions: {}, effect_type: 'none', effect_value: {},
    consumed_on_use: false, progression_protected: false, event_only: true, asset_id: null,
  },
};

// 海・深淵・触腕に関係する種族から（資料 §9 クトゥルフ系特殊進化）
const FROM = ['sp_aqu_004', 'sp_aqu_005', 'sp_dem_019', 'sp_dem_020', 'sp_slm_023', 'sp_slm_026'];
const evolutions = FROM.map((from) => ({
  kind: 'evolution', id: `evo_cthulhu_${from}`, status: 'review', data: {
    evolution_id: `evo_cthulhu_${from}`, from_species_id: from, to_species_id: OLDGOD_ID,
    condition_group: { condition_group_id: `evo_cthulhu_${from}_g`, condition_mode: 'AND', conditions: [], minimum_level: 50, required_items: [{ item_id: CTHULHU_CORE_ID, qty: 1 }] },
  },
}));

// ---------------------------------------------------------------- 沈黙の底（7区画, 資料 §3, §4）
const gen = (wall, water = 0.03) => ({ kind: 'open', wall, water, tree: 0, lava: 0 });
const floor = (n, spawn, rlyeh, extra = {}) => ({
  floor: n, width: 40, height: 32, seed: 9300 + n, generator: gen(n === 7 || n === 5 ? 0 : 0.06), randomize_each_entry: false,
  spawn_rules: spawn, boss_enemy_id: null, chests: [], first_clear_reward: [], special_exit: false, rlyeh: { signs: [], stairs_requires: [], ...rlyeh }, ...extra,
});
const dungeon = {
  kind: 'dungeon', id: CTHULHU_DUNGEON_ID, status: 'review', data: {
    dungeon_id: CTHULHU_DUNGEON_ID, name: '沈黙の底', region_id: 'region_deepsea', structure: 'special', floor_count: 7, tile_set_id: 'rlyeh', bgm_id: 'bgm_rlyeh',
    death_item_loss_percent: 0,
    // SAN値（2026-12-15 仕様, 数値は初期バランス案）
    sanity: {
      required_skill_id: AUDIENCE_SKILL_ID, skill_resist_percent: 30, skill_threshold_delay: 15,
      mdef_threshold: 400, low_mdef_multiplier: 2.5, luck_resist_percent_per_point: 0.05, luck_resist_cap_percent: 25,
      boss_enemy_id: 'enemy_cthulhu', first_sight: 15, attack: 8, ability_default: 10, phantom: 7, tablet: 4,
      domain_floor: 7, domain_per_min: 3, aura_radius: 7, aura_per_sec: 0.4, gaze_per_sec: 0.25, gaze_range: 14,
    },
    floors: [
      floor(1, [{ enemy_id: 'enemy_deep_patroller', max: 4 }], {
        area: 'trench', title: '沈黙の海溝', clear_flag: K.trench, flow: { x: 0.5, y: 0 },
        intro: '海底に、まだ終わっていない都市がある。暗い海溝を弱い横流れが通り抜けていく。',
        stairs_requires: [K.sign(1), K.sign(2), K.sign(3)], stairs_hint: '道標が読めない。海溝の3つの標識を調査しよう',
        signs: [
          { id: 's1', x: 10, y: 8, label: '傾いた標識', text: '「潮は記憶し、星は導き、目は欺かれる」と刻まれている。', flag: K.sign(1) },
          { id: 's2', x: 30, y: 10, label: '苔むした標識', text: '遠景の遺跡を指す矢印。矢印の先だけ泡が逆向きに流れている。', flag: K.sign(2) },
          { id: 's3', x: 16, y: 24, label: '砕けた標識', text: '「三つの錨で道を固めよ」。錨の絵が三つ並んでいる。', flag: K.sign(3) },
        ],
      }),
      floor(2, [{ enemy_id: 'enemy_deep_patroller', max: 3 }, { enemy_id: 'enemy_shell_guardian', max: 2 }], {
        area: 'city', title: '沈没都市ネメア', fail_enemy_id: 'enemy_shell_guardian',
        intro: '崩れた建造物と壁画が並ぶ沈没都市。守護生物が巡回している。',
        stairs_requires: ['city_records'], stairs_hint: '都市の奥へ続く門が閉じている。都市の記録片を3種見つけよう',
        signs: [
          { id: 'mural', x: 20, y: 6, label: '都市の壁画', text: '巨大な影の前で、人々が潮・星・紋章の三つの装置を動かしている。' },
          { id: 'tablet', x: 34, y: 6, label: '深淵の石板', text: '隠された部屋に置かれた石板。', clue: 'tablet', flag: K.tablet },
        ],
        records: [
          { id: 'r1', x: 8, y: 16, label: '潮の記録片', text: '水路の図。四つの弁と、波の形が描かれている。', flag: K.city(1) },
          { id: 'r2', x: 26, y: 20, label: '星の記録片', text: '星座の図。三本の光が一点に集まっている。', flag: K.city(2) },
          { id: 'r3', x: 14, y: 27, label: '紋章の記録片', text: '紋章の図。一つだけ線が太く描かれている。', flag: K.city(3) },
        ],
      }),
      floor(3, [{ enemy_id: 'enemy_bubble_eater', max: 4 }], {
        area: 'tide', title: '潮汐機関区', fail_enemy_id: 'enemy_bubble_eater',
        intro: '四本の水路と中央制御盤がある。水位ではなく、流れの向きを記憶させる機関だ。',
        stairs_requires: [K.tide], stairs_hint: '水路の水門が閉じている。潮汐記憶機関を再起動しよう',
        signs: [{ id: 'wave', x: 20, y: 5, label: '壁面の波形', text: '四つの波形が左から順に刻まれている。', clue: 'waveform' }],
        valves: [
          { id: 'v1', x: 10, y: 12, flow: 'stop' }, { id: 'v2', x: 30, y: 12, flow: 'weak' },
          { id: 'v3', x: 10, y: 22, flow: 'reverse' }, { id: 'v4', x: 30, y: 22, flow: 'strong' },
        ],
      }),
      floor(4, [{ enemy_id: 'enemy_star_watcher', max: 3 }], {
        area: 'star', title: '星辰観測殿', fail_enemy_id: 'enemy_shell_guardian',
        intro: '星図と反射面の並ぶ観測殿。上下がずれて見える回廊が奥へ続いている。',
        stairs_requires: [K.star, K.perception], stairs_hint: '観測殿の奥が開かない。星辰反射盤と認識ずれ回廊の両方を解こう',
        signs: [
          { id: 'chart', x: 6, y: 8, label: '欠けた星図', text: '床の星図の一部が欠けている。', clue: 'starchart' },
          { id: 'ceil', x: 20, y: 6, label: '天井の穴', text: '天井の穴から細い光が差し込んでいる。', clue: 'ceiling' },
          { id: 'refl', x: 34, y: 8, label: '床の反射', text: '磨かれた床に星座が逆さに映っている。', clue: 'reflection' },
          { id: 'view', x: 20, y: 22, label: '回廊の視点', text: '二つの扉が並ぶ回廊。立ち位置を変えると床の紋様のつながり方が変わる。', clue: 'viewpoint' },
        ],
        mirrors: [{ id: 'm1', x: 12, y: 13 }, { id: 'm2', x: 20, y: 11 }, { id: 'm3', x: 28, y: 13 }],
        doors: [{ id: 'dl', x: 15, y: 27 }, { id: 'dr', x: 25, y: 27 }],
      }),
      floor(5, [], {
        area: 'gate', title: '深淵の門', flow: { x: 0, y: 0 },
        intro: '封印柱が並ぶ門の前。強い逆流の向こうで門番が待ち構えている。',
        stairs_requires: [], stairs_hint: '門番を倒すと門が開きます',
        signs: [{ id: 'gate', x: 6, y: 6, label: '門の碑文', text: '門番は封印柱の力で守りを固める。柱をすべて起動すれば守りは解ける。大振りの後は背が空く。' }],
        pillars: [{ id: 'p1', x: 8, y: 26 }, { id: 'p2', x: 32, y: 26 }],
      }, { boss_enemy_id: 'enemy_abyss_gatekeeper' }),
      floor(6, [{ enemy_id: 'enemy_deep_patroller', max: 2 }, { enemy_id: 'enemy_star_watcher', max: 2 }], {
        area: 'outer', title: 'ルルイエ外縁', fail_enemy_id: 'enemy_deep_patroller', tide_arena: { strength: 0, phase_ms: 5000 },
        intro: '巨大な建造物が並び、近づくと輪郭が別の形に見える。三つの錨点で祭壇への道を固定しよう（順番は自由）。',
        stairs_requires: [K.anchorTide, K.anchorStar, K.anchorMemory], stairs_hint: '祭壇への道が揺らいでいる。潮・星・記憶の三つの錨点を安定させよう',
        signs: [{ id: 'echo', x: 34, y: 5, label: '共鳴の床', text: '三つの共鳴石が並ぶ。深淵の石板の記録どおりに作動させると、何かが開くらしい（任意）。' }],
        anchors: [{ id: 'a_tide', x: 10, y: 10, anchor: 'tide' }, { id: 'a_star', x: 30, y: 10, anchor: 'star' }, { id: 'a_mem', x: 20, y: 24, anchor: 'memory' }],
        stones: [{ id: 'st1', x: 28, y: 4, mark: '円環' }, { id: 'st2', x: 31, y: 7, mark: '螺旋' }, { id: 'st3', x: 25, y: 7, mark: '三角' }],
        bonus: { id: 'bonus', x: 6, y: 26, items: [{ item_id: RLYEH_FRAGMENT_ID, qty: 2 }, { item_id: 'item_herb_large', qty: 3 }] },
      }),
      floor(7, [], {
        area: 'altar', title: '旧き神の祭壇', tide_arena: { strength: 1.1, phase_ms: 5000 },
        intro: '円形の祭壇を外周の潮汐レーンが巡る。中央でクトゥルフが待っている。潮の位相とSAN値は画面上部に表示される。石柱の陰では深淵の視線が届かない。',
        stairs_requires: [], stairs_hint: '最下層です',
        signs: [],
        gaze_blockers: [{ x: 11, y: 8 }, { x: 27, y: 8 }, { x: 11, y: 22 }, { x: 27, y: 22 }, { x: 19, y: 4 }, { x: 19, y: 26 }],
      }, { boss_enemy_id: 'enemy_cthulhu', first_clear_reward: [{ item_id: CTHULHU_CORE_ID, qty: 1 }], special_exit: true }),
    ],
  },
};

// 発見（資料 §2-1）: 海域の探索を進めると低確率で「深海からの脈動」。期間は設けない（常設, 初期提案）
const event = {
  kind: 'event', id: CTHULHU_EVENT_ID, status: 'review', data: {
    event_id: CTHULHU_EVENT_ID, name: 'クトゥルフの試練', category: 'permanent', start_at: '2026-12-15T00:00:00Z', end_at: '9999-12-31T23:59:59Z', timezone_policy: 'utc',
    trigger_conditions: [{ type: 'schedule' }], region_ids: ['region_deepsea'], map_changes: [], spawn_overrides: [], boss_ids: ['enemy_cthulhu'],
    reward_items: [{ item_id: CTHULHU_CORE_ID, qty: 1 }],
    announcement_policy: null, rerun_policy: 'manual', end_cleanup_policy: 'remove_spawns', version: 1,
  },
};

/** 沈黙の底への航路: added to 蒼暗の深海, hidden until 深海からの脈動 reveals it to the character */
export const CTHULHU_ENTRANCE = {
  region_id: 'region_deepsea',
  entrance: {
    id: 'silent_depths', x: 26, y: 72, dungeon_id: CTHULHU_DUNGEON_ID, event_id: CTHULHU_EVENT_ID,
    requires: { traits_any: ['swim'], hint: '沈黙の底へ潜るには、水中を進む能力か潜水の泡の効果が必要です' },
    discover: { flag: 'cthulhu_trial_discovered', chance_per_min: 1, interval_ms: 10000, requires_visited: ['region_coast', 'region_deepsea'], text: '海域の音が一瞬弱まり、遠くに巨大な輪郭が見えた。泡と光点が海溝の奥へ流れていく。海底に、まだ終わっていない都市がある。（地図に「沈黙の底」が追加された）' },
  },
};

// SPスキル「神に謁見せしもの」（2026-12-15 仕様）: 効果は SAN 値の処理（world.ts）が習得の有無で判定する（装備不要）
const audience = {
  kind: 'skill', id: AUDIENCE_SKILL_ID, status: 'review', data: {
    skill_id: AUDIENCE_SKILL_ID, display_name: '神に謁見せしもの', category: 'passive', attribute: 'chaos', mp_cost: 0, cooldown_ms: 0,
    description: '神格存在の本質を認識しながらも、自我を維持するための特殊な精神能力。神を認識することへの恐怖を克服した者だけが獲得できる。'
      + '習得しているだけで効果がある：クトゥルフを攻撃してもSAN値が増えない／神格存在による精神干渉のSAN値増加を30%軽減／幻影と実体を見分けられる／SAN値による認識異常の発生が15遅れる。'
      + 'クトゥルフの特殊能力や神格領域によるSAN値の増加は完全には防げない。',
    // no stat bonus: the effect is the SAN handling itself (an empty passive keeps the skill list consistent)
    effects: [{ type: 'passive', bonus_percent: {} }], range: 0, area_shape: null, target_type: 'self', cast_time_ms: 0, recovery_time_ms: 0,
    acquisition_methods: ['sp'], sp_cost: 30, min_level: 50, species_restrictions: [], category_restrictions: [], inheritance_class: 'standard',
    animation_id: null, sfx_id: null, vfx_id: null,
  },
};

export const CTHULHU_RECORDS = [core, fragmentItem, oldgod, ...oldgodSkills, audience, cthulhu, image, ...mobs.species, ...mobs.enemies, ...gk.species, ...gk.enemies, dungeon, event, ...evolutions];
for (const sp of [...mobs.species, ...gk.species]) sp.data.habitat_ids = [];
// 封印柱（§6-1 フェーズ3）と正面防御（石殻の守護像・門番）
Object.assign(gk.enemies[0].data, {
  guard: { front_reduce_percent: 30, rear_bonus_percent: 50 },
  seal: { hp_percent: 33, text: '門番が封印柱の力で守りを固めた。HPが減らなくなった。2本の封印柱を起動しよう', broken_text: '封印柱が光を失い、門番の守りが解けた' },
  phase_names: ['構え', '水流のレーン', '封印の守り'],
});
Object.assign(mobs.enemies.find((e) => e.id === 'enemy_shell_guardian').data, { guard: { front_reduce_percent: 60, rear_bonus_percent: 40 } });
