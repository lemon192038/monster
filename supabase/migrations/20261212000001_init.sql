-- Initial schema (spec 01 §24, §31). Definition data and player progression are separated.
-- All tables have RLS enabled. Clients never write directly; the Worker uses the service role.

create extension if not exists pgcrypto;

-- ---------------------------------------------------------------- accounts
create table public.accounts (
  auth_user_id uuid primary key references auth.users(id) on delete cascade,
  account_status text not null default 'active' check (account_status in ('active', 'suspended', 'deleted')),
  is_guest boolean not null default true,
  terms_version text,
  records jsonb not null default '{}'::jsonb,          -- AccountRecords: discoveries, achievements, titles, decorations
  records_version bigint not null default 1,
  profile_image_key text,
  created_at timestamptz not null default now(),
  last_login_at timestamptz not null default now()
);

create table public.admins (
  user_id uuid primary key references auth.users(id) on delete cascade,
  role text not null check (role in ('owner', 'admin', 'reviewer', 'editor')),
  granted_by uuid,
  granted_at timestamptz not null default now()
);

-- ---------------------------------------------------------------- characters
create table public.characters (
  character_id uuid primary key default gen_random_uuid(),
  owner_user_id uuid not null references auth.users(id) on delete cascade,
  name text not null check (char_length(name) between 1 and 16),
  species_id text not null,
  level int not null check (level between 1 and 100),
  experience bigint not null default 0 check (experience >= 0),
  hp_current int not null default 0,
  mp_current int not null default 0,
  color_id text not null,
  pvp_enabled boolean not null default false,
  life_state text not null default 'alive' check (life_state in ('alive', 'dead')),
  state jsonb not null,                                -- full CharacterState (individual growth data)
  version int not null default 1,                      -- logical version used as expected_version
  row_version bigint not null default 1,               -- internal compare-and-set counter
  create_command_id text not null,
  room_id text,
  room_seen_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  deleted_at timestamptz,
  unique (owner_user_id, create_command_id)
);
create index characters_owner_idx on public.characters (owner_user_id) where deleted_at is null;

create table public.learned_skills (
  character_id uuid not null references public.characters(character_id) on delete cascade,
  skill_id text not null,
  acquired_method text not null,
  source_id text,
  acquired_at timestamptz not null default now(),
  primary key (character_id, skill_id)
);

create table public.inventory (
  character_id uuid not null references public.characters(character_id) on delete cascade,
  item_id text not null,
  quantity bigint not null check (quantity > 0),
  acquired_at timestamptz not null default now(),
  version int not null default 1,
  primary key (character_id, item_id)
);

create table public.discoveries (
  owner_user_id uuid not null references auth.users(id) on delete cascade,
  species_id text not null,
  first_discovered_at timestamptz not null default now(),
  discovery_source text not null default 'world',
  primary key (owner_user_id, species_id)
);

create table public.exploration (
  character_id uuid not null references public.characters(character_id) on delete cascade,
  map_key text not null,
  bits text not null,
  updated_at timestamptz not null default now(),
  primary key (character_id, map_key)
);

create table public.save_snapshots (
  id bigserial primary key,
  character_id uuid not null references public.characters(character_id) on delete cascade,
  row_version bigint not null,
  reason text not null,
  state jsonb not null,
  created_at timestamptz not null default now()
);
create index save_snapshots_char_idx on public.save_snapshots (character_id, created_at desc);

-- ---------------------------------------------------------------- content (definitions)
create table public.content (
  kind text not null,
  id text not null check (id ~ '^[a-z0-9][a-z0-9_]{1,63}$'),
  status text not null check (status in ('draft', 'review', 'published', 'disabled', 'ended', 'archived')),
  version int not null default 1,
  data jsonb not null,
  updated_by uuid,
  updated_at timestamptz not null default now(),
  primary key (kind, id)
);

create table public.content_history (
  id bigserial primary key,
  kind text not null,
  content_id text not null,
  version int not null,
  status text not null,
  data jsonb not null,
  changed_by uuid,
  reason text,
  changed_at timestamptz not null default now()
);
create index content_history_idx on public.content_history (kind, content_id, version desc);

create table public.content_meta (
  id int primary key check (id = 1),
  revision bigint not null default 1
);
insert into public.content_meta (id, revision) values (1, 1);

-- tunable configuration with change history (§173-174); fixed rules are not stored here
create table public.game_config (
  version int primary key,
  data jsonb not null,
  reason text not null,
  changed_by uuid,
  changed_at timestamptz not null default now()
);
insert into public.game_config (version, data, reason) values (1, '{}'::jsonb, 'initial defaults');

create table public.assets (
  asset_id text primary key check (asset_id ~ '^[a-z0-9][a-z0-9_]{1,63}$'),
  kind text not null check (kind in ('image', 'audio')),
  storage_key text not null,
  content_type text not null,
  bytes int not null,
  author text not null,
  source_url text,
  license text not null,
  license_verified_at date not null,
  modified boolean not null default false,
  status text not null default 'active' check (status in ('active', 'archived')),
  created_by uuid,
  created_at timestamptz not null default now()
);

-- ---------------------------------------------------------------- social
create table public.friend_requests (
  request_id uuid primary key default gen_random_uuid(),
  from_user uuid not null references auth.users(id) on delete cascade,
  to_user uuid not null references auth.users(id) on delete cascade,
  status text not null default 'pending' check (status in ('pending', 'accepted', 'declined', 'cancelled')),
  created_at timestamptz not null default now(),
  responded_at timestamptz,
  check (from_user <> to_user)
);
create unique index friend_requests_pending_uq on public.friend_requests (least(from_user, to_user), greatest(from_user, to_user)) where status = 'pending';

create table public.friendships (
  user_a uuid not null references auth.users(id) on delete cascade,
  user_b uuid not null references auth.users(id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (user_a, user_b),
  check (user_a < user_b)
);

create table public.blocks (
  blocker uuid not null references auth.users(id) on delete cascade,
  blocked uuid not null references auth.users(id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (blocker, blocked),
  check (blocker <> blocked)
);

create table public.parties (
  party_id uuid primary key default gen_random_uuid(),
  leader_user_id uuid not null references auth.users(id) on delete cascade,
  created_at timestamptz not null default now(),
  disbanded_at timestamptz
);
create table public.party_members (
  party_id uuid not null references public.parties(party_id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  joined_at timestamptz not null default now(),
  left_at timestamptz,
  primary key (party_id, user_id, joined_at)
);
create unique index party_members_active_uq on public.party_members (user_id) where left_at is null;

create table public.duel_sessions (
  duel_id text primary key,
  challenger uuid not null,
  target uuid not null,
  status text not null check (status in ('ended', 'cancelled')),
  winner uuid,
  reason text,
  created_at timestamptz not null default now()
);

create table public.chat_messages (
  id bigserial primary key,
  channel text not null check (channel in ('private', 'party')),
  sender uuid not null references auth.users(id) on delete cascade,
  recipient uuid references auth.users(id) on delete cascade,
  party_id uuid,
  body text not null check (char_length(body) between 1 and 500),
  created_at timestamptz not null default now()
);
create index chat_messages_recipient_idx on public.chat_messages (recipient, created_at desc);

create table public.audit_logs (
  id bigserial primary key,
  actor uuid,
  action text not null,
  target text,
  command_id text,
  result text not null default 'ok',
  reason_code text,
  detail jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);
create index audit_logs_created_idx on public.audit_logs (created_at desc);

create table public.command_log (
  user_id uuid not null,
  command_id text not null,
  response jsonb not null,
  created_at timestamptz not null default now(),
  primary key (user_id, command_id)
);

-- ---------------------------------------------------------------- RLS
alter table public.accounts enable row level security;
alter table public.admins enable row level security;
alter table public.characters enable row level security;
alter table public.learned_skills enable row level security;
alter table public.inventory enable row level security;
alter table public.discoveries enable row level security;
alter table public.exploration enable row level security;
alter table public.save_snapshots enable row level security;
alter table public.content enable row level security;
alter table public.content_history enable row level security;
alter table public.content_meta enable row level security;
alter table public.game_config enable row level security;
alter table public.assets enable row level security;
alter table public.friend_requests enable row level security;
alter table public.friendships enable row level security;
alter table public.blocks enable row level security;
alter table public.parties enable row level security;
alter table public.party_members enable row level security;
alter table public.duel_sessions enable row level security;
alter table public.chat_messages enable row level security;
alter table public.audit_logs enable row level security;
alter table public.command_log enable row level security;

-- read-only self access for signed-in users; no insert/update/delete policies exist for clients.
create policy accounts_self_read on public.accounts for select to authenticated using (auth_user_id = auth.uid());
create policy characters_self_read on public.characters for select to authenticated using (owner_user_id = auth.uid());
create policy learned_skills_self_read on public.learned_skills for select to authenticated
  using (exists (select 1 from public.characters c where c.character_id = learned_skills.character_id and c.owner_user_id = auth.uid()));
create policy inventory_self_read on public.inventory for select to authenticated
  using (exists (select 1 from public.characters c where c.character_id = inventory.character_id and c.owner_user_id = auth.uid()));
create policy discoveries_self_read on public.discoveries for select to authenticated using (owner_user_id = auth.uid());
create policy friend_requests_party_read on public.friend_requests for select to authenticated using (from_user = auth.uid() or to_user = auth.uid());
create policy friendships_party_read on public.friendships for select to authenticated using (user_a = auth.uid() or user_b = auth.uid());
create policy blocks_self_read on public.blocks for select to authenticated using (blocker = auth.uid());
create policy chat_self_read on public.chat_messages for select to authenticated using (sender = auth.uid() or recipient = auth.uid());
-- content, config, admins, audit logs, assets, snapshots: no client policies (Worker only).

revoke all on all tables in schema public from anon;
grant select on all tables in schema public to authenticated;
grant all on all tables in schema public to service_role;
grant usage, select on all sequences in schema public to service_role;

-- ---------------------------------------------------------------- functions (service role only)
create or replace function public.commit_character(p_id uuid, p_row_version bigint, p_state jsonb, p_audit jsonb default null)
returns bigint language plpgsql security definer set search_path = public as $$
declare
  v bigint;
begin
  update public.characters set
    state = p_state,
    row_version = row_version + 1,
    version = (p_state->>'version')::int,
    name = p_state->>'name',
    species_id = p_state->>'species_id',
    level = (p_state->>'level')::int,
    experience = (p_state->>'experience')::bigint,
    hp_current = (p_state->>'hp')::int,
    mp_current = (p_state->>'mp')::int,
    color_id = p_state->>'color_id',
    pvp_enabled = (p_state->>'pvp_enabled')::boolean,
    life_state = p_state->>'life_state',
    updated_at = now()
  where character_id = p_id and row_version = p_row_version and deleted_at is null
  returning row_version into v;
  if v is null then
    raise exception 'VERSION_CONFLICT' using errcode = 'P0001';
  end if;

  delete from public.learned_skills ls
   where ls.character_id = p_id and not (p_state->'skills' ? ls.skill_id);
  insert into public.learned_skills (character_id, skill_id, acquired_method, source_id, acquired_at)
  select p_id, k, e->>'method', e->>'source_id', coalesce(nullif(e->>'at', '')::timestamptz, now())
    from jsonb_each(p_state->'skills') as s(k, e)
  on conflict (character_id, skill_id) do update set acquired_method = excluded.acquired_method, source_id = excluded.source_id;

  delete from public.inventory i
   where i.character_id = p_id and not (p_state->'inventory' ? i.item_id);
  insert into public.inventory (character_id, item_id, quantity)
  select p_id, k, (q #>> '{}')::bigint from jsonb_each(p_state->'inventory') as s(k, q) where (q #>> '{}')::bigint > 0
  on conflict (character_id, item_id) do update
    set quantity = excluded.quantity, version = public.inventory.version + 1
    where public.inventory.quantity <> excluded.quantity;

  if p_audit is not null and jsonb_typeof(p_audit) = 'array' then
    insert into public.audit_logs (actor, action, target, command_id, result, reason_code, detail)
    select nullif(a->>'actor', '')::uuid, a->>'action', p_id::text, a->>'command_id', coalesce(a->>'result', 'ok'), a->>'reason_code', coalesce(a->'detail', '{}'::jsonb)
      from jsonb_array_elements(p_audit) a;
  end if;
  return v;
end $$;

create or replace function public.create_character(p_owner uuid, p_command_id text, p_state jsonb, p_max int)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  existing record;
  cnt int;
  newid uuid;
begin
  select character_id, state, row_version into existing from public.characters where owner_user_id = p_owner and create_command_id = p_command_id;
  if found then
    return jsonb_build_object('character_id', existing.character_id, 'state', existing.state, 'row_version', existing.row_version, 'replayed', true);
  end if;
  perform 1 from public.accounts where auth_user_id = p_owner for update;
  select count(*) into cnt from public.characters where owner_user_id = p_owner and deleted_at is null;
  if cnt >= p_max then
    raise exception 'CHARACTER_LIMIT' using errcode = 'P0001';
  end if;
  newid := (p_state->>'id')::uuid;
  insert into public.characters (character_id, owner_user_id, name, species_id, level, experience, hp_current, mp_current, color_id, pvp_enabled, life_state, state, version, create_command_id)
  values (newid, p_owner, p_state->>'name', p_state->>'species_id', 1, 0, (p_state->>'hp')::int, (p_state->>'mp')::int, p_state->>'color_id', false, 'alive', p_state, 1, p_command_id);
  insert into public.learned_skills (character_id, skill_id, acquired_method, source_id)
  select newid, k, e->>'method', e->>'source_id' from jsonb_each(p_state->'skills') as s(k, e);
  insert into public.audit_logs (actor, action, target, command_id) values (p_owner, 'character_create', newid::text, p_command_id);
  return jsonb_build_object('character_id', newid, 'state', p_state, 'row_version', 1, 'replayed', false);
end $$;

create or replace function public.commit_account(p_user uuid, p_records_version bigint, p_records jsonb)
returns bigint language plpgsql security definer set search_path = public as $$
declare v bigint;
begin
  update public.accounts set records = p_records, records_version = records_version + 1
   where auth_user_id = p_user and records_version = p_records_version
  returning records_version into v;
  if v is null then
    raise exception 'VERSION_CONFLICT' using errcode = 'P0001';
  end if;
  insert into public.discoveries (owner_user_id, species_id)
  select p_user, x from jsonb_array_elements_text(coalesce(p_records->'discovered_species', '[]'::jsonb)) x
  on conflict do nothing;
  return v;
end $$;

-- content writes keep history, bump revision and audit in one transaction
create or replace function public.content_write(p_kind text, p_id text, p_expected_version int, p_status text, p_data jsonb, p_actor uuid, p_reason text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  cur record;
  newv int;
begin
  select * into cur from public.content where kind = p_kind and id = p_id for update;
  if found then
    if p_expected_version is not null and cur.version <> p_expected_version then
      raise exception 'VERSION_CONFLICT' using errcode = 'P0001';
    end if;
    newv := cur.version + 1;
    update public.content set status = p_status, data = coalesce(p_data, cur.data), version = newv, updated_by = p_actor, updated_at = now()
     where kind = p_kind and id = p_id;
  else
    if p_expected_version is not null and p_expected_version <> 0 then
      raise exception 'NOT_FOUND' using errcode = 'P0001';
    end if;
    newv := 1;
    insert into public.content (kind, id, status, version, data, updated_by) values (p_kind, p_id, p_status, 1, p_data, p_actor);
  end if;
  insert into public.content_history (kind, content_id, version, status, data, changed_by, reason)
  select kind, id, version, status, data, p_actor, p_reason from public.content where kind = p_kind and id = p_id;
  update public.content_meta set revision = revision + 1 where id = 1;
  insert into public.audit_logs (actor, action, target, detail)
  values (p_actor, 'content_write', p_kind || ':' || p_id, jsonb_build_object('status', p_status, 'version', newv, 'reason', p_reason));
  return jsonb_build_object('kind', p_kind, 'id', p_id, 'version', newv, 'status', p_status);
end $$;

-- bulk import apply: all or nothing (§112)
create or replace function public.content_import(p_records jsonb, p_actor uuid, p_reason text)
returns int language plpgsql security definer set search_path = public as $$
declare
  r jsonb;
  n int := 0;
begin
  for r in select * from jsonb_array_elements(p_records) loop
    perform public.content_write(r->>'kind', r->>'id', null, r->>'status', r->'data', p_actor, p_reason);
    n := n + 1;
  end loop;
  return n;
end $$;

create or replace function public.config_update(p_expected_version int, p_data jsonb, p_actor uuid, p_reason text)
returns int language plpgsql security definer set search_path = public as $$
declare cur int;
begin
  select max(version) into cur from public.game_config;
  if cur <> p_expected_version then
    raise exception 'VERSION_CONFLICT' using errcode = 'P0001';
  end if;
  insert into public.game_config (version, data, reason, changed_by) values (cur + 1, p_data, p_reason, p_actor);
  insert into public.audit_logs (actor, action, target, detail) values (p_actor, 'config_update', 'game_config', jsonb_build_object('version', cur + 1, 'reason', p_reason));
  return cur + 1;
end $$;

-- friend request acceptance enforcing the 100 friend limit atomically (§81, フレンド上限競合)
create or replace function public.accept_friend_request(p_request uuid, p_user uuid, p_limit int)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  req record;
  a uuid; b uuid;
  ca int; cb int;
begin
  select * into req from public.friend_requests where request_id = p_request for update;
  if not found or req.to_user <> p_user then raise exception 'NOT_FOUND' using errcode = 'P0001'; end if;
  if req.status <> 'pending' then raise exception 'CONFLICT' using errcode = 'P0001'; end if;
  a := least(req.from_user, req.to_user); b := greatest(req.from_user, req.to_user);
  perform 1 from public.accounts where auth_user_id in (a, b) order by auth_user_id for update;
  select count(*) into ca from public.friendships where user_a = req.from_user or user_b = req.from_user;
  select count(*) into cb from public.friendships where user_a = req.to_user or user_b = req.to_user;
  if ca >= p_limit or cb >= p_limit then raise exception 'FRIEND_LIMIT' using errcode = 'P0001'; end if;
  if exists (select 1 from public.blocks where (blocker = a and blocked = b) or (blocker = b and blocked = a)) then
    raise exception 'FORBIDDEN' using errcode = 'P0001';
  end if;
  insert into public.friendships (user_a, user_b) values (a, b) on conflict do nothing;
  update public.friend_requests set status = 'accepted', responded_at = now() where request_id = p_request;
  return jsonb_build_object('user_a', a, 'user_b', b);
end $$;

-- block removes friendship and pending requests in one transaction
create or replace function public.block_user(p_blocker uuid, p_blocked uuid)
returns void language plpgsql security definer set search_path = public as $$
begin
  insert into public.blocks (blocker, blocked) values (p_blocker, p_blocked) on conflict do nothing;
  delete from public.friendships where user_a = least(p_blocker, p_blocked) and user_b = greatest(p_blocker, p_blocked);
  update public.friend_requests set status = 'cancelled', responded_at = now()
   where status = 'pending' and ((from_user = p_blocker and to_user = p_blocked) or (from_user = p_blocked and to_user = p_blocker));
end $$;

revoke all on function public.commit_character(uuid, bigint, jsonb, jsonb) from public, anon, authenticated;
revoke all on function public.create_character(uuid, text, jsonb, int) from public, anon, authenticated;
revoke all on function public.commit_account(uuid, bigint, jsonb) from public, anon, authenticated;
revoke all on function public.content_write(text, text, int, text, jsonb, uuid, text) from public, anon, authenticated;
revoke all on function public.content_import(jsonb, uuid, text) from public, anon, authenticated;
revoke all on function public.config_update(int, jsonb, uuid, text) from public, anon, authenticated;
revoke all on function public.accept_friend_request(uuid, uuid, int) from public, anon, authenticated;
revoke all on function public.block_user(uuid, uuid) from public, anon, authenticated;
grant execute on function public.commit_character(uuid, bigint, jsonb, jsonb) to service_role;
grant execute on function public.create_character(uuid, text, jsonb, int) to service_role;
grant execute on function public.commit_account(uuid, bigint, jsonb) to service_role;
grant execute on function public.content_write(text, text, int, text, jsonb, uuid, text) to service_role;
grant execute on function public.content_import(jsonb, uuid, text) to service_role;
grant execute on function public.config_update(int, jsonb, uuid, text) to service_role;
grant execute on function public.accept_friend_request(uuid, uuid, int) to service_role;
grant execute on function public.block_user(uuid, uuid) to service_role;
