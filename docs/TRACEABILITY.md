# 仕様対応表

仕様正本 `docs/spec/01_完全実装仕様書.md` の章と、実装箇所・テストの対応です。

- テスト略号: U = 単体（`packages/shared/test/rules|world|content|release.test.ts`）、I = 統合（`tests/integration/api.test.ts`、Worker + DB 実接続）、E = iPad E2E（`tests/e2e/play.mjs`）
- 状態: 済 = 実装しテストで確認 / 済(画面) = 実装し E2E またはスクリーンショットで確認 / 基盤 = 仕組みは実装、資料に数値がないためデータは draft / 未 = 未実装 / 未検証 = 実装はあるが規模の検証ができていない

| 章 | 内容 | 主な実装箇所 | テスト | 状態 |
|---|---|---|---|---|
| §2, §60, §90 | iPad 横画面・タッチ、仮想スティック（360度・広いタッチ領域）、キーボード、HUD/操作/文字サイズ | `apps/client/src/game/input.ts`, `game.ts`, `menu/settings.ts`, `settings.ts` | E（タッチ移動、斜め移動、任意角度の移動、スティック領域、予測移動の滑らかさ、回転、各タブ）, U（全方向の速度一定 §394、不正な角度は8方向へ） | 済(画面) |
| §3, §19, §104–106 | 基本ループ、拠点（休息・手動セーブ・PvP切替）、オートセーブ | `sim/world.ts`（base_only_actions, save）, `do/AreaRoom.ts`（flush） | U（拠点限定操作）, I | 済 |
| §4, §34, §58 | 全員同じ原始生命体から開始、名前と体色のみ選択 | `rules/character.ts` newCharacter, `routes/characters.ts` create | U, I（余分な項目を拒否、冪等作成）, E | 済 |
| §5, §35, §36, §90 | Lv.100 上限、1 レベルごとにステータスポイント10・スキルポイント3、8 ステータス配分、再配分 | `rules/stats.ts`, `rules/character.ts`, `config.ts` FIXED_RULES | U, I（負数・巨大数・小数・未知キー・旧version・再送） | 済 |
| §6, §37, §88–89, §99–100 | Lv.50 進化、条件を満たした候補のみ表示、Lv.1・配分リセット・SP習得/合成スキルのみ保持・素材以外の所持品保持、グレードダウン、進化履歴 | `rules/character.ts` evolve / gradeDown, `rules/conditions.ts` | U, I（進化の全条件） | 済 |
| §7, §38, §66, §101 | スキル無制限所持、装備 4 枠、MP＋クールダウン、射程・範囲、取得履歴 | `rules/combat.ts`, `sim/world.ts` useSkill, `routes/characters.ts` | U, I, E（4 枠表示） | 済 |
| §8, §38 | 合成 2〜5 個、レシピ必須、素材非消費、失敗時も消費なし | `rules/character.ts` synthesize | U, I | 済 |
| §9, §94–95 | 属性・相性・耐性 | `rules/combat.ts` | U | 済 |
| §10, §39, §62–65 | リアルタイム手動戦闘、自動攻撃なし、攻撃・回避・スキル4枠、コンボ、回避無敵、パリィ（専用ボタンなし・攻撃入力のタイミング） | `sim/world.ts`, `rules/combat.ts`, `game/game.ts` | U（予兆後の被弾、回避無敵、パリィ）, E（パリィボタンが存在しない） | 済 |
| §11, §40, 敵AI各節 | 敵 AI（索敵・追跡・逃走・休止・集団）、予兆、ボスフェーズ・召喚、再出現 | `sim/world.ts` think / phases / spawnRules | U | 済 |
| §12, §41, §67–68, §102–103 | HP・状態異常・回復、死亡は一度だけ処理、復活アイテム選択、未所持時は習得済みスキルを1つランダムに失い拠点で再開（2026-12-14 オーナー決定）、図鑑保持、ダンジョン死亡時の所持品損失 | `rules/character.ts` death / revive, `sim/world.ts` | U（死亡一回、復活、スキル1つ喪失・固有スキル保護、ダンジョン損失） | 済 |
| §13, §71, ゲーム内時計・天候 | 時間帯・天候、出現条件への反映 | `sim/world.ts` clock | U | 済 |
| §13, 移動能力・地形ダメージ | 移動特性による地形制限、地形ダメージ | `mapgen.ts`, `sim/world.ts` | U（移動特性） | 済 |
| §14, §72–75, §43 | マップ生成（到達可能性検証）、宝箱（キャラクターごと一回）、探索記録、エリア遷移、ダンジョン階層・到達階からの開始 | `mapgen.ts`, `sim/world.ts`, `routes/world.ts` dungeons | U（到達可能性、遷移、到達階制限、未探索マスク） | 済 |
| §15, §42, §78, §96–97 | ドロップ抽選、ワールドドロップ先着取得、消滅、スタック | `sim/world.ts` drops | U（同時接触で一人だけ取得） | 済 |
| §16, §42, §76–77 | パーティ最大 4 人、招待・承諾・離脱・リーダー移譲、経験値均等分配（端数は決定的） | `do/SocialHub.ts`, `routes/social.ts`, `sim/world.ts` | U（均等分配）, I（4 人上限、移譲） | 済 |
| §17, §44, §79–80 | PvP ON/OFF（双方 ON のみ）、決闘は承認制・無罰則・HP復元 | `sim/world.ts` duel*, `routes/world.ts` duels | U（PvP、決闘）, I（承認・二重承諾拒否・降参・無罰則） | 済 |
| §18, §45, §81–84 | フレンド 100 人、申請・承諾・削除、ブロック（全遮断）、エリア/個人/パーティチャット、在席、プロフィール（称号・装飾・画像審査） | `routes/social.ts`, `do/SocialHub.ts`, `routes/account.ts`, `routes/media.ts` | I（申請・在席・個人チャット・ブロック） | 済 |
| §20, §49, §87, §108 | UI（リスト・タブ・表・パネル）、音声 4 系統（BGM・効果音・環境音・UI音）、ドット絵（整数倍・最近傍） | `apps/client/src/style.css`, `game/audio.ts`, `game/sprites.ts`, `game/render.ts` | E（音声アンロック、スクリーンショット） | 済(画面) |
| §21, §50, §85 | イベント基盤（期間・地域変化・出現上書き・報酬）、2 段階承認、未承認は非公開 | content kind `event`, `routes/admin.ts`, `sim/world.ts` spawnRules | U（公開時の検証）, I（レビュー前の公開を拒否） | 基盤（個別イベントは後日共同作成。公開中イベントなし） |
| §22, §29 | TypeScript、iPad Safari、Cloudflare Workers + Durable Objects、Supabase Auth / Postgres / RLS | リポジトリ全体 | typecheck, build | 済 |
| §23, §32, 通信レート制限 | サーバー権威、command_id 冪等、expected_version、レート制限、WebSocket 接続券（60 秒・用途別・HMAC） | `ctx.ts`, `repo.ts`, `commands.ts`, `rate_hit()`, `auth.ts` | I（偽造・用途違いの接続券、同時送信、旧version） | 済 |
| §24, §31, §47, §86, §110–112 | DB テーブル・RLS、管理コンソール（コンテンツ CRUD、検証、レビュー・公開・停止・終了・アーカイブ、履歴・復元、一括インポート、設定値の版管理、監査ログ、ロール） | `supabase/migrations`, `routes/admin.ts`, `apps/client/src/admin/main.ts` | I（一般ユーザー拒否、固定値変更拒否、draft 直接公開拒否） | 済 |
| オーナー依頼 2026-12-15 | 管理コンソールのプレイヤー一覧・詳細、アイテム・レベル・経験値・各ポイント・スキル・称号・装飾・図鑑登録・全回復の付与（プレイ中は即時反映と通知、監査ログ） | `rules/admin-grant.ts`, `routes/admin.ts` players, `do/AreaRoom.ts` | U（admin-grant.test.ts）, I（一般ユーザー拒否・オフライン/ライブ付与） | 済 |
| docs/spec/21 | イベント「ヒュプノスの試練」: 期間限定の入口、夢界5層のギミック、HP1不滅と覚醒、唯一の報酬、夢界神 | `content/event-hypnos.mjs`, `rules/dream.ts`, `sim/world.ts` | U（hypnos.test.ts 13件） | 本番公開済み（常設・覚醒時HP全回復） |
| docs/spec/22 | イベント「クトゥルフの試練」: 深海からの脈動で発見、7区画、潮汐記憶機関・星辰反射盤・認識ずれ回廊・三つの錨点・深淵の呼び声、深淵の門番（封印柱）、クトゥルフ4フェーズ（潮汐位相・認識汚染・触腕の封鎖線・8攻撃＋最終大技）、初回討伐で進化核、旧神 | `content/event-cthulhu.mjs`, `rules/rlyeh.ts`, `sim/world.ts`, `game/render.ts` | U（cthulhu.test.ts 14件） | 本番は review（承認待ち） |
| §25, §46, §69, §98, 秘匿各節 | 図鑑（アカウント共有）、発見条件、未発見種族・隠し進化・未探索マップを API/WS に含めない、実績・称号 | `rules/views.ts`, `routes/account.ts` bestiary, `sim/world.ts` welcome | U（未探索マスク、敵名は発見後のみ）, I（図鑑非漏洩）, E（画面に未発見種族なし） | 済 |
| §26, §52 | 品質・受け入れ条件（型検査、lint、全テスト、build、migration dry-run） | `package.json` scripts | 全コマンド | 済 |
| §27 | 禁止機能（クエスト、ストーリー、通貨、ショップ、装備品、捕食、空腹、採集、ギルド、トレード、掲示板、PvP ランキング、通報、個体ランダム変異）を実装しない | — | コードレビュー | 済（いずれも未実装） |
| §28, §173 | 未確定の調整値を TunableConfig として設定可能に | `config.ts` DEFAULT_TUNABLES, `game_config` | U（固定ルール上書き拒否） | 済 |
| §33, API 詳細 | API 一覧 | `apps/worker/src/routes/*` | I | 済（`combat/resolve` は内部専用として外部から FORBIDDEN） |
| §53, §56 | デプロイ・認証、ゲスト開始・アカウント連携（新規登録・既存アカウントへの移行、上書き拒否） | `routes/account.ts`, `link_guest()`, `apps/client/src/auth.ts` | I（連携・上書き拒否）, 本番E2E | 済（本番デプロイ済み・本番E2E 13/13） |
| §55, §116, 更新通知 | 起動・初期ロード、メンテナンス、リリースマニフェスト、最低クライアント版 | `routes/account.ts` boot, `shared/src/release.ts` | U（スキーマ版一致）, E | 済 |
| §57, §59, 再接続 | キャラクター選択、ワールド接続、切断・再接続・バックグラウンド復帰・多重接続 | `game/net.ts`, `do/AreaRoom.ts` | I（再接続で位置保持、多重接続 kick）, E（ソケット切断から再接続、バックグラウンド復帰） | 済 |
| §61 | カメラ | `game/render.ts` | E（スクリーンショット） | 済(画面) |
| §70 | 敵撃破・報酬・経験値 | `sim/world.ts` | U | 済 |
| §91 | 利用規約・プライバシー、データエクスポート、退会（削除） | `routes/account.ts`, `screens/title.ts`, `menu/settings.ts` | E（規約同意） | 済（規約本文は運営者が設定値で定める） |
| §92–93 | 成長率、種族サイズ・当たり判定 | `rules/stats.ts`, `sim/world.ts` | U | 済 |
| §107 | HUD 表示切替・サイズ | `menu/settings.ts` | E | 済(画面) |
| §109 | 画像アップロード（形式・サイズ・寸法検査、審査） | `routes/media.ts` | — | 済（自動テストなし） |
| §113, ワールドインスタンス分割 | 部屋の人数上限とシャード分割、スナップショットの人数上限（近い順、パーティ・決闘相手は常に含む）、部屋ごとの tick 監視 | `routes/world.ts` chooseRoom, `region_instance_limit`, `max_snapshot_players`, `/api/v1/admin/rooms` | U（上限・省略・丸め）, 負荷試験 `tests/load/ws-load.ts`（ローカルで 100 人） | ローカルで確認済み。Cloudflare 本番での負荷試験は未実施 |
| §114, セーブスナップショット | バックアップ・復旧、復旧後の整合性検査、キャラクタースナップショット（死亡取り消しに使わない） | `scripts/backup.ts`, migration 0004, `routes/admin.ts` snapshots | I（自動記録・復元・死亡前拒否・改ざん検出）, 復旧演習（pg_restore → 件数一致・db:check ok） | 済 |
| §115, 障害時の読み取り専用 | 利用量監視、縮退運転（読み取り専用・メンテナンス） | `index.ts` gate, `do/AreaRoom.ts` closeAllForOperations, `docs/OPERATIONS.md` | I（読み取り専用で進行停止・部屋切断・閲覧可・復帰） | 済（利用量は各サービスの請求画面で監視） |
| §117 | プライバシー・ログ（秘密値を含めない、管理者閲覧の監査） | `routes/admin.ts` audit, `account/me` | I（account/me に秘密なし） | 済 |
| 操作チュートリアル・ヘルプ | 任意ヘルプ（初回は短く、設定から再表示）、用語集（未発見情報を含めない） | `apps/client/src/ui/help.ts` | E | 済 |
| 召喚スキル | 召喚物の定義・上限・扱い | — | — | 未（資料にこの効果を持つスキルがないため効果ノードを未実装。ボスフェーズの召喚は実装済み） |
| 地形変更スキル | タイル変更・持続・到達性維持 | — | — | 未（資料にこの効果を持つスキルがないため未実装） |
| コンテンツ量 | 種族・スキル・アイテム・敵・地域 | `content/seed/starter.json`（82 件、review）、`candidates.json`（種族候補、draft） | content:validate | 基盤（資料に数値があるものだけ。残りは draft） |
| 13, 14（攻撃エフェクト仕様・500一覧） | 500件の台帳取込、5段階アニメーション、レイヤー順、フレーム数・再生時間・優先度、重複抑制、画面外省略、予兆を隠さない、通常攻撃・命中等の自作エフェクト、vfx_id 検証 | `packages/shared/src/fx/catalog.ts`, `catalog.gen.ts`, `scripts/fx/import_catalog.py`, `apps/client/src/game/fx.ts`, `sim/world.ts`（afx） | U（台帳・選択・検証・全500件描画・ドット格子・色数・重複・上限・画面外）, E（攻撃でエフェクト発生） | 済（画像素材ではなく手続き描画） |
| 15（追加エリア・ダンジョン資料） | 16地域（第1〜5段階）、ダンジョン15種、レア出現条件、地域ボス・階層主、環境ギミック（潮汐・凍結・溶岩・遺跡門・雲橋・光・空間反転・時間位相・形成）、解放条件（移動能力・発見・時間帯・天候・ギミック、代替手段必須）、一時移動能力アイテム | `content/areas-phase1.mjs`, `content/areas-phase2.mjs`, `sim/world.ts`（unmet/updateGimmicks/rescueStuck/階段）, `rules/character.ts`（grant_trait）, `content/validate.ts` | U（regions/areas2：到達性・全フェーズ・解放・救出・階層主）, I, E | 済（数値は暫定、review） |

| 資料16 進化アイテム・ドロップ | content/evolution-360.mjs, rules/conditions.ts (visited_region_ids, min_skill_uses), rules/views.ts itemLabel | packages/shared/test/evo16.test.ts |
| 資料17 固有スキル1080 | content/skills-360.mjs（36効果テンプレート→EffectNode）, types.ts DamageMods/TriggerDef, sim/world.ts 固有効果・トリガー, rules/character.ts keep_on_evolve・grantMissingSpeciesSkills | packages/shared/test/unique17.test.ts |
| 資料18 種族別通常攻撃 | content/attacks-24.mjs（24種＋酸スライム・毒虫の型、種族名→型の対応）, types.ts ComboStep/ComboDef・BUILD_KINDS, config.ts build_*, sim/world.ts tryAttack・溜め・追撃・突進・吹き飛ばし・吸収・蓄積, client game/fx.ts 型別エフェクト・render.ts 溜めリング, rules/views.ts normal_attack | packages/shared/test/attacks18.test.ts |
| 資料19 360種族 通常攻撃エフェクト | sim/world.ts attackLook（系統・段階・体格・副属性・種族ごとの変化番号を afx に付与、種族IDは送らない）, client game/fx.ts motifPre/motifPost（12系統の予兆・着弾・粒子、段階による追加、体格倍率0.65〜1.8、表示時間0.2〜0.45秒） | packages/shared/test/attacks18.test.ts（資料19） |
| 進化先一覧・進化核実名（オーナー特例） | shared rules/evolution-view.ts, rules/views.ts itemLabel, worker evolutions, client renderEvolution | packages/shared/test/evo16.test.ts |
| 資料20 SPスキル5000・合成スキル5000・レシピ5000 | content/skills-10000.mjs（skill_pack）, shared content/packs.ts（展開・暫定換算）, sim/world.ts（area_damage・regen・enemy_near・レシピドロップ）, rules/conditions.ts recipeConditionError（夜間・天候・地形）, worker learnable 絞り込み/ページ送り, client menu/character.ts | packages/shared/test/skills20.test.ts, tests/e2e/play.mjs（SP習得の絞り込み） |
| 全体マップ・経路案内（オーナー追加 2026-12-14） | rules/atlas.ts, GET /api/v1/world/atlas, menu/world.ts renderAtlas | atlas.test.ts, E2E menu tabs |
