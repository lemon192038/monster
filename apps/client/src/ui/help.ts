// Optional help (spec: 操作チュートリアル / ヘルプ・用語集). Not a quest or story: shown once briefly, re-openable from settings.
// Contains only general explanations; never names hidden evolutions, undiscovered species or recipe answers.
import { dialog, h } from './dom.ts';

const CONTROLS: [string, string][] = [
  ['移動', '左下のスティック（キーボード: WASD / 矢印）'],
  ['攻撃', '攻撃ボタン。押し続けると連続攻撃（J / Space）'],
  ['回避', '回避ボタン。短い無敵時間があります（K / Shift）'],
  ['スキル', '右下の4つの枠。MPとクールダウンを消費します（1〜4）'],
  ['パリィ', '専用ボタンはありません。敵の攻撃が当たる直前に攻撃を入力すると発生します'],
  ['調べる・入場', '近くに対象があると画面右下に表示されます（E）'],
  ['メニュー', 'ステータス・スキル・進化・アイテム・図鑑など（M）'],
  ['チャット', 'エリア・個人・パーティ（Enter）'],
];

const GLOSSARY: [string, string][] = [
  ['ステータス', 'HP、MP、攻撃、防御、魔法攻撃、魔法防御、速度、運の8種類。レベルが1上がるごとにステータスポイント10を配分できます。'],
  ['スキルポイント', 'レベルが1上がるごとに3得られ、スキルの習得に使います。'],
  ['進化', 'Lv.50で解放されます。条件を満たした候補だけが表示されます。進化後はLv.1に戻り、配分はリセットされ、スキルポイントで習得したスキルと合成スキルだけを引き継ぎます。'],
  ['グレードダウン', '下位の種族に戻ります。現在の能力の一部が引き継がれます。'],
  ['属性', '攻撃や種族に付く性質です。相性によってダメージが増減します。'],
  ['レシピ・合成', 'レシピを持っていると2〜5個のスキルを合成できます。素材のスキルは消費されず、失敗しても何も失いません。'],
  ['状態異常', '毒や麻痺などの一時的な効果です。HUDに表示され、時間経過やアイテムで解除できます。'],
  ['死亡・復活', 'HPが0になると死亡します。復活アイテムがあれば復活方法を選べます。ない場合は習得済みスキルを1つランダムに失って拠点で再開します。レベル・能力・所持品・図鑑は残ります。'],
  ['ドロップ', '敵が落としたアイテムは最初に触れたプレイヤーが取得します。'],
  ['パーティ', '最大4人。近くにいるメンバーで経験値を均等に分け合います。'],
  ['PvP', 'ONにしたプレイヤー同士だけが戦えます。拠点では切り替えられます。'],
  ['決闘', '相手が承認すると始まります。勝敗による経験値・アイテムの増減はありません。'],
  ['図鑑', '出会った種族が登録されます。未発見の種族は表示されません。'],
  ['拠点', '休息、手動セーブ、PvP切り替えなどができる安全な場所です。'],
];

const SEEN_KEY = 'monster-help-seen-v1';

export function openHelp() {
  const table = (rows: [string, string][]) => h('table', null, h('tbody', null, rows.map(([k, v]) => h('tr', null, h('th', { style: 'white-space:nowrap;vertical-align:top' }, k), h('td', null, v)))));
  return dialog('操作説明・用語集', h('div', { class: 'scroll', style: 'max-height:60vh' }, h('h3', null, '操作'), table(CONTROLS), h('h3', null, '用語'), table(GLOSSARY)), [{ label: '閉じる', value: 'ok', kind: 'primary' }]);
}

/** Short first-time hint; never blocks exploration (closes on any button). */
export async function maybeShowFirstHelp() {
  try { if (localStorage.getItem(SEEN_KEY)) return; localStorage.setItem(SEEN_KEY, '1'); } catch { return; }
  const r = await dialog('はじめに', h('div', null, h('p', null, '左下のスティックで移動し、右下のボタンで攻撃・回避・スキルを使います。'), h('p', { class: 'muted' }, '詳しい説明はメニューの「設定」からいつでも見られます。')),
    [{ label: '詳しく見る', value: 'more' }, { label: '閉じる', value: 'ok', kind: 'primary' }]);
  if (r === 'more') await openHelp();
}
