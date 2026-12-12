-- Save snapshots for recovery / investigation (spec: セーブスナップショット, §114).
-- Snapshots are never used to undo a confirmed death: restore refuses a snapshot older than the latest death.

alter table public.save_snapshots
  add column if not exists character_version int,
  add column if not exists schema_version int not null default 1,
  add column if not exists snapshot_hash text,
  add column if not exists deaths int not null default 0;

-- Records a snapshot whenever evolution count, death count or life state changes, and at most every 6 hours otherwise.
create or replace function public.snapshot_on_commit()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  last_at timestamptz;
  why text := null;
  keep int := 30;
begin
  if (new.state #>> '{records,evolutions}') is distinct from (old.state #>> '{records,evolutions}') then why := 'evolution';
  elsif (new.state #>> '{records,deaths}') is distinct from (old.state #>> '{records,deaths}') then why := 'death';
  elsif new.life_state is distinct from old.life_state then why := 'life_state';
  else
    select max(created_at) into last_at from public.save_snapshots where character_id = new.character_id;
    if last_at is null or last_at < now() - interval '6 hours' then why := 'periodic'; end if;
  end if;
  if why is null then return new; end if;
  insert into public.save_snapshots (character_id, row_version, reason, state, character_version, schema_version, snapshot_hash, deaths)
  values (new.character_id, new.row_version, why, new.state, new.version,
          coalesce((new.state->>'schema_version')::int, 1), md5(new.state::text),
          coalesce((new.state #>> '{records,deaths}')::int, 0));
  delete from public.save_snapshots s
   where s.character_id = new.character_id
     and s.id not in (select id from public.save_snapshots where character_id = new.character_id order by created_at desc, id desc limit keep);
  return new;
end $$;

drop trigger if exists characters_snapshot on public.characters;
create trigger characters_snapshot after update of state on public.characters
  for each row execute function public.snapshot_on_commit();

-- Restores a snapshot as a new version (never rewinds row_version), after integrity checks.
create or replace function public.restore_snapshot(p_snapshot_id bigint, p_actor uuid, p_reason text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  s record;
  c record;
  new_state jsonb;
  rv bigint;
begin
  if p_reason is null or length(trim(p_reason)) < 2 then raise exception 'VALIDATION_ERROR' using errcode = 'P0001'; end if;
  select * into s from public.save_snapshots where id = p_snapshot_id;
  if not found then raise exception 'NOT_FOUND' using errcode = 'P0001'; end if;
  select * into c from public.characters where character_id = s.character_id and deleted_at is null for update;
  if not found then raise exception 'NOT_FOUND' using errcode = 'P0001'; end if;
  if s.snapshot_hash is null or md5(s.state::text) <> s.snapshot_hash then raise exception 'SNAPSHOT_CORRUPT' using errcode = 'P0001'; end if;
  if s.schema_version <> coalesce((c.state->>'schema_version')::int, 1) then raise exception 'SNAPSHOT_SCHEMA' using errcode = 'P0001'; end if;
  if s.deaths < coalesce((c.state #>> '{records,deaths}')::int, 0) then raise exception 'SNAPSHOT_BEFORE_DEATH' using errcode = 'P0001'; end if;
  new_state := jsonb_set(s.state, '{version}', to_jsonb(c.version + 1));
  new_state := jsonb_set(new_state, '{recent_commands}', coalesce(c.state->'recent_commands', '[]'::jsonb));
  rv := public.commit_character(c.character_id, c.row_version, new_state,
    jsonb_build_array(jsonb_build_object('actor', coalesce(p_actor::text, ''), 'action', 'admin.snapshot_restore', 'result', 'ok',
      'reason_code', left(p_reason, 200), 'detail', jsonb_build_object('snapshot_id', s.id, 'from_version', c.version))));
  return jsonb_build_object('character_id', c.character_id, 'row_version', rv, 'version', c.version + 1);
end $$;

revoke all on function public.snapshot_on_commit() from public, anon, authenticated;
revoke all on function public.restore_snapshot(bigint, uuid, text) from public, anon, authenticated;
grant execute on function public.restore_snapshot(bigint, uuid, text) to service_role;
