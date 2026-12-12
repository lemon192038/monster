// §32 standard error codes
export const ERROR_CODES = [
  'AUTH_REQUIRED', 'AUTH_INVALID', 'FORBIDDEN', 'NOT_FOUND', 'VALIDATION_ERROR', 'CONFLICT', 'INSUFFICIENT_ITEM',
  'INSUFFICIENT_MP', 'COOLDOWN_ACTIVE', 'EVOLUTION_REQUIREMENT_NOT_MET', 'UNDISCOVERED', 'RATE_LIMITED',
  'VERSION_CONFLICT', 'TEMPORARY_UNAVAILABLE', 'INTERNAL_ERROR',
] as const;
export type ErrorCode = (typeof ERROR_CODES)[number];

export const ERROR_MESSAGES: Record<ErrorCode, string> = {
  AUTH_REQUIRED: 'ログインが必要です',
  AUTH_INVALID: '認証情報が無効です。再ログインしてください',
  FORBIDDEN: 'この操作は許可されていません',
  NOT_FOUND: '対象が見つかりません',
  VALIDATION_ERROR: '入力内容を確認してください',
  CONFLICT: '現在の状態ではこの操作を実行できません',
  INSUFFICIENT_ITEM: 'アイテムが不足しています',
  INSUFFICIENT_MP: 'MPが不足しています',
  COOLDOWN_ACTIVE: 'クールダウン中です',
  EVOLUTION_REQUIREMENT_NOT_MET: '進化条件を満たしていません',
  UNDISCOVERED: '未発見のため表示できません',
  RATE_LIMITED: '操作が多すぎます。少し待ってください',
  VERSION_CONFLICT: 'データが更新されています。最新の状態を取得しました',
  TEMPORARY_UNAVAILABLE: '一時的に利用できません',
  INTERNAL_ERROR: 'サーバーでエラーが発生しました',
};

export const HTTP_STATUS: Record<ErrorCode, number> = {
  AUTH_REQUIRED: 401, AUTH_INVALID: 401, FORBIDDEN: 403, NOT_FOUND: 404, VALIDATION_ERROR: 400, CONFLICT: 409,
  INSUFFICIENT_ITEM: 422, INSUFFICIENT_MP: 422, COOLDOWN_ACTIVE: 422, EVOLUTION_REQUIREMENT_NOT_MET: 422,
  UNDISCOVERED: 404, RATE_LIMITED: 429, VERSION_CONFLICT: 409, TEMPORARY_UNAVAILABLE: 503, INTERNAL_ERROR: 500,
};

export class GameError extends Error {
  constructor(public code: ErrorCode, message?: string, public detail?: unknown) {
    super(message ?? ERROR_MESSAGES[code]);
  }
}

export function fail(code: ErrorCode, message?: string, detail?: unknown): never {
  throw new GameError(code, message, detail);
}
