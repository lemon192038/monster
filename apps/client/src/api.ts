// Worker API client. All progression is server-confirmed; nothing here is a source of truth.
import { getAccessToken } from './auth.ts';

export class ApiError extends Error {
  constructor(public code: string, message: string, public status: number, public detail?: unknown) { super(message); }
}

export const API_BASE = (import.meta.env.VITE_API_BASE as string | undefined) ?? '';

export async function api<T = any>(method: string, path: string, body?: unknown, opts: { auth?: boolean; raw?: BodyInit; contentType?: string; token?: string } = {}): Promise<T> {
  const headers: Record<string, string> = {};
  if (opts.auth !== false) {
    const t = opts.token ?? (await getAccessToken());
    if (t) headers.authorization = `Bearer ${t}`;
  }
  let payload: BodyInit | undefined;
  if (opts.raw !== undefined) { payload = opts.raw; if (opts.contentType) headers['content-type'] = opts.contentType; }
  else if (body !== undefined) { payload = JSON.stringify(body); headers['content-type'] = 'application/json'; }
  let res: Response;
  try {
    res = await fetch(`${API_BASE}/api/v1${path}`, { method, headers, body: payload });
  } catch {
    throw new ApiError('TEMPORARY_UNAVAILABLE', '通信できませんでした。接続を確認してください', 0);
  }
  let j: any = null;
  try { j = await res.json(); } catch { /* non json */ }
  if (!j || j.ok !== true) {
    const e = j?.error ?? { code: 'INTERNAL_ERROR', message: 'サーバーでエラーが発生しました' };
    throw new ApiError(e.code, e.message, res.status, e.detail);
  }
  return j.data as T;
}

export function commandId(): string {
  const a = new Uint8Array(16);
  crypto.getRandomValues(a);
  return 'c' + [...a].map((x) => x.toString(16).padStart(2, '0')).join('');
}

export function wsUrl(path: string): string {
  const base = API_BASE || location.origin;
  return base.replace(/^http/, 'ws') + `/api/v1${path}`;
}
