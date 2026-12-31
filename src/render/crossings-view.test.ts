import { describe, expect, it } from "vitest";
import { MeshStandardMaterial, PerspectiveCamera } from "three";
import type { SimSnapshot } from "../sim";
import { AmbientEye } from "./ambient";
import { CrossingsView } from "./crossings-view";
import type { Materials } from "./materials";

const m = new MeshStandardMaterial();
const mats = { lacquer: () => m, naturalWood: m } as unknown as Materials;

/** One car standing at (x, z). */
const carAt = (x: number, z: number): SimSnapshot => {
  const transforms = new Float32Array(6);
  transforms[0] = x;
  transforms[2] = z;
  return { count: 1, ids: new Int32Array(1), kinds: new Uint8Array(1), trainIds: new Int32Array(1), derailed: new Uint8Array(1), levers: new Int8Array(1), transforms };
};

const arms = (v: CrossingsView) => {
  const out: number[] = [];
  v.group.traverse((o) => {
    if (o.children.length === 6) out.push(o.rotation.z);
  });
  return out;
};

/** The frame's view from a camera 1 m above (x, z), looking straight down, on a phone-high page. */
const eyeOver = (x: number, z: number): AmbientEye => {
  const camera = new PerspectiveCamera(30, 390 / 844, 10, 20000);
  camera.position.set(x, 1000, z);
  camera.lookAt(x, 0, z);
  camera.updateMatrixWorld(true);
  const eye = new AmbientEye();
  eye.set(camera, 844);
  return eye;
};

describe("level crossings view", () => {
  it("barriers moving out of view ask for no frame: they still come down, and say their shadows are stale", () => {
    const gates = [
      { x: -44, z: 30, y: 0, dx: 1, dz: 0, ax: 0, az: -1 },
      { x: 44, z: -30, y: 0, dx: -1, dz: 0, ax: 0, az: 1 },
    ];
    const crossing = { x: 0, z: 0, y: 0, gates, squares: [] };
    // (Looked at: each step that moves an arm asks for a frame.)
    const seen = new CrossingsView(mats);
    seen.setCrossings([crossing]);
    expect(seen.update(carAt(0, 0), 0.1, eyeOver(0, 0))).toBe(true);
    expect(seen.shadowsStale).toBe(false);
    // (The camera 20 m away: none, and the arms end down all the same.)
    const unseen = new CrossingsView(mats);
    unseen.setCrossings([crossing]);
    const far = eyeOver(20000, 0);
    let asked = false;
    for (let i = 0; i < 20; i++) asked = unseen.update(carAt(0, 0), 0.1, far) || asked;
    expect(asked).toBe(false);
    expect(unseen.shadowsStale).toBe(true);
    expect(arms(unseen).every((r) => r === 0)).toBe(true);
  });


  it("a crossing still on the map keeps its posts and arms as they are when the list is set again", () => {
    const v = new CrossingsView(mats);
    const gates = (x: number) => [
      { x: x - 44, z: 30, y: 0, dx: 1, dz: 0, ax: 0, az: -1 },
      { x: x + 44, z: -30, y: 0, dx: -1, dz: 0, ax: 0, az: 1 },
    ];
    const a = { x: 0, z: 0, y: 0, gates: gates(0), squares: [] };
    v.setCrossings([a]);
    // A train at the crossing: the arms come down.
    for (let i = 0; i < 20; i++) v.update(carAt(0, 0), 0.1);
    const posts = [...v.group.children];
    expect(arms(v).every((r) => r === 0)).toBe(true);
    // Something changed elsewhere (a switch thrown, a piece placed): the same crossing, plus a new one.
    v.setCrossings([{ ...a, gates: gates(0) }, { x: 500, z: 0, y: 0, gates: gates(500), squares: [] }]);
    expect(v.group.children.slice(0, 2)).toEqual(posts);
    expect(v.group.children.length).toBe(4);
    // The kept arms are still down; only the new crossing's are up.
    expect(arms(v).filter((r) => r === 0).length).toBe(2);
    // And a crossing that's gone takes its posts with it.
    v.setCrossings([{ x: 500, z: 0, y: 0, gates: gates(500), squares: [] }]);
    expect(v.group.children.length).toBe(2);
    for (const p of posts) expect(v.group.children).not.toContain(p);
  });

  it("a crossing is listed as closing once, as a train first comes near (not when laid under one standing)", () => {
    const v = new CrossingsView(mats);
    const gates = [
      { x: -44, z: 30, y: 0, dx: 1, dz: 0, ax: 0, az: -1 },
      { x: 44, z: -30, y: 0, dx: -1, dz: 0, ax: 0, az: 1 },
    ];
    v.setCrossings([{ x: 0, z: 0, y: 0, gates, squares: [] }]);
    v.update(carAt(2000, 0), 0.1);
    expect(v.closing).toHaveLength(0);
    v.update(carAt(0, 0), 0.1);
    expect(v.closing.map((c) => c.x)).toEqual([0]);
    v.update(carAt(10, 0), 0.1);
    expect(v.closing).toHaveLength(0);
    v.update(carAt(2000, 0), 0.1);
    v.update(carAt(0, 0), 0.1);
    expect(v.closing).toHaveLength(1);
    // Laid with a train already on it: no bell.
    v.setCrossings([{ x: 0, z: 0, y: 0, gates, squares: [] }, { x: 5, z: 0, y: 0, gates, squares: [] }]);
    v.update(carAt(0, 0), 0.1);
    expect(v.closing).toHaveLength(0);
  });

  it("tells road vehicles a crossing is shut while a train is near and until its arms are back up", () => {
    const v = new CrossingsView(mats);
    const gates = [
      { x: -44, z: 30, y: 0, dx: 1, dz: 0, ax: 0, az: -1 },
      { x: 44, z: -30, y: 0, dx: -1, dz: 0, ax: 0, az: 1 },
    ];
    v.setCrossings([{ x: 0, z: 0, y: 0, gates, squares: [7, 8] }]);
    expect(v.shutAt(7)).toBe(false);
    v.update(carAt(0, 100), 0.05);
    expect(v.shutAt(7) && v.shutAt(8)).toBe(true);
    // (Another square: no crossing's.)
    expect(v.shutAt(9)).toBe(false);
    for (let i = 0; i < 20; i++) v.update(carAt(0, 0), 0.1);
    // The train gone: shut while the arms rise, open once they're up.
    v.update(carAt(0, 5000), 0.1);
    expect(v.shutAt(7)).toBe(true);
    for (let i = 0; i < 20; i++) v.update(carAt(0, 5000), 0.1);
    expect(v.shutAt(7)).toBe(false);
  });
});
