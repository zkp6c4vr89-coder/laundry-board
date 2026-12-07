"use client";

import { useLayoutEffect, useRef } from "react";
import * as THREE from "three";
import { blobTexture, type Shadow } from "./lowpoly";

/** Soft contact shadows: many flat planes, one draw call, no shadow maps. */
export default function ShadowPlanes({ items, y = 0.05, opacity = 0.28 }: { items: Shadow[]; y?: number; opacity?: number }) {
  const ref = useRef<THREE.InstancedMesh>(null);
  useLayoutEffect(() => {
    const m = new THREE.Matrix4();
    const q = new THREE.Quaternion();
    const tilt = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), -Math.PI / 2);
    items.forEach(([x, z, w, d, rot], i) => {
      q.setFromAxisAngle(new THREE.Vector3(0, 1, 0), rot).multiply(tilt);
      m.compose(new THREE.Vector3(x, y, z), q, new THREE.Vector3(w, d, 1));
      ref.current!.setMatrixAt(i, m);
    });
    ref.current!.instanceMatrix.needsUpdate = true;
  }, [items, y]);
  return (
    <instancedMesh ref={ref} args={[undefined, undefined, items.length]} renderOrder={1}>
      <planeGeometry args={[1, 1]} />
      <meshBasicMaterial map={blobTexture()} color="#3A3550" transparent opacity={opacity} depthWrite={false} />
    </instancedMesh>
  );
}
