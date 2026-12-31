import { describe, expect, it } from "vitest";
import USER_MAP from "../../docs/agents/reports/2026-11-30-summit-halt-not-a-stop.txt?raw";
import { isWater, SURF_RIVER, SURF_SEA } from "../landscape";
import { loadBugMap } from "../play/bugmap";
import { BOAT_HULL, berthFor, hullFits, hullOnWater, hullPoints, QUAY_FACE, SHIP_HULL } from "./berth";
import { harbourCourse, poseOn } from "./boat-course";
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

  it("sailing in and out, a ship clears the quay it lies at and turns steadily, and lies parallel at its berth", () => {
    // (2026-12-31: turned by its own length, a ship swung its stern through the office and the derrick's foot.)
    const w = coastWorld();
    const row: string[] = [];
    for (const [hull, turn] of [[SHIP_HULL, 1.2], [BOAT_HULL, 3]] as const) {
      let over = 0;
      let worst = 0;
      for (const pose of harbourSites(w)) {
        const ways = harbourWays(w.landscape, w.layout, pose, hull)!;
        const c = Math.cos(pose.heading);
        const s = Math.sin(pose.heading);
        for (const leaving of [false, true]) {
          // (Backing out, a boat keeps its heading till it's clear: `BoatsView`'s.)
          if (leaving && !ways.berth!.depart) continue;
          const course = harbourCourse(leaving ? ways.out : ways.in, hull.len, leaving);
          const at = poseOn(course, leaving ? 0 : course.length);
          expect(Math.hypot(at.x - ways.berth!.x, at.z - ways.berth!.z)).toBeLessThan(0.01);
          expect(alongside(at.heading, pose), "parallel at its berth").toBe(true);
          let last = Number.NaN;
          for (let d = 0; d <= course.length; d += 3) {
            const q = poseOn(course, d);
            if (d > 0) worst = Math.max(worst, (Math.abs(q.heading - last) * 180) / Math.PI / 3);
            last = q.heading;
            for (const h of hullPoints(q, q.heading, hull, 40)) {
              const t = (h.x - pose.x) * c + (h.z - pose.z) * s;
              const l = -(h.x - pose.x) * s + (h.z - pose.z) * c;
              if (t > 10 && t < 206 && l > 0) over = Math.max(over, QUAY_FACE - l);
            }
          }
        }
      }
      row.push(`${hull.len}: ${over.toFixed(1)} mm over the quay, ${worst.toFixed(2)} degrees a mm`);
      // (17 mm at most before, by its box: its bow and stern are rounder. A rowing boat's way itself crosses some quays.)
      if (hull === SHIP_HULL) expect(over, row.join("; ")).toBeLessThan(18);
      expect(worst, row.join("; ")).toBeLessThan(turn);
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
