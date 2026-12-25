import { Matrix4, type Object3D } from "three";

/**
 * Matrices composed when things move, not every frame.
 *
 * three composes every object's matrix from its position, rotation and scale on every frame drawn, and multiplies it
 * into its parent's (the scene composes its own, which forces every object's world matrix to be worked out again):
 * on a late map ~5,000 objects, the biggest single function in the renderer's JS at every view (`updateMatrixWorld`,
 * `docs/agents/reports/2026-12-09-graphics-cost.md`). A view whose group never moves (`stillRoot`) isn't forced by the
 * scene; an object that doesn't move (`still`) keeps its matrix, composed once. What moves a still object composes it
 * again where it does (`object.updateMatrix()`, which also has its world matrix worked out on the next frame); an
 * object whose matrix is set by hand (`matrixAutoUpdate` off already) says so with `matrixWorldNeedsUpdate`. Anything
 * not marked works as three's own: it composes itself every frame and its world follows.
 */

const update = (o: Object3D, force?: boolean) => o.updateMatrixWorld(force);

/**
 * A view's group that never moves (it stands at the origin of a scene that doesn't): its world matrix worked out now,
 * and the scene's every-frame compose doesn't force its whole subtree's to be worked out again. What moves inside it
 * moves by its own objects' matrices (each composed every frame unless `still`, and forcing its own subtree).
 */
export function stillRoot(root: Object3D): void {
  root.updateMatrix();
  root.matrixAutoUpdate = false;
  root.updateMatrixWorld(true);
  root.updateMatrixWorld = function (this: Object3D, force?: boolean) {
    // (Forced only by itself: the scene's own matrix never changes.)
    if (this.matrixWorldNeedsUpdate) {
      if (this.parent) this.matrixWorld.multiplyMatrices(this.parent.matrixWorld, this.matrix);
      else this.matrixWorld.copy(this.matrix);
      this.matrixWorldNeedsUpdate = false;
      force = true;
    } else force = false;
    const children = this.children;
    for (let i = 0, l = children.length; i < l; i++) update(children[i], force);
  };
}

/** An object that doesn't move: its matrix composed now and kept (compose it again with `updateMatrix()` if it does). */
export function still(o: Object3D): void {
  o.updateMatrix();
  o.matrixAutoUpdate = false;
}

/** `still` for everything under `root` (and it), but what `moves` says moves (left to compose every frame). */
export function stillTree(root: Object3D, moves?: (o: Object3D) => boolean): void {
  root.traverse((o) => {
    if (o.matrixAutoUpdate && !moves?.(o)) still(o);
  });
}

const composed = new Matrix4();

/**
 * For tests: still objects under `root` whose kept matrix isn't what their position, rotation and scale say (moved
 * and not composed again). Objects whose matrix is set by hand say so with `userData.ownMatrix`.
 */
export function staleMatrices(root: Object3D): Object3D[] {
  const out: Object3D[] = [];
  root.traverse((o) => {
    if (o.matrixAutoUpdate || o.userData.ownMatrix || o === root) return;
    composed.compose(o.position, o.quaternion, o.scale);
    const a = composed.elements;
    const b = o.matrix.elements;
    for (let i = 0; i < 16; i++) {
      if (Math.abs(a[i] - b[i]) > 1e-6 * Math.max(1, Math.abs(a[i]))) {
        out.push(o);
        return;
      }
    }
  });
  return out;
}
