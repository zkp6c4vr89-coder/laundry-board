"use client";

import { useRef, useState } from "react";
import * as THREE from "three";
import { RoundedBox } from "@react-three/drei";
import { useFrame, type ThreeEvent } from "@react-three/fiber";
import type { Machine as MachineRow } from "@/lib/supabase";
import type { Status } from "@/lib/useLaundry";
import { P } from "./palette";

// A front-loading washer or dryer built from simple shapes (≈0.8 × 0.95 × 0.75 m).
const W = 0.8;
export const H = 0.95;
const D = 0.75;

const CLOTHES = ["#F7B6C8", "#B5D8F7", "#FFE3A3", "#C9B7F2"];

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
  const glass = useRef<THREE.MeshStandardMaterial>(null);
  const light = useRef<THREE.MeshStandardMaterial>(null);
  const [hover, setHover] = useState(false);
  const isDryer = machine.kind === "dryer";
  const running = status.kind === "running";
  const done = status.kind === "done";

  useFrame(({ clock }, dt) => {
    const t = clock.elapsedTime;
    if (drum.current && running) drum.current.rotation.z -= dt * (isDryer ? 3 : 5);
    if (glass.current) glass.current.emissiveIntensity = running ? 0.55 + Math.sin(t * 3) * 0.1 : done ? 0.35 + Math.sin(t * 4) * 0.25 : 0.05;
    if (light.current) light.current.emissiveIntensity = done ? 0.6 + Math.sin(t * 5) * 0.4 : running ? 0.8 : 0.1;
  });

  const stateColor = running ? P.running : done ? P.done : P.idle;
  const tap = (e: ThreeEvent<MouseEvent>) => {
    e.stopPropagation();
    onTap();
  };

  return (
    <group position={position}>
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
        <RoundedBox args={[W, H, D]} radius={0.07} smoothness={4} position-y={H / 2} castShadow receiveShadow>
          <meshStandardMaterial color={isDryer ? P.dryer : P.washer} roughness={0.55} />
        </RoundedBox>
        {/* control panel strip */}
        <mesh position={[0, H - 0.1, D / 2 + 0.001]}>
          <planeGeometry args={[W - 0.08, 0.13]} />
          <meshStandardMaterial color={isDryer ? "#F6E6D8" : "#ECE7F6"} />
        </mesh>
        {/* status light + tiny screen */}
        <mesh position={[0.25, H - 0.1, D / 2 + 0.004]}>
          <circleGeometry args={[0.025, 16]} />
          <meshStandardMaterial ref={light} color={stateColor} emissive={stateColor} />
        </mesh>
        <mesh position={[0.08, H - 0.1, D / 2 + 0.004]}>
          <planeGeometry args={[0.18, 0.06]} />
          <meshStandardMaterial color="#DDEFF7" emissive={running ? P.running : "#000000"} emissiveIntensity={0.4} />
        </mesh>
        {[-0.28, -0.2].map((x) => (
          <mesh key={x} position={[x, H - 0.1, D / 2 + 0.01]} rotation-x={Math.PI / 2}>
            <cylinderGeometry args={[0.025, 0.025, 0.02, 16]} />
            <meshStandardMaterial color="#C9C2DA" />
          </mesh>
        ))}
        {/* detergent drawer (washers only) */}
        {!isDryer && (
          <mesh position={[-0.22, H - 0.22, D / 2 + 0.003]}>
            <planeGeometry args={[0.26, 0.07]} />
            <meshStandardMaterial color="#E4DEF0" />
          </mesh>
        )}
        {/* door: ring + glass + drum with clothes */}
        <group position={[0, 0.42, D / 2 + 0.01]}>
          <mesh>
            <torusGeometry args={[0.24, 0.035, 16, 48]} />
            <meshStandardMaterial color={mine ? P.mine : "#D8D2E6"} roughness={0.3} metalness={0.2} />
          </mesh>
          <mesh position-z={-0.005}>
            <circleGeometry args={[0.235, 40]} />
            <meshStandardMaterial ref={glass} color="#E8F4FB" emissive={stateColor} transparent opacity={0.55} roughness={0.1} />
          </mesh>
          <group ref={drum} position-z={-0.06}>
            <mesh rotation-x={Math.PI / 2}>
              <cylinderGeometry args={[0.22, 0.22, 0.04, 32, 1, true]} />
              <meshStandardMaterial color="#CFC9DC" side={THREE.DoubleSide} />
            </mesh>
            {(running || done) &&
              CLOTHES.map((c, i) => {
                const a = (i / CLOTHES.length) * Math.PI * 2;
                return (
                  <mesh key={c} position={[Math.cos(a) * 0.12, Math.sin(a) * 0.12 - (done ? 0.06 : 0), 0]}>
                    <sphereGeometry args={[0.065, 12, 10]} />
                    <meshStandardMaterial color={c} roughness={1} />
                  </mesh>
                );
              })}
          </group>
        </group>
        {/* feet */}
        {[-0.3, 0.3].map((x) => (
          <mesh key={x} position={[x, 0.015, D / 2 - 0.08]}>
            <boxGeometry args={[0.08, 0.03, 0.08]} />
            <meshStandardMaterial color="#C9C2DA" />
          </mesh>
        ))}
      </group>

      {/* "yours" ring on the floor */}
      {mine && (
        <mesh rotation-x={-Math.PI / 2} position={[0, 0.005, 0.05]}>
          <ringGeometry args={[0.5, 0.56, 48]} />
          <meshStandardMaterial color={P.mine} emissive={P.mine} emissiveIntensity={0.5} />
        </mesh>
      )}

    </group>
  );
}
