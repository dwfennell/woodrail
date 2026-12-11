import { describe, expect, it } from "vitest";
import { Layout } from "../track";
import type { Train } from "../sim";
import { HarnessRun } from "./harness";
import { holdsOf } from "./holds";
import { fuzz, ringFuzz, type Scenario } from "./scenarios";

/**
 * Routing redesign step 8: who a train waits on is one answer, read from the hold table (`HoldTable.waitOn`, served as
 * `TrainIntent.waitsOn`), and stall detection follows it. Its order is the one stall detection always took (step 7's
 * `waitedOn`): for each engine, sections' wait naming a train (not for a train the dispatcher holds), then the
 * dispatcher's or, with none, the router's; else the sim's net, or a line's train a train on no line stands short of.
 * Checked here against the intent's own fields, so the one answer never drifts from what the cards show.
 */

/** The answer built from the intent's separate fields, in stall detection's order: the reference. */
function fromFields(run: HarnessRun, t: Train): number | null {
  const sim = run.sim;
  for (const car of t.cars) {
    if (car.kind !== "engine") continue;
    const i = run.traffic.intentOf(car.id);
    const w = i.controller === "dispatcher" ? null : i.block;
    const b = w && "engine" in w ? w.engine : -1;
    const bt = b >= 0 ? sim.findCar(b)?.train : undefined;
    if (bt) return bt.id;
    const r = i.held ? i.held.by : i.points?.kind === "points" ? i.points.by : -1;
    const rt = r >= 0 ? sim.findCar(r)?.train : undefined;
    if (rt) return rt.id;
  }
  return run.traffic.behindOf(t.id);
}

const CASES: { name: string; sc: () => Scenario }[] = [
  { name: "fuzz seed 22", sc: () => fuzz(22, 300) },
  { name: "fuzz seed 39", sc: () => fuzz(39, 300) },
  { name: "ring fuzz seed 12", sc: () => ringFuzz(12, 300) },
];

for (const dispatch of [false, true])
  describe(`step 8: one answer to who a train waits on, dispatcher ${dispatch ? "on" : "off"}`, () => {
    for (const c of CASES)
      it(`${c.name}: every train's waitsOn is the hold table's, and its fields' answer`, () => {
        const was = HarnessRun.dispatch;
        HarnessRun.dispatch = dispatch;
        try {
          const h = new HarnessRun(new Layout(), c.sc());
          const holds = holdsOf(h.sim);
          let named = 0;
          h.afterStep = (run) => {
            if (run.tick % 60) return;
            for (const t of run.sim.trains()) {
              const e = t.cars.find((x) => x.kind === "engine")?.id ?? t.cars[0].id;
              const on = run.traffic.intentOf(e).waitsOn;
              expect(on, `train ${t.id} at ${run.tick}`).toBe(fromFields(run, t));
              expect(on).toBe(run.traffic.waitOn(t));
              if (on !== null) named++;
            }
            // (The clear row is sections' only store of it: none left that names a train gone.)
            for (const [, cl] of holds.clear) if (cl.tick >= run.sim.ticks - 1) expect(run.sim.getTrain(cl.by)).toBeDefined();
          };
          h.run(300);
          expect(named).toBeGreaterThan(0);
        } finally {
          HarnessRun.dispatch = was;
        }
      }, 120_000);
  });
