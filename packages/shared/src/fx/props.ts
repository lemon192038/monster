// Name-driven attack visuals (owner decision 2026-12-16): a skill or attack shows the thing its name says
// (雷槌招来 -> a large hammer comes down, 投げ槍 -> a spear flies, 隕石 -> a burning rock falls), and a species'
// normal attack matches the creature (付喪神 swings its tool, fish bite, jellyfish lash with tentacles).
// Presentation only: never changes hits or damage.

export type PropId =
  | 'hammer' | 'sword' | 'spear' | 'axe' | 'scythe' | 'arrow' | 'fist' | 'fang' | 'feather' | 'leaf' | 'petal' | 'chain'
  | 'shield' | 'star' | 'moon' | 'meteor' | 'bell' | 'mirror' | 'bone' | 'tentacle' | 'hand' | 'eye' | 'orb' | 'snow'
  | 'bubble' | 'needle' | 'tool' | 'skull' | 'whip' | 'gear' | 'book' | 'flame' | 'rock' | 'ice' | 'wing' | 'horn' | 'tail' | 'shell';
export type PropMotion = 'swing' | 'thrust' | 'fly' | 'fall' | 'rise' | 'spin' | 'stamp' | 'orbit';

/** keyword -> prop, first match wins (more specific words first) */
const PROP_WORDS: [PropId, string[]][] = [
  ['hammer', ['雷槌', '戦槌', '大槌', '鉄槌', '槌', 'ハンマー', 'hammer', 'mjolnir']],
  ['meteor', ['隕石', '流星', '彗星', 'メテオ', 'meteor', 'comet']],
  ['scythe', ['大鎌', '死神の鎌', '鎌', 'サイズ', 'scythe', 'sickle']],
  ['axe', ['斧', 'アックス', 'axe']],
  ['spear', ['神槍', '投げ槍', '槍', 'ランス', 'トライデント', '三叉', '銛', 'spear', 'lance', 'trident']],
  ['arrow', ['矢', 'アロー', '弓', 'arrow', 'bolt_shot']],
  ['sword', ['剣', '刀', 'ブレード', '太刀', 'sword', 'blade']],
  ['chain', ['鎖', 'チェーン', '縛', '拘束', 'chain', 'bind']],
  ['tentacle', ['触手', '触腕', 'テンタクル', 'tentacle']],
  ['whip', ['鞭', '蔓', '茨', 'ウィップ', 'whip', 'vine']],
  ['shield', ['盾', 'シールド', '障壁', 'shield', 'barrier']],
  ['bell', ['鐘', 'ベル', 'bell']],
  ['mirror', ['鏡', 'ミラー', 'mirror']],
  ['book', ['書', '経典', '魔導書', 'book', 'tome']],
  ['gear', ['歯車', 'ギア', 'gear', 'cog']],
  ['skull', ['髑髏', '骸', 'skull']],
  ['bone', ['骨', 'ボーン', 'bone']],
  ['fang', ['牙', '噛', '顎', 'バイト', 'fang', 'bite', 'jaw']],
  ['horn', ['角', 'ホーン', 'horn', 'gore']],
  ['tail', ['尾', 'テイル', 'tail']],
  ['wing', ['翼', 'ウィング', 'wing']],
  ['feather', ['羽', 'フェザー', 'feather']],
  ['petal', ['花弁', '花', '桜', 'ペタル', 'petal', 'flower', 'blossom']],
  ['leaf', ['葉', 'リーフ', 'leaf']],
  ['snow', ['雪', '吹雪', 'スノー', 'snow', 'blizzard']],
  ['ice', ['氷柱', '氷塊', '氷', 'ice', 'frost']],
  ['bubble', ['泡', 'バブル', 'bubble']],
  ['needle', ['針', 'ニードル', '棘', 'needle', 'spike', 'thorn']],
  ['moon', ['月', 'ムーン', 'moon', 'lunar']],
  ['star', ['星', 'スター', 'star', 'astral']],
  ['eye', ['眼', '瞳', '視線', '目', 'eye', 'gaze']],
  ['hand', ['手', '掌', 'ハンド', 'hand', 'palm', 'grip', 'grasp']],
  ['fist', ['拳', 'パンチ', 'ナックル', 'fist', 'punch']],
  ['rock', ['岩', '石', '礫', 'ロック', 'rock', 'stone', 'boulder']],
  ['flame', ['炎', '火', '焔', 'フレイム', 'flame', 'fire']],
  ['orb', ['球', '玉', 'オーブ', '弾', 'orb', 'sphere', 'ball']],
  ['shell', ['甲羅', '殻', 'shell']],
];
const FALL = ['招来', '召喚', '降臨', '降', '落', '墜', '流星', '隕石', '彗星', 'メテオ', 'summon', 'meteor', 'drop', 'fall', 'slam_down'];
const FLY = ['投', '射', '放', '飛', '弾', '奔流', '追', 'ショット', 'throw', 'shot', 'shoot', 'fire', 'missile', 'volley'];
const THRUST = ['突', '穿', '刺', '貫', '突進', 'thrust', 'stab', 'pierce', 'charge'];
const RISE = ['柱', '隆起', '昇', '噴', 'pillar', 'erupt', 'rise'];
const SPIN = ['舞', '旋', '回転', '輪舞', '乱舞', 'spin', 'whirl', 'cyclone'];
const ORBIT = ['陣', '結界', '環', '守', '脈動', 'orbit', 'ward', 'pulse'];
const STAMP = ['刻印', '印', '紋', '烙', 'seal', 'mark', 'stamp'];

/** motion a prop naturally has when the name says nothing about it */
const DEFAULT_MOTION: Record<PropId, PropMotion> = {
  hammer: 'swing', sword: 'swing', spear: 'thrust', axe: 'swing', scythe: 'swing', arrow: 'fly', fist: 'thrust', fang: 'stamp', feather: 'fly', leaf: 'fly',
  petal: 'spin', chain: 'thrust', shield: 'orbit', star: 'fall', moon: 'swing', meteor: 'fall', bell: 'stamp', mirror: 'orbit', bone: 'fly', tentacle: 'thrust',
  hand: 'thrust', eye: 'stamp', orb: 'fly', snow: 'spin', bubble: 'fly', needle: 'fly', tool: 'swing', skull: 'fly', whip: 'swing', gear: 'spin', book: 'stamp',
  flame: 'fly', rock: 'fall', ice: 'fly', wing: 'swing', horn: 'thrust', tail: 'swing', shell: 'spin',
};

export interface PropPick { prop: PropId; motion: PropMotion; count: number }

/** the object and motion a skill / attack name asks for, or null when the name names no object */
export function propFor(name: string | null | undefined): PropPick | null {
  if (!name) return null;
  // 資料17 unique skills are named 種族名・技名「型」: the species part names no object
  if (name.includes('「')) name = name.slice(name.indexOf('・') + 1);
  // words that contain a keyword but name no object (連鎖 is a chain reaction, 追尾 is homing, 目覚め is waking)
  name = name.replace(/連鎖|追尾|目覚|火力|手法|手段/g, (w) => '＿'.repeat(w.length));
  const low = name.toLowerCase();
  // every keyword found, with its span; a keyword inside a longer matched one (星 in 流星) does not count
  const found: { id: PropId; a: number; b: number; order: number }[] = [];
  PROP_WORDS.forEach(([id, words], order) => { for (const w of words) { const k = low.indexOf(w.toLowerCase()); if (k >= 0) found.push({ id, a: k, b: k + w.length, order }); } });
  const kept = found.filter((f) => !found.some((g) => g !== f && g.a <= f.a && g.b >= f.b && g.b - g.a > f.b - f.a));
  // Japanese compounds put the head noun last (炎の剣 -> 剣, 氷槍 -> 槍); list order breaks ties
  kept.sort((x, y) => y.a - x.a || x.order - y.order);
  const hit: PropId | null = kept[0]?.id ?? null;
  if (!hit) return null;
  const has = (ws: string[]) => ws.some((w) => low.includes(w.toLowerCase()));
  const motion: PropMotion = has(FALL) ? 'fall' : has(THRUST) ? 'thrust' : has(FLY) ? 'fly' : has(RISE) ? 'rise' : has(SPIN) ? 'spin' : has(ORBIT) ? 'orbit' : has(STAMP) ? 'stamp' : DEFAULT_MOTION[hit];
  const count = /[双二]|twin|double/.test(low) ? 2 : /[三]|triple/.test(low) ? 3 : /[乱連百千雨群]|rain|barrage|volley/.test(low) ? 5 : 1;
  return { prop: hit, motion, count };
}

/** species name -> normal-attack style that fits the creature (null keeps the family default from 資料18) */
const SPECIES_STYLE: [string, string[]][] = [
  ['toolstrike', ['付喪神', '器物', '器神', '古物', '唐傘', '提灯', '傘', '茶釜', '琵琶']],
  ['hammer', ['槌', 'ルーンスミス', '鍛冶', '鍛造', 'トール', 'ドワーフ', 'ドゥエルガル']],
  ['scythe', ['死神', '鎌鼬', '鎌']],
  ['sword', ['剣士', '騎士', 'ナイト', '武者', '侍', 'デュラハン', '提督', '剣', '刀', 'ヴァルキリー', '戦乙女', '修羅']],
  ['thrust', ['槍', 'マーマン', 'マーメイド', '海神', '深海人', '銛', 'ランス', 'ナーガ']],
  ['tentacle', ['クラゲ', 'イカ', 'タコ', 'ヒトデ', '触手', 'ショゴス', 'クトゥルフ', '旧神', '海月']],
  ['chomp', ['魚', '鮫', 'サメ', 'カルカロドン', 'ウナギ', '鰻', 'ケルベロス', 'オルトロス', '番犬', 'ヘルハウンド', '蛇', 'バジリスク', 'ヨルムンガンド', 'ワニ', 'フィッシュ', '泡喰らい']],
  ['mandible', ['カニ', '蟹', 'ヤドカリ', 'ヤスデ', 'ムカデ', '甲殻', 'サソリ', '蠍']],
  ['tongue', ['カエル', '蛙', 'フロッグ', 'トード', '蟾']],
  ['featherblade', ['ワシ', '鷲', '鷹', 'フクロウ', '鳥', 'コウモリ', '天狗', 'ハゲワシ', 'フェニックス']],
  ['ram', ['ヤギ', '角獣', 'マンモス', 'ユニコーン', 'ペガサス', '猪', 'サイ', '牛', 'ミノタウロス']],
  ['elemwave', ['雪女', '精霊', 'スピリット', 'エレメンタル', 'ウィスプ']],
  ['spiritpalm', ['座敷童子', 'ぬらりひょん', '幽霊', 'ゴースト', 'レイス']],
  ['smash', ['狸', '酒呑', 'ゴーレム', '巨人', 'トロール', 'オーガ']],
  ['elembolt', ['魔導', '魔術', '魔女', '賢者', '宇宙', '星喰い', '銀河', '時空', '時間神', '概念', 'サキュバス', '夢魔']],
  ['claw', ['ゾンビ', 'グール', 'ワーウルフ', '狼', '虎', '獅子', 'ライオン', '猫', '熊']],
];
export function styleForSpecies(name: string | null | undefined): string | null {
  if (!name) return null;
  for (const [style, words] of SPECIES_STYLE) if (words.some((w) => name.includes(w))) return style;
  return null;
}

/** props the new species styles draw in place of a plain trail */
export const STYLE_PROP: Record<string, { prop: PropId; motion: PropMotion }> = {
  toolstrike: { prop: 'tool', motion: 'swing' },
  hammer: { prop: 'hammer', motion: 'swing' },
  scythe: { prop: 'scythe', motion: 'swing' },
  sword: { prop: 'sword', motion: 'swing' },
  tentacle: { prop: 'tentacle', motion: 'thrust' },
};
