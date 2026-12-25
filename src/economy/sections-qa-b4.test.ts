// QA's cases, part of a split by run time (review T4): shared builders in sections-qa-kit.ts.

import { describe, expect, it } from "vitest";
import { STUCK_S } from "./stalls";
import { ENV, cars, runsOrSays, scen, two, qaChecks } from "./sections-qa-kit";
import { every } from "../test-sweep";

describe("sections: QA's B2/B3 park cases", { timeout: 600_000 }, () => {
  // B4, and the invariant behind it: one train put down on any loop road at any moment, ahead of a runner or not. None
  // bump (bar one put down in front of a moving train). Before, no ring of waits outlasted its breaking, the line never
  // stood still for long, and two or more of the four kept delivering, by turning trains back. Nothing turns a train
  // back now (routing §16 Q3): where it can't run, every train that doesn't deliver says what to do (`runsOrSays`).
  it("B4: a train put down on any loop road at any time: no head-ons; where it doesn't run on, every train says what to do", () => {
    const bad: string[] = [];
    const roads = (ENV.ROADS ? ENV.ROADS.split(",") : ["l0.side", "l0.main", "l1.side", "l1.main"]) as readonly string[];
    const ats = ENV.ATS ? ENV.ATS.split(",").map(Number) : Array.from({ length: 24 }, (_, k) => 4 + k * 4);
    // (By default every 4th time, staggered by road (src/test-sweep.ts): each road at 6 times, the four at all 24
    // between them. QA_FULL=1, or ATS given: every road at every time.)
    for (const [i, road] of roads.entries())
      for (const [k, at] of ats.entries()) {
        if (!ENV.ATS && !every(4, k + i)) continue;
        const { q, l0, l1, R3 } = two();
        const l = road.startsWith("l0") ? l0 : l1;
        const p = road.endsWith("side") ? l.side[1] : l.main[0];
        const r = scen(q, [...R3, { p, next: road.startsWith("l0") ? 1 : 0, s: 100, at }], [q.a, q.b], at + 240, cars);
        if (r.E.length < 4) continue;
        const running = r.arrivals.filter((a) => a > 3).length;
        // (A train put down within a moving one's braking distance is bumped: nothing can stop that. Any other bump counts.)
        const meets = r.meets.filter((t) => t < at || t > at + 3).length;
        if (ENV.SHOW) console.log(`B4 ${road} at ${at}: ${r.arrivals.join("/")} still ${r.allStill.toFixed(0)} ring ${r.longestRing.toFixed(1)} meet ${r.meet} (${meets} not at the put-down) rel ${r.released} stalls ${r.stalls} cut ${r.cut}`);
        const unsaid = runsOrSays(r, at + 240, 3);
        if (meets > 0 || ((r.allStill > 60 || r.longestRing > STUCK_S + 3 || running < 2) && unsaid.length > 0)) bad.push(`${road} at ${at}: ${r.arrivals.join("/")} still ${r.allStill.toFixed(0)} s, ring ${r.longestRing.toFixed(1)} s, meets ${meets}; unsaid ${unsaid.join("; ")}`);
      }
    expect(bad).toEqual([]);
  });
});

qaChecks();
