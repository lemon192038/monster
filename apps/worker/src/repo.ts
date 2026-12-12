import { emptyAccountRecords, GameError, type AccountRecords, type CharacterState } from '@monster/shared';
import type { Db } from './db.ts';
import { q } from './db.ts';

export interface CharacterRow { character_id: string; owner_user_id: string; state: CharacterState; row_version: number; room_id: string | null; room_seen_at: string | null }
export interface AccountRow { auth_user_id: string; records: AccountRecords; records_version: number; is_guest: boolean; terms_version: string | null; account_status: string; profile_image_key: string | null }

export async function loadCharacter(db: Db, id: string): Promise<CharacterRow | null> {
  return db.one<CharacterRow>('characters', `character_id=eq.${q(id)}&deleted_at=is.null&select=character_id,owner_user_id,state,row_version,room_id,room_seen_at`);
}

export async function ownedCharacter(db: Db, id: string, userId: string): Promise<CharacterRow> {
  const row = await loadCharacter(db, id);
  if (!row || row.owner_user_id !== userId) throw new GameError('NOT_FOUND', 'キャラクターが見つかりません'); // do not reveal others' ids
  return row;
}

export async function commitCharacter(db: Db, id: string, rowVersion: number, state: CharacterState, audit: Record<string, unknown>[] = []): Promise<number> {
  return db.rpc<number>('commit_character', { p_id: id, p_row_version: rowVersion, p_state: state, p_audit: audit.length ? audit : null });
}

export function normalizeAccount(r: Partial<AccountRecords> | null | undefined): AccountRecords {
  return { ...emptyAccountRecords(), ...(r ?? {}) };
}

export async function loadAccount(db: Db, userId: string): Promise<AccountRow | null> {
  const row = await db.one<AccountRow>('accounts', `auth_user_id=eq.${q(userId)}&select=auth_user_id,records,records_version,is_guest,terms_version,account_status,profile_image_key`);
  if (row) row.records = normalizeAccount(row.records);
  return row;
}

export async function requireAccount(db: Db, userId: string): Promise<AccountRow> {
  const row = await loadAccount(db, userId);
  if (!row) throw new GameError('AUTH_REQUIRED', 'ゲスト開始またはログインを行ってください');
  if (row.account_status !== 'active') throw new GameError('FORBIDDEN', 'このアカウントは利用できません');
  return row;
}

/** Account records merge with retry: fn must be safe to re-apply on fresh data. */
export async function mutateAccount(db: Db, userId: string, fn: (r: AccountRecords) => void): Promise<AccountRecords> {
  for (let i = 0; i < 4; i++) {
    const row = await requireAccount(db, userId);
    const next = structuredClone(row.records);
    fn(next);
    if (JSON.stringify(next) === JSON.stringify(row.records)) return next;
    try {
      await db.rpc('commit_account', { p_user: userId, p_records_version: row.records_version, p_records: next });
      return next;
    } catch (e) {
      if (!(e instanceof GameError && e.code === 'VERSION_CONFLICT')) throw e;
    }
  }
  throw new GameError('VERSION_CONFLICT');
}

/** Merge additive account progress (discoveries, achievements, titles) computed elsewhere. */
export function mergeAccountProgress(base: AccountRecords, add: AccountRecords) {
  for (const k of ['discovered_species', 'discovered_evolutions', 'titles', 'decorations'] as const) for (const v of add[k]) if (!base[k].includes(v)) base[k].push(v);
  for (const [k, v] of Object.entries(add.achievements)) if (!base.achievements[k]) base.achievements[k] = v;
}

export async function audit(db: Db, row: { actor: string | null; action: string; target?: string; command_id?: string; result?: string; reason_code?: string; detail?: unknown }) {
  try {
    await db.insert('audit_logs', [{ result: 'ok', detail: {}, ...row }]);
  } catch (e) {
    console.error('audit failed', e);
  }
}
