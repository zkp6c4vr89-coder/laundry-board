# Laundry board (base MVP)

Pick a block, pick a machine, set a timer. Everyone sees the same live board.

## Run it with no account (local stand-in database)

```bash
npm install
npm run mock        # terminal 1: fake Supabase on :54321 (data resets on restart)
npm run dev:mock    # terminal 2: app on http://localhost:3000
```

## Run it for real (shared between phones)

1. Create a free project at https://supabase.com.
2. SQL editor → run `supabase/migrations/0001_base_mvp.sql`, then `0002_grants_and_seed.sql`, `0003_pings.sql`, `0004_push.sql` and `0005_locations_geo.sql` (locations + "must be at the laundry room" check; set `blocks.radius_m` to null to switch the check off for a location). Check with `npm run check`.
3. `cp .env.example .env.local` and fill in the Project URL and anon key (Project Settings → API).
4. `npm run dev`, or deploy to Vercel with the same two env vars.

## What's in it

- `supabase/migrations/0001_base_mvp.sql`: tables, rules and seed data (I Block, 4 washers, 4 dryers, placeholder presets).
- `src/components/Board.tsx`: the whole UI.
- Rules are enforced in the database, not the app: one timer per machine, max 2 running timers per device, only the device that started a timer can end it, 1–180 minutes.
- No login yet: each device gets a random secret in localStorage.
- `npm run test:db`: 14 rule tests against an in-process Postgres.

## Change machines or presets

Edit the seed section at the bottom of the migration, or edit the `machines` / `machine_types` tables in Supabase. Adding a block = one row in `blocks` plus its machines.
