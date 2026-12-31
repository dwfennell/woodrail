import { BoxGeometry, type Mesh, MeshBasicMaterial } from "three";
import { expect, test } from "vitest";
import { landingSite, seaWorld } from "../game/harbours-testing";
import { syncIndustries } from "../game/world";
import type { PropLibrary } from "./props/library";
import { YardsView } from "./yards-view";

/** A hull on the slip stays drawn while track is dragged elsewhere, and goes with its yard, never gone for a frame. */
test("a hull on the ways is kept while track moves, and moves with its yard", async () => {
  const w = seaWorld();
  const yard = w.layout.addPiece("kit-boatyard", landingSite(w), 0);
  syncIndustries(w, true);
  const d = w.economy.depotAtPiece(yard)!;
  const loose = w.layout.addPiece("straight-216", { x: 20000, z: 20000, heading: 0 });
  w.economy.yardOrders.set(d.id, { build: "tug", got: {} });
  const library = { load: async () => ({ parts: [{ geometry: new BoxGeometry(1, 1, 1), material: new MeshBasicMaterial() }] }) } as unknown as PropLibrary;
  const view = new YardsView(library, () => {});
  const hulls = () => {
    view.update(w);
    let n = 0;
    view.group.traverse((o) => (n += (o as Mesh).isMesh ? 1 : 0));
    return n;
  };
  hulls();
  await new Promise((r) => setTimeout(r, 10));
  const drawn = hulls();
  expect(drawn).toBeGreaterThan(0);
  for (let k = 1; k < 4; k++) {
    w.layout.nudgePieces(new Map([[loose, { x: 20000 + k, z: 20000, heading: 0 }]]), true);
    expect(hulls()).toBe(drawn);
  }
  const was = view.group.children[0].position.x;
  const pose = w.layout.getPiece(yard)!.pose;
  w.layout.nudgePieces(new Map([[yard, { ...pose, x: pose.x + 50 }]]), true);
  expect(hulls()).toBe(drawn);
  expect(view.group.children[0].position.x - was).toBeCloseTo(50);
});
