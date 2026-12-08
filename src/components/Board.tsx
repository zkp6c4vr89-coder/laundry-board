"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  supabase,
  usingSecretKey,
  friendlyError,
  type Block,
  type Machine,
  type MachineType,
  type Session,
} from "@/lib/supabase";
import { deviceToken, mySessionIds, rememberSession } from "@/lib/device";
import * as alarm from "@/lib/alarm";
import { enablePush, kickNotifier, pushState, type PushState } from "@/lib/push";
import { distanceM, getPosition, GeoError } from "@/lib/geo";

const POLL_MS = 5_000;

type Ping = { session_id: string; created_at: string };
type AlarmInfo = { sessionId: string; title: string; body: string };

// Ring for your own load only if it finished within this window (not hours later on reload).
const RING_WINDOW_MS = 10 * 60 * 1000;
const ALERTED_KEY = "laundry.alerted";

// A finished load older than this is treated as "probably collected".
const STALE_MS = 3 * 60 * 60 * 1000;

type Status =
  | { kind: "none"; msSinceUsed: number | null }
  | { kind: "running"; session: Session; msLeft: number }
  | { kind: "done"; session: Session; msSince: number };

export default function Board() {
  const [blocks, setBlocks] = useState<Block[]>([]);
  const [types, setTypes] = useState<MachineType[]>([]);
  const [machines, setMachines] = useState<Machine[]>([]);
  const [sessions, setSessions] = useState<Session[]>([]);
  const [blockId, setBlockId] = useState<string | null>(null);
  const [skew, setSkew] = useState(0); // server time minus device time, ms
  const [now, setNow] = useState(0); // set after mount; the board shows "Loading" until then
  const [mine, setMine] = useState<Set<string>>(new Set());
  const [picking, setPicking] = useState<Machine | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [pings, setPings] = useState<Ping[]>([]);
  const [alarmInfo, setAlarmInfo] = useState<AlarmInfo | null>(null);
  const [nextPing, setNextPing] = useState<Record<string, number>>({}); // device time when I may ping again
  const [soundBlocked, setSoundBlocked] = useState(false);
  const [push, setPush] = useState<PushState | null>(null);

  // Latest values for timer/realtime callbacks, which outlive a single render.
  const sessionsRef = useRef<Session[]>([]);
  const machinesRef = useRef<Machine[]>([]);
  const mineRef = useRef<Set<string>>(new Set());
  const skewRef = useRef(0);
  const blocksRef = useRef<Block[]>([]);
  useEffect(() => {
    blocksRef.current = blocks;
    sessionsRef.current = sessions;
    machinesRef.current = machines;
    mineRef.current = mine;
    skewRef.current = skew;
  }, [sessions, machines, mine, skew, blocks]);

  const labelOf = (sessionId: string) => {
    const s = sessionsRef.current.find((x) => x.id === sessionId);
    const m = machinesRef.current.find((x) => x.id === s?.machine_id);
    const b = blocksRef.current.find((x) => x.id === m?.block_id);
    return m ? (b && blocksRef.current.length > 1 ? `${b.name} · ${m.label}` : m.label) : "Your machine";
  };

  const trigger = useCallback((info: AlarmInfo) => {
    setAlarmInfo(info);
    alarm.ring(info.title, info.body).then((ok) => setSoundBlocked(!ok));
  }, []);

  // Pings already seen; null until the first load (old pings never ring).
  const seenPings = useRef<Set<string> | null>(null);

  const loadPings = useCallback(async () => {
    if (!supabase) return;
    const since = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();
    const { data } = await supabase.from("pings").select("session_id, created_at").gte("created_at", since).limit(1000);
    if (!data) return;
    const list = data as Ping[];
    setPings(list);
    // Ring for new pings on my loads, whether they came via Realtime or polling.
    const first = seenPings.current === null;
    const seen = (seenPings.current ??= new Set());
    for (const p of list) {
      const key = `${p.session_id}@${p.created_at}`;
      if (seen.has(key)) continue;
      seen.add(key);
      if (!first && mineRef.current.has(p.session_id)) {
        trigger({
          sessionId: p.session_id,
          title: `Someone is waiting for ${labelOf(p.session_id)}`,
          body: "Your laundry is done. Please come and collect it.",
        });
      }
    }
  }, [trigger]);

  const loadSessions = useCallback(async () => {
    if (!supabase) return;
    const since = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();
    const { data, error } = await supabase
      .from("sessions")
      .select("id, machine_id, started_at, ends_at, minutes, closed_at, closed_reason")
      .or(`closed_at.is.null,started_at.gte.${since}`)
      .order("started_at", { ascending: false })
      .limit(500);
    if (error) setError(friendlyError(error.message));
    else setSessions(data as Session[]);
  }, []);

  // Initial load: blocks, machines, sessions, server clock.
  useEffect(() => {
    if (!supabase) return;
    const sb = supabase;
    (async () => {
      const [b, t, m, clock] = await Promise.all([
        sb.from("blocks").select("*").order("sort"),
        sb.from("machine_types").select("*"),
        sb.from("machines").select("*").order("sort"),
        sb.rpc("server_now"),
      ]);
      setMine(mySessionIds());
      setNow(Date.now());
      const firstError = b.error ?? t.error ?? m.error;
      if (firstError) {
        setError(friendlyError(firstError.message));
      } else {
        setBlocks(b.data as Block[]);
        setTypes(t.data as MachineType[]);
        setMachines(m.data as Machine[]);
        // Remembered location; first visit shows the location picker.
        const saved = localStorage.getItem("laundry.block");
        const ids = (b.data as Block[]).map((x) => x.id);
        setBlockId(saved && ids.includes(saved) ? saved : ids.length === 1 ? ids[0] : null);
      }
      if (!clock.error && clock.data) setSkew(new Date(clock.data as string).getTime() - Date.now());
      await Promise.all([loadSessions(), loadPings()]);
      setLoading(false);
    })();
  }, [loadSessions, loadPings]);

  // Live updates: refetch whenever anyone changes a session; poll as a fallback.
  useEffect(() => {
    if (!supabase) return;
    const sb = supabase;
    const channel = sb
      .channel("sessions-board")
      .on("postgres_changes", { event: "*", schema: "public", table: "sessions" }, () => loadSessions())
      .on("postgres_changes", { event: "INSERT", schema: "public", table: "pings" }, () => loadPings())
      .subscribe();
    const poll = setInterval(() => {
      loadSessions();
      loadPings();
      kickNotifier(); // server sends any due push notifications
    }, POLL_MS);
    // Phones pause the page while locked or in the background: catch up the
    // moment it is visible again so the alarm check runs right away.
    const onFocus = () => {
      if (document.visibilityState !== "visible") return;
      loadSessions();
      loadPings();
      kickNotifier();
    };
    window.addEventListener("focus", onFocus);
    window.addEventListener("pageshow", onFocus);
    document.addEventListener("visibilitychange", onFocus);
    return () => {
      sb.removeChannel(channel);
      clearInterval(poll);
      window.removeEventListener("focus", onFocus);
      window.removeEventListener("pageshow", onFocus);
      document.removeEventListener("visibilitychange", onFocus);
    };
  }, [loadSessions, loadPings]);

  // Which push-notification state this browser is in (shown in the header).
  useEffect(() => {
    pushState().then(setPush).catch(() => setPush("unsupported"));
  }, []);

  // Browsers only allow sound after a tap: unlock audio on the first one.
  useEffect(() => {
    const onTap = () => alarm.unlock();
    window.addEventListener("pointerdown", onTap);
    return () => window.removeEventListener("pointerdown", onTap);
  }, []);

  // 1-second tick: countdowns, and ring when one of MY timers finishes.
  useEffect(() => {
    const id = setInterval(() => {
      const t = Date.now();
      setNow(t);
      const serverT = t + skewRef.current;
      let alerted: string[] = [];
      try { alerted = JSON.parse(localStorage.getItem(ALERTED_KEY) ?? "[]"); } catch {}
      for (const s of sessionsRef.current) {
        if (s.closed_at || !mineRef.current.has(s.id) || alerted.includes(s.id)) continue;
        const ends = Date.parse(s.ends_at);
        if (ends <= serverT && serverT - ends < RING_WINDOW_MS) {
          alerted = [...alerted, s.id].slice(-50);
          localStorage.setItem(ALERTED_KEY, JSON.stringify(alerted));
          trigger({ sessionId: s.id, title: `${labelOf(s.id)} is done`, body: "Time to collect your laundry." });
        }
      }
    }, 1000);
    return () => clearInterval(id);
  }, [trigger]);

  const serverNow = now + skew;

  const statusOf = useCallback(
    (m: Machine): Status => {
      const forMachine = sessions.filter((s) => s.machine_id === m.id);
      const open = forMachine.find((s) => !s.closed_at);
      if (open) {
        const ends = new Date(open.ends_at).getTime();
        if (ends > serverNow) return { kind: "running", session: open, msLeft: ends - serverNow };
        if (serverNow - ends < STALE_MS) return { kind: "done", session: open, msSince: serverNow - ends };
      }
      const last = forMachine[0];
      const lastUsed = last ? Math.min(serverNow, new Date(last.closed_at ?? last.ends_at).getTime()) : null;
      return { kind: "none", msSinceUsed: lastUsed === null ? null : serverNow - lastUsed };
    },
    [sessions, serverNow],
  );

  const currentBlock = blocks.find((b) => b.id === blockId) ?? null;
  const blockMachines = useMemo(() => machines.filter((m) => m.block_id === blockId), [machines, blockId]);

  /** Position for the "you must be at the laundry room" check; null if the location has no check. */
  async function here(blockOf: string | undefined) {
    const b = blocks.find((x) => x.id === blockOf);
    if (!b || b.radius_m === null) return {};
    const p = await getPosition();
    return { p_lat: p.lat, p_lng: p.lng, p_accuracy: p.accuracy };
  }

  async function start(machine: Machine, minutes: number) {
    if (!supabase) return;
    setError(null);
    alarm.unlock();
    if (push === "off") void turnOnPush(); // ask while we still have the tap
    let pos;
    try {
      pos = await here(machine.block_id);
    } catch (e) {
      setError((e as Error).message);
      return;
    }
    const { data, error } = await supabase.rpc("start_session_near", {
      p_machine_id: machine.id,
      p_minutes: minutes,
      p_token: deviceToken(),
      ...pos,
    });
    if (error) {
      setError(friendlyError(error.message));
    } else {
      rememberSession(data as string);
      setMine(mySessionIds());
      setPicking(null);
    }
    await loadSessions();
  }

  async function end(session: Session, reason: "collected" | "cancelled") {
    if (!supabase) return;
    setError(null);
    const { error } = await supabase.rpc("end_session", {
      p_session_id: session.id,
      p_token: deviceToken(),
      p_reason: reason,
    });
    if (error) setError(friendlyError(error.message));
    if (alarmInfo?.sessionId === session.id) stopAlarm();
    await loadSessions();
  }

  async function ping(session: Session) {
    if (!supabase) return;
    setError(null);
    let pos;
    try {
      pos = await here(machines.find((m) => m.id === session.machine_id)?.block_id);
    } catch (e) {
      setError(e instanceof GeoError ? e.message : String(e));
      return;
    }
    const { data, error } = await supabase.rpc("ping_session_near", { p_session_id: session.id, p_token: deviceToken(), ...pos });
    if (error) {
      const wait = error.message.match(/ping_cooldown:(\d+)/);
      if (wait) setNextPing((m) => ({ ...m, [session.id]: Date.now() + Number(wait[1]) * 1000 }));
      else setError(friendlyError(error.message));
    } else {
      setNextPing((m) => ({ ...m, [session.id]: new Date(data as string).getTime() - skew }));
    }
    await loadPings();
    kickNotifier(); // push the ping to the owner right away
  }

  function stopAlarm() {
    alarm.stop();
    setAlarmInfo(null);
    setSoundBlocked(false);
  }

  async function turnOnPush() {
    try {
      setPush(await enablePush(deviceToken()));
    } catch (e) {
      setError(`Couldn't turn on notifications: ${(e as Error).message}`);
    }
  }

  function chooseBlock(id: string | null) {
    setBlockId(id);
    if (id) localStorage.setItem("laundry.block", id);
    else localStorage.removeItem("laundry.block");
    window.scrollTo({ top: 0 });
  }

  async function pickNearest() {
    setError(null);
    try {
      const p = await getPosition();
      const withPos = blocks.filter((b) => b.lat !== null && b.lng !== null);
      const nearest = withPos
        .map((b) => ({ b, d: distanceM(p.lat, p.lng, b.lat!, b.lng!) }))
        .sort((x, y) => x.d - y.d)[0];
      if (nearest) chooseBlock(nearest.b.id);
    } catch (e) {
      setError((e as Error).message);
    }
  }

  if (!supabase) return <SetupNotice />;

  return (
    <main className="mx-auto w-full max-w-3xl px-4 pb-16 pt-6">
      <header className="mb-5">
        <h1 className="text-2xl font-semibold tracking-tight">UniFlow</h1>
        <p className="text-sm text-neutral-500">Laundry timers for University of Nottingham Malaysia halls.</p>
      </header>

      <div className="mb-5 flex flex-wrap items-center gap-2 text-sm">
        <PushControl state={push} onEnable={turnOnPush} />
      </div>

      {alarmInfo && (
        <div role="alert" className="sticky top-2 z-40 mb-5 flex flex-wrap items-center justify-between gap-3 rounded-xl bg-amber-500 px-4 py-3 text-neutral-950 shadow-lg">
          <div>
            <p className="font-semibold">🔔 {alarmInfo.title}</p>
            <p className="text-sm">{alarmInfo.body}</p>
            {soundBlocked && (
              <button
                onClick={() => { alarm.unlock(); alarm.ring(alarmInfo.title, alarmInfo.body).then((ok) => setSoundBlocked(!ok)); }}
                className="mt-1 text-sm font-semibold underline"
              >
                Sound is blocked. Tap here to hear it.
              </button>
            )}
          </div>
          <div className="flex gap-2">
            <button onClick={stopAlarm} className="rounded-lg bg-neutral-950 px-3 py-2 text-sm font-medium text-white">
              Stop alarm
            </button>
            {(() => {
              const s = sessions.find((x) => x.id === alarmInfo.sessionId && !x.closed_at);
              return s ? (
                <button onClick={() => end(s, "collected")} className="rounded-lg border border-neutral-950/30 px-3 py-2 text-sm font-medium">
                  I collected it
                </button>
              ) : null;
            })()}
          </div>
        </div>
      )}

      {!loading && currentBlock && blocks.length > 1 && (
        <div className="mb-4 flex items-center justify-between gap-3">
          <h2 className="text-lg font-semibold">
            {currentBlock.area && <span className="font-normal text-neutral-500">{currentBlock.area} · </span>}
            {currentBlock.name}
          </h2>
          <button onClick={() => chooseBlock(null)} className="rounded-full bg-neutral-500/10 px-3 py-1.5 text-sm font-medium hover:bg-neutral-500/20">
            Change location
          </button>
        </div>
      )}
      {blocks.length === 1 && <h2 className="mb-4 text-lg font-medium">{blocks[0].name}</h2>}

      {error && (
        <div role="alert" className="mb-4 flex items-start justify-between gap-3 rounded-lg border border-red-500/30 bg-red-500/10 px-4 py-3 text-sm text-red-700 dark:text-red-300">
          <span>{error}</span>
          <button onClick={() => setError(null)} className="font-medium underline">Dismiss</button>
        </div>
      )}

      {loading ? (
        <p className="py-12 text-center text-neutral-500">Loading machines…</p>
      ) : !currentBlock ? (
        <LocationPicker
          blocks={blocks}
          summary={(b) => {
            const list = machines.filter((m) => m.block_id === b.id);
            return (["washer", "dryer"] as const).map((k) => {
              const ofKind = list.filter((m) => m.kind === k);
              const busy = ofKind.filter((m) => statusOf(m).kind !== "none").length;
              return `${k === "washer" ? "Washers" : "Dryers"} ${busy}/${ofKind.length} busy`;
            }).join(" · ");
          }}
          onPick={chooseBlock}
          onNearest={pickNearest}
        />
      ) : blockMachines.length === 0 ? (
        <p className="py-12 text-center text-neutral-500">No machines in this block yet.</p>
      ) : (
        (["washer", "dryer"] as const).map((kind) => {
          const list = blockMachines.filter((m) => m.kind === kind);
          if (list.length === 0) return null;
          const statuses = list.map(statusOf);
          const running = statuses.filter((s) => s.kind === "running") as Extract<Status, { kind: "running" }>[];
          const soonest = running.length ? Math.min(...running.map((s) => s.msLeft)) : null;
          return (
            <section key={kind} className="mb-8">
              <div className="mb-3 flex flex-wrap items-baseline justify-between gap-2">
                <h3 className="text-base font-semibold">{kind === "washer" ? "Washers" : "Dryers"}</h3>
                <p className="text-sm text-neutral-500">
                  {running.length} of {list.length} running
                  {running.length === list.length && soonest !== null && <> · earliest ends in {fmtShort(soonest)}</>}
                </p>
              </div>
              <ul className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                {list.map((m, i) => (
                  <MachineCard
                    key={m.id}
                    machine={m}
                    status={statuses[i]}
                    isMine={(s) => mine.has(s.id)}
                    onStart={() => setPicking(m)}
                    onEnd={end}
                    onPing={ping}
                    pingCount={(s) => pings.filter((p) => p.session_id === s.id).length}
                    pingWaitMs={(s) => Math.max(0, (nextPing[s.id] ?? 0) - now)}
                  />
                ))}
              </ul>
            </section>
          );
        })
      )}

      {currentBlock && <p className="mt-6 text-xs text-neutral-500">
        {currentBlock.radius_m !== null && <>Starting a timer or pinging only works within about {currentBlock.radius_m} m of this laundry room. </>}
        &ldquo;No timer&rdquo; means nobody has started one in the app. The machine might still be in use.
      </p>}

      {picking && (
        <StartSheet
          machine={picking}
          type={types.find((t) => t.kind === picking.kind)}
          error={error}
          onCancel={() => { setPicking(null); setError(null); }}
          onStart={(min) => start(picking, min)}
        />
      )}
    </main>
  );
}

function MachineCard({
  machine,
  status,
  isMine,
  onStart,
  onEnd,
  onPing,
  pingCount,
  pingWaitMs,
}: {
  machine: Machine;
  status: Status;
  isMine: (s: Session) => boolean;
  onStart: () => void;
  onEnd: (s: Session, reason: "collected" | "cancelled") => void;
  onPing: (s: Session) => void;
  pingCount: (s: Session) => number;
  pingWaitMs: (s: Session) => number;
}) {
  const base = "flex min-h-40 flex-col justify-between rounded-xl border p-3.5";
  if (status.kind === "running") {
    const s = status.session;
    const total = s.minutes * 60_000;
    const pct = Math.min(100, Math.max(0, 100 - (status.msLeft / total) * 100));
    return (
      <li className={`${base} border-sky-500/40 bg-sky-500/5`}>
        <div>
          <p className="text-sm font-medium">{machine.label}</p>
          <p className="text-xs text-sky-700 dark:text-sky-300">In use{isMine(s) && " · yours"}</p>
        </div>
        <div>
          <p className="font-mono text-2xl font-semibold tabular-nums">{fmtClock(status.msLeft)}</p>
          <p className="text-xs text-neutral-500">ends {fmtTime(s.ends_at)}</p>
          <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-neutral-500/15">
            <div className="h-full rounded-full bg-sky-500 transition-[width] duration-1000" style={{ width: `${pct}%` }} />
          </div>
          {isMine(s) && (
            <button onClick={() => onEnd(s, "cancelled")} className="mt-2 text-xs font-medium text-neutral-500 underline">
              Cancel timer
            </button>
          )}
        </div>
      </li>
    );
  }
  if (status.kind === "done") {
    const s = status.session;
    return (
      <li className={`${base} border-amber-500/50 bg-amber-500/10`}>
        <div>
          <p className="text-sm font-medium">{machine.label}</p>
          <p className="text-xs font-medium text-amber-700 dark:text-amber-300">Done · waiting for pickup</p>
        </div>
        <div className="space-y-2">
          <p className="text-xs text-neutral-500">
            finished {fmtShort(status.msSince)} ago
            {pingCount(s) > 0 && <> · pinged {pingCount(s)}×</>}
          </p>
          {isMine(s) ? (
            <button onClick={() => onEnd(s, "collected")} className="w-full rounded-lg bg-amber-600 px-3 py-2 text-sm font-medium text-white hover:bg-amber-700">
              I collected it
            </button>
          ) : (
            <>
              <button
                onClick={() => onPing(s)}
                disabled={pingWaitMs(s) > 0}
                className="w-full rounded-lg bg-amber-600 px-3 py-2 text-sm font-medium text-white hover:bg-amber-700 disabled:opacity-50"
              >
                {pingWaitMs(s) > 0 ? `Ping again in ${Math.ceil(pingWaitMs(s) / 1000)}s` : "🔔 Ping owner"}
              </button>
              <button onClick={onStart} className="w-full rounded-lg border border-neutral-500/30 px-3 py-2 text-sm font-medium hover:bg-neutral-500/10">
                Start new timer
              </button>
            </>
          )}
        </div>
      </li>
    );
  }
  return (
    <li className={`${base} border-neutral-500/25`}>
      <div>
        <p className="text-sm font-medium">{machine.label}</p>
        <p className="text-xs text-neutral-500">No timer</p>
      </div>
      <div className="space-y-2">
        <p className="text-xs text-neutral-500">
          {status.msSinceUsed !== null ? `last used ${fmtShort(status.msSinceUsed)} ago` : "no recent use"}
        </p>
        <button onClick={onStart} className="w-full rounded-lg bg-neutral-900 px-3 py-2 text-sm font-medium text-white hover:bg-neutral-700 dark:bg-white dark:text-neutral-900 dark:hover:bg-neutral-200">
          Start timer
        </button>
      </div>
    </li>
  );
}

function StartSheet({
  machine,
  type,
  error,
  onCancel,
  onStart,
}: {
  machine: Machine;
  type: MachineType | undefined;
  error: string | null;
  onCancel: () => void;
  onStart: (minutes: number) => Promise<void>;
}) {
  const presets = type?.presets ?? [30, 45, 60];
  const [minutes, setMinutes] = useState<number>(presets[0]);
  const [custom, setCustom] = useState("");
  const [busy, setBusy] = useState(false);
  const chosen = custom ? Number(custom) : minutes;
  const valid = Number.isInteger(chosen) && chosen >= 1 && chosen <= 180;

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onCancel();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onCancel]);

  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/40 sm:items-center" onClick={onCancel}>
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="start-title"
        className="w-full max-w-md rounded-t-2xl bg-white p-5 shadow-xl dark:bg-neutral-900 sm:rounded-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <h2 id="start-title" className="text-lg font-semibold">Start {machine.label}</h2>
        <p className="mb-4 text-sm text-neutral-500">Pick the cycle length, or type the minutes shown on the machine.</p>

        <div className="mb-4 grid grid-cols-2 gap-2 sm:grid-cols-4">
          {presets.map((p, i) => (
            <button
              key={p}
              onClick={() => { setMinutes(p); setCustom(""); }}
              className={`rounded-lg border px-2 py-2.5 text-sm font-medium ${!custom && minutes === p ? "border-neutral-900 bg-neutral-900 text-white dark:border-white dark:bg-white dark:text-neutral-900" : "border-neutral-500/30 hover:bg-neutral-500/10"}`}
            >
              {p} min
              {type?.unit_minutes && <span className="block text-xs font-normal opacity-70">{i + 1} {i === 0 ? "unit" : "units"}</span>}
            </button>
          ))}
        </div>

        <label className="mb-5 block text-sm">
          <span className="mb-1 block font-medium">Or enter minutes</span>
          <input
            type="number"
            inputMode="numeric"
            min={1}
            max={180}
            placeholder="e.g. 38"
            value={custom}
            onChange={(e) => setCustom(e.target.value)}
            className="w-full rounded-lg border border-neutral-500/30 bg-transparent px-3 py-2"
          />
          {custom && !valid && <span className="mt-1 block text-xs text-red-600">Enter a whole number from 1 to 180.</span>}
        </label>

        {error && (
          <p role="alert" className="mb-3 rounded-lg border border-red-500/30 bg-red-500/10 px-3 py-2 text-sm text-red-700 dark:text-red-300">{error}</p>
        )}

        <div className="flex gap-2">
          <button onClick={onCancel} className="flex-1 rounded-lg border border-neutral-500/30 px-3 py-2.5 text-sm font-medium">
            Cancel
          </button>
          <button
            disabled={!valid || busy}
            onClick={async () => { setBusy(true); await onStart(chosen); setBusy(false); }}
            className="flex-1 rounded-lg bg-neutral-900 px-3 py-2.5 text-sm font-medium text-white disabled:opacity-40 dark:bg-white dark:text-neutral-900"
          >
            {busy ? "Checking location…" : `Start ${valid ? chosen : "–"} min`}
          </button>
        </div>
      </div>
    </div>
  );
}

function LocationPicker({
  blocks,
  summary,
  onPick,
  onNearest,
}: {
  blocks: Block[];
  summary: (b: Block) => string;
  onPick: (id: string) => void;
  onNearest: () => void;
}) {
  // Locations without an area stand alone; ones sharing an area (J Block) are grouped.
  const isTest = (b: Block) => b.area === "Test";
  const tests = blocks.filter(isTest);
  const groups: { area: string | null; items: Block[] }[] = [];
  for (const b of blocks.filter((x) => !isTest(x))) {
    const last = groups[groups.length - 1];
    if (last && last.area === b.area) last.items.push(b);
    else groups.push({ area: b.area, items: [b] });
  }
  const card = (b: Block) => (
    <li key={b.id}>
      <button
        onClick={() => onPick(b.id)}
        className="flex w-full items-center justify-between gap-3 rounded-xl border border-neutral-500/25 px-4 py-3.5 text-left hover:bg-neutral-500/10"
      >
        <span>
          <span className="block font-medium">{b.name}</span>
          <span className="block text-xs text-neutral-500">{summary(b)}</span>
        </span>
        <span aria-hidden className="text-neutral-400">›</span>
      </button>
    </li>
  );
  return (
    <section>
      <div className="mb-4 flex items-center justify-between gap-3">
        <h2 className="text-lg font-semibold">Choose a laundry room</h2>
        <button onClick={onNearest} className="rounded-full bg-neutral-500/10 px-3 py-1.5 text-sm font-medium hover:bg-neutral-500/20">
          📍 Nearest to me
        </button>
      </div>
      {tests.length > 0 && (
        <p className="mb-4 rounded-lg bg-sky-500/10 px-3 py-2 text-sm text-sky-800 dark:text-sky-300">
          Not on campus? Real rooms only work when you&apos;re standing in them. Use the <strong>Test Laundry</strong> at the bottom to try everything.
        </p>
      )}
      <div className="space-y-5">
        {groups.map((g) =>
          g.area ? (
            <div key={g.area}>
              <h3 className="mb-2 text-sm font-semibold uppercase tracking-wide text-neutral-500">{g.area}</h3>
              <ul className="space-y-2">{g.items.map(card)}</ul>
            </div>
          ) : (
            <ul key={g.items[0].id} className="space-y-2">{g.items.map(card)}</ul>
          ),
        )}
        {tests.length > 0 && (
          <div>
            <h3 className="mb-2 text-sm font-semibold uppercase tracking-wide text-sky-700 dark:text-sky-400">For testers</h3>
            <ul className="space-y-2">
              {tests.map((b) => (
                <li key={b.id}>
                  <button
                    onClick={() => onPick(b.id)}
                    className="flex w-full items-center justify-between gap-3 rounded-xl border-2 border-dashed border-sky-500/50 bg-sky-500/5 px-4 py-3.5 text-left hover:bg-sky-500/10"
                  >
                    <span>
                      <span className="block font-medium">🧪 {b.name}</span>
                      <span className="block text-xs text-neutral-500">No location check. Works from anywhere. {summary(b)}</span>
                    </span>
                    <span aria-hidden className="text-neutral-400">›</span>
                  </button>
                </li>
              ))}
            </ul>
          </div>
        )}
      </div>
    </section>
  );
}

function PushControl({ state, onEnable }: { state: PushState | null; onEnable: () => void }) {
  if (state === null || state === "unconfigured") return null;
  const note = "text-xs text-neutral-500";
  switch (state) {
    case "on":
      return <span className="rounded-full bg-emerald-500/10 px-3 py-1.5 text-xs font-medium text-emerald-700 dark:text-emerald-400">🔔 Notifications on</span>;
    case "off":
      return (
        <button onClick={onEnable} className="rounded-full bg-amber-600 px-3 py-1.5 font-medium text-white hover:bg-amber-700">
          🔔 Turn on notifications
        </button>
      );
    case "denied":
      return <span className={note}>Notifications are blocked. Allow them in your browser&apos;s site settings.</span>;
    case "insecure":
      return <span className={note}>Notifications need a secure (https) link. They work at localhost or on the deployed site, not via a Wi-Fi IP.</span>;
    case "ios-install":
      return <span className={note}>For notifications on iPhone: tap Share → Add to Home Screen, then open the app from there.</span>;
    default:
      return <span className={note}>This browser doesn&apos;t support notifications.</span>;
  }
}

function SetupNotice() {
  return (
    <main className="mx-auto max-w-xl px-4 py-16">
      <h1 className="mb-3 text-2xl font-semibold">Connect the database</h1>
      {usingSecretKey && (
        <p role="alert" className="mb-4 rounded-lg border border-red-500/30 bg-red-500/10 px-4 py-3 text-sm text-red-700 dark:text-red-300">
          <code>NEXT_PUBLIC_SUPABASE_ANON_KEY</code> is a secret key. Never put it in a public variable: use the
          publishable key (<code>sb_publishable_…</code>) from Project Settings → API Keys.
        </p>
      )}
      <ol className="list-decimal space-y-2 pl-5 text-sm">
        <li>Create a free project at supabase.com.</li>
        <li>In the SQL editor, run <code>supabase/migrations/0001_base_mvp.sql</code>.</li>
        <li>Copy <code>.env.example</code> to <code>.env.local</code> and fill in the project URL and the <strong>publishable</strong> key (Project Settings → API Keys).</li>
        <li>Restart <code>npm run dev</code>.</li>
      </ol>
    </main>
  );
}

function fmtClock(ms: number) {
  const total = Math.ceil(ms / 1000);
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  const mm = String(m).padStart(2, "0");
  const ss = String(s).padStart(2, "0");
  return h ? `${h}:${mm}:${ss}` : `${mm}:${ss}`;
}

function fmtShort(ms: number) {
  const min = Math.max(1, Math.round(ms / 60_000));
  if (min < 60) return `${min} min`;
  const h = Math.floor(min / 60);
  return min % 60 ? `${h}h ${min % 60}m` : `${h}h`;
}

function fmtTime(iso: string) {
  return new Date(iso).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
}
