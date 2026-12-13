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
- Worker: https://monster-game.lemon192038.workers.dev （クライアントはWorkerに同梱、scripts/embed-client.mjs）。TICKET_SECRET 設定済み。
- Supabase: プロジェクト monster-game（ref zfbrnjxrlhiucxbekfvt, ap-northeast-1）。migration 4件適用済み。シードコンテンツ82件を review で投入済み（未公開）。
- 未完（ユーザー操作待ち）: Worker Secret SUPABASE_SERVICE_ROLE_KEY、Supabase Auth の Anonymous / Email 有効化、R2 有効化。現在 /api/v1/health は db unavailable。
- その後: 本人アカウントへ owner 権限付与（SQL: grant-admin 相当）→ 管理コンソールでレビュー・公開 → 本番E2E。
- デプロイ: CLOUDFLARE_API_TOKEN=proxy-injected CLOUDFLARE_ACCOUNT_ID=7f03cb8014c2132d657927a81de9586a npx wrangler deploy（apps/worker、事前に npm run build）。

## ローカル環境メモ
- `npm run local:start`（Postgres:54322, GoTrue:9999, PostgREST:3000, gateway:54321）。鍵は `.local/keys.env`、Worker 用は `apps/worker/.dev.vars`（どちらも gitignore、未作成なら自動生成）。
- `cd apps/worker && WRANGLER_SEND_METRICS=false npx wrangler dev --port 8787 --local --ip 127.0.0.1`。クライアント再ビルド後は再起動（静的アセットのキャッシュ）。
- 統合テストは beforeAll で guest_start_per_ip_per_hour を引き上げ、読み取り専用テストは最後に設定を戻す。
- wrangler の telemetry 接続は proxy で拒否されるが無害。
