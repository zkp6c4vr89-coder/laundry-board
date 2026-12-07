"use client";

import { useMemo } from "react";
import * as THREE from "three";
import type { Block, Machine as MachineRow, Session } from "@/lib/supabase";
import type { Status } from "@/lib/useLaundry";
import { P } from "./palette";
import Machine, { H } from "./Machine";
import ShadowPlanes from "./ShadowPlanes";
import { Kit, type Shadow } from "./lowpoly";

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
    g.fillStyle = P.grout;
    g.fillRect(0, 0, 128, 128);
    for (let y = 0; y < 2; y++)
      for (let x = 0; x < 2; x++) {
        g.fillStyle = (x + y) % 2 ? P.floorB : P.floorA;
        g.fillRect(x * 64 + 2, y * 64 + 2, 60, 60);
      }
    const t = new THREE.CanvasTexture(c);
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
    t.repeat.set(ROOM_W / 1.2, ROOM_D / 1.2);
    t.colorSpace = THREE.SRGBColorSpace;
    t.anisotropy = 4;
    return t;
  }, []);
}

const LEFT = -ROOM_W / 2;
const RIGHT = ROOM_W / 2;
const MID_Z = BACK_Z + ROOM_D / 2;

function Shell() {
  const tiles = useTiles();
  return (
    <group>
      <mesh rotation-x={-Math.PI / 2} position={[0, 0, MID_Z]}>
        <planeGeometry args={[ROOM_W, ROOM_D]} />
        <meshLambertMaterial map={tiles} />
      </mesh>
      {/* back wall with a mint band and a white trim line */}
      <mesh position={[0, ROOM_H / 2, BACK_Z]}>
        <planeGeometry args={[ROOM_W, ROOM_H]} />
        <meshBasicMaterial color={P.wall} />
      </mesh>
      <mesh position={[0, 0.65, BACK_Z + 0.005]}>
        <planeGeometry args={[ROOM_W, 1.3]} />
        <meshBasicMaterial color={P.wallAccent} />
      </mesh>
      <mesh position={[0, 1.31, BACK_Z + 0.008]}>
        <planeGeometry args={[ROOM_W, 0.04]} />
        <meshBasicMaterial color="#FFFFFF" />
      </mesh>
      {/* side walls: slightly darker so the corners read */}
      {[-1, 1].map((s) => (
        <mesh key={s} position={[(s * ROOM_W) / 2, ROOM_H / 2, MID_Z]} rotation-y={(-s * Math.PI) / 2}>
          <planeGeometry args={[ROOM_D, ROOM_H]} />
          <meshBasicMaterial color={P.wallSide} />
        </mesh>
      ))}
      {/* skirting boards */}
      <mesh position={[0, 0.05, BACK_Z + 0.015]}>
        <boxGeometry args={[ROOM_W, 0.1, 0.03]} />
        <meshLambertMaterial color={P.skirting} />
      </mesh>
      {[-1, 1].map((s) => (
        <mesh key={s} position={[(s * ROOM_W) / 2 - s * 0.015, 0.05, MID_Z]}>
          <boxGeometry args={[0.03, 0.1, ROOM_D]} />
          <meshLambertMaterial color={P.skirting} />
        </mesh>
      ))}
      {/* window on the left wall, with daylight */}
      <group position={[LEFT + 0.02, 1.8, BACK_Z + 2.2]} rotation-y={Math.PI / 2}>
        <mesh>
          <planeGeometry args={[1.8, 1.1]} />
          <meshBasicMaterial color="#D7EEFB" />
        </mesh>
        <mesh position={[0.3, -0.2, 0.002]}>
          <planeGeometry args={[1.0, 0.35]} />
          <meshBasicMaterial color="#BFE3C0" />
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
            <meshBasicMaterial color="#FFFFFF" />
          </mesh>
        ))}
        <mesh position={[0, -0.64, 0.06]}>
          <boxGeometry args={[2, 0.05, 0.14]} />
          <meshLambertMaterial color="#FFFFFF" />
        </mesh>
      </group>
      {/* a little sign on the right wall */}
      <group position={[RIGHT - 0.02, 1.9, BACK_Z + 1.6]} rotation-y={-Math.PI / 2}>
        <mesh>
          <planeGeometry args={[0.9, 0.5]} />
          <meshBasicMaterial color="#FFFFFF" />
        </mesh>
        <mesh position-z={0.002}>
          <planeGeometry args={[0.8, 0.08]} />
          <meshBasicMaterial color={P.running} />
        </mesh>
        {[-0.12, -0.04].map((y) => (
          <mesh key={y} position={[-0.1, y, 0.002]}>
            <planeGeometry args={[0.55, 0.03]} />
            <meshBasicMaterial color={P.wallSide} />
          </mesh>
        ))}
      </group>
    </group>
  );
}

/** Static props merged into one mesh: shelf with bottles and boxes, A-frame table with towels, basket, plant pot. */
function useProps() {
  return useMemo(() => {
    const k = new Kit();
    // shelf above the machines
    k.at(0, 0, BACK_Z);
    k.box(ROOM_W - 1.4, 0.05, 0.32, 0, 2.15, 0.17, "#E9DCCB");
    for (const x of [-(ROOM_W - 1.6) / 2, 0, (ROOM_W - 1.6) / 2]) k.box(0.04, 0.16, 0.24, x, 2.06, 0.13, P.skirting);
    // bottles with caps and labels
    const bottles: [number, string, number][] = [
      [-2.7, P.rose, 0.26],
      [-2.45, P.laundry, 0.3],
      [-1.2, P.mint, 0.24],
      [0.35, P.peach, 0.3],
      [0.62, P.lilac, 0.26],
      [2.0, P.laundry, 0.24],
      [2.55, P.rose, 0.3],
    ];
    for (const [x, c, h] of bottles) {
      k.box(0.14, h, 0.11, x, 2.175 + h / 2, 0.17, c);
      k.box(0.145, h * 0.4, 0.004, x, 2.175 + h * 0.45, 0.227, "#FFFFFF");
      k.cyl(0.03, 0.05, x, 2.2 + h, 0.17, "#FFFFFF");
    }
    // detergent boxes
    k.box(0.32, 0.22, 0.2, -0.5, 2.285, 0.17, "#FFD9A8");
    k.box(0.32, 0.05, 0.004, -0.5, 2.31, 0.272, P.running);
    k.box(0.26, 0.18, 0.18, 1.3, 2.265, 0.17, "#CDEBDD");
    k.box(0.26, 0.04, 0.004, 1.3, 2.29, 0.262, P.done);

    // A-frame folding table with folded towels
    k.at(3.15, 0, 1.6, Math.PI / 2);
    k.box(1.5, 0.05, 0.72, 0, 0.86, 0, "#F6EEE4");
    k.box(1.4, 0.04, 0.04, 0, 0.82, 0.32, P.chrome);
    k.box(1.4, 0.04, 0.04, 0, 0.82, -0.32, P.chrome);
    for (const x of [-0.6, 0.6]) {
      k.add(new THREE.BoxGeometry(0.04, 0.88, 0.04), P.chrome, [x, 0.42, 0.16], [1, 1, 1]);
      k.add(new THREE.BoxGeometry(0.04, 0.88, 0.04), P.chrome, [x, 0.42, -0.16], [1, 1, 1]);
      k.box(0.04, 0.04, 0.5, x, 0.3, 0, P.chrome);
    }
    [P.rose, P.laundry, P.mint].forEach((c, i) => {
      k.box(0.36, 0.07, 0.28, -0.35, 0.92 + i * 0.07, 0, c);
      k.box(0.362, 0.012, 0.282, -0.35, 0.94 + i * 0.07, 0, "#FFFFFF");
    });
    k.box(0.4, 0.2, 0.3, 0.35, 0.985, 0, "#F3D9C4");

    // laundry basket with bands and handles
    k.at(-2.6, 0, 1.4);
    k.cyl(0.3, 0.44, 0, 0.22, 0, "#F3D9C4");
    for (const y of [0.1, 0.22, 0.34]) k.cyl(0.305, 0.03, 0, y, 0, "#E5C3A8");
    k.cyl(0.315, 0.04, 0, 0.44, 0, "#FFFFFF");
    k.box(0.04, 0.06, 0.14, -0.32, 0.38, 0, "#FFFFFF");
    k.box(0.04, 0.06, 0.14, 0.32, 0.38, 0, "#FFFFFF");

    // plant pot
    k.at(-3.55, 0, 0.3);
    k.cyl(0.18, 0.36, 0, 0.18, 0, P.peach);
    k.cyl(0.19, 0.05, 0, 0.36, 0, "#FFFFFF");
    return k.build();
  }, []);
}

const SHADOWS: Shadow[] = [
  [3.15, 1.6, 1.0, 1.8, 0],
  [-2.6, 1.4, 0.8, 0.8, 0],
  [-3.55, 0.3, 0.55, 0.55, 0],
];

function Decor() {
  const props = useProps();
  return (
    <group>
      <ShadowPlanes items={SHADOWS} y={0.004} opacity={0.3} />
      <mesh geometry={props}>
        <meshLambertMaterial vertexColors flatShading />
      </mesh>
      {/* clothes in the basket */}
      {[P.lilac, P.laundry, P.rose].map((c, i) => (
        <mesh key={c} position={[-2.6 + (i - 1) * 0.12, 0.44, 1.4 + (i % 2) * 0.08]}>
          <icosahedronGeometry args={[0.13, 0]} />
          <meshLambertMaterial color={c} flatShading />
        </mesh>
      ))}
      {/* plant leaves */}
      {[0, 1, 2, 3, 4].map((i) => (
        <mesh key={i} position={[-3.55 + Math.cos(i * 1.3) * 0.12, 0.52 + i * 0.07, 0.3 + Math.sin(i * 1.3) * 0.12]}>
          <icosahedronGeometry args={[0.16, 0]} />
          <meshLambertMaterial color={P.leaves[i % P.leaves.length]} flatShading />
        </mesh>
      ))}
      {/* pendant lamps: glowing shades, no real lights (cheap on phones) */}
      {[-2, 0, 2].map((x) => (
        <group key={x} position={[x, ROOM_H, 0.3]}>
          <mesh position-y={-0.3}>
            <cylinderGeometry args={[0.006, 0.006, 0.6, 4]} />
            <meshBasicMaterial color="#B9B3C9" />
          </mesh>
          <mesh position-y={-0.65}>
            <coneGeometry args={[0.2, 0.18, 16, 1, true]} />
            <meshLambertMaterial color={P.lilac} side={THREE.DoubleSide} />
          </mesh>
          <mesh position-y={-0.73} rotation-x={Math.PI / 2}>
            <circleGeometry args={[0.17, 16]} />
            <meshBasicMaterial color="#FFF6E2" side={THREE.DoubleSide} />
          </mesh>
          <mesh position-y={-0.74} rotation-x={Math.PI / 2}>
            <circleGeometry args={[0.09, 12]} />
            <meshBasicMaterial color="#FFFFFF" />
          </mesh>
        </group>
      ))}
    </group>
  );
}
