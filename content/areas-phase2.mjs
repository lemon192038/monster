// Phases 2–5 additional areas + all 15 dungeons from docs/spec/15_追加エリア_ダンジョン資料.md (§2.4, 2.6–2.8, 2.10–2.16, §3).
// Names, roles, attributes, rare conditions, boss concepts, unlock triggers and floor counts come from the material.
// Every NUMBER (levels, stats, map sizes, rates, gimmick timings) is PROVISIONAL (§10) — all records are status "review".
// Unlocks are natural discovery (§0): exits/entrances carry server-checked `requires` (movement ability OR temporary
// item effect, discovered hidden spots, time, weather, timed terrain) — never quests, never level gates, items never consumed.
import { build, A, st, herbS, herbL, dew, escape, reviveFull, region, link, gen, W } from './areas-phase1.mjs';

const dive = (c) => ({ item_id: 'item_dive_bubble', type: 'chance', chance: c, min: 1, max: 1 });
const boss = (o) => ({ cls: 'region_boss', speed: 1.8, pursuit: 20, ...o });
const phase = (pct, ids, summon, announce, mult = 1.3) => [{ hp_below_percent: pct, attack_ids: ids, speed_multiplier: mult, summon: { enemy_id: summon, count: 2 }, announce }];

// ---------------------------------------------------------------- 2.4 蒼暗の深海（高 / 水・闇・光）
const deepsea = build([
  ['deep_starfish', '深海ヒトデ', '棘を弾のように撃ち出す。', 'aquatic', 'cell', '#a05a6a', ['water'], ['thunder'], 'ranged', 'cautious', [A.shot('water', { attack_id: 'spine' })], [42, 48], { drops: [herbS(0.3)] }],
  ['glow_squid', '発光イカ', '墨で視界を奪い、光の弾を放つ。', 'aquatic', 'spirit', '#c0d0f0', ['water', 'light'], ['thunder'], 'ranged', 'cautious', [A.shot('light'), A.burst('dark', { attack_id: 'ink', power: 0.7, ...st('fear', 0.25) })], [43, 49], { drops: [dew(0.3)] }],
  ['armored_eel', '甲冑ウナギ', '電撃をまとって突進する。', 'aquatic', 'serpent', '#3a4a6a', ['water', 'thunder'], ['earth'], 'fast', 'aggressive', [A.charge('thunder', st('paralysis', 0.25, 1500))], [44, 50], { move: ['ground', 'swim'], drops: [herbS(0.3)] }],
  ['wreck_hermit', '沈没船ヤドカリ', '船材を殻にして身を守る。', 'aquatic', 'crab', '#6a5040', ['water', 'rock'], ['thunder'], 'tank', 'territorial', [A.bump('water', { attack_id: 'pinch', power: 1.4 }), A.slam('rock')], [45, 51], { drops: [herbL(0.2)] }],
  ['trench_hunter', '海溝の捕食魚', '高速で突進するが、突進後に大きな隙がある。', 'aquatic', 'fish', '#2a3050', ['water', 'dark'], ['light'], 'fast', 'aggressive', [A.charge('dark', { attack_id: 'lunge', power: 1.6, cooldown_ms: 2600 })], [46, 52], { move: ['ground', 'swim'], drops: [dew(0.25)] }],
  ['starlight_jelly', '星灯りのクラゲ', '暗い時間にだけ現れる、星のように瞬くクラゲ。', 'aquatic', 'spirit', '#e0f0ff', ['light', 'water'], ['dark'], 'ranged', 'timid', [A.beam('light'), A.burst('light', st('paralysis', 0.3, 1500))], [53, 53], { cls: 'rare', flee: 40, drops: [herbL(0.8), dew(1)] }],
  ['blacktide_eel', '黒潮のウナギ', '雷雨の後に深みから上がってくる黒いウナギ。', 'aquatic', 'serpent', '#14182a', ['water', 'thunder', 'dark'], ['earth'], 'fast', 'aggressive', [A.charge('thunder', { power: 1.5 }), A.beam('thunder', { attack_id: 'discharge' })], [54, 54], { cls: 'rare', move: ['ground', 'swim'], drops: [herbL(0.8), escape(0.3)] }],
  ['abyss_levia', 'アビス・レヴィア', '海溝の監視者。水流を操り、暗転の中で発光ラインを走らせる。', 'dragon', 'serpent', '#1a2a5a', ['water', 'dark', 'light'], ['thunder'], 'tank', 'territorial',
    [A.beam('light', { attack_id: 'glow_line' }), A.burst('water', { attack_id: 'current' }), A.charge('dark', { attack_id: 'dive_rush' })], [56, 56],
    boss({ phases: phase(50, ['glow_line', 'current', 'dive_rush'], 'enemy_trench_hunter', '光が消え、海が暗転した'), drops: [herbL(0.8), dive(0.5), reviveFull(0.05)] })],
], 'region_deepsea');

// ---------------------------------------------------------------- 2.6 白息の雪原（中 / 氷・風）
const snowfield = build([
  ['snowball_slime', '雪玉スライム', '雪を巻き込みながら転がってくる。', 'slime', 'slime', '#e8f0f8', ['ice'], ['fire'], 'tank', 'wander', [A.charge('ice', { attack_id: 'roll' })], [30, 35], { group: true, drops: [herbS(0.3)] }],
  ['icefang_fox', '氷牙キツネ', '素早く回り込んで噛みつく。', 'beastfolk', 'beast', '#c8d8e8', ['ice'], ['fire'], 'fast', 'aggressive', [A.bump('ice', { attack_id: 'fang', power: 1.3 })], [31, 36], { drops: [herbS(0.25)] }],
  ['whitefur_mammoth', '白毛マンモス', '巨体で踏みつける。', 'beastfolk', 'beast', '#a89878', ['ice', 'earth'], ['fire'], 'tank', 'territorial', [A.slam('earth', { attack_id: 'stomp' })], [33, 38], { speed: 1.4, drops: [herbL(0.2)] }],
  ['snowwing_owl', '雪羽フクロウ', '氷片を撃ち下ろす。', 'beastfolk', 'bird', '#f0f0f0', ['ice', 'wind'], ['fire'], 'ranged', 'cautious', [A.shot('ice', { attack_id: 'ice_shard', ...st('freeze', 0.2, 1500) })], [32, 37], { move: ['ground', 'fly'], drops: [dew(0.25)] }],
  ['frost_golem', '凍土ゴーレム', '凍った土でできた非常に硬い体。', 'artificial', 'golem', '#8098a8', ['ice', 'earth'], ['fire'], 'tank', 'territorial', [A.slam('ice')], [34, 40], { speed: 1.3, drops: [herbS(0.3)] }],
  ['blizzard_wolf', '吹雪の白狼', '吹雪の夜にだけ姿を見せる白い狼。', 'beastfolk', 'beast', '#ffffff', ['ice', 'wind'], ['fire'], 'fast', 'aggressive', [A.charge('ice', { power: 1.5 }), A.burst('wind', { attack_id: 'howl', ...st('fear', 0.3) })], [42, 42], { cls: 'rare', drops: [herbL(0.8), escape(0.3)] }],
  ['eternal_mammoth', '永冬マンモス', '凍結湖の周りを歩く、冬の化身のようなマンモス。', 'beastfolk', 'beast', '#c0d8f0', ['ice', 'earth'], ['fire'], 'tank', 'territorial', [A.slam('ice', { attack_id: 'stomp' }), A.burst('ice', st('freeze', 0.3, 1500))], [43, 43], { cls: 'rare', drops: [herbL(0.8), dew(1)] }],
  ['frost_magna', 'フロスト・マグナ', '雪原の王。氷柱を降らせ、吹雪で凍結床を広げる。', 'giant_oni', 'golem', '#a0c8e8', ['ice', 'wind'], ['fire'], 'tank', 'territorial',
    [A.burst('ice', { attack_id: 'icicles' }), A.breath('wind', { attack_id: 'blizzard', ...st('freeze', 0.25, 1500) }), A.slam('ice', { attack_id: 'freeze_floor' })], [44, 44],
    boss({ phases: phase(50, ['icicles', 'blizzard', 'freeze_floor'], 'enemy_snowball_slime', '吹雪が激しくなった'), drops: [herbL(0.8), reviveFull(0.05)] })],
], 'region_snowfield');

// ---------------------------------------------------------------- 2.7 永久凍結層（高 / 氷・水・時間）
const permafrost = build([
  ['ice_crystal_bug', '氷晶虫', '床を這う氷の弾を撃つ。', 'aquatic', 'insect', '#a0e0f0', ['ice'], ['fire'], 'ranged', 'cautious', [A.shot('ice', { attack_id: 'ice_floor' })], [45, 50], { drops: [dew(0.25)] }],
  ['ancient_ice_lizard', '古氷トカゲ', '氷に擬態して待ち伏せる。', 'aquatic', 'serpent', '#8ab0c8', ['ice', 'earth'], ['fire'], 'ambush', 'ambush', [A.bump('ice', { power: 1.5 })], [46, 51], { drops: [herbS(0.3)] }],
  ['iceshell_crab', '氷殻カニ', '短い間だけ殻で攻撃を跳ね返す。', 'aquatic', 'crab', '#c0e8f8', ['ice', 'water'], ['fire'], 'tank', 'territorial', [A.bump('ice', { attack_id: 'pinch', power: 1.4 })], [47, 52], { res: { ice: 0.5 }, drops: [herbS(0.3)] }],
  ['frozen_giant', '凍眠巨人', '近づくと目覚める、氷に閉じ込められた巨人。', 'giant_oni', 'golem', '#7090a8', ['ice', 'earth'], ['fire'], 'tank', 'ambush', [A.slam('ice', { power: 1.7, windup_ms: 1300 })], [48, 54], { speed: 1.3, sight: 4, drops: [herbL(0.25)] }],
  ['frostmist_spirit', '霜霧の精', '凍結弾を放つ霧の精。', 'plant_spirit', 'spirit', '#d8f0ff', ['ice', 'water'], ['fire'], 'ranged', 'cautious', [A.shot('ice', st('freeze', 0.3, 1500))], [48, 53], { drops: [dew(0.3)] }],
  ['timestop_crystal_bug', '時止めの氷晶虫', '周りの時間を遅らせる不思議な氷晶虫。', 'aquatic', 'insect', '#e0f8ff', ['ice', 'time'], ['fire'], 'ranged', 'timid', [A.burst('time', { attack_id: 'slow_field', power: 0.9, ...st('paralysis', 0.35, 2000) }), A.shot('ice')], [56, 56], { cls: 'rare', flee: 40, drops: [herbL(0.8), dew(1)] }],
  ['ancient_ice_beast', '古代氷獣', '最深部で眠っていた古代の獣。', 'beastfolk', 'beast', '#5a7a98', ['ice', 'time'], ['fire'], 'tank', 'territorial', [A.charge('ice', { power: 1.6 }), A.slam('time')], [57, 57], { cls: 'rare', drops: [herbL(0.8), escape(0.4)] }],
  ['glacia_orm', 'グレイシア・オルム', '封印獣。氷壁を立てて戦場を分断する。', 'dragon', 'serpent', '#90c0e0', ['ice', 'water', 'time'], ['fire'], 'tank', 'territorial',
    [A.beam('ice', { attack_id: 'ice_wall_line' }), A.burst('ice', { attack_id: 'frost_nova', ...st('freeze', 0.3, 1500) }), A.charge('water', { attack_id: 'glacier_rush' })], [58, 58],
    boss({ phases: phase(50, ['ice_wall_line', 'frost_nova', 'glacier_rush'], 'enemy_ice_crystal_bug', '氷壁がせり上がる'), drops: [herbL(0.8), reviveFull(0.05)] })],
], 'region_permafrost');

// ---------------------------------------------------------------- 2.8 紅蓮の火口群（高 / 火・土・金属）
const volcano = build([
  ['volcano_lizard', '火山トカゲ', '火球を吐く。', 'aquatic', 'serpent', '#c04a2a', ['fire'], ['water'], 'ranged', 'cautious', [A.shot('fire', { attack_id: 'fireball', ...st('burn', 0.25) })], [46, 51], { drops: [herbS(0.3)] }],
  ['ashwing_bat', '灰羽コウモリ', '灰の中から急降下する。', 'beastfolk', 'bird', '#5a5050', ['fire', 'wind'], ['water'], 'fast', 'aggressive', [A.charge('fire', { attack_id: 'dive' })], [46, 52], { group: true, move: ['ground', 'fly'], drops: [dew(0.25)] }],
  ['lava_slime', '溶岩スライム', '触れると火傷する溶岩の塊。', 'slime', 'slime', '#e0601a', ['fire', 'earth'], ['water'], 'tank', 'wander', [A.bump('fire', st('burn', 0.4))], [47, 53], { group: true, drops: [herbS(0.3)] }],
  ['blackiron_scorpion', '黒鉄サソリ', '黒鉄の装甲を持つサソリ。', 'aquatic', 'crab', '#2a2a30', ['metal', 'fire'], ['water'], 'tank', 'territorial', [A.bump('metal', { attack_id: 'sting', power: 1.4 }), A.charge('metal')], [48, 54], { res: { fire: 0.5 }, drops: [herbL(0.2)] }],
  ['crater_golem', '火口ゴーレム', '熱が冷めると防御が下がる溶岩の巨像。', 'artificial', 'golem', '#8a3a20', ['fire', 'earth'], ['water'], 'tank', 'territorial', [A.slam('fire'), A.breath('fire', { attack_id: 'vent' })], [49, 55], { speed: 1.3, drops: [herbL(0.2)] }],
  ['blueflame_lizard', '蒼炎トカゲ', '青い高熱の弾を放つトカゲ。', 'aquatic', 'serpent', '#3a70e0', ['fire'], ['water'], 'ranged', 'timid', [A.beam('fire', { attack_id: 'blue_flame', ...st('burn', 0.5) }), A.shot('fire')], [58, 58], { cls: 'rare', flee: 40, drops: [herbL(0.8), dew(1)] }],
  ['forge_beast', '火口の鍛造獣', '噴火の直後に現れる、金属を打ち鍛える獣。', 'beastfolk', 'beast', '#9a6a3a', ['metal', 'fire'], ['water'], 'tank', 'territorial', [A.slam('metal', { attack_id: 'hammer', power: 1.7 }), A.breath('fire')], [59, 59], { cls: 'rare', drops: [herbL(0.8), escape(0.4)] }],
  ['ignis_drake', 'イグニス・ドレイク', '火口の覇者。火炎ブレス、溶岩波、噴気攻撃を使い分ける。', 'dragon', 'serpent', '#d0401a', ['fire', 'earth', 'metal'], ['water'], 'tank', 'territorial',
    [A.breath('fire', { attack_id: 'flame_breath', power: 1.5, ...st('burn', 0.4) }), A.beam('fire', { attack_id: 'lava_wave' }), A.burst('earth', { attack_id: 'eruption' })], [60, 60],
    boss({ phases: phase(45, ['flame_breath', 'lava_wave', 'eruption'], 'enemy_lava_slime', '火口が激しく噴き上がる'), drops: [herbL(0.8), reviveFull(0.06)] })],
], 'region_volcano');

// ---------------------------------------------------------------- 2.10 忘却された機構都市（高 / 金属・雷・時間）
const ruins = build([
  ['guard_orb', '警備球', '光弾で侵入者を撃つ。', 'artificial', 'cell', '#c0c8d0', ['metal', 'light'], ['thunder'], 'ranged', 'cautious', [A.shot('light')], [48, 53], { drops: [dew(0.25)] }],
  ['old_infantry', '旧式歩兵機', '近接攻撃と防御が得意な古い兵器。', 'artificial', 'humanoid', '#7a7a70', ['metal'], ['thunder'], 'tank', 'territorial', [A.bump('metal', { attack_id: 'strike', power: 1.4 }), A.slam('metal')], [49, 54], { drops: [herbS(0.3)] }],
  ['sky_drone', '斬空ドローン', '直線に突進して切り裂く。', 'artificial', 'bird', '#a0a8b8', ['metal', 'wind'], ['thunder'], 'fast', 'aggressive', [A.charge('metal', { attack_id: 'slash_dash' })], [50, 55], { move: ['ground', 'fly'], drops: [herbS(0.3)] }],
  ['ruin_parasite', '遺跡寄生体', '周りの敵を強化する寄生生物。', 'yokai', 'cell', '#6a8a4a', ['life', 'metal'], ['fire'], 'support', 'timid', [A.burst('life', { attack_id: 'spores', power: 0.8, ...st('poison', 0.3) })], [50, 56], { flee: 30, drops: [dew(0.3)] }],
  ['sentinel_statue', '番人石像', '近づくと起動する石像。', 'artificial', 'golem', '#8a8478', ['rock', 'metal'], ['thunder'], 'tank', 'ambush', [A.slam('rock', { power: 1.7, windup_ms: 1300 })], [51, 57], { sight: 4, speed: 1.3, drops: [herbL(0.2)] }],
  ['copper_executor', '赤銅の執行機', '警報区画を巡回する赤銅色の処刑機械。', 'artificial', 'humanoid', '#b0603a', ['metal', 'thunder'], ['water'], 'tank', 'aggressive', [A.beam('thunder', { attack_id: 'laser' }), A.slam('metal')], [60, 60], { cls: 'rare', drops: [herbL(0.8), escape(0.4)] }],
  ['silent_observer', '無音の観測機', '音もなく後をつけてくる観測機械。', 'artificial', 'cell', '#e0e0e8', ['metal', 'time'], ['thunder'], 'ranged', 'timid', [A.shot('time', { attack_id: 'probe' }), A.beam('light')], [61, 61], { cls: 'rare', flee: 50, drops: [herbL(0.8), dew(1)] }],
  ['archive_guardian', 'アーカイブ・ガーディアン', '都市中枢の守護機。レーザー、追尾弾、床パネル攻撃を使う。', 'artificial', 'golem', '#c0b070', ['metal', 'thunder', 'time'], ['water'], 'tank', 'territorial',
    [A.beam('thunder', { attack_id: 'laser' }), A.shot('metal', { attack_id: 'homing' }), A.burst('thunder', { attack_id: 'floor_panel', ...st('paralysis', 0.3, 1500) })], [62, 62],
    boss({ phases: phase(50, ['laser', 'homing', 'floor_panel'], 'enemy_guard_orb', '警報が鳴り響いている'), drops: [herbL(0.8), reviveFull(0.06)] })],
], 'region_ruins');

// ---------------------------------------------------------------- 2.11 灰燼の霊墓（高 / 闇・死・呪い）
const necropolis = build([
  ['wisp', '迷い火', '触れた者のMPを奪う青白い火。', 'undead', 'spirit', '#80a0e0', ['dark', 'death'], ['light'], 'support', 'wander', [A.burst('dark', { attack_id: 'drain', power: 0.8, ...st('silence', 0.3) })], [50, 55], { group: true, drops: [dew(0.35)] }],
  ['grave_skeleton', '墓守骸骨', '正面は硬いが、側面に弱い。', 'undead', 'humanoid', '#d8d0c0', ['death'], ['light'], 'tank', 'territorial', [A.bump('death', { attack_id: 'swing', power: 1.4 })], [51, 56], { drops: [herbS(0.3)] }],
  ['shadow_hound', '影犬', '影から影へ素早く走る。', 'undead', 'beast', '#202028', ['dark'], ['light'], 'fast', 'aggressive', [A.charge('dark')], [52, 57], { group: true, drops: [herbS(0.3)] }],
  ['curse_moth', '呪詛蛾', '呪いの粉を撒き散らす。', 'yokai', 'insect', '#6a4a7a', ['curse', 'dark'], ['fire'], 'ranged', 'cautious', [A.burst('curse', { attack_id: 'curse_dust', power: 0.9, ...st('curse', 0.4, 4000) })], [52, 58], { move: ['ground', 'fly'], drops: [dew(0.3)] }],
  ['spirit_armor', '霊鎧兵', '核を壊されると止まる、霊の宿った鎧。', 'undead', 'humanoid', '#5a6070', ['death', 'metal'], ['light'], 'tank', 'territorial', [A.slam('death'), A.charge('metal')], [53, 59], { speed: 1.4, drops: [herbL(0.2)] }],
  ['nameless_mourner', '名なき葬送者', '石棺を調べた者の前に現れる葬送者。', 'undead', 'humanoid', '#3a3048', ['death', 'curse'], ['light'], 'ranged', 'wander', [A.beam('death', { attack_id: 'requiem' }), A.burst('curse', st('curse', 0.4, 4000))], [62, 62], { cls: 'rare', drops: [herbL(0.8), escape(0.4)] }],
  ['blueflame_keeper', '青火の墓守', '濃霧の夜にだけ墓所を巡る、青い炎の墓守。', 'undead', 'spirit', '#4a80ff', ['death', 'fire'], ['light'], 'ranged', 'aggressive', [A.shot('fire', { attack_id: 'blue_fire' }), A.burst('death')], [63, 63], { cls: 'rare', drops: [herbL(0.8), dew(1)] }],
  ['necro_regalia', 'ネクロ・レガリア', '墓域の王。魂火を灯して力を増す。', 'undead', 'crown', '#4a3a60', ['dark', 'death', 'curse'], ['light'], 'tank', 'territorial',
    [A.beam('death', { attack_id: 'soul_lance' }), A.burst('curse', { attack_id: 'soul_fire', ...st('curse', 0.35, 4000) }), A.slam('dark', { attack_id: 'grave_press' })], [64, 64],
    boss({ phases: phase(50, ['soul_lance', 'soul_fire', 'grave_press'], 'enemy_wisp', '魂火が一斉に燃え上がる'), drops: [herbL(0.8), reviveFull(0.08)] })],
], 'region_necropolis');

// ---------------------------------------------------------------- 2.12 天翔ける浮遊群島（高 / 風・雷・光）
const skyisles = build([
  ['cloudwing_bird', '雲羽鳥', '風の刃を放つ。', 'beastfolk', 'bird', '#e8f0ff', ['wind'], ['thunder'], 'ranged', 'aggressive', [A.shot('wind', { attack_id: 'wind_blade' })], [52, 57], { group: true, move: ['ground', 'fly'], drops: [dew(0.25)] }],
  ['float_jelly', '浮遊クラゲ', '周りの重さを変えて動きを鈍らせる。', 'aquatic', 'spirit', '#c8b0f0', ['gravity', 'wind'], ['thunder'], 'support', 'wander', [A.burst('gravity', { attack_id: 'gravity_well', power: 0.9, ...st('paralysis', 0.3, 1500) })], [53, 58], { move: ['ground', 'fly'], drops: [dew(0.3)] }],
  ['windshell_turtle', '風殻カメ', '風をまとった甲羅で攻撃を跳ね返す。', 'aquatic', 'crab', '#8ab0a0', ['wind', 'earth'], ['thunder'], 'tank', 'territorial', [A.slam('wind')], [54, 59], { res: { wind: 0.5 }, drops: [herbS(0.3)] }],
  ['thundertail_lizard', '雷尾トカゲ', '雷を帯びた尾で突進する。', 'aquatic', 'serpent', '#e0d040', ['thunder'], ['earth'], 'fast', 'aggressive', [A.charge('thunder', st('paralysis', 0.25, 1500))], [55, 60], { drops: [herbS(0.3)] }],
  ['skyrock_golem', '空岩ゴーレム', '浮遊する岩を飛ばしてくる。', 'artificial', 'golem', '#9098a8', ['rock', 'gravity'], ['water'], 'tank', 'territorial', [A.shot('rock', { attack_id: 'float_rock', power: 1.3 }), A.slam('rock')], [56, 62], { speed: 1.3, drops: [herbL(0.2)] }],
  ['rainbow_migrant', '虹翼の渡り鳥', '晴れた朝にだけ群島を渡っていく虹色の鳥。', 'beastfolk', 'bird', '#f0a0c0', ['light', 'wind'], ['dark'], 'fast', 'timid', [A.beam('light'), A.charge('wind')], [64, 64], { cls: 'rare', flee: 50, move: ['ground', 'fly'], drops: [herbL(0.8), dew(1)] }],
  ['thundercloud_roc', '雷雲の巨鳥', '雷雨の雲海に現れる巨大な鳥。', 'dragon', 'bird', '#5a5a80', ['thunder', 'wind'], ['earth'], 'ranged', 'aggressive', [A.beam('thunder', { attack_id: 'lightning' }), A.burst('thunder', st('paralysis', 0.3, 1500))], [65, 65], { cls: 'rare', move: ['ground', 'fly'], drops: [herbL(0.8), escape(0.4)] }],
  ['vol_tempest', 'ヴォル・テンペスト', '雲海の覇鳥。風圧で押し流し、雷雲を呼ぶ。', 'dragon', 'bird', '#7080c0', ['wind', 'thunder', 'light'], ['earth'], 'tank', 'territorial',
    [A.breath('wind', { attack_id: 'gale', power: 1.4 }), A.burst('thunder', { attack_id: 'thundercloud' }), A.charge('wind', { attack_id: 'sky_dive' })], [66, 66],
    boss({ move: ['ground', 'fly'], phases: phase(50, ['gale', 'thundercloud', 'sky_dive'], 'enemy_cloudwing_bird', '雷雲が渦を巻く'), drops: [herbL(0.8), reviveFull(0.08)] })],
], 'region_skyisles');

// ---------------------------------------------------------------- 2.13 白光の天蓋神殿（非常に高 / 光・聖・神）
const temple = build([
  ['halo_warden', '光輪の小守', '光輪から光弾を放つ。', 'angel', 'spirit', '#fff0c0', ['light', 'holy'], ['dark'], 'ranged', 'cautious', [A.shot('holy')], [60, 66], { drops: [dew(0.3)] }],
  ['canopy_gargoyle', '天蓋ガーゴイル', '石化の光線を放つ。', 'artificial', 'golem', '#c8c0b0', ['rock', 'holy'], ['dark'], 'tank', 'ambush', [A.beam('holy', { attack_id: 'petrify_ray', ...st('petrify', 0.25, 2000) })], [61, 67], { drops: [herbL(0.2)] }],
  ['holy_lancer', '聖晶騎兵', '聖晶の槍で突進する。', 'angel', 'humanoid', '#e0e8ff', ['holy', 'crystal'], ['dark'], 'fast', 'aggressive', [A.charge('holy', { attack_id: 'lance', power: 1.5 })], [62, 68], { drops: [herbS(0.3)] }],
  ['prayer_jelly', '祈祷クラゲ', '祈りで仲間の傷を癒やす。', 'angel', 'spirit', '#f0f0ff', ['holy', 'blessing'], ['dark'], 'support', 'timid', [A.burst('blessing', { attack_id: 'prayer', power: 0.8 })], [62, 69], { flee: 40, drops: [dew(0.35)] }],
  ['silver_hound', '白銀の番犬', 'スキルの気配に反応して飛びかかる。', 'angel', 'beast', '#d0d8e0', ['holy', 'metal'], ['dark'], 'fast', 'aggressive', [A.bump('holy', { attack_id: 'bite', power: 1.4 }), A.charge('metal')], [64, 70], { drops: [herbS(0.3)] }],
  ['onewing_guardian', '片翼の守護者', '左右で異なる攻撃を繰り出す片翼の守護者。', 'angel', 'humanoid', '#f0e0a0', ['holy', 'divine'], ['dark'], 'tank', 'territorial', [A.breath('holy', { attack_id: 'left_wing' }), A.charge('divine', { attack_id: 'right_wing' })], [73, 73], { cls: 'rare', drops: [herbL(0.8), escape(0.4)] }],
  ['silent_angel', '無音の天使像', '傷ひとつ負わずに祭壇へ辿り着いた者の前に現れる天使像。', 'angel', 'golem', '#ffffff', ['divine', 'light'], ['dark'], 'ranged', 'cautious', [A.beam('divine'), A.burst('light')], [74, 74], { cls: 'rare', drops: [herbL(0.8), dew(1)] }],
  ['seraphim_zero', 'セラフィム・ゼロ', '審判者。光の分身を生み、属性を反転させる。', 'angel', 'crown', '#fff8e0', ['light', 'holy', 'divine'], ['dark'], 'tank', 'territorial',
    [A.beam('divine', { attack_id: 'judgement' }), A.burst('holy', { attack_id: 'halo_burst' }), A.charge('light', { attack_id: 'light_step' })], [76, 76],
    boss({ phases: phase(50, ['judgement', 'halo_burst', 'light_step'], 'enemy_halo_warden', '光の分身が現れた'), drops: [herbL(0.8), reviveFull(0.1)] })],
], 'region_temple');

// ---------------------------------------------------------------- 2.14 底なしの異界（極めて高 / 闇・虚無・混沌）
const abyss = build([
  ['inverse_beast', '反転獣', '逆方向に動いて見える奇妙な獣。', 'demon', 'beast', '#402060', ['chaos', 'dark'], ['light'], 'fast', 'aggressive', [A.charge('chaos')], [70, 76], { drops: [herbS(0.3)] }],
  ['hollow_tentacle', '虚ろな触手', '床の裂け目から伸びる触手。', 'demon', 'plant', '#30204a', ['void', 'dark'], ['light'], 'ambush', 'ambush', [A.beam('void', { attack_id: 'rift_lash' })], [71, 77], { speed: 1, drops: [dew(0.3)] }],
  ['black_crystal_float', '黒晶浮遊体', '小さな黒い弾を撒く。', 'demon', 'cell', '#1a1020', ['void', 'crystal'], ['light'], 'ranged', 'cautious', [A.shot('void', { attack_id: 'pellet' })], [72, 78], { move: ['ground', 'fly'], drops: [dew(0.3)] }],
  ['otherworld_walker', '異界の歩行者', '短い距離を転移しながら迫る。', 'demon', 'humanoid', '#5a3a7a', ['space', 'chaos'], ['light'], 'fast', 'aggressive', [A.charge('space', { attack_id: 'blink' }), A.bump('chaos')], [73, 79], { drops: [herbL(0.2)] }],
  ['blank_slime', '空白スライム', '属性への耐性が次々に変わる。', 'slime', 'slime', '#d0d0d8', ['void'], ['light'], 'tank', 'wander', [A.bump('void', { power: 1.4 })], [74, 80], { group: true, drops: [herbS(0.3)] }],
  ['nameless_observer', '名称を持たない観測者', 'ずっと何かを見ている。条件が揃うと動き出す。', 'demon', 'cell', '#8080a0', ['void', 'space'], ['light'], 'ranged', 'timid', [A.beam('space'), A.burst('void')], [83, 83], { cls: 'rare', flee: 50, drops: [herbL(0.8), dew(1)] }],
  ['void_eater', '虚無喰らい', '特定の区画に潜む、虚無を喰らう魔物。', 'demon', 'beast', '#100818', ['void', 'chaos'], ['light'], 'tank', 'territorial', [A.slam('void', { power: 1.7 }), A.breath('chaos')], [84, 84], { cls: 'rare', drops: [herbL(0.8), escape(0.4)] }],
  ['nox_abyssal', 'ノクス・アビサル', '門番。空間の入口と出口を入れ替えて惑わせる。', 'demon', 'crown', '#20103a', ['dark', 'void', 'chaos'], ['light'], 'tank', 'territorial',
    [A.beam('void', { attack_id: 'void_ray' }), A.burst('space', { attack_id: 'gate_swap' }), A.charge('chaos', { attack_id: 'chaos_rush' })], [86, 86],
    boss({ phases: phase(50, ['void_ray', 'gate_swap', 'chaos_rush'], 'enemy_black_crystal_float', '空間が裏返った'), drops: [herbL(0.8), reviveFull(0.1)] })],
], 'region_abyss');

// ---------------------------------------------------------------- 2.15 時の狭間（極めて高 / 時間・空間・運命）
const timerift = build([
  ['remnant_shadow', '残時の影', '少し前の自分の位置をなぞって動く。', 'yokai', 'humanoid', '#6a6a8a', ['time', 'dark'], ['light'], 'ambush', 'wander', [A.charge('time')], [74, 80], { drops: [dew(0.3)] }],
  ['rewind_lizard', '逆行トカゲ', '攻撃した後、元の位置へ戻る。', 'aquatic', 'serpent', '#7a9a8a', ['time'], ['chaos'], 'fast', 'aggressive', [A.bump('time', { power: 1.5 })], [75, 81], { drops: [herbS(0.3)] }],
  ['clockshell_bug', '時計殻虫', '技の再使用を遅らせる歯車の殻。', 'artificial', 'insect', '#b0a070', ['time', 'metal'], ['chaos'], 'tank', 'territorial', [A.burst('time', { attack_id: 'tick', power: 0.9, ...st('silence', 0.35) })], [76, 82], { drops: [herbS(0.3)] }],
  ['time_eater_bird', '時喰い鳥', '時間を喰らって高速で飛び回る。', 'beastfolk', 'bird', '#a0a0c0', ['time', 'wind'], ['chaos'], 'fast', 'aggressive', [A.charge('time', { attack_id: 'dash' })], [77, 83], { move: ['ground', 'fly'], drops: [dew(0.3)] }],
  ['seer_warden', '未来視の番人', '攻撃する場所を先に示してから撃つ。', 'artificial', 'golem', '#c0c0e0', ['time', 'fate'], ['chaos'], 'ranged', 'cautious', [A.beam('fate', { attack_id: 'foresight', windup_ms: 1500 })], [78, 84], { drops: [herbL(0.2)] }],
  ['twin_existence', '二重存在', '異なる時間の層に同時に現れる存在。', 'yokai', 'humanoid', '#9090b0', ['time', 'space'], ['chaos'], 'ranged', 'wander', [A.beam('space'), A.charge('time')], [87, 87], { cls: 'rare', drops: [herbL(0.8), dew(1)] }],
  ['lost_second', '失われた一秒', '時間の切り替えを続けて成功させた者の前に現れる。', 'yokai', 'spirit', '#e0e0ff', ['time', 'fate'], ['chaos'], 'fast', 'timid', [A.burst('time', st('paralysis', 0.3, 1500)), A.shot('fate')], [88, 88], { cls: 'rare', flee: 50, drops: [herbL(0.8), escape(0.4)] }],
  ['chrono_archive', 'クロノ・アーカイヴ', '管理者。時間の層を切り替え、別の層の仕掛けを組み合わせる。', 'artificial', 'crown', '#8080c0', ['time', 'space', 'fate'], ['chaos'], 'tank', 'territorial',
    [A.beam('time', { attack_id: 'phase_line' }), A.burst('fate', { attack_id: 'fate_ring' }), A.slam('space', { attack_id: 'collapse' })], [90, 90],
    boss({ phases: phase(50, ['phase_line', 'fate_ring', 'collapse'], 'enemy_remnant_shadow', '時間の層が切り替わった'), drops: [herbL(0.8), reviveFull(0.12)] })],
], 'region_timerift');

// ---------------------------------------------------------------- 2.16 未生の原野（超越 / 創造・虚無・永遠）
const unborn = build([
  ['unfinished', '未完成体', '形を次々と変え続ける。', 'yokai', 'blob', '#c0c0c0', ['creation', 'chaos'], ['void'], 'tank', 'wander', [A.slam('creation'), A.charge('chaos')], [85, 90], { drops: [herbS(0.3)] }],
  ['blank_beast', '白紙の獣', '短い間だけ耐性が変わる。', 'beastfolk', 'beast', '#f0f0f0', ['creation'], ['void'], 'fast', 'aggressive', [A.charge('creation', { power: 1.5 })], [86, 91], { drops: [herbS(0.3)] }],
  ['forming_core', '形成核', '小さな敵を生み出す核。', 'artificial', 'cell', '#a0f0c0', ['creation', 'life'], ['void'], 'support', 'timid', [A.burst('creation', { attack_id: 'form', power: 0.9 })], [87, 92], { flee: 30, drops: [dew(0.35)] }],
  ['vanishing_fish', '消失魚', '姿は見えないが、粒子で位置が分かる。', 'aquatic', 'fish', '#e0e8f0', ['void', 'water'], ['creation'], 'ambush', 'ambush', [A.charge('void', { attack_id: 'phase_bite' })], [88, 93], { drops: [herbL(0.2)] }],
  ['primal_keeper', '原初の守り手', '相手の属性に反応して攻撃を変える。', 'angel', 'golem', '#d0c8a0', ['eternity', 'creation'], ['void'], 'tank', 'territorial', [A.slam('eternity'), A.beam('creation')], [89, 95], { drops: [herbL(0.2)] }],
  ['unrecorded', '未記載の存在', 'どの記録にも載っていない存在。', 'yokai', 'spirit', '#ffffff', ['creation', 'void'], ['eternity'], 'ranged', 'timid', [A.beam('void'), A.burst('creation')], [97, 97], { cls: 'rare', flee: 50, drops: [herbL(0.8), dew(1)] }],
  ['genesis_twins', '創成の双子', '片方を倒すともう片方の行動が変わる。', 'yokai', 'humanoid', '#f0d0a0', ['creation', 'eternity'], ['void'], 'ranged', 'aggressive', [A.beam('creation'), A.charge('eternity')], [98, 98], { cls: 'rare', group: true, drops: [herbL(0.8), escape(0.4)] }],
  ['archi_genesis', 'アーキ・ジェネシス', '原初体。創造・変化・消去の三段階で戦う。', 'yokai', 'crown', '#f8f8f0', ['creation', 'void', 'eternity'], ['chaos'], 'tank', 'territorial',
    [A.burst('creation', { attack_id: 'create' }), A.beam('chaos', { attack_id: 'mutate' }), A.slam('void', { attack_id: 'erase' })], [100, 100],
    boss({ phases: [
      { hp_below_percent: 66, attack_ids: ['create', 'mutate'], speed_multiplier: 1.2, summon: { enemy_id: 'enemy_forming_core', count: 2 }, announce: '世界が書き換わっていく' },
      { hp_below_percent: 33, attack_ids: ['mutate', 'erase'], speed_multiplier: 1.4, summon: { enemy_id: 'enemy_unfinished', count: 2 }, announce: 'すべてが消去されようとしている' },
    ], drops: [herbL(0.8), reviveFull(0.15)] })],
], 'region_unborn');

// ---------------------------------------------------------------- unique dungeon bosses (§3)
const admiral = build([
  ['blacktide_admiral', '黒潮の提督', '沈没船団を率いた提督の亡霊。号令で砲撃を浴びせる。', 'undead', 'humanoid', '#2a3a5a', ['water', 'dark', 'death'], ['light'], 'tank', 'territorial',
    [A.burst('water', { attack_id: 'cannon' }), A.charge('dark', { attack_id: 'boarding' }), A.beam('death', { attack_id: 'broadside' })], [40, 40],
    { cls: 'dungeon_boss', speed: 1.8, pursuit: 20, phases: phase(50, ['cannon', 'boarding', 'broadside'], 'enemy_reef_crab', '提督が号令をかけた'), drops: [herbL(0.8), dive(0.5), reviveFull(0.05)] }],
], 'region_coast');
const thunderKing = build([
  ['thunderwing_king', '雷翼の王', '雷鳴の縦穴の主。雷を翼にまとって急降下する。', 'dragon', 'bird', '#f0e060', ['thunder', 'wind', 'rock'], ['earth'], 'tank', 'territorial',
    [A.charge('thunder', { attack_id: 'thunder_dive', power: 1.6 }), A.burst('thunder', { attack_id: 'storm_call', ...st('paralysis', 0.3, 1500) }), A.beam('wind', { attack_id: 'gale_line' })], [44, 44],
    { cls: 'dungeon_boss', speed: 2, pursuit: 20, move: ['ground', 'fly'], phases: phase(50, ['thunder_dive', 'storm_call', 'gale_line'], 'enemy_thunder_eagle', '雷鳴が縦穴に響き渡る'), drops: [herbL(0.8), reviveFull(0.05)] }],
], 'region_cliff');

// ---------------------------------------------------------------- regions
const ent = (id, x, y) => ({ id, x, y });
const req = (o) => ({ requires: o });
const hidden = (rid, pid) => `hidden:${rid}:${pid}`;
const spawn = (normals, rares) => [...normals.map(([id, max]) => ({ enemy_id: `enemy_${id}`, max })), ...rares.map(([id, o]) => ({ enemy_id: `enemy_${id}`, max: 1, ...o }))];
const gim = (id, label, rects, from_tile, to_tile, period_sec, active_sec, warn_sec, texts, o = {}) => ({ id, label, rects, from_tile, to_tile, period_sec, active_sec, warn_sec, warn_text: texts[0], start_text: texts[1], end_text: texts[2], ...o });

export const PHASE2_REGIONS = [
  region('region_deepsea', { name: '蒼暗の深海', tile_set_id: 'deepsea', bgm_id: 'bgm_deepsea', width: 96, height: 88, seed: 5101, generator: gen('cave', 0.22, 0.06, 0.04),
    weather_profile: [W('clear', 1)],
    entrances: [ent('from_coast', 48, 3)], exits: [link('to_coast', 48, 1, 'region_coast', 'from_deepsea')],
    bases: [{ id: 'base_deepsea', x: 48, y: 8, radius: 3 }],
    spawn_rules: spawn([['deep_starfish', 5], ['glow_squid', 4], ['armored_eel', 4], ['wreck_hermit', 4], ['trench_hunter', 3]], [['starlight_jelly', { periods: ['night', 'evening'] }], ['blacktide_eel', { weather: ['rain', 'heavy_rain', 'thunderstorm'] }]]),
    boss_points: [{ id: 'abyss_levia', x: 48, y: 74, enemy_id: 'enemy_abyss_levia' }],
    treasure_points: [{ id: 'dst1', x: 14, y: 60, items: [{ item_id: 'item_herb_large', qty: 2 }, { item_id: 'item_dive_bubble', qty: 2 }] }],
    hidden_points: [{ id: 'dsh1', x: 82, y: 40, reveal_radius: 2, label: '沈没船の記録箱', items: [{ item_id: 'item_dew', qty: 3 }] }],
    dungeon_entrances: [{ id: 'trench_gate', x: 70, y: 80, dungeon_id: 'dungeon_trench_pit', ...req({ traits_any: ['swim'], hint: '海溝の底へ潜るには、水中を進む能力か潜水の泡の効果が必要です' }) }] }),
  region('region_snowfield', { name: '白息の雪原', tile_set_id: 'snow', bgm_id: 'bgm_snow', width: 104, height: 80, seed: 5201, generator: gen('field', 0.1, 0.14, 0.06),
    weather_profile: [W('snow', 4), W('clear', 3), W('cloudy', 2), W('blizzard', 2)],
    entrances: [ent('from_cliff', 52, 76), ent('from_permafrost', 100, 30), ent('from_crack', 20, 3)],
    exits: [link('to_cliff', 52, 78, 'region_cliff', 'from_snowfield'),
      { ...link('to_permafrost', 102, 30, 'region_permafrost', 'from_snowfield'), ...req({ traits_any: ['wall_pass', 'obstacle_pass', 'burrow', 'fly'], alternatives: [{ claimed_all: [hidden('region_snowfield', 'sfh1')] }], hint: '分厚い氷壁が道をふさいでいる。壁を越える能力があれば進めそうだ。別の裂け目を探すこともできる' }) },
      { ...link('to_permafrost_crack', 20, 1, 'region_permafrost', 'from_crack'), ...req({ claimed_all: [hidden('region_snowfield', 'sfh1')], hint: '雪に覆われていて先が見えない。近くに何か手がかりがあるかもしれない' }) }],
    bases: [{ id: 'base_snowfield', x: 52, y: 71, radius: 3 }],
    spawn_rules: spawn([['snowball_slime', 6], ['icefang_fox', 4], ['whitefur_mammoth', 3], ['snowwing_owl', 4], ['frost_golem', 3]], [['blizzard_wolf', { periods: ['night'], weather: ['blizzard'] }], ['eternal_mammoth', {}]]),
    boss_points: [{ id: 'frost_magna', x: 70, y: 16, enemy_id: 'enemy_frost_magna' }],
    treasure_points: [{ id: 'sft1', x: 12, y: 50, items: [{ item_id: 'item_herb_large', qty: 2 }] }],
    hidden_points: [{ id: 'sfh1', x: 24, y: 8, reveal_radius: 2.5, label: '雪原の裂け目', items: [{ item_id: 'item_dew', qty: 2 }] }],
    gimmicks: [gim('frozen_lake', '凍結湖', [{ x: 40, y: 34, w: 24, h: 14 }], 'water', 'floor', 240, 150, 8, ['湖の氷がきしみ始めた', '湖が凍りつき、上を歩けるようになった', '湖の氷が溶けた'])] }),
  region('region_permafrost', { name: '永久凍結層', tile_set_id: 'permafrost', bgm_id: 'bgm_permafrost', width: 96, height: 96, seed: 5301, generator: gen('cave', 0.3, 0.06, 0.02),
    weather_profile: [W('clear', 1)],
    entrances: [ent('from_snowfield', 3, 48), ent('from_crack', 48, 3)],
    exits: [link('to_snowfield', 1, 48, 'region_snowfield', 'from_permafrost'), link('to_snowfield_crack', 48, 1, 'region_snowfield', 'from_crack')],
    bases: [{ id: 'base_permafrost', x: 8, y: 48, radius: 3 }],
    spawn_rules: spawn([['ice_crystal_bug', 5], ['ancient_ice_lizard', 4], ['iceshell_crab', 4], ['frozen_giant', 2], ['frostmist_spirit', 4]], [['timestop_crystal_bug', {}], ['ancient_ice_beast', {}]]),
    boss_points: [{ id: 'glacia_orm', x: 70, y: 80, enemy_id: 'enemy_glacia_orm' }],
    treasure_points: [{ id: 'pft1', x: 86, y: 14, items: [{ item_id: 'item_herb_large', qty: 3 }] }],
    hidden_points: [{ id: 'pfh1', x: 30, y: 86, reveal_radius: 2, label: '時の止まった氷柱', items: [{ item_id: 'item_dew', qty: 3 }] }],
    dungeon_entrances: [{ id: 'lab_gate', x: 86, y: 60, dungeon_id: 'dungeon_frozen_lab', ...req({ traits_any: ['wall_pass', 'obstacle_pass', 'burrow'], alternatives: [{ claimed_all: [hidden('region_permafrost', 'pfh1')] }], hint: '古代観測施設は氷壁に閉ざされている。壁を越える能力か、氷の奥の手がかりがあれば進めそうだ' }) }],
    gimmicks: [gim('ice_shift', '氷壁の成長', [{ x: 40, y: 40, w: 16, h: 3 }, { x: 40, y: 56, w: 16, h: 3 }], 'floor', 'wall', 180, 60, 6, ['氷がきしむ音が響く', '氷壁がせり上がり、通路が分断された', '氷壁が崩れ落ちた'])] }),
  region('region_volcano', { name: '紅蓮の火口群', tile_set_id: 'volcano', bgm_id: 'bgm_volcano', width: 104, height: 88, seed: 5401, generator: gen('field', 0.16, 0, 0.02, 0.1),
    weather_profile: [W('clear', 3), W('cloudy', 3)],
    entrances: [ent('from_cliff', 3, 44)], exits: [link('to_cliff', 1, 44, 'region_cliff', 'from_volcano')],
    bases: [{ id: 'base_volcano', x: 8, y: 44, radius: 3 }],
    spawn_rules: spawn([['volcano_lizard', 5], ['ashwing_bat', 5], ['lava_slime', 5], ['blackiron_scorpion', 3], ['crater_golem', 3]], [['blueflame_lizard', {}], ['forge_beast', { periods: ['day', 'evening'] }]]),
    boss_points: [{ id: 'ignis_drake', x: 86, y: 44, enemy_id: 'enemy_ignis_drake' }],
    treasure_points: [{ id: 'vot1', x: 50, y: 80, items: [{ item_id: 'item_herb_large', qty: 3 }] }],
    hidden_points: [{ id: 'voh1', x: 60, y: 10, reveal_radius: 2.5, label: '噴気孔の奥', items: [{ item_id: 'item_escape', qty: 1 }] }],
    dungeon_entrances: [{ id: 'gut_gate', x: 66, y: 12, dungeon_id: 'dungeon_crater_gut', ...req({ claimed_all: [hidden('region_volcano', 'voh1')], hint: '噴気孔の奥に亀裂があるようだが、まだ近づけない' }) }],
    terrain_damage: { lava: 6 },
    gimmicks: [gim('lava_wave', '溶岩波', [{ x: 30, y: 30, w: 10, h: 28 }, { x: 60, y: 20, w: 8, h: 40 }], 'floor', 'lava', 90, 20, 6, ['地面が赤く光り始めた。溶岩が来る', '溶岩が流れ込んできた', '溶岩が冷えて固まった'])] }),
  region('region_ruins', { name: '忘却された機構都市', tile_set_id: 'ruins', bgm_id: 'bgm_ruins', width: 104, height: 96, seed: 5501, generator: gen('cave', 0.26, 0.02, 0),
    weather_profile: [W('clear', 3), W('cloudy', 2), W('fog', 1)],
    entrances: [ent('from_desert', 3, 48), ent('from_cavern', 52, 3), ent('from_necropolis', 100, 70), ent('from_timerift', 52, 92)],
    exits: [link('to_desert', 1, 48, 'region_desert', 'from_ruins'), link('to_cavern', 52, 1, 'region_cavern', 'from_ruins'),
      { ...link('to_necropolis', 102, 70, 'region_necropolis', 'from_ruins'), ...req({ periods: ['night'], hint: '外縁に墓標の列が続いている。夜になると道が見えるかもしれない' }) },
      { ...link('to_timerift', 52, 94, 'region_timerift', 'from_ruins'), ...req({ claimed_count: { keys: [hidden('region_permafrost', 'pfh1'), hidden('region_ruins', 'ruh1'), hidden('region_abyss', 'abh1')], n: 2 }, hint: '時空装置は沈黙している。各地の時間の痕跡を集めれば反応しそうだ' }) }],
    bases: [{ id: 'base_ruins', x: 8, y: 48, radius: 3 }],
    spawn_rules: spawn([['guard_orb', 5], ['old_infantry', 4], ['sky_drone', 4], ['ruin_parasite', 3], ['sentinel_statue', 3]], [['copper_executor', {}], ['silent_observer', {}]]),
    boss_points: [{ id: 'archive_guardian', x: 80, y: 30, enemy_id: 'enemy_archive_guardian' }],
    treasure_points: [{ id: 'rut1', x: 20, y: 86, items: [{ item_id: 'item_herb_large', qty: 3 }] }],
    hidden_points: [{ id: 'ruh1', x: 90, y: 88, reveal_radius: 2, label: '止まった時計塔の記録', items: [{ item_id: 'item_dew', qty: 3 }] }],
    dungeon_entrances: [{ id: 'tower_gate', x: 76, y: 50, dungeon_id: 'dungeon_core_tower' }],
    gimmicks: [
      gim('gate_a', '隔壁A', [{ x: 30, y: 20, w: 3, h: 20 }], 'floor', 'wall', 120, 60, 5, ['隔壁の作動音が聞こえる', '隔壁が切り替わった', '隔壁が切り替わった']),
      gim('gate_b', '隔壁B', [{ x: 60, y: 56, w: 3, h: 20 }], 'floor', 'wall', 120, 60, 5, ['隔壁の作動音が聞こえる', '隔壁が切り替わった', '隔壁が切り替わった'], { invert: true }),
    ] }),
  region('region_necropolis', { name: '灰燼の霊墓', tile_set_id: 'necropolis', bgm_id: 'bgm_necropolis', width: 96, height: 96, seed: 5601, generator: gen('field', 0.2, 0.04, 0.08),
    weather_profile: [W('fog', 4), W('cloudy', 3), W('clear', 1)],
    entrances: [ent('from_ruins', 3, 48), ent('from_abyss', 92, 92)],
    exits: [link('to_ruins', 1, 48, 'region_ruins', 'from_necropolis'), link('to_abyss', 94, 92, 'region_abyss', 'from_necropolis')],
    bases: [{ id: 'base_necropolis', x: 8, y: 48, radius: 3 }],
    spawn_rules: spawn([['wisp', 6], ['grave_skeleton', 4], ['shadow_hound', 4], ['curse_moth', 4], ['spirit_armor', 3]], [['nameless_mourner', {}], ['blueflame_keeper', { periods: ['night'], weather: ['fog'] }]]),
    boss_points: [{ id: 'necro_regalia', x: 60, y: 20, enemy_id: 'enemy_necro_regalia' }],
    treasure_points: [{ id: 'nct1', x: 20, y: 84, items: [{ item_id: 'item_herb_large', qty: 3 }] }],
    hidden_points: [{ id: 'nch1', x: 44, y: 70, reveal_radius: 2, label: '石棺の列', items: [{ item_id: 'item_escape', qty: 1 }] }],
    dungeon_entrances: [{ id: 'ossuary_gate', x: 40, y: 74, dungeon_id: 'dungeon_soulfire_ossuary', ...req({ periods: ['night'], hint: '石棺の列の奥に扉があるが、今は開かない' }) }] }),
  region('region_skyisles', { name: '天翔ける浮遊群島', tile_set_id: 'sky', bgm_id: 'bgm_sky', width: 104, height: 96, seed: 5701, generator: gen('field', 0.06, 0.3, 0.04),
    weather_profile: [W('clear', 4), W('cloudy', 3), W('thunderstorm', 2)],
    entrances: [ent('from_cliff', 52, 92), ent('from_temple', 52, 3)],
    exits: [link('to_cliff', 52, 94, 'region_cliff', 'from_skyisles'),
      { ...link('to_temple', 52, 1, 'region_temple', 'from_skyisles'), ...req({ claimed_count: { keys: ['sah1', 'sah2', 'sah3', 'sah4'].map((x) => hidden('region_skyisles', x)), n: 3 }, hint: '光の道は閉じている。群島の祭壇の反応を記録すれば開きそうだ' }) }],
    bases: [{ id: 'base_skyisles', x: 52, y: 87, radius: 3 }],
    spawn_rules: spawn([['cloudwing_bird', 5], ['float_jelly', 4], ['windshell_turtle', 3], ['thundertail_lizard', 4], ['skyrock_golem', 3]], [['rainbow_migrant', { periods: ['morning'], weather: ['clear'] }], ['thundercloud_roc', { weather: ['thunderstorm'] }]]),
    boss_points: [{ id: 'vol_tempest', x: 52, y: 40, enemy_id: 'enemy_vol_tempest' }],
    treasure_points: [{ id: 'sit1', x: 90, y: 80, items: [{ item_id: 'item_herb_large', qty: 3 }] }],
    hidden_points: [
      { id: 'sah1', x: 12, y: 20, reveal_radius: 2.5, label: '東風の祭壇', items: [{ item_id: 'item_dew', qty: 1 }] },
      { id: 'sah2', x: 92, y: 20, reveal_radius: 2.5, label: '西風の祭壇', items: [{ item_id: 'item_dew', qty: 1 }] },
      { id: 'sah3', x: 12, y: 70, reveal_radius: 2.5, label: '雷の祭壇', items: [{ item_id: 'item_dew', qty: 1 }] },
      { id: 'sah4', x: 92, y: 70, reveal_radius: 2.5, label: '光の祭壇', items: [{ item_id: 'item_dew', qty: 1 }] }],
    dungeon_entrances: [{ id: 'windring_gate', x: 30, y: 50, dungeon_id: 'dungeon_wind_ring' }],
    gimmicks: [gim('cloud_bridge', '雲の橋', [{ x: 20, y: 44, w: 64, h: 4 }], 'water', 'floor', 180, 120, 8, ['雲が集まり始めた', '雲の橋がかかった', '雲の橋が散った'])] }),
  region('region_temple', { name: '白光の天蓋神殿', tile_set_id: 'temple', bgm_id: 'bgm_temple', width: 96, height: 96, seed: 5801, generator: gen('cave', 0.24, 0.04, 0),
    weather_profile: [W('clear', 1)],
    entrances: [ent('from_skyisles', 48, 92), ent('from_abyss', 3, 48)],
    exits: [link('to_skyisles', 48, 94, 'region_skyisles', 'from_temple'), link('to_abyss', 1, 48, 'region_abyss', 'from_temple')],
    bases: [{ id: 'base_temple', x: 48, y: 87, radius: 3 }],
    spawn_rules: spawn([['halo_warden', 5], ['canopy_gargoyle', 3], ['holy_lancer', 4], ['prayer_jelly', 3], ['silver_hound', 4]], [['onewing_guardian', {}], ['silent_angel', {}]]),
    boss_points: [{ id: 'seraphim_zero', x: 48, y: 16, enemy_id: 'enemy_seraphim_zero' }],
    treasure_points: [{ id: 'tpt1', x: 84, y: 30, items: [{ item_id: 'item_herb_large', qty: 3 }, { item_id: 'item_escape', qty: 1 }] }],
    hidden_points: [{ id: 'tph1', x: 12, y: 12, reveal_radius: 2, label: '創造の光痕', items: [{ item_id: 'item_dew', qty: 3 }] }],
    dungeon_entrances: [{ id: 'trial_gate', x: 70, y: 60, dungeon_id: 'dungeon_seven_trials' }],
    gimmicks: [
      gim('light_a', '光回廊A', [{ x: 30, y: 30, w: 36, h: 3 }], 'floor', 'wall', 150, 75, 6, ['光の回廊が揺らいでいる', '光の回廊が組み替わった', '光の回廊が組み替わった']),
      gim('light_b', '光回廊B', [{ x: 30, y: 64, w: 36, h: 3 }], 'floor', 'wall', 150, 75, 6, ['光の回廊が揺らいでいる', '光の回廊が組み替わった', '光の回廊が組み替わった'], { invert: true }),
    ] }),
  region('region_abyss', { name: '底なしの異界', tile_set_id: 'abyss', bgm_id: 'bgm_abyss', width: 96, height: 96, seed: 5901, generator: gen('field', 0.12, 0.26, 0),
    weather_profile: [W('fog', 1)],
    entrances: [ent('from_necropolis', 3, 3), ent('from_temple', 92, 48)],
    exits: [link('to_necropolis', 1, 3, 'region_necropolis', 'from_abyss'), link('to_temple', 94, 48, 'region_temple', 'from_abyss')],
    bases: [{ id: 'base_abyss', x: 8, y: 8, radius: 3 }],
    spawn_rules: spawn([['inverse_beast', 4], ['hollow_tentacle', 4], ['black_crystal_float', 5], ['otherworld_walker', 3], ['blank_slime', 4]], [['nameless_observer', {}], ['void_eater', {}]]),
    boss_points: [{ id: 'nox_abyssal', x: 48, y: 80, enemy_id: 'enemy_nox_abyssal' }],
    treasure_points: [{ id: 'abt1', x: 84, y: 84, items: [{ item_id: 'item_herb_large', qty: 3 }] }],
    hidden_points: [
      { id: 'abh1', x: 14, y: 70, reveal_radius: 2, label: '逆流する時間の痕跡', items: [{ item_id: 'item_dew', qty: 3 }] },
      { id: 'abh2', x: 70, y: 14, reveal_radius: 2, label: '虚無に咲く創造痕', items: [{ item_id: 'item_dew', qty: 3 }] },
      { id: 'abh3', x: 40, y: 40, reveal_radius: 2, label: '空間の裂け目', items: [{ item_id: 'item_escape', qty: 1 }] }],
    dungeon_entrances: [{ id: 'void_gate', x: 30, y: 60, dungeon_id: 'dungeon_void_maze', ...req({ claimed_count: { keys: [hidden('region_abyss', 'abh1'), hidden('region_abyss', 'abh3')], n: 2 }, hint: '空間がねじれていて入れない。空間の裂け目を二つ見つければ道が開きそうだ' }) }],
    gimmicks: [
      gim('space_a', '空間反転A', [{ x: 20, y: 24, w: 3, h: 48 }], 'floor', 'deep_water', 160, 80, 6, ['空間がゆがみ始めた', '空間が裏返り、道が入れ替わった', '空間が裏返り、道が入れ替わった']),
      gim('space_b', '空間反転B', [{ x: 72, y: 24, w: 3, h: 48 }], 'floor', 'deep_water', 160, 80, 6, ['空間がゆがみ始めた', '空間が裏返り、道が入れ替わった', '空間が裏返り、道が入れ替わった'], { invert: true }),
    ] }),
  region('region_timerift', { name: '時の狭間', tile_set_id: 'timerift', bgm_id: 'bgm_timerift', width: 96, height: 96, seed: 6001, generator: gen('cave', 0.24, 0.06, 0),
    weather_profile: [W('clear', 1)],
    entrances: [ent('from_ruins', 48, 3), ent('from_unborn', 48, 92)],
    exits: [link('to_ruins', 48, 1, 'region_ruins', 'from_timerift'),
      { ...link('to_unborn', 48, 94, 'region_unborn', 'from_timerift'), ...req({ claimed_count: { keys: [hidden('region_temple', 'tph1'), hidden('region_abyss', 'abh2'), hidden('region_timerift', 'trh1')], n: 2 }, hint: '先は形を持たない光に閉ざされている。各地の創造の痕跡が鍵になりそうだ' }) }],
    bases: [{ id: 'base_timerift', x: 48, y: 8, radius: 3 }],
    spawn_rules: spawn([['remnant_shadow', 4], ['rewind_lizard', 4], ['clockshell_bug', 4], ['time_eater_bird', 4], ['seer_warden', 3]], [['twin_existence', {}], ['lost_second', {}]]),
    boss_points: [{ id: 'chrono_archive', x: 48, y: 70, enemy_id: 'enemy_chrono_archive' }],
    treasure_points: [{ id: 'trt1', x: 14, y: 80, items: [{ item_id: 'item_herb_large', qty: 3 }] }],
    hidden_points: [{ id: 'trh1', x: 84, y: 50, reveal_radius: 2, label: '止まった滝の裏の創造痕', items: [{ item_id: 'item_dew', qty: 3 }] }],
    dungeon_entrances: [{ id: 'archive_gate', x: 76, y: 80, dungeon_id: 'dungeon_time_archive', ...req({ claimed_all: [hidden('region_permafrost', 'pfh1'), hidden('region_ruins', 'ruh1'), hidden('region_abyss', 'abh1')], hint: '記録庫の装置は眠っている。三つの地域の時間の痕跡が必要だ' }) }],
    gimmicks: [
      gim('phase_past', '過去相', [{ x: 24, y: 30, w: 48, h: 3 }], 'floor', 'wall', 120, 60, 5, ['時間の流れが揺らいでいる', '時間の層が切り替わった', '時間の層が切り替わった']),
      gim('phase_future', '未来相', [{ x: 24, y: 56, w: 48, h: 3 }], 'floor', 'wall', 120, 60, 5, ['時間の流れが揺らいでいる', '時間の層が切り替わった', '時間の層が切り替わった'], { invert: true }),
    ] }),
  region('region_unborn', { name: '未生の原野', tile_set_id: 'unborn', bgm_id: 'bgm_unborn', width: 96, height: 96, seed: 6101, generator: gen('field', 0.1, 0.08, 0.04),
    weather_profile: [W('clear', 1)],
    entrances: [ent('from_timerift', 48, 3)], exits: [link('to_timerift', 48, 1, 'region_timerift', 'from_unborn')],
    bases: [{ id: 'base_unborn', x: 48, y: 8, radius: 3 }],
    spawn_rules: spawn([['unfinished', 4], ['blank_beast', 4], ['forming_core', 3], ['vanishing_fish', 4], ['primal_keeper', 3]], [['unrecorded', {}], ['genesis_twins', {}]]),
    boss_points: [{ id: 'archi_genesis', x: 48, y: 80, enemy_id: 'enemy_archi_genesis' }],
    treasure_points: [{ id: 'unt1', x: 84, y: 84, items: [{ item_id: 'item_herb_large', qty: 3 }, { item_id: 'item_revive_full', qty: 1 }] }],
    hidden_points: [
      { id: 'unh1', x: 12, y: 40, reveal_radius: 2, label: '形成途中の輪郭', items: [{ item_id: 'item_dew', qty: 3 }] },
      { id: 'unh2', x: 84, y: 30, reveal_radius: 2, label: '色のない泉', items: [{ item_id: 'item_dew', qty: 3 }] },
      { id: 'unh3', x: 30, y: 70, reveal_radius: 2, label: '消えかけた足跡', items: [{ item_id: 'item_escape', qty: 1 }] }],
    dungeon_entrances: [{ id: 'genesis_gate', x: 70, y: 60, dungeon_id: 'dungeon_genesis_corridor', ...req({ claimed_all: ['unh1', 'unh2', 'unh3'].map((x) => hidden('region_unborn', x)), hint: '回廊は形を成していない。三系統の創造の痕跡を見つければ形になりそうだ' }) }],
    gimmicks: [gim('formation', '形成と消滅', [{ x: 30, y: 30, w: 12, h: 12 }, { x: 56, y: 50, w: 12, h: 12 }], 'floor', 'rock', 100, 50, 5, ['地面が形を変えようとしている', '構造物が形成された', '構造物が消滅した'])] }),
];

/** new links / dungeon entrances / gimmicks added to regions that already exist (base + phase 1) */
export const PHASE2_EXISTING = {
  grassland: {},
  region_coast: {
    entrances: [ent('from_deepsea', 52, 58)],
    exits: [{ ...link('to_deepsea', 52, 62, 'region_deepsea', 'from_coast'), ...req({ traits_any: ['swim'], claimed_all: [hidden('region_coast', 'ch1')], hint: '海底洞窟へ潜るには、海食洞の奥を調べたうえで、水中を進む能力か潜水の泡の効果が必要です' }) }],
    treasure_points: [{ id: 'ct2', x: 30, y: 12, items: [{ item_id: 'item_dive_bubble', qty: 3 }] }],
    dungeon_entrances: [{ id: 'wreck_gate', x: 80, y: 40, dungeon_id: 'dungeon_wreck_graveyard', ...req({ gimmick_active: 'low_tide', hint: '沈没船は海の中だ。潮が引けば入口が現れるかもしれない' }) }],
    gimmicks: [gim('low_tide', '干潮', [{ x: 70, y: 34, w: 24, h: 14 }], 'water', 'floor', 240, 90, 10, ['潮が引き始めた', '干潮になり、沈没船への道が現れた', '潮が満ちて道が沈んだ'])],
  },
  region_wetland: { dungeon_entrances: [{ id: 'sediment_gate', x: 66, y: 30, dungeon_id: 'dungeon_sediment_maze' }] },
  region_desert: {
    entrances: [ent('from_ruins', 108, 40)],
    exits: [{ ...link('to_ruins', 110, 40, 'region_ruins', 'from_desert'), ...req({ claimed_all: [hidden('region_desert', 'dh1')], hint: '砂に埋もれた建造物がある。手がかりを見つければ中へ入れそうだ' }) }],
    dungeon_entrances: [{ id: 'tomb_gate', x: 34, y: 62, dungeon_id: 'dungeon_sunken_tomb', ...req({ claimed_all: [hidden('region_desert', 'dh1')], hint: '砂に埋もれた王墓の入口だ。石柱を調べれば砂の除け方が分かりそうだ' }) }],
  },
  region_cliff: {
    entrances: [ent('from_snowfield', 30, 3), ent('from_volcano', 84, 70), ent('from_skyisles', 70, 3)],
    exits: [link('to_snowfield', 30, 1, 'region_snowfield', 'from_cliff'), link('to_volcano', 86, 70, 'region_volcano', 'from_cliff'), link('to_skyisles', 70, 1, 'region_skyisles', 'from_cliff')],
    dungeon_entrances: [{ id: 'shaft_gate', x: 20, y: 60, dungeon_id: 'dungeon_thunder_shaft', ...req({ weather: ['thunderstorm'], hint: '縦穴の入口は岩でふさがれている。雷が落ちれば開くかもしれない' }) }],
  },
  region_cavern: {
    entrances: [ent('from_ruins', 48, 92)],
    exits: [link('to_ruins', 48, 94, 'region_ruins', 'from_cavern')],
    dungeon_entrances: [{ id: 'crystal_gate', x: 70, y: 30, dungeon_id: 'dungeon_crystal_labyrinth', ...req({ claimed_all: [hidden('region_cavern', 'vh1')], hint: '結晶柱は反応しない。地下湖の結晶だまりを調べると何か分かりそうだ' }) }],
  },
};

// ---------------------------------------------------------------- dungeons (§3: fixed floor counts, no checkpoints, enemies/bosses respawn, one-time chests)
const dfloor = (n, seedBase, o) => ({ floor: n, width: 40, height: 32, seed: seedBase + n, generator: gen('cave', 0.28, 0.04, 0.04), randomize_each_entry: true, spawn_rules: [],
  boss_enemy_id: null, chests: [], first_clear_reward: [], special_exit: false, ...o });
function dungeon(id, name, region_id, tile_set_id, floorCount, seedBase, normals, midBoss, finalBoss, chestItems, firstClear) {
  const mid = Math.ceil(floorCount / 2);
  const floors = [];
  for (let n = 1; n <= floorCount; n++) {
    const kinds = [normals[(n - 1) % normals.length], normals[n % normals.length], normals[(n + 1) % normals.length]];
    const isFinal = n === floorCount, isMid = n === mid && !isFinal;
    floors.push(dfloor(n, seedBase, {
      spawn_rules: isFinal ? [] : kinds.map((k, i) => ({ enemy_id: `enemy_${k}`, max: i === 0 ? 2 + Math.ceil(n / 2) : 2 })),
      boss_enemy_id: isFinal ? `enemy_${finalBoss}` : isMid ? `enemy_${midBoss}` : null,
      randomize_each_entry: !(isFinal || isMid),
      generator: isFinal ? gen('open', 0, 0, 0) : gen('cave', 0.28, 0.04, 0.04),
      chests: !isFinal && n % 3 === 2 ? [{ id: `c${n}`, x: 20, y: 6, items: chestItems[((n / 3) | 0) % chestItems.length] }] : [],
      first_clear_reward: isFinal ? firstClear : [],
      special_exit: isFinal,
    }));
  }
  return { kind: 'dungeon', id, status: 'review', data: { dungeon_id: id, name, region_id, structure: 'random', floor_count: floorCount, tile_set_id, bgm_id: `bgm_${tile_set_id}_dungeon`, death_item_loss_percent: 20, floors } };
}
const I = (item_id, qty) => ({ item_id, qty });
const basicChests = [[I('item_herb_large', 2)], [I('item_dew', 3)], [I('item_escape', 1)], [I('item_herb_large', 3)]];
const hardClear = [I('item_herb_large', 3), I('item_revive_full', 1)];
const softClear = [I('item_herb_large', 3), I('item_escape', 1)];

export const PHASE2_DUNGEONS = [
  dungeon('dungeon_sediment_maze', '泥底の沈殿迷宮', 'region_wetland', 'wetland', 8, 7100, ['mud_slime', 'marsh_lizard', 'venom_nymph', 'marsh_beetle'], 'black_mud_lord', 'venom_mother', basicChests, softClear),
  dungeon('dungeon_sunken_tomb', '砂に沈む王墓', 'region_desert', 'desert', 10, 7200, ['sand_worm', 'sandrock_gecko', 'sandshell_scorpion', 'dust_golem'], 'storm_wanderer', 'dune_tyrant', basicChests, softClear),
  dungeon('dungeon_wreck_graveyard', '沈没船団の墓場', 'region_coast', 'coast', 7, 7300, ['reef_crab', 'wave_fish', 'tentacle_shell', 'wreck_hermit'], 'lapis_crab', 'blacktide_admiral', [[I('item_dive_bubble', 2)], ...basicChests], softClear),
  dungeon('dungeon_trench_pit', '海溝の底なし穴', 'region_deepsea', 'deepsea', 12, 7400, ['deep_starfish', 'glow_squid', 'armored_eel', 'trench_hunter'], 'blacktide_eel', 'abyss_levia', basicChests, hardClear),
  dungeon('dungeon_thunder_shaft', '雷鳴の縦穴', 'region_cliff', 'cliff', 9, 7500, ['howl_bat', 'rubble_lizard', 'thunder_eagle', 'horn_goat'], 'thunder_crown_eagle', 'thunderwing_king', basicChests, softClear),
  dungeon('dungeon_frozen_lab', '永久凍結研究区', 'region_permafrost', 'permafrost', 8, 7600, ['ice_crystal_bug', 'iceshell_crab', 'frostmist_spirit', 'ancient_ice_lizard'], 'timestop_crystal_bug', 'glacia_orm', basicChests, hardClear),
  dungeon('dungeon_crater_gut', '火口の内臓洞', 'region_volcano', 'volcano', 10, 7700, ['volcano_lizard', 'lava_slime', 'blackiron_scorpion', 'crater_golem'], 'blueflame_lizard', 'ignis_drake', basicChests, hardClear),
  dungeon('dungeon_crystal_labyrinth', '地脈結晶迷宮', 'region_cavern', 'cavern', 11, 7800, ['crystal_bat', 'rockshell_centipede', 'leyline_slime', 'cave_millipede'], 'rainbow_crystal_bug', 'terra_core', basicChests, softClear),
  dungeon('dungeon_core_tower', '古代機構の中枢塔', 'region_ruins', 'ruins', 12, 7900, ['guard_orb', 'old_infantry', 'sky_drone', 'sentinel_statue'], 'copper_executor', 'archive_guardian', basicChests, hardClear),
  dungeon('dungeon_soulfire_ossuary', '魂火の納骨回廊', 'region_necropolis', 'necropolis', 9, 8000, ['wisp', 'grave_skeleton', 'shadow_hound', 'spirit_armor'], 'nameless_mourner', 'necro_regalia', basicChests, hardClear),
  dungeon('dungeon_wind_ring', '雲上の風環回廊', 'region_skyisles', 'sky', 7, 8100, ['cloudwing_bird', 'float_jelly', 'thundertail_lizard', 'skyrock_golem'], 'thundercloud_roc', 'vol_tempest', basicChests, hardClear),
  dungeon('dungeon_seven_trials', '神殿の七つの試座', 'region_temple', 'temple', 7, 8200, ['halo_warden', 'holy_lancer', 'prayer_jelly', 'silver_hound'], 'onewing_guardian', 'seraphim_zero', basicChests, hardClear),
  dungeon('dungeon_void_maze', '虚無の反転迷宮', 'region_abyss', 'abyss', 10, 8300, ['inverse_beast', 'black_crystal_float', 'otherworld_walker', 'blank_slime'], 'void_eater', 'nox_abyssal', basicChests, hardClear),
  dungeon('dungeon_time_archive', '時間断層の記録庫', 'region_timerift', 'timerift', 8, 8400, ['remnant_shadow', 'rewind_lizard', 'clockshell_bug', 'seer_warden'], 'twin_existence', 'chrono_archive', basicChests, hardClear),
  dungeon('dungeon_genesis_corridor', '未生の創造回廊', 'region_unborn', 'unborn', 6, 8500, ['unfinished', 'blank_beast', 'forming_core', 'primal_keeper'], 'genesis_twins', 'archi_genesis', basicChests, hardClear),
];

export const PHASE2_ITEMS = [
  { kind: 'item', id: 'item_dive_bubble', status: 'review', data: {
    item_id: 'item_dive_bubble', display_name: '潜水の泡', description: '使うと10分間、水中を進めるようになる。深い水や海の底へ潜るときに使う。', category: 'unlock_key', rarity: 'R',
    stack_limit: 0, use_target: 'self', use_conditions: { in_combat: false }, effect_type: 'grant_trait', effect_value: { trait: 'swim', duration_sec: 600 }, consumed_on_use: true,
    progression_protected: false, event_only: false, asset_id: null } },
];

export const PHASE2_RECORDS = [deepsea, snowfield, permafrost, volcano, ruins, necropolis, skyisles, temple, abyss, timerift, unborn, admiral, thunderKing].flatMap((g) => [...g.species, ...g.enemies]);
