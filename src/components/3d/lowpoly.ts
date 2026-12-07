// Helpers for cheap, crisp low-poly scenes on phones:
//  - Kit: collects coloured boxes/cylinders and merges them into ONE geometry
//    (vertex colours), so a whole campus of buildings is a single draw call.
//  - blobTexture: a soft round shadow, used on flat planes under objects
//    instead of real-time shadow maps.
import * as THREE from "three";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";

const BOX = new THREE.BoxGeometry(1, 1, 1);
const CYL = new THREE.CylinderGeometry(1, 1, 1, 8);

export class Kit {
  private parts: THREE.BufferGeometry[] = [];
  private base = new THREE.Matrix4();

  /** Everything added until the next `at` is placed relative to this spot. */
  at(x: number, y: number, z: number, rotY = 0) {
    this.base.compose(new THREE.Vector3(x, y, z), new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), rotY), new THREE.Vector3(1, 1, 1));
    return this;
  }

  box(w: number, h: number, d: number, x: number, y: number, z: number, color: string, rotY = 0) {
    return this.add(BOX, color, [x, y, z], [w, h, d], rotY);
  }

  cyl(r: number, h: number, x: number, y: number, z: number, color: string) {
    return this.add(CYL, color, [x, y, z], [r, h, r]);
  }

  add(geo: THREE.BufferGeometry, color: string, pos: [number, number, number], scale: [number, number, number], rotY = 0) {
    const g = geo.clone();
    const local = new THREE.Matrix4().compose(
      new THREE.Vector3(...pos),
      new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), rotY),
      new THREE.Vector3(...scale),
    );
    g.applyMatrix4(new THREE.Matrix4().multiplyMatrices(this.base, local));
    const c = new THREE.Color(color);
    const n = g.attributes.position.count;
    const cols = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) cols.set([c.r, c.g, c.b], i * 3);
    g.setAttribute("color", new THREE.BufferAttribute(cols, 3));
    this.parts.push(g);
    return this;
  }

  build() {
    const merged = mergeGeometries(this.parts, false)!;
    this.parts.forEach((p) => p.dispose());
    this.parts = [];
    return merged;
  }
}

let blob: THREE.Texture | null = null;
/** Soft radial shadow (shared by every shadow plane). */
export function blobTexture() {
  if (blob) return blob;
  const c = document.createElement("canvas");
  c.width = c.height = 64;
  const g = c.getContext("2d")!;
  const grad = g.createRadialGradient(32, 32, 0, 32, 32, 32);
  grad.addColorStop(0, "rgba(0,0,0,1)");
  grad.addColorStop(0.55, "rgba(0,0,0,0.6)");
  grad.addColorStop(1, "rgba(0,0,0,0)");
  g.fillStyle = grad;
  g.fillRect(0, 0, 64, 64);
  blob = new THREE.CanvasTexture(c);
  return blob;
}

/** One instanced mesh of soft shadow planes: [x, z, width, depth, rotationY]. */
export type Shadow = [number, number, number, number, number];
