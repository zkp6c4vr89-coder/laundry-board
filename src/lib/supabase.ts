import { createClient, type SupabaseClient } from "@supabase/supabase-js";

const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
const key = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;

// A secret / service_role key bypasses every rule and would be readable by
// anyone, because NEXT_PUBLIC_ values are bundled into the page. Refuse it.
export const usingSecretKey = !!key && (key.startsWith("sb_secret_") || isServiceRoleJwt(key));

function isServiceRoleJwt(k: string): boolean {
  try {
    return JSON.parse(atob(k.split(".")[1] ?? "")).role === "service_role";
  } catch {
    return false;
  }
}

// null when the env vars are missing or unsafe; the UI then shows setup steps.
export const supabase: SupabaseClient | null =
  url && key && !usingSecretKey ? createClient(url, key) : null;

export type Block = {
  id: string;
  name: string;
  sort: number;
  area: string | null; // group heading, e.g. "J Block"
  lat: number | null;
  lng: number | null;
  radius_m: number | null; // null = no "you must be here" check
};
export type MachineType = { kind: "washer" | "dryer"; presets: number[]; unit_minutes: number | null; max_units: number | null };
export type Machine = { id: string; block_id: string; kind: "washer" | "dryer"; label: string; sort: number };
export type Session = {
  id: string;
  machine_id: string;
  started_at: string;
  ends_at: string;
  minutes: number;
  closed_at: string | null;
  closed_reason: string | null;
};

// Postgres error codes raised by the functions, as messages people understand.
const ERRORS: Record<string, string> = {
  machine_in_use: "Someone just started this machine. The board has been refreshed.",
  slot_limit: "You already have 2 machines running. Wait for one to finish first.",
  bad_minutes: "Pick between 1 and 180 minutes.",
  not_owner: "Only the person who started this timer can end it.",
  already_closed: "That timer was already ended.",
  machine_not_found: "That machine no longer exists.",
  not_done: "You can ping once the timer has finished.",
  own_session: "That's your own load. Tap “I collected it” instead.",
  ping_limit: "You've pinged this load 10 times. That's the limit.",
  need_location: "The app needs your location to check you're at the laundry room.",
};

export function friendlyError(message: string): string {
  const far = message.match(/too_far:(\d+)/);
  if (far) return `You're about ${far[1]} m away. You need to be at the laundry room to do that.`;
  const code = Object.keys(ERRORS).find((c) => message.includes(c));
  return code ? ERRORS[code] : `Something went wrong: ${message}`;
}
