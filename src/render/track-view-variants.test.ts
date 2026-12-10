import { MeshBasicMaterial, type BufferGeometry } from "three";
import { describe, expect, it } from "vitest";
import { Layout } from "../track";
import type { Materials } from "./materials";
import { TrackView } from "./track-view";

const plain = () => new MeshBasicMaterial();
const mats = { track: plain(), trackCut: plain(), bridgePaint: plain(), viaductStone: plain(), lacquer: plain, naturalWood: plain(), magnet: plain() } as unknown as Materials;

/** The carved geometry each of the view's tile meshes is drawn from now. */
const drawn = (view: TrackView) =>
  view.group.children.flatMap((c) => ((c as { isInstancedMesh?: boolean }).isInstancedMesh && c.userData.kind === "track" ? [(c as unknown as { geometry: BufferGeometry }).geometry] : []));

describe("pieces made for one placement (track-view.ts variants)", () => {
  // More of them in use than are kept (`MAX_VARIANTS`): each raised straight's arches reach down differently (`floors`).
  it("keeps every one the view's pieces are drawn from, however many, across syncs", () => {
    const layout = new Layout();
    const n = 30;
    for (let k = 0; k < n; k++) layout.addPiece("straight-144", { x: k * 2000, z: 0, heading: 0 });
    const floorsOf = (x: number) => [Math.round(x / 2000) % 2, Math.floor(Math.round(x / 2000) / 2)];
    const view = new TrackView(layout, mats, () => 2, (p) => floorsOf(p.pose.x));
    view.sync();
    const first = drawn(view);
    // (A geometry a raised piece each, and what else the view draws as track.)
    expect(new Set(first).size).toBeGreaterThanOrEqual(n);
    let freed = 0;
    for (const g of first) g.addEventListener("dispose", () => freed++);
    // Built again (an edit elsewhere): drawn from the same geometry, none of it let go and carved again.
    view.sync();
    expect(freed).toBe(0);
    expect(new Set(drawn(view))).toEqual(new Set(first));
    expect(view.piecesBuilt()).toEqual({ seen: false, unseen: false });
    view.dispose();
  });

  it("lets go of those no view draws between games, beyond what it keeps (TrackView.trimCaches)", () => {
    const layout = new Layout();
    for (let k = 0; k < 4; k++) layout.addPiece("straight-144", { x: k * 2000, z: 0, heading: 0 });
    const view = new TrackView(layout, mats, () => 2, (p) => [Math.round(p.pose.x / 2000) + 40]);
    view.sync();
    const used = [...new Set(drawn(view))];
    let freed = 0;
    for (const g of used) g.addEventListener("dispose", () => freed++);
    view.dispose();
    TrackView.trimCaches();
    // (The four raised pieces' own: what else it drew is the kinds' cache's, kept.)
    expect(freed).toBe(4);
  });
});
