import { describe, expect, it } from "vitest";
import { Layout } from "../track";
import { HarnessRun, INVARIANTS } from "./harness";
import { fuzz } from "./scenarios";

/**
 * Stalls the long fuzz (`npm run fuzz:long`) had that the game walked into (docs/agents/stalls-verify-2026-11-10.md),
 * each kept fixed by its seed.
 */
describe("the long fuzz's avoidable stalls, by seed", () => {
  // Seed 161: a routed train (B ⇄ A) and a hand-run one. The hand-run one runs into the siding, turns at its buffer and
  // comes back out; it became the line's only once its front was on the siding's points, and was held there, the routed
  // train's only way east: a stall at 32 s, 2 stops in 30 min. Now it asks for the way short of the points (`comesInto`)
  // and waits in the siding, the way the points lie as it'll run. (The report's patch looked every way through the
  // points: there the two met head on again at about 24.7 min, and stood for good. As they lie, none in 30 min.)
  it("161: a hand-run train coming out of a siding waits short of the points, and the routed train keeps delivering", () => {
    const seconds = 1800;
    const r = new HarnessRun(new Layout(), fuzz(161, seconds)).run(seconds);
    expect(INVARIANTS.filter((i) => r.broke[i].count > 0)).toEqual([]);
    expect(r.stalls.begun).toBe(0);
    const routed = r.arrivals.filter((_, k) => r.routed[k]);
    expect(routed.length).toBe(1);
    expect(routed[0]).toBeGreaterThan(80);
  }, 120_000);

  // Seed 66: a routed train (A ⇄ B) and a hand-run one on a line with a dead-end siding off plain points. They meet at
  // the points; the routed one steps aside into the siding and the hand-run one goes by, to the line end the routed one
  // must turn in. Sections held the hand-run one short of the buffer for the routed one to follow it in and turn behind
  // it (`convoyHold`), but wouldn't let the routed one follow a hand-run train in (`followsInto`): each waited on the
  // other, for good, from 20 s (no stop in 10 min). Now it follows it in, turns behind it and runs. With signals two more:
  // a signal inside the line end between them held the one following, its move done (now called on, `callOnAt`); and the
  // hand-run train held by sections at a signal just short of the points never had the free road into the siding taken
  // for it as it has with no signal (`walkHand`), so the two met head on.
  const seed66 = (marks: boolean) => {
    const seconds = 600;
    const r = new HarnessRun(new Layout(), marks ? { ...fuzz(66, seconds, true), heldFree: true } : fuzz(66, seconds)).run(seconds);
    expect(INVARIANTS.filter((i) => r.broke[i].count > 0)).toEqual([]);
    expect(r.stalls.begun).toBe(0);
    const routed = r.arrivals.filter((_, k) => r.routed[k]);
    expect(routed.length).toBe(1);
    expect(routed[0]).toBeGreaterThan(20);
  };
  it("66: a routed train stepped aside for a hand-run one follows it into the line end, turns behind it, and keeps delivering", () => seed66(false), 120_000);
  // (With the dispatcher on, seed 66 with signals still stalls as it did before: the dispatcher holds the routed train at
  // the signal short of the points, the hand-run one waits for it to leave the line end, and nothing steps aside. The
  // dispatcher's own (harness-fuzz.test.ts, `DISPATCHER_SIGNAL_STALLS`).)
  it.skipIf(HarnessRun.dispatch)("66 with signals: the same, a signal in the line end between them and one short of the points", () => seed66(true), 120_000);
});
