// Supabase Auth (guest = anonymous sign-in issued by Supabase, email login, linking). The session is managed by
// supabase-js; it is not game progression data.
import { createClient, type SupabaseClient, type Session } from '@supabase/supabase-js';

let client: SupabaseClient | null = null;
let session: Session | null = null;
const cfg = { url: '', key: '' };

export function initAuth(url: string, anonKey: string) {
  if (client) return client;
  cfg.url = url; cfg.key = anonKey;
  client = createClient(url, anonKey, { auth: { persistSession: true, autoRefreshToken: true, storageKey: 'monster-auth' } });
  client.auth.onAuthStateChange((_ev, s) => { session = s; });
  return client;
}

export function auth(): SupabaseClient {
  if (!client) throw new Error('auth not initialized');
  return client;
}

export async function currentSession(): Promise<Session | null> {
  if (!client) return null;
  const { data } = await client.auth.getSession();
  session = data.session;
  return session;
}

export async function getAccessToken(): Promise<string | null> {
  if (!client) return null;
  if (session && session.expires_at && session.expires_at * 1000 - Date.now() > 60000) return session.access_token;
  return (await currentSession())?.access_token ?? null;
}

export function isAnonymous(): boolean {
  return !!session?.user?.is_anonymous;
}

function msg(e: { message?: string } | null): string {
  const m = e?.message ?? '';
  if (/Invalid login/i.test(m)) return 'メールアドレスまたはパスワードが違います';
  if (/already registered|already been registered/i.test(m)) return 'このメールアドレスは登録済みです';
  if (/Anonymous sign-ins are disabled/i.test(m)) return 'ゲスト開始は現在利用できません';
  if (/Password should be/i.test(m)) return 'パスワードが短すぎます';
  if (/rate limit/i.test(m)) return '操作が多すぎます。しばらく待ってください';
  return m || '認証に失敗しました';
}

export async function signInGuest() {
  const { error } = await auth().auth.signInAnonymously();
  if (error) throw new Error(msg(error));
}
export async function signInEmail(email: string, password: string) {
  const { error } = await auth().auth.signInWithPassword({ email, password });
  if (error) throw new Error(msg(error));
}
export async function signUpEmail(email: string, password: string) {
  const { data, error } = await auth().auth.signUp({ email, password });
  if (error) throw new Error(msg(error));
  return { needsConfirmation: !data.session };
}
/** Upgrade the current anonymous user in place (same user id): data stays attached. */
export async function upgradeGuest(email: string, password: string) {
  const { error } = await auth().auth.updateUser({ email, password });
  if (error) throw new Error(msg(error));
}
/** Sign in to a permanent account on a throwaway client so the current (guest) session is untouched. */
export async function tokenForEmail(email: string, password: string): Promise<string> {
  const c = createClient(cfg.url, cfg.key, { auth: { persistSession: false, autoRefreshToken: false } });
  const { data, error } = await c.auth.signInWithPassword({ email, password });
  if (error || !data.session) throw new Error(msg(error));
  return data.session.access_token;
}

export async function signOut() {
  await auth().auth.signOut();
  session = null;
}
