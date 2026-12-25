/**
 * Trains over the Bridge to the Far Shore (src/game/far-bridge.ts): its own two lines, their signals each way, joined to
 * a player's track the ways one would, with the dispatcher on and off (spec 2026-12-24-far-shore.md, "The bridge as track").
 */
import { describe, expect, it } from "vitest";
import { layBridge } from "../game/far-bridge";
import { INVARIANTS } from "../sim/invariants";
import type { CarKind } from "../sim";
import { appendPiece, connectorRef, Layout, type PieceTypeId } from "../track";
import { HarnessRun, type Scenario } from "./harness";

const CARS: CarKind[] = ["engine", "timber", "timber"];
const S: PieceTypeId = "straight-216";
const STOP: PieceTypeId = "depot-forest";

/** The bridge, `spans` long, from the origin: its feet, near and far, by line. */
function bridge(layout: Layout, spans: number) {
  const ids = layBridge(layout, { pose: { x: 0, z: 0, heading: 0 }, spans });
  const n = spans + 2;
  return [0, 1].map((k) => ({ ids: ids.slice(k * n, (k + 1) * n), near: connectorRef(ids[k * n], 0), far: connectorRef(ids[(k + 1) * n - 1], 0) }));
}

/** Pieces on from a joint, one after another (each by whichever end joins). */
function on(layout: Layout, from: number, types: PieceTypeId[]): number[] {
  const out: number[] = [];
  for (const t of types) {
    out.push(appendPiece(layout, t, false, from, 0));
    from = connectorRef(out[out.length - 1], 1);
  }
  return out;
}

/** One line only, a station past each end and a buffer: a shuttle. */
const oneLine = (spans: number): Scenario => ({
  name: `one line of the bridge, ${spans} spans`,
  seconds: 900,
  build: (layout) => {
    const [a] = bridge(layout, spans);
    const near = on(layout, a.near, [S, STOP, S, "buffer-turnback"]);
    const far = on(layout, a.far, [S, STOP, S, "buffer-turnback"]);
    return { trains: [{ pieceId: near[2], stops: [near[1], far[1]], cars: CARS }] };
  },
});

/** Both lines, joined at each end into one with a passing place's worth of stations: `trains` go to and fro. */
const both = (spans: number, trains: number, line?: number): Scenario => ({
  name: `both lines, ${trains} trains, ${spans} spans${line ? ", one line" : ""}`,
  seconds: 900,
  build: (layout) => {
    const [a, b] = bridge(layout, spans);
    const end = (from: number, other: number) => {
      const split = appendPiece(layout, "split", false, from, 1);
      if (layout.joinedConnector(other) === -1) {
        // (The other line on its other side.)
        layout.removePiece(split);
        const again = appendPiece(layout, "split", true, from, 1);
        if (layout.joinedConnector(other) === -1) throw new Error("the split doesn't join both lines");
        return again;
      }
      return split;
    };
    const near = on(layout, connectorRef(end(a.near, b.near), 0), [S, S, STOP, S, S, "balloon-loop"]);
    const far = on(layout, connectorRef(end(a.far, b.far), 0), [S, S, STOP, S, S, "balloon-loop"]);
    const spots = [near[0], a.ids[2], far[0], b.ids[2]];
    return { trains: spots.slice(0, trains).map((pieceId) => ({ pieceId, stops: [near[2], far[2]], cars: CARS, ...(line ? { line } : {}) })) };
  },
});

/**
 * A ring: over on one line and back on the other, a loop joining them past each end, a station on each: `trains` follow
 * each other round it (`against`: the other way round), as most players would use the two lines.
 */
const ring = (spans: number, trains: number, against = false, line?: number): Scenario => ({
  name: `a ring over it and back, ${trains} trains, ${spans} spans${against ? ", the other way round" : ""}${line ? ", one line" : ""}`,
  seconds: 900,
  build: (layout) => {
    const [a, b] = bridge(layout, spans);
    const end = (from: number, other: number) => {
      for (const flip of [false, true]) {
        const ids = on(layout, from, [S, STOP, S]);
        let at = connectorRef(ids[2], 1);
        for (const [type, out] of [["curve-large", 1], ["straight-54", 0], ...Array(6).fill(["curve-large", 0]), ["straight-54", 0], ["curve-large", 1]] as [PieceTypeId, number][]) {
          ids.push(appendPiece(layout, type, (out === 1) === flip, at, 0));
          at = connectorRef(ids[ids.length - 1], 1);
        }
        ids.push(...on(layout, at, [S, S, S]));
        if (layout.joinedConnector(other) !== -1) return ids;
        for (const id of ids) layout.removePiece(id);
      }
      throw new Error("the loop doesn't close");
    };
    const near = end(a.near, b.near);
    const far = end(a.far, b.far);
    // (Round the ring: out over `a`, round the far loop, back over `b`, round the near one. `b`'s deck runs the other way.)
    const n = a.ids.length;
    const spots = [
      { pieceId: far[2], reversed: false },
      { pieceId: a.ids[n >> 1], reversed: false },
      { pieceId: b.ids[n >> 1], reversed: true },
      { pieceId: near[near.length - 2], reversed: true },
      { pieceId: far[far.length - 2], reversed: false },
    ];
    return { trains: spots.slice(0, trains).map((q) => ({ pieceId: q.pieceId, reversed: q.reversed !== against, stops: [near[1], far[1]], cars: CARS, ...(line ? { line } : {}) })) };
  },
});

const run = (s: Scenario, dispatch: boolean) => {
  const was = HarnessRun.dispatch;
  HarnessRun.dispatch = dispatch;
  try {
    return new HarnessRun(new Layout(), s).run(s.seconds);
  } finally {
    HarnessRun.dispatch = was;
  }
};

describe("trains over the Bridge to the Far Shore", () => {
  for (const dispatch of [true, false])
    for (const s of [oneLine(12), both(4, 2), both(12, 2), both(9, 2, 1), ring(5, 3), ring(12, 5), ring(12, 5, true), ring(9, 4, false, 1)])
      it(`${s.name}${dispatch ? "" : ", no dispatcher"}: every train goes on arriving, nothing broken or stuck`, () => {
        const r = run(s, dispatch);
        expect({ broke: INVARIANTS.filter((i) => r.broke[i].count > 0), stalls: r.stalls.begun, few: r.arrivals.filter((n) => n < 6) }, JSON.stringify([r.arrivals, r.longestStill])).toEqual({ broke: [], stalls: 0, few: [] });
      }, 60_000);
});
