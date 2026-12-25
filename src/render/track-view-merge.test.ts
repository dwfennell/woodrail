import { InstancedMesh, MeshBasicMaterial, Raycaster, Vector3 } from "three";
import { describe, expect, it } from "vitest";
import { Layout } from "../track";
import { SHADOW_PROXY_LAYER } from "./dressing/blocks";
import type { Materials } from "./materials";
import { TrackView } from "./track-view";

const plain = () => new MeshBasicMaterial();
const mats = { track: plain(), trackCut: plain(), bridgePaint: plain(), viaductStone: plain(), lacquer: plain, naturalWood: plain(), magnet: plain() } as unknown as Materials;
const P = (x: number, z: number, heading = 0) => ({ x, z, heading });

const byKind = (view: TrackView, kind: string) => view.group.children.filter((c): c is InstancedMesh => c instanceof InstancedMesh && c.userData.kind === kind);
/** The tile meshes of plain pieces (a kind of piece on a tile). */
const tileMeshes = (view: TrackView) => byKind(view, "track").filter((m) => Array.isArray(m.material));
/** Shadow casters a kind a tile (drawn only while a tile is split). */
const casterKinds = (view: TrackView) => view.group.children.filter((c): c is InstancedMesh => c instanceof InstancedMesh && c.layers.isEnabled(SHADOW_PROXY_LAYER) && c.userData.kind !== "track-caster");
// A phone's pixels a millimetre at a millimetre away (844 px high at DPR 2, 45° fov).
const SCALE = 1688 / (2 * Math.tan(Math.PI / 8));

/**
 * Frames drawn from `eye` till the view has made all its merges (a frame's share at a time: the share depends on the
 * machine's speed, the outcome doesn't). True if the first changed anything.
 */
function frames(view: TrackView, eye: Vector3): boolean {
  const changed = view.setDetail(eye, SCALE);
  for (let i = 0; i < 50 && view.detailPending; i++) view.setDetail(eye, SCALE);
  expect(view.detailPending).toBe(false);
  return changed;
}

function twoTiles() {
  const layout = new Layout();
  const a = layout.addPiece("straight-144", P(0, 0));
  const b = layout.addPiece("straight-144", P(144, 0));
  const c = layout.addPiece("curve-large", P(288, 0));
  // Far off, on a tile of its own.
  const d = layout.addPiece("straight-144", P(20000, 20000));
  const view = new TrackView(layout, mats);
  view.sync();
  return { layout, view, a, b, c, d };
}

describe("TrackView: a tile's track merged", () => {
  it("casts its shadow by one merged mesh a tile, not a mesh a kind of piece (merged on the next frame drawn)", () => {
    const { view } = twoTiles();
    // Synced: a mesh a kind for now (the same shadow), merged on the next frame drawn, which is asked for.
    expect(casterKinds(view).length).toBe(3);
    expect(byKind(view, "track-caster")).toHaveLength(0);
    expect(view.detailPending).toBe(true);
    // (A frame's share at a time: frames are asked for till it's done.)
    frames(view, new Vector3(0, 400, 400));
    expect(view.detailPending).toBe(false);
    const casters = byKind(view, "track-caster");
    expect(casters).toHaveLength(2);
    for (const m of casters) {
      expect(m.castShadow).toBe(true);
      expect(m.layers.isEnabled(SHADOW_PROXY_LAYER)).toBe(true);
      expect(m.count).toBe(1);
    }
    expect(casterKinds(view)).toHaveLength(0);
    for (const m of tileMeshes(view)) expect(m.castShadow).toBe(false);
  });

  it("drawn far, a tile's pieces are one mesh; near again, their own; picked by their own either way", () => {
    const { view, a } = twoTiles();
    const home = (m: InstancedMesh) => m.boundingSphere!.center.x < 10000;
    // Close by: carved, each kind its own mesh (the far-off tile merged).
    frames(view, new Vector3(0, 400, 400));
    expect(byKind(view, "track-far").filter(home)).toHaveLength(0);
    expect(tileMeshes(view).filter(home).every((m) => m.visible)).toBe(true);
    // 30 m off: every tile far, each drawn by one merged mesh (a draw for the wood, one for the grooves).
    expect(frames(view, new Vector3(0, 30000, 0))).toBe(true);
    const far = byKind(view, "track-far");
    expect(far).toHaveLength(2);
    expect(far.every((m) => m.visible && m.geometry.groups.length === 2)).toBe(true);
    expect(tileMeshes(view).every((m) => !m.visible)).toBe(true);
    // A tap still finds the piece.
    const ray = new Raycaster(new Vector3(72, 500, 0), new Vector3(0, -1, 0));
    const hit = ray.intersectObject(view.group, true)[0];
    expect(view.pieceAt(hit.object, hit.instanceId)).toBe(a);
    // Same again: nothing changes.
    expect(view.setDetail(new Vector3(0, 30000, 0), SCALE)).toBe(false);
    // Near again: the merge freed.
    expect(frames(view, new Vector3(0, 400, 400))).toBe(true);
    expect(byKind(view, "track-far").filter(home)).toHaveLength(0);
    expect(tileMeshes(view).filter(home).every((m) => m.visible)).toBe(true);
  });

  it("an edit makes again only the tiles it touches", () => {
    const { layout, view, b } = twoTiles();
    frames(view, new Vector3(0, 30000, 0));
    const [casters, far] = [byKind(view, "track-caster"), byKind(view, "track-far")];
    const tileOf = (m: InstancedMesh) => (m.boundingSphere!.center.x > 10000 ? "far off" : "home");
    // The far-off tile's piece taken up: the home tile's merges are kept as they were.
    layout.removePiece([...layout.pieceIds()].find((id) => layout.getPiece(id)!.pose.x === 20000)!);
    view.sync();
    frames(view, new Vector3(0, 30000, 0));
    expect(byKind(view, "track-caster")).toEqual(casters.filter((m) => tileOf(m) === "home"));
    expect(byKind(view, "track-far")).toEqual(far.filter((m) => tileOf(m) === "home"));
    // A piece on the home tile taken up: its merges made again.
    layout.removePiece(b);
    view.sync();
    // (Its casters a mesh a kind till the next frame drawn.)
    expect(byKind(view, "track-caster")).toHaveLength(0);
    expect(casterKinds(view).length).toBe(2);
    frames(view, new Vector3(0, 30000, 0));
    expect(casterKinds(view)).toHaveLength(0);
    expect(byKind(view, "track-caster")[0]).not.toBe(casters.find((m) => tileOf(m) === "home"));
    expect(byKind(view, "track-far")).toHaveLength(1);
    expect(byKind(view, "track-far")[0]).not.toBe(far.find((m) => tileOf(m) === "home"));
  });

  it("a piece picked far off is drawn in the selection's colour", () => {
    const { view, a } = twoTiles();
    frames(view, new Vector3(0, 30000, 0));
    const colours = () => Array.from(byKind(view, "track-far").find((m) => m.boundingSphere!.center.x < 10000)!.geometry.getAttribute("instanceColor").array);
    const before = colours();
    view.setHighlights([a]);
    frames(view, new Vector3(0, 30000, 0));
    expect(colours()).not.toEqual(before);
  });

  it("pieces pulled along: their tile drawn unmerged, its casters a mesh a kind, following them", () => {
    const { layout, view, a } = twoTiles();
    frames(view, new Vector3(0, 30000, 0));
    layout.movePiece(a, P(0, 50), 0);
    view.moveInstances([a]);
    const home = (m: InstancedMesh) => m.boundingSphere!.center.x < 10000;
    expect(byKind(view, "track-far").filter(home).every((m) => !m.visible)).toBe(true);
    expect(byKind(view, "track-caster").filter(home).every((m) => !m.visible)).toBe(true);
    expect(tileMeshes(view).filter((m) => m.visible).length).toBeGreaterThan(0);
    expect(casterKinds(view).length).toBeGreaterThan(0);
    // Its far version drawn by its own mesh, where it now is.
    frames(view, new Vector3(0, 30000, 0));
    expect(byKind(view, "track-far").filter(home).every((m) => !m.visible)).toBe(true);
    // The next sync merges it again.
    view.sync();
    frames(view, new Vector3(0, 30000, 0));
    expect(casterKinds(view)).toHaveLength(0);
    expect(byKind(view, "track-far").every((m) => m.visible)).toBe(true);
  });
});
