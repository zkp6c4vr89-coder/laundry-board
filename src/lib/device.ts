// A random per-device secret. Only its hash is stored on the server; holding
// it is what lets this device end the timers it started. No login needed (MVP).
const TOKEN_KEY = "laundry.deviceToken";
const MINE_KEY = "laundry.mySessions";

export function deviceToken(): string {
  let t = localStorage.getItem(TOKEN_KEY);
  if (!t) {
    // getRandomValues works on plain http:// too (randomUUID needs https).
    const bytes = crypto.getRandomValues(new Uint8Array(32));
    t = Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
    localStorage.setItem(TOKEN_KEY, t);
  }
  return t;
}

export function mySessionIds(): Set<string> {
  try {
    return new Set(JSON.parse(localStorage.getItem(MINE_KEY) ?? "[]"));
  } catch {
    return new Set();
  }
}

export function rememberSession(id: string) {
  const ids = [...mySessionIds(), id].slice(-20);
  localStorage.setItem(MINE_KEY, JSON.stringify(ids));
}
