import { describe, expect, it } from "vitest";
import { farPlots, farTowns, type Coast } from "../landscape";
import { connectorRef, isFarBridge, pieceOfRef, RISER_HEIGHT } from "../track";
import { bridgeLength, bridgeSpots, landSpots, layBridge, nearestSpot, spotOf } from "./far-bridge";
import { createWorld, plotsForSale, unlockPlot, type World } from "./world";

/** A map with all its land out to the coast, in front of the far shore: bought plot by plot, as a player does. */
export function toTheCoast(seed: number): World {
  const w = createWorld(seed);
  const c = w.landscape.coast as Coast;
  const want = farPlots(c).slice(0, 2).map((p) => (c.side === "n" || c.side === "s" ? { px: p.px, pz: c.plot } : { px: c.plot, pz: p.pz }));
  for (let n = 0; n < 12; n++) {
    const left = want.filter((p) => !w.landscape.grid.hasPlot(p.px, p.pz));
    if (left.length === 0) break;
    const near = plotsForSale(w.landscape).sort((a, b) => Math.min(...left.map((q) => Math.abs(q.px - a.px) + Math.abs(q.pz - a.pz))) - Math.min(...left.map((q) => Math.abs(q.px - b.px) + Math.abs(q.pz - b.pz))));
    unlockPlot(w, near[0].px, near[0].pz);
  }
  for (const p of want) expect(w.landscape.grid.hasPlot(p.px, p.pz)).toBe(true);
  return w;
}

const SEEDS = Array.from({ length: 24 }, (_, i) => i + 1);

describe("the Bridge to the Far Shore: where it stands", () => {
  it("every map has several places for it, on land both ends, in whole spans", () => {
    const few: string[] = [];
    for (const seed of SEEDS) {
      const w = toTheCoast(seed);
      const spots = landSpots(w.landscape);
      if (spots.length < 8) few.push(`${seed}: ${spots.length}`);
      const c = w.landscape.coast!;
      for (const s of spots) {
        expect(s.spans).toBeGreaterThanOrEqual(1);
        expect(s.spans).toBeLessThanOrEqual(12);
        expect(farPlots(c).slice(0, 2)).toContainEqual(s.plot);
        expect(farTowns(c, s.plot.px, s.plot.pz), "a town where it lands").toBe(1);
        expect(spotOf(w.landscape, s.pose)).toEqual(s);
      }
    }
    expect(few).toEqual([]);
  });

  it("not where the player's track is in the way; the nearest along the shore to a finger", () => {
    const w = toTheCoast(1);
    const all = bridgeSpots(w, () => undefined);
    const s = all[Math.floor(all.length / 2)];
    expect(nearestSpot(all, s.pose.x + Math.cos(s.pose.heading) * 500, s.pose.z + Math.sin(s.pose.heading) * 500)).toBe(s);
    w.layout.addPiece("bridge", { ...s.pose }, RISER_HEIGHT);
    expect(bridgeSpots(w, () => undefined)).not.toContainEqual(s);
  });
});

describe("its track", () => {
  it("two lines joined end to end, up a level and down again, signals each way along it", () => {
    const w = toTheCoast(1);
    const s = landSpots(w.landscape)[0];
    const ids = layBridge(w.layout, s);
    expect(ids).toHaveLength(2 * (s.spans + 2));
    const n = s.spans + 2;
    for (const line of [ids.slice(0, n), ids.slice(n)]) {
      for (let k = 0; k + 1 < n; k++) expect(pieceOfRef(w.layout.joinedConnector(connectorRef(line[k], 1)))).toBe(line[k + 1]);
      const at = (ref: number) => w.layout.worldConnector(ref, { x: 0, z: 0, y: 0, heading: 0 } as never);
      const [a, b] = [{ ...at(connectorRef(line[0], 0)) }, { ...at(connectorRef(line[n - 1], 0)) }];
      expect(a.y).toBe(0);
      expect(b.y).toBe(0);
      expect(Math.hypot(b.x - a.x, b.z - a.z)).toBeCloseTo(bridgeLength(s.spans));
      expect(w.layout.getPiece(line[1])!.y).toBe(RISER_HEIGHT);
    }
    const joints = Array.from({ length: s.spans + 1 }, (_, k) => k).filter((k) => k % 2 === 0 || k === s.spans).length;
    expect(w.layout.signalCount).toBe(4 * joints);
    expect(ids.every((id) => isFarBridge(w.layout.getPiece(id)!.type))).toBe(true);
  });
});
