import { MeshBasicMaterial, type BufferGeometry } from "three";
import { describe, expect, it } from "vitest";
import { Layout } from "../track";
import type { Materials } from "./materials";
import { pieceGeometry, TrackView } from "./track-view";

const plain = () => new MeshBasicMaterial();
const mats = { track: plain(), trackCut: plain(), bridgePaint: plain(), viaductStone: plain(), lacquer: plain, naturalWood: plain(), magnet: plain() } as unknown as Materials;

/** The carved geometry each of the view's tile meshes is drawn from now. */
const drawn = (view: TrackView) =>
  view.group.children.flatMap((c) => ((c as { isInstancedMesh?: boolean }).isInstancedMesh && c.userData.kind === "track" ? [(c as unknown as { geometry: BufferGeometry }).geometry] : []));

describe("pegged copies (a held piece's geometry) between games", () => {
  // A held piece's copy, drawn (`PieceDragHand.warmHeld` draws one at start-up): on a phone its normals and uvs go once
  // it's uploaded, so it can't be uploaded again. A mesh drawing it may outlive a game (the warm-up's, the tray's).
  it("aren't freed by TrackView.trimCaches: one drawn already would draw nothing after (e2e:saves)", () => {
    const g = pieceGeometry("straight-216", false);
    // (Uploaded: what gpu-only.ts frees then is freed, as three's first upload would.)
    for (const a of [...Object.values(g.attributes), g.index]) (a as unknown as { onUploadCallback: () => void } | null)?.onUploadCallback.call(a);
    let freed = 0;
    g.addEventListener("dispose", () => freed++);
    TrackView.trimCaches();
    expect(freed).toBe(0);
    expect(pieceGeometry("straight-216", false)).toBe(g);
  });
});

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

describe("a view's own parts between games", () => {
  // (Left, the turnback flag's pole and pennant stayed on the GPU each game switched from a map with turnbacks.)
  it("frees the turnback flags' pole and pennant with the view (TrackView.dispose)", () => {
    const layout = new Layout();
    layout.addPiece("buffer-turnback", { x: 0, z: 0, heading: 0 });
    const view = new TrackView(layout, mats, () => 2);
    view.sync();
    // (The pole's a cylinder, the pennant a box: three's own shapes, made by the view.)
    const parts = new Set(
      view.group.children.flatMap((c) => {
        const g = (c as unknown as { geometry?: BufferGeometry }).geometry;
        return g && (g.type === "CylinderGeometry" || g.type === "BoxGeometry") ? [g] : [];
      }),
    );
    let freed = 0;
    for (const g of parts) g.addEventListener("dispose", () => freed++);
    expect(parts.size).toBe(2);
    view.dispose();
    expect(freed).toBe(parts.size);
  });
});
