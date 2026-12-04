import { expect } from "vitest";
import { isWater, SURF_RIVER, SURF_SEA } from "../landscape";
import { LANDING_MOOR, waterAt } from "./boats";
import { QUAY } from "./harbours";
import { siteWhy } from "./industries";
import { buildStarterWorld, createWorld, landForSale, plotsForSale, unlockPlot, type World } from "./world";

// Helpers for the tests of harbours (not part of the game).

/** The starter map with its coast plot bought. */
export function coastWorld(): World {
  const w = buildStarterWorld();
  const p = plotsForSale(w.landscape).find((q) => {
    const g = landForSale(w.landscape, q.px, q.pz).grid;
    let sea = false;
    g.forEachCell((i) => {
      if (g.surface[i] === SURF_SEA) sea = true;
    });
    return sea;
  })!;
  expect(unlockPlot(w, p.px, p.pz)).not.toBeNull();
  return w;
}

/** A pose for a harbour on this land: its site rule met, its quay on the water (the sea, or a river). */
export function harbourSite(w: World, water = SURF_SEA): { x: number; z: number; heading: number } {
  const g = w.landscape.grid;
  let found: { x: number; z: number; heading: number } | null = null;
  g.forEachCell((i, col, row) => {
    if (found || g.surface[i] !== water) return;
    for (const heading of [0, Math.PI / 2, Math.PI, -Math.PI / 2]) {
      // The quay's point on this sea square: the piece stands back from it, on the land.
      const c = Math.cos(heading);
      const s = Math.sin(heading);
      const qx = g.centreX(col);
      const qz = g.centreZ(row);
      const pose = { x: qx - c * QUAY.t + s * QUAY.l, z: qz - s * QUAY.t - c * QUAY.l, heading };
      const under = g.cellAtWorld(pose.x + c * 108, pose.z + s * 108);
      if (under === -1 || isWater(g.surface[under])) continue;
      if (siteWhy(w.landscape, "depot-harbour", pose) === null) {
        found = pose;
        return;
      }
    }
  });
  expect(found).not.toBeNull();
  return found!;
}

/**
 * Seed 6's map, whose river runs into the sea once its coast plot is bought; seed 1's doesn't (its rivers leave the
 * land on other sides). For tugs at the harbour (spec 2026-11-30-seaport-control.md §2).
 */
export const RIVER_SEA_SEED = 6;
export const RIVER_NOT_TO_SEA_SEED = 1;

/** A map of `seed` with its plots bought the player's way (`unlockPlot`), the first plot for sale each time, till one with the sea is. */
export function seaWorld(seed = RIVER_SEA_SEED): World {
  const w = createWorld(seed, false);
  for (let round = 0; round < 3; round++) {
    const plots = plotsForSale(w.landscape);
    const coast = plots.find((q) => {
      const g = landForSale(w.landscape, q.px, q.pz).grid;
      let sea = false;
      g.forEachCell((i) => {
        if (g.surface[i] === SURF_SEA) sea = true;
      });
      return sea;
    });
    expect(unlockPlot(w, (coast ?? plots[0]).px, (coast ?? plots[0]).pz)).not.toBeNull();
    if (coast) return w;
  }
  throw new Error("no coast plot");
}

/**
 * A pose for a river landing on this land: its site rule met, its jetty over a river square on water `region`
 * (`waterAt`; any: −1), at least `away` mm from `from` if given.
 */
export function landingSite(w: World, region = -1, from?: { x: number; z: number }, away = 0): { x: number; z: number; heading: number } {
  const g = w.landscape.grid;
  let found: { x: number; z: number; heading: number } | null = null;
  g.forEachCell((i, col, row) => {
    if (found || g.surface[i] !== SURF_RIVER) return;
    const x = g.centreX(col);
    const z = g.centreZ(row);
    if (region !== -1 && waterAt(w.landscape, { x, z }) !== region) return;
    if (from && Math.hypot(x - from.x, z - from.z) < away) return;
    for (const heading of [0, Math.PI / 2, Math.PI, -Math.PI / 2]) {
      const c = Math.cos(heading);
      const s = Math.sin(heading);
      // The jetty's mooring (`LANDING_MOOR`) on this river square: the piece stands back from it, on the bank.
      const pose = { x: x - c * LANDING_MOOR.t + s * LANDING_MOOR.l, z: z - s * LANDING_MOOR.t - c * LANDING_MOOR.l, heading };
      if (siteWhy(w.landscape, "kit-landing", pose) === null) {
        found = pose;
        return;
      }
    }
  });
  expect(found).not.toBeNull();
  return found!;
}
