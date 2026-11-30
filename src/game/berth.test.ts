import { describe, expect, it } from "vitest";
import USER_MAP from "../../docs/agents/reports/2026-11-30-summit-halt-not-a-stop.txt?raw";
import { isWater, SURF_RIVER, SURF_SEA } from "../landscape";
import { loadBugMap } from "../play/bugmap";
import { BOAT_HULL, berthFor, hullFits, hullOnWater, SHIP_HULL } from "./berth";
import { depotPoint, harbourWays, QUAY } from "./harbours";
import { coastWorld } from "./harbours-testing";
import { siteWhy } from "./industries";
import type { World } from "./world";

/** Every pose a harbour could stand at on this land, its quay on `water`. */
function harbourSites(w: World, water = SURF_SEA): { x: number; z: number; heading: number }[] {
  const g = w.landscape.grid;
  const out: { x: number; z: number; heading: number }[] = [];
  g.forEachCell((i, col, row) => {
    if (g.surface[i] !== water) return;
    for (const heading of [0, Math.PI / 2, Math.PI, -Math.PI / 2]) {
      const c = Math.cos(heading);
      const s = Math.sin(heading);
      const pose = { x: g.centreX(col) - c * QUAY.t + s * QUAY.l, z: g.centreZ(row) - s * QUAY.t - c * QUAY.l, heading };
      const under = g.cellAtWorld(pose.x + c * 108, pose.z + s * 108);
      if (under === -1 || isWater(g.surface[under])) continue;
      if (siteWhy(w.landscape, "depot-harbour", pose) === null) out.push(pose);
    }
  });
  return out;
}

/** Is a heading along the track's line (either way)? */
const alongside = (heading: number, pose: { heading: number }) => Math.abs(Math.sin(heading - pose.heading)) < 1e-6;

describe("berths (2026-11-30: \"docking looks pretty trash too\")", () => {
  it("the user's lighthouse harbour: the ship lay up the beach; now alongside the quay, on water, clear of track", async () => {
    const { world: w } = await loadBugMap(USER_MAP);
    const d = [...w.economy.allDepots()].find((x) => x.role === "harbour")!;
    const pose = w.layout.getPiece(d.pieceId)!.pose;
    // The old mooring, its middle at the quay's point: on land whichever way it faced.
    const q = depotPoint(pose, QUAY.t, QUAY.l);
    for (const h of [0, Math.PI / 2, Math.PI, -Math.PI / 2]) expect(hullOnWater(w.landscape, q, h, SHIP_HULL)).toBe(false);
    const t0 = performance.now();
    const b = berthFor(w.landscape, w.layout, pose, SHIP_HULL)!;
    const ms = performance.now() - t0;
    expect(b).not.toBeNull();
    expect(hullFits(w.landscape, w.layout, b, b.heading, SHIP_HULL)).toBe(true);
    expect(alongside(b.heading, pose)).toBe(true);
    expect(hullFits(w.landscape, w.layout, b.approach, b.heading, SHIP_HULL)).toBe(true);
    // (Worked out when a boat sets out, and kept till the land or track changes: cheap enough on a big map.)
    expect(ms).toBeLessThan(200);
    // Its ways end and start at the berth.
    const ways = harbourWays(w.landscape, w.layout, pose, SHIP_HULL)!;
    expect(ways.in[ways.in.length - 1]).toEqual({ x: b.x, z: b.z });
    expect(ways.out[0]).toEqual({ x: b.x, z: b.z });
  });

  it("at every harbour site on a coast, the ship and the rowing boat tie up alongside, on water, clear of track", () => {
    const w = coastWorld();
    const sites = harbourSites(w);
    expect(sites.length).toBeGreaterThan(20);
    for (const pose of sites) {
      for (const hull of [SHIP_HULL, BOAT_HULL]) {
        const b = berthFor(w.landscape, w.layout, pose, hull);
        expect(b, JSON.stringify(pose)).not.toBeNull();
        expect(hullFits(w.landscape, w.layout, b!, b!.heading, hull)).toBe(true);
        expect(alongside(b!.heading, pose)).toBe(true);
      }
    }
  });

  it("a berth keeps clear of track laid out over the water", () => {
    const w = coastWorld();
    const pose = harbourSites(w)[0];
    const b = berthFor(w.landscape, w.layout, pose, SHIP_HULL)!;
    // A straight laid right where it lay (as a bridge out over the water would be).
    w.layout.addPiece("straight-216", { x: b.x - Math.cos(b.heading) * 108, z: b.z - Math.sin(b.heading) * 108, heading: b.heading });
    expect(hullFits(w.landscape, w.layout, b, b.heading, SHIP_HULL)).toBe(false);
    const again = berthFor(w.landscape, w.layout, pose, SHIP_HULL)!;
    expect(again).not.toBeNull();
    expect(hullFits(w.landscape, w.layout, again, again.heading, SHIP_HULL)).toBe(true);
    expect(Math.hypot(again.x - b.x, again.z - b.z)).toBeGreaterThan(10);
  });

  it("a river harbour's rowing boat ties up alongside its quay", () => {
    const w = coastWorld();
    const sites = harbourSites(w, SURF_RIVER);
    expect(sites.length).toBeGreaterThan(0);
    let fit = 0;
    for (const pose of sites) {
      const b = berthFor(w.landscape, w.layout, pose, BOAT_HULL);
      if (!b) continue;
      fit++;
      expect(hullFits(w.landscape, w.layout, b, b.heading, BOAT_HULL)).toBe(true);
    }
    expect(fit).toBe(sites.length);
  });
});
