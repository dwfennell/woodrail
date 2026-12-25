/**
 * The dispatcher stepping in only where a train is stuck (docs/superpowers/specs/2026-12-24-dispatcher-step-in.md): the
 * run with it off till then, tick for tick; its network, and no other, from then on; given back when its track changes.
 */
import { describe, expect, it } from "vitest";
import { chain } from "../economy/loop-fixtures";
import { INVARIANTS } from "../sim/invariants";
import { appendPiece, connectorRef, Layout } from "../track";
import { HarnessRun, type Scenario } from "./harness";
import { fuzz } from "./scenarios";

function make(sc: Scenario, dispatch: boolean | "step"): HarnessRun {
  const was = HarnessRun.dispatch;
  HarnessRun.dispatch = dispatch;
  try {
    return new HarnessRun(new Layout(), sc);
  } finally {
    HarnessRun.dispatch = was;
  }
}
const broken = (h: HarnessRun) => INVARIANTS.filter((i) => h.checks.broke[i].count > 0).map((i) => `${i}: ${h.checks.broke[i].first[0]}`);
const S = "straight-216";

/** Two railways not joined: on each a plain line, its first with two trains head on (stuck for good), its second one train. */
function two(got: (x: { ends: number[] }) => void): Scenario {
  return {
    name: "a stuck line and a free one",
    seconds: 300,
    build: (layout) => {
      const a = chain(layout, ["station", S, S, S, S, S, "station"]);
      const first = layout.addPiece("station", { x: 0, z: 3000, heading: 0 });
      const b = [first, ...chain(layout, [S, S, S, "station"], connectorRef(first, 1))];
      for (const l of [a, b]) {
        appendPiece(layout, "buffer-turnback", false, connectorRef(l[0], 0));
        appendPiece(layout, "buffer-turnback", false, connectorRef(l[l.length - 1], 1));
      }
      got({ ends: [a[a.length - 1], b[b.length - 1]] });
      return {
        trains: [
          { pieceId: a[1], stops: [a[0], a[6]], next: 1, line: 1, cars: ["engine", "timber"] },
          { pieceId: a[5], reversed: true, stops: [a[0], a[6]], next: 0, line: 1, cars: ["engine", "timber"] },
          { pieceId: b[2], stops: [b[0], b[4]], next: 1, line: 2, cars: ["engine", "timber"] },
        ],
      };
    },
  };
}

describe("the dispatcher stepping in", () => {
  it("a railway none of whose trains is stuck runs as with it off, to the last tick", () => {
    for (const [seed, signals] of [[22, false], [37, false], [4, true]] as const) {
      const off = make(fuzz(seed, 300, signals), false).run(300);
      const h = make(fuzz(seed, 300, signals), "step");
      const step = h.run(300);
      expect(off.stalls.begun, `seed ${seed}`).toBe(0);
      expect(step.trajectory).toBe(off.trajectory);
      expect(h.dispatcher).toBeNull();
    }
  }, 60_000);

  it("takes the network a train is stuck on, and leaves the other as it was", () => {
    const off = make(two(() => {}), false);
    const h = make(two(() => {}), "step");
    let at = -1;
    for (let s = 0; s < 120; s++) {
      off.run(1);
      h.run(1);
      if (at < 0 && h.dispatcher) at = s;
    }
    expect(at).toBeGreaterThan(0);
    const [a, b, c] = h.engines;
    expect([a, b, c].map((e) => h.traffic.dispatches(e))).toEqual([true, true, false]);
    expect(h.dispatcher!.released(c)).toBe(true);
    expect(h.run(0).arrivals[2]).toBe(off.run(0).arrivals[2]);
    expect(broken(h)).toEqual([]);
  }, 60_000);

  it("is given back when its own track changes, not another's", () => {
    let x!: { ends: number[] };
    const h = make(two((v) => (x = v)), "step");
    h.run(60);
    const [a, , c] = h.engines;
    expect(h.traffic.dispatches(a)).toBe(true);
    h.layout.addSignal(connectorRef(x.ends[1], 0));
    h.run(1);
    expect(h.traffic.dispatches(a)).toBe(true);
    h.layout.addSignal(connectorRef(x.ends[0], 0));
    h.run(0.5);
    // (Its only network: no dispatcher at all, till a train is found stuck again.)
    expect(h.traffic.dispatches(a)).toBe(false);
    expect(h.traffic.dispatches(c)).toBe(false);
    expect(h.dispatcher).toBeNull();
    // (Still stuck once today's routing has had its try: taken again.)
    h.run(8);
    expect(h.traffic.dispatches(a)).toBe(true);
    expect(broken(h)).toEqual([]);
  }, 60_000);

  it("a train letting another by when its network is taken isn't said to be letting it by from then on", () => {
    const h = make(fuzz(7, 300, false), "step");
    const aside = () => h.engines.find((e) => h.traffic.intentOf(e).aside >= 0);
    let e: number | undefined;
    for (let i = 0; i < 30 * 4 && e === undefined; i++) {
      h.run(0.25);
      e = aside();
    }
    expect(e).toBeDefined();
    expect(h.dispatcher).toBeNull();
    // (The takeover made here, as `Traffic.tick` makes it once one is stuck: seldom just then in a run of its own.)
    const t = h.traffic as unknown as { stepIn: { take(stuck: number[]): boolean }; setDispatcher(on: boolean): void };
    expect(t.stepIn.take([e!])).toBe(true);
    t.setDispatcher(true);
    let said = 0;
    for (let s = 0; s < 30; s++) {
      h.run(1);
      if (h.traffic.dispatches(e!) && !h.dispatcher!.released(e!) && h.traffic.intentOf(e!).aside >= 0) said++;
    }
    expect(h.traffic.dispatches(e!)).toBe(true);
    expect(said).toBe(0);
  }, 60_000);
});
