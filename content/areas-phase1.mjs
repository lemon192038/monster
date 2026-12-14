// Phase 1 additional areas from docs/spec/15_追加エリア_ダンジョン資料.md (§2.1–2.3, 2.5, 2.9; development order §9).
// Names, roles, attributes, rare-spawn conditions and boss concepts come from the material. Every NUMBER here
// (levels, stats, map size, rates) is PROVISIONAL — the material leaves them undecided (§10) — so all records are
// status "review" and must be approved in the admin console before players see them.
// Unlock = natural discovery: exits are hidden by fog until explored (no quests, no level gates).

const S = (hp, mp, attack, defense, magic_attack, magic_defense, speed, luck) => ({ hp, mp, attack, defense, magic_attack, magic_defense, speed, luck });
const r = (n) => Math.round(n);

/** provisional stat curve by level and role (calibrated against the existing starter enemies) */
function stats(L, role) {
  const m = { hp: 1, atk: 1, def: 1, matk: 1, mdef: 1, spd: 1 };
  if (role === 'tank') Object.assign(m, { hp: 1.5, def: 1.6, mdef: 1.3, spd: 0.75 });
  if (role === 'fast') Object.assign(m, { hp: 0.8, spd: 1.35 });
  if (role === 'ranged') Object.assign(m, { hp: 0.85, matk: 1.3 });
  if (role === 'ambush') Object.assign(m, { atk: 1.25, def: 0.9 });
  if (role === 'support') Object.assign(m, { hp: 0.9, matk: 1.1, mdef: 1.2 });
  return S(r((20 + L * 9) * m.hp), r(5 + L), r((4 + L * 1.5) * m.atk), r((3 + L * 1.1) * m.def), r((3 + L * 1.3) * m.matk), r((3 + L * 1.0) * m.mdef), r((5 + L * 0.15) * m.spd), r(2 + L * 0.1));
}
const bossStats = (L) => S(70 * L, 40 + L * 2, r(2 * L), r(1.6 * L), r(1.4 * L), r(1.3 * L), 8, 10);
const rareStats = (L, role) => { const s = stats(L, role); return S(r(s.hp * 1.8), s.mp, r(s.attack * 1.3), r(s.defense * 1.3), r(s.magic_attack * 1.3), r(s.magic_defense * 1.3), s.speed + 1, s.luck + 4); };

/** attack templates (all telegraphed and dodgeable unless noted) */
const A = {
  bump: (el, o = {}) => ({ attack_id: 'bump', windup_ms: 700, power: 1, scaling: 'attack', element: el, range: 1.2, shape: { kind: 'circle', radius: 0.9, offset: 0.6 }, ...o }),
  charge: (el, o = {}) => ({ attack_id: 'charge', windup_ms: 800, power: 1.3, scaling: 'attack', element: el, range: 3.5, shape: { kind: 'line', length: 4, width: 1 }, ...o }),
  shot: (el, o = {}) => ({ attack_id: 'shot', windup_ms: 850, power: 1.1, scaling: 'magic_attack', element: el, range: 5, shape: { kind: 'circle', radius: 0.9, offset: 4 }, ...o }),
  breath: (el, o = {}) => ({ attack_id: 'breath', windup_ms: 900, power: 1.2, scaling: 'magic_attack', element: el, range: 2.6, shape: { kind: 'cone', radius: 2.6, angle_deg: 70 }, ...o }),
  slam: (el, o = {}) => ({ attack_id: 'slam', windup_ms: 1000, power: 1.5, scaling: 'attack', element: el, range: 2, shape: { kind: 'circle', radius: 1.8 }, cooldown_ms: 2400, ...o }),
  burst: (el, o = {}) => ({ attack_id: 'burst', windup_ms: 1300, power: 1.3, scaling: 'magic_attack', element: el, range: 4, shape: { kind: 'circle', radius: 3.2 }, cooldown_ms: 5000, ...o }),
  beam: (el, o = {}) => ({ attack_id: 'beam', windup_ms: 1200, power: 1.4, scaling: 'magic_attack', element: el, range: 7, shape: { kind: 'line', length: 8, width: 1.4 }, cooldown_ms: 4000, ...o }),
};
const fill = (a) => ({ active_ms: 150, cooldown_ms: 1600, dodgeable: true, parryable: true, ...a });
const st = (status, chance, duration_ms = 3000) => ({ status: { status, chance, duration_ms } });

const herbS = (c) => ({ item_id: 'item_herb_small', type: 'chance', chance: c, min: 1, max: 2 });
const herbL = (c) => ({ item_id: 'item_herb_large', type: 'chance', chance: c, min: 1, max: 1 });
const dew = (c) => ({ item_id: 'item_dew', type: 'chance', chance: c, min: 1, max: 1 });
const escape = (c) => ({ item_id: 'item_escape', type: 'chance', chance: c, min: 1, max: 1 });
const reviveFull = (c) => ({ item_id: 'item_revive_full', type: 'rare', chance: c, min: 1, max: 1 }); // §5: revival from hard bosses / hidden chests

/**
 * One row per monster:
 * [id, name, description, category, sprite, color, attributes, weaknesses, role, tendency, attacks, levels, extra]
 */
function build(rows, region) {
  const species = [], enemies = [];
  for (const [id, name, desc, cat, shape, color, attrs, weak, role, tendency, attacks, [lo, hi], x = {}] of rows) {
    const cls = x.cls ?? 'normal';
    const L = lo;
    const base = cls === 'normal' ? stats(L, role) : cls === 'rare' ? rareStats(L, role) : bossStats(L);
    const sid = `sp_${id}`;
    const eid = `enemy_${id}`;
    const exp = cls === 'normal' ? r(L * 7 * (role === 'tank' ? 1.3 : 1)) : cls === 'rare' ? r(L * 7 * 3.5) : 50 * L;
    species.push({ kind: 'species', id: sid, status: 'review', data: {
      species_id: sid, display_name: name, category_id: cat, candidate_type: 'normal', rarity_tier: cls === 'normal' ? 'N' : cls === 'rare' ? 'R' : 'SR', existence_rank: 'none',
      description: desc, base_stats: base, growth_profile: S(4, 1, 0.6, 0.5, 0.5, 0.5, 0.1, 0), body_size: cls === 'normal' ? 0.45 : cls === 'rare' ? 0.55 : 1.15,
      primary_attribute: attrs[0], secondary_attributes: attrs.slice(1), resistances: x.res ?? {}, status_resistances: {}, weaknesses: weak,
      movement_traits: x.move ?? ['ground'], combo_definition_id: 'combo_basic_2', exclusive_skill_ids: [], habitat_ids: [region], spawn_rule_ids: [], drop_table_id: null,
      discovery_policy: 'on_encounter', grade_down_species_id: null, data_version: 1, asset_set_id: `proc:${shape}:${color}`,
    } });
    enemies.push({ kind: 'enemy', id: eid, status: 'review', data: {
      enemy_id: eid, species_id: sid, display_name: name, enemy_class: cls, level_range: [lo, hi], base_stats: base, stat_growth_percent: 8,
      attributes: attrs, resistances: x.res ?? {}, weaknesses: weak,
      ai_profile: { tendency, sight_range: x.sight ?? (cls === 'normal' ? 6 : 9), pursuit_range: x.pursuit ?? (cls === 'normal' ? 13 : 18), flee_hp_percent: x.flee ?? 0, group: !!x.group },
      move_speed: x.speed ?? (role === 'fast' ? 3 : role === 'tank' ? 1.6 : 2.2), attacks: attacks.map(fill), phases: x.phases ?? [],
      parry_resistance: cls === 'normal' ? 0 : cls === 'rare' ? 0.2 : 0.4, exp_reward: exp, respawn_sec: x.respawn ?? (cls === 'normal' ? 30 : cls === 'rare' ? 900 : 900),
      asset_set_id: `proc:${shape}:${color}`, drops: x.drops ?? [],
    } });
  }
  return { species, enemies };
}

const W = (weather_id, weight) => ({ weather_id, weight });
const gen = (kind, wall, water, tree, lava = 0) => ({ kind, wall, water, tree, lava });

// ---------------------------------------------------------------- 2.1 沈み苔の湿原（低〜中 / 水・毒・生命）
const wetland = build([
  ['mud_slime', '泥玉スライム', '泥をまとった重いスライム。動きは遅いが体当たりが重い。', 'slime', 'slime', '#7a6a48', ['water', 'earth'], ['fire'], 'tank', 'wander', [A.bump('earth', { power: 1.3, windup_ms: 900 })], [8, 12], { speed: 1.4, group: true, drops: [herbS(0.3)] }],
  ['marsh_lizard', '沼トカゲ', '水際に潜み、獲物を見つけると一直線に突進する。', 'aquatic', 'serpent', '#5a7a50', ['water'], ['thunder'], 'ambush', 'ambush', [A.charge('water')], [9, 13], { drops: [herbS(0.25)] }],
  ['venom_nymph', '毒針ヤゴ', '水面から毒の針を撃ち出す水棲の虫。', 'aquatic', 'insect', '#6a8a3a', ['poison', 'insect'], ['fire'], 'ranged', 'cautious', [A.shot('poison', st('poison', 0.35, 4000))], [9, 14], { drops: [dew(0.2)] }],
  ['mist_firefly', '霧蛍', '淡い光の霧を撒き、周りの仲間の姿を隠す。', 'aquatic', 'insect', '#c8d890', ['water', 'light'], ['wind'], 'support', 'timid', [A.burst('water', { power: 0.8, ...st('silence', 0.25) })], [8, 12], { flee: 40, drops: [dew(0.25)] }],
  ['marsh_beetle', '沼甲虫', '硬い前殻で正面の攻撃を受け止める甲虫。背後が弱い。', 'aquatic', 'insect', '#3a4a5a', ['earth', 'insect'], ['fire'], 'tank', 'territorial', [A.slam('earth')], [10, 14], { drops: [herbS(0.3)] }],
  ['black_mud_lord', '黒泥のヌシ', '湿原の深部に棲む巨大な泥塊。毒泥を吐く。', 'slime', 'slime', '#2e2a26', ['poison', 'earth'], ['fire'], 'tank', 'territorial', [A.breath('poison', st('poison', 0.5, 5000)), A.slam('earth')], [16, 16], { cls: 'rare', drops: [herbL(0.6), escape(0.2)] }],
  ['moonspot_firefly', '月斑の霧蛍', '夜霧の中にだけ現れる、月の斑紋を持つ蛍。', 'aquatic', 'insect', '#d8e0f0', ['light', 'water'], ['dark'], 'ranged', 'cautious', [A.beam('light'), A.shot('light', st('fear', 0.2))], [15, 15], { cls: 'rare', flee: 30, drops: [dew(1), herbL(0.4)] }],
  ['venom_mother', 'ヴェノム・マザー', '腐沼の主。泡で狙いを示してから毒沼を広げる。', 'aquatic', 'crown', '#6a3a7a', ['poison', 'water', 'life'], ['fire'], 'tank', 'territorial',
    [A.burst('poison', { attack_id: 'bubbles', ...st('poison', 0.5, 5000) }), A.breath('poison', { attack_id: 'spray' }), A.slam('water', { attack_id: 'press' })], [22, 22],
    { cls: 'region_boss', speed: 1.8, pursuit: 18, phases: [{ hp_below_percent: 50, attack_ids: ['bubbles', 'spray', 'press'], speed_multiplier: 1.25, summon: { enemy_id: 'enemy_venom_nymph', count: 2 }, announce: '毒沼が広がっていく' }],
      drops: [herbL(0.8), reviveFull(0.03)] }],
], 'region_wetland');

// ---------------------------------------------------------------- 2.2 風紋の大砂海（中 / 土・風・火）
const desert = build([
  ['sand_worm', '砂潜り虫', '砂の中を進み、足元から突然飛び出す。', 'aquatic', 'serpent', '#c8a060', ['sand', 'earth'], ['water'], 'ambush', 'ambush', [A.slam('sand', { attack_id: 'erupt', windup_ms: 900 })], [16, 22], { move: ['ground', 'burrow'], drops: [herbS(0.3)] }],
  ['sandrock_gecko', '砂岩ヤモリ', '岩に擬態して待ち、近づいた相手に噛みつく。', 'aquatic', 'serpent', '#a08868', ['rock', 'sand'], ['water'], 'ambush', 'ambush', [A.bump('rock', { power: 1.4 })], [17, 22], { drops: [herbS(0.25)] }],
  ['gale_vulture', '風切りハゲワシ', '上空から急降下して切り裂く。', 'dragon', 'bird', '#8a6a50', ['wind'], ['thunder'], 'fast', 'aggressive', [A.charge('wind', { attack_id: 'dive', power: 1.4 })], [18, 23], { move: ['ground', 'fly'], drops: [dew(0.2)] }],
  ['sandshell_scorpion', '砂殻サソリ', '毒の尾を振り下ろす砂漠のサソリ。', 'aquatic', 'crab', '#b08040', ['sand', 'poison'], ['water'], 'ambush', 'territorial', [A.bump('poison', { attack_id: 'sting', ...st('poison', 0.4, 4000) }), A.charge('sand')], [18, 24], { drops: [herbS(0.3)] }],
  ['dust_golem', '砂塵ゴーレム', '砂を固めた体を持つ。動きは遅いが非常に硬い。', 'artificial', 'golem', '#b09870', ['sand', 'earth'], ['water'], 'tank', 'territorial', [A.slam('earth')], [20, 26], { speed: 1.3, drops: [herbL(0.2)] }],
  ['golden_sand_worm', '黄金砂潜り虫', '晴れた昼にだけ砂上に姿を見せる黄金の砂潜り虫。', 'aquatic', 'serpent', '#e0c040', ['sand', 'light'], ['water'], 'fast', 'timid', [A.slam('sand', { attack_id: 'erupt' }), A.beam('light')], [26, 26], { cls: 'rare', flee: 50, move: ['ground', 'burrow'], drops: [herbL(0.8), dew(1)] }],
  ['storm_wanderer', '砂嵐の放浪者', '砂嵐の中を歩き続ける影。砂の渦を巻き起こす。', 'humanoid', 'humanoid', '#9a8a70', ['wind', 'sand'], ['water'], 'ranged', 'wander', [A.burst('wind', { attack_id: 'vortex' }), A.shot('sand', st('fear', 0.2))], [27, 27], { cls: 'rare', drops: [herbL(0.6), escape(0.3)] }],
  ['dune_tyrant', 'デューン・タイラント', '砂海の王。地面の隆起で出現位置を示し、砂柱を噴き上げる。', 'aquatic', 'serpent', '#c09050', ['sand', 'earth', 'fire'], ['water'], 'tank', 'territorial',
    [A.slam('sand', { attack_id: 'surge', windup_ms: 1200 }), A.burst('sand', { attack_id: 'pillars' }), A.breath('fire', { attack_id: 'heat' })], [32, 32],
    { cls: 'region_boss', speed: 2, pursuit: 20, phases: [{ hp_below_percent: 45, attack_ids: ['surge', 'pillars', 'heat'], speed_multiplier: 1.3, summon: { enemy_id: 'enemy_sand_worm', count: 2 }, announce: '砂柱が次々と噴き上がる' }],
      drops: [herbL(0.8), reviveFull(0.04)] }],
], 'region_desert');

// ---------------------------------------------------------------- 2.3 砕波の海岸（低〜中 / 水・風・雷）
const coast = build([
  ['foam_slime', '潮泡スライム', '泡の弾を飛ばす海辺のスライム。', 'slime', 'slime', '#a0d0e0', ['water'], ['thunder'], 'ranged', 'wander', [A.shot('water')], [10, 14], { group: true, drops: [herbS(0.3)] }],
  ['reef_crab', '岩礁ガニ', '大きなはさみで挟み込む。', 'aquatic', 'crab', '#c85a40', ['water', 'rock'], ['thunder'], 'tank', 'territorial', [A.bump('water', { attack_id: 'pinch', power: 1.3 })], [11, 15], { drops: [herbS(0.25)] }],
  ['wave_fish', '波跳ね魚', '浅瀬から跳ねて体当たりしてくる。', 'aquatic', 'fish', '#5a8ac8', ['water'], ['thunder'], 'fast', 'aggressive', [A.charge('water', { attack_id: 'leap' })], [11, 16], { move: ['ground', 'swim'], drops: [dew(0.2)] }],
  ['sea_birdbeast', '海鳥獣', '上空から貝殻を落としてくる。', 'beastfolk', 'bird', '#e0e0d0', ['wind'], ['thunder'], 'ranged', 'cautious', [A.shot('rock', { attack_id: 'shell_drop' })], [12, 16], { move: ['ground', 'fly'], drops: [herbS(0.25)] }],
  ['tentacle_shell', '触手貝', '触手を伸ばして獲物を絡め取る。', 'aquatic', 'cell', '#b080a0', ['water'], ['thunder'], 'support', 'ambush', [A.beam('water', { attack_id: 'tentacle', power: 1, ...st('paralysis', 0.25, 1500) })], [12, 17], { speed: 1.2, drops: [dew(0.25)] }],
  ['lapis_crab', '瑠璃殻ガニ', '瑠璃色の殻を持つ硬いカニ。殻で攻撃を跳ね返す。', 'aquatic', 'crab', '#3050c0', ['water', 'crystal'], ['thunder'], 'tank', 'territorial', [A.bump('crystal', { attack_id: 'pinch', power: 1.4 }), A.burst('crystal', { attack_id: 'shine', power: 1 })], [18, 18], { cls: 'rare', res: { water: 0.5 }, drops: [herbL(0.6), dew(1)] }],
  ['glow_jelly', '夜光クラゲ', '夜の潮だまりで光るクラゲ。触れるとしびれる。', 'aquatic', 'spirit', '#80f0e0', ['water', 'thunder'], ['earth'], 'ranged', 'timid', [A.burst('thunder', st('paralysis', 0.4, 1500)), A.shot('light')], [17, 17], { cls: 'rare', flee: 40, drops: [dew(1), herbL(0.4)] }],
  ['reef_crown', 'リーフ・クラウン', '砕波の大守。潮を操り、波で戦場を押し流す。', 'aquatic', 'crab', '#4a8ab0', ['water', 'wind', 'thunder'], ['earth'], 'tank', 'territorial',
    [A.beam('water', { attack_id: 'surf' }), A.slam('water', { attack_id: 'crush' }), A.burst('thunder', { attack_id: 'tide_shock', ...st('paralysis', 0.3, 1500) })], [24, 24],
    { cls: 'region_boss', speed: 1.9, pursuit: 18, phases: [{ hp_below_percent: 50, attack_ids: ['surf', 'crush', 'tide_shock'], speed_multiplier: 1.25, summon: { enemy_id: 'enemy_reef_crab', count: 2 }, announce: '潮が満ちてきた' }],
      drops: [herbL(0.8), reviveFull(0.03)] }],
], 'region_coast');

// ---------------------------------------------------------------- 2.5 轟きの断崖（中〜高 / 土・風・雷）
const cliff = build([
  ['horn_goat', '岩角ヤギ', '硬い角で突進してくる山岳のヤギ。', 'beastfolk', 'beast', '#a09080', ['earth'], ['wind'], 'fast', 'territorial', [A.charge('earth', { power: 1.5 })], [24, 30], { drops: [herbS(0.3)] }],
  ['howl_bat', '風鳴りコウモリ', '群れで飛び回り、風の刃を放つ。', 'beastfolk', 'bird', '#504060', ['wind', 'dark'], ['light'], 'fast', 'aggressive', [A.shot('wind', { attack_id: 'wind_blade' })], [24, 29], { group: true, move: ['ground', 'fly'], drops: [dew(0.2)] }],
  ['cliff_spider', '崖蜘蛛', '崖を伝って移動し、糸で動きを封じる。', 'aquatic', 'insect', '#5a5048', ['earth', 'insect'], ['fire'], 'ambush', 'ambush', [A.shot('insect', { attack_id: 'web', ...st('paralysis', 0.35, 1500) }), A.bump('poison', st('poison', 0.3))], [25, 31], { move: ['ground', 'wall_pass'], drops: [herbS(0.3)] }],
  ['rubble_lizard', '砕石トカゲ', '口から岩の弾を吐き出す。', 'aquatic', 'serpent', '#7a7060', ['rock'], ['water'], 'ranged', 'cautious', [A.shot('rock', { attack_id: 'rock_spit', power: 1.3 })], [26, 32], { drops: [herbL(0.15)] }],
  ['thunder_eagle', '雷羽ワシ', '雷をまとった翼で急降下する。', 'dragon', 'bird', '#d0c060', ['thunder', 'wind'], ['earth'], 'fast', 'aggressive', [A.charge('thunder', { attack_id: 'dive', ...st('paralysis', 0.2, 1500) })], [27, 33], { move: ['ground', 'fly'], drops: [dew(0.25)] }],
  ['white_peak_beast', '白峰の角獣', '高所にだけ棲む白い角の獣。', 'beastfolk', 'beast', '#e8e8e0', ['earth', 'ice'], ['fire'], 'tank', 'territorial', [A.charge('ice', { attack_id: 'horn_rush', power: 1.6 }), A.slam('earth')], [36, 36], { cls: 'rare', drops: [herbL(0.8), escape(0.3)] }],
  ['thunder_crown_eagle', '雷冠ワシ', '雷雨の日にだけ現れる、雷の冠を戴くワシ。', 'dragon', 'bird', '#f0e070', ['thunder'], ['earth'], 'fast', 'aggressive', [A.beam('thunder', { attack_id: 'lightning' }), A.charge('thunder', { attack_id: 'dive' })], [37, 37], { cls: 'rare', move: ['ground', 'fly'], drops: [herbL(0.6), dew(1)] }],
  ['crag_behemoth', 'クラッグ・ベヒモス', '断崖の巨獣。地面を隆起させ、岩を降らせる。', 'giant_oni', 'golem', '#6a5a4a', ['earth', 'rock', 'wind'], ['water'], 'tank', 'territorial',
    [A.slam('rock', { attack_id: 'quake', windup_ms: 1200 }), A.burst('rock', { attack_id: 'rockfall', ...st('paralysis', 0.25, 1500) }), A.charge('earth', { attack_id: 'rush' })], [40, 40],
    { cls: 'region_boss', speed: 1.8, pursuit: 20, phases: [{ hp_below_percent: 45, attack_ids: ['quake', 'rockfall', 'rush'], speed_multiplier: 1.3, summon: { enemy_id: 'enemy_rubble_lizard', count: 2 }, announce: '断崖が崩れ始めた' }],
      drops: [herbL(0.8), reviveFull(0.05)] }],
], 'region_cliff');

// ---------------------------------------------------------------- 2.9 地脈の大空洞（中〜高 / 土・岩・結晶）
const cavern = build([
  ['cave_millipede', '洞窟ヤスデ', '長い体で一直線に突っ込んでくる。', 'aquatic', 'serpent', '#6a4a3a', ['earth', 'insect'], ['fire'], 'fast', 'aggressive', [A.charge('earth')], [26, 31], { drops: [herbS(0.3)] }],
  ['crystal_bat', '結晶コウモリ', '結晶の翼で音波の弾を放つ。', 'beastfolk', 'bird', '#90a0d0', ['crystal', 'wind'], ['rock'], 'ranged', 'aggressive', [A.shot('crystal', { attack_id: 'sonic', ...st('silence', 0.2) })], [26, 32], { group: true, move: ['ground', 'fly'], drops: [dew(0.25)] }],
  ['rockshell_centipede', '岩殻ムカデ', '体を丸めて回転し、周囲を薙ぎ払う。', 'aquatic', 'serpent', '#5a5a50', ['rock'], ['water'], 'tank', 'territorial', [A.slam('rock', { attack_id: 'spin' })], [27, 33], { drops: [herbS(0.3)] }],
  ['deep_mole', '地底モグラ', '地中を掘り進み、足元から奇襲する。', 'beastfolk', 'beast', '#7a6050', ['earth'], ['water'], 'ambush', 'ambush', [A.slam('earth', { attack_id: 'erupt', windup_ms: 900 })], [27, 33], { move: ['ground', 'burrow'], drops: [herbL(0.15)] }],
  ['leyline_slime', '地脈スライム', '周囲の結晶の力を取り込むスライム。', 'slime', 'slime', '#70c0b0', ['crystal', 'earth'], ['thunder'], 'support', 'wander', [A.shot('crystal'), A.bump('earth')], [28, 34], { group: true, drops: [dew(0.3)] }],
  ['rainbow_crystal_bug', '七色結晶虫', '七色の結晶で属性を次々と変える虫。', 'aquatic', 'insect', '#e0a0f0', ['crystal', 'fire', 'ice'], ['rock'], 'ranged', 'timid', [A.shot('fire', { attack_id: 'flare' }), A.shot('ice', { attack_id: 'frost', ...st('freeze', 0.25, 1500) }), A.beam('thunder')], [38, 38], { cls: 'rare', flee: 40, drops: [herbL(0.8), dew(1)] }],
  ['leyline_warden', '地脈の守り手', '地下湖のほとりで地脈を守る古い守護者。', 'artificial', 'golem', '#4a7a8a', ['earth', 'crystal', 'water'], ['thunder'], 'tank', 'territorial', [A.slam('earth'), A.beam('crystal', { attack_id: 'prism' })], [39, 39], { cls: 'rare', drops: [herbL(0.8), escape(0.4)] }],
  ['terra_core', 'テラ・コア', '空洞の主。結晶柱の力で攻撃の属性を変える。', 'artificial', 'golem', '#8070a0', ['crystal', 'earth', 'rock'], ['thunder'], 'tank', 'territorial',
    [A.beam('crystal', { attack_id: 'prism_beam' }), A.burst('earth', { attack_id: 'leyline_burst' }), A.slam('rock', { attack_id: 'crush' })], [42, 42],
    { cls: 'region_boss', speed: 1.6, pursuit: 20, phases: [{ hp_below_percent: 50, attack_ids: ['prism_beam', 'leyline_burst', 'crush'], speed_multiplier: 1.3, summon: { enemy_id: 'enemy_leyline_slime', count: 2 }, announce: '結晶柱が共鳴している' }],
      drops: [herbL(0.8), reviveFull(0.05)] }],
], 'region_cavern');

const region = (id, o) => ({ kind: 'region', id, status: 'review', data: {
  region_id: id, map_asset_id: null, ambient_sfx: null, landmarks: [], spawn_rules: [], entrances: [], exits: [], bases: [], boss_points: [], treasure_points: [], hidden_points: [],
  dungeon_entrances: [], movement_requirements: {}, terrain_damage: {}, pvp_allowed: true, is_start_region: false, ...o,
} });
const link = (id, x, y, to, toEntrance) => ({ id, x, y, to_region_id: to, to_entrance_id: toEntrance });

export const PHASE1_REGIONS = [
  region('region_wetland', { name: '沈み苔の湿原', tile_set_id: 'wetland', bgm_id: 'bgm_wetland', width: 96, height: 80, seed: 4101, generator: gen('field', 0.08, 0.34, 0.16),
    weather_profile: [W('fog', 4), W('cloudy', 3), W('rain', 3), W('clear', 2)],
    entrances: [{ id: 'from_grassland', x: 48, y: 3 }, { id: 'from_coast', x: 48, y: 76 }, { id: 'from_cavern', x: 92, y: 40 }],
    exits: [link('to_grassland', 48, 1, 'grassland', 'from_wetland'), link('to_coast', 48, 78, 'region_coast', 'from_wetland'), link('to_cavern', 94, 40, 'region_cavern', 'from_wetland')],
    bases: [{ id: 'base_wetland', x: 48, y: 8, radius: 3 }],
    spawn_rules: [{ enemy_id: 'enemy_mud_slime', max: 6 }, { enemy_id: 'enemy_marsh_lizard', max: 4 }, { enemy_id: 'enemy_venom_nymph', max: 4 }, { enemy_id: 'enemy_mist_firefly', max: 3 }, { enemy_id: 'enemy_marsh_beetle', max: 3 },
      { enemy_id: 'enemy_black_mud_lord', max: 1 }, { enemy_id: 'enemy_moonspot_firefly', max: 1, periods: ['night'], weather: ['fog'] }],
    boss_points: [{ id: 'venom_mother', x: 30, y: 60, enemy_id: 'enemy_venom_mother' }],
    treasure_points: [{ id: 'wt1', x: 80, y: 66, items: [{ item_id: 'item_herb_large', qty: 2 }] }],
    hidden_points: [{ id: 'wh1', x: 12, y: 44, reveal_radius: 2.5, label: '苔に覆われた小島', items: [{ item_id: 'item_dew', qty: 3 }] }] }),
  region('region_desert', { name: '風紋の大砂海', tile_set_id: 'desert', bgm_id: 'bgm_desert', width: 112, height: 80, seed: 4202, generator: gen('field', 0.12, 0.02, 0.04),
    weather_profile: [W('clear', 6), W('cloudy', 2), W('sandstorm', 2)],
    entrances: [{ id: 'from_forest', x: 3, y: 40 }, { id: 'from_cliff', x: 56, y: 3 }, { id: 'from_cavern', x: 56, y: 76 }],
    exits: [link('to_forest', 1, 40, 'forest', 'from_desert'), link('to_cliff', 56, 1, 'region_cliff', 'from_desert'), link('to_cavern', 56, 78, 'region_cavern', 'from_desert')],
    bases: [{ id: 'base_desert', x: 8, y: 40, radius: 3 }],
    spawn_rules: [{ enemy_id: 'enemy_sand_worm', max: 5 }, { enemy_id: 'enemy_sandrock_gecko', max: 4 }, { enemy_id: 'enemy_gale_vulture', max: 4 }, { enemy_id: 'enemy_sandshell_scorpion', max: 4 }, { enemy_id: 'enemy_dust_golem', max: 3 },
      { enemy_id: 'enemy_golden_sand_worm', max: 1, periods: ['day'], weather: ['clear'] }, { enemy_id: 'enemy_storm_wanderer', max: 1, weather: ['sandstorm'] }],
    boss_points: [{ id: 'dune_tyrant', x: 90, y: 50, enemy_id: 'enemy_dune_tyrant' }],
    treasure_points: [{ id: 'dt1', x: 100, y: 14, items: [{ item_id: 'item_escape', qty: 1 }] }],
    hidden_points: [{ id: 'dh1', x: 30, y: 66, reveal_radius: 2.5, label: '砂に埋もれた石柱', items: [{ item_id: 'item_herb_large', qty: 2 }] }] }),
  region('region_coast', { name: '砕波の海岸', tile_set_id: 'coast', bgm_id: 'bgm_coast', width: 104, height: 64, seed: 4303, generator: gen('field', 0.1, 0.26, 0.04),
    weather_profile: [W('clear', 4), W('cloudy', 3), W('rain', 2), W('thunderstorm', 1), W('fog', 1)],
    entrances: [{ id: 'from_wetland', x: 52, y: 3 }, { id: 'from_cliff', x: 100, y: 32 }],
    exits: [link('to_wetland', 52, 1, 'region_wetland', 'from_coast'), link('to_cliff', 102, 32, 'region_cliff', 'from_coast')],
    bases: [{ id: 'base_coast', x: 52, y: 8, radius: 3 }],
    spawn_rules: [{ enemy_id: 'enemy_foam_slime', max: 6 }, { enemy_id: 'enemy_reef_crab', max: 4 }, { enemy_id: 'enemy_wave_fish', max: 4 }, { enemy_id: 'enemy_sea_birdbeast', max: 3 }, { enemy_id: 'enemy_tentacle_shell', max: 3 },
      { enemy_id: 'enemy_lapis_crab', max: 1 }, { enemy_id: 'enemy_glow_jelly', max: 1, periods: ['night'] }],
    boss_points: [{ id: 'reef_crown', x: 24, y: 50, enemy_id: 'enemy_reef_crown' }],
    treasure_points: [{ id: 'ct1', x: 86, y: 54, items: [{ item_id: 'item_herb_large', qty: 2 }] }],
    hidden_points: [{ id: 'ch1', x: 10, y: 20, reveal_radius: 2.5, label: '海食洞の奥', items: [{ item_id: 'item_dew', qty: 3 }] }] }),
  region('region_cliff', { name: '轟きの断崖', tile_set_id: 'cliff', bgm_id: 'bgm_cliff', width: 88, height: 88, seed: 4404, generator: gen('field', 0.24, 0.02, 0.06),
    weather_profile: [W('clear', 4), W('cloudy', 3), W('rain', 2), W('thunderstorm', 2)],
    entrances: [{ id: 'from_desert', x: 44, y: 84 }, { id: 'from_coast', x: 3, y: 44 }, { id: 'from_cavern', x: 84, y: 44 }],
    exits: [link('to_desert', 44, 86, 'region_desert', 'from_cliff'), link('to_coast', 1, 44, 'region_coast', 'from_cliff'), link('to_cavern', 86, 44, 'region_cavern', 'from_cliff')],
    bases: [{ id: 'base_cliff', x: 44, y: 79, radius: 3 }],
    spawn_rules: [{ enemy_id: 'enemy_horn_goat', max: 4 }, { enemy_id: 'enemy_howl_bat', max: 5 }, { enemy_id: 'enemy_cliff_spider', max: 4 }, { enemy_id: 'enemy_rubble_lizard', max: 4 }, { enemy_id: 'enemy_thunder_eagle', max: 3 },
      { enemy_id: 'enemy_white_peak_beast', max: 1 }, { enemy_id: 'enemy_thunder_crown_eagle', max: 1, weather: ['thunderstorm'] }],
    boss_points: [{ id: 'crag_behemoth', x: 44, y: 20, enemy_id: 'enemy_crag_behemoth' }],
    treasure_points: [{ id: 'kt1', x: 14, y: 12, items: [{ item_id: 'item_herb_large', qty: 3 }] }],
    hidden_points: [{ id: 'kh1', x: 74, y: 10, reveal_radius: 2.5, label: '風洞の岩棚', items: [{ item_id: 'item_escape', qty: 1 }] }] }),
  region('region_cavern', { name: '地脈の大空洞', tile_set_id: 'cavern', bgm_id: 'bgm_cavern', width: 96, height: 96, seed: 4505, generator: gen('cave', 0.28, 0.08, 0.02),
    weather_profile: [W('clear', 1)],
    entrances: [{ id: 'from_wetland', x: 3, y: 48 }, { id: 'from_desert', x: 48, y: 3 }, { id: 'from_cliff', x: 92, y: 48 }],
    exits: [link('to_wetland', 1, 48, 'region_wetland', 'from_cavern'), link('to_desert', 48, 1, 'region_desert', 'from_cavern'), link('to_cliff', 94, 48, 'region_cliff', 'from_cavern')],
    bases: [{ id: 'base_cavern', x: 8, y: 48, radius: 3 }],
    spawn_rules: [{ enemy_id: 'enemy_cave_millipede', max: 5 }, { enemy_id: 'enemy_crystal_bat', max: 5 }, { enemy_id: 'enemy_rockshell_centipede', max: 4 }, { enemy_id: 'enemy_deep_mole', max: 4 }, { enemy_id: 'enemy_leyline_slime', max: 4 },
      { enemy_id: 'enemy_rainbow_crystal_bug', max: 1 }, { enemy_id: 'enemy_leyline_warden', max: 1 }],
    boss_points: [{ id: 'terra_core', x: 48, y: 70, enemy_id: 'enemy_terra_core' }],
    treasure_points: [{ id: 'vt1', x: 80, y: 80, items: [{ item_id: 'item_herb_large', qty: 2 }] }],
    // §5: revival items from hidden chests
    hidden_points: [{ id: 'vh1', x: 20, y: 84, reveal_radius: 2, label: '地下湖の結晶だまり', items: [{ item_id: 'item_revive_full', qty: 1 }] }] }),
];

export const PHASE1_RECORDS = [wetland, desert, coast, cliff, cavern].flatMap((g) => [...g.species, ...g.enemies]);

/** links added to the existing regions so the new areas can be found by exploring */
export const PHASE1_EXISTING_LINKS = {
  grassland: { entrance: { id: 'from_wetland', x: 48, y: 68 }, exit: link('to_wetland', 48, 70, 'region_wetland', 'from_grassland') },
  forest: { entrance: { id: 'from_desert', x: 76, y: 40 }, exit: link('to_desert', 78, 40, 'region_desert', 'from_forest') },
};

// shared builders for the later phases
export { build, A, st, herbS, herbL, dew, escape, reviveFull, region, link, gen, W };
