// Local stand-in for the Supabase API gateway: /auth/v1 -> GoTrue, /rest/v1 -> PostgREST.
import http from 'node:http';
const routes = [['/auth/v1', 9999], ['/rest/v1', 3000]];
const port = Number(process.env.GATEWAY_PORT ?? 54321);
http.createServer((req, res) => {
  res.setHeader('access-control-allow-origin', '*');
  res.setHeader('access-control-allow-headers', 'authorization, apikey, content-type, x-client-info, prefer, accept-profile, content-profile, x-supabase-api-version');
  res.setHeader('access-control-allow-methods', 'GET, POST, PUT, PATCH, DELETE, OPTIONS');
  if (req.method === 'OPTIONS') { res.writeHead(204); res.end(); return; }
  const r = routes.find(([p]) => req.url.startsWith(p + '/') || req.url === p);
  if (!r) { res.writeHead(404); res.end('not found'); return; }
  const up = http.request({ host: '127.0.0.1', port: r[1], path: req.url.slice(r[0].length) || '/', method: req.method, headers: { ...req.headers, host: `127.0.0.1:${r[1]}` } }, (u) => {
    res.writeHead(u.statusCode ?? 502, u.headers);
    u.pipe(res);
  });
  up.on('error', (e) => { res.writeHead(502); res.end(String(e)); });
  req.pipe(up);
}).listen(port, '127.0.0.1', () => console.log(`gateway on :${port}`));
