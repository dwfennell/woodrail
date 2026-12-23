import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { Layout } from "../track";
import { reachCap, STAND_SHORT } from "../sim";
import { HarnessRun } from "./harness";
import { bookingsOf } from "./bookings";
import { holdsOf } from "./holds";
import { PLAN_AHEAD } from "./plan-ahead";
import { fuzz } from "./scenarios";
import { INVARIANTS } from "../sim/invariants";

/**
 * Routing redesign step 7 (docs/superpowers/specs/2026-11-07-routing-redesign.md §3.5, §4.7): one cap, the distance to
 * where a train's hold ends, and one table of holds.
 */
// (The dispatcher on (`ROUTING_DISPATCHER=1`): sections' own machinery is what's tested, not the plan ahead that runs small
// networks in its place.)
const plan = PLAN_AHEAD.on;
beforeAll(() => void (PLAN_AHEAD.on = false));
afterAll(() => void (PLAN_AHEAD.on = plan));
const broken = (h: HarnessRun) => INVARIANTS.filter((i) => h.checks.broke[i].count > 0).map((i) => `${i}: ${h.checks.broke[i].first[0]}`);

describe("step 7: one cap", () => {
  it("reachCap brakes to stand STAND_SHORT short of the hold's end", () => {
    expect(reachCap(Infinity)).toBe(Infinity);
    expect(reachCap(STAND_SHORT)).toBe(0);
    expect(reachCap(0)).toBe(0);
    // (v² = 2·a·d: from 30 mm out, the top speed's stopping distance, it's at top speed.)
    expect(reachCap(STAND_SHORT + 30)).toBeCloseTo(120, 5);
  });

  for (const seed of [5, 13, 22, 30])
    it(`fuzz seed ${seed}: a train sections granted a move runs no further than its booking (its reach ends there)`, () => {
      const layout = new Layout();
      const h = new HarnessRun(layout, fuzz(seed, 300));
      const books = bookingsOf(h.layout, h.sim);
      let measured = 0;
      const past: string[] = [];
      // (What the sim was told each tick, as it was told it: the reach isn't asked again here.)
      const reach = h.sim.reach!;
      h.sim.reach = (t) => {
        const r = reach(t);
        const e = t.cars[0].id;
        // (Not one the router holds short of points: its reach is theirs, as before.)
        if (r !== Infinity && t.speed >= 1 && h.sections.stateOf(e)?.move && books.bookedOf(t.id).length > 0 && !holdsOf(h.sim).points.has(e)) {
          measured++;
          // (Its nose never past its booking's end: braking all the way to it.)
          if (r < 0) past.push(`${(h.sim.ticks / 120).toFixed(1)} s train ${t.id} at ${t.bogies[0].pieceId} speed ${t.speed.toFixed(0)}: ${r.toFixed(1)} mm`);
        }
        return r;
      };
      h.run(300);
      expect(measured).toBeGreaterThan(0);
      expect(past).toEqual([]);
      expect(broken(h)).toEqual([]);
    }, 120_000);
});

for (const dispatch of [false, true])
  describe(`step 7: one table of holds, dispatcher ${dispatch ? "on" : "off"}`, () => {
    it("every train's intent reads its waits from the hold table", () => {
      const was = HarnessRun.dispatch;
      HarnessRun.dispatch = dispatch;
      try {
        const h = new HarnessRun(new Layout(), fuzz(13, 300));
        const holds = holdsOf(h.sim);
        let waits = 0;
        h.afterStep = (run) => {
          if (run.tick % 60) return;
          for (const e of run.engines) {
            const i = run.traffic.intentOf(e);
            const block = run.sections.enabled ? (holds.block.get(e) ?? null) : null;
            if (block?.kind !== "room") expect(i.block).toBe(block);
            expect(i.points).toBe(holds.points.get(e)?.wait ?? null);
            if (dispatch) expect(!!i.held).toBe(!!run.traffic.dispatcher?.waitingOn(e));
            else expect(holds.dispatched.size).toBe(0);
            if (i.block || i.points || i.held) waits++;
          }
        };
        h.run(300);
        expect(waits).toBeGreaterThan(0);
      } finally {
        HarnessRun.dispatch = was;
      }
    }, 120_000);
  });
