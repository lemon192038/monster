# 生物進化ゲーム

2D見下ろし型・リアルタイム手動戦闘の生物進化オンラインRPG。iPad Safari（横画面・タッチ）を最優先にしたWebクライアント、Cloudflare Workers + Durable Objects のゲームサーバー、Supabase Auth / Postgres（RLS）で構成します。

仕様の正本は `docs/spec/01_完全実装仕様書.md`（02〜12は補助資料）です。仕様との対応は `docs/TRACEABILITY.md`、運用手順は `docs/OPERATIONS.md` を参照してください。

## 構成

| パス | 内容 |
|---|---|
| `packages/shared` | ゲームルールの純関数（ステータス、進化、スキル・合成、戦闘、死亡・復活、ドロップ、経験値分配、PvP/決闘）、コンテンツ検証、マップ生成、通信プロトコル、ワールドシミュレーション。Worker・DO・クライアントが同じ関数を使います |
| `apps/worker` | Cloudflare Worker（REST API `/api/v1/*`）、Durable Objects `AreaRoom`（エリア単位のリアルタイム権威サーバー）・`SocialHub`（在席・パーティ・個人/パーティチャット）、静的クライアント配信 |
| `apps/client` | Vite + TypeScript + Canvas のゲームクライアント（`index.html`）と管理コンソール（`admin.html`） |
| `supabase/migrations` | テーブル、RLS、RPC（CAS コミット、冪等作成、ゲスト連携、レート制限、スナップショット） |
| `content/seed` | 資料由来のコンテンツ。`starter.json` は review 状態、`candidates.json`（種族候補）は draft |
| `scripts` | マイグレーション、コンテンツ検証・インポート・管理者付与、ローカルスタック |
| `tests` | 統合テスト（`tests/integration`）、iPad E2E（`tests/e2e/play.mjs`） |

## 必要なもの

- Node.js 20 以上（22 推奨）
- ローカル開発: PostgreSQL 16 のサーバーバイナリ（`/usr/lib/postgresql/*/bin`）。GoTrue と PostgREST は `npm run local:start` が `.local/` に取得します
- 本番: Cloudflare アカウント、Supabase プロジェクト（下記「デプロイ」）

## ローカル開発

```bash
npm install
```

```bash
npm run local:start
```

Postgres :54322、Supabase Auth 互換 GoTrue :9999、PostgREST :3000、ゲートウェイ :54321 が起動し、ローカル専用の鍵を `.local/keys.env` と `apps/worker/.dev.vars` に書き出します（どちらも Git 管理外）。

```bash
npm run db:migrate
```

```bash
npm run content:import -- content/seed/starter.json --dev-publish
```

`--dev-publish` は接続先が localhost のときだけ動作し、ローカル確認用に review 状態の初期データを公開します。本番では管理コンソールでレビュー・公開してください。

```bash
npm run build -w apps/client && npm run dev:worker
```

http://127.0.0.1:8787/ でゲーム、http://127.0.0.1:8787/admin.html で管理コンソールが開きます。クライアントを再ビルドしたら Worker を再起動してください（静的アセットのキャッシュ）。クライアントだけを開発する場合は `npm run dev:client`（Vite、`/api` を 8787 へプロキシ）。

管理者の付与（ユーザーIDは Supabase Auth のユーザーID）:

```bash
npx tsx scripts/content.ts grant-admin <user_id> owner
```

## 検証コマンド

| コマンド | 内容 | 前提 |
|---|---|---|
| `npm run typecheck` | 全パッケージの型検査 | なし |
| `npm run lint` | ESLint | なし |
| `npm test` | 単体テスト（shared のルール・シミュレーション・検証） | なし |
| `npm run test:integration` | Worker + DB の統合テスト | ローカルスタック、`db:migrate`、`content:import --dev-publish`、`dev:worker` |
| `npm run test:e2e` | Playwright による iPad Pro 11 横画面 E2E（タッチ、回転、バックグラウンド復帰、再接続、音声） | 上記 + `apps/client` のビルド、Playwright と Chromium |
| `npm run build` | クライアントのビルドと Worker のバンドル確認 | なし |
| `npm run db:dry-run` | 未適用マイグレーションの一覧（適用しない） | `DATABASE_URL` |
| `npm run content:validate` | コンテンツの参照・循環・条件・アセットライセンス検査 | なし |

## デプロイ

本番環境の作成、ログイン、鍵の取得はリポジトリ所有者が公式の手順で行います（このリポジトリには鍵を含めません）。詳細な手順・バックアップ・復旧は `docs/OPERATIONS.md` にあります。必要な環境変数は `.env.example` の一覧です。

概要:

1. Supabase でプロジェクトを作成し、Authentication で Anonymous sign-ins と Email を有効化。
2. `DATABASE_URL=... npm run db:dry-run` で確認後、`npm run db:migrate`。
3. Cloudflare で `npx wrangler login`（公式 CLI の認証状態はその後も再利用されます）、R2 バケット作成、`wrangler secret put` で `SUPABASE_SERVICE_ROLE_KEY` と `TICKET_SECRET` を登録、`wrangler.toml` の `[vars]` に `SUPABASE_URL` と `SUPABASE_ANON_KEY` を設定。
4. `npm run build -w apps/client && cd apps/worker && npx wrangler deploy`。
5. コンテンツを `content:import`（review 状態）し、管理コンソールで検証・レビュー・公開。

## 主要な設計

- 重要な状態変更はすべてサーバーが確定します。書き込みは `command_id`（冪等）と `expected_version`（楽観ロック）を要求し、DB 側でも `row_version` の CAS で二重適用を防ぎます。
- 接続中のキャラクターはそのエリアの `AreaRoom` が唯一の権威です。HTTP のキャラクター操作は部屋へ転送されます。
- 確定ルール（Lv.100 上限、Lv.50 進化解放、1レベルごとにステータスポイント10・スキルポイント3、スキル装備4枠、合成2〜5個、パーティ4人、フレンド100人など）は `packages/shared/src/config.ts` の `FIXED_RULES` で、設定画面からは変更できません。調整値は `game_config`（版管理・履歴付き）です。
- 未発見の種族、隠し進化、未探索マップは API と WebSocket のどちらにも含めません。
- 資料に数値がないコンテンツは draft / review のまま公開できません（検証エラー 0 件かつレビュー済みのみ公開可）。イベントは基盤のみで、未承認のイベントは公開されません。
- localStorage は端末設定（音量、HUD）と初回ヘルプ表示済みフラグだけに使い、進行データは保存しません。
