# 実装データ形式・API一覧

成功レスポンス：`{ "ok": true, "data": {}, "request_id": "..." }`
失敗レスポンス：`{ "ok": false, "error": { "code": "VALIDATION_ERROR", "message": "入力内容を確認してください" }, "request_id": "..." }`

すべての書込み要求にcommand_idを付与し、冪等性を保証する。対象キャラクターのowner_user_idとversionをサーバー検証する。

|分類|メソッド|パス|
|---|---|---|
|ゲスト|POST|/api/v1/guest/start|
|連携|POST|/api/v1/auth/link-guest|
|キャラ一覧|GET|/api/v1/characters|
|キャラ作成|POST|/api/v1/characters|
|成長|GET|/api/v1/characters/{id}/progression|
|能力配分|POST|/api/v1/characters/{id}/allocate-stats|
|再配分|POST|/api/v1/characters/{id}/respec|
|進化候補|GET|/api/v1/characters/{id}/evolutions|
|進化確定|POST|/api/v1/characters/{id}/evolve|
|スキル一覧|GET|/api/v1/characters/{id}/skills|
|SP習得|POST|/api/v1/characters/{id}/skills/learn|
|4枠装備|PUT|/api/v1/characters/{id}/skills/equipment|
|スキル合成|POST|/api/v1/characters/{id}/skills/synthesize|
|所持品|GET|/api/v1/characters/{id}/inventory|
|アイテム使用|POST|/api/v1/characters/{id}/items/use|
|図鑑|GET|/api/v1/bestiary|
|移動|POST|/api/v1/world/move|
|通常攻撃|POST|/api/v1/combat/attack|
|回避|POST|/api/v1/combat/dodge|
|スキル使用|POST|/api/v1/combat/skill-use|
|逃走|POST|/api/v1/combat/escape|
|ダンジョン入場|POST|/api/v1/dungeons/{id}/enter|
|階層進行|POST|/api/v1/dungeons/{id}/advance|
|パーティ作成|POST|/api/v1/parties|
|招待|POST|/api/v1/parties/{id}/invite|
|PvP切替|PATCH|/api/v1/characters/{id}/pvp|
|決闘申請|POST|/api/v1/duels/challenge|
|フレンド申請|POST|/api/v1/friends/requests|
|ブロック|POST|/api/v1/blocks|
|チャット|POST|/api/v1/chat/messages|
|管理者dry-run|POST|/api/v1/admin/content/import/dry-run|
|管理者適用|POST|/api/v1/admin/content/import/apply|

標準エラー：AUTH_REQUIRED、AUTH_INVALID、FORBIDDEN、NOT_FOUND、VALIDATION_ERROR、CONFLICT、INSUFFICIENT_ITEM、INSUFFICIENT_MP、COOLDOWN_ACTIVE、EVOLUTION_REQUIREMENT_NOT_MET、UNDISCOVERED、RATE_LIMITED、VERSION_CONFLICT、TEMPORARY_UNAVAILABLE、INTERNAL_ERROR。
