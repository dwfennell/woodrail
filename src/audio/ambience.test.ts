import { PerspectiveCamera } from "three";
import { beforeEach, describe, expect, it } from "vitest";
import { CELL, FEAT_BUILDING, FEAT_DEPOT, FEAT_FIELD, FEAT_TREE, gridWithPlots, type LandscapeGrid, SURF_RIVER, SURF_SEA } from "../landscape/grid";
import { AmbientEye } from "../render/ambient";
import { Ambience, LOOK_MS, mixOf, REST_MS } from "./ambience";
import { PLACES, type Place } from "./clips";

let grid: LandscapeGrid;
let camera: PerspectiveCamera;
let eye: AmbientEye;
let game: { camera: PerspectiveCamera; eye: AmbientEye; landscape: { grid: LandscapeGrid }; paused: boolean };
let level: Record<Place, number>;
let calls: number;
let audio: { touchedAt: number; setPlace(p: Place, l: number): void; setDistance(far: number): void };
let distance: number;
let ambience: Ambience;

/** Look down at (x, z) from `high` mm up. */
function look(x: number, z: number, high: number): void {
  camera.position.set(x, high, z + high * 0.6);
  camera.lookAt(x, 0, z);
  camera.updateMatrixWorld();
  eye.set(camera, 844);
}
/** Fill the squares within `r` of the one at (x, z). */
function fill(x: number, z: number, r: number, set: (i: number) => void): void {
  for (let c = -r; c <= r; c++) for (let q = -r; q <= r; q++) {
    const i = grid.cellAtWorld(x + c * CELL, z + q * CELL);
    if (i !== -1) set(i);
  }
  grid.touch();
}

beforeEach(() => {
  grid = gridWithPlots(0, 0, 3, 3);
  camera = new PerspectiveCamera(30, 390 / 844, 1, 50000);
  eye = new AmbientEye();
  game = { camera, eye, landscape: { grid }, paused: false };
  level = Object.fromEntries(PLACES.map((p) => [p, 0])) as Record<Place, number>;
  calls = 0;
  audio = { touchedAt: 0, setDistance: (far) => void (distance = far), setPlace: (p, l) => (calls++, void (level[p] = l)) };
  ambience = new Ambience(game, audio);
  look(1500, 1500, 1800);
});

describe("the background follows what's in view", () => {
  it("open grass: the meadow, and nothing else", () => {
    ambience.frame(0, true);
    expect(level.meadow).toBe(1);
    for (const p of PLACES) if (p !== "meadow") expect(level[p], p).toBe(0);
  });

  it("each kind of place is heard where it is, over a softer meadow, and not from elsewhere", () => {
    const at: [Place, (i: number) => void][] = [
      ["water", (i) => (grid.surface[i] = SURF_RIVER)],
      ["harbour", (i) => (grid.surface[i] = SURF_SEA)],
      ["woods", (i) => (grid.feature[i] = FEAT_TREE)],
      ["farm", (i) => (grid.feature[i] = FEAT_FIELD)],
      ["town", (i) => (grid.feature[i] = FEAT_BUILDING)],
      ["works", (i) => (grid.feature[i] = FEAT_DEPOT)],
    ];
    at.forEach(([, set], k) => fill(1000 + (k % 3) * 2200, 1000 + Math.floor(k / 3) * 2200, 6, set));
    at.forEach(([place], k) => {
      look(1000 + (k % 3) * 2200, 1000 + Math.floor(k / 3) * 2200, 1000);
      ambience.frame(k * 1000, true);
      expect(level[place], place).toBeGreaterThan(0.6);
      expect(level.meadow).toBeGreaterThan(0.5);
      for (const [other] of at) if (other !== place) expect(level[other], `${other} at ${place}`).toBeLessThan(level[place]);
    });
  });

  it("zoomed right out, places are faint and the meadow is still there", () => {
    fill(3000, 2500, 40, (i) => (grid.surface[i] = SURF_RIVER));
    look(3000, 2500, 1500);
    ambience.frame(0, true);
    const near = level.water;
    expect(distance).toBeLessThan(0.2);
    look(3000, 2500, 20000);
    ambience.frame(1000, true);
    expect(level.water).toBeLessThan(near * 0.5);
    expect(level.meadow).toBeGreaterThan(0.4);
    expect(distance).toBeGreaterThan(0.9);
  });

  it("nothing seen of the land (all sky or sea beyond the map) is just the meadow", () => {
    const out = { ...level };
    expect(mixOf(grid, [-1, -1], 1, out).meadow).toBe(1);
    expect(mixOf(grid, [], 1, out).meadow).toBe(1);
  });
});

describe("it costs nothing when nothing changes, and rests when nobody's there", () => {
  it("a still view over unchanged land is looked at once; a moving one a few times a second", () => {
    for (let t = 0; t < 10_000; t += 33) ambience.frame(t, true);
    expect(calls).toBe(PLACES.length);
    let x = 1500;
    for (let t = 10_000; t < 11_000; t += 33) {
      look((x += 10), 1500, 1800);
      ambience.frame(t, true);
    }
    expect(calls).toBeLessThanOrEqual(PLACES.length * (2 + 1000 / LOOK_MS));
    expect(calls).toBeGreaterThan(PLACES.length * 3);
  });

  it("changed land is heard: a wood planted in view", () => {
    ambience.frame(0, true);
    fill(1500, 1500, 5, (i) => (grid.feature[i] = FEAT_TREE));
    ambience.frame(LOOK_MS, true);
    expect(level.woods).toBeGreaterThan(0.3);
  });

  it("paused: silent, and back when it runs again", () => {
    ambience.frame(0, true);
    game.paused = true;
    ambience.frame(100, true);
    for (const p of PLACES) expect(level[p]).toBe(0);
    const n = calls;
    ambience.frame(200, true);
    expect(calls).toBe(n);
    game.paused = false;
    ambience.frame(300, true);
    expect(level.meadow).toBe(1);
  });

  it("left alone with no train running, it fades after a while; a touch, a camera move or a train brings it back", () => {
    ambience.frame(0, false);
    ambience.frame(REST_MS - 1, false);
    expect(level.meadow).toBe(1);
    ambience.frame(REST_MS + 1, false);
    expect(level.meadow).toBe(0);
    audio.touchedAt = REST_MS + 500;
    ambience.frame(REST_MS + 501, false);
    expect(level.meadow).toBe(1);
    ambience.frame(REST_MS * 3, false);
    expect(level.meadow).toBe(0);
    look(1600, 1500, 1800);
    ambience.frame(REST_MS * 3 + 1, false);
    expect(level.meadow).toBe(1);
    ambience.frame(REST_MS * 5, false);
    ambience.frame(REST_MS * 5 + 1, true);
    expect(level.meadow).toBe(1);
    ambience.frame(REST_MS * 9, true); // watching trains go round: it stays
    expect(level.meadow).toBe(1);
    ambience.frame(REST_MS * 10 - 1, false); // the last train stopped: not cut off with it
    expect(level.meadow).toBe(1);
    ambience.frame(REST_MS * 10 + 1, false);
    expect(level.meadow).toBe(0);
  });
});
