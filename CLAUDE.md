# CLAUDE.md — 常に守るルール

- 仕様正本: `docs/spec/01_完全実装仕様書.md`（優先）＋ docs/spec の 02〜12。仕様にない機能を追加しない。
- 禁止機能: クエスト/ストーリー/通貨/ショップ/装備品/捕食/空腹/採集/ギルド/トレード/掲示板/PvPランキング/通報/個体ランダム変異。
- 確定ルール（`packages/shared/src/config.ts` の FIXED_RULES）は設定から変更不可。調整値は TunableConfig（game_config テーブル、変更履歴付き）。
- ゲームルールは `packages/shared/src/rules` の純関数に集約。Worker/DO/クライアントは同じ関数を使う。
- 重要状態変更はサーバー確定。書込みは command_id（冪等）＋ expected_version。
- 未発見種族・隠し進化・未探索マップをAPI/WSに含めない。ただしオーナー特例（2026-12-14）: 進化タブは現在の種族からの全進化先（隠し・未発見を含む）と条件・必要アイテムを表示し、進化核は常に実名で表示する。オーナー特例（2026-12-15）: スキルレシピは公開し、使用スキル（素材）を表示する。
- 資料にない数値のコンテンツは draft/review のまま。本番公開しない（ローカル開発用の dev bootstrap のみ公開）。
- UI: グラデーション/絵文字/装飾英大文字/不要カード/過剰な光彩禁止。リスト・タブ・表・パネル。iPad横画面優先。
- 秘密値をコード・Gitへ書かない。service role key はWorker Secretのみ。
- 進捗は PROGRESS.md、計画は IMPLEMENTATION_PLAN.md を更新。再調査せず再利用する。
