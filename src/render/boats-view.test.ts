import { PerspectiveCamera } from "three";
import { describe, expect, it } from "vitest";
import { BoatsView, FLOAT_Y } from "./boats-view";
import type { PropLibrary } from "./props/library";

/** A library whose boat model comes when `release` is called (no parts: nothing to draw, just a place). */
function slowLibrary(): { library: PropLibrary; release: () => Promise<void> } {
  const waiting: (() => void)[] = [];
  const library = {
    load: () => new Promise((done) => waiting.push(() => done({ parts: [] }))),
  } as unknown as PropLibrary;
  return {
    library,
    release: async () => {
      for (const w of waiting.splice(0)) w();
      await new Promise((r) => setTimeout(r, 0));
    },
  };
}

/** A camera at the origin looking along +x (or -x). */
function camera(lookX: number): PerspectiveCamera {
  const c = new PerspectiveCamera(50, 1, 1, 5000);
  c.position.set(0, 200, 0);
  c.lookAt(lookX * 2000, 0, 0);
  c.updateMatrixWorld();
  return c;
}

const WAY = [
  { x: 2000, z: 0 },
  { x: 1000, z: 0 },
];

describe("boats", () => {
  it("a boat sailing out of view asks for no frames; in view, it does", async () => {
    const { library, release } = slowLibrary();
    const boats = new BoatsView(library, () => {});
    boats.arrive(1, WAY, 60);
    await release();
    expect(boats.count).toBe(1);
    const away = camera(-1);
    boats.update(away); // (the frame it went out of view)
    expect(boats.update(away)).toBe(false);
    expect(boats.update(camera(1))).toBe(true);
  });

  it("a boat calling out of view asks for no frame at all: in, tied up, away and gone; its shadow is put right later", async () => {
    const { library, release } = slowLibrary();
    let now = 0;
    let asked = 0;
    const boats = new BoatsView(library, () => asked++, () => now);
    const run = (look: PerspectiveCamera, until: number) => {
      let drawn = 0;
      for (; now <= until; now++) if (boats.update(look)) drawn++;
      return drawn;
    };
    const call = async (look: PerspectiveCamera) => {
      const t0 = now;
      boats.arrive(1, WAY, 10);
      await release();
      let drawn = run(look, t0 + 12);
      boats.leave(1, [...WAY].reverse(), 10);
      drawn += run(look, t0 + 25);
      expect(boats.count).toBe(0);
      return drawn;
    };
    expect(await call(camera(-1))).toBe(0);
    expect(asked).toBe(0);
    expect(boats.shadowsStale).toBe(true);
    // In view: frames from the first look, one once it's tied up, and one once it's gone.
    expect(await call(camera(1))).toBeGreaterThan(10);
    expect(asked).toBe(2);
  });

  it("a boat setting out in view while the game's paused is drawn there, once", async () => {
    const { library, release } = slowLibrary();
    const boats = new BoatsView(library, () => {}, () => 5);
    boats.arrive(1, WAY, 60);
    await release();
    expect(boats.update(camera(1))).toBe(true);
    expect(boats.update(camera(1))).toBe(false);
  });

  it("a boat that's gone (its harbour taken up) goes at once, even mid-way in", async () => {
    const { library, release } = slowLibrary();
    const boats = new BoatsView(library, () => {});
    boats.arrive(1, WAY, 60);
    await release();
    boats.remove(1);
    expect(boats.count).toBe(0);
    expect(boats.update(camera(1))).toBe(false);
  });

  it("a boat still loading when its harbour goes, or the map changes, never turns up", async () => {
    const { library, release } = slowLibrary();
    const boats = new BoatsView(library, () => {});
    boats.arrive(1, WAY, 60);
    boats.remove(1);
    boats.arrive(2, WAY, 60);
    boats.clear();
    await release();
    expect(boats.count).toBe(0);
    // A second call for the same harbour while the first loads: one boat.
    boats.arrive(3, WAY, 60);
    boats.arrive(3, WAY, 60);
    await release();
    expect(boats.count).toBe(1);
  });

  it("sails by game time: paused, it holds still and asks for no frames; at 3×, it ties up on the timetable", async () => {
    const { library, release } = slowLibrary();
    let now = 100;
    const boats = new BoatsView(library, () => {}, () => now);
    boats.arrive(1, WAY, 12);
    // (Its model takes a moment to come: it's timed from the arrival all the same.)
    now = 103;
    await release();
    const eye = camera(1);
    boats.update(eye);
    const boat = (boats as unknown as { group: { children: { position: { x: number } }[] } }).group.children[0];
    const x = boat.position.x;
    expect(x).toBeLessThan(2000);
    expect(x).toBeGreaterThan(1000);
    // Paused: game time stands still, so does the boat, and no frame is asked for.
    expect(boats.update(eye)).toBe(false);
    expect(boat.position.x).toBe(x);
    // 12 game seconds after it set out (4 s at 3×): at the quay, done sailing.
    now = 112;
    boats.update(eye);
    expect(boat.position.x).toBeCloseTo(1000);
    expect(boats.update(eye)).toBe(false);
  });

  it("a cargo ship launched at a shipyard sets out once its slide is done (game time), afloat from the yard, turning from broadside", async () => {
    const { library, release } = slowLibrary();
    let now = 100;
    const boats = new BoatsView(library, () => {}, () => now);
    // From the yard's ways (x 1000, lying along z: heading π/2) to the quay at x 2000.
    const way = [
      { x: 1000, z: 0 },
      { x: 2000, z: 0 },
    ];
    boats.arrive(1, way, 20, true, 3, Math.PI / 2);
    await release();
    const ship = boats.group.children[0];
    const look = camera(1);
    // Its slide not done: unseen, and nothing to draw (nor while paused: the clock standing still).
    expect(ship.visible).toBe(false);
    now = 102;
    expect(boats.update(look)).toBe(false);
    expect(ship.visible).toBe(false);
    // The slide done: there at the ways, afloat (not under the sea, as a boat coming in from beyond is), broadside.
    now = 103;
    expect(boats.update(look)).toBe(true);
    expect(ship.visible).toBe(true);
    expect(ship.position.x).toBeCloseTo(1000);
    expect(ship.position.y).toBeCloseTo(FLOAT_Y);
    expect(Math.abs(Math.abs(ship.rotation.y) - Math.PI / 2)).toBeLessThan(1e-6);
    // Paused: it holds still.
    expect(boats.update(look)).toBe(false);
    // Under way: turned to its way, moving on to the quay.
    now = 113;
    boats.update(look);
    expect(ship.rotation.y).toBeCloseTo(0);
    expect(ship.position.x).toBeGreaterThan(1100);
    expect(ship.position.x).toBeLessThan(2000);
  });
});
