# PROGRESS

## 状況（2026-12-12）
### 完了（テスト済み）
- shared: types/config/errors/rng/rules(stats,conditions,character,account,combat,views)/content validate/mapgen/protocol/sim World。unit 40件 pass。
- DB: migrations 0001(init+RLS+RPC) 0002(rate_limit, profile image moderation, link_guest, content_imports) 0003(grants)。ローカル適用・dry-run OK。
- Worker: index.ts router + routes/{account,characters,world,social,media,admin}.ts、ctx.ts、DO AreaRoom/SocialHub。型検査 pass。
- 統合テスト tests/integration/api.test.ts 16件 pass（wrangler dev + ローカルstack）: 認証/ゲスト冪等/キャラ作成冪等+不正入力/他人ID/配分検証/旧version/再送/習得/合成(誤答非消費)/装備/再配分/進化(Lv1,配分リセット,スキル保持,素材消費)/図鑑未発見非漏洩/WS接続・移動・HTTP→room転送・多重接続kick・再接続/偽造チケット/フレンド・ブロック・個人チャット/パーティ4人上限・リーダー移譲/ゲスト連携・上書き拒否/管理者権限・config固定値拒否・draft直接公開拒否。
- scripts/content.ts（validate/import/--dev-publish(ローカル限定)/grant-admin）。seed starter 82件を review で投入→ローカルのみ publish。

### 未着手・残作業（順番）
1. apps/client（Vite+TS+Canvas）: タイトル/ゲスト/ログイン/連携/規約、キャラ選択/作成、HUD(スティック,攻撃,回避,スキル4)、メニュー各タブ、チャット、死亡/復活、ダンジョン/パーティ/決闘UI、音量4ch、再接続/バックグラウンド/回転。admin.html。
2. eslint.config.js、E2E(Playwright iPad横)、build確認。
3. README / .env.example / deploy・backup・復旧手順 / 仕様対応表 docs/TRACEABILITY.md。
4. 最終報告。

## ローカル環境メモ
- `npm run local:start`（Postgres:54322, GoTrue:9999, PostgREST:3000, gateway:54321）。鍵は `.local/keys.env`（gitignore）。
- Worker: apps/worker/.dev.vars（gitignore）を keys.env から生成済み。`cd apps/worker && npx wrangler dev --port 8787 --local --ip 127.0.0.1`。
- migrate 後は `notify pgrst, 'reload schema'` を migrate.mjs が送信。
- 統合テストは beforeAll で guest_start_per_ip_per_hour を config_update で引き上げる。
- wrangler の telemetry 接続は proxy で拒否されるが無害（WRANGLER_SEND_METRICS=false 推奨）。
