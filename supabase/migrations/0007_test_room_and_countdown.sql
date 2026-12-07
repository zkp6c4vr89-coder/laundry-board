-- 1. A "Test" laundry room with no location check, for people trying the app
--    away from the real machines.
-- 2. Countdown pushes: "10 min left", "5 min left", "1 min left".
-- Safe to re-run.

insert into blocks (id, name, area, sort, lat, lng, radius_m) values
  ('TEST', 'Test Laundry', 'Test', 99, null, null, null)
on conflict (id) do update set name = excluded.name, area = excluded.area, sort = excluded.sort;

insert into machines (block_id, kind, label, sort)
select 'TEST', k.kind, initcap(k.kind) || ' ' || n, (case k.kind when 'washer' then 0 else 100 end) + n
  from (values ('washer'), ('dryer')) as k(kind), generate_series(1, 4) as n
 where not exists (select 1 from machines where block_id = 'TEST');

-- Smallest "minutes left" warning already sent for this session.
alter table sessions add column if not exists warned_min int;

-- Same as 0005, plus 'warn' rows. For 'warn', repeat = minutes left (10, 5 or 1).
-- A warning is only sent if the timer is longer than it (no "10 min left" on a
-- 5-minute timer), and if pushes were missed only the latest one is sent.
create or replace function claim_due_notifications()
returns table (kind text, machine_label text, endpoint text, p256dh text, auth text, repeat int)
language plpgsql security definer set search_path = public, pg_temp as $$
#variable_conflict use_column
begin
  return query
  with due_warn as (
    update sessions s set warned_min = w.t
      from (select s2.id,
                   (select min(t) from unnest(array[10, 5, 1]) as t
                     where s2.ends_at - now() <= make_interval(mins => t)
                       and t < s2.minutes
                       and t < coalesce(s2.warned_min, 1000)) as t
              from sessions s2
             where s2.closed_at is null and s2.ends_at > now()) w
     where s.id = w.id and w.t is not null
    returning s.id, s.machine_id, w.t
  ), due_done as (
    update sessions s set done_notified_at = now(), done_push_count = s.done_push_count + 1
     where s.closed_at is null
       and s.ends_at <= now()
       and s.ends_at > now() - interval '15 minutes'   -- don't push stale loads
       and s.done_push_count < 5
       and (s.done_notified_at is null or s.done_notified_at <= now() - interval '2 minutes')
    returning s.id, s.machine_id, s.done_push_count
  ), due_pings as (
    update pings p set pushed_at = now()
     where p.pushed_at is null
       and p.created_at > now() - interval '15 minutes'
    returning p.session_id
  ), items as (
    select 'warn'::text as kind, w.id as session_id, w.machine_id, w.t as repeat from due_warn w
    union all
    select 'done'::text, d.id, d.machine_id, d.done_push_count from due_done d
    union all
    select 'ping'::text, s.id, s.machine_id, 1
      from (select distinct session_id from due_pings) dp
      join sessions s on s.id = dp.session_id
  )
  select i.kind, b.name || ' · ' || m.label, ps.endpoint, ps.p256dh, ps.auth, i.repeat
    from items i
    join machines m on m.id = i.machine_id
    join blocks b on b.id = m.block_id
    join session_secrets k on k.session_id = i.session_id
    join push_subscriptions ps on ps.token_hash = k.token_hash;
end $$;

revoke all on function claim_due_notifications() from public;
do $$
begin
  if exists (select 1 from pg_roles where rolname = 'anon') then
    revoke execute on function claim_due_notifications() from anon, authenticated;
  end if;
  if exists (select 1 from pg_roles where rolname = 'service_role') then
    grant execute on function claim_due_notifications() to service_role;
  end if;
end $$;

notify pgrst, 'reload schema';
