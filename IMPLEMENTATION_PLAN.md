# 実装計画

## 構成
- `packages/shared`: 型、設定(FIXED_RULES/Tunable)、ルール純関数(character/stats/conditions/account)、コンテンツ検証、マップ生成、ワールドシミュレーション(World)、プロトコル
- `apps/worker`: Cloudflare Worker `/api/v1`（ok/data/request_id 形式）、Durable Objects: `AreaRoom`（地域/ダンジョンインスタンスの戦闘同期・ドロップ先着・PvP/決闘）、`SocialHub`（在線状態・個人/パーティチャット・パーティ・通知）
- `apps/client`: Vite + TS + Canvas。ゲーム画面 `index.html`、管理者コンソール `admin.html`
- `supabase/migrations`: テーブル・RLS・関数
- `content/seed`: 資料由来の候補(draft)＋起動用最小セット(review)
- ローカル検証スタック: Postgres16 + GoTrue(Supabase Auth) + PostgREST + gateway(:54321) を `scripts/local/stack.sh` で起動

## 状態の正本
- キャラ: `characters.state`(jsonb) + `row_version`(CAS)。接続中は AreaRoom がメモリ上の正本で、HTTP書込みは Room へ転送。
- アカウント記録（図鑑/実績/称号/装飾/発見進化）: `accounts.records`（commit_account）。
- 復旧点: `save_snapshots`（DBトリガーで自動記録、管理者が整合性検査付きで復元）。
- 探索記録: `exploration`（地域ごとビットセット）

## 順序
1. shared ルール＋単体テスト
2. migration + ローカルスタック + dry-run
3. Worker API + DO
4. クライアント（HUD/メニュー全タブ/チャット）
5. 管理者コンソール（CRUD/検証/公開/停止/履歴/監査/インポート/アセット/設定/イベント）
6. 統合テスト（PostgREST経由）・E2E（Playwright, iPad相当）
7. README/.env.example/デプロイ・バックアップ・復旧/仕様対応表

1〜7 は完了（2026-12-12）。残りは PROGRESS.md の「未完了」を参照。
