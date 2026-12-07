"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { usingSecretKey, type Machine, type Session, type MachineType, type Block } from "@/lib/supabase";
import * as alarm from "@/lib/alarm";
import type { PushState } from "@/lib/push";
import { useLaundry, type Laundry, type Status } from "@/lib/useLaundry";
import { fmtClock, fmtShort, fmtTime } from "@/lib/format";

export default function Board() {
  const laundry = useLaundry();
  const {
    blocks, types, machines, pings, mine, now, loading, live, error, setError,
    currentBlock, blockMachines, chooseBlock, pickNearest,
    statusOf, start, end, ping, nextPing, push, turnOnPush,
  } = laundry;
  const [picking, setPicking] = useState<Machine | null>(null);

  if (!laundry.ready) return <SetupNotice />;

  return (
    <main className="mx-auto w-full max-w-3xl px-4 pb-16 pt-6">
      <header className="mb-5 flex items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">Laundry board</h1>
          <p className="text-sm text-neutral-500">Live machine timers. Everyone sees the same board.</p>
        </div>
        <span
          className={`flex items-center gap-1.5 rounded-full px-2.5 py-1 text-xs ${live ? "bg-emerald-500/10 text-emerald-700 dark:text-emerald-400" : "bg-neutral-500/10 text-neutral-500"}`}
          title={live ? "Updates arrive instantly" : "Refreshing every 5 seconds"}
        >
          <span className={`h-1.5 w-1.5 rounded-full ${live ? "bg-emerald-500" : "bg-neutral-400"}`} />
          {live ? "Live" : "Syncing"}
        </span>
      </header>

      <div className="mb-5 flex flex-wrap items-center gap-2 text-sm">
        <PushControl state={push} onEnable={turnOnPush} />
        <Link href="/3d" className="rounded-full bg-sky-500/10 px-3 py-1.5 font-medium text-sky-700 hover:bg-sky-500/20 dark:text-sky-300">
          ✨ 3D campus
        </Link>
      </div>

      <AlarmBanner laundry={laundry} className="sticky top-2 z-40 mb-5" />

      {!loading && currentBlock && blocks.length > 1 && (
        <div className="mb-4 flex items-center justify-between gap-3">
          <h2 className="text-lg font-semibold">
            {currentBlock.area && <span className="font-normal text-neutral-500">{currentBlock.area} · </span>}
            {currentBlock.name}
          </h2>
          <button onClick={() => { chooseBlock(null); window.scrollTo({ top: 0 }); }} className="rounded-full bg-neutral-500/10 px-3 py-1.5 text-sm font-medium hover:bg-neutral-500/20">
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
          onPick={(id) => { chooseBlock(id); window.scrollTo({ top: 0 }); }}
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
          onStart={async (min) => { if (await start(picking, min)) setPicking(null); }}
        />
      )}
    </main>
  );
}


/** The orange "your laundry is done" bar, with stop / collected / unblock-sound buttons. */
export function AlarmBanner({ laundry, className = "" }: { laundry: Laundry; className?: string }) {
  const { alarmInfo, soundBlocked, setSoundBlocked, stopAlarm, sessions, end } = laundry;
  if (!alarmInfo) return null;
  return (
          <div role="alert" className={`${className} flex flex-wrap items-center justify-between gap-3 rounded-xl bg-amber-500 px-4 py-3 text-neutral-950 shadow-lg`}>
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
  );
}

export function MachineCard({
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

export function StartSheet({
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
  const groups: { area: string | null; items: Block[] }[] = [];
  for (const b of blocks) {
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
      </div>
    </section>
  );
}

export function PushControl({ state, onEnable }: { state: PushState | null; onEnable: () => void }) {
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

