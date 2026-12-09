import { Matrix4, MeshBasicMaterial, type Object3D, Scene, Vector3 } from "three";
import { describe, expect, it } from "vitest";
import { Layout } from "../track";
import type { Materials } from "./materials";
import { staleMatrices } from "./still";
import { TrackView } from "./track-view";

const plain = () => new MeshBasicMaterial();
const mats = { track: plain(), trackCut: plain(), bridgePaint: plain(), viaductStone: plain(), lacquer: plain, naturalWood: plain(), magnet: plain() } as unknown as Materials;
const P = (x: number, z: number, heading = 0) => ({ x, z, heading });

/** After a frame's matrix update (the scene's, as the renderer does it), is every object's world matrix as three's own would work it out? */
function worldsRight(scene: Scene, root: Object3D): void {
  scene.updateMatrixWorld();
  expect(staleMatrices(root)).toEqual([]);
  const local = new Matrix4();
  const want = new Matrix4();
  let n = 0;
  root.traverse((o) => {
    if (o === root) return;
    local.copy(o.userData.ownMatrix ? o.matrix : local.compose(o.position, o.quaternion, o.scale));
    want.multiplyMatrices(o.parent!.matrixWorld, local);
    for (let i = 0; i < 16; i++) expect(o.matrixWorld.elements[i]).toBeCloseTo(want.elements[i], 3);
    n++;
  });
  expect(n).toBeGreaterThan(0);
}

describe("TrackView's matrices, composed only when something moves", () => {
  it("track, switches and signals stay right through a sync, a throw, an aspect, a pull-along and a pick", () => {
    const layout = new Layout();
    const a = layout.addPiece("switch", P(0, 0));
    layout.addPiece("straight-144", P(-144, 0));
    const sig = layout.addPiece("signal", P(0, 600));
    const view = new TrackView(layout, mats);
    let clear = true;
    view.signalClear = () => clear;
    const scene = new Scene().add(view.group);
    view.sync();
    worldsRight(scene, view.group);
    // Nothing in the group composes its matrix every frame but what moves by its own.
    let composing = 0;
    view.group.traverse((o) => {
      if (o !== view.group && o.matrixAutoUpdate) composing++;
    });
    expect(composing).toBe(0);
    // Thrown: the lever swings over, the signal's arm comes up.
    layout.setSwitchState(a, 1);
    const f = view.syncSwitches(() => true)!;
    f.update(0.05);
    worldsRight(scene, view.group);
    for (let t = 0; t < 40; t++) f.update(0.05);
    worldsRight(scene, view.group);
    // A signal piece's aspect.
    clear = false;
    expect(view.syncSignalArms([])).toEqual([sig]);
    worldsRight(scene, view.group);
    // Pulled along.
    layout.movePiece(a, P(30, 40, 0.3), 0);
    view.moveInstances([a]);
    worldsRight(scene, view.group);
    // Picked: its outline where it is.
    view.setHighlight(a);
    worldsRight(scene, view.group);
    const outline = view.group.children.find((c) => c.userData.ownMatrix && c.renderOrder === 2)!;
    expect(new Vector3().setFromMatrixPosition(outline.matrixWorld).distanceTo(new Vector3(30, 0, 40))).toBeLessThan(200);
    // Pinned.
    layout.setPinned(a, true);
    view.syncSwitches();
    worldsRight(scene, view.group);
  });
});
