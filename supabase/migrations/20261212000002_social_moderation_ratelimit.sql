-- Profile image moderation state, fixed-window rate limiting and import hash tracking. Additive only.

alter table public.accounts add column if not exists profile_image_status text not null default 'none'
  check (profile_image_status in ('none', 'pending', 'approved', 'rejected'));
alter table public.accounts add column if not exists linked_at timestamptz;

create table if not exists public.rate_limits (
  key text not null,
  window_start timestamptz not null,
  hits int not null default 0,
  primary key (key, window_start)
);
alter table public.rate_limits enable row level security;

create table if not exists public.content_imports (
  hash text primary key,
  actor uuid,
  record_count int not null,
  applied_at timestamptz not null default now(),
  previous jsonb not null default '[]'::jsonb  -- rollback information: previous versions of overwritten records
);
alter table public.content_imports enable row level security;

-- returns true when the call is allowed
create or replace function public.rate_hit(p_key text, p_window_sec int, p_limit int)
returns boolean language plpgsql security definer set search_path = public as $$
declare
  ws timestamptz := to_timestamp(floor(extract(epoch from now()) / p_window_sec) * p_window_sec);
  n int;
begin
  insert into public.rate_limits (key, window_start, hits) values (p_key, ws, 1)
  on conflict (key, window_start) do update set hits = public.rate_limits.hits + 1
  returning hits into n;
  if random() < 0.01 then
    delete from public.rate_limits where window_start < now() - interval '1 day';
  end if;
  return n <= p_limit;
end $$;

-- move a guest's characters and progress to a permanent account without overwriting (§120 link-guest)
create or replace function public.link_guest(p_guest uuid, p_target uuid, p_records jsonb)
returns int language plpgsql security definer set search_path = public as $$
declare n int;
begin
  if p_guest = p_target then raise exception 'CONFLICT' using errcode = 'P0001'; end if;
  perform 1 from public.accounts where auth_user_id in (p_guest, p_target) order by auth_user_id for update;
  if not exists (select 1 from public.accounts where auth_user_id = p_guest and is_guest) then
    raise exception 'NOT_FOUND' using errcode = 'P0001';
  end if;
  if exists (select 1 from public.characters where owner_user_id = p_target and deleted_at is null) then
    raise exception 'CONFLICT' using errcode = 'P0001';
  end if;
  update public.characters set owner_user_id = p_target,
         state = jsonb_set(state, '{owner_user_id}', to_jsonb(p_target::text)), row_version = row_version + 1, updated_at = now()
   where owner_user_id = p_guest;
  get diagnostics n = row_count;
  update public.accounts set records = p_records, records_version = records_version + 1, is_guest = false, linked_at = now()
   where auth_user_id = p_target;
  insert into public.discoveries (owner_user_id, species_id, first_discovered_at, discovery_source)
  select p_target, species_id, first_discovered_at, discovery_source from public.discoveries where owner_user_id = p_guest
  on conflict do nothing;
  delete from public.discoveries where owner_user_id = p_guest;
  update public.accounts set account_status = 'deleted', records = '{}'::jsonb where auth_user_id = p_guest;
  insert into public.audit_logs (actor, action, target, detail) values (p_target, 'link_guest', p_guest::text, jsonb_build_object('characters', n));
  return n;
end $$;

revoke all on function public.rate_hit(text, int, int) from public, anon, authenticated;
revoke all on function public.link_guest(uuid, uuid, jsonb) from public, anon, authenticated;
grant execute on function public.rate_hit(text, int, int) to service_role;
grant execute on function public.link_guest(uuid, uuid, jsonb) to service_role;
