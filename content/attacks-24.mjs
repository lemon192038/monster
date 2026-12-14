// 資料18「種族別・通常攻撃仕様書」: 24 base-race normal attacks (+ acid slime / venom insect variants)
// and the species -> attack mapping. Numbers not given by the document are provisional (status review -> owner approval).
// Weapons, mutation and body modification mentioned in the document are banned features and are not implemented.

const c = (radius, offset = 0.7) => ({ kind: 'circle', radius, offset });
const l = (length, width) => ({ kind: 'line', length, width });
const cone = (radius, angle_deg) => ({ kind: 'cone', radius, angle_deg });
const A = 'attack', M = 'magic_attack';
const st = (style, power, scaling, recovery_ms, shape, extra = {}) => ({ style, power, scaling, recovery_ms, shape, ...extra });
const b = (kind, amount) => ({ kind, amount });

/** archetype id -> combo data (combo_definition_id = atk_<id>) */
export const ATTACKS = {
  human: { name: '連撃（手刀・拳・蹴り）', desc: '出の早い近距離連撃。最終段の回し蹴りが怯みを蓄積する。', reset_ms: 650, steps: [
    st('fist', 0.8, A, 260, c(0.75)), st('fist', 0.85, A, 260, c(0.75)), st('kick', 1.2, A, 480, cone(1.2, 90), { build: [b('flinch', 35)] })] },
  elf: { name: '突き・払い・風圧斬', desc: '素早い突きと払い。最終段で中距離に届く風の斬撃波を放ち、鈍足を蓄積する。', reset_ms: 700, steps: [
    st('thrust', 0.9, A, 300, l(1.6, 0.6)), st('sweep', 1.0, A, 360, cone(1.3, 100)), st('windwave', 1.1, M, 560, l(3.2, 0.9), { element: 'wind', build: [b('slow', 30)] })] },
  darkelf: { name: '影刺突', desc: '後退しながら鋭く刺す。命中すると影の残像が追撃し、出血を蓄積する。', reset_ms: 700, steps: [
    st('shadowstab', 0.95, A, 340, l(1.7, 0.5), { element: 'dark', lunge: -0.5, build: [b('bleed', 25)], follow_up: { delay_ms: 220, power: 0.4, scaling: M, element: 'dark', style: 'afterimage', chase: true } }),
    st('shadowstab', 1.15, A, 480, l(1.7, 0.5), { element: 'dark', lunge: -0.5, build: [b('bleed', 25)], follow_up: { delay_ms: 220, power: 0.4, scaling: M, element: 'dark', style: 'afterimage', chase: true } })] },
  dwarf: { name: '強打・地響き', desc: '重心を落とした強打。二段目は地面を伝う衝撃で周囲を巻き込み、怯みと鈍足を蓄積する。', reset_ms: 800, steps: [
    st('smash', 1.4, A, 620, c(1.1, 0.8), { build: [b('flinch', 40)] }), st('quake', 1.6, A, 760, c(1.6, 0.6), { element: 'earth', build: [b('flinch', 50), b('slow', 15)] })] },
  beastfolk: { name: '爪牙連撃・飛び掛かり', desc: '爪と牙の素早い連撃。最後の一撃で距離を詰め、出血を蓄積する。', reset_ms: 650, steps: [
    st('claw', 0.85, A, 240, cone(1.1, 80), { build: [b('bleed', 15)] }), st('claw', 0.9, A, 240, cone(1.1, 80), { build: [b('bleed', 15)] }),
    st('pounce', 1.25, A, 520, l(1.8, 0.8), { lunge: 1.0, build: [b('bleed', 25)] })] },
  oni: { name: '豪腕の一撃（溜め）', desc: '攻撃ボタンを押し続けて溜め、離して放つ。溜めるほど威力・範囲・吹き飛ばしが増す。溜め中は移動が遅い。', reset_ms: 900,
    charge: { levels: [{ hold_ms: 0, power: 1, range: 1 }, { hold_ms: 500, power: 1.5, range: 1.25 }, { hold_ms: 1000, power: 2.1, range: 1.5 }], move_slow: 0.4 }, steps: [
    st('heavyblow', 1.5, A, 700, c(1.2, 0.9), { knockback: 0.8, build: [b('flinch', 50)] })] },
  slime: { name: '伸縮打撃', desc: '身体を伸ばして叩き、押し潰す。方向を変えやすく、怯みを蓄積する。', reset_ms: 700, steps: [
    st('stretch', 0.95, A, 360, l(1.8, 0.7)), st('squash', 1.25, A, 520, c(1.0, 0.8), { build: [b('flinch', 20)] })] },
  slime_acid: { name: '酸性伸縮打撃', desc: '酸を帯びた身体を伸ばして叩く。命中すると腐食を蓄積し、防御を下げる。', reset_ms: 700, steps: [
    st('stretch', 0.95, A, 360, l(1.8, 0.7), { element: 'corrosion', build: [b('corrode', 30)] }), st('squash', 1.25, A, 520, c(1.0, 0.8), { element: 'corrosion', build: [b('corrode', 30), b('flinch', 20)] })] },
  goblin: { name: '小刻み斬突', desc: '小さな踏み込みからの素早い斬り・突き。隙が小さく、出血を少し蓄積する。', reset_ms: 600, steps: [
    st('stab', 0.75, A, 200, l(1.2, 0.5), { lunge: 0.2, build: [b('bleed', 10)] }), st('slash', 0.8, A, 220, cone(1.0, 90), { build: [b('bleed', 10)] }),
    st('stab', 1.05, A, 300, l(1.3, 0.5), { lunge: 0.3, build: [b('bleed', 15)] })] },
  orc: { name: '突進・薙ぎ払い', desc: '前進しながらの体当たりと重い薙ぎ払い。敵を押し込み、怯みを蓄積する。', reset_ms: 800, steps: [
    st('ram', 1.15, A, 480, c(0.9, 0.8), { lunge: 0.6, knockback: 0.4, build: [b('flinch', 30)] }), st('sweep_heavy', 1.45, A, 680, cone(1.5, 120), { knockback: 0.8, build: [b('flinch', 40)] })] },
  vampire: { name: '吸血爪', desc: '暗黒をまとう爪の素早い二連撃。与えたダメージの一部を吸収し、出血を蓄積する。', reset_ms: 650, steps: [
    st('vclaw', 0.9, A, 280, cone(1.1, 90), { element: 'dark', lifesteal: 0.1, build: [b('bleed', 15)] }), st('vclaw', 1.1, A, 420, cone(1.2, 100), { element: 'dark', lifesteal: 0.12, build: [b('bleed', 20)] })] },
  skeleton: { name: '骨刺突・骨片射出', desc: '骨の腕で直線的に刺し、二段目で骨片を飛ばす。出血と怯みを蓄積する。', reset_ms: 700, steps: [
    st('bone', 1.0, A, 340, l(1.6, 0.5), { build: [b('bleed', 8)] }), st('boneshard', 1.1, A, 520, l(3.0, 0.5), { build: [b('flinch', 25)] })] },
  wraith: { name: '霊掌・霊波', desc: '近距離では貫く掌打、二段目は中距離へ細い霊波を放つ。恐怖を蓄積する。', reset_ms: 750, steps: [
    st('spiritpalm', 1.0, M, 380, l(1.4, 0.9), { element: 'dark', build: [b('fear', 20)] }), st('spiritwave', 1.15, M, 560, l(3.5, 0.6), { element: 'dark', build: [b('fear', 25)] })] },
  dragonewt: { name: '属性ブレス（溜め）', desc: '攻撃ボタンを押し続けて溜め、離してブレスを放つ。溜めるほど威力・射程が伸びる。属性に応じた状態異常を蓄積する。溜め中は移動が遅い。', reset_ms: 900,
    element_build: 35, charge: { levels: [{ hold_ms: 0, power: 1, range: 1 }, { hold_ms: 600, power: 1.6, range: 1.3 }, { hold_ms: 1200, power: 2.3, range: 1.7 }], move_slow: 0.5 }, steps: [
    st('breath', 1.2, M, 720, cone(2.4, 60))] },
  seraph: { name: '光槍', desc: '光の槍を前方へ放ち、一定距離で弾けて小範囲に広がる。浄化を蓄積し、暗黒・呪いの敵に追加ダメージ。', reset_ms: 750, steps: [
    st('lightspear', 1.1, M, 560, l(3.6, 0.5), { element: 'holy', follow_up: { delay_ms: 180, power: 0.5, scaling: M, element: 'holy', style: 'lightburst', shape: c(1.0, 3.6), build: [b('purify', 30)] } })] },
  fallen: { name: '暗黒斬・羽刃', desc: '暗黒をまとった斬撃と、翼から飛ばす羽の刃。呪いを蓄積し、最終段は恐怖も少し蓄積する。', reset_ms: 700, steps: [
    st('darkslash', 0.95, A, 320, cone(1.3, 100), { element: 'dark', build: [b('curse', 20)] }), st('darkslash', 1.0, A, 340, cone(1.3, 100), { element: 'dark', build: [b('curse', 20)] }),
    st('featherblade', 1.15, M, 540, l(3.0, 0.6), { element: 'dark', build: [b('curse', 20), b('fear', 10)] })] },
  kitsune: { name: '爪撃・狐火', desc: '爪の連撃の後、小さな狐火が追尾して追加ダメージを与え、火傷を蓄積する。', reset_ms: 700, steps: [
    st('claw', 0.85, A, 280, cone(1.1, 90)), st('claw', 0.95, A, 380, cone(1.2, 100), { follow_up: { delay_ms: 260, power: 0.4, scaling: M, element: 'fire', style: 'foxfire', chase: true, build: [b('burn', 20)] } })] },
  elemental: { name: '元素弾・元素波', desc: '身体を構成する元素を弾と波にして放つ。属性に応じた状態異常を蓄積する。', reset_ms: 750, element_build: 30, steps: [
    st('elembolt', 1.0, M, 420, l(3.4, 0.6)), st('elemwave', 1.2, M, 600, cone(2.0, 80))] },
  insect: { name: '顎・針の高速攻撃', desc: '顎と針による素早い三連撃。出血を蓄積する。', reset_ms: 600, steps: [
    st('mandible', 0.75, A, 220, c(0.8), { build: [b('bleed', 12)] }), st('sting', 0.8, A, 220, l(1.4, 0.4), { build: [b('bleed', 12)] }),
    st('mandible', 1.05, A, 340, c(0.85), { build: [b('bleed', 18)] })] },
  insect_venom: { name: '毒針の高速攻撃', desc: '顎と毒針による素早い三連撃。毒を蓄積する。', reset_ms: 600, steps: [
    st('mandible', 0.75, A, 220, c(0.8), { build: [b('bleed', 8)] }), st('sting', 0.85, A, 240, l(1.4, 0.4), { element: 'poison', build: [b('poison', 25)] }),
    st('sting', 1.0, A, 340, l(1.5, 0.4), { element: 'poison', build: [b('poison', 30)] })] },
  automata: { name: '機構打撃・射出', desc: '機械腕の正確な打撃と、内蔵機構からの射出。連撃間隔が安定し、怯みを蓄積する。', reset_ms: 700, element_build: 15, steps: [
    st('gearpunch', 1.0, A, 360, c(0.8), { build: [b('flinch', 25)] }), st('shot', 1.1, A, 460, l(3.0, 0.4))] },
  crystal: { name: '結晶棘・結晶散布', desc: '結晶の棘を伸ばし、二段目で砕いて周囲に散らす。遅めだが範囲が広い。石化と鈍足を蓄積する。', reset_ms: 850, steps: [
    st('crystalspike', 1.2, A, 600, l(2.4, 0.6), { element: 'crystal', build: [b('petrify', 25)] }), st('shards', 1.3, M, 720, c(1.5, 1.2), { element: 'crystal', build: [b('petrify', 20), b('slow', 15)] })] },
  dryad: { name: '蔦打ち・根', desc: '蔦の鞭打ちと、少し離れた地面から突き出す根。束縛を蓄積する。', reset_ms: 750, steps: [
    st('vine', 1.0, M, 400, l(1.9, 0.6), { element: 'plant', build: [b('bind', 15)] }), st('roots', 1.2, M, 600, c(1.0, 2.5), { element: 'plant', build: [b('bind', 35)] })] },
  mimic: { name: '奇襲噛みつき・舌打ち', desc: '身体を急に開いて噛みつき、二段目は伸ばした舌で叩く。出血と怯みを蓄積する。', reset_ms: 700, steps: [
    st('chomp', 1.15, A, 420, c(0.8), { build: [b('bleed', 15), b('flinch', 25)] }), st('tongue', 1.0, A, 460, l(2.0, 0.5), { build: [b('flinch', 25)] })] },
  shadow: { name: '影刃・影槍', desc: '影を刃にして斬り、二段目は少し離れた影から槍を突き出す。呪いと束縛を蓄積する。', reset_ms: 750, steps: [
    st('shadowblade', 1.0, M, 400, l(2.2, 0.6), { element: 'dark', build: [b('curse', 20)] }), st('shadowspike', 1.2, M, 580, c(1.0, 2.2), { element: 'dark', build: [b('curse', 20), b('bind', 15)] })] },
  chimera: { name: '爪・牙・尾の複合攻撃', desc: '爪、牙、尾の順に器官を連動させて攻撃する。出血と怯みを蓄積する。', reset_ms: 750, steps: [
    st('claw', 0.9, A, 300, cone(1.1, 90), { build: [b('bleed', 15)] }), st('chomp', 1.0, A, 340, c(0.85), { build: [b('bleed', 15)] }),
    st('tail', 1.3, A, 560, cone(1.5, 140), { build: [b('flinch', 30)] })] },
};

/** ordered name rules, then category defaults */
const NAME_RULES = [
  [/ダークエルフ/, 'darkelf'], [/エルフ/, 'elf'], [/ドワーフ/, 'dwarf'],
  [/ゴブリン/, 'goblin'], [/オーク/, 'orc'],
  [/ヴァンパイア|吸血|ドラキュラ|ノスフェラトゥ/, 'vampire'],
  [/スケルトン|骸骨|骨|ボーン|リッチ/, 'skeleton'],
  [/レイス|亡霊|ゴースト|ファントム|怨霊|幽霊|スペクター/, 'wraith'],
  [/ドラゴニュート|竜人/, 'dragonewt'],
  [/堕天|フォールン|ルシファー/, 'fallen'],
  [/セラフ|熾天使|天使|エンジェル|ケルビム|ドミニオン|プリンシパリティ|ヴァーチャー|スローン/, 'seraph'],
  [/鬼火|迷い火|人魂/, 'wraith'],
  [/ユニコーン|ペガサス/, 'seraph'],
  [/妖狐|九尾|狐/, 'kitsune'],
  [/エレメンタル|イフリート|ウンディーネ|シルフ|ノーム|元素/, 'elemental'],
  [/ミミック|擬態|宝箱/, 'mimic'],
  [/キメラ|鵺|合成獣/, 'chimera'],
  [/シャドウ|影|虚無|触手/, 'shadow'],
  [/クリスタル|結晶|晶/, 'crystal'],
  [/ドライアド|トレント|樹|木|花|フラワー|プラント|蔦|茸|キノコ|マッシュルーム|菌|胞子|マンドラ/, 'dryad'],
  [/毒針|蜂|蠍|サソリ|スコーピオン|ヤゴ/, 'insect_venom'],
  [/虫|甲虫|蛍|蛾|蟻|(?<!ジャイ)アント|蜘蛛|スパイダー|ビートル|マンティス|カマキリ|ムカデ|百足|インセクト/, 'insect'],
  [/ゴーレム|オートマタ|機|機械|ガーディアン|守り手|コア|警備|人工/, 'automata'],
  [/鬼|オーガ|巨人|ジャイアント|ベヒモス|トロール|サイクロプス|タイタン/, 'oni'],
  [/竜|ドラゴン|ドレイク|ワイバーン|ワーム|オルム|レヴィア|ヒュドラ/, 'dragonewt'],
  [/酸|アシッド|腐|ヘドロ|黒泥|ポイズン/, 'slime_acid'],
  [/獣人|狼|ウルフ|フェンリル|獣|猫|虎|タイガー|ライオン|熊|ベア|犬|ハウンド|ワシ|鷲|鳥|グリフォン|コウモリ|トカゲ|蜥蜴|リザード|ヤギ|角/, 'beastfolk'],
];
const CATEGORY_DEFAULT = {
  humanoid: 'human', slime: 'slime', beastfolk: 'beastfolk', giant_oni: 'oni', undead: 'wraith', dragon: 'dragonewt',
  angel: 'seraph', demon: 'fallen', yokai: 'kitsune', plant_spirit: 'elemental', aquatic: 'beastfolk', artificial: 'automata',
};

export function attackFor(sp) {
  const n = sp.display_name ?? '';
  // slimes keep slime attacks unless acidic
  if (sp.category_id === 'slime') return /酸|アシッド|腐|ヘドロ|黒泥|ポイズン|毒/.test(n) ? 'slime_acid' : 'slime';
  for (const [re, id] of NAME_RULES) if (re.test(n)) return id === 'slime_acid' ? 'slime' : id;
  return CATEGORY_DEFAULT[sp.category_id] ?? 'human';
}

export function attackRecords() {
  return Object.entries(ATTACKS).map(([id, a]) => ({
    kind: 'combo', id: `atk_${id}`, status: 'review',
    data: {
      combo_definition_id: `atk_${id}`, display_name: a.name, description: a.desc, reset_ms: a.reset_ms, steps: a.steps,
      element_build: a.element_build ?? 10, ...(a.charge ? { charge: a.charge } : {}),
    },
  }));
}

/** add the 26 attack combos and assign each species its race attack (資料18) */
export function applyAttacks(records) {
  records.push(...attackRecords());
  const counts = {};
  for (const r of records) {
    if (r.kind !== 'species') continue;
    const a = attackFor(r.data);
    r.data.combo_definition_id = `atk_${a}`;
    counts[a] = (counts[a] ?? 0) + 1;
  }
  return counts;
}
