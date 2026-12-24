/**
 * Plan ahead where trains stop and load (docs/agents/reports/2026-12-24-dispatcher-default-ready.md): the fuzz's layouts in
 * the game's own economy. What a run where trains go straight through their stops doesn't show.
 */
import { describe, expect, it } from "vitest";
import { loading } from "./fuzz-loading";

const sum = (xs: number[]) => xs.reduce((a, b) => a + b, 0);

describe("plan ahead, trains loading", () => {
  // (Two trains, no loop, one spare siding: 7 made 55 stops to off's 62, 94 61 to 63. One turns close behind the other as
  // that one is worked at the line's end, not once it's loaded, run to the buffer and turned; and comes on along plain
  // track the other is still running off.)
  for (const seed of [7, 94])
    it(`fuzz ${seed}: two trains and a spare siding, about as many stops as with the dispatcher off`, () => {
      const off = loading(seed, false, 900);
      const on = loading(seed, true, 900);
      expect(on.economy.dispatcher!.planAhead!.stats.seconds).toBeGreaterThan(850);
      expect(on.broke).toEqual([]);
      expect(on.begun).toBe(0);
      expect(sum(on.stops)).toBeGreaterThanOrEqual(sum(off.stops) * 0.97);
    }, 60_000);

  // (111: tied up by the dispatcher in the seconds before the plan was there, with no signals laid either. 136: a train put
  // down part way along the line's last piece taken to stand right at its end, one sent to turn behind it that couldn't.)
  for (const seed of [111, 136])
    it(`fuzz ${seed}: runs from its plan from the start, none stuck`, () => {
      const r = loading(seed, true, 300);
      expect(r.begun).toBe(0);
      expect(r.broke).toEqual([]);
      expect(Math.min(...r.stops)).toBeGreaterThanOrEqual(6);
      const { dropped, taken } = r.economy.dispatcher!.planAhead!.stats;
      expect([...dropped]).toEqual([]);
      expect(taken).toBe(1);
    }, 60_000);
});
