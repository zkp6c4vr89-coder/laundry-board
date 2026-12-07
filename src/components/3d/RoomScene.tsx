"use client";

import { useMemo } from "react";
import * as THREE from "three";
import { RoundedBox } from "@react-three/drei";
import type { Block, Machine as MachineRow, Session } from "@/lib/supabase";
import type { Status } from "@/lib/useLaundry";
import { P } from "./palette";
import Machine, { H } from "./Machine";

// A made-up, tidy laundry room. Washers on the left of the back wall, dryers on
// the right; the number of machines comes from the database (2+2 or 4+4).
const GAP = 0.95;
export const ROOM_W = 8;
const ROOM_D = 6;
const ROOM_H = 3;
const BACK_Z = -2.2;

/** Where each machine stands: washers left, dryers right, along the back wall. */
export function roomSlots(block: Block, machines: MachineRow[]) {
  const here = machines.filter((m) => m.block_id === block.id);
  const washers = here.filter((m) => m.kind === "washer");
  const dryers = here.filter((m) => m.kind === "dryer");
  const width = (washers.length + dryers.length - 1) * GAP + 0.6; // 0.6 m between the two groups
  const left = -width / 2;
  return [
    ...washers.map((m, i) => ({ m, x: left + i * GAP })),
    ...dryers.map((m, i) => ({ m, x: left + (washers.length + i) * GAP + 0.6 })),
  ];
}

/** Point above a machine where its label floats. */
export function labelAnchor(x: number) {
  return new THREE.Vector3(x, H + 0.3, BACK_Z + 0.45);
}

export default function RoomScene({
  block,
  machines,
  statusOf,
  isMine,
  onMachineTap,
}: {
  block: Block;
  machines: MachineRow[];
  statusOf: (m: MachineRow) => Status;
  isMine: (s: Session) => boolean;
  onMachineTap: (m: MachineRow) => void;
}) {
  const slots = useMemo(() => roomSlots(block, machines), [block, machines]);

  return (
    <group>
      <Shell />
      <Decor />
      {slots.map(({ m, x }) => {
        const st = statusOf(m);
        const session = st.kind === "none" ? null : st.session;
        return (
          <Machine
            key={m.id}
            machine={m}
            status={st}
            mine={!!session && isMine(session)}
            position={[x, 0, BACK_Z + 0.45]}
            onTap={() => onMachineTap(m)}
          />
        );
      })}
    </group>
  );
}

function useTiles() {
  return useMemo(() => {
    const c = document.createElement("canvas");
    c.width = c.height = 128;
    const g = c.getContext("2d")!;
    for (let y = 0; y < 2; y++)
      for (let x = 0; x < 2; x++) {
        g.fillStyle = (x + y) % 2 ? P.floorB : P.floorA;
        g.fillRect(x * 64, y * 64, 64, 64);
      }
    g.strokeStyle = "#E6DCEB";
    g.lineWidth = 2;
    g.strokeRect(0, 0, 128, 128);
    g.beginPath();
    g.moveTo(64, 0);
    g.lineTo(64, 128);
    g.moveTo(0, 64);
    g.lineTo(128, 64);
    g.stroke();
    const t = new THREE.CanvasTexture(c);
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
    t.repeat.set(ROOM_W / 1.2, ROOM_D / 1.2);
    t.colorSpace = THREE.SRGBColorSpace;
    return t;
  }, []);
}

function Shell() {
  const tiles = useTiles();
  return (
    <group>
      <mesh rotation-x={-Math.PI / 2} position={[0, 0, BACK_Z + ROOM_D / 2]} receiveShadow>
        <planeGeometry args={[ROOM_W, ROOM_D]} />
        <meshStandardMaterial map={tiles} roughness={0.9} />
      </mesh>
      {/* back wall with a mint band */}
      <mesh position={[0, ROOM_H / 2, BACK_Z]} receiveShadow>
        <planeGeometry args={[ROOM_W, ROOM_H]} />
        <meshStandardMaterial color={P.wall} emissive={P.wall} emissiveIntensity={0.35} />
      </mesh>
      <mesh position={[0, 0.6, BACK_Z + 0.01]}>
        <planeGeometry args={[ROOM_W, 1.2]} />
        <meshStandardMaterial color={P.wallAccent} emissive={P.wallAccent} emissiveIntensity={0.3} />
      </mesh>
      {/* side walls */}
      {[-1, 1].map((s) => (
        <mesh key={s} position={[(s * ROOM_W) / 2, ROOM_H / 2, BACK_Z + ROOM_D / 2]} rotation-y={(-s * Math.PI) / 2} receiveShadow>
          <planeGeometry args={[ROOM_D, ROOM_H]} />
          <meshStandardMaterial color={s < 0 ? "#F8F0F6" : P.wall} emissive={s < 0 ? "#F8F0F6" : P.wall} emissiveIntensity={0.3} />
        </mesh>
      ))}
      {/* window on the left wall, with daylight */}
      <group position={[-ROOM_W / 2 + 0.02, 1.8, BACK_Z + 2.2]} rotation-y={Math.PI / 2}>
        <mesh>
          <planeGeometry args={[1.8, 1.1]} />
          <meshStandardMaterial color="#DDF0FB" emissive="#E9F6FF" emissiveIntensity={0.8} />
        </mesh>
        {[
          [0, 0.58, 1.9, 0.07],
          [0, -0.58, 1.9, 0.07],
          [-0.93, 0, 0.07, 1.2],
          [0.93, 0, 0.07, 1.2],
          [0, 0, 0.05, 1.1],
        ].map(([x, y, w, h], i) => (
          <mesh key={i} position={[x, y, 0.01]}>
            <planeGeometry args={[w, h]} />
            <meshStandardMaterial color="#FFFFFF" />
          </mesh>
        ))}
      </group>
      {/* shelf above the machines with bottles */}
      <mesh position={[0, 2.15, BACK_Z + 0.15]} castShadow>
        <boxGeometry args={[ROOM_W - 1.4, 0.05, 0.3]} />
        <meshStandardMaterial color="#F1E6DA" />
      </mesh>
      {[-2.6, -2.3, -1.1, 0.4, 0.7, 1.9, 2.5].map((x, i) => (
        <RoundedBox key={x} args={[0.14, 0.24 + (i % 3) * 0.05, 0.12]} radius={0.03} position={[x, 2.3 + (i % 3) * 0.025, BACK_Z + 0.15]}>
          <meshStandardMaterial color={[P.rose, P.laundry, P.mint, P.peach, P.lilac][i % 5]} />
        </RoundedBox>
      ))}
    </group>
  );
}

function Decor() {
  return (
    <group>
      {/* folding table */}
      <group position={[3.25, 0, 1.6]} rotation-y={Math.PI / 2}>
        <RoundedBox args={[1.5, 0.06, 0.7]} radius={0.02} position-y={0.85} castShadow receiveShadow>
          <meshStandardMaterial color="#F6EEE4" />
        </RoundedBox>
        {[
          [-0.65, -0.28],
          [0.65, -0.28],
          [-0.65, 0.28],
          [0.65, 0.28],
        ].map(([x, z]) => (
          <mesh key={`${x}${z}`} position={[x, 0.42, z]}>
            <cylinderGeometry args={[0.025, 0.025, 0.84, 8]} />
            <meshStandardMaterial color="#D8CDE6" />
          </mesh>
        ))}
        {/* folded towels */}
        {[P.rose, P.laundry, P.mint].map((c, i) => (
          <RoundedBox key={c} args={[0.34, 0.07, 0.26]} radius={0.03} position={[-0.35, 0.92 + i * 0.07, 0]}>
            <meshStandardMaterial color={c} roughness={1} />
          </RoundedBox>
        ))}
      </group>
      {/* laundry basket */}
      <group position={[-2.6, 0, 1.4]}>
        <mesh position-y={0.22} castShadow>
          <cylinderGeometry args={[0.32, 0.26, 0.44, 24, 1, true]} />
          <meshStandardMaterial color="#F3D9C4" side={THREE.DoubleSide} />
        </mesh>
        {[P.lilac, P.laundry, P.rose].map((c, i) => (
          <mesh key={c} position={[(i - 1) * 0.12, 0.42, (i % 2) * 0.08]}>
            <sphereGeometry args={[0.13, 12, 10]} />
            <meshStandardMaterial color={c} roughness={1} />
          </mesh>
        ))}
      </group>
      {/* plant */}
      <group position={[-3.55, 0, 0.3]}>
        <mesh position-y={0.2} castShadow>
          <cylinderGeometry args={[0.18, 0.14, 0.4, 16]} />
          <meshStandardMaterial color={P.peach} />
        </mesh>
        {[0, 1, 2, 3, 4].map((i) => (
          <mesh key={i} position={[Math.cos(i * 1.3) * 0.12, 0.55 + i * 0.07, Math.sin(i * 1.3) * 0.12]}>
            <icosahedronGeometry args={[0.16, 0]} />
            <meshStandardMaterial color={P.leaf} flatShading />
          </mesh>
        ))}
      </group>
      {/* pendant lamps */}
      {[-2, 0, 2].map((x) => (
        <group key={x} position={[x, ROOM_H, 0.3]}>
          <mesh position-y={-0.3}>
            <cylinderGeometry args={[0.005, 0.005, 0.6, 4]} />
            <meshStandardMaterial color="#CFC6DF" />
          </mesh>
          <mesh position-y={-0.65}>
            <coneGeometry args={[0.18, 0.16, 24, 1, true]} />
            <meshStandardMaterial color={P.lilac} side={THREE.DoubleSide} emissive="#FFF4E0" emissiveIntensity={0.3} />
          </mesh>
          <pointLight position-y={-0.75} intensity={1.2} distance={4} color="#FFF1DD" />
        </group>
      ))}
    </group>
  );
}
