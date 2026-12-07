-- Laundry board: base MVP schema.
--
--   blocks ──< machines ──< sessions ──1 session_secrets (never readable)
--
-- Everyone can READ blocks, machines and sessions (that's the public board).
-- Nobody can WRITE tables directly: all writes go through the security-definer
-- functions below, which check the rules. The browser holds a random device
-- token; only its sha256 is stored, in a table no client can read, and it is
-- what lets the starter of a timer end it.

create table if not exists blocks (
  id    text primary key,          -- e.g. 'I'
  name  text not null,             -- e.g. 'I Block'
  sort  int  not null default 0
);

create table if not exists machine_types (
  kind          text primary key check (kind in ('washer', 'dryer')),
  presets       int[] not null,    -- suggested minutes; users can also type their own
  unit_minutes  int,               -- dryers: minutes per paid unit (24)
  max_units     int
);

create table if not exists machines (
  id        uuid primary key default gen_random_uuid(),
  block_id  text not null references blocks(id),
  kind      text not null references machine_types(kind),
  label     text not null,         -- e.g. 'Washer 1'
  sort      int  not null default 0
);

create table if not exists sessions (
  id             uuid primary key default gen_random_uuid(),
  machine_id     uuid not null references machines(id),
  started_at     timestamptz not null default now(),
  ends_at        timestamptz not null,
  minutes        int not null,
  source         text not null default 'user' check (source in ('user', 'sensor')),
  closed_at      timestamptz,
  closed_reason  text check (closed_reason in ('collected', 'cancelled', 'replaced'))
);

-- At most one open (not closed) session per machine. Two people tapping
-- "start" at the same moment: one wins, the other gets an error.
create unique index if not exists one_open_session_per_machine
  on sessions (machine_id) where closed_at is null;

create index if not exists sessions_recent on sessions (started_at desc);

create table if not exists session_secrets (
  session_id  uuid primary key references sessions(id) on delete cascade,
  token_hash  text not null
);

-- ---------------------------------------------------------------- RLS
alter table blocks          enable row level security;
alter table machine_types   enable row level security;
alter table machines        enable row level security;
alter table sessions        enable row level security;
alter table session_secrets enable row level security;  -- no policies: unreadable

drop policy if exists "read blocks" on blocks;
create policy "read blocks" on blocks for select using (true);
drop policy if exists "read machine_types" on machine_types;
create policy "read machine_types" on machine_types for select using (true);
drop policy if exists "read machines" on machines;
create policy "read machines" on machines for select using (true);
drop policy if exists "read sessions" on sessions;
create policy "read sessions" on sessions for select using (true);

-- ---------------------------------------------------------------- functions
create or replace function server_now() returns timestamptz
language sql stable as $$ select now() $$;

create or replace function hash_token(p_token text) returns text
language sql immutable as $$ select encode(sha256(convert_to(p_token, 'UTF8')), 'hex') $$;

-- Start a timer. Errors (raised as messages the app shows):
--   bad_minutes, bad_token, machine_not_found, machine_in_use, slot_limit
create or replace function start_session(p_machine_id uuid, p_minutes int, p_token text)
returns uuid
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_open   sessions%rowtype;
  v_hash   text;
  v_mine   int;
  v_id     uuid;
begin
  if p_minutes is null or p_minutes < 1 or p_minutes > 180 then
    raise exception 'bad_minutes';
  end if;
  if p_token is null or length(p_token) < 16 then
    raise exception 'bad_token';
  end if;
  v_hash := hash_token(p_token);

  -- Lock the machine row so concurrent starts on it run one at a time.
  perform 1 from machines where id = p_machine_id for update;
  if not found then
    raise exception 'machine_not_found';
  end if;

  select * into v_open from sessions
   where machine_id = p_machine_id and closed_at is null;
  if found then
    if v_open.ends_at > now() then
      raise exception 'machine_in_use';
    end if;
    -- Timer already finished: the next person takes the machine over.
    update sessions set closed_at = now(), closed_reason = 'replaced'
     where id = v_open.id;
  end if;

  -- Max 2 running timers per device (finished ones don't count).
  select count(*) into v_mine
    from sessions s join session_secrets k on k.session_id = s.id
   where k.token_hash = v_hash and s.closed_at is null and s.ends_at > now();
  if v_mine >= 2 then
    raise exception 'slot_limit';
  end if;

  insert into sessions (machine_id, ends_at, minutes)
  values (p_machine_id, now() + make_interval(mins => p_minutes), p_minutes)
  returning id into v_id;
  insert into session_secrets (session_id, token_hash) values (v_id, v_hash);
  return v_id;
end $$;

-- End your own timer: 'collected' (clothes taken out) or 'cancelled'.
-- Errors: not_found, not_owner, already_closed, bad_reason
create or replace function end_session(p_session_id uuid, p_token text, p_reason text default 'collected')
returns void
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_hash text;
  v_closed timestamptz;
begin
  if p_reason not in ('collected', 'cancelled') then
    raise exception 'bad_reason';
  end if;
  select k.token_hash, s.closed_at into v_hash, v_closed
    from sessions s join session_secrets k on k.session_id = s.id
   where s.id = p_session_id
   for update of s;
  if not found then
    raise exception 'not_found';
  end if;
  if v_hash <> hash_token(coalesce(p_token, '')) then
    raise exception 'not_owner';
  end if;
  if v_closed is not null then
    raise exception 'already_closed';
  end if;
  update sessions set closed_at = now(), closed_reason = p_reason where id = p_session_id;
end $$;

revoke all on function start_session(uuid, int, text) from public;
revoke all on function end_session(uuid, text, text) from public;

do $$
begin
  if exists (select 1 from pg_roles where rolname = 'anon') then
    grant execute on function start_session(uuid, int, text) to anon, authenticated;
    grant execute on function end_session(uuid, text, text) to anon, authenticated;
    grant execute on function server_now() to anon, authenticated;
    grant select on blocks, machine_types, machines, sessions to anon, authenticated;
    revoke all on session_secrets from anon, authenticated;
  end if;
  -- Live updates: broadcast session changes to every open board.
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime')
     and not exists (select 1 from pg_publication_tables
                      where pubname = 'supabase_realtime' and tablename = 'sessions') then
    alter publication supabase_realtime add table sessions;
  end if;
end $$;

-- ---------------------------------------------------------------- seed
-- Placeholder machines and presets: swap in the real counts/rates later.
insert into blocks (id, name, sort) values ('I', 'I Block', 1)
on conflict (id) do nothing;

insert into machine_types (kind, presets, unit_minutes, max_units) values
  ('washer', '{30,45,60}', null, null),
  ('dryer',  '{24,48,72,96}', 24, 4)
on conflict (kind) do nothing;

insert into machines (block_id, kind, label, sort)
select 'I', k.kind, initcap(k.kind) || ' ' || n, (case k.kind when 'washer' then 0 else 100 end) + n
  from (values ('washer'), ('dryer')) as k(kind), generate_series(1, 4) as n
 where not exists (select 1 from machines where block_id = 'I');
