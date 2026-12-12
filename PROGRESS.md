# PROGRESS

## 状況（2026-12-12）
- リポジトリは空から開始。資料は docs/spec に保存済み（01〜12すべて）。
- 実装済み: shared/types, config, errors, rng, rules/{stats,conditions,character,account}, content/validate, mapgen
- 未着手: world sim, protocol, migrations, worker, client, admin, tests, docs

## ローカル環境メモ
- `.local/bin/postgrest`, `.local/gotrue/auth` をダウンロード済み（.gitignore）。Postgres16 は /usr/lib/postgresql/16/bin。root不可→postgresユーザーで起動。
