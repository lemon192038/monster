# 運用手順（デプロイ・バックアップ・復旧・監視）

本書の手順のうち、アカウント作成・ログイン・鍵の発行はリポジトリ所有者が各サービスの公式画面・公式 CLI で行います。鍵はコードや Git に書かず、Cloudflare の Secret とオペレーター端末の環境変数だけに置きます。

## 1. 初回デプロイ

### 1.1 Supabase

1. Supabase ダッシュボードでプロジェクトを作成（リージョンは利用者に近い場所、例: Tokyo）。
2. Authentication > Sign In / Providers で次を有効化。
   - Anonymous sign-ins（ゲスト開始に使用）
   - Email（アカウント連携・ログインに使用）。本番ではメール確認を有効にし、SMTP を設定してください。
   - 匿名サインインの乱用対策として CAPTCHA（Turnstile 等）の有効化を推奨します。
3. Project Settings > API から次を控える。
   - Project URL → `SUPABASE_URL`
   - anon / publishable key → `SUPABASE_ANON_KEY`（公開値）
   - service_role key → `SUPABASE_SERVICE_ROLE_KEY`（秘密。Worker Secret にのみ登録）
4. Project Settings > Database の接続文字列を `DATABASE_URL` としてオペレーター端末の環境変数に設定（シェル履歴に残さないよう `.env` ファイルを使う場合は Git 管理外の場所に置く）。
5. マイグレーション:

```bash
npm run db:dry-run
```

```bash
npm run db:migrate
```

`db:dry-run` は未適用ファイルを表示するだけで適用しません。適用状況は Supabase CLI と同じ `supabase_migrations.schema_migrations` に記録されます。

### 1.2 Cloudflare

```bash
cd apps/worker && npx wrangler login
```

公式 CLI の OAuth 認証です。以後は保存された認証状態が再利用されます（`npx wrangler whoami` で確認）。CI では `CLOUDFLARE_API_TOKEN` を CI の Secret に設定します。

```bash
npx wrangler r2 bucket create monster-assets
```

```bash
npx wrangler secret put SUPABASE_SERVICE_ROLE_KEY
```

```bash
npx wrangler secret put TICKET_SECRET
```

`TICKET_SECRET` には `openssl rand -hex 32` 等で作った乱数を入力します。旧方式の HS256 JWT を使うプロジェクトのみ `SUPABASE_JWT_SECRET` も登録します（未登録なら JWKS で検証）。

`apps/worker/wrangler.toml` の `[vars]` に `SUPABASE_URL` と `SUPABASE_ANON_KEY` を設定し（公開値）、別ドメインからクライアントを配信する場合のみ `ALLOWED_ORIGINS` を設定します。

```bash
cd ../.. && npm run build -w apps/client && cd apps/worker && npx wrangler deploy
```

Worker が API・WebSocket・静的クライアント（`apps/client/dist`）を同一オリジンで配信します。

### 1.3 初期データと管理者

1. ゲームを開き、運営者のメールアドレスでアカウントを作成（またはゲスト開始後に連携）。
2. Supabase の Authentication > Users でユーザーIDを確認し、オペレーター端末で:

```bash
SUPABASE_URL=... SUPABASE_SERVICE_ROLE_KEY=... npx tsx scripts/content.ts grant-admin <user_id> owner
```

3. コンテンツ投入（review 状態で入ります。本番では `--dev-publish` は使えません）:

```bash
SUPABASE_URL=... SUPABASE_SERVICE_ROLE_KEY=... npm run content:import -- content/seed/starter.json
```

4. `/admin.html` にログインし、コンテンツ一覧で検証 → 公開。検証エラーが 1 件でもある、またはレビュー前のデータは公開できません。`content/seed/candidates.json`（種族候補）は資料に数値がないため draft のままにします。
5. 設定値タブで `client.terms_text`（利用規約本文）と `client.terms_version` を運営の文面に更新します。

## 2. リリース

- クライアント・Worker・DB スキーマ・コンテンツは `/api/v1/boot` の `release`（`app_version`、`api_version`、`schema_version`、`content_version`、`minimum_client_version`）で追跡します。`APP_VERSION` と `SCHEMA_VERSION` は `packages/shared/src/release.ts`（単体テストで最新マイグレーションとの一致を検査）。
- 互換性のない更新では、デプロイ後に管理コンソールの設定値 `client.minimum_client_version` を上げます。古いクライアントは開始前に更新案内を表示して停止します。
- 順序: バックアップ → `db:dry-run` → `db:migrate`（後方互換な変更のみ）→ Worker デプロイ → 必要なら `minimum_client_version` 更新。
- マイグレーションは前進のみです。誤った適用はバックアップからの復旧（4.2）で戻します。

## 3. バックアップ

| 対象 | 方法 | 頻度の目安 |
|---|---|---|
| DB（public / マイグレーション履歴） | `npm run backup:create`（`pg_dump` カスタム形式） | 毎日・リリース前 |
| コンテンツ定義・設定値・アセット台帳 | 同上（`content.json`、`config.json`、`assets.json`） | 同上 |
| 認証（auth スキーマ） | Supabase のプロジェクトバックアップ（有料プランの日次バックアップ / PITR） | Supabase 側 |
| アセット原本（R2） | `rclone` 等で R2 バケットを別バケット・別ストレージへ同期（R2 の S3 互換 API トークンを使用） | アセット更新時 |
| キャラクターの復旧点 | DB トリガーが進化・死亡・生存状態変化と 6 時間ごとに `save_snapshots` へ自動記録（キャラクターごとに最新 30 件） | 自動 |

```bash
DATABASE_URL=... npm run backup:create
```

`backups/<backup_id>/` に各ファイルと `manifest.json`（バックアップID、作成時刻、DB スキーマ版、コンテンツ版、対象範囲、各ファイルの SHA-256）を作成します。`db.dump` にはプレイヤーデータが含まれるため、アクセス制限のある保管先へ移してください（`backups/` は Git 管理外）。

```bash
npm run backup:verify -- backups/<backup_id>
```

バックアップが存在するだけで復旧可能とは判断せず、定期的に 4.1 の復旧演習を行います。

## 4. 復旧

すべての復旧の後に整合性検査を実行します。

```bash
DATABASE_URL=... npm run db:check
```

スキーマ版、公開コンテンツの参照、キャラクターの種族・所持品・スキル参照、状態列と state の一致、所有アカウントの存在、パーティ 4 人・フレンド 100 人の上限、スナップショットのハッシュを検査し、問題があれば終了コード 1 で一覧を出します。

### 4.1 復旧演習（定期）

空の検証用データベース（Supabase のブランチや別プロジェクト）へ `pg_restore` し、`db:check` が `ok` になること、件数がバックアップ元と一致することを確認します。

```bash
pg_restore --no-owner --dbname="$DRILL_DATABASE_URL" backups/<backup_id>/db.dump
```

```bash
DATABASE_URL="$DRILL_DATABASE_URL" npm run db:check
```

### 4.2 破損 DB・誤マイグレーション

1. 管理コンソールの設定値で `client.maintenance` を true（全停止）にします。
2. Supabase の PITR / 日次バックアップ、または `backup:create` の `db.dump` から復元します（`pg_restore --clean --if-exists` は既存データを置き換えるため、必ず事前に現状のバックアップを取得）。
3. `db:check` が `ok` になったら `client.maintenance` を false に戻します。

### 4.3 コンテンツ誤公開

- 管理コンソールで対象を「停止」（disabled）にすると即座に新規出現・使用が止まり、既存の所持データは保持されます。
- 履歴タブから以前の版を復元できます（復元は新しい版として記録され、監査ログに残ります）。
- 一括インポートを誤った場合は、インポート結果に表示されるロールバック情報（各レコードの直前の版）で戻します。

### 4.4 アセット欠落

R2 のバックアップから同じ `storage_key` で戻すか、管理コンソールのアセットタブで再登録します。コンテンツ検証は未登録・ライセンス情報のないアセット参照をエラーにするため、欠落したまま公開はされません。描画は手続き生成の代替表示にフォールバックします。

### 4.5 キャラクター単位の復旧

管理コンソールの「復旧」タブでキャラクターを検索し、スナップショットを選んで理由を入力して復元します。

- 復元は新しい版として保存され、版番号は巻き戻りません。監査ログに記録されます。
- 最新の死亡より前のスナップショットには戻せません（死亡確定の取り消しには使わない仕様）。
- ハッシュ不一致・スキーマ版不一致のスナップショットは復元を拒否します。
- プレイ中のキャラクターは切断後に実行します。

## 5. 縮退運転

| 設定値 | 動作 |
|---|---|
| `client.maintenance` | 管理 API とヘルスチェック以外を停止。接続中の部屋は全員を保存して切断します |
| `client.read_only` | GET 以外（進行操作・WebSocket 接続券の発行・チャット送信）を停止し、保存済みのキャラクター・図鑑・プロフィールは閲覧可能。接続中の部屋は保存して切断します。クライアント側だけで戦闘を進めて後から送信する方式は採りません |
| `world.region_instance_limit` | 1 部屋あたりの人数上限（超えると次のシャードへ）。負荷に応じて下げられます |
| `security.*` | ゲスト開始の IP あたり上限など、各種レート制限 |

設定は版管理され、変更理由・変更者が残ります。Worker と部屋は約 10 秒以内に新しい設定を読み込みます。

## 6. 監視

- `GET /api/v1/health`: DB 接続とレイテンシ。外部の死活監視（Cloudflare Health Checks や任意の監視サービス）から 1〜5 分間隔で呼び出します。
- 管理コンソール「稼働状況」: オンライン人数、接続数、パーティ数、公開コンテンツ数、コンテンツ版・設定版。
- Cloudflare: Workers の Observability（`wrangler.toml` で有効化済み）でエラー・ログ・リクエスト数、Durable Objects の利用時間、R2 の容量。
- Supabase: Reports（DB サイズ、接続数、Auth の利用者数）、Logs。
- 料金・無料枠の閾値通知は各サービスの請求設定（Cloudflare の Billing notifications、Supabase の Usage / Spend cap）で設定します。本システムは利用量 API を呼び出しません。

## 7. 運用コストの目安

価格は変わるため、契約前に各サービスの公式料金ページで必ず確認してください。以下は本構成で発生する課金項目の整理です。

| サービス | 主な課金項目 | 無料での運用 | 有料の目安 |
|---|---|---|---|
| Cloudflare Workers | リクエスト数、CPU 時間 | Free プランで 1 日あたりの上限内（小規模テスト向け） | Workers Paid は月額の基本料金（数ドル）＋従量 |
| Durable Objects（SQLite） | リクエスト（WebSocket メッセージを含む）、実行時間 | Free プランでも利用可（上限あり） | 接続中の部屋は 20Hz で状態を配信するため、同時接続数 × 接続時間に比例して実行時間が増えます |
| R2 | 保存容量、操作回数 | 小容量は無料枠内 | アセットとプロフィール画像の量に比例。転送料（egress）は無料 |
| Supabase | DB 容量、MAU、転送量 | Free プラン（1 週間操作がないと一時停止、日次バックアップなし） | 公開運用は Pro プラン（月額の基本料金＋超過分）を推奨。PITR は追加料金 |

無料枠の範囲で大人数の同時接続が成立することは保証しません。

## 8. 負荷試験

```bash
npm run test:load -- 100 60
```

引数は人数・秒数・（任意）1部屋の上限。各プレイヤーがタッチ操作相当（250ms ごとの移動、攻撃、ping）を行い、接続成功数、スナップショット間隔、ping 往復時間、スナップショットのサイズ、各部屋の tick 間隔を出力します。管理コンソール「稼働状況」の「部屋の負荷」でも同じ部屋の値を確認できます。

ローカル（4 コア、wrangler dev）での結果（2026-12-12）:

| 条件 | 接続 | 切断・エラー | スナップショット間隔 p50 / p95 / 最大 | ping p95 | スナップショット平均 | 遅延 tick |
|---|---|---|---|---|---|---|
| 100 人、上限 40（3 部屋に分割） | 100/100 | 0 | 98 / 101 / 129 ms | 5 ms | 5.4 KB | 0 |
| 100 人、上限 100（60 人と 40 人の部屋） | 100/100 | 0 | 97 / 101 / 421 ms | 6 ms | 6.2 KB | 0 |

これはローカル環境での処理能力の確認で、Cloudflare 上の性能を示すものではありません。本番（またはステージング）の Worker に対して同じスクリプトを `WORKER_URL` と `SUPABASE_URL` などを指定して実行し、Durable Objects の実行時間と料金を確認してから公開してください。1 プレイヤーあたりの受信量はスナップショット平均 × 10 回/秒（上限 40 人表示で約 50〜60 KB/秒）です。
