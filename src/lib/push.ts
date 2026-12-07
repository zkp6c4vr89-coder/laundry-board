// Push notifications: work even when the page is closed.
// Requirements: https (or localhost), notification permission, and on iPhone
// the app must be installed to the home screen (iOS 16.4+).
import { supabase } from "@/lib/supabase";

export type PushState =
  | "on" // subscribed
  | "off" // supported, not subscribed yet
  | "denied" // person blocked notifications
  | "insecure" // opened over plain http (e.g. a Wi-Fi IP address)
  | "ios-install" // iPhone/iPad Safari: must Add to Home Screen first
  | "unsupported"
  | "unconfigured"; // no VAPID key in env

const VAPID = process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY;

function isIos() {
  return /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
}

function isStandalone() {
  return window.matchMedia("(display-mode: standalone)").matches || (navigator as { standalone?: boolean }).standalone === true;
}

export async function pushState(): Promise<PushState> {
  if (!VAPID) return "unconfigured";
  if (!window.isSecureContext) return "insecure";
  if (!("serviceWorker" in navigator) || !("PushManager" in window) || typeof Notification === "undefined") {
    return isIos() && !isStandalone() ? "ios-install" : "unsupported";
  }
  if (Notification.permission === "denied") return "denied";
  const reg = await navigator.serviceWorker.getRegistration("/");
  const sub = await reg?.pushManager.getSubscription();
  return sub && Notification.permission === "granted" ? "on" : "off";
}

function urlBase64ToUint8Array(base64: string) {
  const padded = (base64 + "=".repeat((4 - (base64.length % 4)) % 4)).replace(/-/g, "+").replace(/_/g, "/");
  const raw = atob(padded);
  return Uint8Array.from(raw, (c) => c.charCodeAt(0));
}

/** Call from a tap. Asks permission, subscribes, and saves the subscription. */
export async function enablePush(token: string): Promise<PushState> {
  const state = await pushState();
  if (state !== "off" && state !== "on") return state;
  const permission = await Notification.requestPermission();
  if (permission !== "granted") return permission === "denied" ? "denied" : "off";

  const reg = await navigator.serviceWorker.register("/sw.js", { scope: "/", updateViaCache: "none" });
  await navigator.serviceWorker.ready;
  const sub =
    (await reg.pushManager.getSubscription()) ??
    (await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: urlBase64ToUint8Array(VAPID!) }));

  const json = sub.toJSON();
  const { error } = await supabase!.rpc("save_push_subscription", {
    p_token: token,
    p_endpoint: json.endpoint,
    p_p256dh: json.keys?.p256dh,
    p_auth: json.keys?.auth,
  });
  if (error) throw new Error(error.message);
  return "on";
}

/** Ask the server to send any due pushes (finished timers, new pings). */
let serverReady = true;
export async function kickNotifier() {
  if (!serverReady) return;
  try {
    const r = await fetch("/api/notify", { method: "POST" });
    if (r.status === 503) serverReady = false; // not configured: stop asking
  } catch {
    // offline; try next time
  }
}
