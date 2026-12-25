import { MeshBasicMaterial, type Object3D } from "three";
import { describe, expect, it } from "vitest";
import { Layout } from "../track";
import type { Materials } from "./materials";
import { TrackView } from "./track-view";

const plain = () => new MeshBasicMaterial();
const mats = { track: plain(), trackCut: plain(), bridgePaint: plain(), lacquer: plain, naturalWood: plain(), magnet: plain() } as unknown as Materials;

/** Every part drawn for a piece (its post, arm, levers), by its world matrix. */
function poses(view: TrackView, pieceId: number): number[][] {
  const out: number[][] = [];
  view.group.traverse((o: Object3D) => {
    if (o.userData.pieceId === pieceId) out.push([...o.matrixWorld.elements]);
  });
  return out;
}

describe("TrackView signal arms on an aspect change (syncSignalArms)", () => {
  it("moves only the arms whose aspect changed, to where a whole sync puts them", () => {
    const layout = new Layout();
    const a = layout.addPiece("signal", { x: 0, z: 0, heading: 0 });
    const b = layout.addPiece("signal", { x: 400, z: 0, heading: 0 });
    const sw = layout.addPiece("switch", { x: 0, z: 400, heading: 0 });
    const clear = new Map<number, boolean>();
    const view = new TrackView(layout, mats);
    view.signalClear = (id) => clear.get(id) ?? true;
    view.sync();
    const out: number[] = [];
    expect(view.syncSignalArms(out)).toEqual([]);
    const bWas = poses(view, b);
    const swWas = poses(view, sw);
    const aWas = poses(view, a);
    clear.set(a, false);
    expect(view.syncSignalArms(out)).toEqual([a]);
    // (Its arm moved; the other signal and the switch's lever and post didn't.)
    expect(poses(view, a)).not.toEqual(aWas);
    expect(poses(view, b)).toEqual(bWas);
    expect(poses(view, sw)).toEqual(swWas);
    expect(view.syncSignalArms(out)).toEqual([]);
    // The same as placing every lever and post again.
    const arms = poses(view, a);
    view.syncSwitches();
    expect(poses(view, a)).toEqual(arms);
    expect(poses(view, b)).toEqual(bWas);
    expect(poses(view, sw)).toEqual(swWas);
  });
});
