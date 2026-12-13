// Durable Object addressing in one place.
// A Durable Object stays where it was first created, so rooms and the social hub are created near the players
// (DO_LOCATION_HINT, e.g. "apac") and their names carry DO_GENERATION so a generation can be moved by changing it.
import type { Env } from './env.ts';

function opts(env: Env): DurableObjectNamespaceGetDurableObjectOptions | undefined {
  return env.DO_LOCATION_HINT ? { locationHint: env.DO_LOCATION_HINT as DurableObjectLocationHint } : undefined;
}
const gen = (env: Env) => (env.DO_GENERATION ? `${env.DO_GENERATION}:` : '');

export function areaStub(env: Env, room: string): DurableObjectStub {
  return env.AREA.get(env.AREA.idFromName(gen(env) + room), opts(env));
}

export function hubStub(env: Env): DurableObjectStub {
  return env.SOCIAL.get(env.SOCIAL.idFromName(`${gen(env)}global`), opts(env));
}
