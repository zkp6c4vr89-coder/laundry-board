# Uniwash

**Live washer and dryer timers for the halls at the University of Nottingham Malaysia (UNM).**

🌐 **Website:** https://laundry-board-phi.vercel.app

Uniwash is a shared, real-time board of every washer and dryer in the UNM laundry rooms. When you start a machine, you set a timer in Uniwash. Everyone else can then see which machines are busy and when each one will be free, without walking down to check. When your load finishes, your phone alerts you. If you don't come back, the people waiting can nudge you with a ping.

> **Testing Uniwash away from campus?** Real laundry rooms only accept timers from people standing in them (see [Location check](#location-check)). Pick **🧪 Test Laundry** under **For testers** at the bottom of the room list. It has no location check, so every feature works from anywhere.

---

## Why we built it

Anyone living in a UNM hall knows the routine:

1. **The wasted trip.** You carry a full basket down to the laundry room, and every machine is busy. You have no idea whether one will be free in 2 minutes or 50.
2. **The abandoned load.** A machine finished 40 minutes ago, but the clothes are still in it. You can't use it, and you can't reach the owner.
3. **The guessing game.** Everyone needs a machine at the same rush hours (evenings, weekends), and nobody knows when it's quiet.

The machines aren't connected to anything, so students have no shared view of what's happening in the room. Uniwash gives them one, using only a phone and a free web app.

---

## Using the website

### 1. Choose a laundry room
When you open Uniwash, you pick your laundry room:

| Room | Washers | Dryers |
|---|---|---|
| i3 Main Laundry | 4 | 4 |
| Pangkor | 2 | 2 |
| Kapas | 2 | 2 |
| J Block: Nexus | 4 | 4 |
| J Block: Radius | 4 | 4 |
| 🧪 Test Laundry (for testers) | 4 | 4 |

Each room shows how many machines are busy. **📍 Nearest to me** uses your location to jump straight to the closest room. Uniwash remembers your choice; use **Change location** to switch.

### 2. Read the board
Every machine shows one of three states:
- **In use:** a live countdown and the time the cycle ends.
- **Done · waiting for pickup:** the timer has finished, but the clothes haven't been collected yet. It shows how long ago it finished.
- **No timer:** nobody has started a timer. Uniwash doesn't claim the machine is *free*, because someone might be using it without the app. It shows when it was last used instead.

The board updates instantly for everyone when anyone starts, ends or pings a machine.

### 3. Start a timer
Press **Start timer** on a machine and pick a cycle length:
- **Washers:** 30, 45 or 60 minutes.
- **Dryers:** paid in 24-minute units: 24, 48, 72 or 96 minutes.

You can only start a timer while you are in that laundry room. The Test Laundry is the exception.

### 4. Get alerted
Press **🔔 Turn on notifications** once. After that, Uniwash sends you a push notification:
- at **10, 5 and 1 minute left**;
- when the cycle is **done**;
- **again every 2 minutes, up to 5 times**, while your clothes are still uncollected;
- whenever someone **pings** you.

These arrive even when your phone is locked or the browser is closed. If Uniwash is open, it also plays an alarm sound and flashes the tab title.

> **iPhone:** Apple only allows web notifications for apps added to the home screen. Tap **Share → Add to Home Screen**, open Uniwash from that icon, then turn notifications on.

### 5. Ping someone whose load is done
If a machine is **Done** and the owner hasn't come back, press **🔔 Ping owner**. The owner gets "Someone is waiting for Washer 3". Pings are limited:
- only possible once the timer has finished;
- at most once a minute per person;
- at most 10 pings per load from the same person;
- you can't ping your own load.

Pings never reveal who sent them, and the board never shows who owns a load.

### 6. Collect your clothes
When you take your clothes out, press **I collected it**. Only the phone that started a timer can end or cancel it. If someone forgets, the next person can still press **Start new timer** on a Done machine, which closes the old timer. A forgotten load never blocks a machine.

---

## How it works

```
 Phone (Next.js web app, installable PWA)
   │  read board / start / end / ping          ▲ realtime updates
   ▼                                           │
 Supabase (Postgres)  ── all rules enforced here (RLS + SQL functions)
   │  pg_cron every 30 s
   ▼
 /api/notify (Vercel)  ──►  Web Push  ──►  phones, even when locked
```

### Frontend
- **Next.js 16 + React 19 + Tailwind**, deployed on **Vercel**.
- The whole board is one client component: [src/components/Board.tsx](src/components/Board.tsx).
- **PWA:** a [web manifest](src/app/manifest.ts) makes it installable, and a [service worker](public/sw.js) receives push notifications.
- The board updates through Supabase Realtime, and polls every 5 seconds as a fallback. It also refreshes the moment a phone is unlocked or the tab is reopened.
- Countdowns are corrected for each phone's clock error against the server, so every phone shows the same time left.

### Backend: the database is the referee
The app ships a public database key to every browser, so anyone could skip the UI and call the database directly. That's why **every rule lives in Postgres**, not in the React code. The browser can only call a small set of SQL functions, and they refuse anything that breaks a rule:

| Rule | Enforced by |
|---|---|
| One running timer per machine | partial unique index + `start_session` |
| At most 2 running timers per phone | `start_session` |
| Durations must match the machine's presets (1–180 min) | `start_session` |
| Only the phone that started a timer can end it | secret device token, stored hashed |
| Must be in the laundry room to start or ping | `check_nearby` (see below) |
| Ping only after done, 1 per minute, max 10, never your own | `ping_session` |
| Nobody can see who owns a load or who pinged | row-level security; tokens are hashed |

There is no login. Each phone gets a random secret stored in `localStorage`, and the database keeps only its hash. That's enough to prove "this is the phone that started this timer" without storing any personal data.

### Location check
Each real room has GPS coordinates and a radius (100 m by default). When you start a timer or send a ping, the app sends your position along with the request. The database function `check_nearby` works out the distance and refuses with "You're about N m away" if you're too far. It allows up to 50 m extra for weak GPS indoors. Watching the board works from anywhere; only actions need you to be there. This stops people from booking machines from their beds.

Setting a room's `radius_m` to `null` switches the check off for that room. That's how the **Test Laundry** works.

### Notifications
1. When you turn notifications on, the phone registers a Web Push subscription (VAPID), stored against your device.
2. A **pg_cron** job in Supabase calls `/api/notify` every 30 seconds. Open boards also call it when they poll.
3. `/api/notify` asks the database what's due (`claim_due_notifications`): countdown warnings, "done", repeat reminders and pings. Each notification is claimed exactly once, so nobody gets duplicates, however often the endpoint is called.
4. The server signs and sends each push, and the service worker shows it with vibration, even on a locked phone.

---

## Project structure

```
src/
  app/
    page.tsx              the board
    layout.tsx            page title and fonts
    manifest.ts           PWA manifest (install to home screen)
    api/notify/route.ts   sends due push notifications
  components/Board.tsx    the whole UI: room picker, machines, start sheet, alarms
  lib/
    supabase.ts           database client, types, friendly error messages
    device.ts             per-phone secret token
    geo.ts                GPS position + distance
    push.ts               push subscription + notifier kick
    alarm.ts              in-app alarm sound, vibration, tab-title flash
public/sw.js              service worker: shows push notifications
supabase/migrations/      the database, in order (0001 → 0007)
scripts/
  test-db.mjs             40 rule tests against an in-process Postgres
  mock-supabase.mjs       a fake Supabase for running with no account
  check-supabase.mjs      smoke test against your real Supabase project
```

### Database migrations

| File | What it adds |
|---|---|
| `0001_base_mvp.sql` | rooms, machines, presets, timers, the core rules |
| `0002_grants_and_seed.sql` | permissions and seed data |
| `0003_pings.sql` | pinging the owner of a finished load |
| `0004_push.sql` | push subscriptions and due notifications |
| `0005_locations_geo.sql` | the 5 UNM rooms with GPS, the location check, repeat "done" reminders |
| `0006_notify_cron.sql` | pg_cron job that calls `/api/notify` every 30 s |
| `0007_test_room_and_countdown.sql` | the Test Laundry, plus 10/5/1-minute warnings |

---

## Running it yourself

### With no account (fake local database)
```bash
npm install
npm run mock        # terminal 1: fake Supabase on :54321 (resets on restart)
npm run dev:mock    # terminal 2: app on http://localhost:3000
```

### For real
1. Create a free project at [supabase.com](https://supabase.com).
2. In the SQL editor, run every file in `supabase/migrations/` in order. In `0006_notify_cron.sql`, use your own site's URL.
3. `cp .env.example .env.local` and fill in:
   - `NEXT_PUBLIC_SUPABASE_URL` and `NEXT_PUBLIC_SUPABASE_ANON_KEY`. Use the **publishable** key, never the secret one.
   - For push notifications (server only):
     - `SUPABASE_SECRET_KEY`
     - `NEXT_PUBLIC_VAPID_PUBLIC_KEY` and `VAPID_PRIVATE_KEY` (make them with `npx web-push generate-vapid-keys`)
     - optionally `VAPID_SUBJECT`
4. `npm run dev`, or deploy to Vercel with the same environment variables.
5. `npm run check` smoke-tests your Supabase setup.

### Tests
```bash
npm run test:db     # 40 tests: every rule above, including attempts to cheat
npm run lint
```

### Adding a room
Add one row to `blocks` with `lat`, `lng` and `radius_m`, then add its rows to `machines`. The app picks them up automatically.

---

## Future plans

- **Machine sensors.** A cheap vibration or current sensor (ESP32) on each machine would report running and done by itself, so the board stays accurate even when people forget the app.
- **Learning real cycle times.** Machine displays often run slow. Uniwash could ask "is it actually done?" and learn each machine's true cycle length, correct its own timers, and flag machines that need servicing.
- **Rush-hour forecast.** A heatmap of busy hours by day, with "best time to go" suggestions, built from past timers.
- **Waiting list.** Join a queue for a room and get notified the moment a machine frees up, with a short hold so the next person in line gets it first.
- **QR codes on machines.** Scan to open that machine instantly, and to prove you're there for actions like reporting a broken machine.
- **Broken machine reports.** Mark machines out of order, confirmed by several people, so nobody wastes a trip.
- **Student login.** Sign in with a university email, so fair-use limits apply per person instead of per phone.
- **Hall office dashboard.** Usage, broken machines and busy times for hall managers, and more campuses after that.

---

## Team

Built for the ILMU Hackathon by students at the University of Nottingham Malaysia:
[@zkp6c4vr89-coder](https://github.com/zkp6c4vr89-coder), [@Mylakoid](https://github.com/Mylakoid), [@omark-22](https://github.com/omark-22), [@RandomGuyBlack](https://github.com/RandomGuyBlack).
