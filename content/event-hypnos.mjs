// イベント「ヒュプノスの試練」 (docs/spec/21_イベント_ヒュプノスの試練_考案書.docx).
// Decided in the material (確定): the name, Hypnos at LV100 in the deepest room, HP stops at 1 and cannot be defeated by
// ordinary attacks, the dream gimmicks awaken him, the only reward is ヒュプノスの進化核.
// Everything else (layers, gimmick answers, attacks, stats, the event period) follows the material's initial proposal;
// every NUMBER is provisional and all records are status "review" until the owner approves them.
import { build } from './areas-phase1.mjs';

const S = (hp, mp, attack, defense, magic_attack, magic_defense, speed, luck) => ({ hp, mp, attack, defense, magic_attack, magic_defense, speed, luck });
const fill = (a) => ({ active_ms: 150, cooldown_ms: 1600, dodgeable: true, parryable: true, ...a });
const status = (s, chance, duration_ms, immune_ms) => ({ status: { status: s, chance, duration_ms, immune_ms } });

export const HYPNOS_EVENT_ID = 'event_hypnos_trial';
export const HYPNOS_DUNGEON_ID = 'dungeon_hypnos_dream';
export const HYPNOS_CORE_ID = 'item_core_hypnos';
export const DREAMGOD_ID = 'sp_hypnos_dreamgod';
const NO_EXTRA = { drops: [] };

// ---------------------------------------------------------------- 夢界の敵（撃破は必須ではない）
const mobs = build([
  ['dream_moth', '微睡みの蝶', '夢界の庭園を漂う淡い蝶。近づくと離れていく。', 'plant_spirit', 'spirit', '#c8c0f0', ['chaos', 'light'], ['dark'], 'ranged', 'timid',
    [{ attack_id: 'scale', windup_ms: 900, power: 1.0, scaling: 'magic_attack', element: 'chaos', range: 4, shape: { kind: 'circle', radius: 0.9, offset: 3.5 } }], [80, 84], { ...NO_EXTRA, flee: 0 }],
  ['oblivion_shade', '忘却の影', '回廊の扉の陰に潜み、通りかかる者の記憶をかすめ取る。', 'undead', 'ghost', '#4a4870', ['dark', 'chaos'], ['light'], 'ambush', 'ambush',
    [{ attack_id: 'grasp', windup_ms: 800, power: 1.3, scaling: 'attack', element: 'dark', range: 1.4, shape: { kind: 'circle', radius: 1.0, offset: 0.6 }, ...status('fear', 0.25, 2000, 6000) }], [84, 88], { ...NO_EXTRA, sight: 4 }],
  ['clockhand_fish', '逆さ時計の針魚', '時計の針の形をした魚。湖の上を逆向きに泳ぐ。', 'aquatic', 'fish', '#a0b0e0', ['time', 'water'], ['thunder'], 'fast', 'territorial',
    [{ attack_id: 'tick', windup_ms: 800, power: 1.3, scaling: 'attack', element: 'time', range: 3.5, shape: { kind: 'line', length: 4, width: 0.9 } }], [88, 92], { ...NO_EXTRA, move: ['ground', 'swim'] }],
  ['moon_sentinel', '月影の番兵', '偽りの月宮を守る石像。月光の届く範囲だけを見張る。', 'artificial', 'golem', '#b8b8d8', ['light', 'chaos'], ['dark'], 'tank', 'territorial',
    [{ attack_id: 'moonfall', windup_ms: 1200, power: 1.5, scaling: 'attack', element: 'light', range: 2, shape: { kind: 'circle', radius: 1.8 }, cooldown_ms: 2600 }], [92, 96], { ...NO_EXTRA, speed: 1.4, sight: 5 }],
  ['hypnos_phantom', 'ヒュプノスの幻影', 'ヒュプノスが生み出す分身。本体だけが水面に正しい影を映す。ヒュプノスは残った幻影を吸収して回復する。', 'plant_spirit', 'spirit', '#d0d0f8', ['chaos'], ['light'], 'ranged', 'aggressive',
    [{ attack_id: 'echo_bolt', windup_ms: 1000, power: 0.9, scaling: 'magic_attack', element: 'chaos', range: 5, shape: { kind: 'circle', radius: 0.9, offset: 4 } }], [95, 95], { ...NO_EXTRA, respawn: 3600 }],
], HYPNOS_DUNGEON_ID);
for (const e of mobs.enemies) Object.assign(e.data, { exp_reward: 0, drops: [], no_extra_rewards: true });
// species from build() are enemy-only; the phantom is never a separate entry in the dex
for (const sp of mobs.species) sp.data.habitat_ids = [];

// ---------------------------------------------------------------- 夢界神（種族）とヒュプノス
const dreamgodSkills = [
  {
    skill_id: 'us_hypnos_1', display_name: '夢幻領域', category: 'unique', attribute: 'chaos', mp_cost: 30, cooldown_ms: 16000,
    description: '周囲に小さな夢界を広げ、中の敵の足取りと狙いを乱す。',
    effects: [
      { type: 'area_damage', power: 0.6, scaling: 'magic_attack', element: 'chaos', shape: { kind: 'circle', radius: 2.6 }, range: 0, ticks: 3, interval_ms: 1000, delay_ms: 0 },
      { type: 'enemy_debuff', stat: 'move_speed', percent: 35, duration_ms: 4000, radius: 2.6 },
      { type: 'enemy_debuff', stat: 'accuracy', percent: 25, duration_ms: 4000, radius: 2.6 },
    ],
    range: 0, area_shape: { kind: 'circle', radius: 2.6 }, target_type: 'self', cast_time_ms: 300, recovery_time_ms: 300,
  },
  {
    skill_id: 'us_hypnos_2', display_name: '夢想具現', category: 'unique', attribute: 'chaos', mp_cost: 28, cooldown_ms: 9000,
    description: '夢の断片を刃や鳥影の形にして、前方へ連続で放つ。',
    effects: [{ type: 'damage', power: 0.75, scaling: 'magic_attack', element: 'chaos', mods: { hits: 3, best_of: true } }],
    range: 2.5, area_shape: { kind: 'line', length: 5, width: 1.1 }, target_type: 'area', cast_time_ms: 300, recovery_time_ms: 300,
  },
  {
    skill_id: 'us_hypnos_3', display_name: '深層睡眠', category: 'passive', attribute: 'chaos', mp_cost: 0, cooldown_ms: 0,
    description: '同じ相手に攻撃を重ねると微睡みがたまり、相手の動きが一時的に鈍る。強敵には効きが弱い。',
    effects: [{ type: 'trigger', trigger: { kind: 'hits_weaken', n: 6, percent: 40, duration_ms: 2000, stat: 'move_speed' } }],
    range: 0, area_shape: null, target_type: 'self', cast_time_ms: 0, recovery_time_ms: 0,
  },
].map((sk) => ({
  kind: 'skill', id: sk.skill_id, status: 'review', data: {
    ...sk, acquisition_methods: ['species'], sp_cost: null, min_level: 1, species_restrictions: [DREAMGOD_ID], category_restrictions: [],
    inheritance_class: 'species_bound', keep_on_evolve: true, animation_id: null, sfx_id: null, vfx_id: null,
  },
}));

const dreamgod = {
  kind: 'species', id: DREAMGOD_ID, status: 'review', data: {
    species_id: DREAMGOD_ID, display_name: '夢界神', category_id: 'demon', candidate_type: 'special', rarity_tier: 'EX', existence_rank: 'Divine', // TIER5 (owner 2026-12-15): every stat above the TIER4 maximum of 資料16
    description: '眠り・夢・意識を司る神格種族。ヒュプノスはこの種族の個体。夢・幻影の影響を受けにくく、精神を乱す状態異常に強い。',
    base_stats: S(720, 340, 128, 124, 152, 140, 74, 52), growth_profile: S(58, 28, 10.8, 10.4, 12.4, 11.6, 6.2, 4.2), body_size: 0.8,
    primary_attribute: 'chaos', secondary_attributes: ['time', 'curse'], resistances: { chaos: 0.3, curse: 0.2 },
    status_resistances: { fear: 0.5, paralysis: 0.3, curse: 0.3, silence: 0.3 }, weaknesses: ['light'],
    movement_traits: ['ground', 'water_walk'], combo_definition_id: 'combo_basic_2', exclusive_skill_ids: dreamgodSkills.map((s) => s.id),
    habitat_ids: [], spawn_rule_ids: [], drop_table_id: null, discovery_policy: 'on_encounter', grade_down_species_id: null, data_version: 1,
    asset_set_id: 'proc:humanoid:#c8c8f0:#e0d8a0:cr.hn:0',
  },
};

const hypnosAttacks = [
  { attack_id: 'touch', windup_ms: 800, power: 1.1, scaling: 'magic_attack', element: 'chaos', range: 1.6, shape: { kind: 'circle', radius: 1.2, offset: 0.6 }, cooldown_ms: 1400 },
  { attack_id: 'dream_field', windup_ms: 1400, power: 0.9, scaling: 'magic_attack', element: 'chaos', range: 4, shape: { kind: 'circle', radius: 3.6 }, cooldown_ms: 7000, ...status('paralysis', 0.6, 2000, 6000) },
  { attack_id: 'manifest', windup_ms: 1100, power: 1.5, scaling: 'magic_attack', element: 'chaos', range: 7, shape: { kind: 'line', length: 8, width: 1.2 }, cooldown_ms: 4000 },
  { attack_id: 'mind_static', windup_ms: 1300, power: 0.6, scaling: 'magic_attack', element: 'curse', range: 6, shape: { kind: 'circle', radius: 6 }, cooldown_ms: 10000, parryable: false, ...status('paralysis', 0.6, 1000, 6000) },
  { attack_id: 'devour', windup_ms: 1500, power: 0.8, scaling: 'magic_attack', element: 'chaos', range: 2.2, shape: { kind: 'circle', radius: 2.2 }, cooldown_ms: 9000, devour_heal_percent: 4 },
  { attack_id: 'deep_sleep', windup_ms: 1700, power: 1.0, scaling: 'magic_attack', element: 'time', range: 5, shape: { kind: 'circle', radius: 5 }, cooldown_ms: 12000, parryable: false, ...status('freeze', 0.5, 1500, 8000) },
  { attack_id: 'rift', windup_ms: 1100, power: 1.6, scaling: 'attack', element: 'chaos', range: 1.8, shape: { kind: 'circle', radius: 1.6 }, cooldown_ms: 7000, teleport: true },
  { attack_id: 'false_curtain', windup_ms: 2500, power: 1.8, scaling: 'magic_attack', element: 'chaos', range: 8, shape: { kind: 'circle', radius: 7 }, cooldown_ms: 20000, parryable: false },
  // after the awakening: smaller areas used more often, manifestations in quick succession, chained rifts (予兆時間は削りすぎない)
  { attack_id: 'dream_field_small', windup_ms: 1100, power: 1.0, scaling: 'magic_attack', element: 'chaos', range: 3, shape: { kind: 'circle', radius: 2.6 }, cooldown_ms: 3500, ...status('paralysis', 0.6, 1500, 6000) },
  { attack_id: 'manifest_fast', windup_ms: 850, power: 1.4, scaling: 'magic_attack', element: 'chaos', range: 7, shape: { kind: 'line', length: 8, width: 1.2 }, cooldown_ms: 2000 },
  { attack_id: 'rift_fast', windup_ms: 900, power: 1.6, scaling: 'attack', element: 'chaos', range: 1.8, shape: { kind: 'circle', radius: 1.6 }, cooldown_ms: 3500, teleport: true },
].map(fill);

const hypnos = {
  kind: 'enemy', id: 'enemy_hypnos', status: 'review', data: {
    enemy_id: 'enemy_hypnos', species_id: DREAMGOD_ID, display_name: 'ヒュプノス', enemy_class: 'divine', level_range: [100, 100],
    base_stats: S(9000, 400, 210, 170, 230, 180, 9, 12), stat_growth_percent: 0, attributes: ['chaos', 'time', 'curse'], resistances: { chaos: 0.3 }, weaknesses: ['light'],
    ai_profile: { tendency: 'territorial', sight_range: 11, pursuit_range: 30, flee_hp_percent: 0, group: false },
    move_speed: 2, attacks: hypnosAttacks,
    phases: [{ hp_below_percent: 60, attack_ids: ['touch', 'dream_field', 'manifest', 'mind_static', 'devour', 'deep_sleep', 'rift', 'false_curtain'], speed_multiplier: 1.1, summon: { enemy_id: 'enemy_hypnos_phantom', count: 2 }, announce: '同じ姿の分身が現れた。本体だけが水面に正しい影を映している' }],
    awakening: {
      immortal_text: 'ヒュプノスの指先がわずかに動き、再び静止した。夢の糸が身体を包み、HPが1で止まっている（不滅）。夢の残響・偽りの月・眠りの祭壇・現実の断片で覚醒させよう',
      awaken_text: '夢の糸が切れ、ヒュプノスの目が開いた。不滅が解け、攻撃が通るようになった',
      state_labels: { sleeping: '深層睡眠', immortal: '不滅', awakened: '覚醒' },
      phase: { hp_below_percent: 1, attack_ids: ['touch', 'dream_field_small', 'manifest_fast', 'mind_static', 'devour', 'deep_sleep', 'rift_fast', 'false_curtain'], speed_multiplier: 1.35, summon: { enemy_id: 'enemy_hypnos_phantom', count: 3 }, announce: null },
      awaken_hp_percent: 100, // 覚醒時HP全回復（オーナー決定 2026-12-15）
    },
    no_extra_rewards: true, parry_resistance: 0.5, exp_reward: 0, respawn_sec: 600, asset_set_id: dreamgod.data.asset_set_id, drops: [],
  },
};

const core = {
  kind: 'item', id: HYPNOS_CORE_ID, status: 'review', data: {
    item_id: HYPNOS_CORE_ID, display_name: 'ヒュプノスの進化核', description: '覚醒したヒュプノスを倒すと残る神格の核。夢界神への進化に使い、進化に成功したときに1個消費する。',
    category: 'evolution_material', rarity: 'UR', stack_limit: 0, use_target: 'none', use_conditions: { in_combat: false }, effect_type: 'none', effect_value: {},
    consumed_on_use: false, progression_protected: true, event_only: true, asset_id: null, evolution_target_species_id: DREAMGOD_ID,
  },
};

// 夢・眠り・意識・精神世界に関係する種族から（資料 §11 用途）
const FROM = ['sp_dem_013', 'sp_dem_014', 'sp_dem_015', 'sp_drg_025', 'sp_ang_028', 'sp_und_015'];
const evolutions = FROM.map((from) => ({
  kind: 'evolution', id: `evo_hypnos_${from}`, status: 'review', data: {
    evolution_id: `evo_hypnos_${from}`, from_species_id: from, to_species_id: DREAMGOD_ID,
    condition_group: { condition_group_id: `evo_hypnos_${from}_g`, condition_mode: 'AND', conditions: [], minimum_level: 50, required_items: [{ item_id: HYPNOS_CORE_ID, qty: 1 }] },
  },
}));

// ---------------------------------------------------------------- 夢界（5層）
const open = (wall) => ({ kind: 'open', wall, water: 0.04, tree: 0, lava: 0 });
const floor = (n, spawn, dream, extra = {}) => ({
  floor: n, width: 40, height: 32, seed: 9100 + n, generator: open(n === 5 ? 0 : 0.06), randomize_each_entry: false,
  spawn_rules: spawn, boss_enemy_id: null, chests: [], first_clear_reward: [], special_exit: false, dream, ...extra,
});
const dungeon = {
  kind: 'dungeon', id: HYPNOS_DUNGEON_ID, status: 'review', data: {
    dungeon_id: HYPNOS_DUNGEON_ID, name: 'ヒュプノスの夢界', region_id: 'region_temple', structure: 'special', floor_count: 5, tile_set_id: 'dream', bgm_id: 'bgm_dream',
    death_item_loss_percent: 0,
    floors: [
      floor(1, [{ enemy_id: 'enemy_dream_moth', max: 5 }], {
        layer: 1, title: '微睡みの庭園', hide_exits: true,
        intro: '眠りは終わらない。目覚めを望む者よ、夢の奥で己の現実を証明せよ。',
        signs: [
          { id: 'rule', x: 7, y: 6, label: '夢の標', text: '夢界の景色は変わり続ける。だが影・反射・音・小物の位置は嘘をつかない。どの視点から見ても変わらない「現実の断片」が各層に一つずつある。' },
          { id: 'mirror', x: 14, y: 22, label: '逆さに流れる水', text: '水は上へ流れている。水面の反射だけが正しい方角を示している。' },
        ],
        shard: { id: 'shard', x: 30, y: 8, label: '落ち続ける石', text: '石は落ち続けているのに、地面に近づかない。何度見ても同じ速さで落ちている。' },
      }),
      floor(2, [{ enemy_id: 'enemy_oblivion_shade', max: 4 }], {
        layer: 2, title: '忘却の回廊', hide_exits: true, stairs_requires: 'echo', stairs_hint: '扉の先が同じ部屋に戻ってしまう。夢の残響の順番で床の紋様を踏もう',
        intro: '無数の扉が並ぶ回廊。扉の先は同じ部屋に戻ってくる。',
        signs: [{ id: 'bell', x: 20, y: 6, label: '音のない鐘', text: '鐘は揺れているのに音がしない。耳ではなく、残響が示す順番を覚えておこう。' }],
        echo: { point: { id: 'echo', x: 8, y: 8 }, glyphs: [
          { id: 'g_bell', x: 14, y: 13, sound: '鐘' }, { id: 'g_drop', x: 26, y: 13, sound: '水滴' },
          { id: 'g_step', x: 14, y: 22, sound: '足音' }, { id: 'g_wind', x: 26, y: 22, sound: '風' },
        ] },
        shard: { id: 'shard', x: 33, y: 6, label: '同じ傷の金属片', text: 'どこから見ても同じ場所に同じ傷がある金属片。この回廊で唯一、形が変わらない。' },
      }),
      floor(3, [{ enemy_id: 'enemy_clockhand_fish', max: 5 }], {
        layer: 3, title: '逆さ時計の湖', hide_exits: true,
        intro: '空に湖があり、時計の針が水中を泳いでいる。',
        signs: [
          { id: 'clock', x: 20, y: 10, label: '逆さ時計', text: '湖の底に沈んだ大時計。文字盤は逆さまで、針は動かない。', clue: 'clock' },
          { id: 'shadow', x: 30, y: 20, label: '遅れて動く影', text: '影が本体より先に動く場所は幻の通路だ。影と本体が一致する道だけが続いている。' },
        ],
        shard: { id: 'shard', x: 8, y: 24, label: '流れ続ける砂', text: '砂は一定の方向へ流れ続けている。湖の時間が逆に流れても、この砂だけは変わらない。' },
      }),
      floor(4, [{ enemy_id: 'enemy_moon_sentinel', max: 4 }], {
        layer: 4, title: '偽りの月宮', hide_exits: true, stairs_requires: 'moon', stairs_hint: '月宮の封印が閉じている。矛盾のない本物の月を見つけよう',
        intro: '巨大な月と神殿。いくつもの月が浮かび、月の位置や影の向きが一致しない。',
        signs: [{ id: 'moonrule', x: 20, y: 16, label: '月宮の碑文', text: '偽りの月は、水面に映らない・影を落とさない・雲と同じ向きに流れない、のどれかを持つ。' }],
        moons: [{ id: 'moon_e', x: 10, y: 8 }, { id: 'moon_w', x: 30, y: 8 }, { id: 'moon_s', x: 10, y: 24 }, { id: 'moon_n', x: 30, y: 24 }],
        shard: { id: 'shard', x: 20, y: 4, label: '凍りついた水滴', text: '落ちる途中で止まった水滴。月光の色が変わっても、形も輝きも変わらない。' },
      }),
      floor(5, [], {
        layer: 5, title: '眠りの祭壇', hide_exits: true,
        intro: '黒い水面に浮かぶ円形の祭壇。中央でヒュプノスが眠っている。',
        signs: [],
        altar: [
          { id: 'alt_memory', x: 11, y: 9, slot: 'memory' }, { id: 'alt_time', x: 29, y: 9, slot: 'time' },
          { id: 'alt_shadow', x: 11, y: 23, slot: 'shadow' }, { id: 'alt_reality', x: 29, y: 23, slot: 'reality' },
        ],
      }, { boss_enemy_id: 'enemy_hypnos', first_clear_reward: [{ item_id: HYPNOS_CORE_ID, qty: 1 }], special_exit: true }),
    ],
  },
};

// ---------------------------------------------------------------- イベント（常設・期間なし：オーナー決定 2026-12-15）
const event = {
  kind: 'event', id: HYPNOS_EVENT_ID, status: 'review', data: {
    event_id: HYPNOS_EVENT_ID, name: 'ヒュプノスの試練', category: 'permanent', start_at: '2026-12-15T00:00:00Z', end_at: '9999-12-31T23:59:59Z', timezone_policy: 'utc',
    trigger_conditions: [{ type: 'schedule' }], region_ids: ['region_temple'], map_changes: [], spawn_overrides: [], boss_ids: ['enemy_hypnos'],
    reward_items: [{ item_id: HYPNOS_CORE_ID, qty: 1 }],
    announcement_policy: { message: '白光の天蓋神殿に「微睡みの裂け目」が現れた。周囲の音が小さくなり、影だけが一瞬遅れて動く' },
    rerun_policy: 'manual', end_cleanup_policy: 'remove_spawns', version: 1,
  },
};

/** 微睡みの裂け目: added to 白光の天蓋神殿, present only while the event runs */
export const HYPNOS_RIFT = { region_id: 'region_temple', entrance: { id: 'slumber_rift', x: 56, y: 80, dungeon_id: HYPNOS_DUNGEON_ID, event_id: HYPNOS_EVENT_ID } };

export const HYPNOS_RECORDS = [core, dreamgod, ...dreamgodSkills, hypnos, ...mobs.species, ...mobs.enemies, dungeon, event, ...evolutions];
