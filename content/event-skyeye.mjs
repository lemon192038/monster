// イベント「暗き天を照らす者の試練」と神格種族「暗き天を照らす者」(docs/spec/23_暗き天を照らす者_種族_試練_詳細仕様書.docx).
// The material fixes the structure: the species (giant single eye, many hands, purple pupil), the trial's six areas
// (星の消えた浜辺・逆光の回廊・沈黙する観測塔・無数の手の庭・黒天の祭壇・暗き天の中心), SAN 0–100 with its stages and
// sources, SAN 100 = trial failure without death, the entry stat check, the boss's four phases / eight attacks /
// regeneration while not attacked, and the core as the reward. Its numbers are 初期提案 (資料 §11): every number here is
// adjustable, and the owner approved publishing this god as TIER5 like ヒュプノス and クトゥルフ ("大体は許可").
import { build } from './areas-phase1.mjs';

const S = (hp, mp, attack, defense, magic_attack, magic_defense, speed, luck) => ({ hp, mp, attack, defense, magic_attack, magic_defense, speed, luck });
const fill = (a) => ({ active_ms: 150, cooldown_ms: 1600, dodgeable: true, parryable: true, ...a });

export const SKYEYE_EVENT_ID = 'event_skyeye_trial';
export const SKYEYE_DUNGEON_ID = 'dungeon_skyeye_trial';
export const SKYEYE_CORE_ID = 'item_core_skyeye';
export const SKYEYE_SPECIES_ID = 'sp_skyeye_god';
export const SKYEYE_LOOK = 'proc:skyeye:#e8dcf0';
const AUDIENCE_SKILL_ID = 'skill_god_audience';

// ---------------------------------------------------------------- 試練の敵
const mobs = build([
  ['star_shade', '星喰いの影', '消えた星の跡から滲み出る影。誤った観測に引き寄せられて現れる。', 'demon', 'wraith', '#3a2a5a', ['void', 'dark'], ['light'], 'fast', 'aggressive',
    [{ attack_id: 'claw', windup_ms: 800, power: 1.3, scaling: 'attack', element: 'void', range: 1.6, shape: { kind: 'cone', radius: 1.8, angle_deg: 90 } },
      { attack_id: 'flicker', windup_ms: 1100, power: 1.1, scaling: 'magic_attack', element: 'void', range: 5, shape: { kind: 'line', length: 6, width: 0.8 }, cooldown_ms: 3500 }], [88, 92], {}],
  // 無数の観測手: stationary; they watch in cycles (world.ts) and push back whoever comes too close
  ['watching_hand', '観測する手', '壁や床から生えた青白い腕。指先の向く範囲を一定の周期で観測する。攻撃を受けるとしばらく指を閉じる。', 'demon', 'wraith', '#b8aec8', ['void'], ['light'], 'tank', 'territorial',
    [{ attack_id: 'grasp', windup_ms: 900, power: 0.9, scaling: 'attack', element: 'void', range: 1.6, shape: { kind: 'circle', radius: 1.6 }, cooldown_ms: 2600, pull: -2 }], [88, 88],
    { speed: 0, sight: 7, pursuit: 7, respawn: 3600 }],
], SKYEYE_DUNGEON_ID);
for (const sp of mobs.species) sp.data.habitat_ids = [];
const HAND_ID = 'enemy_watching_hand';
const SHADE_ID = 'enemy_star_shade';

// ---------------------------------------------------------------- 種族（資料 §1, §2）
const godSkills = [
  {
    skill_id: 'us_skyeye_1', display_name: '紫天照射', category: 'unique', attribute: 'void', mp_cost: 34, cooldown_ms: 9000,
    description: '瞳を収束させ、正面へ紫色の光線を長く照射する。照射の直前に細い予告線が走る。',
    effects: [{ type: 'damage', power: 1.8, scaling: 'magic_attack', element: 'void' }],
    range: 7, area_shape: { kind: 'line', length: 9, width: 1 }, target_type: 'area', cast_time_ms: 700, recovery_time_ms: 300,
  },
  {
    skill_id: 'us_skyeye_2', display_name: '無数の観測手', category: 'unique', attribute: 'void', mp_cost: 30, cooldown_ms: 15000,
    description: '周囲に腕を呼び出して一帯を観測させる。範囲内の敵を打ちすえ、しばらく動きを縛る。',
    effects: [
      { type: 'area_damage', power: 0.6, scaling: 'attack', element: 'void', shape: { kind: 'circle', radius: 3 }, range: 0, ticks: 2, interval_ms: 900, delay_ms: 0 },
      { type: 'enemy_debuff', stat: 'move_speed', percent: 50, duration_ms: 3500, radius: 3 },
    ],
    range: 0, area_shape: { kind: 'circle', radius: 3 }, target_type: 'self', cast_time_ms: 400, recovery_time_ms: 300,
  },
  {
    skill_id: 'us_skyeye_3', display_name: '虚空再生', category: 'passive', attribute: 'void', mp_cost: 0, cooldown_ms: 0,
    description: 'しばらく攻撃を受けずにいると、瞳に光が戻り少しずつ回復する。攻撃を受け続けると回復は止まる。',
    effects: [{ type: 'trigger', trigger: { kind: 'calm_regen', after_ms: 6000, percent: 2 } }],
    range: 0, area_shape: null, target_type: 'self', cast_time_ms: 0, recovery_time_ms: 0,
  },
].map((sk) => ({
  kind: 'skill', id: sk.skill_id, status: 'review', data: {
    ...sk, acquisition_methods: ['species'], sp_cost: null, min_level: 1, species_restrictions: [SKYEYE_SPECIES_ID], category_restrictions: [],
    inheritance_class: 'species_bound', keep_on_evolve: true, animation_id: null, sfx_id: null, vfx_id: null,
  },
}));

// 通常攻撃「紫天照射（溜め）」: 溜めるほど射程・幅・威力が上がる光線（資料 §2-2）
const combo = {
  kind: 'combo', id: 'atk_skyeye', status: 'review', data: {
    combo_definition_id: 'atk_skyeye', display_name: '紫天照射（溜め）',
    description: '攻撃ボタンを押し続けて瞳を収束させ、離して紫色の光線を放つ。溜めるほど射程・威力が伸びる。溜め中は移動が遅い。',
    reset_ms: 900,
    steps: [{ style: 'spiritwave', power: 1.2, scaling: 'magic_attack', recovery_ms: 680, element: 'void', shape: { kind: 'line', length: 3.6, width: 0.7 }, build: [{ kind: 'fear', amount: 15 }] }],
    element_build: 30,
    charge: { levels: [{ hold_ms: 0, power: 1, range: 1 }, { hold_ms: 600, power: 1.6, range: 1.35 }, { hold_ms: 1200, power: 2.3, range: 1.8 }], move_slow: 0.5, uncapped: true },
  },
};

// TIER5: every stat above the TIER4 maximum of 資料16, shaped by §2-1 (攻撃 高め・防御 中程度・速度 低〜中・射程 非常に長い)
const species = {
  kind: 'species', id: SKYEYE_SPECIES_ID, status: 'review', data: {
    species_id: SKYEYE_SPECIES_ID, display_name: '暗き天を照らす者', category_id: 'demon', candidate_type: 'special', rarity_tier: 'EX', existence_rank: 'Divine',
    description: '暗い空間に浮かぶ巨大な単眼の神格。眼の周りに大小の腕が無数に付き、紫色の瞳は見えているものの意味を照らし出す。その光を見た者は、現実と幻影の区別を保ちにくくなる。',
    base_stats: S(740, 340, 156, 124, 150, 136, 62, 48), growth_profile: S(59, 27, 12.4, 9.9, 12, 10.8, 5, 3.8), body_size: 0.85,
    primary_attribute: 'void', secondary_attributes: ['light', 'chaos'], resistances: { void: 0.3, dark: 0.2 },
    status_resistances: { fear: 0.5, curse: 0.3 }, weaknesses: ['holy'],
    movement_traits: ['ground', 'fly'], combo_definition_id: 'atk_skyeye', exclusive_skill_ids: godSkills.map((s) => s.id),
    habitat_ids: [], spawn_rule_ids: [], drop_table_id: null, discovery_policy: 'on_encounter', grade_down_species_id: null, data_version: 1,
    asset_set_id: SKYEYE_LOOK,
  },
};

// ---------------------------------------------------------------- ボス（資料 §6）
const bossAttacks = [
  // 第1段階 観測開始
  { attack_id: 'purple_beam', san: 6, windup_ms: 1300, power: 1.6, scaling: 'magic_attack', element: 'void', range: 16, shape: { kind: 'line', length: 18, width: 1.2 }, cooldown_ms: 4000, parryable: false },
  { attack_id: 'star_fall', san: 5, windup_ms: 1200, power: 1.3, scaling: 'magic_attack', element: 'light', range: 14, shape: { kind: 'circle', radius: 0.5 }, cooldown_ms: 6000, volley: { count: 5, interval_ms: 300, radius: 1.4, spread: 4 } },
  { attack_id: 'watching_hand', san: 5, windup_ms: 1500, power: 1.4, scaling: 'attack', element: 'void', range: 14, shape: { kind: 'circle', radius: 0.5 }, cooldown_ms: 5000, volley: { count: 1, interval_ms: 100, radius: 1.6, spread: 0 } },
  // 第2段階 認識汚染
  { attack_id: 'false_eyes', windup_ms: 1300, power: 1.4, scaling: 'magic_attack', element: 'void', range: 14, shape: { kind: 'circle', radius: 1.8 }, cooldown_ms: 14000, decoys: { enemy_id: 'enemy_skyeye_false_eye', count: 2, life_ms: 9000 } },
  { attack_id: 'inversion', san: 10, windup_ms: 1200, power: 0.5, scaling: 'magic_attack', element: 'chaos', range: 8, shape: { kind: 'circle', radius: 8 }, cooldown_ms: 10000, parryable: false },
  // 第3段階 黒天展開
  { attack_id: 'void_grasp', san: 6, windup_ms: 2600, power: 1.5, scaling: 'attack', element: 'void', range: 9, shape: { kind: 'circle', radius: 9 }, cooldown_ms: 12000, parryable: false, dodgeable: false, safe_spots: { count: 3, fakes: 0, distance: 5, radius: 1.6, drift: false } },
  { attack_id: 'star_cage', san: 4, windup_ms: 1100, power: 1.3, scaling: 'magic_attack', element: 'light', range: 10, shape: { kind: 'line', length: 12, width: 1 }, cooldown_ms: 5000, barrier_ms: 5000 },
  // 第4段階 真なる照射
  { attack_id: 'final_light', san: 12, windup_ms: 4000, power: 3.0, scaling: 'magic_attack', element: 'void', range: 20, shape: { kind: 'circle', radius: 20 }, cooldown_ms: 25000, parryable: false, dodgeable: false, nonlethal_percent: 60, opening_ms: 4500, safe_spots: { count: 3, fakes: 2, distance: 8, radius: 2.4, drift: true } },
].map(fill);

const boss = {
  kind: 'enemy', id: 'enemy_skyeye', status: 'review', data: {
    enemy_id: 'enemy_skyeye', species_id: SKYEYE_SPECIES_ID, display_name: '暗き天を照らす者', enemy_class: 'divine', level_range: [100, 100],
    base_stats: S(15000, 500, 240, 180, 240, 200, 10, 12), stat_growth_percent: 0, attributes: ['void', 'light', 'chaos'], resistances: { void: 0.3 }, weaknesses: ['holy'],
    ai_profile: { tendency: 'territorial', sight_range: 16, pursuit_range: 40, flee_hp_percent: 0, group: false },
    move_speed: 1.4, attacks: bossAttacks,
    opening_attack_ids: ['purple_beam', 'star_fall', 'watching_hand'],
    phase_names: ['第1段階：観測開始', '第2段階：認識汚染', '第3段階：黒天展開', '第4段階：真なる照射'],
    phases: [
      { hp_below_percent: 75, attack_ids: ['purple_beam', 'star_fall', 'watching_hand', 'false_eyes', 'inversion'], speed_multiplier: 1.05, summon: null, announce: '瞳の奥で光輪が増えた。偽りの瞳が現れる。床の反射と同期する瞳だけが本物だ' },
      { hp_below_percent: 50, attack_ids: ['purple_beam', 'star_fall', 'void_grasp', 'star_cage', 'false_eyes'], speed_multiplier: 1.1, summon: null, announce: '黒い天が広がり、無数の腕が観測床を囲んだ。腕の間の隙間を探そう' },
      { hp_below_percent: 25, attack_ids: ['purple_beam', 'void_grasp', 'star_cage', 'inversion', 'final_light'], speed_multiplier: 1.15, summon: null, announce: '瞳が完全に開いた。床の円環が灯る場所だけが安全だ' },
    ],
    // 攻撃していない間の回復（資料 §6-2）: 6秒の猶予の後、毎秒最大HPの0.5%。攻撃を当てると止まる
    idle_regen: { after_ms: 6000, percent_per_sec: 0.5 },
    parry_resistance: 0.5, exp_reward: 5000, respawn_sec: 600, asset_set_id: SKYEYE_LOOK, drops: [],
  },
};

// 偽りの弱点: same look and name; attacking it raises SAN (資料 §4-3, §6-3)
const falseEye = {
  kind: 'enemy', id: 'enemy_skyeye_false_eye', status: 'review', data: {
    enemy_id: 'enemy_skyeye_false_eye', species_id: SKYEYE_SPECIES_ID, display_name: '暗き天を照らす者', enemy_class: 'divine', level_range: [100, 100],
    base_stats: S(1200, 0, 1, 60, 1, 60, 10, 0), stat_growth_percent: 0, attributes: ['void'], resistances: {}, weaknesses: ['holy'],
    ai_profile: { tendency: 'aggressive', sight_range: 14, pursuit_range: 40, flee_hp_percent: 0, group: false },
    move_speed: 1.4, attacks: [fill({ attack_id: 'false_beam', windup_ms: 1300, power: 0, scaling: 'magic_attack', element: 'void', range: 6, shape: { kind: 'line', length: 8, width: 1 }, cooldown_ms: 3000, fake: true })],
    phases: [], parry_resistance: 0, exp_reward: 0, respawn_sec: 3600, asset_set_id: SKYEYE_LOOK, drops: [], no_extra_rewards: true,
  },
};

const core = {
  kind: 'item', id: SKYEYE_CORE_ID, status: 'review', data: {
    item_id: SKYEYE_CORE_ID, display_name: '暗天の神核', description: '暗き天を照らす者を初めて討伐したときに残る神核。所持しているだけでは進化しない。Lv.50以上で、暗き天を照らす者への進化を選べるようになる。',
    category: 'evolution_material', rarity: 'UR', stack_limit: 0, use_target: 'none', use_conditions: { in_combat: false }, effect_type: 'none', effect_value: {},
    consumed_on_use: false, progression_protected: true, event_only: true, asset_id: null, evolution_target_species_id: SKYEYE_SPECIES_ID,
  },
};

// ---------------------------------------------------------------- 黒天観測域（6区画, 資料 §5）
const gen = (wall, water = 0) => ({ kind: 'open', wall, water, tree: 0, lava: 0 });
const floor = (n, spawn, rlyeh, extra = {}) => ({
  floor: n, width: 40, height: 32, seed: 9700 + n, generator: gen(n === 6 || n === 5 ? 0 : 0.05, n === 1 ? 0.12 : 0), randomize_each_entry: false,
  spawn_rules: spawn, boss_enemy_id: null, chests: [], first_clear_reward: [], special_exit: false, rlyeh: { signs: [], stairs_requires: [], ...rlyeh }, ...extra,
});
const stab = (x, y) => ({ stabilizer: { id: 'stab', x, y } });
const dungeon = {
  kind: 'dungeon', id: SKYEYE_DUNGEON_ID, status: 'review', data: {
    dungeon_id: SKYEYE_DUNGEON_ID, name: '黒天観測域', region_id: 'region_skyisles', structure: 'special', floor_count: 6, tile_set_id: 'skyeye', bgm_id: 'bgm_skyeye',
    death_item_loss_percent: 0,
    // SAN値（資料 §4, 数値は初期提案）。100 で試練失敗（死亡ではない）
    sanity: {
      required_skill_id: AUDIENCE_SKILL_ID, skill_resist_percent: 30, skill_threshold_delay: 15,
      mdef_threshold: 400, low_mdef_multiplier: 1.5, luck_resist_percent_per_point: 0.05, luck_resist_cap_percent: 25,
      boss_enemy_id: 'enemy_skyeye', boss_name: '暗き天を照らす者', first_sight: 10, attack: 2, ability_default: 6, phantom: 5, tablet: 0,
      domain_floor: 6, domain_per_min: 3, aura_radius: 6, aura_per_sec: 0.3, gaze_per_sec: 3, gaze_range: 16,
      on_max: 'expel', progress_prefix: 'skyeye_', entry_min_mdef: 300,
      labels: ['安定', '違和感', '観測汚染', '認識反転', '深淵接近', '観測限界'],
      wrong: 6, wrong_cap_per_floor: 3, correct: 10, stabilizer: 10, safe_per_sec: 0.34, fake_weakpoint: 3,
    },
    floors: [
      floor(1, [], {
        area: 'beach', title: '星の消えた浜辺', fail_enemy_id: SHADE_ID, ...stab(6, 26),
        intro: '空の星が一つずつ消え、最後に紫色の小さな瞳が一瞬だけ見えた。「見たものを信じるな。だが、見なければ進めない。」 浜辺に三つの灯火が揺れている。',
        stairs_requires: ['skyeye_beach_reflection'], stairs_hint: '道が暗くて進めない。本物の灯火を観測しよう',
        signs: [{ id: 'shore', x: 20, y: 4, label: '波打ち際の碑', text: '「虚空は光を偽れる。だが、水面に映る姿までは偽れない」と刻まれている。' }],
        lights: [{ id: 'l1', x: 9, y: 14 }, { id: 'l2', x: 20, y: 16 }, { id: 'l3', x: 31, y: 14 }],
        safe_area: { id: 'safe', x: 6, y: 22, r: 2.2 },
      }),
      floor(2, [{ enemy_id: SHADE_ID, max: 2 }], {
        area: 'corridor', title: '逆光の回廊', fail_enemy_id: SHADE_ID, ...stab(34, 26),
        intro: '壁に三つの通路の影が映っている。動いてみて、影の向きがどう変わるかを確かめよう。',
        stairs_requires: ['skyeye_corridor_shadow'], stairs_hint: '回廊の奥へ進めない。本物の影の通路を見つけよう',
        signs: [{ id: 'lamp', x: 20, y: 4, label: '回廊の光源', text: '天井の高い位置に、紫色の光源が一つだけある。本物の影はこの光と食い違わない。' }],
        shadows: [{ id: 'sh1', x: 10, y: 20 }, { id: 'sh2', x: 20, y: 22 }, { id: 'sh3', x: 30, y: 20 }],
      }),
      floor(3, [{ enemy_id: SHADE_ID, max: 2 }], {
        area: 'tower', title: '沈黙する観測塔', fail_enemy_id: SHADE_ID, ...stab(6, 26),
        intro: '塔の上部の星辰盤が、壁面に星の並びを投影している。床の観測装置を同じ順番で起動しよう。',
        stairs_requires: ['skyeye_tower_order'], stairs_hint: '塔の扉が閉じている。星辰盤の並びどおりに観測装置を起動しよう',
        signs: [{ id: 'disc', x: 20, y: 4, label: '星辰盤', text: '壁面に星の並びが投影された。', clue: 'stars' }],
        devices: [{ id: 'd1', x: 8, y: 12, star: '紫輪星' }, { id: 'd2', x: 16, y: 20, star: '白鉤星' }, { id: 'd3', x: 24, y: 20, star: '双眸星' }, { id: 'd4', x: 32, y: 12, star: '沈黙星' }, { id: 'd5', x: 20, y: 12, star: '逆光星' }],
      }),
      floor(4, [], {
        area: 'garden', title: '無数の手の庭',
        intro: '壁や床から生えた腕が、一定の周期で周りを観測している。柱の陰で観測を切り、中央の装置へ向かおう。腕は攻撃するとしばらく指を閉じる。',
        stairs_requires: ['skyeye_garden_device'], stairs_hint: '庭の奥へ進めない。中央の観測装置を起動しよう',
        signs: [],
        core_device: { id: 'core', x: 20, y: 15 },
        safe_area: { id: 'safe', x: 4, y: 27, r: 2.2 },
        // pillars: the watch never reaches behind them, so a safe route always exists
        gaze_blockers: [{ x: 9, y: 22 }, { x: 14, y: 18 }, { x: 25, y: 18 }, { x: 30, y: 22 }, { x: 19, y: 20 }, { x: 9, y: 9 }, { x: 30, y: 9 }],
        hands: {
          enemy_id: HAND_ID, radius: 6, watch_ms: 3000, rest_ms: 2200, san_per_sec: 4, pause_ms: 4000,
          patterns: [
            [{ id: 'h1', x: 12, y: 13 }, { id: 'h2', x: 28, y: 13 }, { id: 'h3', x: 20, y: 24 }, { id: 'h4', x: 20, y: 7 }],
            [{ id: 'h1', x: 14, y: 10 }, { id: 'h2', x: 26, y: 10 }, { id: 'h3', x: 13, y: 25 }, { id: 'h4', x: 27, y: 25 }],
          ],
        },
      }),
      floor(5, [], {
        area: 'skyaltar', title: '黒天の祭壇', fail_enemy_id: SHADE_ID, ...stab(6, 26),
        intro: '三つの台座が祭壇を囲んでいる。浜辺の反射、回廊の影、星辰の並び。三つの観測を祭壇に示そう。',
        stairs_requires: ['skyeye_altar_opened'], stairs_hint: '祭壇の円環が閉じている。三つの台座に観測を示そう',
        signs: [{ id: 'altar', x: 20, y: 6, label: '黒天の祭壇', text: '「映るもの、従うもの、最後に灯るもの。三つが揃うとき、天の瞳は開く」' }],
        pedestals: [{ id: 'pr', x: 11, y: 16, slot: 'reflection' }, { id: 'ps', x: 20, y: 22, slot: 'shadow' }, { id: 'pt', x: 29, y: 16, slot: 'star' }],
        safe_area: { id: 'safe', x: 34, y: 27, r: 2.2 },
      }),
      floor(6, [], {
        area: 'center', title: '暗き天の中心',
        intro: '漆黒の星空に浮かぶ観測床。中央に巨大な単眼が浮かんでいる。攻撃を止めると瞳に光が戻り、回復していく。床の反射と同期する瞳だけが本物だ。',
        stairs_requires: [], stairs_hint: '最下層です',
        signs: [],
        gaze_blockers: [{ x: 10, y: 8 }, { x: 28, y: 8 }, { x: 10, y: 22 }, { x: 28, y: 22 }],
      }, { boss_enemy_id: 'enemy_skyeye', first_clear_reward: [{ item_id: SKYEYE_CORE_ID, qty: 1 }], special_exit: true }),
    ],
  },
};

const event = {
  kind: 'event', id: SKYEYE_EVENT_ID, status: 'review', data: {
    event_id: SKYEYE_EVENT_ID, name: '暗き天を照らす者の試練', category: 'permanent', start_at: '2026-12-15T00:00:00Z', end_at: '9999-12-31T23:59:59Z', timezone_policy: 'utc',
    trigger_conditions: [{ type: 'schedule' }], region_ids: ['region_skyisles'], map_changes: [], spawn_overrides: [], boss_ids: ['enemy_skyeye'],
    reward_items: [{ item_id: SKYEYE_CORE_ID, qty: 1 }],
    announcement_policy: null, rerun_policy: 'manual', end_cleanup_policy: 'remove_spawns', version: 1,
  },
};

/** 光を返さない観測点: added to 天翔ける浮遊群島, found once the character explores the islands (資料 §3-1) */
export const SKYEYE_ENTRANCE = {
  region_id: 'region_skyisles',
  entrance: {
    id: 'lightless_point', x: 78, y: 28, dungeon_id: SKYEYE_DUNGEON_ID, event_id: SKYEYE_EVENT_ID,
    discover: { flag: 'skyeye_trial_discovered', chance_per_min: 1, interval_ms: 10000, requires_visited: ['region_skyisles'], text: '空の星が一つ消えた。浮遊群島の端に、光を返さない観測点が現れた。' },
  },
};

export const SKYEYE_RECORDS = [core, species, ...godSkills, combo, boss, falseEye, ...mobs.species, ...mobs.enemies, dungeon, event];
