// Sends any due push notifications (timers that just finished, new pings).
// Safe for anyone to call: it only sends what the database says is due, and
// each notification is claimed exactly once. Open boards call it every few
// seconds; a scheduled job can call it too once the app is deployed.
import { createClient } from "@supabase/supabase-js";
import * as webpush from "web-push";

const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
const secret = process.env.SUPABASE_SECRET_KEY;
const vapidPublic = process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY;
const vapidPrivate = process.env.VAPID_PRIVATE_KEY;
const subject = process.env.VAPID_SUBJECT ?? "mailto:laundry-board@example.invalid";

type Due = { kind: "warn" | "done" | "ping"; machine_label: string; endpoint: string; p256dh: string; auth: string; repeat?: number };

export async function POST() {
  if (!url || !secret || !vapidPublic || !vapidPrivate) {
    return Response.json({ sent: 0, configured: false }, { status: 503 });
  }
  webpush.setVapidDetails(subject, vapidPublic, vapidPrivate);
  const db = createClient(url, secret, { auth: { persistSession: false } });

  const { data, error } = await db.rpc("claim_due_notifications");
  if (error) return Response.json({ sent: 0, error: error.message }, { status: 500 });

  const due = (data ?? []) as Due[];
  const results = await Promise.allSettled(
    due.map(async (d) => {
      const payload = JSON.stringify(
        d.kind === "warn"
          ? {
              title: `${d.machine_label}: ${d.repeat} min left`,
              body: d.repeat === 1 ? "Almost done. Head to the laundry room now." : "Your laundry is almost done.",
              tag: `warn-${d.machine_label}`,
            }
          : d.kind === "done"
          ? {
              // Re-sent every 2 min (up to 5×) until "I collected it": an alarm even with the app closed.
              title: (d.repeat ?? 1) > 1 ? `⏰ ${d.machine_label} is still waiting (${d.repeat}/5)` : `${d.machine_label} is done`,
              body: "Time to collect your laundry. Open the app and tap “I collected it” to stop these.",
              tag: `done-${d.machine_label}`,
            }
          : { title: `Someone is waiting for ${d.machine_label}`, body: "Your laundry is done. Please come and collect it.", tag: `ping-${d.machine_label}` },
      );
      try {
        await webpush.sendNotification({ endpoint: d.endpoint, keys: { p256dh: d.p256dh, auth: d.auth } }, payload, { TTL: 600, urgency: "high" });
      } catch (e) {
        const status = (e as { statusCode?: number }).statusCode;
        // 404/410: the browser unsubscribed or the subscription expired.
        if (status === 404 || status === 410) await db.rpc("delete_push_subscription", { p_endpoint: d.endpoint });
        throw e;
      }
    }),
  );
  const failed = results.filter((r) => r.status === "rejected").length;
  return Response.json({ sent: due.length - failed, failed, configured: true });
}
