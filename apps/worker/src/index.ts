// Cloudflare Worker entry: /api/v1 router. Static client files are served by Workers Static Assets (wrangler.toml).
import { CLIENT_FILES } from './client-files.gen.ts';
import { GameError } from '@monster/shared';
import type { Env } from './env.ts';
import { corsHeaders, err, errorResponse, ok, requestId } from './http.ts';
import { makeCtx, Router } from './ctx.ts';
import { loadGame } from './game.ts';
import { Db } from './db.ts';
import { registerAccountRoutes } from './routes/account.ts';
import { registerCharacterRoutes } from './routes/characters.ts';
import { registerWorldRoutes } from './routes/world.ts';
import { registerSocialRoutes } from './routes/social.ts';
import { registerMediaRoutes } from './routes/media.ts';
import { registerAdminRoutes } from './routes/admin.ts';
import { registerAssistantRoutes } from './routes/assistant.ts';

export { AreaRoom } from './do/AreaRoom.ts';
export { SocialHub } from './do/SocialHub.ts';

export const router = new Router();
registerAccountRoutes(router);
registerCharacterRoutes(router);
registerWorldRoutes(router);
registerSocialRoutes(router);
registerMediaRoutes(router);
registerAdminRoutes(router);
registerAssistantRoutes(router, (req, env) => handle(req, env));

/** Built client embedded at build time (scripts/embed-client.mjs). Hashed files are cached long, HTML is revalidated. */
function serveClient(path: string, method: string, rid: string): Response {
  if (method !== 'GET' && method !== 'HEAD') return err('NOT_FOUND', rid);
  const key = path === '/' ? '/index.html' : path === '/admin' ? '/admin.html' : path;
  const f = CLIENT_FILES[key];
  if (!f) return err('NOT_FOUND', rid);
  const immutable = key.startsWith('/assets/');
  return new Response(method === 'HEAD' ? null : f.body, { headers: { 'content-type': f.type, 'cache-control': immutable ? 'public, max-age=31536000, immutable' : 'no-cache' } });
}

const MAINTENANCE_OPEN = new Set(['/api/v1/health', '/api/v1/boot', '/api/v1/account/me']);
const SECURITY_HEADERS: Record<string, string> = { 'x-content-type-options': 'nosniff', 'referrer-policy': 'no-referrer', 'x-frame-options': 'DENY' };

export async function handle(req: Request, env: Env): Promise<Response> {
  const rid = requestId(req);
  const url = new URL(req.url);
  const cors = corsHeaders(req, env.ALLOWED_ORIGINS);
  const finish = (res: Response) => {
    if (res.status === 101) return res;
    const h = new Headers(res.headers);
    for (const [k, v] of Object.entries({ ...SECURITY_HEADERS, ...cors })) h.set(k, v);
    return new Response(res.body, { status: res.status, statusText: res.statusText, headers: h });
  };
  if (req.method === 'OPTIONS') return finish(new Response(null, { status: 204 }));
  if (!url.pathname.startsWith('/api/')) return finish(serveClient(url.pathname, req.method, rid));
  const m = router.match(req.method, url.pathname);
  if (m === null) return finish(err('NOT_FOUND', rid));
  if (m === 'method') return finish(err('VALIDATION_ERROR', rid, 'メソッドが許可されていません'));
  const c = makeCtx(req, env, rid, m.params);
  try {
    if (!MAINTENANCE_OPEN.has(url.pathname) && !url.pathname.startsWith('/api/v1/admin/')) {
      const game = await loadGame(new Db(env));
      if (game.cfg.client.maintenance) throw new GameError('TEMPORARY_UNAVAILABLE', game.cfg.client.maintenance_message || 'メンテナンス中です', { maintenance: true });
      if (game.cfg.client.read_only && req.method !== 'GET') throw new GameError('TEMPORARY_UNAVAILABLE', game.cfg.client.read_only_message || '現在は閲覧のみ利用できます', { read_only: true });
    }
    const out = await m.route.handler(c);
    if (m.route.raw && out instanceof Response) return finish(out);
    return finish(ok(out ?? null, rid));
  } catch (e) {
    return finish(errorResponse(e, rid));
  }
}

export default {
  fetch(req: Request, env: Env): Promise<Response> {
    return handle(req, env);
  },
} satisfies ExportedHandler<Env>;
