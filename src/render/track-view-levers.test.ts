import { InstancedMesh, Matrix4, Mesh, MeshBasicMaterial, Vector3 } from "three";
import { describe, expect, it } from "vitest";
import { Layout } from "../track";
import type { Materials } from "./materials";
import { TrackView } from "./track-view";

const plain = () => new MeshBasicMaterial();
const mats = { track: plain(), trackCut: plain(), bridgePaint: plain(), lacquer: plain, naturalWood: plain(), magnet: plain() } as unknown as Materials;

describe("TrackView levers of the new points (tech-tree T3, T4)", () => {
  it("a double three-way: two levers, one each side of the trunk (each its branch's side), and no post to take their taps", () => {
    const layout = new Layout();
    const id = layout.addPiece("switch-3way-double", { x: 0, z: 0, heading: 0 });
    const view = new TrackView(layout, mats);
    view.sync();
    const posts = view.leverPosts().filter((p) => p.pieceId === id);
    expect(posts).toHaveLength(2);
    expect(posts.map((p) => p.corner ?? 0)).toEqual([0, 1]);
    // (Lever 0 by the + branch, lever 1 by the − branch.)
    expect(posts[0].z).toBeGreaterThan(20);
    expect(posts[1].z).toBeLessThan(-20);
    const meshes = view.group.children.filter((c) => c.userData.kind === "switch-lever" && c.userData.pieceId === id);
    expect(meshes.map((m) => m.userData.corner)).toEqual([0, 1]);
  });

  it("a slip: one lever, by its first end on its curve's side", () => {
    const layout = new Layout();
    const id = layout.addPiece("slip-single", { x: 0, z: 0, heading: 0 });
    const view = new TrackView(layout, mats);
    view.sync();
    const levers = view.group.children.filter((c) => c.userData.kind === "switch-lever" && c.userData.pieceId === id);
    expect(levers).toHaveLength(1);
    const posts = view.leverPosts().filter((p) => p.pieceId === id);
    expect(posts[0].x).toBeLessThan(20);
    expect(posts[0].z).toBeGreaterThan(20);
  });
});

describe("TrackView levers and semaphores drawn", () => {
  const parts = (view: TrackView) => new Map(view.group.children.filter((c): c is InstancedMesh => c instanceof InstancedMesh && c.userData.kind === "switch-parts").map((m) => [m.geometry, m]));
  const at = (m: InstancedMesh, i: number) => new Vector3().setFromMatrixPosition(new Matrix4().fromArray(m.instanceMatrix.array, i * 16));

  it("every switch's on a tile by one instanced mesh a part, where its own (picked, unseen) meshes stand; a swing moves them", () => {
    const layout = new Layout();
    const a = layout.addPiece("switch", { x: 0, z: 0, heading: 0 });
    layout.addPiece("switch", { x: 600, z: 0, heading: 0 });
    const view = new TrackView(layout, mats);
    view.sync();
    const drawn = parts(view);
    // A lever and the five parts of a semaphore (no pins: none pinned), each a mesh for both switches (on one tile).
    expect(drawn.size).toBe(6);
    for (const m of drawn.values()) expect(m.count).toBe(2);
    // The switches' own meshes aren't drawn, but are what a tap hits.
    const own = view.group.children.filter((c): c is Mesh => c instanceof Mesh && c.userData.kind === "switch-lever" && c.userData.pieceId === a);
    expect(own.every((m) => !m.visible)).toBe(true);
    const lever = own[0];
    const leverMesh = [...drawn.values()].find((m) => m.geometry === lever.geometry)!;
    expect(at(leverMesh, 0).distanceTo(new Vector3().setFromMatrixPosition(lever.matrix))).toBeLessThan(1e-6);
    // Thrown: the lever's instance leans over with it.
    const before = Array.from(leverMesh.instanceMatrix.array.slice(0, 16));
    layout.setSwitchState(a, 1);
    const f = view.syncSwitches(() => true)!;
    for (let t = 0; t < 40; t++) f.update(0.05);
    expect(Array.from(leverMesh.instanceMatrix.array.slice(0, 16))).not.toEqual(before);
    lever.updateMatrixWorld(true);
    Array.from(leverMesh.instanceMatrix.array.slice(0, 16)).forEach((x, i) => expect(x).toBeCloseTo(lever.matrixWorld.elements[i], 4));
    // Pinned: a pin peg drawn in its lever.
    layout.setPinned(a, true);
    view.syncSwitches();
    expect(parts(view).size).toBe(7);
    // Taken up: one of each left.
    layout.removePiece(a);
    view.sync();
    for (const m of parts(view).values()) expect(m.count).toBe(1);
    // One on another tile: its parts are meshes of their own (culled with it).
    layout.addPiece("switch", { x: 20000, z: 20000, heading: 0 });
    view.sync();
    const meshes = view.group.children.filter((c): c is InstancedMesh => c instanceof InstancedMesh && c.userData.kind === "switch-parts");
    expect(meshes).toHaveLength(12);
    for (const m of meshes) expect(m.boundingSphere!.radius).toBeLessThan(1000);
  });
});
