"use client";

import { useLayoutEffect, useMemo, useRef, useState } from "react";
import * as THREE from "three";
import { RoundedBox } from "@react-three/drei";
import { useFrame, type ThreeEvent } from "@react-three/fiber";
import type { Block } from "@/lib/supabase";
import { P } from "./palette";
import { BUILDINGS, LAKE, PATHS, PLAZA, TRENT, gpsToXZ, insideLake, rng, type BuildingSpec, type Tone } from "./campus";

export type BlockStatus = { washersFree: number; washers: number; dryersFree: number; dryers: number };

const TONE: Record<Tone, string> = {
  white: P.building,
  lilac: P.lilac,
  mint: P.mint,
  peach: P.peach,
  rose: P.rose,
  hall: "#FBF3EA",
};

// The Test room has no GPS: put it on the lawn west of the plaza.
const TEST_SPOT: [number, number] = [-95, 55];

export function laundrySpot(b: Block): [number, number] {
  return b.lat !== null && b.lng !== null ? gpsToXZ(b.lat, b.lng) : TEST_SPOT;
}

/** Where the camera flies to: just outside the building's round window. */
export function doorOf(b: Block) {
  const [x, z] = laundrySpot(b);
  return new THREE.Vector3(x, 3, z + 13);
}

/** Point above the building where its status badge floats. */
export function badgeAnchor(b: Block) {
  const [x, z] = laundrySpot(b);
  return new THREE.Vector3(x, 46, z);
}

export default function CampusScene({
  blocks,
  onSelect,
}: {
  blocks: Block[];
  onSelect: (block: Block, door: THREE.Vector3) => void;
}) {
  return (
    <group>
      <Ground />
      <Lake />
      <Plaza />
      {PATHS.map(([a, c], i) => (
        <Path key={i} a={a} b={c} />
      ))}
      {BUILDINGS.map((s, i) => (
        <Building key={i} spec={s} />
      ))}
      <Trent />
      <Trees />
      {blocks.map((b) => (
        <LaundryBuilding key={b.id} block={b} onSelect={onSelect} />
      ))}
    </group>
  );
}

function Ground() {
  return (
    <group>
      <mesh rotation-x={-Math.PI / 2} position={[0, -0.05, 100]} receiveShadow>
        <circleGeometry args={[900, 64]} />
        <meshStandardMaterial color={P.ground} roughness={1} />
      </mesh>
      {/* soft hills at the edge, like the palm-oil slopes around campus */}
      {[
        [-520, 0, -300, 170],
        [480, 0, -380, 200],
        [600, 0, 380, 180],
        [-560, 0, 520, 210],
        [60, 0, -560, 190],
      ].map(([x, y, z, r], i) => (
        <mesh key={i} position={[x, y - r * 0.55, z]} scale={[1, 0.45, 1]} receiveShadow>
          <sphereGeometry args={[r, 24, 16]} />
          <meshStandardMaterial color={P.groundFar} roughness={1} />
        </mesh>
      ))}
    </group>
  );
}

function Lake() {
  const geom = useMemo(() => {
    const shape = new THREE.Shape(LAKE.map(([x, z]) => new THREE.Vector2(x, -z)));
    return new THREE.ShapeGeometry(shape, 24);
  }, []);
  return (
    <group>
      <mesh geometry={geom} rotation-x={-Math.PI / 2} position-y={0.5}>
        <meshStandardMaterial color={P.water} roughness={0.25} metalness={0.05} />
      </mesh>
      {/* the footbridge across the lake */}
      <mesh position={[(500 - 760) * 0.486 + 30, 0.8, (930 - 615) * 0.486 - 25]} rotation-y={0.62}>
        <boxGeometry args={[4, 0.6, 62]} />
        <meshStandardMaterial color={P.path} />
      </mesh>
    </group>
  );
}

function Plaza() {
  return (
    <group position={[PLAZA.x, 0, PLAZA.z]}>
      <mesh rotation-x={-Math.PI / 2} position-y={0.3} receiveShadow>
        <circleGeometry args={[PLAZA.r, 64]} />
        <meshStandardMaterial color={P.plaza} roughness={1} />
      </mesh>
      <mesh rotation-x={-Math.PI / 2} position-y={0.45}>
        <ringGeometry args={[PLAZA.r - 4, PLAZA.r, 64]} />
        <meshStandardMaterial color={P.path} />
      </mesh>
      {/* fountain */}
      <mesh position-y={0.6} castShadow>
        <cylinderGeometry args={[9, 10, 1.2, 32]} />
        <meshStandardMaterial color={P.building} />
      </mesh>
      <mesh position-y={1.25}>
        <cylinderGeometry args={[8, 8, 0.1, 32]} />
        <meshStandardMaterial color={P.water} />
      </mesh>
      <mesh position-y={3}>
        <cylinderGeometry args={[0.6, 1, 4, 12]} />
        <meshStandardMaterial color={P.building} />
      </mesh>
    </group>
  );
}

function Path({ a, b }: { a: [number, number]; b: [number, number] }) {
  const dx = b[0] - a[0];
  const dz = b[1] - a[1];
  const len = Math.hypot(dx, dz);
  return (
    <mesh position={[(a[0] + b[0]) / 2, 0.2, (a[1] + b[1]) / 2]} rotation={[-Math.PI / 2, 0, -Math.atan2(dz, dx)]} receiveShadow>
      <planeGeometry args={[len, 5]} />
      <meshStandardMaterial color={P.path} roughness={1} />
    </mesh>
  );
}

/** A pastel block with a lighter roof and glass bands for each floor. */
function Building({ spec }: { spec: BuildingSpec }) {
  const floors = Math.max(1, Math.round(spec.h / 4));
  return (
    <group position={[spec.x, 0, spec.z]} rotation-y={((spec.rot ?? 0) * Math.PI) / 180}>
      <RoundedBox args={[spec.w, spec.h, spec.d]} radius={1.2} smoothness={2} position-y={spec.h / 2} castShadow receiveShadow>
        <meshStandardMaterial color={TONE[spec.tone]} roughness={0.9} />
      </RoundedBox>
      <mesh position-y={spec.h + 0.6} castShadow>
        <boxGeometry args={[spec.w - 2, 1.2, spec.d - 2]} />
        <meshStandardMaterial color={P.roof} roughness={0.8} />
      </mesh>
      {Array.from({ length: floors }, (_, i) => (
        <mesh key={i} position-y={2.2 + i * 4}>
          <boxGeometry args={[spec.w + 0.3, 1.3, spec.d + 0.3]} />
          <meshStandardMaterial color={P.glass} roughness={0.4} />
        </mesh>
      ))}
    </group>
  );
}

/** Trent Building: wide white body, a raised centre and the clock tower. */
function Trent() {
  return (
    <group position={[TRENT.x, 0, TRENT.z]} rotation-y={(TRENT.rot * Math.PI) / 180}>
      {/* wings */}
      <RoundedBox args={[84, 12, 30]} radius={1} smoothness={2} position-y={6} castShadow receiveShadow>
        <meshStandardMaterial color="#FFFFFF" roughness={0.85} />
      </RoundedBox>
      {/* raised centre block with columns */}
      <RoundedBox args={[34, 18, 36]} radius={1} smoothness={2} position={[0, 9, 2]} castShadow>
        <meshStandardMaterial color="#FFFFFF" roughness={0.85} />
      </RoundedBox>
      {[-12, -6, 0, 6, 12].map((x) => (
        <mesh key={x} position={[x, 7, 20.2]}>
          <boxGeometry args={[2.2, 14, 1]} />
          <meshStandardMaterial color={P.rose} />
        </mesh>
      ))}
      {[-30, 30].map((x) => (
        <mesh key={x} position={[x, 5, 15.2]}>
          <boxGeometry args={[18, 5, 0.6]} />
          <meshStandardMaterial color={P.glass} />
        </mesh>
      ))}
      {/* clock tower */}
      <mesh position={[0, 26, 0]} castShadow>
        <boxGeometry args={[6, 34, 6]} />
        <meshStandardMaterial color="#FFFFFF" />
      </mesh>
      <mesh position={[0, 39, 3.05]}>
        <circleGeometry args={[2.2, 32]} />
        <meshStandardMaterial color="#FFFFFF" emissive={P.peach} emissiveIntensity={0.25} />
      </mesh>
      <mesh position={[0, 39, 3.1]}>
        <ringGeometry args={[2.0, 2.3, 32]} />
        <meshStandardMaterial color="#B9B3C9" />
      </mesh>
      {/* front steps down towards the lake */}
      {[0, 1, 2, 3].map((i) => (
        <mesh key={i} position={[0, 0.5 + i * 0.6, 26 - i * 1.6]} receiveShadow>
          <boxGeometry args={[30 - i * 3, 1, 3]} />
          <meshStandardMaterial color={P.path} />
        </mesh>
      ))}
    </group>
  );
}

/** Rounded trees on campus and a palm-style forest around it, instanced. */
function Trees() {
  const { campus, forest } = useMemo(() => {
    const r = rng(7);
    const blockers = BUILDINGS.map((s) => ({ x: s.x, z: s.z, r: Math.max(s.w, s.d) / 2 + 8 }));
    blockers.push({ x: TRENT.x, z: TRENT.z, r: 52 });
    const free = (x: number, z: number) =>
      !insideLake(x, z) && Math.hypot(x - PLAZA.x, z - PLAZA.z) > PLAZA.r + 4 && blockers.every((k) => Math.hypot(x - k.x, z - k.z) > k.r);
    const campus: [number, number, number][] = [];
    while (campus.length < 150) {
      const x = -330 + r() * 640;
      const z = -300 + r() * 780;
      if (free(x, z)) campus.push([x, z, 0.7 + r() * 0.6]);
    }
    // a ring of trees around the plaza edge
    for (let i = 0; i < 18; i++) {
      const a = (i / 18) * Math.PI * 2;
      campus.push([Math.cos(a) * (PLAZA.r + 6), Math.sin(a) * (PLAZA.r + 6), 0.8]);
    }
    const forest: [number, number, number][] = [];
    while (forest.length < 900) {
      const a = r() * Math.PI * 2;
      const d = 400 + r() * 420;
      forest.push([Math.cos(a) * d - 10, Math.sin(a) * d + 120, 0.9 + r() * 0.8]);
    }
    return { campus, forest };
  }, []);
  return (
    <group>
      <TreeInstances items={campus} leaf={P.leaf} />
      <TreeInstances items={forest} leaf={P.leafDark} />
    </group>
  );
}

function TreeInstances({ items, leaf }: { items: [number, number, number][]; leaf: string }) {
  const trunks = useRef<THREE.InstancedMesh>(null);
  const crowns = useRef<THREE.InstancedMesh>(null);
  useLayoutEffect(() => {
    const m = new THREE.Matrix4();
    const q = new THREE.Quaternion();
    items.forEach(([x, z, s], i) => {
      m.compose(new THREE.Vector3(x, 3 * s, z), q, new THREE.Vector3(s, s, s));
      trunks.current!.setMatrixAt(i, m);
      m.compose(new THREE.Vector3(x, 8 * s, z), q, new THREE.Vector3(s, s * 0.85, s));
      crowns.current!.setMatrixAt(i, m);
    });
    trunks.current!.instanceMatrix.needsUpdate = true;
    crowns.current!.instanceMatrix.needsUpdate = true;
  }, [items]);
  return (
    <group>
      <instancedMesh ref={trunks} args={[undefined, undefined, items.length]} castShadow>
        <cylinderGeometry args={[0.5, 0.8, 6, 6]} />
        <meshStandardMaterial color={P.trunk} roughness={1} />
      </instancedMesh>
      <instancedMesh ref={crowns} args={[undefined, undefined, items.length]} castShadow>
        <icosahedronGeometry args={[4.2, 0]} />
        <meshStandardMaterial color={leaf} roughness={1} flatShading />
      </instancedMesh>
    </group>
  );
}

/** A laundry building: baby blue, a little taller, with a live badge. Tap to fly in. */
function LaundryBuilding({
  block,
  onSelect,
}: {
  block: Block;
  onSelect: (block: Block, door: THREE.Vector3) => void;
}) {
  const [x, z] = laundrySpot(block);
  const [hover, setHover] = useState(false);
  const glow = useRef<THREE.MeshStandardMaterial>(null);
  const door = useMemo(() => doorOf(block), [block]);
  useFrame(({ clock }) => {
    if (glow.current) glow.current.emissiveIntensity = 0.25 + Math.sin(clock.elapsedTime * 2) * 0.08 + (hover ? 0.25 : 0);
  });
  const select = (e: ThreeEvent<MouseEvent>) => {
    e.stopPropagation();
    onSelect(block, door);
  };
  return (
    <group position={[x, 0, z]}>
      <group
        onClick={select}
        onPointerOver={(e) => {
          e.stopPropagation();
          setHover(true);
          document.body.style.cursor = "pointer";
        }}
        onPointerOut={() => {
          setHover(false);
          document.body.style.cursor = "";
        }}
        scale={hover ? 1.06 : 1}
      >
        {/* floating pin so laundry buildings stand out from far away */}
        <Pin />
        <RoundedBox args={[30, 14, 22]} radius={2} smoothness={3} position-y={7} castShadow receiveShadow>
          <meshStandardMaterial ref={glow} color={P.laundry} emissive={P.laundry} roughness={0.7} />
        </RoundedBox>
        <mesh position-y={14.9} castShadow>
          <boxGeometry args={[27, 1.8, 19]} />
          <meshStandardMaterial color={P.laundryRoof} />
        </mesh>
        {/* round "washing machine" window on the front */}
        <mesh position={[0, 7, 11.05]}>
          <circleGeometry args={[4, 32]} />
          <meshStandardMaterial color="#FFFFFF" emissive={P.running} emissiveIntensity={0.4} />
        </mesh>
        <mesh position={[0, 7, 11.1]}>
          <torusGeometry args={[4, 0.6, 12, 32]} />
          <meshStandardMaterial color={P.laundryRoof} />
        </mesh>
        {/* soft marker ring on the ground */}
        <mesh rotation-x={-Math.PI / 2} position-y={0.6}>
          <ringGeometry args={[20, 23, 48]} />
          <meshStandardMaterial color={P.laundry} transparent opacity={0.8} />
        </mesh>
      </group>
    </group>
  );
}

/** A soft, bobbing map pin with a little washing-machine face. */
function Pin() {
  const g = useRef<THREE.Group>(null);
  useFrame(({ clock }) => {
    if (g.current) {
      g.current.position.y = 32 + Math.sin(clock.elapsedTime * 1.6) * 1.5;
      g.current.rotation.y = clock.elapsedTime * 0.6;
    }
  });
  return (
    <group ref={g}>
      <mesh>
        <sphereGeometry args={[6, 32, 24]} />
        <meshStandardMaterial color={P.laundryRoof} emissive={P.laundry} emissiveIntensity={0.35} roughness={0.5} />
      </mesh>
      <mesh position-y={-7} rotation-x={Math.PI}>
        <coneGeometry args={[4.2, 8, 24]} />
        <meshStandardMaterial color={P.laundryRoof} emissive={P.laundry} emissiveIntensity={0.35} roughness={0.5} />
      </mesh>
      {[1, -1].map((s) => (
        <group key={s} rotation-y={s > 0 ? 0 : Math.PI}>
          <mesh position-z={5.75}>
            <circleGeometry args={[3, 32]} />
            <meshStandardMaterial color="#FFFFFF" />
          </mesh>
          <mesh position-z={5.85}>
            <circleGeometry args={[1.9, 32]} />
            <meshStandardMaterial color={P.running} emissive={P.running} emissiveIntensity={0.4} />
          </mesh>
        </group>
      ))}
    </group>
  );
}
