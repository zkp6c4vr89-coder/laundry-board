"use client";

// All live laundry data and actions, shared by the 2D board and the 3D view.

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  supabase,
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

export type Ping = { session_id: string; created_at: string };
export type AlarmInfo = { sessionId: string; title: string; body: string };

// Ring for your own load only if it finished within this window (not hours later on reload).
const RING_WINDOW_MS = 10 * 60 * 1000;
const ALERTED_KEY = "laundry.alerted";

// A finished load older than this is treated as "probably collected".
const STALE_MS = 3 * 60 * 60 * 1000;

export type Status =
  | { kind: "none"; msSinceUsed: number | null }
  | { kind: "running"; session: Session; msLeft: number }
  | { kind: "done"; session: Session; msSince: number };

export function useLaundry() {
  const [blocks, setBlocks] = useState<Block[]>([]);
  const [types, setTypes] = useState<MachineType[]>([]);
  const [machines, setMachines] = useState<Machine[]>([]);
  const [sessions, setSessions] = useState<Session[]>([]);
  const [blockId, setBlockId] = useState<string | null>(null);
  const [skew, setSkew] = useState(0); // server time minus device time, ms
  const [now, setNow] = useState(0); // set after mount; the board shows "Loading" until then
  const [mine, setMine] = useState<Set<string>>(new Set());
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [live, setLive] = useState(false);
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
      .subscribe((status) => setLive(status === "SUBSCRIBED"));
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

  /** Resolves true when the timer started. */
  async function start(machine: Machine, minutes: number): Promise<boolean> {
    if (!supabase) return false;
    setError(null);
    alarm.unlock();
    if (push === "off") void turnOnPush(); // ask while we still have the tap
    let pos;
    try {
      pos = await here(machine.block_id);
    } catch (e) {
      setError((e as Error).message);
      return false;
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
    }
    await loadSessions();
    return !error;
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


  return {
    ready: !!supabase,
    blocks, types, machines, sessions, pings, mine, now, skew, loading, live, error, setError,
    blockId, currentBlock, blockMachines, chooseBlock, pickNearest,
    statusOf, start, end, ping, nextPing,
    alarmInfo, soundBlocked, setSoundBlocked, stopAlarm, push, turnOnPush,
  };
}

export type Laundry = ReturnType<typeof useLaundry>;
