// WebSocket load test against a running Worker (local wrangler dev or a deployed staging Worker).
//   npx tsx tests/load/ws-load.ts [players=100] [seconds=60] [room_limit]
// Each simulated player connects to the field, moves in random directions, attacks and pings, like a touch player.
// Reports connect success, snapshot interval (expected ~100 ms), ping RTT, bytes per snapshot, and the rooms'
// own tick processing time from /api/v1/admin/rooms. Results describe this machine only, not Cloudflare capacity.
import { api, anonUser, cid, connectRoom, emailUser, service, sleep, type WsClient } from '../integration/helpers.ts';

const N = Number(process.argv[2] ?? 100);
const SECONDS = Number(process.argv[3] ?? 60);
const ROOM_LIMIT = process.argv[4] ? Number(process.argv[4]) : null;
const DIRS = ['up', 'down', 'left', 'right', null] as const;

const pct = (a: number[], p: number) => (a.length ? [...a].sort((x, y) => x - y)[Math.min(a.length - 1, Math.floor((a.length * p) / 100))]! : 0);

async function setConfig(patch: (d: any) => void) {
  const [cur] = await service<any[]>('game_config?select=version,data&order=version.desc&limit=1');
  const data = structuredClone(cur.data ?? {});
  patch(data);
  await service('rpc/config_update', { method: 'POST', body: JSON.stringify({ p_expected_version: cur.version, p_data: data, p_actor: null, p_reason: 'load test' }) });
}

async function makePlayer(i: number) {
  const u = await anonUser();
  const g = await api('POST', '/api/v1/guest/start', u.token, {});
  if (!g.ok) throw new Error(`guest/start ${g.raw}`);
  const boot = await api('GET', '/api/v1/boot');
  const ch = await api('POST', '/api/v1/characters', u.token, { name: `負荷${i}`, color_id: boot.data.body_colors[i % boot.data.body_colors.length].color_id, command_id: cid() });
  if (!ch.ok) throw new Error(`create ${ch.raw}`);
  return { token: u.token, id: ch.data.character.id as string };
}

async function main() {
  const adm = await emailUser();
  await service('admins', { method: 'POST', body: JSON.stringify([{ user_id: adm.id, role: 'admin' }]) });
  let prevLimit: number | undefined;
  if (ROOM_LIMIT) {
    await setConfig((d) => { prevLimit = d.world?.region_instance_limit; d.world = { ...(d.world ?? {}), region_instance_limit: ROOM_LIMIT }; });
    await sleep(11000); // Worker and rooms reload config within ~10 s
  }
  const t0 = Date.now();
  const players: { token: string; id: string }[] = [];
  for (let i = 0; i < N; i += 10) players.push(...(await Promise.all(Array.from({ length: Math.min(10, N - i) }, (_, k) => makePlayer(i + k)))));
  const setupMs = Date.now() - t0;

  const clients: WsClient[] = [];
  let connectFail = 0;
  const c0 = Date.now();
  for (let i = 0; i < players.length; i += 10) {
    const batch = await Promise.allSettled(players.slice(i, i + 10).map((p) => connectRoom(p.token, p.id)));
    for (const b of batch) { if (b.status === 'fulfilled') clients.push(b.value); else connectFail++; }
  }
  const connectMs = Date.now() - c0;
  await Promise.all(clients.map((c) => c.wait((m) => m.t === 's', 15000).catch(() => null)));
  await api('GET', '/api/v1/admin/rooms?region=grassland&reset=1', adm.token);

  const gaps: number[] = [], rtts: number[] = [], sizes: number[] = [];
  let errors = 0, closed = 0;
  const lastAt = new Map<WsClient, number>();
  for (const c of clients) {
    c.ws.addEventListener('message', (ev) => {
      const raw = String(ev.data);
      const now = Date.now();
      if (raw.startsWith('{"t":"s"')) {
        sizes.push(raw.length);
        const prev = lastAt.get(c);
        if (prev) gaps.push(now - prev);
        lastAt.set(c, now);
      } else if (raw.startsWith('{"t":"pong"')) {
        rtts.push(now - JSON.parse(raw).at);
      } else if (raw.includes('"code":"INTERNAL_ERROR"')) errors++;
    });
    c.ws.addEventListener('close', () => { closed++; });
  }
  let seq = 0;
  const timers = clients.map((c, i) => {
    let n = i;
    return setInterval(() => {
      n++;
      if (c.closed) return;
      c.send({ t: 'move', dir: DIRS[Math.floor(Math.random() * DIRS.length)], seq: ++seq });
      if (n % 4 === 0) { c.send({ t: 'attack', down: true }); c.send({ t: 'attack', down: false }); }
      if (n % 8 === 0) c.send({ t: 'ping', at: Date.now() });
    }, 250);
  });
  await sleep(SECONDS * 1000);
  timers.forEach(clearInterval);
  const rooms = await api('GET', '/api/v1/admin/rooms?region=grassland', adm.token);
  for (const c of clients) c.close();
  if (ROOM_LIMIT) await setConfig((d) => { d.world = { ...(d.world ?? {}) }; if (prevLimit === undefined) delete d.world.region_instance_limit; else d.world.region_instance_limit = prevLimit; });

  console.log(JSON.stringify({
    players: N, seconds: SECONDS, room_limit: ROOM_LIMIT ?? 'config default',
    setup_ms: setupMs, connect_ms: connectMs, connected: clients.length, connect_failed: connectFail, closed_during_run: closed, server_errors: errors,
    snapshot_gap_ms: { p50: pct(gaps, 50), p95: pct(gaps, 95), p99: pct(gaps, 99), max: Math.max(0, ...gaps), samples: gaps.length },
    ping_rtt_ms: { p50: pct(rtts, 50), p95: pct(rtts, 95), max: Math.max(0, ...rtts), samples: rtts.length },
    snapshot_bytes: { avg: Math.round(sizes.reduce((a, b) => a + b, 0) / Math.max(1, sizes.length)), max: Math.max(0, ...sizes) },
    rooms: rooms.data?.rooms,
  }, null, 2));
  process.exit(0);
}

main().catch((e) => { console.error(e); process.exit(1); });
