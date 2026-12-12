import { ERROR_MESSAGES, GameError, HTTP_STATUS, type ErrorCode } from '@monster/shared';

export function requestId(req: Request): string {
  return req.headers.get('cf-ray') ?? crypto.randomUUID();
}

export function corsHeaders(req: Request, allowed: string | undefined): Record<string, string> {
  const origin = req.headers.get('origin');
  const list = (allowed ?? '').split(',').map((s) => s.trim()).filter(Boolean);
  const ok = origin && (list.includes('*') || list.includes(origin));
  return ok
    ? { 'access-control-allow-origin': origin, 'access-control-allow-headers': 'authorization, content-type', 'access-control-allow-methods': 'GET, POST, PUT, PATCH, DELETE, OPTIONS', vary: 'origin' }
    : {};
}

export function ok(data: unknown, rid: string, status = 200): Response {
  return new Response(JSON.stringify({ ok: true, data, request_id: rid }), { status, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' } });
}

export function err(code: ErrorCode, rid: string, message?: string, detail?: unknown): Response {
  const body: Record<string, unknown> = { ok: false, error: { code, message: message ?? ERROR_MESSAGES[code], ...(detail !== undefined ? { detail } : {}) }, request_id: rid };
  return new Response(JSON.stringify(body), { status: HTTP_STATUS[code], headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' } });
}

export function errorResponse(e: unknown, rid: string): Response {
  if (e instanceof GameError) return err(e.code, rid, e.message, e.detail);
  console.error('internal', rid, e instanceof Error ? e.stack : e);
  return err('INTERNAL_ERROR', rid); // never leak SQL or internal exceptions (§32)
}

export async function readJson(req: Request, maxBytes = 64 * 1024): Promise<Record<string, unknown>> {
  const len = Number(req.headers.get('content-length') ?? 0);
  if (len > maxBytes) throw new GameError('VALIDATION_ERROR', 'リクエストが大きすぎます');
  const text = await req.text();
  if (text.length > maxBytes) throw new GameError('VALIDATION_ERROR', 'リクエストが大きすぎます');
  if (!text) return {};
  try {
    const v = JSON.parse(text);
    if (typeof v !== 'object' || v === null || Array.isArray(v)) throw new Error();
    return v as Record<string, unknown>;
  } catch {
    throw new GameError('VALIDATION_ERROR', 'JSONの形式が不正です');
  }
}

export function str(v: unknown, field: string, max = 200): string {
  if (typeof v !== 'string' || v.length === 0 || v.length > max) throw new GameError('VALIDATION_ERROR', `${field}が不正です`);
  return v;
}

export const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export function uuid(v: unknown, field: string): string {
  if (typeof v !== 'string' || !UUID_RE.test(v)) throw new GameError('NOT_FOUND', `${field}が見つかりません`);
  return v.toLowerCase();
}
