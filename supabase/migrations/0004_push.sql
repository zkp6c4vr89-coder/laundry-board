-- Push notifications.
--
--   phone ──save_push_subscription(token, sub)──▶ push_subscriptions (unreadable)
--   /api/notify (server, secret key) ──claim_due_notifications()──▶ rows to send
--        ├─ timers that just finished (each once: sessions.done_notified_at)
--        └─ pings not pushed yet       (each once: pings.pushed_at)
--
-- A subscription is linked to the device token hash, the same secret that owns
-- sessions, so a push goes to every device subscribed with that token.

create table if not exists push_subscriptions (
  endpoint    text primary key,
  token_hash  text not null,
  p256dh      text not null,
  auth        text not null,
  created_at  timestamptz not null default now()
);
create index if not exists push_subscriptions_token on push_subscriptions (token_hash);
alter table push_subscriptions enable row level security;  -- no policies: unreadable

alter table sessions add column if not exists done_notified_at timestamptz;
alter table pings    add column if not exists pushed_at timestamptz;

-- Called by the browser after the person allows notifications.
create or replace function save_push_subscription(p_token text, p_endpoint text, p_p256dh text, p_auth text)
returns void
language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if p_token is null or length(p_token) < 16 then raise exception 'bad_token'; end if;
  if p_endpoint !~ '^https://' or length(p_endpoint) > 1000 then raise exception 'bad_endpoint'; end if;
  if coalesce(p_p256dh, '') = '' or coalesce(p_auth, '') = '' then raise exception 'bad_keys'; end if;
  insert into push_subscriptions (endpoint, token_hash, p256dh, auth)
  values (p_endpoint, hash_token(p_token), p_p256dh, p_auth)
  on conflict (endpoint) do update
    set token_hash = excluded.token_hash, p256dh = excluded.p256dh, auth = excluded.auth;
end $$;

-- Server only. Marks due notifications as sent and returns what to send.
create or replace function claim_due_notifications()
returns table (kind text, machine_label text, endpoint text, p256dh text, auth text)
language plpgsql security definer set search_path = public, pg_temp as $$
#variable_conflict use_column
begin
  return query
  with due_done as (
    update sessions s set done_notified_at = now()
     where s.closed_at is null
       and s.done_notified_at is null
       and s.ends_at <= now()
       and s.ends_at > now() - interval '15 minutes'   -- don't push stale loads
    returning s.id, s.machine_id
  ), due_pings as (
    update pings p set pushed_at = now()
     where p.pushed_at is null
       and p.created_at > now() - interval '15 minutes'
    returning p.session_id
  ), items as (
    select 'done'::text as kind, d.id as session_id, d.machine_id from due_done d
    union all
    select 'ping'::text, s.id, s.machine_id
      from (select distinct session_id from due_pings) dp
      join sessions s on s.id = dp.session_id
  )
  select i.kind, m.label, ps.endpoint, ps.p256dh, ps.auth
    from items i
    join machines m on m.id = i.machine_id
    join session_secrets k on k.session_id = i.session_id
    join push_subscriptions ps on ps.token_hash = k.token_hash;
end $$;

-- Server only. Drops a subscription the push service says is gone.
create or replace function delete_push_subscription(p_endpoint text)
returns void
language sql security definer set search_path = public, pg_temp as $$
  delete from push_subscriptions where endpoint = p_endpoint;
$$;

revoke all on function save_push_subscription(text, text, text, text) from public;
revoke all on function claim_due_notifications() from public;
revoke all on function delete_push_subscription(text) from public;

do $$
begin
  if exists (select 1 from pg_roles where rolname = 'anon') then
    grant execute on function save_push_subscription(text, text, text, text) to anon, authenticated;
    revoke all on push_subscriptions from anon, authenticated;
    revoke execute on function claim_due_notifications() from anon, authenticated;
    revoke execute on function delete_push_subscription(text) from anon, authenticated;
  end if;
  if exists (select 1 from pg_roles where rolname = 'service_role') then
    grant execute on function claim_due_notifications() to service_role;
    grant execute on function delete_push_subscription(text) to service_role;
  end if;
end $$;
