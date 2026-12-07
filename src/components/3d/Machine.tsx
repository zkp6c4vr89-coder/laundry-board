"use client";

import { useRef, useState } from "react";
import * as THREE from "three";
import { RoundedBox } from "@react-three/drei";
import { useFrame, type ThreeEvent } from "@react-three/fiber";
import type { Machine as MachineRow } from "@/lib/supabase";
import type { Status } from "@/lib/useLaundry";
import { P } from "./palette";
import { blobTexture } from "./lowpoly";

// A front-loading washer or dryer built from simple shapes (≈0.8 × 0.95 × 0.75 m).
const W = 0.8;
export const H = 0.95;
const D = 0.75;
const FRONT = D / 2;
const DOOR_Y = 0.42;
const DOOR_R = 0.24;

const CLOTHES = ["#F7B6C8", "#9CCBF2", "#FFE08F", "#C3AEF0", "#A8E0C4"];

export default function Machine({
  machine,
  status,
  mine,
  position,
  onTap,
}: {
  machine: MachineRow;
  status: Status;
  mine: boolean;
  position: [number, number, number];
  onTap: () => void;
}) {
  const drum = useRef<THREE.Group>(null);
  const door = useRef<THREE.Group>(null);
  const glow = useRef<THREE.MeshBasicMaterial>(null);
  const strip = useRef<THREE.MeshBasicMaterial>(null);
  const [hover, setHover] = useState(false);
  const isDryer = machine.kind === "dryer";
  const running = status.kind === "running";
  const done = status.kind === "done";
  const stateColor = running ? P.running : done ? P.done : P.idle;

  // 0..1 progress of the cycle, for the bar on the display.
  let progress = 0;
  if (status.kind === "running") {
    const total = Date.parse(status.session.ends_at) - Date.parse(status.session.started_at);
    progress = total > 0 ? Math.min(1, Math.max(0, 1 - status.msLeft / total)) : 0;
  } else if (done) progress = 1;

  useFrame(({ clock }, dt) => {
    const t = clock.elapsedTime;
    if (drum.current && running) drum.current.rotation.z -= Math.min(dt, 0.1) * (isDryer ? 3 : 5);
    // the door swings open when the load is done, closed otherwise
    if (door.current) {
      const target = done ? -1.15 : 0;
      door.current.rotation.y += (target - door.current.rotation.y) * Math.min(1, dt * 4);
    }
    // running: steady soft glow; done: amber blink; idle: off
    if (glow.current) glow.current.opacity = running ? 0.35 + Math.sin(t * 3) * 0.08 : done ? 0.25 + Math.max(0, Math.sin(t * 5)) * 0.35 : 0;
    if (strip.current) strip.current.opacity = running ? 1 : done ? 0.45 + Math.max(0, Math.sin(t * 5)) * 0.55 : 0.6;
  });

  const tap = (e: ThreeEvent<MouseEvent>) => {
    e.stopPropagation();
    onTap();
  };

  return (
    <group position={position}>
      {/* soft contact shadow */}
      <mesh rotation-x={-Math.PI / 2} position={[0, 0.004, 0.02]} renderOrder={1}>
        <planeGeometry args={[W * 1.35, D * 1.35]} />
        <meshBasicMaterial map={blobTexture()} color="#3A3550" transparent opacity={0.32} depthWrite={false} />
      </mesh>

      <group
        onClick={tap}
        onPointerOver={(e) => {
          e.stopPropagation();
          setHover(true);
          document.body.style.cursor = "pointer";
        }}
        onPointerOut={() => {
          setHover(false);
          document.body.style.cursor = "";
        }}
        position-y={hover ? 0.02 : 0}
      >
        {/* body */}
        <RoundedBox args={[W, H, D]} radius={0.05} smoothness={2} position-y={H / 2}>
          <meshLambertMaterial color={isDryer ? P.dryer : P.washer} />
        </RoundedBox>
        {/* recessed base kick plate */}
        <mesh position={[0, 0.05, FRONT - 0.01]}>
          <boxGeometry args={[W - 0.1, 0.08, 0.03]} />
          <meshLambertMaterial color={P.chrome} />
        </mesh>

        {/* control panel */}
        <mesh position={[0, H - 0.1, FRONT + 0.005]}>
          <boxGeometry args={[W - 0.06, 0.15, 0.02]} />
          <meshLambertMaterial color={isDryer ? P.panelDryer : P.panel} />
        </mesh>
        {/* status strip along the top front edge: blue running, amber done, grey idle */}
        <mesh position={[0, H - 0.015, FRONT + 0.012]}>
          <boxGeometry args={[W - 0.12, 0.018, 0.01]} />
          <meshBasicMaterial ref={strip} color={stateColor} transparent />
        </mesh>
        {/* programme dial */}
        <group position={[-0.25, H - 0.1, FRONT + 0.02]}>
          <mesh rotation-x={Math.PI / 2}>
            <cylinderGeometry args={[0.048, 0.052, 0.03, 20]} />
            <meshLambertMaterial color={P.chrome} />
          </mesh>
          <mesh position={[0, 0.026, 0.017]}>
            <boxGeometry args={[0.008, 0.026, 0.004]} />
            <meshBasicMaterial color="#5B5470" />
          </mesh>
        </group>
        {/* display with progress bar */}
        <mesh position={[0.06, H - 0.095, FRONT + 0.017]}>
          <planeGeometry args={[0.24, 0.085]} />
          <meshBasicMaterial color="#2A3247" />
        </mesh>
        <mesh position={[0.06, H - 0.085, FRONT + 0.018]}>
          <planeGeometry args={[0.16, 0.022]} />
          <meshBasicMaterial color={running || done ? stateColor : "#4A5470"} />
        </mesh>
        <mesh position={[0.06 - 0.1 + (0.2 * progress) / 2, H - 0.122, FRONT + 0.019]} scale-x={Math.max(progress, 0.001)}>
          <planeGeometry args={[0.2, 0.012]} />
          <meshBasicMaterial color={stateColor} />
        </mesh>
        {/* two small buttons */}
        {[0.25, 0.31].map((x) => (
          <mesh key={x} position={[x, H - 0.1, FRONT + 0.02]} rotation-x={Math.PI / 2}>
            <cylinderGeometry args={[0.016, 0.016, 0.015, 10]} />
            <meshLambertMaterial color={P.chrome} />
          </mesh>
        ))}
        {/* detergent drawer (washers) / lint filter slot (dryers) */}
        <mesh position={[-0.2, H - 0.225, FRONT + 0.006]}>
          <boxGeometry args={[0.28, 0.07, 0.015]} />
          <meshLambertMaterial color={isDryer ? P.panelDryer : P.panel} />
        </mesh>
        <mesh position={[-0.2, H - 0.225, FRONT + 0.015]}>
          <boxGeometry args={[0.1, 0.014, 0.006]} />
          <meshLambertMaterial color={P.chrome} />
        </mesh>

        {/* drum behind the door, with clothes */}
        <group position={[0, DOOR_Y, FRONT - 0.05]}>
          <mesh rotation-x={Math.PI / 2}>
            <cylinderGeometry args={[DOOR_R - 0.01, DOOR_R - 0.01, 0.06, 24, 1, true]} />
            <meshLambertMaterial color="#8E97AA" side={THREE.DoubleSide} />
          </mesh>
          <mesh position-z={-0.03}>
            <circleGeometry args={[DOOR_R - 0.01, 24]} />
            <meshLambertMaterial color="#6E788D" />
          </mesh>
          <group ref={drum}>
            {(running || done) &&
              CLOTHES.map((c, i) => {
                const a = (i / CLOTHES.length) * Math.PI * 2;
                return (
                  <mesh key={c} position={[Math.cos(a) * 0.12, Math.sin(a) * 0.12 - (done ? 0.07 : 0), 0]}>
                    <icosahedronGeometry args={[0.07, 0]} />
                    <meshLambertMaterial color={c} flatShading />
                  </mesh>
                );
              })}
          </group>
          {/* state glow inside the drum */}
          <mesh position-z={0.025}>
            <circleGeometry args={[DOOR_R - 0.01, 24]} />
            <meshBasicMaterial ref={glow} color={stateColor} transparent opacity={0} depthWrite={false} />
          </mesh>
        </group>

        {/* door: hinged on the left so it can swing open when done */}
        <group position={[-DOOR_R - 0.02, DOOR_Y, FRONT + 0.02]}>
          <group ref={door}>
            <group position-x={DOOR_R + 0.02}>
              <mesh>
                <torusGeometry args={[DOOR_R, 0.04, 8, 32]} />
                <meshLambertMaterial color={mine ? P.mine : P.chrome} />
              </mesh>
              <mesh position-z={0.005}>
                <circleGeometry args={[DOOR_R - 0.015, 28]} />
                <meshPhongMaterial color={P.doorGlass} transparent opacity={0.55} shininess={90} specular="#FFFFFF" depthWrite={false} />
              </mesh>
              {/* highlight on the glass */}
              <mesh position={[-0.07, 0.08, 0.01]} rotation-z={0.7}>
                <planeGeometry args={[0.03, 0.14]} />
                <meshBasicMaterial color="#FFFFFF" transparent opacity={0.35} depthWrite={false} />
              </mesh>
              {/* handle */}
              <mesh position={[DOOR_R + 0.02, 0, 0.02]}>
                <boxGeometry args={[0.03, 0.1, 0.03]} />
                <meshLambertMaterial color={P.chrome} />
              </mesh>
            </group>
          </group>
        </group>

        {/* feet */}
        {[-0.3, 0.3].map((x) => (
          <mesh key={x} position={[x, 0.015, FRONT - 0.08]}>
            <boxGeometry args={[0.08, 0.03, 0.08]} />
            <meshLambertMaterial color={P.chrome} />
          </mesh>
        ))}
      </group>

      {/* "yours" ring on the floor */}
      {mine && (
        <mesh rotation-x={-Math.PI / 2} position={[0, 0.006, 0.05]}>
          <ringGeometry args={[0.5, 0.56, 40]} />
          <meshBasicMaterial color={P.mine} />
        </mesh>
      )}
    </group>
  );
}
