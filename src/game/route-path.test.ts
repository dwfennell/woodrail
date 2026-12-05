import { describe, expect, it } from "vitest";
import { Economy } from "../economy";
import { Sim, SIM_HZ } from "../sim";
import { appendPiece, connectorRef, getPieceDef, Layout, pathLength, type PieceTypeId } from "../track";
import { aheadRuns, legFromCursor, lineLegs, pinnedBlocking, runsLength, stopCursors, viaLegs, type PathRun } from "./route-path";
import { chain as chainFixture, loopOn } from "../economy/loop-fixtures";
import { againstOneWay, distanceTo } from "../routing/graph";
import { plan } from "../routing/plan";

/** Lay `types` end to end from a first piece at the origin; their ids. */
function chain(layout: Layout, types: readonly PieceTypeId[], from = -1): number[] {
  const ids: number[] = [];
  let last = from;
  for (const t of types) {
    last = last === -1 ? layout.addPiece(t, { x: 0, z: 0, heading: 0 }) : appendPiece(layout, t, false, connectorRef(last, 1));
    ids.push(last);
  }
  return ids;
}

const len = (layout: Layout, id: number, path = 0) => {
  const p = layout.getPiece(id)!;
  return pathLength(getPieceDef(p.type, p.flipped).paths[path].geom);
};

/** The pieces a leg runs over, in order, without repeats in a row. */
const piecesOf = (runs: readonly PathRun[]) => runs.map((r) => r.pieceId).filter((id, i, a) => i === 0 || a[i - 1] !== id);

/** Runs join up: each starts where the last ended (same piece), or at an end of its path (a new piece). */
function expectContinuous(layout: Layout, runs: readonly PathRun[]) {
  for (let i = 1; i < runs.length; i++) {
    const a = runs[i - 1];
    const b = runs[i];
    if (a.pieceId === b.pieceId && a.pathIndex === b.pathIndex) expect(b.s0).toBeCloseTo(a.s1);
    else expect([0, len(layout, b.pieceId, b.pathIndex)]).toContain(b.s0);
  }
}

/**
 * An oval (a half circle of large curves, depot A and the switch; the other half circle and two straights to close
 * it), with a spur off the switch's curve to depot B, the end of its line.
 */
function loopWithSpur() {
  const layout = new Layout();
  const half: PieceTypeId[] = ["curve-large", "curve-large", "curve-large", "curve-large"];
  const ids = chain(layout, [...half, "depot-farm", "switch", ...half, "straight-216", "straight-144"]);
  const a = ids[4];
  const sw = ids[5];
  const spur = appendPiece(layout, "straight-216", false, connectorRef(sw, 2));
  const b = appendPiece(layout, "depot-mill", false, connectorRef(spur, 1));
  return { layout, ids, a, sw, spur, b, closed: [...layout.joints()].length === ids.length + 2 };
}

describe("route path", () => {
  it("a straight line: from the middle of one stop to the middle of the other, both ways, on to the ends and back", () => {
    const layout = new Layout();
    const [a, s1, s2, b] = chain(layout, ["depot-farm", "straight-216", "straight-216", "depot-mill"]);
    const [there, back] = lineLegs(layout, [a, b]);
    // A train doesn't turn at a stop: it comes into A from B, runs on to the end of the line and back out.
    expect(there).toEqual([
      { pieceId: a, pathIndex: 0, s0: 108, s1: 0 },
      { pieceId: a, pathIndex: 0, s0: 0, s1: 216 },
      { pieceId: s1, pathIndex: 0, s0: 0, s1: 216 },
      { pieceId: s2, pathIndex: 0, s0: 0, s1: 216 },
      { pieceId: b, pathIndex: 0, s0: 0, s1: 108 },
    ]);
    expect(piecesOf(back!)).toEqual([b, s2, s1, a]);
    expect(back![0]).toMatchObject({ s0: 108, s1: 216 });
    expect(runsLength(back!)).toBeCloseTo(216 * 4);
  });

  /** A leg arriving at A facing the switch (as from a train run to A that way). */
  const facingSwitch = (j: ReturnType<typeof loopWithSpur>) => ({ k: 0, leg: [{ pieceId: j.a, pathIndex: 0, s0: 0, s1: 108 }] });

  it("a loop with a switch: the leg takes the branch toward the stop", () => {
    const j = loopWithSpur();
    expect(j.closed).toBe(true);
    const [toB, toA] = lineLegs(j.layout, [j.a, j.b], facingSwitch(j));
    expect(toB).not.toBeNull();
    expectContinuous(j.layout, toB!);
    // Out of A straight into the switch, and down its curve (path 1) to the spur and B.
    expect(piecesOf(toB!)).toEqual([j.a, j.sw, j.spur, j.b]);
    expect(toB!.find((r) => r.pieceId === j.sw)!.pathIndex).toBe(1);
    // Back from B (the end of its line): up the spur and through the switch to A the short way.
    expect(piecesOf(toA!)).toEqual([j.b, j.spur, j.sw, j.a]);
    expect(toA![toA!.length - 1]).toMatchObject({ pieceId: j.a, s1: 108 });
  });

  it("a stop the train can't come back to: into A from the spur it heads round the oval, which never leads to the spur", () => {
    const j = loopWithSpur();
    // (Before: each leg left its stop by the shorter end, so the line was drawn reversing at A, which no train does.)
    const [toB, toA] = lineLegs(j.layout, [j.a, j.b]);
    expect(toB).toBeNull();
    expect(piecesOf(toA!)).toEqual([j.b, j.spur, j.sw, j.a]);
  });

  it("a pinned switch set away from a stop: no way there, and the switch is named as what keeps it away", () => {
    const j = loopWithSpur();
    expect(pinnedBlocking(j.layout, stopCursors(j.layout, j.a), j.b)).toBe(-1);
    // Pinned straight on (not down the curve to the spur): B is out of reach from A.
    j.layout.setSwitchState(j.sw, 0);
    j.layout.setPinned(j.sw, true);
    expect(lineLegs(j.layout, [j.a, j.b], facingSwitch(j))[0]).toBeNull();
    const version = j.layout.switchesVersion;
    expect(pinnedBlocking(j.layout, stopCursors(j.layout, j.a), j.b)).toBe(j.sw);
    // Asked without touching the layout: still pinned, nothing to redraw.
    expect(j.layout.isPinned(j.sw)).toBe(true);
    expect(j.layout.switchesVersion).toBe(version);
    // Pinned the way to the spur: B is reached, nothing to blame.
    j.layout.setSwitchState(j.sw, 1);
    expect(lineLegs(j.layout, [j.a, j.b], facingSwitch(j))[0]).not.toBeNull();
    // A stop no track leads to at all: no switch to blame.
    const lone = j.layout.addPiece("depot-mine", { x: 5000, z: 5000, heading: 0 });
    expect(pinnedBlocking(j.layout, stopCursors(j.layout, j.a), lone)).toBe(-1);
  });

  it("from a train's front, the way a routed train goes, whatever the switch is set to now", () => {
    const j = loopWithSpur();
    const sim = new Sim(j.layout);
    // On the far side of the loop, heading round toward A and the switch.
    const start = j.ids[8];
    const front = { pieceId: start, pathIndex: 0, reversed: false, s: 10 };
    expect(sim.addTrain(["engine"], front).kind).toBe("placed");
    const leg = legFromCursor(j.layout, front, j.b)!;
    expect(leg).not.toBeNull();
    expectContinuous(j.layout, leg);
    expect(piecesOf(leg).slice(-3)).toEqual([j.sw, j.spur, j.b]);
    expect(leg[0]).toMatchObject({ pieceId: start, s0: 10 });
    j.layout.setSwitchState(j.sw, 1);
    expect(legFromCursor(j.layout, front, j.b)).toEqual(leg);
    j.layout.setSwitchState(j.sw, 0);
    // A train routed to B goes that way: the pieces its front runs over are the leg's.
    const economy = new Economy(j.layout, sim);
    const depot = economy.addDepot("mill", j.b);
    const engine = sim.getTrain(sim.trainIds()[0])!.cars[0];
    economy.setRoute(engine.id, { stops: [{ depotId: depot.id, action: "both" }], next: 0 });
    sim.setLever(engine.id, 1);
    const ran: number[] = [];
    for (let i = 0; i < 60 * SIM_HZ && ran[ran.length - 1] !== j.b; i++) {
      sim.tick();
      economy.tick();
      const at = sim.getTrain(sim.trainIds()[0])!.bogies[0].pieceId;
      if (ran[ran.length - 1] !== at) ran.push(at);
    }
    expect([start, ...ran.filter((id) => id !== start)]).toEqual(piecesOf(leg));
  });

  it("turning back at the end of a line shows as the path running back", () => {
    // A buffer behind the train: the way to B runs into it and back.
    const layout = new Layout();
    const [s0, a, b] = chain(layout, ["straight-216", "depot-farm", "depot-mill"]);
    const leg = legFromCursor(layout, { pieceId: a, pathIndex: 0, reversed: true, s: 50 }, b)!;
    expect(piecesOf(leg)).toEqual([a, s0, a, b]);
    expect(leg[1]).toMatchObject({ pieceId: s0, s0: 216, s1: 0 });
    expect(leg[2]).toMatchObject({ pieceId: s0, s0: 0, s1: 216 });
  });

  it("an unreachable stop gives null", () => {
    const layout = new Layout();
    const [a] = chain(layout, ["depot-farm", "straight-216"]);
    const b = layout.addPiece("depot-mill", { x: 0, z: 1000, heading: 0 });
    expect(lineLegs(layout, [a, b])).toEqual([null, null]);
    expect(legFromCursor(layout, { pieceId: a, pathIndex: 0, reversed: false, s: 0 }, b)).toBeNull();
    // Round and round a loop never gets there either.
    const j = loopWithSpur();
    const far = j.layout.addPiece("depot-mine", { x: 5000, z: 5000, heading: 0 });
    expect(legFromCursor(j.layout, { pieceId: j.ids[0], pathIndex: 0, reversed: false, s: 0 }, far)).toBeNull();
  });

  it("aheadRuns follows a switch as it's set, and stops at a buffer", () => {
    const j = loopWithSpur();
    const front = { pieceId: j.a, pathIndex: 0, reversed: false, s: 100 };
    // Set straight: round the loop, for as far as asked.
    const straight = aheadRuns(j.layout, front, 400);
    expect(piecesOf(straight)).toEqual([j.a, j.sw, j.ids[6]]);
    expect(straight.find((r) => r.pieceId === j.sw)!.pathIndex).toBe(0);
    expect(runsLength(straight)).toBeCloseTo(400);
    // Set to the curve: down the spur to the buffer at B's far end, and no further.
    j.layout.setSwitchState(j.sw, 1);
    const spur = aheadRuns(j.layout, front, 5000);
    expect(piecesOf(spur)).toEqual([j.a, j.sw, j.spur, j.b]);
    expect(spur[spur.length - 1]).toMatchObject({ pieceId: j.b, s0: 0, s1: 216 });
    expect(runsLength(spur)).toBeCloseTo(116 + len(j.layout, j.sw, 1) + 216 + 216);
  });

  it("lineLegs is cyclic: stop k to k+1, and the last back to the first", () => {
    const layout = new Layout();
    const [a, , b, , c] = chain(layout, ["depot-farm", "straight-216", "depot-mill", "straight-216", "depot-mine"]);
    const legs = lineLegs(layout, [a, b, c]);
    expect(legs).toHaveLength(3);
    expect(legs.map((l) => [l![0].pieceId, l![l!.length - 1].pieceId])).toEqual([
      [a, b],
      [b, c],
      [c, a],
    ]);
    expect(lineLegs(layout, [a])).toEqual([]);
    expect(lineLegs(layout, [a, a])).toEqual([[], []]);
  });
});

describe("viaLegs (via points, routing spec §3.5)", () => {
  /** `⊐ A ══ ══ (loop: main road straight, side road round) ══ ══ B ⊏`. */
  function twoWays() {
    const layout = new Layout();
    const [a, , w2] = chainFixture(layout, ["depot-forest", "straight-216", "straight-216"]);
    appendPiece(layout, "buffer-turnback", false, connectorRef(a, 0));
    const loop = loopOn(layout, connectorRef(w2, 1), ["straight-216", "straight-216"], ["straight-216"]);
    const [, , b] = chainFixture(layout, ["straight-216", "straight-216", "depot-forest"], connectorRef(loop.s2, 0));
    appendPiece(layout, "buffer-turnback", false, connectorRef(b, 1));
    return { layout, a, b, loop };
  }
  it("without vias goes the shorter road; with one on the other road, by it, both ways", () => {
    const { layout, a, b, loop } = twoWays();
    const plain = viaLegs(layout, [{ piece: a }, { piece: b }]);
    expect(plain.length).toBe(2);
    for (const leg of plain) expect(piecesOf(leg!).some((p) => loop.side.includes(p))).toBe(false);
    const top = loop.side[1];
    const via = viaLegs(layout, [{ piece: a, via: [top] }, { piece: b, via: [top] }]);
    for (const leg of via) {
      expect(leg).not.toBeNull();
      expect(piecesOf(leg!)).toContain(top);
      expect(piecesOf(leg!).some((p) => loop.main.includes(p))).toBe(false);
      expectContinuous(layout, leg!);
    }
    // (A via on one leg only: the other goes the shorter road.)
    const one = viaLegs(layout, [{ piece: a, via: [top] }, { piece: b }]);
    expect(piecesOf(one[0]!)).toContain(top);
    expect(piecesOf(one[1]!)).not.toContain(top);
    // (No vias at all: as lineLegs.)
    expect(plain).toEqual(lineLegs(layout, [a, b]));
  });
  it("follows the train's own way to the via it's aimed at", () => {
    const { layout, a, b, loop } = twoWays();
    const top = loop.side[1];
    const front = stopCursors(layout, a)[0];
    const toVia = legFromCursor(layout, front, top);
    const legs = viaLegs(layout, [{ piece: a, via: [top] }, { piece: b }], { k: 1, done: 0, leg: toVia });
    expect(piecesOf(legs[0]!)).toContain(top);
  });
});

describe("one-way signals (the user, 2026-12-05: trains never planned the opposite way against one)", () => {
  /** `⊐ A ══ ══ (loop: main road straight, side road round) ══ ══ B ⊏`, as `viaLegs`'s. */
  function twoWays() {
    const layout = new Layout();
    const [a, , w2] = chainFixture(layout, ["depot-forest", "straight-216", "straight-216"]);
    appendPiece(layout, "buffer-turnback", false, connectorRef(a, 0));
    const loop = loopOn(layout, connectorRef(w2, 1), ["straight-216", "straight-216"], ["straight-216"]);
    const [, , b] = chainFixture(layout, ["straight-216", "straight-216", "depot-forest"], connectorRef(loop.s2, 0));
    appendPiece(layout, "buffer-turnback", false, connectorRef(b, 1));
    return { layout, a, b, loop };
  }

  it("against: crossing a lone signal's joint the other way; a set (one each way) bars neither way", () => {
    const { layout, loop } = twoWays();
    const [m0, m1] = loop.main;
    const at = connectorRef(m0, 1);
    expect(againstOneWay(layout, m1, 0)).toBe(false);
    const id = layout.addSignal(at);
    // (Guarding trains from m0 into m1: that way is with it, m1 into m0 against it.)
    expect(againstOneWay(layout, m0, 1)).toBe(false);
    expect(againstOneWay(layout, m1, 0)).toBe(true);
    layout.addSignal(layout.joinedConnector(at));
    expect(againstOneWay(layout, m1, 0)).toBe(false);
    expect(againstOneWay(layout, m0, 1)).toBe(false);
    layout.removeSignal(id);
    // (The one left is a lone signal too, facing the other way.)
    expect(againstOneWay(layout, m0, 1)).toBe(true);
  });

  it("a passing loop with a one-way signal on its main road: there by the main road, back by the side road, never against it", () => {
    const { layout, a, b, loop } = twoWays();
    const [m0] = loop.main;
    // (Planned once without it, so a choice cached for the track as it was must not be kept.)
    const plain = lineLegs(layout, [a, b]);
    for (const leg of plain) expect(piecesOf(leg!).some((p) => loop.side.includes(p))).toBe(false);
    layout.addSignal(connectorRef(m0, 1));
    const [there, back] = lineLegs(layout, [a, b]);
    expect(piecesOf(there!)).toEqual(expect.arrayContaining(loop.main));
    expect(piecesOf(there!).some((p) => loop.side.includes(p))).toBe(false);
    expect(piecesOf(back!).some((p) => loop.main.includes(p))).toBe(false);
    expect(piecesOf(back!)).toEqual(expect.arrayContaining(loop.side));
    expectContinuous(layout, back!);
    // (A set there instead: both ways by the main road again.)
    layout.addSignal(layout.joinedConnector(connectorRef(m0, 1)));
    for (const leg of lineLegs(layout, [a, b])) expect(piecesOf(leg!).some((p) => loop.side.includes(p))).toBe(false);
  });

  /** An oval: A and C a short straight apart on one side, three straights on the other, a half circle of curves each end. */
  function oval() {
    const layout = new Layout();
    const half: PieceTypeId[] = ["curve-large", "curve-large", "curve-large", "curve-large"];
    const ids = chain(layout, [...half, "depot-farm", "straight-54", "depot-mill", ...half, "straight-216", "straight-216", "straight-54"]);
    return { layout, ids, a: ids[4], gap: ids[5], c: ids[6], closed: [...layout.joints()].length === ids.length };
  }

  it("a ring with a one-way signal between two stops: the long way round to the one just past it, not against it", () => {
    const { layout, a, gap, c, closed } = oval();
    expect(closed).toBe(true);
    const [short] = lineLegs(layout, [a, c]);
    expect(piecesOf(short!)).toEqual([a, gap, c]);
    // (A lone signal on the joint A → gap, guarding trains coming from the gap into A: out of A that way is against it.)
    layout.addSignal(connectorRef(gap, 0));
    const [toC, toA] = lineLegs(layout, [a, c]);
    expect(piecesOf(toC!)).not.toContain(gap);
    expect(piecesOf(toC!)[0]).toBe(a);
    expect(piecesOf(toC!).at(-1)).toBe(c);
    expect(runsLength(toC!)).toBeGreaterThan(runsLength(short!) * 4);
    // (On round the way it goes: C to A through the gap, with the signal.)
    expect(piecesOf(toA!)).toEqual([c, gap, a]);
    expectContinuous(layout, toC!);
  });

  it("a train facing against it on a ring, no points to take another way: it can't reach the stop past it", () => {
    const { layout, a, gap, c } = oval();
    layout.addSignal(connectorRef(gap, 0));
    const [withIt, against] = stopCursors(layout, c).sort((x, y) => (legFromCursor(layout, x, a)?.length ?? 99) - (legFromCursor(layout, y, a)?.length ?? 99));
    // (Leaving C toward the gap: on into A, with the signal. Leaving C the other way: round the ring into A from its
    // far end, but never on out of A into the gap, against it.)
    expect(piecesOf(legFromCursor(layout, withIt, a)!)).toEqual([c, gap, a]);
    expect(legFromCursor(layout, against, gap)).toBeNull();
    expect(legFromCursor(layout, against, a)).not.toBeNull();
  });

  it("a line with a one-way signal: the stop back against it has no way (can't reach), never a way run against it", () => {
    const layout = new Layout();
    const [a, s1, s2, b] = chain(layout, ["depot-farm", "straight-216", "straight-216", "depot-mill"]);
    expect(lineLegs(layout, [a, b]).every((leg) => leg !== null)).toBe(true);
    // (Guarding trains from s1 into s2: A to B is with it, B back to A against it.)
    layout.addSignal(connectorRef(s1, 1));
    const [there, back] = lineLegs(layout, [a, b]);
    expect(there).not.toBeNull();
    expect(piecesOf(there!)).toContain(s2);
    expect(back).toBeNull();
    // (Planned from B's middle either way: none.)
    for (const cur of stopCursors(layout, b)) expect(legFromCursor(layout, cur, a)).toBeNull();
    expect(distanceTo(layout, { pieceId: s2, entry: 1 }, a)).toBe(-1);
    expect(plan(layout, { pieceId: b, entry: 0, lead: true }, a)).toBeNull();
  });
});
