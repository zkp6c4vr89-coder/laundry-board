"use client";

import { useLayoutEffect, useMemo, useRef, useState } from "react";
import * as THREE from "three";
import { useFrame, type ThreeEvent } from "@react-three/fiber";
import type { Block } from "@/lib/supabase";
import { P } from "./palette";
import { BUILDINGS, LAKE, PATHS, PLAZA, TRENT, gpsToXZ, insideLake, rng, type BuildingSpec, type Tone } from "./campus";
import { Kit, type Shadow } from "./lowpoly";
import ShadowPlanes from "./ShadowPlanes";

export type BlockStatus = { washersFree: number; washers: number; dryersFree: number; dryers: number };

const TONE: Record<Tone, string> = {
  white: P.building,
  lilac: P.lilac,
  mint: P.mint,
  peach: P.peach,
  rose: P.rose,
  hall: P.hall,
};

const DEG = Math.PI / 180;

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

export default function CampusScene({ blocks, onSelect }: { blocks: Block[]; onSelect: (block: Block, door: THREE.Vector3) => void }) {
  const city = useMemo(() => buildCity(), []);
  const trees = useMemo(() => plantTrees(), []);
  const shadows = useMemo<Shadow[]>(
    () => [
      ...BUILDINGS.map((s): Shadow => [s.x, s.z, s.w + 12, s.d + 12, (s.rot ?? 0) * DEG]),
      [TRENT.x, TRENT.z, 104, 54, TRENT.rot * DEG],
      ...trees.map(([x, z, s]): Shadow => [x + 1.5, z + 1.5, 11 * s, 11 * s, 0]),
      ...blocks.map((b): Shadow => {
        const [x, z] = laundrySpot(b);
        return [x, z, 44, 34, 0];
      }),
    ],
    [trees, blocks],
  );
  return (
    <group>
      <Ground />
      <Lake />
      {/* buildings, Trent, paths, plaza and dock: one merged mesh */}
      <mesh geometry={city}>
        <meshLambertMaterial vertexColors flatShading />
      </mesh>
      <ShadowPlanes items={shadows} y={0.35} opacity={0.22} />
      <Trees items={trees} />
      {blocks.map((b) => (
        <LaundryBuilding key={b.id} block={b} onSelect={onSelect} />
      ))}
    </group>
  );
}

function Ground() {
  return (
    <group>
      <mesh rotation-x={-Math.PI / 2} position={[0, -0.05, 100]}>
        <circleGeometry args={[1000, 64]} />
        <meshLambertMaterial color={P.ground} />
      </mesh>
      {[
        [-560, -300, 190],
        [500, -400, 220],
        [640, 420, 200],
        [-600, 560, 230],
        [60, -600, 210],
      ].map(([x, z, r], i) => (
        <mesh key={i} position={[x, -r * 0.6, z]} scale={[1, 0.45, 1]}>
          <icosahedronGeometry args={[r, 2]} />
          <meshLambertMaterial color={P.groundFar} flatShading />
        </mesh>
      ))}
    </group>
  );
}

function Lake() {
  const { water, rim } = useMemo(() => {
    const cx = LAKE.reduce((a, p) => a + p[0], 0) / LAKE.length;
    const cz = LAKE.reduce((a, p) => a + p[1], 0) / LAKE.length;
    const shape = (k: number) =>
      new THREE.ShapeGeometry(new THREE.Shape(LAKE.map(([x, z]) => new THREE.Vector2(cx + (x - cx) * k, -(cz + (z - cz) * k)))), 24);
    return { water: shape(1), rim: shape(1.06) };
  }, []);
  return (
    <group>
      <mesh geometry={rim} rotation-x={-Math.PI / 2} position-y={0.42}>
        <meshLambertMaterial color={P.waterRim} />
      </mesh>
      <mesh geometry={water} rotation-x={-Math.PI / 2} position-y={0.5}>
        <meshPhongMaterial color={P.water} shininess={60} specular="#FFFFFF" />
      </mesh>
    </group>
  );
}

/** One building: plinth, body, window strips, roof ledge, roof, rooftop unit, entrance canopy. */
function addBuilding(k: Kit, s: BuildingSpec, i: number) {
  const { w, d, h } = s;
  const wall = TONE[s.tone];
  k.at(s.x, 0, s.z, (s.rot ?? 0) * DEG);
  k.box(w + 1.6, 1, d + 1.6, 0, 0.5, 0, P.base);
  k.box(w, h, d, 0, h / 2 + 0.5, 0, wall);
  const floors = Math.max(1, Math.floor((h - 1) / 4));
  for (let f = 0; f < floors; f++) {
    const y = 3 + f * 4;
    k.box(w * 0.86, 1.5, 0.4, 0, y, d / 2 + 0.05, P.glass);
    k.box(w * 0.86, 1.5, 0.4, 0, y, -d / 2 - 0.05, P.glass);
    if (d > 18) {
      k.box(0.4, 1.5, d * 0.78, w / 2 + 0.05, y, 0, P.glass);
      k.box(0.4, 1.5, d * 0.78, -w / 2 - 0.05, y, 0, P.glass);
    }
  }
  k.box(w + 1.8, 0.9, d + 1.8, 0, h + 0.95, 0, P.ledge); // roof ledge
  k.box(w - 1.2, 0.7, d - 1.2, 0, h + 1.65, 0, s.tone === "hall" ? "#C9A98F" : P.roof);
  if (w > 24) k.box(Math.min(8, w * 0.2), 2.4, Math.min(6, d * 0.3), ((i % 3) - 1) * w * 0.22, h + 3, ((i % 2) - 0.5) * d * 0.2, P.roofUnit);
  // entrance canopy with two posts and a door
  const cw = Math.min(12, w * 0.35);
  k.box(cw, 0.6, 4.5, 0, 4.6, d / 2 + 2.25, P.ledge);
  k.cyl(0.35, 4.3, -cw / 2 + 0.7, 2.6, d / 2 + 4, P.base);
  k.cyl(0.35, 4.3, cw / 2 - 0.7, 2.6, d / 2 + 4, P.base);
  k.box(cw * 0.45, 3.3, 0.3, 0, 2.15, d / 2 + 0.1, P.door);
}

/** Trent Building: wide white wings, raised centre with rose columns, clock tower, steps to the lake. */
function addTrent(k: Kit) {
  k.at(TRENT.x, 0, TRENT.z, TRENT.rot * DEG);
  k.box(88, 1, 34, 0, 0.5, 0, P.base);
  k.box(84, 12, 30, 0, 6.5, 0, "#FFFFFF");
  k.box(86, 0.9, 32, 0, 13, 0, P.ledge);
  k.box(82, 0.7, 28, 0, 13.7, 0, P.roof);
  for (const x of [-30, 30]) {
    k.box(20, 2, 0.4, x, 4.5, 15.1, P.glass);
    k.box(20, 2, 0.4, x, 9, 15.1, P.glass);
  }
  k.box(34, 18, 36, 0, 9.5, 2, "#FFFFFF");
  k.box(36, 0.9, 38, 0, 18.9, 2, P.ledge);
  for (const x of [-12, -6, 0, 6, 12]) k.box(2.2, 14, 1.2, x, 7.5, 20.4, "#F4B8B8");
  k.box(30, 4, 0.5, 0, 3, 19.9, P.door);
  // clock tower
  k.box(6.5, 36, 6.5, 0, 27, 0, "#FFFFFF");
  k.box(7.5, 1, 7.5, 0, 45.5, 0, P.ledge);
  for (const y of [22, 28, 34]) k.box(6.7, 0.5, 6.7, 0, y, 0, "#EDEAF2");
  k.box(5.4, 5.4, 0.3, 0, 39, 3.3, "#B9B3C9");
  k.box(4.6, 4.6, 0.3, 0, 39, 3.45, "#FFFFFF");
  k.box(0.35, 1.9, 0.2, 0, 39.8, 3.65, "#4E4A63");
  k.box(1.5, 0.35, 0.2, 0.6, 39, 3.65, "#4E4A63");
  // steps down towards the lake
  for (let i = 0; i < 5; i++) k.box(32 - i * 3, 0.7, 3, 0, 0.35 + i * 0.6, 28 - i * 1.8, i % 2 ? "#EFE6D8" : P.path);
}

function addPaths(k: Kit) {
  for (const [a, b] of PATHS) {
    const dx = b[0] - a[0];
    const dz = b[1] - a[1];
    const len = Math.hypot(dx, dz);
    const rot = -Math.atan2(dz, dx);
    k.at((a[0] + b[0]) / 2, 0, (a[1] + b[1]) / 2, rot);
    k.box(len + 2, 0.1, 7.5, 0, 0.1, 0, P.pathEdge);
    k.box(len, 0.1, 5.5, 0, 0.17, 0, P.path);
  }
}

function addPlaza(k: Kit) {
  k.at(PLAZA.x, 0, PLAZA.z);
  k.cyl(PLAZA.r + 2, 0.2, 0, 0.1, 0, P.pathEdge);
  k.cyl(PLAZA.r, 0.2, 0, 0.2, 0, P.plaza);
  k.cyl(PLAZA.r * 0.55, 0.2, 0, 0.25, 0, "#EAD9BE");
  // fountain
  k.cyl(10, 1.2, 0, 0.9, 0, P.ledge);
  k.cyl(8.6, 0.3, 0, 1.4, 0, P.water);
  k.cyl(1, 4, 0, 3, 0, P.ledge);
  k.cyl(2.4, 0.5, 0, 4.8, 0, P.ledge);
  // benches around the plaza
  for (let i = 0; i < 8; i++) {
    const a = (i / 8) * Math.PI * 2 + 0.2;
    k.at(Math.cos(a) * (PLAZA.r - 9), 0, Math.sin(a) * (PLAZA.r - 9), -a);
    k.box(1.2, 0.5, 5, 0, 0.75, 0, P.wood);
  }
}

function addDockAndBridge(k: Kit) {
  // footbridge across the narrow part of the lake
  k.at((500 - 760) * 0.486 + 30, 0, (930 - 615) * 0.486 - 25, 0.62);
  k.box(5, 0.6, 64, 0, 1.2, 0, P.wood);
  k.box(0.4, 1.2, 64, -2.4, 2, 0, "#E8DCCB");
  k.box(0.4, 1.2, 64, 2.4, 2, 0, "#E8DCCB");
  // small dock reaching into the lake
  const shore = LAKE[8];
  const cx = LAKE.reduce((a, p) => a + p[0], 0) / LAKE.length;
  const cz = LAKE.reduce((a, p) => a + p[1], 0) / LAKE.length;
  const ang = Math.atan2(cz - shore[1], cx - shore[0]);
  k.at(shore[0], 0, shore[1], -ang);
  k.box(18, 0.5, 6, 6, 1.0, 0, P.wood);
  for (const x of [0, 6, 12]) for (const z of [-2.6, 2.6]) k.cyl(0.35, 2.4, x, 0.4, z, "#8E6B4C");
}

function buildCity() {
  const k = new Kit();
  BUILDINGS.forEach((s, i) => addBuilding(k, s, i));
  addTrent(k);
  addPaths(k);
  addPlaza(k);
  addDockAndBridge(k);
  return k.build();
}

type Tree = [number, number, number, number]; // x, z, size, kind (0 round, 1 pointy)

/** Campus trees (kept off paths, buildings and the lake) plus a forest ring. */
function plantTrees(): Tree[] {
  const r = rng(7);
  const blockers = BUILDINGS.map((s) => ({ x: s.x, z: s.z, r: Math.max(s.w, s.d) / 2 + 10 }));
  blockers.push({ x: TRENT.x, z: TRENT.z, r: 56 });
  const free = (x: number, z: number) =>
    !insideLake(x, z) &&
    Math.hypot(x - PLAZA.x, z - PLAZA.z) > PLAZA.r + 6 &&
    blockers.every((k) => Math.hypot(x - k.x, z - k.z) > k.r) &&
    PATHS.every(([a, b]) => distToSegment(x, z, a, b) > 7);
  const out: Tree[] = [];
  let campus = 0;
  while (campus < 170) {
    const x = -330 + r() * 640;
    const z = -300 + r() * 780;
    if (free(x, z)) {
      out.push([x, z, 0.65 + r() * 0.75, r() < 0.3 ? 1 : 0]);
      campus++;
    }
  }
  for (let i = 0; i < 20; i++) {
    const a = (i / 20) * Math.PI * 2;
    out.push([Math.cos(a) * (PLAZA.r + 7), Math.sin(a) * (PLAZA.r + 7), 0.8, 0]);
  }
  for (let i = 0; i < 950; i++) {
    const a = r() * Math.PI * 2;
    const d = 410 + r() * 430;
    out.push([Math.cos(a) * d - 10, Math.sin(a) * d + 120, 0.9 + r() * 0.9, r() < 0.45 ? 1 : 0]);
  }
  return out;
}

function distToSegment(x: number, z: number, a: [number, number], b: [number, number]) {
  const dx = b[0] - a[0];
  const dz = b[1] - a[1];
  const t = Math.max(0, Math.min(1, ((x - a[0]) * dx + (z - a[1]) * dz) / (dx * dx + dz * dz)));
  return Math.hypot(x - (a[0] + t * dx), z - (a[1] + t * dz));
}

/** Instanced trees: one draw call for trunks and one per crown shape; varied greens and sizes. */
function Trees({ items }: { items: Tree[] }) {
  const trunks = useRef<THREE.InstancedMesh>(null);
  const round = useRef<THREE.InstancedMesh>(null);
  const pointy = useRef<THREE.InstancedMesh>(null);
  const rounds = useMemo(() => items.filter((t) => t[3] === 0), [items]);
  const points = useMemo(() => items.filter((t) => t[3] === 1), [items]);
  useLayoutEffect(() => {
    const m = new THREE.Matrix4();
    const q = new THREE.Quaternion();
    const c = new THREE.Color();
    const r = rng(11);
    items.forEach(([x, z, s], i) => {
      m.compose(new THREE.Vector3(x, 2.6 * s, z), new THREE.Quaternion(), new THREE.Vector3(s, s, s));
      trunks.current!.setMatrixAt(i, m);
    });
    const place = (mesh: THREE.InstancedMesh, list: Tree[], yk: number) =>
      list.forEach(([x, z, s], i) => {
        q.setFromAxisAngle(new THREE.Vector3(0, 1, 0), r() * Math.PI);
        m.compose(new THREE.Vector3(x, yk * s, z), q, new THREE.Vector3(s, s * (0.85 + r() * 0.35), s));
        mesh.setMatrixAt(i, m);
        mesh.setColorAt(i, c.set(P.leaves[Math.floor(r() * P.leaves.length)]));
      });
    place(round.current!, rounds, 8);
    place(pointy.current!, points, 9);
    for (const mesh of [trunks.current!, round.current!, pointy.current!]) {
      mesh.instanceMatrix.needsUpdate = true;
      if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    }
  }, [items, rounds, points]);
  return (
    <group>
      <instancedMesh ref={trunks} args={[undefined, undefined, items.length]}>
        <cylinderGeometry args={[0.45, 0.75, 5.2, 5]} />
        <meshLambertMaterial color={P.trunk} flatShading />
      </instancedMesh>
      <instancedMesh ref={round} args={[undefined, undefined, rounds.length]}>
        <icosahedronGeometry args={[4.4, 0]} />
        <meshLambertMaterial flatShading />
      </instancedMesh>
      <instancedMesh ref={pointy} args={[undefined, undefined, points.length]}>
        <coneGeometry args={[4, 10, 6]} />
        <meshLambertMaterial flatShading />
      </instancedMesh>
    </group>
  );
}

/** A laundry building: baby blue, with a big round "machine window", canopy and pin. Tap to fly in. */
function LaundryBuilding({ block, onSelect }: { block: Block; onSelect: (block: Block, door: THREE.Vector3) => void }) {
  const [x, z] = laundrySpot(block);
  const [hover, setHover] = useState(false);
  const glow = useRef<THREE.MeshLambertMaterial>(null);
  const door = useMemo(() => doorOf(block), [block]);
  const shell = useMemo(() => {
    const k = new Kit().at(0, 0, 0);
    k.box(33, 1, 25, 0, 0.5, 0, P.base);
    k.box(32, 1.1, 24, 0, 15.1, 0, P.ledge);
    k.box(29, 0.8, 21, 0, 16, 0, P.laundryRoof);
    k.box(10, 0.6, 5, 0, 5.2, 13.6, P.ledge); // entrance canopy
    k.cyl(0.35, 4.6, -4.3, 2.8, 15.6, P.base);
    k.cyl(0.35, 4.6, 4.3, 2.8, 15.6, P.base);
    k.box(24, 1.6, 0.4, 0, 12.3, 11.1, P.glass); // window strip
    k.box(4, 3.6, 0.3, 0, 2.3, 11.1, P.door);
    k.box(3.2, 3, 2.4, 9, 17.8, -4, P.roofUnit);
    return k.build();
  }, []);
  useFrame(({ clock }) => {
    if (glow.current) glow.current.emissiveIntensity = 0.12 + Math.sin(clock.elapsedTime * 2) * 0.06 + (hover ? 0.22 : 0);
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
        scale={hover ? 1.05 : 1}
      >
        <Pin />
        <mesh position-y={8}>
          <boxGeometry args={[30, 14, 22]} />
          <meshLambertMaterial ref={glow} color={P.laundry} emissive={P.laundry} flatShading />
        </mesh>
        <mesh geometry={shell}>
          <meshLambertMaterial vertexColors flatShading />
        </mesh>
        {/* round "washing machine" window on the front */}
        <mesh position={[0, 7.4, 11.06]}>
          <circleGeometry args={[3.6, 20]} />
          <meshLambertMaterial color={P.doorGlass} emissive={P.running} emissiveIntensity={0.35} />
        </mesh>
        <mesh position={[0, 7.4, 11.2]}>
          <torusGeometry args={[3.7, 0.6, 6, 20]} />
          <meshLambertMaterial color="#FFFFFF" flatShading />
        </mesh>
        <mesh rotation-x={-Math.PI / 2} position-y={0.6}>
          <ringGeometry args={[21, 23.5, 40]} />
          <meshBasicMaterial color={P.laundryRoof} transparent opacity={0.7} />
        </mesh>
      </group>
    </group>
  );
}

/** A bobbing map pin with a little washing-machine face. */
function Pin() {
  const g = useRef<THREE.Group>(null);
  useFrame(({ clock }) => {
    if (g.current) {
      g.current.position.y = 33 + Math.sin(clock.elapsedTime * 1.6) * 1.5;
      g.current.rotation.y = clock.elapsedTime * 0.6;
    }
  });
  return (
    <group ref={g}>
      <mesh>
        <icosahedronGeometry args={[6, 1]} />
        <meshLambertMaterial color={P.laundryRoof} emissive={P.laundry} emissiveIntensity={0.3} flatShading />
      </mesh>
      <mesh position-y={-7} rotation-x={Math.PI}>
        <coneGeometry args={[4.2, 8, 8]} />
        <meshLambertMaterial color={P.laundryRoof} emissive={P.laundry} emissiveIntensity={0.3} flatShading />
      </mesh>
      {[0, Math.PI].map((r) => (
        <group key={r} rotation-y={r}>
          <mesh position-z={5.4}>
            <circleGeometry args={[3, 16]} />
            <meshBasicMaterial color="#FFFFFF" />
          </mesh>
          <mesh position-z={5.5}>
            <circleGeometry args={[1.9, 16]} />
            <meshBasicMaterial color={P.running} />
          </mesh>
        </group>
      ))}
    </group>
  );
}
