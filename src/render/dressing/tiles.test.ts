import { Group, Mesh, PerspectiveCamera } from "three";
import { describe, expect, it } from "vitest";
import { PLOT_CELLS, PLOT_DEPTH, PLOT_WIDTH, type Town } from "../../landscape";
import { cullTiles, detailReach, plotRect, setCullRects, tileAt, townTilesOf } from "./tiles";

/** A camera low over (x, z), looking straight down from `height`, seeing a small patch. */
function cameraOver(x: number, z: number, height: number): PerspectiveCamera {
  const camera = new PerspectiveCamera(20, 1, 10, 100000);
  camera.position.set(x, height, z);
  camera.lookAt(x, 0, z);
  camera.updateMatrixWorld();
  return camera;
}

describe("culling tiles", () => {
  it("shows a plot seen only in its middle, far from its corners", () => {
    const root = new Group();
    const plot = new Group();
    setCullRects(plot, [plotRect({ px: 0, pz: 0 })], 100);
    root.add(plot);
    // Over the plot's middle, seeing a few hundred mm round it: no corner is anywhere near the view.
    cullTiles([root], cameraOver(PLOT_WIDTH / 2, PLOT_DEPTH / 2, 1500), 5000, detailReach(1500));
    expect(plot.visible).toBe(true);
    // Over the next plot along: hidden.
    cullTiles([root], cameraOver(PLOT_WIDTH * 1.6, PLOT_DEPTH / 2, 1500), 5000, detailReach(1500));
    expect(plot.visible).toBe(false);
  });

  it("shows things only seen close up within the detail reach, which grows with the zoom", () => {
    const root = new Group();
    const core = new Group();
    setCullRects(core, [plotRect({ px: 0, pz: 0 })], 100);
    core.userData.nearOnly = true;
    root.add(core);
    const over = (height: number) => cullTiles([root], cameraOver(PLOT_WIDTH / 2, PLOT_DEPTH / 2, height), 50000, detailReach(height));
    over(5000);
    expect(core.visible).toBe(true);
    over(12000);
    expect(core.visible).toBe(true);
    cullTiles([root], cameraOver(PLOT_WIDTH / 2, PLOT_DEPTH / 2, 12000), 50000, detailReach(2000));
    expect(core.visible).toBe(false);
  });

  it("a still tile hidden keeps its matrices: worked out once more, then not till it's shown", () => {
    const root = new Group();
    const plot = new Group();
    setCullRects(plot, [plotRect({ px: 0, pz: 0 })], 100);
    const thing = new Mesh();
    thing.position.set(10, 0, 0);
    plot.add(thing);
    root.add(plot);
    cullTiles([root], cameraOver(PLOT_WIDTH * 1.6, PLOT_DEPTH / 2, 1500), 5000, detailReach(1500), true);
    expect(plot.visible).toBe(false);
    // (Built and hidden in one frame: its matrices still made.)
    root.updateMatrixWorld();
    expect(thing.matrixWorld.elements[12]).toBe(10);
    thing.position.x = 20;
    root.updateMatrixWorld();
    expect(thing.matrixWorld.elements[12]).toBe(10);
    // Shown: up to date.
    cullTiles([root], cameraOver(PLOT_WIDTH / 2, PLOT_DEPTH / 2, 1500), 5000, detailReach(1500), true);
    expect(plot.visible).toBe(true);
    root.updateMatrixWorld();
    expect(thing.matrixWorld.elements[12]).toBe(20);
  });

  it("a tile with a coarse far version draws it beyond its reach, and the fine one nearer", () => {
    const root = new Group();
    const tile = new Group();
    const near = new Group();
    const far = new Group();
    tile.add(near, far);
    setCullRects(tile, [plotRect({ px: 0, pz: 0 })], 100);
    let coarse = false;
    tile.userData.lod = { near, far };
    tile.userData.lodReach = 3000;
    tile.userData.coarse = { reach: 6500, set: (on: boolean) => (on === coarse ? false : ((coarse = on), true)) };
    root.add(tile);
    const over = (height: number) => cullTiles([root], cameraOver(PLOT_WIDTH / 2, PLOT_DEPTH / 2, height), 50000, detailReach(height));
    over(2000);
    expect([near.visible, coarse]).toEqual([true, false]);
    over(4000);
    expect([far.visible, coarse]).toEqual([true, false]);
    expect(over(9000)).toBe(true);
    expect([far.visible, coarse]).toEqual([true, true]);
    over(4000);
    expect(coarse).toBe(false);
  });
});

describe("the tiles a land edit redraws for its towns", () => {
  // A town whose centre is in one tile, with a square (a green a house left) in a plot of another.
  const town = { centre: { x: 10, z: 10 }, cells: [5 * PLOT_CELLS + 3], buildings: [{ cells: [7 * PLOT_CELLS + 1] }] } as unknown as Town;

  it("an edit in a plot with a town's square (or one of its houses') redraws the town's own tile: its greens are drawn there", () => {
    expect([...townTilesOf([town], [5])]).toEqual([tileAt(10, 10)]);
    expect([...townTilesOf([town], [7])]).toEqual([tileAt(10, 10)]);
  });

  it("an edit away from every town's squares redraws no town", () => {
    expect(townTilesOf([town], [4, 6]).size).toBe(0);
  });
});

