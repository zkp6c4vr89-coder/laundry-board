-- Pings: "your laundry is done, come get it".
--
-- Rules (enforced here, not in the app):
--   * only once the timer has finished (session open, ends_at passed)
--   * you can't ping your own load
--   * each person: 1 ping per minute per load, max 10 per load
-- The owner's open board hears each ping over Realtime and rings.
-- Who pinged is kept in ping_secrets (unreadable), only for the rate limit.

create table if not exists pings (
  id          uuid primary key default gen_random_uuid(),
  session_id  uuid not null references sessions(id) on delete cascade,
  created_at  timestamptz not null default now()
);
create index if not exists pings_session on pings (session_id, created_at desc);

create table if not exists ping_secrets (
  ping_id      uuid primary key references pings(id) on delete cascade,
  pinger_hash  text not null
);

alter table pings        enable row level security;
alter table ping_secrets enable row level security;  -- no policies: unreadable

drop policy if exists "read pings" on pings;
create policy "read pings" on pings for select using (true);

-- Errors: not_found, not_done, own_session, ping_cooldown:<seconds>, ping_limit, bad_token
create or replace function ping_session(p_session_id uuid, p_token text)
returns timestamptz  -- when this person may ping this load again
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_s       sessions%rowtype;
  v_owner   text;
  v_hash    text;
  v_last    timestamptz;
  v_count   int;
  v_id      uuid;
begin
  if p_token is null or length(p_token) < 16 then
    raise exception 'bad_token';
  end if;
  v_hash := hash_token(p_token);

  select * into v_s from sessions where id = p_session_id for update;
  if not found then
    raise exception 'not_found';
  end if;
  if v_s.closed_at is not null or v_s.ends_at > now() then
    raise exception 'not_done';
  end if;

  select token_hash into v_owner from session_secrets where session_id = p_session_id;
  if v_owner = v_hash then
    raise exception 'own_session';
  end if;

  select max(p.created_at), count(*) into v_last, v_count
    from pings p join ping_secrets k on k.ping_id = p.id
   where p.session_id = p_session_id and k.pinger_hash = v_hash;
  if v_count >= 10 then
    raise exception 'ping_limit';
  end if;
  if v_last is not null and v_last > now() - interval '1 minute' then
    raise exception 'ping_cooldown:%', ceil(extract(epoch from (v_last + interval '1 minute' - now())))::int;
  end if;

  insert into pings (session_id) values (p_session_id) returning id into v_id;
  insert into ping_secrets (ping_id, pinger_hash) values (v_id, v_hash);
  return now() + interval '1 minute';
end $$;

revoke all on function ping_session(uuid, text) from public;

do $$
begin
  if exists (select 1 from pg_roles where rolname = 'anon') then
    grant select on pings to anon, authenticated;
    revoke all on ping_secrets from anon, authenticated;
    grant execute on function ping_session(uuid, text) to anon, authenticated;
  end if;
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime')
     and not exists (select 1 from pg_publication_tables
                      where pubname = 'supabase_realtime' and tablename = 'pings') then
    alter publication supabase_realtime add table pings;
  end if;
end $$;
