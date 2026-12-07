// Runs the migration in an in-process Postgres (PGlite) and checks the rules.
// Usage: npm run test:db
import { PGlite } from "@electric-sql/pglite";
import { readFileSync } from "node:fs";
import assert from "node:assert/strict";

const sql = readFileSync(new URL("../supabase/migrations/0001_base_mvp.sql", import.meta.url), "utf8");
const db = new PGlite();

// Supabase has these roles; create them so the grants are exercised.
await db.exec(`create role anon nologin; create role authenticated nologin; create role service_role nologin;`);
await db.exec(sql);
await db.exec(sql); // migration must be safe to re-run
for (const f of ["0002_grants_and_seed.sql", "0003_pings.sql", "0004_push.sql", "0005_locations_geo.sql", "0007_test_room_and_countdown.sql"]) {
  const m = readFileSync(new URL(`../supabase/migrations/${f}`, import.meta.url), "utf8");
  await db.exec(m);
  await db.exec(m); // safe to re-run
}

const A = "device-token-aaaaaaaaaaaaaaaa";
const B = "device-token-bbbbbbbbbbbbbbbb";

let passed = 0;
async function t(name, fn) {
  try { await fn(); passed++; console.log("  ok  ", name); }
  catch (e) { console.error("  FAIL", name, "\n      ", e.message); process.exitCode = 1; }
}
async function asAnon(query, params) {
  await db.exec("set role anon");
  try { return await db.query(query, params); } finally { await db.exec("reset role"); }
}
async function rejects(promise, msg) {
  await assert.rejects(promise, (e) => { assert.match(e.message, new RegExp(msg)); return true; });
}

const machines = (await db.query(`select id, label from machines where block_id = 'I' order by sort`)).rows;
const [w1, w2, w3] = machines.map((m) => m.id);
const AT_I = [2.9428835027725757, 101.87578945169498];
const start = (m, min, tok) => asAnon(`select start_session_near($1, $2, $3, $4, $5) as id`, [m, min, tok, ...AT_I]).then((r) => r.rows[0].id);
const end = (s, tok, reason = "collected") => asAnon(`select end_session($1, $2, $3)`, [s, tok, reason]);

console.log("seed:", machines.length, "machines");

await t("seed has 4 washers + 4 dryers in I Block", async () => {
  assert.equal(machines.length, 8);
});

let s1;
await t("anyone can start a timer on an empty machine", async () => {
  s1 = await start(w1, 30, A);
  const r = await asAnon(`select minutes, closed_at from sessions where id = $1`, [s1]);
  assert.equal(r.rows[0].minutes, 30);
  assert.equal(r.rows[0].closed_at, null);
});

await t("everyone can see the running timer (public board)", async () => {
  const r = await asAnon(`select count(*)::int as n from sessions where closed_at is null`);
  assert.equal(r.rows[0].n, 1);
});

await t("a second start on a running machine is refused", async () => {
  await rejects(start(w1, 45, B), "machine_in_use");
});

await t("minutes out of range are refused", async () => {
  await rejects(start(w2, 0, A), "bad_minutes");
  await rejects(start(w2, 500, A), "bad_minutes");
});

await t("short/missing token is refused", async () => {
  await rejects(start(w2, 30, "short"), "bad_token");
});

await t("device token hashes are unreadable by clients", async () => {
  await rejects(asAnon(`select * from session_secrets`), "permission denied");
});

await t("clients cannot write tables directly", async () => {
  await rejects(asAnon(`insert into sessions (machine_id, ends_at, minutes) values ($1, now(), 5)`, [w2]), "permission denied|row-level security");
  await rejects(asAnon(`update sessions set closed_at = now()`), "permission denied|row-level security");
});

await t("someone else cannot end your timer", async () => {
  await rejects(end(s1, B), "not_owner");
});

await t("max 2 running timers per device", async () => {
  await start(w2, 30, A);
  await rejects(start(w3, 30, A), "slot_limit");
});

await t("once a timer finishes, the next person can start (old one closes as replaced)", async () => {
  await db.query(`update sessions set ends_at = now() - interval '1 minute' where id = $1`, [s1]);
  const s2 = await start(w1, 45, B);
  const old = await db.query(`select closed_reason from sessions where id = $1`, [s1]);
  assert.equal(old.rows[0].closed_reason, "replaced");
  await end(s2, B, "cancelled");
});

await t("finished timers no longer count toward the 2-machine limit", async () => {
  // A still has w2 running; w1's timer finished/replaced, so A can start a second one.
  const s = await start(w3, 24, A);
  await end(s, A, "cancelled");
});

await t("owner can mark collected, and only once", async () => {
  const s = await start(w1, 30, B);
  await end(s, B, "collected");
  await rejects(end(s, B, "collected"), "already_closed");
});

await t("bad end reason is refused", async () => {
  const s = await start(w1, 30, B);
  await rejects(end(s, B, "replaced"), "bad_reason");
});

// ---------------------------------------------------------------- pings
const C = "device-token-cccccccccccccccc";
const ping = (s, tok) => asAnon(`select ping_session_near($1, $2, $3, $4) as next`, [s, tok, ...AT_I]).then((r) => r.rows[0].next);
const [, , , w4] = machines.map((m) => m.id);
let ps;

await t("can't ping while the timer is still running", async () => {
  await db.query(`update sessions set closed_at = now(), closed_reason = 'cancelled' where machine_id = $1 and closed_at is null`, [w4]);
  ps = await start(w4, 30, C);
  await rejects(ping(ps, A), "not_done");
});

await t("anyone can ping once the timer is done", async () => {
  await db.query(`update sessions set ends_at = now() - interval '1 second' where id = $1`, [ps]);
  const next = await ping(ps, A);
  assert.ok(new Date(next) > new Date());
  const r = await asAnon(`select count(*)::int as n from pings where session_id = $1`, [ps]);
  assert.equal(r.rows[0].n, 1);
});

await t("same person must wait a minute between pings", async () => {
  await rejects(ping(ps, A), "ping_cooldown:\\d+");
});

await t("a different person can ping right away", async () => {
  await ping(ps, B);
});

await t("you can't ping your own load", async () => {
  await rejects(ping(ps, C), "own_session");
});

await t("max 10 pings per person per load", async () => {
  // Backdate A's pings so the cooldown passes, then fill up to 10.
  for (let i = 0; i < 9; i++) {
    await db.query(`update pings set created_at = created_at - interval '2 minutes' where session_id = $1`, [ps]);
    await ping(ps, A);
  }
  await db.query(`update pings set created_at = created_at - interval '2 minutes' where session_id = $1`, [ps]);
  await rejects(ping(ps, A), "ping_limit");
});

await t("who pinged is unreadable; clients can't insert pings directly", async () => {
  await rejects(asAnon(`select * from ping_secrets`), "permission denied");
  await rejects(asAnon(`insert into pings (session_id) values ($1)`, [ps]), "permission denied|row-level security");
});

await t("can't ping a collected load", async () => {
  await end(ps, C, "collected");
  await rejects(ping(ps, B), "not_done");
});

// ---------------------------------------------------------------- push
const D = "device-token-dddddddddddddddd";
const asService = async (q, p) => { await db.exec("set role service_role"); try { return await db.query(q, p); } finally { await db.exec("reset role"); } };
const claim = () => asService(`select * from claim_due_notifications()`).then((r) => r.rows);
const saveSub = (tok, ep) => asAnon(`select save_push_subscription($1, $2, 'p256', 'authkey')`, [tok, ep]);

await t("a device can save a push subscription; nobody can read them", async () => {
  await saveSub(D, "https://push.example/d1");
  await saveSub(D, "https://push.example/d1"); // re-saving is fine
  await rejects(asAnon(`select * from push_subscriptions`), "permission denied");
  await rejects(saveSub(D, "http://insecure.example/x"), "bad_endpoint");
});

await t("browsers can't claim notifications (server only)", async () => {
  await rejects(asAnon(`select * from claim_due_notifications()`), "permission denied");
});

let pd;
await t("finished timer → one 'done' push to the owner's devices, only once", async () => {
  await claim(); // flush anything left by earlier tests
  await db.query(`update sessions set closed_at = now(), closed_reason = 'cancelled' where machine_id = $1 and closed_at is null`, [w3]);
  pd = await start(w3, 30, D);
  assert.equal((await claim()).length, 0, "nothing while running");
  await db.query(`update sessions set ends_at = now() - interval '5 seconds' where id = $1`, [pd]);
  const rows = await claim();
  assert.equal(rows.length, 1);
  assert.equal(rows[0].kind, "done");
  assert.equal(rows[0].machine_label, "i3 Main Laundry · Washer 3");
  assert.equal(rows[0].endpoint, "https://push.example/d1");
  assert.equal((await claim()).length, 0, "not sent twice");
});

await t("unpicked-up load is pushed again every 2 min, max 5 times", async () => {
  for (let i = 2; i <= 5; i++) {
    await db.query(`update sessions set done_notified_at = now() - interval '2 minutes 1 second' where id = $1`, [pd]);
    const rows = await claim();
    assert.equal(rows.length, 1);
    assert.equal(rows[0].repeat, i);
  }
  await db.query(`update sessions set done_notified_at = now() - interval '3 minutes' where id = $1`, [pd]);
  assert.equal((await claim()).length, 0, "stops after 5");
});

await t("a ping → one 'ping' push to the owner", async () => {
  await ping(pd, A);
  const rows = await claim();
  assert.deepEqual(rows.map((r) => r.kind), ["ping"]);
  assert.equal((await claim()).length, 0);
});

await t("server can delete a dead subscription", async () => {
  await asService(`select delete_push_subscription('https://push.example/d1')`);
  const n = await db.query(`select count(*)::int as n from push_subscriptions`);
  assert.equal(n.rows[0].n, 0);
});

// ---------------------------------------------------------------- locations + geo
const blockRows = (await db.query(`select id, name, area from blocks order by sort`)).rows;
const countIn = async (b, k) => (await db.query(`select count(*)::int n from machines where block_id = $1 and kind = $2`, [b, k])).rows[0].n;
const machineIn = async (b) => (await db.query(`select id from machines where block_id = $1 order by sort limit 1`, [b])).rows[0].id;

await t("5 real locations + Test; J Block groups Nexus and Radius", async () => {
  assert.deepEqual(blockRows.map((b) => b.name), ["i3 Main Laundry", "Pangkor", "Kapas", "Nexus", "Radius", "Test Laundry"]);
  assert.deepEqual(blockRows.filter((b) => b.area === "J Block").map((b) => b.id), ["NEXUS", "RADIUS"]);
});

await t("Pangkor and Kapas have 2+2 machines, the others 4+4", async () => {
  for (const [b, n] of [["I", 4], ["PANGKOR", 2], ["KAPAS", 2], ["NEXUS", 4], ["RADIUS", 4]]) {
    assert.equal(await countIn(b, "washer"), n, b);
    assert.equal(await countIn(b, "dryer"), n, b);
  }
});

const E = "device-token-eeeeeeeeeeeeeeee";
const startAt = (m, pos, acc = null) => asAnon(`select start_session_near($1, 30, $2, $3, $4, $5) as id`, [m, E, pos?.[0] ?? null, pos?.[1] ?? null, acc]).then((r) => r.rows[0].id);

await t("can't start without a location", async () => {
  await rejects(startAt(await machineIn("KAPAS"), null), "need_location");
});

await t("can't start from another laundry room (Pangkor → Kapas, ~210 m)", async () => {
  await rejects(startAt(await machineIn("KAPAS"), [2.9424367647069545, 101.87674558395794]), "too_far:\\d+");
});

await t("can start when standing at the laundry room", async () => {
  const id = await startAt(await machineIn("KAPAS"), [2.94134, 101.87837]);
  assert.ok(id);
});

await t("poor GPS accuracy gives at most 50 m extra", async () => {
  const nexus = await machineIn("NEXUS");
  const near = [2.948044988372032 + 0.0012, 101.87655001111537]; // ~133 m north
  await rejects(startAt(nexus, near, 20), "too_far:133"); // 133 - 20 > 100
  assert.ok(await startAt(nexus, near, 5000)); // slack capped at 50: 133 - 50 <= 100
});

await t("radius null switches the check off", async () => {
  await db.query(`update blocks set radius_m = null where id = 'RADIUS'`);
  const r = await asAnon(`select start_session_near($1, 30, 'device-token-ffffffffffffffff') as id`, [await machineIn("RADIUS")]);
  assert.ok(r.rows[0].id);
  await db.query(`update blocks set radius_m = 100 where id = 'RADIUS'`);
});

await t("browsers can't call the old start/ping that skip the check", async () => {
  await rejects(asAnon(`select start_session($1, 30, $2)`, [w2, E]), "permission denied");
  await rejects(asAnon(`select ping_session($1, $2)`, [w2, E]), "permission denied");
});

await t("can't ping from far away", async () => {
  await db.query(`update sessions set ends_at = now() - interval '1 second' where machine_id = $1 and closed_at is null`, [await machineIn("KAPAS")]);
  const sid = (await db.query(`select id from sessions where machine_id = $1 and closed_at is null`, [await machineIn("KAPAS")])).rows[0].id;
  await rejects(asAnon(`select ping_session_near($1, $2, $3, $4)`, [sid, A, ...AT_I]), "too_far");
});

// ---------------------------------------------------------------- test room + countdown
await t("Test room: 4+4 machines, no location check", async () => {
  assert.equal(await countIn("TEST", "washer"), 4);
  assert.equal(await countIn("TEST", "dryer"), 4);
  const r = await asAnon(`select start_session_near($1, 30, 'device-token-gggggggggggggggg') as id`, [await machineIn("TEST")]);
  assert.ok(r.rows[0].id);
});

await t("countdown pushes at 10, 5 and 1 min left, each once", async () => {
  const H = "device-token-hhhhhhhhhhhhhhhh";
  await saveSub(H, "https://push.example/h1");
  const tm = (await db.query(`select id from machines where block_id = 'TEST' order by sort offset 1 limit 1`)).rows[0].id;
  const sid = (await asAnon(`select start_session_near($1, 30, $2) as id`, [tm, H])).rows[0].id;
  const warns = async () => (await claim()).filter((r) => r.kind === "warn").map((r) => r.repeat);
  const left = (min) => db.query(`update sessions set ends_at = now() + make_interval(secs => $2) where id = $1`, [sid, min * 60]);
  await claim();
  assert.deepEqual(await warns(), [], "30 min left: nothing");
  await left(9.9);  assert.deepEqual(await warns(), [10]);
  await left(9.5);  assert.deepEqual(await warns(), [], "not twice");
  await left(0.9);  assert.deepEqual(await warns(), [1], "missed 5 → only the latest");
  await left(0.5);  assert.deepEqual(await warns(), []);
});

await t("no '10 min left' on a 5-minute timer", async () => {
  const J = "device-token-jjjjjjjjjjjjjjjj";
  await saveSub(J, "https://push.example/j1");
  const tm = (await db.query(`select id from machines where block_id = 'TEST' order by sort offset 2 limit 1`)).rows[0].id;
  await asAnon(`select start_session_near($1, 5, $2)`, [tm, J]);
  const rows = (await claim()).filter((r) => r.kind === "warn" && r.endpoint === "https://push.example/j1");
  assert.deepEqual(rows.map((r) => r.repeat), []);
});

console.log(`\n${passed} passed${process.exitCode ? ", some FAILED" : ""}`);
