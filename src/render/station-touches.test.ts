import { BoxGeometry, MeshBasicMaterial, type Mesh } from "three";
import { describe, expect, it, vi } from "vitest";

// The doll models come from Blender files the unit tests don't load: boxes stand in, four painted and one of bare wood.
const lacquers = ["#c8442f", "#2a2b2e", "#f0d0a0", "#101010"].map((c) => {
  const m = new MeshBasicMaterial();
  m.userData.paintColor = c;
  return m;
});
const naturalWood = new MeshBasicMaterial();
vi.mock("./blender-models", () => ({ partPieces: () => [...lacquers, naturalWood].map((m) => [new BoxGeometry(4, 18, 4), m]) }));

const { SHADOW_PROXY_LAYER } = await import("./dressing/blocks");
const { StationTouchesView } = await import("./station-touches");

const town = { id: 1, name: "Elderwick", station: { x: 0, z: 0, heading: 0 }, upgraded: "kit-two-platform-station" } as never;
const paint = new MeshBasicMaterial();
const mats = { naturalWood, paint, lacquer: () => new MeshBasicMaterial() } as never;

function view(calm = false, seen = () => true) {
  const held: (number | null)[] = [];
  const v = new StationTouchesView(
    mats,
    {
      townAt: (pieceId) => (pieceId === 2 ? town : undefined),
      carPoint: () => ({ x: 100, y: 0, z: 0 }),
      trainPoint: () => ({ x: 100, y: 0, z: 0 }),
      waitingShown: () => 5,
      holdWaiting: (_t, from) => held.push(from),
      seen,
    },
    () => calm,
  );
  return { v, held };
}
const run = (v: InstanceType<typeof StationTouchesView>, seconds: number) => {
  let moving = 0;
  for (let k = 0; k < seconds * 30; k++) if (v.update(1 / 30) === "moving") moving++;
  return moving;
};

describe("station touches (the view)", () => {
  it("a stop: the top of the queue leans toward the train, one hops on, one off; set off, all back in the batch", () => {
    const { v, held } = view();
    v.event("halted", 2, 1, 7);
    expect(v.state().visits[0].dolls).toHaveLength(4);
    expect(held).toEqual([1]);
    expect(run(v, 1)).toBeGreaterThan(0);
    expect(v.state().visits[0].dolls.every((d) => d.lean > 0.15)).toBe(true);
    // Still: no frames asked for, and not stepped again till the next event.
    expect(v.update(1 / 30)).toBe("idle");
    expect(v.busy).toBe(false);
    v.event("off", 2, 1, 7);
    v.event("on", 2, 1, 7);
    const modes = v.state().visits[0].dolls.map((d) => d.mode);
    expect(modes).toContain("on");
    expect(modes).toContain("off");
    run(v, 3);
    expect(v.state().visits[0].dolls).toHaveLength(3);
    v.event("left", 2, 1, -1);
    run(v, 2);
    expect(v.state().visits).toEqual([]);
    expect(held[held.length - 1]).toBe(null);
    expect(v.busy).toBe(false);
  });

  it("a whole visit and the next one's halt heard in one frame (stepped while paused): the new stop is shown", () => {
    const { v } = view();
    v.event("halted", 2, 1, 7);
    for (let k = 0; k < 5; k++) v.event("on", 2, 1, 7);
    v.event("left", 2, 1, -1);
    v.event("halted", 1, 2, 7);
    v.event("halted", 2, 3, 7);
    v.update(1 / 30);
    expect(v.state().visits).toHaveLength(1);
    expect(v.state().visits[0].dolls.length).toBeGreaterThan(0);
  });

  it("the same train back after setting off (heard together): stand-ins again from the people waiting now", () => {
    const { v } = view();
    v.event("halted", 2, 1, 7);
    for (let k = 0; k < 5; k++) v.event("on", 2, 1, 7);
    v.event("left", 2, 1, -1);
    v.event("halted", 2, 1, 7);
    v.update(1 / 30);
    const visit = v.state().visits[0];
    expect(visit.leaving).toBe(false);
    expect(visit.dolls.filter((d) => d.mode === "stand")).toHaveLength(4);
  });

  it("reduced motion: on board at once, no one shown getting off", () => {
    const { v } = view(true);
    v.event("halted", 2, 1, 7);
    v.event("on", 2, 1, 7);
    v.event("off", 2, 1, 7);
    v.update(1 / 30);
    expect(v.state().visits[0].dolls.map((d) => d.mode)).toEqual(["stand", "stand", "stand"]);
  });

  it("a person is two meshes (paint and bare wood) and one shadow, shared by everyone dressed alike, and kept after a stop", () => {
    const { v } = view();
    v.event("halted", 2, 1, 7);
    const dolls = v.group.children;
    expect(dolls).toHaveLength(4);
    let disposed = 0;
    for (const d of dolls) {
      const meshes = d.children as Mesh[];
      expect(meshes.filter((m) => !m.castShadow).map((m) => m.material)).toEqual([paint, naturalWood]);
      const casters = meshes.filter((m) => m.castShadow);
      expect(casters).toHaveLength(1);
      // On the shadow camera's layer alone, all five boxes of it.
      expect(casters[0].layers.mask).toBe(1 << SHADOW_PROXY_LAYER);
      expect(casters[0].geometry.index!.count).toBe(5 * 36);
      for (const m of meshes) m.geometry.addEventListener("dispose", () => disposed++);
    }
    const first = new Set(dolls.flatMap((d) => (d.children as Mesh[]).map((m) => m.geometry)));
    v.event("left", 2, 1, -1);
    run(v, 2);
    expect(v.group.children).toHaveLength(0);
    expect(disposed).toBe(0);
    v.event("halted", 2, 2, 7);
    for (const d of v.group.children) for (const m of d.children as Mesh[]) expect(first.has(m.geometry)).toBe(true);
  });

  it("a stop out of view asks for no frame, but goes on: its shadows stale, and all in place when the view comes to it", () => {
    let seen = false;
    const { v } = view(false, () => seen);
    v.event("halted", 2, 1, 7);
    expect(v.update(1 / 30)).toBe("idle");
    expect(v.busy).toBe(true);
    expect(v.shadowsStale).toBe(true);
    expect(run(v, 1)).toBe(0);
    expect(v.state().visits[0].dolls.every((d) => d.lean > 0.15)).toBe(true);
    // Set off unseen: over, no last frame asked for either.
    v.event("left", 2, 1, -1);
    for (let k = 0; k < 60; k++) expect(v.update(1 / 30)).toBe("idle");
    expect(v.state().visits).toEqual([]);
    // In view midway: frames from there on.
    v.event("halted", 2, 1, 7);
    v.update(1 / 30);
    v.shadowsStale = false;
    seen = true;
    expect(v.update(1 / 30)).toBe("moving");
    expect(v.shadowsStale).toBe(false);
  });
});
