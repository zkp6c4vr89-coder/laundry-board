"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import * as THREE from "three";
import Link from "next/link";
import { Canvas, useFrame } from "@react-three/fiber";
import { OrbitControls } from "@react-three/drei";
import type { OrbitControls as OrbitControlsImpl } from "three-stdlib";
import type { Block, Machine as MachineRow, Session } from "@/lib/supabase";
import { useLaundry } from "@/lib/useLaundry";
import { AlarmBanner, MachineCard, PushControl, StartSheet } from "@/components/Board";
import { P } from "./palette";
import CampusScene, { badgeAnchor, doorOf, type BlockStatus } from "./CampusScene";
import RoomScene, { labelAnchor, roomSlots } from "./RoomScene";
import { fmtClock, fmtShort } from "@/lib/format";
import CameraRig, { CAMPUS_TARGET, ROOM_TARGET, campusHome, roomHome, type Flight } from "./CameraRig";

type View = "campus" | "room";

function hasWebGL() {
  try {
    const c = document.createElement("canvas");
    return !!(c.getContext("webgl2") || c.getContext("webgl"));
  } catch {
    return false;
  }
}

export default function Experience() {
  const laundry = useLaundry();
  const { blocks, machines, types, pings, mine, now, nextPing, statusOf, start, end, ping, error, setError, push, turnOnPush, live, loading } = laundry;

  const [view, setView] = useState<View>("campus");
  const [flight, setFlight] = useState<Flight>(null);
  const [block, setBlock] = useState<Block | null>(null);
  const [tapped, setTapped] = useState<MachineRow | null>(null);
  const [picking, setPicking] = useState<MachineRow | null>(null);
  const [slow, setSlow] = useState(false);
  const [webgl] = useState(hasWebGL);
  const [reduced] = useState(() => window.matchMedia("(prefers-reduced-motion: reduce)").matches);
  const [rotate, setRotate] = useState(true);
  const fade = useRef<HTMLDivElement>(null);
  const controls = useRef<OrbitControlsImpl>(null);
  const resumeTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  // Building badges are plain HTML moved over the canvas every frame.
  const badges = useRef<Record<string, HTMLButtonElement | null>>({});
  const placeBadge = useCallback((id: string, x: number, y: number, visible: boolean) => {
    const el = badges.current[id];
    if (!el) return;
    el.style.transform = `translate(${x}px, ${y}px) translate(-50%, -100%)`;
    el.style.visibility = visible ? "visible" : "hidden";
  }, []);

  const labels = useRef<Record<string, HTMLButtonElement | null>>({});
  const placeLabel = useCallback((id: string, x: number, y: number, visible: boolean) => {
    const el = labels.current[id];
    if (!el) return;
    el.style.transform = `translate(${x}px, ${y}px) translate(-50%, -100%)`;
    el.style.visibility = visible ? "visible" : "hidden";
  }, []);
  const badgeAnchors = useMemo(() => blocks.map((b) => ({ id: b.id, p: badgeAnchor(b) })), [blocks]);
  const slots = useMemo(() => (block ? roomSlots(block, machines) : []), [block, machines]);
  const labelAnchors = useMemo(() => slots.map(({ m, x }) => ({ id: m.id, p: labelAnchor(x) })), [slots]);

  const setFade = useCallback((v: number) => {
    if (fade.current) fade.current.style.opacity = String(v);
  }, []);

  const statusByBlock = useMemo(() => {
    const out: Record<string, BlockStatus> = {};
    for (const b of blocks) {
      const list = machines.filter((m) => m.block_id === b.id);
      const free = (k: "washer" | "dryer") => list.filter((m) => m.kind === k && statusOf(m).kind === "none").length;
      out[b.id] = {
        washers: list.filter((m) => m.kind === "washer").length,
        dryers: list.filter((m) => m.kind === "dryer").length,
        washersFree: free("washer"),
        dryersFree: free("dryer"),
      };
    }
    return out;
  }, [blocks, machines, statusOf]);

  const roomWidth = useMemo(() => {
    if (!block) return 4;
    const n = machines.filter((m) => m.block_id === block.id).length;
    return (n - 1) * 0.95 + 0.6 + 0.8;
  }, [block, machines]);

  const isMine = useCallback((s: Session) => mine.has(s.id), [mine]);
  const pingCount = useCallback((s: Session) => pings.filter((p) => p.session_id === s.id).length, [pings]);

  function enter(b: Block, door: THREE.Vector3) {
    if (flight) return;
    setBlock(b);
    setFlight({ kind: "in", door });
  }

  function leave() {
    if (flight || !block) return;
    setTapped(null);
    setFlight({ kind: "out", door: doorOf(block) });
  }

  // Esc goes back to the campus.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && !tapped && !picking && view === "room" && leave();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  if (!webgl) {
    return (
      <Fallback>
        This device can&apos;t show 3D graphics. <Link href="/" className="font-semibold underline">Use the 2D board</Link>.
      </Fallback>
    );
  }

  const tappedStatus = tapped ? statusOf(tapped) : null;

  return (
    <div className="fixed inset-0 overflow-hidden text-[#5B5470]" style={{ background: P.sky }}>
      <Canvas
        shadows
        flat
        dpr={[1, 2]}
        camera={{ fov: 50, near: 0.5, far: 6000, position: campusHome(window.innerWidth / window.innerHeight).toArray() }}
        onPointerMissed={() => setTapped(null)}
      >
        <color attach="background" args={[P.sky]} />
        {view === "campus" ? (
          <>
            <fog attach="fog" args={[P.fog, 1500, 4500]} />
            <hemisphereLight args={["#FFFFFF", "#E6F2E4", 1.35]} />
            <directionalLight
              position={[260, 420, 180]}
              intensity={1.25}
              color="#FFF6EA"
              castShadow
              shadow-mapSize={[2048, 2048]}
              shadow-camera-left={-450}
              shadow-camera-right={450}
              shadow-camera-top={450}
              shadow-camera-bottom={-450}
              shadow-camera-far={1400}
              shadow-bias={-0.0004}
            />
            <CampusScene blocks={blocks} onSelect={enter} />
            <Projector anchors={badgeAnchors} place={placeBadge} />
          </>
        ) : (
          block && (
            <>
              <hemisphereLight args={["#FFFFFF", "#F3E8F0", 1.25]} />
              <directionalLight position={[-5, 4, 3]} intensity={1.1} color="#FFF4E6" castShadow shadow-mapSize={[1024, 1024]} />
              <RoomScene
                block={block}
                machines={machines}
                statusOf={statusOf}
                isMine={isMine}
                onMachineTap={(m) => !flight && setTapped(m)}
              />
              <Projector anchors={labelAnchors} place={placeLabel} />
            </>
          )
        )}
        <OrbitControls
          ref={controls}
          makeDefault
          enabled={!flight}
          enablePan={false}
          enableDamping
          autoRotate={view === "campus" && rotate && !flight}
          autoRotateSpeed={0.35}
          target={view === "campus" ? CAMPUS_TARGET.toArray() : ROOM_TARGET.toArray()}
          minDistance={view === "campus" ? 140 : 2.5}
          maxDistance={view === "campus" ? 1800 : 24}
          minPolarAngle={view === "campus" ? 0.25 : 0.6}
          maxPolarAngle={view === "campus" ? 1.25 : 1.52}
          minAzimuthAngle={view === "campus" ? -Infinity : -0.75}
          maxAzimuthAngle={view === "campus" ? Infinity : 0.75}
          onStart={() => {
            setRotate(false);
            if (resumeTimer.current) clearTimeout(resumeTimer.current);
          }}
          onEnd={() => {
            resumeTimer.current = setTimeout(() => setRotate(true), 5000);
          }}
        />
        <CameraRig
          flight={flight}
          roomWidth={roomWidth}
          reduced={reduced}
          setFade={setFade}
          controls={controls}
          onSwap={() => setView(flight?.kind === "in" ? "room" : "campus")}
          onDone={() => {
            if (flight?.kind === "out") setBlock(null);
            setFlight(null);
          }}
        />
        <FpsWatch onSlow={() => setSlow(true)} />
        <RoomFit view={view} flight={flight} roomWidth={roomWidth} controls={controls} />
      </Canvas>

      {/* live status badges over the laundry buildings */}
      {view === "campus" && (
        <div className={`pointer-events-none absolute inset-0 transition-opacity duration-300 ${flight || loading ? "opacity-0" : "opacity-100"}`}>
          {blocks.map((b) => {
            const st = statusByBlock[b.id];
            return (
              <button
                key={b.id}
                ref={(el) => {
                  badges.current[b.id] = el;
                }}
                onClick={() => enter(b, doorOf(b))}
                style={{ visibility: "hidden" }}
                className="pointer-events-auto absolute left-0 top-0 whitespace-nowrap rounded-2xl border border-white/70 bg-white/85 px-2 py-1 text-left sm:px-3 sm:py-1.5 shadow-[0_6px_20px_rgba(150,130,190,0.25)] backdrop-blur transition-[scale] hover:scale-105"
              >
                <span className="block text-[12px] font-semibold text-[#5B5470] sm:text-[13px]">{b.name}</span>
                {st && (
                  <span className="block text-[10px] text-[#8A83A0] sm:hidden">
                    <span className={st.washersFree ? "text-[#3E9C74]" : "text-[#C8865B]"}>W {st.washersFree}/{st.washers}</span>
                    {" · "}
                    <span className={st.dryersFree ? "text-[#3E9C74]" : "text-[#C8865B]"}>D {st.dryersFree}/{st.dryers}</span>
                  </span>
                )}
                {st && (
                  <span className="block text-[11px] text-[#8A83A0] max-sm:hidden">
                    <span className={st.washersFree ? "text-[#3E9C74]" : "text-[#C8865B]"}>{st.washersFree}/{st.washers} washers</span>
                    {" · "}
                    <span className={st.dryersFree ? "text-[#3E9C74]" : "text-[#C8865B]"}>{st.dryersFree}/{st.dryers} dryers</span> free
                  </span>
                )}
              </button>
            );
          })}
        </div>
      )}

      {/* machine labels in the room */}
      {view === "room" && (
        <div className={`pointer-events-none absolute inset-0 transition-opacity duration-300 ${flight ? "opacity-0" : "opacity-100"}`}>
          {slots.map(({ m }) => {
            const st = statusOf(m);
            const s = st.kind === "none" ? null : st.session;
            const yours = !!s && isMine(s);
            const pinged = s ? pingCount(s) : 0;
            return (
              <button
                key={m.id}
                ref={(el) => {
                  labels.current[m.id] = el;
                }}
                onClick={() => !flight && setTapped(m)}
                style={{ visibility: "hidden" }}
                aria-label={`${m.label}: ${st.kind === "running" ? `${fmtClock(st.msLeft)} left` : st.kind === "done" ? "done" : "no timer"}`}
                className="pointer-events-auto absolute left-0 top-0 whitespace-nowrap rounded-xl border border-white/80 bg-white/90 px-1.5 py-0.5 text-center sm:min-w-[84px] sm:px-2.5 sm:py-1 shadow-[0_4px_14px_rgba(150,130,190,0.25)] transition-[scale] hover:scale-105"
              >
                <span className="block text-[10px] font-semibold text-[#5B5470] sm:text-[12px]">
                  <span className="sm:hidden">{m.label.replace("Washer ", "W").replace("Dryer ", "D")}</span>
                  <span className="max-sm:hidden">{m.label}</span>
                  {yours && <span className="ml-1 rounded-full bg-[#EFE4F7] px-1 text-[9px] text-[#8E6BAE] sm:px-1.5 sm:text-[10px]">yours</span>}
                </span>
                {st.kind === "running" && <span className="block font-mono text-[11px] font-semibold tabular-nums text-[#3F8FBF] sm:text-[15px]">{fmtClock(st.msLeft)}</span>}
                {st.kind === "done" && <span className="block text-[10px] font-medium text-[#C8865B] sm:hidden">Done</span>}
                {st.kind === "done" && (
                  <span className="block text-[11px] font-medium text-[#C8865B] max-sm:hidden">
                    Done {fmtShort(st.msSince)} ago{pinged > 0 && <span className="text-[#E07A7A]"> · pinged {pinged}×</span>}
                  </span>
                )}
                {st.kind === "none" && <span className="block text-[9px] text-[#9A93AE] sm:text-[11px]">No timer</span>}
              </button>
            );
          })}
        </div>
      )}

      {/* white flash for the hyperlapse */}
      <div ref={fade} className="pointer-events-none absolute inset-0 bg-white" style={{ opacity: 0 }} />

      {/* top bar */}
      <div className="pointer-events-none absolute inset-x-0 top-0 flex items-start justify-between gap-3 p-4">
        <div className="pointer-events-auto rounded-2xl bg-white/75 px-4 py-2.5 shadow-[0_6px_24px_rgba(150,130,190,0.18)] backdrop-blur">
          <p className="flex items-center gap-2 text-lg font-semibold tracking-tight">
            {view === "room" && block ? block.name : "Laundry board"}
            <span className={`h-2 w-2 rounded-full ${live ? "bg-[#7FCFA6]" : "bg-[#CFC8DC]"}`} title={live ? "Live" : "Syncing"} />
          </p>
          <p className="text-xs text-[#8A83A0]">
            {loading ? "Loading…" : view === "room" ? "Tap a machine to start, ping or collect" : "University of Nottingham Malaysia · tap a laundry building"}
          </p>
        </div>
        <div className="pointer-events-auto flex flex-col items-end gap-2">
          <Link href="/" className="rounded-full bg-white/80 px-3.5 py-1.5 text-sm font-medium shadow-sm backdrop-blur hover:bg-white">
            2D view
          </Link>
          <div className="max-w-[220px] text-right text-sm [&_span]:bg-white/80">
            <PushControl state={push} onEnable={turnOnPush} />
          </div>
        </div>
      </div>

      <div className="absolute inset-x-4 top-24 z-40 mx-auto max-w-lg">
        <AlarmBanner laundry={laundry} />
        {error && !picking && (
          <div role="alert" className="mt-2 flex items-start justify-between gap-3 rounded-2xl bg-[#FFE4E4]/95 px-4 py-3 text-sm text-[#A54B4B] shadow">
            <span>{error}</span>
            <button onClick={() => setError(null)} className="font-medium underline">
              Dismiss
            </button>
          </div>
        )}
      </div>

      {view === "room" && !flight && (
        <button
          onClick={leave}
          className="absolute bottom-6 left-1/2 -translate-x-1/2 rounded-full bg-white/85 px-4 py-2.5 text-sm font-semibold shadow-[0_6px_24px_rgba(150,130,190,0.25)] backdrop-blur hover:bg-white"
        >
          ← Campus
        </button>
      )}

      {slow && view === "campus" && !flight && (
        <div className="absolute inset-x-4 bottom-9 mx-auto max-w-sm rounded-2xl bg-white/90 px-4 py-2 text-center text-sm shadow">
          Running slowly on this device. <Link href="/" className="font-semibold underline">Switch to the 2D board</Link>
        </div>
      )}

      {view === "campus" && !flight && (
        <p className="pointer-events-none absolute bottom-3 right-4 text-[10px] text-[#A59EB8]">Drag to look around · stylised, not to scale</p>
      )}

      {/* tapped machine: the same actions as the 2D board */}
      {tapped && tappedStatus && !picking && (
        <div className="absolute inset-x-4 bottom-20 z-30 mx-auto max-w-xs [&_li]:bg-white/95 [&_li]:shadow-xl">
          <ul>
            <MachineCard
              machine={tapped}
              status={tappedStatus}
              isMine={isMine}
              onStart={() => setPicking(tapped)}
              onEnd={async (s, reason) => {
                await end(s, reason);
                setTapped(null);
              }}
              onPing={(s) => ping(s)}
              pingCount={pingCount}
              pingWaitMs={(s) => Math.max(0, (nextPing[s.id] ?? 0) - now)}
            />
          </ul>
          <button onClick={() => setTapped(null)} className="mt-2 w-full text-center text-xs font-medium text-[#8A83A0] underline">
            Close
          </button>
        </div>
      )}

      {picking && (
        <StartSheet
          machine={picking}
          type={types.find((t) => t.kind === picking.kind)}
          error={error}
          onCancel={() => {
            setPicking(null);
            setError(null);
          }}
          onStart={async (min) => {
            if (await start(picking, min)) {
              setPicking(null);
              setTapped(null);
            }
          }}
        />
      )}
    </div>
  );
}

/** Moves HTML labels to follow 3D points: projects each point to screen pixels every frame. */
function Projector({
  anchors,
  place,
}: {
  anchors: { id: string; p: THREE.Vector3 }[];
  place: (id: string, x: number, y: number, visible: boolean) => void;
}) {
  const v = useMemo(() => new THREE.Vector3(), []);
  useFrame(({ camera, size }) => {
    for (const a of anchors) {
      v.copy(a.p).project(camera);
      const visible = v.z < 1 && Math.abs(v.x) < 1.2 && Math.abs(v.y) < 1.2;
      place(a.id, ((v.x + 1) / 2) * size.width, ((1 - v.y) / 2) * size.height, visible);
    }
  });
  return null;
}

/** Keeps the room framed when the screen is rotated or resized. */
function RoomFit({
  view,
  flight,
  roomWidth,
  controls,
}: {
  view: View;
  flight: Flight;
  roomWidth: number;
  controls: React.RefObject<OrbitControlsImpl | null>;
}) {
  const last = useRef("");
  useFrame(({ camera, size }) => {
    if (view !== "room" || flight) return;
    const key = `${size.width}x${size.height}:${roomWidth}`;
    if (key === last.current) return;
    if (last.current) {
      camera.position.copy(roomHome(size.width / size.height, roomWidth));
      controls.current?.update();
    }
    last.current = key;
  });
  return null;
}

/** Suggest the 2D board if the first few seconds run under ~24 fps. */
function FpsWatch({ onSlow }: { onSlow: () => void }) {
  const s = useRef({ t: 0, frames: 0, done: false });
  useFrame((_, dt) => {
    const r = s.current;
    if (r.done) return;
    r.t += dt;
    r.frames++;
    if (r.t > 5) {
      r.done = true;
      if (r.frames / r.t < 24) onSlow();
    }
  });
  return null;
}

function Fallback({ children }: { children: React.ReactNode }) {
  return (
    <div className="flex min-h-screen items-center justify-center p-6 text-center text-[#5B5470]" style={{ background: P.sky }}>
      <p>{children}</p>
    </div>
  );
}
