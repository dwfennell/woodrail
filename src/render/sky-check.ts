import { Box3, Matrix4, Vector3, type BatchedMesh, type Camera, type InstancedMesh, type Mesh, type Object3D } from "three";

/**
 * Nothing in the world stands higher than this (mm): the land's tallest hill and what's built on it (a bridge, the
 * summit's hotel, the fair's wheel) and what flies (airships and planes go up to about half a metre). Generous.
 */
export const SKY_CEILING = 1200;
/** A thing over the ceiling (or under the ground by as much) covering more of the screen than this is reported. */
export const SKY_SLIVER = 0.02;

/** Something drawn where nothing should be: its path in the scene, how much of the screen its box covers, its box. */
export interface SkyIntruder {
  readonly path: string;
  /** Instance number, for an instanced or batched mesh. */
  readonly instance?: number;
  /** Share of the screen its bounding box covers (0 to 1; 1 if the box reaches behind the camera). */
  readonly coverage: number;
  readonly min: readonly number[];
  readonly max: readonly number[];
}

const box = new Box3();
const m = new Matrix4();
const corner = new Vector3();

/** Share of the screen a world box covers, by its corners' projection (1 if any is behind the camera). */
export function screenCoverage(b: Box3, camera: Camera): number {
  let x0 = Infinity;
  let y0 = Infinity;
  let x1 = -Infinity;
  let y1 = -Infinity;
  for (let i = 0; i < 8; i++) {
    corner.set(i & 1 ? b.max.x : b.min.x, i & 2 ? b.max.y : b.min.y, i & 4 ? b.max.z : b.min.z);
    corner.applyMatrix4(camera.matrixWorldInverse);
    // (Behind the camera, or at it: the box is all round the camera.)
    if (corner.z > -1e-3) return 1;
    corner.applyMatrix4(camera.projectionMatrix);
    x0 = Math.min(x0, corner.x);
    y0 = Math.min(y0, corner.y);
    x1 = Math.max(x1, corner.x);
    y1 = Math.max(y1, corner.y);
  }
  const w = Math.max(0, Math.min(1, x1) - Math.max(-1, x0));
  const h = Math.max(0, Math.min(1, y1) - Math.max(-1, y0));
  return (w * h) / 4;
}

const shown = (o: Object3D, camera: Camera): boolean => {
  if (!o.layers.test(camera.layers)) return false;
  for (let q: Object3D | null = o; q; q = q.parent) if (!q.visible) return false;
  return true;
};

const pathOf = (o: Object3D): string => {
  const names: string[] = [];
  for (let q: Object3D | null = o; q && names.length < 6; q = q.parent) names.push(q.name || q.type);
  return names.join("<");
};

/**
 * What's drawn up in the sky (over `SKY_CEILING`) or deep under the ground, covering more than a sliver of the screen
 * (a bug report, 2026-12-01: "something still up in the sky at high zoom": huge land-coloured shapes between the camera
 * and the map). Every mesh the camera draws, and every instance of an instanced or batched one, by its bounding box in
 * the world. For checks (the e2e, `window.woodrail.skyIntruders()` in a dev build): a walk of the whole scene, never
 * per frame.
 */
export function skyIntruders(scene: Object3D, camera: Camera, ceiling = SKY_CEILING, sliver = SKY_SLIVER): SkyIntruder[] {
  scene.updateMatrixWorld();
  camera.updateMatrixWorld();
  const out: SkyIntruder[] = [];
  const test = (o: Object3D, b: Box3, instance?: number) => {
    if (b.isEmpty() || (b.max.y <= ceiling && b.min.y >= -ceiling)) return;
    const coverage = screenCoverage(b, camera);
    if (coverage > sliver) out.push({ path: pathOf(o), ...(instance !== undefined ? { instance } : {}), coverage: Math.round(coverage * 1000) / 1000, min: b.min.toArray().map(Math.round), max: b.max.toArray().map(Math.round) });
  };
  scene.traverse((o) => {
    const mesh = o as Mesh;
    if (!mesh.isMesh || o.name === "sky" || !shown(o, camera)) return;
    const g = mesh.geometry;
    if (!g.boundingBox) {
      // (Drawn-only geometry, its arrays freed: no box to be had.)
      const pos = g.getAttribute("position");
      if (!pos || pos.array.length < pos.count * pos.itemSize) return;
      g.computeBoundingBox();
    }
    const batched = o as BatchedMesh;
    if (batched.isBatchedMesh) {
      for (let i = 0; i < batched.maxInstanceCount; i++) {
        let id: number;
        try {
          if (!batched.getVisibleAt(i)) continue;
          id = batched.getGeometryIdAt(i);
        } catch {
          continue;
        }
        if (id < 0 || !batched.getBoundingBoxAt(id, box)) continue;
        batched.getMatrixAt(i, m);
        test(o, box.applyMatrix4(m).applyMatrix4(o.matrixWorld), i);
      }
      return;
    }
    const instanced = o as InstancedMesh;
    if (instanced.isInstancedMesh) {
      for (let i = 0; i < instanced.count; i++) {
        instanced.getMatrixAt(i, m);
        test(o, box.copy(g.boundingBox!).applyMatrix4(m).applyMatrix4(o.matrixWorld), i);
      }
      return;
    }
    test(o, box.copy(g.boundingBox!).applyMatrix4(o.matrixWorld));
  });
  return out.sort((a, b) => b.coverage - a.coverage);
}
