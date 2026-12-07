-- Send due push notifications every 30 seconds, even when nobody has the
-- board open (so a closed app on Android still gets the "done" alarm).
-- Uses Supabase's free pg_cron (scheduler) + pg_net (HTTP) extensions to call
-- the deployed app's /api/notify. Safe to re-run.

create extension if not exists pg_cron;
create extension if not exists pg_net;

select cron.unschedule(jobid) from cron.job where jobname = 'laundry-notify';

select cron.schedule(
  'laundry-notify',
  '30 seconds',
  $$ select net.http_post(
       url     := 'https://laundry-board-phi.vercel.app/api/notify',
       headers := '{"Content-Type": "application/json"}'::jsonb,
       body    := '{}'::jsonb
     ) $$
);

-- Optional: turn on the "must be at the laundry room" check for i3 Main Laundry
-- (the other rooms already have it at 100 m):
-- update blocks set radius_m = 100 where id = 'I';
