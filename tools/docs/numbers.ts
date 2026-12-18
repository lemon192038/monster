// ゲーム数値資料の生成: `npx tsx tools/docs/numbers.ts` → docs/ゲーム数値資料.md
// 数値は本番と同じ content/seed/starter.json と DEFAULT_CONFIG（本番の game_config は上書きなし）から読む。
import { readFileSync, writeFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { DEFAULT_CONFIG as C, FIXED_RULES } from '../../packages/shared/src/config.ts';
import { STAT_KEYS, ELEMENT_LABELS, MOVEMENT_LABELS, WEATHER_LABELS, EXISTENCE_RANK_LABELS } from '../../packages/shared/src/types.ts';
import { expToNext } from '../../packages/shared/src/rules/stats.ts';
import { attackInterval, moveSpeed, skillDamageScale } from '../../packages/shared/src/rules/combat.ts';
import { expandPacks } from '../../packages/shared/src/content/packs.ts';

/* eslint-disable @typescript-eslint/no-explicit-any */
const root = join(dirname(fileURLToPath(import.meta.url)), '../..');
const recs: { kind: string; id: string; status: string; data: any }[] = JSON.parse(readFileSync(join(root, 'content/seed/starter.json'), 'utf8'));
const live = recs.filter((r) => !(r.kind === 'revival_profile' && r.id !== 'revival_full'));
const by = (k: string) => live.filter((r) => r.kind === k).map((r) => r.data);
const species = by('species'), enemies = by('enemy'), items = by('item'), regions = by('region'), dungeons = by('dungeon');
const evolutions = by('evolution'), skills = by('skill'), cats = by('category'), achievements = by('achievement'), titles = by('title'), events = by('event'), combos = by('combo');
const SP = new Map(species.map((s) => [s.species_id, s]));
const IT = new Map(items.map((s) => [s.item_id, s]));
const EN = new Map(enemies.map((s) => [s.enemy_id, s]));
const RG = new Map(regions.map((s) => [s.region_id, s]));
const DG = new Map(dungeons.map((s) => [s.dungeon_id, s]));
const CAT = new Map(cats.map((c) => [c.category_id, c.display_name]));
const SKN = new Map(skills.map((s) => [s.skill_id, s.display_name]));
const packs = expandPacks(by('skill_pack') as any);

const out: string[] = [];
const p = (...l: string[]) => out.push(...l);
const esc = (s: unknown) => String(s ?? '').replace(/\|/g, '／').replace(/\n/g, ' ');
const table = (head: string[], rows: unknown[][]) => { p('| ' + head.join(' | ') + ' |', '|' + head.map(() => '---').join('|') + '|', ...rows.map((r) => '| ' + r.map(esc).join(' | ') + ' |'), ''); };
const pct = (v: number) => `${Math.round(v * 10000) / 100}%`;
const el = (e: string) => (ELEMENT_LABELS as any)[e] ?? e;
const itemName = (id: string) => IT.get(id)?.display_name ?? id;
const spName = (id: string) => SP.get(id)?.display_name ?? id;
const enName = (id: string) => EN.get(id)?.display_name ?? id;
const stats = (s: any) => STAT_KEYS.map((k) => s?.[k] ?? 0);
const STAT_HEAD = ['HP', 'MP', '攻撃', '防御', '魔攻', '魔防', '速度', '運'];
const sec = (ms: number) => `${Math.round(ms / 100) / 10}秒`;
const CLASS: Record<string, string> = { normal: '通常', rare: '希少', region_boss: '地域ボス', dungeon_boss: 'ダンジョンボス', divine: '神格ボス' };

p('# 生物進化ゲーム 数値資料', '', `生成日: ${new Date().toISOString().slice(0, 10)}（本番公開中のデータと同じ内容から自動生成）`, '',
  '本番の調整値（game_config）は初期値のままで、上書きはありません。この資料の数値は `tools/docs/numbers.ts` で作り直せます。', '');

// ---------------------------------------------------------------- 目次
p('## 目次', '', '1. データ件数', '2. 固定ルール', '3. 成長（レベル・経験値・ステータス）', '4. 戦闘の計算式', '5. 回復・状態異常・死亡', '6. ワールド・時間・天候', '7. 進化・核交換', '8. 神格の試練', '9. 地域', '10. ダンジョン', '11. ボス', '12. 敵一覧', '13. アイテム', '14. 進化核の入手先', '15. 種族一覧', '16. 進化経路', '17. スキル', '18. 通常攻撃（コンボ）', '19. 実績・称号・イベント', '');

// ---------------------------------------------------------------- 1
p('## 1. データ件数', '');
table(['種類', '件数'], [
  ['種族', species.length], ['敵', enemies.length], ['アイテム', items.length], ['うち進化核', items.filter((i) => i.item_id.startsWith('item_core')).length],
  ['進化経路', evolutions.length], ['スキル（個別定義）', skills.length], ['スキル（資料20のパックから展開）', packs.skills.length], ['スキルレシピ', packs.recipes.length],
  ['地域', regions.length], ['ダンジョン', dungeons.length], ['通常攻撃コンボ', combos.length], ['実績', achievements.length], ['称号', titles.length], ['イベント', events.length],
]);

// ---------------------------------------------------------------- 2
p('## 2. 固定ルール', '', '管理画面からも変更できない確定ルールです。', '');
const FR: Record<string, string> = {
  max_level: '最大レベル', evolution_unlock_level: '進化解放レベル', stat_points_per_level: '1レベルごとのステータスポイント', skill_points_per_level: '1レベルごとのスキルポイント',
  skill_slots: 'スキル装備枠', party_max_members: 'パーティ最大人数', party_experience_distribution: 'パーティの経験値分配', world_drop_claim_policy: 'ドロップの取得',
  friend_limit: 'フレンド上限', player_collision: 'プレイヤー同士の衝突', nameplate_visibility: '名前の表示', synthesis_min: '合成に使うスキル数（最小）', synthesis_max: '合成に使うスキル数（最大）',
  start_species_id: '開始種族', pvp_toggle_scope: 'PvP切替の範囲', pvp_off_is_untargetable: 'PvP OFFは攻撃対象外', duel_requires_acceptance: '決闘は相手の承認が必要', duel_penalty: '決闘の罰則',
  pvp_ranking: 'PvPランキング', escape_policy: '逃走', parry_button: 'パリィ専用ボタン', grade_down_carry_percent: 'グレードダウン時に引き継ぐ能力（%）',
};
const FV: Record<string, string> = { equal: '均等', first_touch: '最初に触れた人', disabled: 'なし', nearby_only: '近くのみ', primordial_life: '原始生命体', global: '全体', none: 'なし', always_success: '必ず成功', true: 'あり', false: 'なし' };
table(['項目', '値'], Object.entries(FIXED_RULES).map(([k, v]) => [FR[k] ?? k, FV[String(v)] ?? v]));

// ---------------------------------------------------------------- 3
const pr = C.progression;
p('## 3. 成長（レベル・経験値・ステータス）', '',
  `- 次のレベルまでの経験値 = floor(${pr.exp_base} × レベル^${pr.exp_exponent})`,
  `- 上限を超えた経験値: ${pr.overflow_exp_policy === 'discard' ? '捨てる' : '持ち越す'}`, `- レベルアップ時の全回復: ${pr.heal_on_level_up ? 'あり' : 'なし'}`,
  '- 能力値 = floor((種族の初期値 + 種族の成長値 × (レベル − 1) + グレードダウンの引き継ぎ + 振ったポイント × 1ポイントの価値) × (1 + パッシブ% / 100))',
  `- 1ポイントの価値: ${STAT_KEYS.map((k, i) => `${STAT_HEAD[i]} ${pr.stat_point_value[k]}`).join(' / ')}`,
  `- Lv.100までに振れるポイント: ${99 * FIXED_RULES.stat_points_per_level}（スキルポイントは ${99 * FIXED_RULES.skill_points_per_level}）`, '');
let cum = 0;
const lvRows: unknown[][] = [];
for (let l = 1; l < 100; l++) { const n = expToNext(l, C); if ([1, 2, 5, 10, 20, 30, 40, 49, 50, 60, 70, 80, 90, 99].includes(l)) lvRows.push([l, n.toLocaleString(), (cum + n).toLocaleString()]); cum += n; }
table(['レベル', '次のレベルまで', 'Lv.1からの合計'], lvRows);

// ---------------------------------------------------------------- 4
const c = C.combat;
p('## 4. 戦闘の計算式', '', '### ダメージ', '',
  '- ダメージ = floor(威力 × 攻撃側の能力値 × (100 / (100 + 防御側の能力値)) × 属性倍率 × 会心倍率 × その他の倍率)、最低1',
  `  - 物理（攻撃）は防御、魔法（魔攻）は魔防で受けます。防御定数は ${c.defense_constant}`,
  `- 会心率 = ${pct(c.crit_base)} + 運 × ${pct(c.crit_per_luck)}（最大75%）、会心倍率 ×${c.crit_multiplier}`,
  `- 属性: 弱点・有利属性は ×${c.weak_multiplier}。耐性は (1 − 耐性値) を掛けます（最大90%軽減、マイナスは被ダメージ増加）`,
  `  - 有利: ${c.strong_affinity.map(([a, b]) => `${el(a)}→${el(b)}`).join('、')}`, `  - 相互に有利: ${c.special_affinity.map(([a, b]) => `${el(a)}⇔${el(b)}`).join('、')}`,
  `- PvP・決闘のダメージ: ${c.pvp_damage_percent}%`,
  `- パーティ人数による敵の強化: 1人増えるごとに HP +${pct(c.party_enemy_hp_scale)}、攻撃 +${pct(c.party_enemy_attack_scale)}`, '',
  '### スキルの威力', '',
  `- 1回の使用で、通常攻撃の (クールダウン秒 × ${c.skill_cd_factor} + ${c.skill_base_seconds}) 秒分（1秒あたり威力 ${c.skill_ref_dps}）に相当するダメージになるよう調整されます。`,
  `- スキル自体の威力で (合計威力 / ${c.skill_ref_power})^${c.skill_power_spread} を掛け、×${c.skill_power_min}〜×${c.skill_power_max} に収めます。全体倍率 ×${c.skill_power_multiplier}`,
  `- 防御スキルの終了時の攻撃・回避スキルの反撃: スキル1回分の ${pct(c.skill_secondary_share)}。パッシブの追撃: ×${c.passive_bonus_multiplier}`,
  '- 回復スキルは使った瞬間に全量を回復します。スキルは近くの敵へ自動で狙いを付けます。', '',
  '### 行動', '');
table(['項目', '値'], [
  ['通常攻撃の間隔', `最短 ${c.attack_interval_min_ms}ms〜最長 ${c.attack_interval_max_ms}ms。速度1につき ${pct(c.speed_interval_factor)} 短縮（最大 ${pct(c.speed_interval_max_reduction)}）`],
  ['例: 基本硬直500msの攻撃', `速度0: ${attackInterval(500, 0, C)}ms / 速度50: ${attackInterval(500, 50, C)}ms / 速度100: ${attackInterval(500, 100, C)}ms / 速度200: ${attackInterval(500, 200, C)}ms`],
  ['コンボの入力受付', `${c.combo_input_window_ms}ms`], ['移動速度', `${c.base_move_speed} + 速度 × ${c.move_speed_per_speed}（最大 ${c.max_move_speed}）マス/秒。例: 速度100で ${moveSpeed(100, C)}`],
  ['回避', `距離 ${c.dodge_distance}マス、無敵 ${c.dodge_invulnerability_ms}ms、再使用 ${c.dodge_cooldown_ms}ms`],
  ['パリィ', `敵の攻撃が当たる直前 ${c.parry_window_ms}ms（通信の遅れ ${c.parry_latency_tolerance_ms}ms を許容）に攻撃入力。反撃威力 ×${c.parry_counter_power}、${sec(c.parry_chain_window_ms)}以内に最大 ${c.parry_chain_limit} 回`],
  ['溜め攻撃', `溜めの上限は 30（暗き天を照らす者の「紫天照射（溜め）」は上限なし）。射程は最大 ${c.charge_range_max} 倍`],
  ['逃走', `必ず成功。敵の敵対は ${sec(c.escape_aggro_drop_ms)} 解除（その間に攻撃すると即座に再敵対）`],
  ['状態異常の蓄積', `しきい値 ${c.build_threshold}、毎秒 ${c.build_decay_per_sec} 減少、効果時間 ${sec(c.build_duration_ms)}`],
  ['サーバーの更新頻度', `毎秒 ${c.tick_hz} 回`],
]);

// ---------------------------------------------------------------- 5
const rc = C.recovery;
p('## 5. 回復・状態異常・死亡', '');
table(['項目', '値'], [
  ['自然回復（戦闘外）', `HP 毎秒 ${rc.hp_regeneration_percent_per_sec}%、MP 毎秒 ${rc.mp_regeneration_percent_per_sec}%（被弾・攻撃後 ${sec(rc.combat_regen_suppression_ms)} は止まる）`],
  ['オフライン中', rc.offline_regeneration_policy === 'full' ? '次のログイン時に全回復' : 'なし'],
  ['毒 / 火傷 / 出血', `${sec(rc.status_tick_ms)}ごとに最大HPの ${rc.poison_percent_per_tick}% / ${rc.burn_percent_per_tick}% / ${rc.bleed_percent_per_tick}%`],
  ['死亡時（復活アイテムなし）', '習得済みスキルを1つランダムに失い、拠点で再開。レベル・能力・所持品・図鑑は残る'],
  ['復活アイテム', '完全再生の核のみ（死亡直前の状態へ完全に復元）。復活方法の選択は ' + rc.respawn_choice_timeout_sec + ' 秒'],
  ['ダンジョンでの死亡', '所持品の一部を失う（ダンジョンごとの割合。下の表を参照）'],
  ['パーティの経験値共有範囲', `${C.party.exp_share_radius}マス以内の仲間で均等`],
]);

// ---------------------------------------------------------------- 6
const w = C.world;
p('## 6. ワールド・時間・天候', '');
table(['項目', '値'], [
  ['1日の長さ', `${w.day_cycle_minutes}分（${w.day_periods.map((d) => `${({ morning: '朝', day: '昼', evening: '夕', night: '夜' } as any)[d.period]} ${Math.round(d.start_fraction * w.day_cycle_minutes)}分〜`).join('、')}）`],
  ['天候の切り替わり', `${w.weather_period_minutes}分ごと（地域ごとの重みで抽選）`],
  ['ドロップの残り時間', `${w.world_drop_lifetime_sec}秒（最初に触れた人が取得）`],
  ['スキルレシピのドロップ率', `通常の敵 ${pct(w.recipe_drop_chance)}、ボス ${pct(w.recipe_drop_chance_boss)}`],
  ['1地域に同時に出る敵の上限', `${w.max_enemies_per_instance}体（モンスターハウスは各階の数まで）`], ['1地域の同時接続', `${w.region_instance_limit}人`],
  ['敵の出現の更新', `${sec(w.spawn_update_interval_ms)}ごと`], ['名前が見える距離', `${w.nameplate_radius}マス`],
  ['拠点でしかできないこと', '進化、グレードダウン、能力の振り直し、スキル習得、合成、装備変更、手動セーブ（過去の種族へ戻る、核交換所での交換も同様）'],
  ['チャット', `${C.social.chat_max_length}文字まで、1分に ${C.social.chat_rate_per_minute} 回、保存 ${C.social.chat_retention_days} 日`],
  ['離席表示', `${C.social.away_after_sec}秒操作なし`],
]);

// ---------------------------------------------------------------- 7
p('## 7. 進化・核交換', '',
  `- Lv.${FIXED_RULES.evolution_unlock_level}以上で、条件を満たした種族へ進化できます。進化後は Lv.1、振ったポイントはリセット、スキルポイントで覚えたスキルと合成スキル（と固有スキル）だけが残ります。進化素材以外の持ち物は残ります。`,
  '- すべての種族から、共通初期生命体・夢界神（ヒュプノス）・旧神（クトゥルフ）・暗き天を照らす者・トールへ進化できます（神格は各神核が必要）。',
  '- 過去に進化したことのある種族へは、何レベルでも Lv.1 で戻れます（アイテム不要、拠点のみ）。',
  `- グレードダウン: 下位の種族に戻り、今の能力の ${FIXED_RULES.grade_down_carry_percent}% を引き継ぎます。`,
  '- 隠し進化（資料16の特殊ルート180種）は1段上のTIERの通常種と同じ強さです（TIER4の隠し進化はTIER5の神格と同等）。神格の種族はTIER5で、TIER4の最大値を上回ります。', '',
  '### 核交換所（草原の拠点）', '',
  '- 同じランクの進化核2個、または1つ上のランクの進化核1個を渡すと、そのランクの好きな進化核を1個受け取れます。',
  '- ランク（レア度）: N < R < SR < SSR < UR < LR < EX', '- 神格の核（ヒュプノス・クトゥルフ・暗天・トール）は渡せず、受け取れません。', '');
const coreByRarity: Record<string, number> = {};
for (const i of items) if (i.item_id.startsWith('item_core')) coreByRarity[i.rarity] = (coreByRarity[i.rarity] ?? 0) + 1;
table(['ランク', '進化核の種類数'], ['N', 'R', 'SR', 'SSR', 'UR', 'LR', 'EX'].map((r) => [r, coreByRarity[r] ?? 0]));

// ---------------------------------------------------------------- 8
p('## 8. 神格の試練', '', '4つの試練はすべて常設（期間なし）です。討伐するたびに各神核を1個獲得します。', '');
const divine = enemies.filter((e) => e.enemy_class === 'divine' && e.base_stats.hp > 5000);
table(['ボス', 'Lv', ...STAT_HEAD, '弱点', '耐性', '経験値', '特徴'], divine.map((e) => [e.display_name, e.level_range[0], ...stats(e.base_stats), (e.weaknesses ?? []).map(el).join('・'),
  Object.entries(e.resistances ?? {}).map(([k, v]) => `${el(k)} ${pct(v as number)}`).join('・'), e.exp_reward,
  [e.idle_regen ? `攻撃されない${sec(e.idle_regen.after_ms)}後から毎秒${e.idle_regen.percent_per_sec}%回復` : '', e.lethal_unless_mdef_alloc ? `魔防に${e.lethal_unless_mdef_alloc}ポイント以上振っていないと全攻撃が即死` : '', e.awakening ? '覚醒させるまでHPが減らない' : ''].filter(Boolean).join('。')]));
const KL: Record<string, string> = {
  skill_resist_percent: '《神に謁見せしもの》で軽減する精神干渉（%）', skill_threshold_delay: '同スキルで認識異常が遅れる量（SAN）', mdef_threshold: 'この魔法防御未満だとSAN上昇が増える',
  low_mdef_multiplier: '魔法防御が足りないときのSAN上昇倍率', luck_resist_percent_per_point: '運1あたりのSAN上昇軽減（%）', luck_resist_cap_percent: '運による軽減の上限（%）',
  first_sight: 'ボスを初めて視認 +', attack: 'ボスを攻撃するたび（スキルなし）+', ability_default: 'ボスの特殊能力を受ける +', phantom: '幻影 +', tablet: '石碑の調査 +',
  domain_floor: '神格領域になる区画（階）', domain_per_min: '神格領域にいる間 毎分 +', aura_radius: '精神汚染の範囲（マス）', aura_per_sec: '精神汚染の範囲内 毎秒 +',
  gaze_per_sec: '視線を受けている間 毎秒 +', gaze_range: '視線の届く距離（マス）', entry_min_mdef: '入場に必要な魔法防御', wrong: '誤った観測 +', wrong_cap_per_floor: '誤答で加算される回数の上限（区画ごと）',
  correct: '正しい観測 −', stabilizer: '観測安定装置 −', safe_per_sec: '安全地帯で 毎秒 −', fake_weakpoint: '偽りの弱点を攻撃 +',
  per_hit: '雷を受けるたび +', decay_per_sec: '毎秒の減少', high: '「高」になる値（雷の被ダメージ増加）', high_damage_percent: '「高」のときの雷被ダメージ増加（%）', overload_ms: '帯電過多（100）の持続（ms）',
  overload_power: '帯電過多の放電の威力', overload_radius: '放電の範囲（マス）', rod_amount: '避雷柱で下がる量', rod_cooldown_ms: '避雷柱の再使用（ms）',
};
const trialRows: unknown[][] = [];
const trialDetail: [string, unknown[][]][] = [];
for (const [name, did, core] of [['ヒュプノスの試練', 'dungeon_hypnos_dream', 'item_core_hypnos'], ['クトゥルフの試練', 'dungeon_cthulhu_rlyeh', 'item_core_cthulhu'], ['暗き天を照らす者の試練', 'dungeon_skyeye_trial', 'item_core_skyeye'], ['トールの試練', 'dungeon_thor_trial', 'item_core_thor']] as const) {
  const d = DG.get(did); if (!d) continue;
  trialRows.push([name, d.name, `${d.floor_count}区画`, RG.get(d.region_id)?.name ?? d.region_id, itemName(core), d.sanity ? 'SAN値（100で失敗）' : d.charge ? '雷電支力（0〜100）' : '夢幻不滅（覚醒条件4つ）']);
  const sys = d.sanity ?? d.charge;
  if (sys) trialDetail.push([`${name}の${d.sanity ? 'SAN値' : '雷電支力'}`, Object.entries(sys).filter(([, v]) => typeof v === 'number').map(([k, v]) => [KL[k] ?? k, v])]);
}
table(['試練', 'ダンジョン', '構成', '入口の地域', '報酬', '特殊なシステム'], trialRows);
for (const [t, rows] of trialDetail) { p(`### ${t}`, ''); table(['項目', '値'], rows); }
p('- 暗き天を照らす者の試練は魔法防御300未満だと入れません。SAN値が100になると死亡せず入口に戻され、その試練の進み具合だけが最初からになります。', '- クトゥルフの試練は SAN値100で発狂して失敗します。', '- トールの試練は制限時間15分。エル・トールは当たると即死（HPが減るほど間隔が短くなる、最短7.5秒）。', '');

// ---------------------------------------------------------------- 9
p('## 9. 地域', '');
table(['地域', '広さ', '出現する敵（同時の上限）', 'ボス', 'ダンジョン入口', '移動条件', 'PvP'], regions.map((r) => [r.name, `${r.width}×${r.height}`,
  (r.spawn_rules ?? []).map((s: any) => `${enName(s.enemy_id)}(${s.max})`).join('、'), (r.boss_points ?? []).map((b: any) => enName(b.enemy_id)).join('、'),
  (r.dungeon_entrances ?? []).map((d: any) => DG.get(d.dungeon_id)?.name ?? d.dungeon_id).join('、'),
  Object.entries(r.movement_requirements ?? {}).map(([k, v]) => `${k}: ${(v as string[]).map((m) => (MOVEMENT_LABELS as any)[m] ?? m).join('/')}`).join('、') || '-', r.pvp_allowed ? '可' : '不可']));
p('天候の出やすさ（重み）', '');
table(['地域', '天候'], regions.map((r) => [r.name, (r.weather_profile ?? []).map((w: any) => `${(WEATHER_LABELS as any)[w.weather_id] ?? w.weather_id} ${w.weight}`).join('、')]));

// ---------------------------------------------------------------- 10
p('## 10. ダンジョン', '');
table(['ダンジョン', '地域', '階数', '死亡時の損失', 'ボス（階）', '初回・毎回の踏破報酬'], dungeons.map((d) => [d.name, RG.get(d.region_id)?.name ?? d.region_id, d.floor_count, `${d.death_item_loss_percent ?? C.death.default_dungeon_item_loss_percent}%`,
  d.floors.filter((f: any) => f.boss_enemy_id).map((f: any) => `${enName(f.boss_enemy_id)}(${f.floor})`).join('、') || '-',
  d.floors.flatMap((f: any) => (f.first_clear_reward ?? []).map((x: any) => `${itemName(x.item_id)}×${x.qty}`)).join('、') || '-']));
p('- 踏破報酬は踏破するたびにもらえます（2026-12-16 以降）。', '- モンスターハウス: 全100層、1階ごとに敵が5体増加（1階5体〜100階500体）。', '');

// ---------------------------------------------------------------- 11
p('## 11. ボス', '', '地域ボス・ダンジョンボス・神格ボスの能力と攻撃です。攻撃の威力は通常攻撃1回を1.0とした倍率です。', '');
for (const e of enemies.filter((e) => e.enemy_class !== 'normal' && e.enemy_class !== 'rare')) {
  p(`### ${e.display_name}（${CLASS[e.enemy_class] ?? e.enemy_class}、Lv.${e.level_range.join('〜')}）`, '');
  table(STAT_HEAD.concat(['経験値', '再出現']), [[...stats(e.base_stats), e.exp_reward, `${e.respawn_sec}秒`]]);
  table(['攻撃', '威力', '属性', '予兆', '再使用'], (e.attacks ?? []).map((a: any) => [a.attack_id, a.power, el(a.element), `${a.windup_ms}ms`, `${a.cooldown_ms}ms`]));
  if (e.drops?.length) p('ドロップ: ' + e.drops.map((d: any) => `${itemName(d.item_id)} ${pct(d.chance ?? 1)}`).join('、'), '');
}

// ---------------------------------------------------------------- 12
p('## 12. 敵一覧', '', 'ボス以外の敵です（通常・希少）。', '');
const where = new Map<string, string[]>();
for (const r of regions) for (const s of r.spawn_rules ?? []) where.set(s.enemy_id, [...(where.get(s.enemy_id) ?? []), r.name]);
for (const d of dungeons) for (const f of d.floors) for (const s of f.spawn_rules ?? []) { const a = where.get(s.enemy_id) ?? []; if (!a.includes(d.name)) where.set(s.enemy_id, [...a, d.name]); }
table(['敵', '区分', 'Lv', ...STAT_HEAD, '経験値', '出現場所', 'ドロップ'], enemies.filter((e) => e.enemy_class === 'normal' || e.enemy_class === 'rare').map((e) => [e.display_name, CLASS[e.enemy_class], e.level_range.join('〜'), ...stats(e.base_stats), e.exp_reward,
  (where.get(e.enemy_id) ?? []).slice(0, 3).join('、') + ((where.get(e.enemy_id)?.length ?? 0) > 3 ? ' ほか' : ''), (e.drops ?? []).map((d: any) => `${itemName(d.item_id)} ${pct(d.chance ?? 1)}`).join('、')]));
p(`- 敵の能力はレベルが1上がるごとに基本値の stat_growth_percent%（多くは8%）ずつ上がります。`, '');

// ---------------------------------------------------------------- 13
p('## 13. アイテム', '', '進化核以外のアイテムです。', '');
table(['アイテム', 'レア度', '効果', '戦闘中', '所持上限'], items.filter((i) => !i.item_id.startsWith('item_core')).map((i) => [i.display_name, i.rarity, i.description, i.use_conditions?.in_combat ? '可' : '-', i.stack_limit || '無制限']));

// ---------------------------------------------------------------- 14
p('## 14. 進化核の入手先', '', '敵ドロップ（確率）と宝箱・踏破報酬です。核交換所でも交換できます（神格の核を除く）。', '');
const coreSrc = new Map<string, string[]>();
for (const e of enemies) for (const d of e.drops ?? []) if (String(d.item_id).startsWith('item_core')) coreSrc.set(d.item_id, [...(coreSrc.get(d.item_id) ?? []), `${e.display_name} ${pct(d.chance ?? 1)}`]);
for (const d of dungeons) for (const f of d.floors) for (const x of [...(f.first_clear_reward ?? []), ...(f.chests ?? []).flatMap((ch: any) => ch.items ?? [])]) if (String(x.item_id).startsWith('item_core')) coreSrc.set(x.item_id, [...(coreSrc.get(x.item_id) ?? []), `${d.name} ${f.floor}階`]);
table(['進化核', 'レア度', '入手先'], items.filter((i) => i.item_id.startsWith('item_core')).map((i) => [i.display_name, i.rarity, (coreSrc.get(i.item_id) ?? ['核交換所のみ']).join('、')]));

// ---------------------------------------------------------------- 15
p('## 15. 種族一覧', '', '初期値（Lv.1）と1レベルごとの成長値、Lv.100で振らなかった場合の値です。', '');
const lv100 = (s: any) => STAT_KEYS.map((k) => Math.floor(s.base_stats[k] + s.growth_profile[k] * 99));
for (const cat of [...new Set(species.map((s) => s.category_id))]) {
  p(`### ${CAT.get(cat) ?? cat}`, '');
  table(['種族', 'レア度', '存在格', '主属性', '移動', ...STAT_HEAD.map((h) => `${h}`), '成長（HP/MP/攻/防/魔攻/魔防/速/運）', 'Lv.100（HP/攻/魔攻/防/魔防）'],
    species.filter((s) => s.category_id === cat).map((s) => [s.display_name, s.rarity_tier, (EXISTENCE_RANK_LABELS as any)[s.existence_rank] ?? s.existence_rank, el(s.primary_attribute),
      (s.movement_traits ?? []).map((m: string) => (MOVEMENT_LABELS as any)[m] ?? m).join('・'), ...stats(s.base_stats), stats(s.growth_profile).join('/'),
      (() => { const v = lv100(s); return `${v[0]}/${v[2]}/${v[4]}/${v[3]}/${v[5]}`; })()]));
}

// ---------------------------------------------------------------- 16
p('## 16. 進化経路', '');
table(['進化元', '進化先', '必要Lv', '必要アイテム', 'その他の条件'], evolutions.map((v) => { const g = v.condition_group ?? {}; return [v.from_species_id === '*' || !v.from_species_id ? 'すべての種族' : spName(v.from_species_id), spName(v.to_species_id), g.minimum_level ?? '-',
  (g.required_items ?? []).map((x: any) => `${itemName(x.item_id)}×${x.qty}`).join('、') || '-',
  [...(g.visited_region_ids ?? []).map((r: string) => `${RG.get(r)?.name ?? r}に到達`), ...(g.conditions ?? []).map((x: any) => `${x.type}${x.value !== undefined ? ' ' + x.value : ''}`)].join('、') || '-']; }));

// ---------------------------------------------------------------- 17
p('## 17. スキル', '', '- 装備は4枠。MPとクールダウンを消費します。スキル枠には回復アイテム（回復草・大回復草・魔力の雫・浄化の実）も装備でき、1回使うと1秒待ちます。',
  `- 合成: レシピ必須、${FIXED_RULES.synthesis_min}〜${FIXED_RULES.synthesis_max}個のスキルを使用、素材は消費せず失敗しても失わない。`, '- 下の「実効倍率」は、そのスキルのダメージ威力に掛かる調整倍率（4章の式）です。', '');
const kind = (s: any) => [...new Set((s.effects ?? []).map((e: any) => e.type))].join('・');
const scaleOf = (s: any) => { const v = skillDamageScale(s, C); return (s.effects ?? []).some((e: any) => e.type === 'damage' || e.type === 'area_damage') ? Math.round(v * 100) / 100 : '-'; };
p('### 資料20のパックから展開したスキル（概要）', '');
const grp = new Map<string, any[]>();
for (const s of packs.skills) { const k = s.skill_id.startsWith('rc20') ? '合成スキル' : `SPスキル（${s.category?.split('・')[1] ?? ''}）`; grp.set(k, [...(grp.get(k) ?? []), s]); }
const rng = (a: number[]) => `${Math.min(...a)}〜${Math.max(...a)}`;
table(['分類', '件数', 'MP', 'クールダウン（秒）', '習得Lv', 'SP'], [...grp].map(([k, a]) => [k, a.length, rng(a.map((s) => s.mp_cost)), rng(a.map((s) => s.cooldown_ms / 1000)), rng(a.map((s) => s.min_level ?? 1)), rng(a.map((s) => s.sp_cost ?? 0))]));
p('### 個別定義のスキル', '');
table(['スキル', '分類', '属性', 'MP', 'クールダウン', '習得', '効果の種類', '実効倍率', '説明'], skills.map((s) => [s.display_name, s.category, el(s.attribute), s.mp_cost, sec(s.cooldown_ms),
  s.sp_cost ? `SP${s.sp_cost}（Lv.${s.min_level}）` : (s.acquisition_methods ?? []).join('・'), kind(s), scaleOf(s), s.description]));

// ---------------------------------------------------------------- 18
p('## 18. 通常攻撃（コンボ）', '', '各段の威力（通常攻撃1回=1.0）と硬直です。種族ごとにどのコンボを使うかが決まっています。', '');
table(['コンボ', '使う種族数', '段数', '各段の威力', '各段の硬直(ms)'], combos.map((cb) => [cb.combo_definition_id, species.filter((s) => s.combo_definition_id === cb.combo_definition_id).length, cb.steps.length,
  cb.steps.map((s: any) => s.power + (s.charge ? '（溜め）' : '')).join(' → '), cb.steps.map((s: any) => s.recovery_ms).join(' / ')]));

// ---------------------------------------------------------------- 19
p('## 19. 実績・称号・イベント', '');
table(['実績', '条件', '報酬の称号'], achievements.map((a) => [a.display_name, a.description, (a.reward_title_ids ?? []).map((t: string) => titles.find((x) => x.title_id === t)?.display_name ?? t).join('、')]));
table(['イベント', '期間', '地域', 'ボス', '報酬'], events.map((e) => [e.name, e.end_at?.startsWith('9999') ? '常設' : `${e.start_at}〜${e.end_at}`, (e.region_ids ?? []).map((r: string) => RG.get(r)?.name ?? r).join('、'),
  (e.boss_ids ?? []).map(enName).join('、'), (e.reward_items ?? []).map((x: any) => `${itemName(x.item_id)}×${x.qty}`).join('、')]));

writeFileSync(join(root, 'docs/ゲーム数値資料.md'), out.join('\n') + '\n');
console.log('lines', out.length, 'skills', SKN.size);
