"use client";

import { useEffect, useRef } from "react";
import * as THREE from "three";
import { useFrame, useThree } from "@react-three/fiber";
import type { OrbitControls as OrbitControlsImpl } from "three-stdlib";
import { CAMPUS_CENTER } from "./campus";

// "Hyperlapse" flights between the campus and a laundry room.
//
//   in:  campus orbit ──swoop down──▶ building door ─white flash─▶ room doorway ─ease─▶ room view
//   out: room ─step back + flash─▶ building door ──rise up──▶ campus orbit
//
// With prefers-reduced-motion the flights become a quick cross-fade.

export type Flight = { kind: "in" | "out"; door: THREE.Vector3 } | null;

export const CAMPUS_TARGET = new THREE.Vector3(...CAMPUS_CENTER);
const CAMPUS_OFFSET = new THREE.Vector3(-260, 420, 560);
export const CAMPUS_HOME = CAMPUS_TARGET.clone().add(CAMPUS_OFFSET);

/** Campus camera position: further back on narrow (portrait) screens so every building fits. */
export function campusHome(aspect: number) {
  const k = THREE.MathUtils.clamp(1.35 / aspect, 1, 2.1);
  return CAMPUS_TARGET.clone().add(CAMPUS_OFFSET.clone().multiplyScalar(k));
}
export const ROOM_TARGET = new THREE.Vector3(0, 0.85, -1.6);

const BASE_FOV = 50;
const ease = (t: number) => (t < 0.5 ? 4 * t * t * t : 1 - (-2 * t + 2) ** 3 / 2);
const smooth = (a: number, b: number, x: number) => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

/** Where to stand in the room so every machine fits on screen (phones are narrow). */
export function roomHome(aspect: number, roomWidth: number) {
  const hfov = 2 * Math.atan(Math.tan(THREE.MathUtils.degToRad(BASE_FOV / 2)) * aspect);
  const dist = THREE.MathUtils.clamp((roomWidth / 2 + 0.4) / Math.tan(hfov / 2), 4.2, 22);
  // far away (phones) → look down more, like a dollhouse
  const tilt = dist > 9 ? 0.42 : 0.13;
  return new THREE.Vector3(0, 1.3 + dist * tilt, ROOM_TARGET.z + dist * (dist > 9 ? 0.9 : 1));
}

export default function CameraRig({
  flight,
  roomWidth,
  reduced,
  setFade,
  controls,
  onSwap,
  onDone,
}: {
  flight: Flight;
  roomWidth: number;
  reduced: boolean;
  setFade: (opacity: number) => void;
  controls: React.RefObject<OrbitControlsImpl | null>;
  onSwap: () => void; // switch scenes (under the white flash)
  onDone: () => void;
}) {
  const camera = useThree((s) => s.camera);
  const run = useRef<{
    phase: "a" | "b";
    t: number;
    curveA: THREE.CatmullRomCurve3 | null;
    lookFrom: THREE.Vector3;
    lookTo: THREE.Vector3;
    from: THREE.Vector3;
    swapped: boolean;
  } | null>(null);

  // Start a flight.
  useEffect(() => {
    if (!flight) return;
    const from = camera.position.clone();
    const look = controls.current?.target.clone() ?? CAMPUS_TARGET.clone();
    const d = flight.door;
    if (flight.kind === "in") {
      const mid = from.clone().lerp(d, 0.45).setY(Math.max(from.y * 0.55, 110));
      run.current = {
        phase: "a",
        t: 0,
        curveA: new THREE.CatmullRomCurve3([from, mid, new THREE.Vector3(d.x, 28, d.z + 50), new THREE.Vector3(d.x, 4, d.z + 5)]),
        lookFrom: look,
        lookTo: new THREE.Vector3(d.x, 3, d.z - 12),
        from,
        swapped: false,
      };
    } else {
      run.current = { phase: "a", t: 0, curveA: null, lookFrom: look, lookTo: look, from, swapped: false };
    }
  }, [flight, camera, controls]);

  useFrame((state, dt) => {
    const cam = state.camera as THREE.PerspectiveCamera;
    const size = state.size;
    const r = run.current;
    if (!r || !flight) return;
    const d = flight.door;
    const durA = reduced ? 0.25 : flight.kind === "in" ? 1.9 : 0.45;
    const durB = reduced ? 0.3 : flight.kind === "in" ? 0.9 : 1.6;
    r.t += Math.min(dt, 0.1);

    if (r.phase === "a") {
      const e = ease(Math.min(1, r.t / durA));
      if (flight.kind === "in") {
        if (!reduced) {
          cam.position.copy(r.curveA!.getPoint(e));
          cam.lookAt(r.lookFrom.clone().lerp(r.lookTo, Math.min(1, e * 1.3)));
          cam.fov = BASE_FOV + Math.sin(Math.PI * e) * 28 - e * 6; // speed rush
          cam.updateProjectionMatrix();
        }
        setFade(reduced ? e : smooth(0.72, 1, e));
      } else {
        if (!reduced) {
          cam.position.copy(r.from.clone().add(new THREE.Vector3(0, 0.4 * e, 2.5 * e)));
          cam.lookAt(r.lookFrom);
        }
        setFade(e);
      }
      if (r.t >= durA) {
        onSwap();
        r.phase = "b";
        r.t = 0;
        if (flight.kind === "in") {
          const home = roomHome(size.width / size.height, roomWidth);
          r.from = home.clone().add(new THREE.Vector3(0, 0.2, 3.5));
          r.lookFrom = ROOM_TARGET.clone().add(new THREE.Vector3(0, 0.3, 0));
          r.lookTo = ROOM_TARGET.clone();
          r.curveA = new THREE.CatmullRomCurve3([r.from, home]);
        } else {
          r.curveA = new THREE.CatmullRomCurve3([
            new THREE.Vector3(d.x, 4, d.z + 5),
            new THREE.Vector3(d.x, 28, d.z + 50),
            new THREE.Vector3(d.x, 0, d.z).lerp(campusHome(size.width / size.height), 0.55).setY(170),
            campusHome(size.width / size.height),
          ]);
          r.lookFrom = new THREE.Vector3(d.x, 3, d.z - 12);
          r.lookTo = CAMPUS_TARGET.clone();
        }
      }
      return;
    }

    // phase b: settle into the new scene while the flash fades
    const e = ease(Math.min(1, r.t / durB));
    const p = reduced ? 1 : e;
    cam.position.copy(r.curveA!.getPoint(p));
    cam.lookAt(r.lookFrom.clone().lerp(r.lookTo, p));
    cam.fov = BASE_FOV + (flight.kind === "out" && !reduced ? Math.sin(Math.PI * e) * 18 : 0);
    cam.updateProjectionMatrix();
    setFade(1 - smooth(0, flight.kind === "in" ? 0.7 : 0.35, e));
    if (r.t >= durB) {
      setFade(0);
      cam.fov = BASE_FOV;
      cam.updateProjectionMatrix();
      if (controls.current) {
        controls.current.target.copy(r.lookTo);
        controls.current.update();
      }
      run.current = null;
      onDone();
    }
  });

  return null;
}
