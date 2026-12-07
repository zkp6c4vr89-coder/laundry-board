// Local stand-in for Supabase so the app runs with no account: the real
// migration runs in an in-process Postgres (PGlite), and this server answers the
// few REST calls the app makes. Realtime isn't emulated (the app polls instead).
//
//   npm run dev:mock     then open http://localhost:3000
//
// Not for production. It ignores filters on table reads and returns every row.
import { PGlite } from "@electric-sql/pglite";
import { createServer } from "node:http";
import { readFileSync, readdirSync } from "node:fs";

const PORT = Number(process.env.MOCK_PORT ?? 54321);
const TABLES = new Set(["blocks", "machine_types", "machines", "sessions", "pings"]);

const db = new PGlite();
await db.exec(`create role anon nologin; create role authenticated nologin; create role service_role nologin;`);
const dir = new URL("../supabase/migrations/", import.meta.url);
// Skip the pg_cron scheduler migration: it needs Supabase extensions PGlite lacks.
for (const f of readdirSync(dir).filter((f) => f.endsWith(".sql") && !f.includes("cron")).sort()) {
  await db.exec(readFileSync(new URL(f, dir), "utf8"));
}

const cors = {
  "access-control-allow-origin": "*",
  "access-control-allow-headers": "*",
  "access-control-allow-methods": "GET,POST,OPTIONS",
};

function send(res, status, body) {
  res.writeHead(status, { ...cors, "content-type": "application/json" });
  res.end(JSON.stringify(body));
}

async function asRole(role, sql, params) {
  await db.exec(`set role ${role}`);
  try { return await db.query(sql, params); } finally { await db.exec("reset role"); }
}

createServer(async (req, res) => {
  if (req.method === "OPTIONS") return send(res, 204, null);
  const url = new URL(req.url, `http://localhost:${PORT}`);
  const [, , , name, fn] = url.pathname.split("/"); // /rest/v1/<table> or /rest/v1/rpc/<fn>
  try {
    if (req.method === "GET" && TABLES.has(name)) {
      const order = { sessions: "started_at desc", pings: "created_at desc", machine_types: "kind" }[name] ?? "sort";
      const { rows } = await asRole("anon", `select * from ${name} order by ${order}`);
      return send(res, 200, rows);
    }
    if (req.method === "POST" && name === "rpc") {
      let raw = "";
      for await (const chunk of req) raw += chunk;
      const args = raw ? JSON.parse(raw) : {};
      const calls = {
        server_now: ["select server_now() as r", []],
        start_session: ["select start_session($1, $2, $3) as r", [args.p_machine_id, args.p_minutes, args.p_token]],
        ping_session: ["select ping_session($1, $2) as r", [args.p_session_id, args.p_token]],
        start_session_near: ["select start_session_near($1, $2, $3, $4, $5, $6) as r", [args.p_machine_id, args.p_minutes, args.p_token, args.p_lat ?? null, args.p_lng ?? null, args.p_accuracy ?? null]],
        ping_session_near: ["select ping_session_near($1, $2, $3, $4, $5) as r", [args.p_session_id, args.p_token, args.p_lat ?? null, args.p_lng ?? null, args.p_accuracy ?? null]],
        save_push_subscription: ["select save_push_subscription($1, $2, $3, $4) as r", [args.p_token, args.p_endpoint, args.p_p256dh, args.p_auth]],
        claim_due_notifications: ["select coalesce(json_agg(c), '[]'::json) as r from claim_due_notifications() c", []],
        delete_push_subscription: ["select delete_push_subscription($1) as r", [args.p_endpoint]],
        end_session: ["select end_session($1, $2, $3) as r", [args.p_session_id, args.p_token, args.p_reason ?? "collected"]],
      };
      if (!calls[fn]) return send(res, 404, { message: `unknown function ${fn}` });
      // Server-only functions run as service_role (the secret key); the rest as anon.
      const role = fn === "claim_due_notifications" || fn === "delete_push_subscription" ? "service_role" : "anon";
      const { rows } = await asRole(role, ...calls[fn]);
      return send(res, 200, rows[0].r);
    }
    send(res, 404, { message: "not emulated" });
  } catch (e) {
    send(res, 400, { message: e.message, code: e.code ?? "P0001" });
  }
}).listen(PORT, () => console.log(`mock supabase on http://localhost:${PORT}`));
