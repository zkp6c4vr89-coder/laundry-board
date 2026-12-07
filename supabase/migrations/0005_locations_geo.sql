-- Locations + "you must be at the laundry room" check + repeating done-alarm push.
--
--   i3 Main Laundry · Pangkor · Kapas · J Block (Nexus, Radius)
--
-- Starting a timer or pinging needs the phone's GPS position, and it must be
-- within blocks.radius_m of that laundry room. Watching the board works from
-- anywhere. Set radius_m to null to switch the check off for one location:
--   update blocks set radius_m = null where id = 'PANGKOR';
-- (GPS can be faked by a determined person; this stops casual remote starts.)
-- Safe to re-run.

alter table blocks add column if not exists area      text;              -- group heading, e.g. 'J Block'
alter table blocks add column if not exists lat       double precision;
alter table blocks add column if not exists lng       double precision;
alter table blocks add column if not exists radius_m  int;               -- null = no location check

-- Locations. Re-running updates names/positions but keeps a radius you changed.
insert into blocks (id, name, area, sort, lat, lng, radius_m) values
  ('I',       'i3 Main Laundry', null,      1, 2.9428835027725757, 101.87578945169498, 100),
  ('PANGKOR', 'Pangkor',         null,      2, 2.9424367647069545, 101.87674558395794, 100),
  ('KAPAS',   'Kapas',           null,      3, 2.9413435264095598, 101.87837101932233, 100),
  ('NEXUS',   'Nexus',           'J Block', 4, 2.948044988372032,  101.87655001111537, 100),
  ('RADIUS',  'Radius',          'J Block', 5, 2.9475126077503284, 101.87749361810768, 100)
on conflict (id) do update
  set name = excluded.name, area = excluded.area, sort = excluded.sort,
      lat = excluded.lat, lng = excluded.lng;

-- Machines: Pangkor and Kapas have 2 washers + 2 dryers, the others 4 + 4.
insert into machines (block_id, kind, label, sort)
select b.id, k.kind, initcap(k.kind) || ' ' || n, (case k.kind when 'washer' then 0 else 100 end) + n
  from (values ('I', 4), ('PANGKOR', 2), ('KAPAS', 2), ('NEXUS', 4), ('RADIUS', 4)) as b(id, cnt)
  cross join (values ('washer'), ('dryer')) as k(kind)
  cross join lateral generate_series(1, b.cnt) as n
 where not exists (select 1 from machines m where m.block_id = b.id);

-- ---------------------------------------------------------------- distance
create or replace function distance_m(lat1 float8, lng1 float8, lat2 float8, lng2 float8)
returns float8 language sql immutable as $$
  select 2 * 6371000 * asin(sqrt(
    power(sin(radians(lat2 - lat1) / 2), 2) +
    cos(radians(lat1)) * cos(radians(lat2)) * power(sin(radians(lng2 - lng1) / 2), 2)))
$$;

-- Errors: need_location, too_far:<metres away>
create or replace function check_nearby(p_block_id text, p_lat float8, p_lng float8, p_accuracy float8)
returns void
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_b    blocks%rowtype;
  v_dist float8;
begin
  select * into v_b from blocks where id = p_block_id;
  if v_b.radius_m is null or v_b.lat is null then
    return;  -- no check for this location
  end if;
  if p_lat is null or p_lng is null or p_lat not between -90 and 90 or p_lng not between -180 and 180 then
    raise exception 'need_location';
  end if;
  v_dist := distance_m(p_lat, p_lng, v_b.lat, v_b.lng);
  -- Indoor GPS wobbles: give up to 50 m of benefit of the doubt.
  if v_dist - least(greatest(coalesce(p_accuracy, 0), 0), 50) > v_b.radius_m then
    raise exception 'too_far:%', round(v_dist)::int;
  end if;
end $$;

-- ---------------------------------------------------------------- start / ping with location
-- The old start_session / ping_session stay (these call them) but browsers can
-- no longer call them directly, so the location check can't be skipped.
create or replace function start_session_near(
  p_machine_id uuid, p_minutes int, p_token text,
  p_lat float8 default null, p_lng float8 default null, p_accuracy float8 default null)
returns uuid
language plpgsql security definer set search_path = public, pg_temp as $$
declare v_block text;
begin
  select block_id into v_block from machines where id = p_machine_id;
  if not found then raise exception 'machine_not_found'; end if;
  perform check_nearby(v_block, p_lat, p_lng, p_accuracy);
  return start_session(p_machine_id, p_minutes, p_token);
end $$;

create or replace function ping_session_near(
  p_session_id uuid, p_token text,
  p_lat float8 default null, p_lng float8 default null, p_accuracy float8 default null)
returns timestamptz
language plpgsql security definer set search_path = public, pg_temp as $$
declare v_block text;
begin
  select m.block_id into v_block from sessions s join machines m on m.id = s.machine_id where s.id = p_session_id;
  if not found then raise exception 'not_found'; end if;
  perform check_nearby(v_block, p_lat, p_lng, p_accuracy);
  return ping_session(p_session_id, p_token);
end $$;

-- ---------------------------------------------------------------- repeating done push
-- A finished load is pushed again every 2 minutes, up to 5 times, until the
-- owner taps "I collected it" (closes the session). Works like an alarm on
-- Android even when the app is closed.
alter table sessions add column if not exists done_push_count int not null default 0;

drop function if exists claim_due_notifications();
create function claim_due_notifications()
returns table (kind text, machine_label text, endpoint text, p256dh text, auth text, repeat int)
language plpgsql security definer set search_path = public, pg_temp as $$
#variable_conflict use_column
begin
  return query
  with due_done as (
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
    select 'done'::text as kind, d.id as session_id, d.machine_id, d.done_push_count as repeat from due_done d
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

-- ---------------------------------------------------------------- grants
revoke all on function check_nearby(text, float8, float8, float8) from public;
revoke all on function start_session_near(uuid, int, text, float8, float8, float8) from public;
revoke all on function ping_session_near(uuid, text, float8, float8, float8) from public;
revoke all on function claim_due_notifications() from public;

do $$
begin
  if exists (select 1 from pg_roles where rolname = 'anon') then
    grant select on blocks to anon, authenticated;
    grant execute on function start_session_near(uuid, int, text, float8, float8, float8) to anon, authenticated;
    grant execute on function ping_session_near(uuid, text, float8, float8, float8) to anon, authenticated;
    -- The old entry points skip the location check: browsers lose access.
    revoke execute on function start_session(uuid, int, text) from anon, authenticated;
    revoke execute on function ping_session(uuid, text) from anon, authenticated;
    revoke execute on function check_nearby(text, float8, float8, float8) from anon, authenticated;
    revoke execute on function claim_due_notifications() from anon, authenticated;
  end if;
  if exists (select 1 from pg_roles where rolname = 'service_role') then
    grant execute on function claim_due_notifications() to service_role;
  end if;
end $$;

notify pgrst, 'reload schema';
