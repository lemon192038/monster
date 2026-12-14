# PROGRESS

## 状況（2026-12-12）
### 完了（テスト済み）
- shared: ルール純関数・コンテンツ検証・マップ生成・プロトコル・World シミュレーション・リリース版定数。単体 41 件。
- DB: migrations 0001〜0004（init+RLS+RPC / レート制限・画像審査・ゲスト連携・インポート履歴 / grants / セーブスナップショット＋restore_snapshot）。ローカル適用・dry-run OK。
- Worker: REST `/api/v1/*`、DO AreaRoom / SocialHub、メンテナンス・読み取り専用ゲート、HTTP コマンドで部屋が拒否した場合は失敗として返す。`wrangler deploy --dry-run` OK（DO は SQLite クラス）。
- クライアント: タイトル/ゲスト/ログイン/連携/規約、キャラ選択/作成、HUD（スティック・攻撃・回避・スキル4、パリィボタンなし）、メニュー10タブ、チャット、死亡/復活・ダンジョン・パーティ・決闘ダイアログ、音量4系統、再接続/バックグラウンド/回転、任意ヘルプ・用語集、読み取り専用表示。管理コンソール（コンテンツ/インポート/設定値/監査/アセット/画像審査/権限/復旧/稼働状況）。
- テスト: 統合 20 件（認証・冪等・入力検証・進化・合成・図鑑非漏洩・WS・再接続・偽造チケット・フレンド・パーティ・連携・管理権限・決闘・同時送信・スナップショット・読み取り専用）。iPad E2E 13 件。
- 運用: `scripts/backup.ts`（create / verify / check）、復旧演習（pg_restore → 件数一致・check ok）実施済み。README、.env.example、docs/OPERATIONS.md、docs/TRACEABILITY.md。

### 未完了・未検証
- 本番デプロイ: 未実施（Cloudflare / Supabase の所有者ログイン・プロジェクト作成・鍵登録が必要。手順は docs/OPERATIONS.md）。
- 100 人同時接続: ローカル（wrangler dev）では 100 人で接続失敗・切断・エラー 0、スナップショット p95 101ms を確認（docs/OPERATIONS.md §8）。Cloudflare 本番での負荷試験は未実施。
- 召喚スキル・地形変更スキルの効果ノード: 資料に該当スキルがなく未実装。
- コンテンツ: 資料に数値があるもの（starter 82 件）のみ。種族候補 360 件は draft。イベント個別企画は後日共同作成（公開中なし）。
- 実機 iPad Safari での確認は未実施（Playwright の iPad Pro 11 エミュレーション＋Chromium で確認）。
- 画像アップロード（§109）は自動テストなし。

### 次に着手する内容
1. 所有者による本番プロジェクト作成後、docs/OPERATIONS.md §1 に沿ってデプロイし、本番で E2E を実行。
2. 本番（ステージング）で `npm run test:load` を実行し、DO 実行時間と料金を確認。
3. 資料追加に合わせたコンテンツのレビュー・公開、イベント個別企画。

## 本番デプロイ状況（2026-12-13）
- 公開URL: https://monster-game.lemon192038.workers.dev （管理: /admin.html）。クライアントはWorkerに同梱（scripts/embed-client.mjs）。
- Worker Secret: TICKET_SECRET（Claude設定）、SUPABASE_SERVICE_ROLE_KEY（ユーザー設定）。/api/v1/health = ok / db ok。
- Supabase: monster-game（ref zfbrnjxrlhiucxbekfvt, ap-northeast-1, Free）。migration 4件適用。Auth: Anonymous ON、Email ON（確認メールON）。
- コンテンツ: 資料由来82件を published（owner承認のうえ一括公開、監査ログあり）。種族候補360件は未投入（draft）。イベント公開なし。
- 管理者: owner 1名（ユーザー本人のアカウント）。
- 本番E2E 15/15 成功（テスト用ゲストは削除済み）。
- 2026-12-14 実機フィードバック対応: 部屋・ハブのDOを apac に作成（DO_LOCATION_HINT/DO_GENERATION、do-stubs.ts）、接続時の読込を並列化、接続待ち画面（12秒で再接続ボタン）、WS未オープン10秒でリトライ、自キャラの移動をクライアント予測＋サーバー位置へ補正。
- 2026-12-14 ユーザー指示: 斜め移動（8方向、§394に従い速度正規化、MoveDir/MOVE_VEC）、スティックの当たり判定拡大（左下46vw×58vhのタッチ領域、触れた位置にスティックが移動）。
- 2026-12-14 攻撃エフェクト（docs/spec/13, 14）: 500件の台帳を packages/shared/src/fx/catalog.gen.ts に取込（scripts/fx/import_catalog.py）。形状は名称・カテゴリから導出、スキルは vfx_id（検証あり）か属性×範囲形状で選択。サーバーは afx イベント（combo/skill/enemy、表示専用、敵IDは含めない）。クライアント apps/client/src/game/fx.ts がドット単位で5段階描画（重複抑制80ms、最大28件、画面外省略、予兆の輪郭を上に再描画）。通常攻撃・命中・会心・パリィ・回避・ミスは自作エフェクト。
- デプロイ切替中に旧HTMLが新版へ旧アセットを要求し404になる問題 → embed-client.mjs が直前ビルドの /assets を保持（CLIENT_GENERATION）。
- 未対応: R2（ユーザー判断で当面なし。画像アップロードは「保存先未設定」と表示）、本番負荷試験、実機iPad確認、CAPTCHA。
- 再デプロイ: npm run build → cd apps/worker → CLOUDFLARE_API_TOKEN=proxy-injected CLOUDFLARE_ACCOUNT_ID=7f03cb8014c2132d657927a81de9586a npx wrangler deploy

## ローカル環境メモ
- `npm run local:start`（Postgres:54322, GoTrue:9999, PostgREST:3000, gateway:54321）。鍵は `.local/keys.env`、Worker 用は `apps/worker/.dev.vars`（どちらも gitignore、未作成なら自動生成）。
- `cd apps/worker && WRANGLER_SEND_METRICS=false npx wrangler dev --port 8787 --local --ip 127.0.0.1`。クライアント再ビルド後は再起動（静的アセットのキャッシュ）。
- 統合テストは beforeAll で guest_start_per_ip_per_hour を引き上げ、読み取り専用テストは最後に設定を戻す。
- wrangler の telemetry 接続は proxy で拒否されるが無害。

### 2026-12-14 不具合修正（ダンジョン次階層・戦闘中表示）
- 次階層: クライアントのボタン表示半径(1.7)がサーバー受付半径(1.6)より広く、予測位置の先行もあり「次の階層へ」を押しても拒否されることがあった。`INTERACT_RADIUS`(1.5)を共有し、サーバーは+0.4まで受付。
- 戦闘中: キャラクター表示(`self`)の in_combat が戦闘終了時に再送されず、メニュー操作が「戦闘中」で拒否され続けた。World.tick で戦闘フラグの変化時に再送。メニューはライブのスナップショット値を優先。
- テスト: 単体53、統合21（階段→2階の部屋移動を追加）、E2E 15（ローカル・本番）。本番 version aedb47c1。

### 2026-12-14 戦闘状態の判定変更・ボスHPバー（ユーザー指示）
- 戦闘中 = 自分を標的にしている敵がいる（近づいて敵に気付かれる／攻撃して敵対）＋決闘中＋PvP被弾・加害から5秒。敵の追跡範囲外へ離れる・敵を倒す・逃走で即解除。以前の「最後の被弾から5秒」はPvEでは廃止（自然回復の抑制には従来の lastCombatAt を継続使用）。
- 敵の反応は従来の性格（aggressive等は視界で敵対、wander・territorial等も視界、timidは逃げる）。
- ボスHPバー: SelfSnap.boss（自分に敵対中のボスID）。未発見ボスは「未確認のボス」。表示中は通知をバーの下へ移動。
- テスト: 単体55、統合21、E2E 15（ローカル・本番）。本番 version 73aaeb73。

### 2026-12-14 デスペナルティ軽減（オーナー決定）
- 復活アイテムなしの死亡: 習得済みスキル（method≠species）を1つランダムに失い拠点で再開。種族・レベル・配分・所持品は保持。ダンジョン内はダンジョン設定の所持品損失も従来どおり適用。`rules/character.ts` respawnAfterDeath（旧 startNewIndividual）。
- 仕様書01 §12/§41、TRACEABILITY を更新。死亡ダイアログ・ヘルプ文言を変更。
- 未決: 下位〜上位の復活アイテムは Lv.1 等へ戻すため、アイテムなしより不利になった。調整方針をオーナーに確認中。
- テスト: 単体56、統合21、E2E 15（ローカル・本番）、死亡→拠点再開をブラウザで確認。本番 version aa3ceb4a。
- 復活アイテム（オーナー決定B）: 完全再生の核のみ使用可。再生の欠片・結晶・核は effect_type none（所持は残るが使用不可）、ドロップ・宝箱（草原t2）から除外、revival_low/mid/high は disabled。本番 content version 3 で反映済み（コード変更なし、再デプロイ不要）。単体56、本番E2E 15。

## 追加エリア 第1段階（2026-12-14）
- 資料15 §9 の第1段階5地域（湿原・砂海・海岸・断崖・大空洞）を `content/areas-phase1.mjs` で生成。各地域：通常5・レア2・地域ボス1、拠点・宝箱・隠し地点各1、地域間の出入口。
- 数値は資料に無いため暫定値（Lv帯：湿原8–16/海岸10–18/砂海16–27/断崖24–37/大空洞26–39、ボス22/24/32/40/42）。
- 本番DB：85件を登録し、オーナー承認（2026-12-14）で公開。草原（v4）・森林（v3）に新地域への出入口を同時追加。公開済164・停止3。
- 本番確認：草原南出口→湿原→草原の往復、湿原での敵出現を確認。
- クライアント：タイル配色5種（wetland/desert/coast/cliff/cavern）、敵形状 insect/crab/fish 追加。死亡ダイアログのカウントダウン異常（再接続時の時計同期漏れ）修正。
- 検証：unit 65、integration 22、E2E 15（ローカル・本番）。本番Worker ac78ec9e。
- 第2〜5段階・ダンジョン・ギミックは次節で実装。

## 追加エリア 第2〜5段階・ダンジョン15種・環境ギミック（2026-12-14）
- `content/areas-phase2.mjs`：11地域（海底/雪原/永久凍土/火山/古代遺跡/墓所/天空/神域/異界/時空裂け目/創造領域）、各 通常5・レア2（時間帯・天候条件）・地域ボス1、拠点・宝箱・隠し地点。ダンジョン15種（6〜12階、中間階に階層主、最終階に地域ボス or 固有ボス、初回クリア報酬、宝箱）。アイテム「潜水の泡」（10分間 swim 付与）。既存5地域（湿原・砂海・海岸・断崖・大空洞）への出入口・ダンジョン入口・宝箱・干潮ギミック追加。
- エンジン：`AccessRequirement`（traits_any/items_any/claimed_all/claimed_count/periods/weather/gimmick_active/alternatives、hint必須）を出口・ダンジョン入口に適用。`RegionGimmick`（周期的タイル変化、予告・開始・終了通知、反転、地形変化で閉じ込められた人を救出）。`grant_trait` アイテム（一時移動能力、期限切れで解除）。ダンジョン階層主を倒すまで階段を閉じる。全て content 検証付き。
- 解放条件は特定種族限定にしない（資料§7）：能力の代わりに発見地点・アイテム・時間帯・天候・干潮の代替手段を必ず用意（テストで保証）。
- 数値は暫定（Lv帯 30〜100）。全件 review。
- 検証：unit 110（areas2 31件追加：ギミック変化/予告/救出/全フェーズ到達性/解放条件/潜水の泡/階層主）、integration 22、E2E 15（ローカル）、content:validate エラー0。
- 本番公開には、既存公開済み5地域の更新が先に必要（新地域の戻り出口の参照先入口が既存地域側にあるため）。
- 本番（2026-12-14）：Worker df31203d をデプロイ、本番E2E 15/15。新規207件（地域11・ダンジョン15・敵90・種族90・アイテム1）を review で登録（一時的なトークン付き取込関数を使用し、直後に削除済み）。
- オーナー承認（2026-12-14）により公開：既存5地域を v3 に更新（出入口・ダンジョン入口・宝箱・干潮）→新規207件を公開。公開済371・停止3。一時関数は削除済み。
- 本番確認：断崖北出口→雪原へ移動、雪原の氷壁（条件未達）でヒント表示・通過不可を確認。テスト用ゲストは削除。
