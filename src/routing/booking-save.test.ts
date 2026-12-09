import { describe, expect, it } from "vitest";
import { Layout } from "../track";
import { SIM_HZ } from "../sim";
import { HarnessRun, type Scenario } from "./harness";
import { twoLinesOneLoop, twoTrainsOneLoop } from "./scenarios";

/**
 * A booking through a save (routing redesign §6 F7, step 5's test, §4.5): two trains on a line with one passing loop,
 * saved while one of them runs on a single stretch with its move granted (booked) toward the loop, the other coming to
 * that stretch from the far side. Bookings aren't saved: on load sections ask afresh, the train in the stretch from where
 * it is (`recover`). Neither may then stand mid-line facing the other (no stall, nose to nose or otherwise), and both
 * go on making their stops.
 */
const SAVE_AT_S = [2, 4, 6, 8, 10, 12, 14, 16, 18, 20, 24, 28, 32, 36, 40];
const AFTER_S = 300;

function running(h: HarnessRun): boolean {
  return h.engines.some((e) => {
    const st = h.sections.stateOf(e);
    return !!st && st.slot === -1 && !!st.move && (h.sim.findCar(e)?.train.speed ?? 0) >= 1;
  });
}

function saves(sc: Scenario): { saved: number; bad: string[] } {
  let saved = 0;
  const bad: string[] = [];
  for (const at of SAVE_AT_S) {
    const h = new HarnessRun(new Layout(), sc);
    h.run(at);
    if (!running(h)) continue;
    saved++;
    const before = h.engines.map((_, k) => h.run(0).arrivals[k]);
    h.saveAndLoad();
    const r = h.run(AFTER_S);
    const gained = r.arrivals.map((a, k) => a - before[k]);
    const nose = h.engines.some((e) => {
      const t = h.sim.findCar(e)?.train;
      return !!t && h.sim.heldHow(t.id) === "nose";
    });
    if (r.stalls.begun > 0 || gained.some((g) => g < 3) || nose) bad.push(`saved at ${at} s: stops since ${gained.join("/")}, stalls ${r.stalls.begun} (${r.stalls.why.join("/")})${nose ? ", nose to nose" : ""}`);
    expect(h.tick).toBeGreaterThan((at + AFTER_S - 1) * SIM_HZ);
  }
  return { saved, bad };
}

describe("a booking through a save (§6 F7)", () => {
  for (const sc of [twoTrainsOneLoop, twoLinesOneLoop])
    it(`${sc.name}: saved with a train under way on single track, neither stands facing the other after`, () => {
      const { saved, bad } = saves(sc);
      expect(saved, "saves made with a train under way on single track").toBeGreaterThanOrEqual(3);
      expect(bad).toEqual([]);
    }, 120_000);
});
