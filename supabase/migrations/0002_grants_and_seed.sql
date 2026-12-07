-- Fix for projects where 0001's grant block didn't apply ("permission denied
-- for table blocks"). Safe to run more than once.

-- Read access for the public board (rows are still filtered by RLS policies).
grant usage on schema public to anon, authenticated;
grant select on blocks, machine_types, machines, sessions to anon, authenticated;
revoke all on session_secrets from anon, authenticated;

-- Writes only through these functions.
grant execute on function start_session(uuid, int, text) to anon, authenticated;
grant execute on function end_session(uuid, text, text) to anon, authenticated;
grant execute on function server_now() to anon, authenticated;

-- Live updates.
do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime')
     and not exists (select 1 from pg_publication_tables
                      where pubname = 'supabase_realtime' and tablename = 'sessions') then
    alter publication supabase_realtime add table sessions;
  end if;
end $$;

-- Seed (skipped if already there).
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
