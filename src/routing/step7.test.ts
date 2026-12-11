import { describe, expect, it } from "vitest";
import { Layout } from "../track";
import { HarnessRun } from "./harness";
import { holdsOf } from "./holds";
import { fuzz } from "./scenarios";

/**
 * Routing redesign step 7 (docs/superpowers/specs/2026-11-07-routing-redesign.md §4.7): one table of holds.
 */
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
