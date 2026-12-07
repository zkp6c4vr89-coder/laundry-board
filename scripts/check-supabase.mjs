// Checks the real Supabase project in .env.local: tables, rules, realtime.
// Starts and cancels a 1-minute timer on the last machine. Usage: npm run check
import { createClient } from "@supabase/supabase-js";
import fs from "node:fs";
const env = Object.fromEntries(fs.readFileSync(".env.local","utf8").split("\n").filter(l=>l.includes("=")&&!l.startsWith("#")).map(l=>{const i=l.indexOf("=");return [l.slice(0,i).trim(),l.slice(i+1).trim().replace(/^["']|["']$/g,"")]}));
if (env.NEXT_PUBLIC_SUPABASE_ANON_KEY?.startsWith("sb_secret_")) {
  console.log("FAIL .env.local has a SECRET key. Use the publishable key (sb_publishable_...) from Project Settings → API Keys.");
  process.exit(1);
}
const sb = createClient(env.NEXT_PUBLIC_SUPABASE_URL, env.NEXT_PUBLIC_SUPABASE_ANON_KEY);
const show = (name, r) => console.log(r.error ? `FAIL ${name}: ${r.error.message}` : `ok   ${name}: ${Array.isArray(r.data) ? r.data.length + " rows" : JSON.stringify(r.data)}`);
const bl = await sb.from("blocks").select("*"); show("blocks", bl);
show("machine_types", await sb.from("machine_types").select("*"));
const m = await sb.from("machines").select("*").order("sort"); show("machines", m);
if (m.error || !m.data?.length) { console.log("\nStopping: machines can't be read. Run supabase/migrations/0002_grants_and_seed.sql in the SQL editor."); process.exit(1); }
show("sessions (public read)", await sb.from("sessions").select("id").limit(5));
show("server_now", await sb.rpc("server_now"));
const sec = await sb.from("session_secrets").select("*");
console.log(sec.error || (sec.data ?? []).length === 0 ? "ok   session_secrets hidden from clients" : "FAIL session_secrets readable!");
const ins = await sb.from("sessions").insert({ machine_id: m.data[0].id, ends_at: new Date().toISOString(), minutes: 5 });
console.log(ins.error ? "ok   direct insert blocked" : "FAIL direct insert allowed!");

// Realtime: subscribe, then start + cancel a 1-min timer on the last machine and see if events arrive.
let events = 0;
const ch = sb.channel("check").on("postgres_changes", { event: "*", schema: "public", table: "sessions" }, () => events++);
const status = await new Promise((res) => { ch.subscribe((s) => { if (s !== "SUBSCRIBED" && s !== "CLOSED" && s !== "CHANNEL_ERROR" && s !== "TIMED_OUT") return; res(s); }); setTimeout(() => res("TIMEOUT"), 10000); });
console.log(`${status === "SUBSCRIBED" ? "ok  " : "FAIL"} realtime subscribe: ${status}`);
// Give the server a moment to attach the change listener before writing.
await new Promise((r) => setTimeout(r, 3000));
// Use a machine nobody has a timer on, so a real user's load isn't in the way.
const open = await sb.from("sessions").select("machine_id").is("closed_at", null);
const busy = new Set((open.data ?? []).map((x) => x.machine_id));
const target = [...m.data].reverse().find((x) => !busy.has(x.id)) ?? m.data[m.data.length - 1];
const token = "connection-check-" + crypto.randomUUID();
// Pretend to stand at that laundry room (the location check needs it).
const at = bl.data?.find((b) => b.id === target.block_id);
const far = await sb.rpc("start_session_near", { p_machine_id: target.id, p_minutes: 1, p_token: token, p_lat: 3.15, p_lng: 101.7 });
console.log(`${at?.radius_m == null || /too_far/.test(far.error?.message ?? "") ? "ok  " : "FAIL"} start from far away is refused: ${far.error?.message ?? "allowed"}`);
const st = await sb.rpc("start_session_near", { p_machine_id: target.id, p_minutes: 1, p_token: token, p_lat: at?.lat, p_lng: at?.lng, p_accuracy: 10 });
show(`start_session_near on ${at?.name} ${target.label}`, st);
if (!st.error) {
  const other = await sb.rpc("end_session", { p_session_id: st.data, p_token: "someone-else-" + crypto.randomUUID(), p_reason: "cancelled" });
  console.log(other.error?.message.includes("not_owner") ? "ok   other device can't end it" : `FAIL other device: ${other.error?.message ?? "allowed!"}`);
  show("end_session (cancel)", await sb.rpc("end_session", { p_session_id: st.data, p_token: token, p_reason: "cancelled" }));
}
await new Promise((r) => setTimeout(r, 5000));
if (events < 2) console.log("     (no events: in Supabase, Database → Publications → supabase_realtime must include 'sessions')");
console.log(`${events >= 2 ? "ok  " : "FAIL"} realtime events received: ${events}`);
await sb.removeChannel(ch);
process.exit(0);
