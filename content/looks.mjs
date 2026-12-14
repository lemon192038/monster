// Species looks from their names: body type, features, main/accent colors (art/creature.ts renders them).
// Output: asset_set_id "proc:<base>:<main>:<accent>:<f.f.f>:<variant>", unique per species. Enemies reuse their species' look.

// first match wins
const BASE = [
  [/唐傘/, 'umbrella'], [/付喪|器物|器神|古物|八百万/, 'vessel'],
  [/観測|未来視|名称を持たない/, 'eye'],
  [/マンモス/, 'mammoth'], [/コウモリ/, 'bat'],
  [/クラゲ|イカ/, 'jelly'], [/ヒトデ/, 'starfish'], [/カニ|ガニ|ヤドカリ|甲殻/, 'crab'], [/蜘蛛|スパイダー/, 'spider'],
  [/カメ|貝/, 'turtle'], [/蛙|フロッグ|トード|蟾/, 'frog'],
  [/ナーガ|メドゥーサ|マーメイド|マーマン|海神族|深海人|スコーピオンマン/, 'naga'],
  [/ムカデ|ヤスデ|百足|ウナギ|潜り虫|ヨルムンガンド|オルム|レヴィア|蛇神|バジリスク|触手生命/, 'serpent'],
  [/魚|フィッシュ|カルカロドン|古生種/, 'fish'],
  [/番人|石像|守護像|天使像|守護機|ゴーレム|機兵/, 'golem'], [/ビースト$/, 'beast'],
  [/マン$|人$|族$|リング$|フォルク|獣人|ワーウルフ|ワータイガー|ワーライオン|レオニン|タバクシー|ケンキュ|天狗|河童|座敷童子|ぬらりひょん|雪女|酒呑童子|鎌鼬人/, 'humanoid'],
  [/トカゲ|ヤモリ|リザード|蜥蜴|爬竜|サラマンダー$/, 'lizard'],
  [/サソリ|虫|(?<!ジャイ)アント|蟻|ビートル|甲虫|マンティス|ヤゴ|蛍|蛾|昆虫/, 'insect'],
  [/ドラゴン|ドレイク|竜|ワイバーン|バハムート|ファーブニル|テンペスト|レヴィア/, 'dragon'],
  [/鳥|ワシ|フクロウ|フェニックス|ハゲワシ/, 'bird'],
  [/スライム|ショゴス|ゲル|粘液|粘体|ヌシ|泥/, 'slime'],
  [/単細胞|原始生命体|細胞/, 'cell'],
  [/アメーバ|微生物|原形質|肉塊|異形|呑み込む|概念捕食|寄生体|無貌|変質|変異/, 'amoeba'],
  [/マッシュ|マイコニド|菌|胞子/, 'mushroom'], [/フラワー|ブロッサム|プラントリング/, 'flower'],
  [/トレント|樹|古木|フォレスト|ドライアド/, 'tree'],
  [/ウィスプ|鬼火|狐火|迷い火|彷徨者|スピリット$|エレメンタル|サラマンダー/, 'wisp'],
  [/コア|核|球|浮遊体|ナノマシン|スターシード|銀河生命|宇宙生命|時空生命|因果生命|虚空生命|概念|星喰い|スペースイーター|創造生命|創造体|未完成|未記載|失われた一秒|残時|二重存在|双子|アーキ・ジェネシス/, 'orb'],
  [/ゴーレム|ガーゴイル|石像|守護像|天使像|機兵|執行機|歩兵機|オートマタ|ドローン|機械神|アーカイ|番人|守護機|時計殻|タイムスライサー|アンドロイド|バイオロイド/, 'golem'],
  [/巨人|ジャイアント|タイタン|トロール|オーガ|サイクロプス|ベヒモス|鬼|羅刹|修羅|フォモール|ゴライアス|マグナ|巨神|オーク|天魔/, 'giant'],
  [/狼|ウルフ|フェンリル|狐|九尾|虎|タイガー|獅子|ライオン|獣|ヤギ|モグラ|ケルベロス|オルトロス|ハウンド|番犬|影犬|ユニコーン|ペガサス|グリフォン|キマイラ|猫又|狸|鎌鼬|水虎/, 'beast'],
  [/ゴースト|スペクター|ファントム|レイス|バンシー|亡霊|霊|精|幽冥|化生|怪異|妖怪|ウンディーネ|シルフ|ノーム|自然の化身|元素神/, 'spirit'],
];
const CATEGORY_BASE = { slime: 'slime', plant_spirit: 'spirit', giant_oni: 'giant', aquatic: 'fish', dragon: 'dragon', artificial: 'golem', humanoid: 'humanoid', beastfolk: 'beast', yokai: 'spirit', undead: 'humanoid', angel: 'humanoid', demon: 'humanoid' };

// every match adds its features (in order, capped later)
const FEATURE = [
  [/スケルトン|骸骨|骨|ワイト/, ['sz', 'rb']], [/リッチ|ノーライフ|ネクロ/, ['hd', 'sz', 'st', 'so']], [/ヴァンパイア|ダンピール|血祖/, ['cp', 'fg']], [/ゾンビ|グール|リビングデッド|屍/, ['dt']],
  [/デスナイト|スケルトンナイト|霊鎧|墓守の亡霊兵|騎士|騎兵|ナイト$|ジェネラル|武神|鬼将/, ['hm', 'ar', 'sw']], [/死神|葬送/, ['hd', 'sy']], [/デュラハン/, ['hm', 'ar', 'sw']],
  [/ヴァルキリー|戦乙女|神槍|使徒/, ['hm', 'sp']], [/剣士|放浪者/, ['sw', 'hd']], [/魔導|ルーン|オラクル|神託|祈祷/, ['st', 'so']], [/スミス|鍛造|ドワーフ|ドゥエルガル/, ['bd']],
  [/セラ|熾天使/, ['w6', 'ha']], [/王冠|クラウン/, ['cr']], [/片翼/, ['wf']], [/エンジェル|天使|ケルビム|ドミニオン|プリンシパリティ|アークエンジェル|天使長|光輪|ディヴァイン|神性|聖神|セイント/, ['ha', 'wf']],
  [/デーモン|デビル|魔王|悪魔|インプ|サキュバス|リリム|夢魔|アスタロト|ベルフェゴール|ディアボロス|魔神|深淵侯|深淵王|アビスロード/, ['hn', 'wb', 'tl']], [/バフォメット/, ['hb', 'bd']], [/ティーフリング/, ['hn', 'tl']],
  [/ケルベロス|地獄番犬/, ['h3']], [/オルトロス/, ['h2']], [/ユニコーン/, ['h1']], [/ペガサス|グリフォン|光翼|ホーリービースト|雲上/, ['wf']], [/グリフォン/, ['bk']], [/キマイラ/, ['mn', 'wb', 'sg']],
  [/フェニックス/, ['fl', 'tl']], [/天狗|烏|ケンキュ/, ['bk', 'wf']], [/河童/, ['sl']], [/猫又/, ['ce', 't2']], [/九尾/, ['t9', 'ce']], [/狐/, ['ce', 'tl']], [/狸/, ['ce', 'dt']], [/鎌鼬/, ['bl']], [/マンティス/, ['bl']],
  [/ウルフ|狼|フェンリル|ハウンド|番犬|影犬|白牙/, ['ce', 'tl', 'fg']], [/虎|タイガー|白虎/, ['ce', 'zs', 'tl']], [/獅子|ライオン|レオニン/, ['mn', 'tl']], [/ヤギ|角獣/, ['hb']], [/ラビット/, ['el']], [/獣人|ビースト|ワー|タバクシー|フォックス/, ['ce', 'tl']],
  [/エルフ|アアシマール|ヴェダルケン/, ['el']], [/ハーフリング|ノーム$|レプラコーン/, ['hm']], [/ネフィリム/, ['wf']], [/ゴブリン|ホブゴブリン/, ['el']], [/オーク/, ['tu']], [/サイクロプス/, ['e1']],
  [/鬼|羅刹|修羅|酒呑|オーガ/, ['hn']], [/天魔/, ['hn', 'wb']], [/トロール/, ['dt']],
  [/ナーガ|メドゥーサ|リザード|サラマンダー|蜥蜴|トカゲ|ヤモリ|バジリスク|爬竜|竜/, ['sc']], [/メドゥーサ/, ['h1']], [/マーメイド|マーマン|海神族|深海人|フィッシュ|魚/, ['fn']],
  [/サソリ|スコーピオン/, ['sg']], [/ヤドカリ|沈没船/, ['sl']], [/甲虫|ビートル|甲冑|殻|カメ/, ['zs']], [/クイーン|エンペラー|皇/, ['cr']], [/クラゲ|イカ|触手|ショゴス|アビス・レヴィア|虚ろな触手/, ['tn']],
  [/ゴーレム|機兵|執行機|ガーゴイル|石像|守護像/, ['rn']], [/ガーゴイル/, ['wb']], [/ドローン|警備球|機|アンドロイド|オートマタ/, ['e1']], [/時計|クロノ|時間|時空|タイム|時止め|逆行|時喰い|一秒|残時/, ['ck']],
  [/観測|未来視/, ['e3']], [/ドッペル|チェンジリング|二重|ミラー|双子/, ['mk']], [/ぬらりひょん|座敷童子|雪女/, ['hd']], [/百鬼|呪詛|呪/, ['em']], [/異形|ショゴス|肉塊|無貌|カオス/, ['em']],
  [/ナイトメア|夢魔|反転/, ['e3']],
  // elements
  [/火|炎|フレア|ファイア|インフェルノ|紅蓮|獄炎|溶岩|火口|イグニス|サラマンダー|太陽/, ['fl']], [/氷|フロスト|アイス|雪|凍|グレイシ|絶零|霜|白峰|吹雪|永冬/, ['ic']],
  [/雷|サンダー/, ['lt']], [/嵐|ストーム|テンペスト|風/, ['wi']], [/毒|ポイズン|ヴェノム|アシッド/, ['pz']], [/森|樹|トレント|ドライアド|草|葉|フローラル|ヴァイン|世界樹|生命樹|自然/, ['lf']],
  [/ヴァイン|蔓/, ['vn']], [/闇|影|シャドウ|深淵|アビス|虚無|虚ろ|虚空|ノクス|空白/, ['vd']], [/星|宇宙|銀河|アストラル|コスモ|スター/, ['sr']], [/結晶|晶|プリズム|七色|虹|瑠璃|クリスタル/, ['cx']],
  [/雲|天空|空岩|天蓋/, ['cl']], [/聖|ホーリー|ライト|光/, ['ey']], [/ゴースト|スペクター|ファントム|レイス|バンシー|亡霊|不死|冥|屍|死|アンデッド|墓/, ['er']], [/青火/, ['eb']],
  // rank
  [/王$|王・|キング|皇帝|帝$|竜帝|鬼王|蟻皇|獅子王|巨人王|竜王|骸骨王|屍王|不死王|魔王|ヌシ|ロード$/, ['cr']], [/神$|神・|ディヴァイン|神性/, ['au']], [/公$|侯$|支配者|提督/, ['cp']],
  [/エルダー|エンシェント|原初|古代|古い|旧/, ['rn']], [/ハイ|上位|グレーター|アーク|ノーブル|パーフェクト|オーバー|完全/, ['gm']], [/希少種/, ['sr']],
];

// main color: first match, else the species' previous color
const COLOR = [
  [/赤鬼|紅蓮|血|紅|赤銅/, '#c0403a'], [/青鬼|青火|瑠璃|蒼/, '#3a64c0'], [/黒鉄|黒潮|黒泥|黒晶|ケンキュ|烏/, '#3a3a44'], [/黄金|金毛|太陽/, '#d8a838'], [/白銀|銀|シルバー|ミスリル/, '#c4ccd6'], [/白|雪羽|白峰|白紙/, '#e6e6ea'],
  [/火|炎|フレア|ファイア|インフェルノ|獄炎|溶岩|火口|イグニス|サラマンダー/, '#d6582c'], [/氷|フロスト|アイス|雪|凍|グレイシ|絶零|霜|永冬|吹雪/, '#a8daf2'],
  [/雷|サンダー/, '#e0c034'], [/嵐|ストーム|テンペスト|風|シルフ/, '#78c0a0'], [/水|海|潮|アクア|ウンディーネ|マーメイド|マーマン|深海|波|河童/, '#3a7ac0'], [/毒|ポイズン|ヴェノム|アシッド|沼/, '#7aa83c'],
  [/闇|影|シャドウ|深淵|アビス|虚無|ナイトメア|夜|ノクス|虚/, '#4a3a64'], [/聖|ホーリー|天使|エンジェル|セラ|ケルビム|光|神聖|セイント/, '#f0e6c0'], [/星|宇宙|銀河|アストラル|スター/, '#4c4ca0'],
  [/時|クロノ|タイム/, '#b0905c'], [/岩|石|ストーン|クラッグ|ゴライアス|山|マウンテン/, '#8a7c64'], [/砂|デューン|砂塵/, '#d0b070'], [/森|樹|トレント|ドライアド|草|葉|フォレスト|ヴァイン|ドライアド/, '#5a9a48'],
  [/菌|マッシュ|胞子|マイコニド/, '#b48c6c'], [/(?<!ジャイ)アント|蟻|ビートル|甲虫|ムカデ|ヤスデ|百足|サソリ|蜘蛛|ヤゴ|マンティス/, '#6a4a34'],
  [/トカゲ|リザード|ヤモリ|蜥蜴|爬竜|バジリスク/, '#6a9a50'], [/蛙|フロッグ|トード|蟾/, '#5aa050'], [/カニ|ガニ|ヤドカリ/, '#c0583a'], [/クラゲ|イカ/, '#c0a0e0'], [/蛍|蛾/, '#d8d0a0'], [/骨|スケルトン|骸骨|ワイト/, '#ddd6c0'], [/ゾンビ|グール|リビングデッド|屍/, '#7a8a62'], [/ゴースト|スペクター|ファントム|レイス|バンシー|霊|亡霊/, '#b8c4d8'],
  [/結晶|晶|プリズム|七色|虹|クリスタル/, '#a6a6ea'], [/メタル|鉄|機|ドローン|オートマタ|アンドロイド|ナノ/, '#8e96a0'], [/オリハルコン/, '#d0a050'], [/泥/, '#6c5440'], [/雲/, '#d8e0ea'], [/月/, '#c8c8e4'],
  [/呪|魔|悪魔|デーモン|デビル|インプ/, '#7a3a6a'], [/狐|妖狐|天狐/, '#e0a050'], [/狼|ウルフ|フェンリル/, '#9aa0aa'], [/虎|タイガー/, '#d89040'], [/獅子|ライオン|レオニン/, '#c89848'],
  [/エルフ|ヒューマン|ハーフ|ドワーフ|ノーム|ホムンクルス|人$/, '#e0b894'], [/ゴブリン|オーク|トロール/, '#7a9a54'], [/ヴァンパイア|ダンピール|リッチ/, '#c8c0cc'],
];
const CATEGORY_ACCENT = { slime: '#e0f0ff', plant_spirit: '#e8d070', giant_oni: '#6a4a30', aquatic: '#e0c070', dragon: '#f0d070', artificial: '#50c0e0', humanoid: '#4a68a0', beastfolk: '#6a4a30', yokai: '#d04a4a', undead: '#3a3050', angel: '#f0d060', demon: '#b03040' };
const ACCENT = [
  [/聖|天使|エンジェル|光|神/, '#f0d060'], [/火|炎|フレア|紅蓮|溶岩/, '#f8c040'], [/氷|雪|フロスト|凍|霜/, '#e8f8ff'], [/雷/, '#f8f0a0'], [/闇|深淵|アビス|影|虚/, '#a04ad0'], [/毒|ヴェノム/, '#c060e0'],
  [/星|宇宙|銀河/, '#f0e0a0'], [/時|クロノ/, '#e8d8b0'], [/水|海|潮/, '#a0e0f0'], [/森|樹|葉/, '#d0a060'], [/血|ヴァンパイア/, '#202020'],
];
const PROC_COLOR = /^proc:[a-z]+:(#[0-9a-fA-F]{6})/;

export function lookFor(name, category, prevAsset) {
  const core = name.replace(/^(希少種・|上位|古代)+/, '');
  const base = BASE.find(([re]) => re.test(core))?.[1] ?? CATEGORY_BASE[category] ?? 'blob';
  const feats = [];
  for (const [re, fs] of FEATURE) if (re.test(name)) for (const f of fs) if (!feats.includes(f)) feats.push(f);
  // category defaults when the name gave nothing specific
  if (category === 'angel' && base === 'humanoid' && !feats.some((f) => f === 'ha' || f === 'wf' || f === 'w6')) feats.unshift('ha', 'wf');
  if (category === 'demon' && base === 'humanoid' && !feats.includes('hn') && !feats.includes('hb')) feats.unshift('hn');
  if (category === 'undead' && !feats.includes('er') && !feats.includes('eb')) feats.push('er');
  if (category === 'plant_spirit' && !feats.includes('lf') && base !== 'mushroom') feats.push('lf');
  if (category === 'beastfolk' && base === 'humanoid' && !feats.includes('ce') && !feats.includes('bk') && !feats.includes('mn')) feats.unshift('ce', 'tl');
  // people wear clothes in the accent color
  if (base === 'humanoid' && (category === 'humanoid' || category === 'beastfolk' || category === 'yokai') && !feats.includes('ar') && !feats.includes('rb')) feats.push('ar');
  // dragons, gargoyles and bats fly on leathery wings unless the name says feathers
  if (base === 'dragon' && !/パピー/.test(name) && !feats.includes('wf')) feats.unshift('wb');
  if ((base === 'dragon' || base === 'bird') && feats.includes('wi')) feats.splice(feats.indexOf('wi'), 1, 'gw');
  // insect wings only for flying insects
  if (base === 'insect' && /蛍|蛾|ヤゴ|蜂/.test(name) && !feats.includes('wi')) feats.push('wi');
  const main = COLOR.find(([re]) => re.test(name))?.[1] ?? PROC_COLOR.exec(prevAsset ?? '')?.[1] ?? '#a0a0a0';
  const accent = ACCENT.find(([re]) => re.test(name))?.[1] ?? CATEGORY_ACCENT[category] ?? '#e0c040';
  return { base, main: main.toLowerCase(), accent: accent.toLowerCase(), feats: feats.slice(0, 6).sort() };
}

/** Give every species a look from its name (unique asset id), and every enemy its species' look. */
export function applyLooks(records) {
  const seen = new Map();
  const bySpecies = new Map();
  for (const r of records) {
    if (r.kind !== 'species') continue;
    const l = lookFor(r.data.display_name, r.data.category_id, r.data.asset_set_id);
    const key = `${l.base}:${l.main}:${l.feats.join('.')}`; // accent is not always visible: speckles tell these apart
    const n = seen.get(key) ?? 0;
    seen.set(key, n + 1);
    // variant 0 for the first, then per-species speckles; ids keep the variant stable across rebuilds by name order
    r.data.asset_set_id = `proc:${l.base}:${l.main}:${l.accent}:${l.feats.join('.')}:${n}`;
    bySpecies.set(r.id, r.data.asset_set_id);
  }
  for (const r of records) if (r.kind === 'enemy' && bySpecies.has(r.data.species_id)) r.data.asset_set_id = bySpecies.get(r.data.species_id);
}
