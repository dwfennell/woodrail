/**
 * With the dispatcher on, no train is sent against a one-way signal its own way needn't meet, only to get out of
 * another's way, aside into a siding (the user, 2026-12-24: a line that only runs so is "a legitimate jam"): sections, handed
 * a line or a network by the dispatcher, keep to it (`SectionsHost.strictAside`). Off, stepping aside is as it was.
 */
import { describe, expect, it } from "vitest";
import { Layout } from "../track";
import { HarnessRun } from "./harness";
import { watchSignals } from "./plan-signal-watch";
import { fuzz } from "./scenarios";

function run(seed: number, on: boolean, seconds: number) {
  const was = HarnessRun.dispatch;
  HarnessRun.dispatch = on;
  try {
    const h = new HarnessRun(new Layout(), fuzz(seed, seconds, true));
    const w = watchSignals(h);
    return { r: h.run(seconds), against: w.wrong.filter((x) => x.includes("against")), h };
  } finally {
    HarnessRun.dispatch = was;
  }
}

describe("no train steps aside past a one-way signal, the dispatcher on", () => {
  // (7: two trains of one line, handed to sections as they stall. 66: with a hand-run train, handed over whole.)
  for (const seed of [7, 66])
    it(`fuzz ${seed} with signals: it waits, said stuck; off, it steps aside past the signal and the line runs`, () => {
      const on = run(seed, true, 120);
      expect(on.against).toEqual([]);
      expect(on.r.stalls.begun).toBeGreaterThan(0);
      expect(on.h.engines.some((e) => on.h.stalls.stuckOf(e))).toBe(true);
      const off = run(seed, false, 120);
      expect(off.against.length).toBeGreaterThan(0);
      expect(off.r.stalls.begun).toBe(0);
    }, 60_000);
});
