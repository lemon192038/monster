// Prints local-only anon/service JWTs signed with the throwaway local secret.
import { createHmac } from 'node:crypto';
const secret = process.env.LOCAL_JWT_SECRET ?? 'local-dev-jwt-secret-not-for-production-0123456789';
const b64 = (o) => Buffer.from(JSON.stringify(o)).toString('base64url');
const sign = (payload) => {
  const h = b64({ alg: 'HS256', typ: 'JWT' }), p = b64(payload);
  return `${h}.${p}.${createHmac('sha256', secret).update(`${h}.${p}`).digest('base64url')}`;
};
const exp = Math.floor(Date.now() / 1000) + 10 * 365 * 86400;
console.log(`SUPABASE_URL=http://127.0.0.1:54321`);
console.log(`SUPABASE_ANON_KEY=${sign({ role: 'anon', iss: 'supabase-local', exp })}`);
console.log(`SUPABASE_SERVICE_ROLE_KEY=${sign({ role: 'service_role', iss: 'supabase-local', exp })}`);
console.log(`SUPABASE_JWT_SECRET=${secret}`);
console.log(`DATABASE_URL=postgres://postgres@127.0.0.1:54322/postgres`);
