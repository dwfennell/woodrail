/**
 * Signals show the table (routing redesign §4.4, step 4): each train is answered for itself at a signal, from its
 * booking past it. Red with no leave past from whoever grants it track (`Sim.signalOwner`), whatever the way; green
 * once it has leave and its way is free up to the first place it may wait. A signal too close behind points for a train
 * to wait at, clear of them, is passed: the booking runs on through it, so a train behind waits at the last good signal
 * instead of standing with its tail over the points.
 */
import { describe, expect, it } from "vitest";
import { appendPiece, connectorRef, Layout, type PieceTypeId } from "../track";
import { SIM_DT, Sim, STAND_SHORT, ROAD_MARGIN, trainLength } from ".";

const run = (sim: Sim, seconds: number) => {
  for (let i = Math.round(seconds / SIM_DT); i > 0; i--) sim.tick();
};

/** Pieces in a row, each joined to the last one's far end (a switch by its stem, on along its straight road). */
function line(types: PieceTypeId[]): { layout: Layout; ids: number[] } {
  const layout = new Layout();
  const ids = [layout.addPiece(types[0], { x: 0, z: 0, heading: 0 }, 0, false)];
  for (let i = 1; i < types.length; i++) ids.push(appendPiece(layout, types[i], false, connectorRef(ids[i - 1], 1)));
  return { layout, ids };
}

function put(sim: Sim, kinds: Parameters<Sim["addTrain"]>[0], pieceId: number, s: number): { trainId: number; engine: number } {
  const r = sim.addTrain(kinds, { pieceId, pathIndex: 0, reversed: false, s });
  if (r.kind !== "placed") throw new Error(r.kind);
  const t = sim.getTrain(r.trainId)!;
  return { trainId: t.id, engine: t.cars[0].id };
}

describe("signals show the table (routing redesign §4.4)", () => {
  it("a train with no leave past a signal stands at it, red for it; given leave, the same signal is green and it runs on", () => {
    const { layout, ids } = line(["straight-216", "straight-216", "straight-216", "straight-216", "straight-216"] as PieceTypeId[]);
    const sim = new Sim(layout);
    const mark = layout.addSignal(connectorRef(ids[1], 1));
    let leave = false;
    let version = 0;
    sim.signalOwner = { clearFor: () => (leave ? null : false), version: () => version };
    const { trainId, engine } = put(sim, ["engine", "passenger"], ids[1], 20);
    sim.setLever(engine, 1);
    run(sim, 6);
    const t = sim.getTrain(trainId)!;
    expect(t.speed).toBe(0);
    expect(sim.atRedSignal(trainId)).toBe(true);
    expect(sim.markClear(mark)).toBe(false);
    // (Its card: a train waits here for its turn, itself.)
    expect(sim.markWhy(mark)).toMatchObject({ clear: false, why: "turn", by: trainId });
    // Standing short of the joint, its front axle not over it: at the signal, wherever braking left its nose.
    expect(t.bogies[0].pieceId).toBe(ids[1]);
    leave = true;
    version++;
    run(sim, 0.1);
    expect(sim.markClear(mark)).toBe(true);
    run(sim, 4);
    expect(sim.getTrain(trainId)!.bogies[t.bogies.length - 1].pieceId).not.toBe(ids[1]);
  });

  it("the plain track behind a signal, back to points, says which trains may wait at it", () => {
    const { layout, ids } = line(["straight-216", "switch", "straight-54", "straight-216", "straight-216"] as PieceTypeId[]);
    const sim = new Sim(layout);
    // (Behind the joint after the short straight: that straight alone, the switch behind it.)
    expect(sim.standRoom(connectorRef(ids[2], 1))).toBeCloseTo(54, 3);
    // (Behind the last joint: the two long straights and the short one.)
    expect(sim.standRoom(connectorRef(ids[3], 1))).toBeCloseTo(270, 3);
    expect(ROAD_MARGIN).toBe(2 * STAND_SHORT);
  });

  it("a train behind waits at the last signal it can wait at, not at one too close to the points with its tail over them", () => {
    // a ══ b ══ M0 | switch | c (short) M | d ══ e ══ M2 | f ══ g
    const { layout, ids } = line(["straight-216", "straight-216", "switch", "straight-54", "straight-216", "straight-216", "straight-216", "straight-216"] as PieceTypeId[]);
    const [, b, sw, c, , e] = ids;
    const sim = new Sim(layout);
    const m0 = layout.addSignal(connectorRef(b, 1));
    const m = layout.addSignal(connectorRef(c, 1));
    const m2 = layout.addSignal(connectorRef(e, 1));
    // The one ahead held by hand at M2, standing there clear of the points (the long straights behind it).
    sim.toggleMark(m2);
    const ahead = put(sim, ["engine", "passenger"], e, 100);
    sim.setLever(ahead.engine, 1);
    // The one behind, longer than the short straight before M.
    const behind = put(sim, ["engine", "passenger"], b, 20);
    expect(trainLength(sim.getTrain(behind.trainId)!)).toBeGreaterThan(sim.standRoom(connectorRef(c, 1)) - ROAD_MARGIN);
    sim.setLever(behind.engine, 1);
    run(sim, 12);
    const a = sim.getTrain(ahead.trainId)!;
    const t = sim.getTrain(behind.trainId)!;
    expect(a.speed).toBe(0);
    expect(sim.redSignalKeyAhead(ahead.trainId)).not.toBe(-1);
    // It stands at M0, red for it with the one ahead on its way past, never on the switch; M is no place for it to wait.
    expect(t.speed).toBe(0);
    expect(t.bogies.some((x) => x.pieceId === sw)).toBe(false);
    expect(sim.atRedSignal(behind.trainId)).toBe(true);
    expect(sim.markClear(m0)).toBe(false);
    expect(sim.markWhy(m0)).toMatchObject({ why: "train", by: ahead.trainId });
    expect(sim.markWhy(m).room).toBeLessThan(trainLength(t) + ROAD_MARGIN);
    // Let go, both run on, past M at green.
    sim.toggleMark(m2);
    run(sim, 10);
    expect(sim.getTrain(behind.trainId)!.bogies[0].pieceId).not.toBe(b);
  });

  it("a plain block's signal on points' exit books its whole block: red while a train stands far along it", () => {
    // a ══ b | switch | M ══ c ══ d ══ e ══ f   (no points past M: a plain block, to the line end)
    const { layout, ids } = line(["straight-216", "straight-216", "switch", "straight-216", "straight-216", "straight-216", "straight-216"] as PieceTypeId[]);
    const [, b, sw, , , , f] = ids;
    const sim = new Sim(layout);
    const m = layout.addSignal(connectorRef(sw, 1));
    // The one in the block stands on its last piece, well over a train's length past M.
    const inBlock = put(sim, ["engine", "passenger"], f, 100);
    const behind = put(sim, ["engine", "passenger"], b, 20);
    expect(trainLength(sim.getTrain(behind.trainId)!) + ROAD_MARGIN).toBeLessThan(3 * 216);
    sim.setLever(behind.engine, 1);
    run(sim, 10);
    // Red for the one coming (a booking that ended a train's length past M let it in with the other there: `blockOne`,
    // 0fb33af4); it stands at M, never past it.
    const t = sim.getTrain(behind.trainId)!;
    expect(t.speed).toBe(0);
    expect(sim.atRedSignal(behind.trainId)).toBe(true);
    expect(sim.markWhy(m)).toMatchObject({ clear: false, why: "train", by: inBlock.trainId });
    expect(t.bogies.every((x) => x.pieceId === b || x.pieceId === sw || x.pieceId === ids[0])).toBe(true);
  });
});
