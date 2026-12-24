/**
 * What a stuck train's card says where the only way to let another by is into a siding past a one-way signal, the train
 * dispatcher on (the user, 2026-12-24: such a line is "a bad setup", a legitimate jam): the signal, and what helps. Each
 * thing it suggests is tried here, and lets the trains run.
 */
import { describe, expect, it } from "vitest";
import { chain, loopOn } from "../economy/loop-fixtures";
import { Economy } from "../economy/economy";
import { engineStatus } from "../game/engine-status";
import { editLine } from "../game/lines";
import { Sim, type CarKind } from "../sim";
import { appendPiece, connectorRef, Layout } from "../track";

const S = "straight-216";
const CARS: CarKind[] = ["engine", "timber", "timber"];

/** A ═══ (a loop) ═ points, a spare siding off them ═══ B, two lines' trains A ⇄ B coming at each other. */
function run(what: { signal: "none" | "in" | "out"; loop: boolean }, on: boolean) {
  const layout = new Layout();
  const west = chain(layout, ["depot-forest", S, S, S]);
  appendPiece(layout, "buffer-turnback", false, connectorRef(west[0], 0));
  let from = connectorRef(west[3], 1);
  if (what.loop) from = connectorRef(chain(layout, [S, S], connectorRef(loopOn(layout, from, [S, S], [S]).s2, 0))[1], 1);
  const sw = appendPiece(layout, "switch", false, from);
  const siding = chain(layout, ["curve-large", S, S], connectorRef(sw, 2), [true]);
  appendPiece(layout, "buffer-turnback", false, connectorRef(siding[2], 1));
  const east = chain(layout, [S, S, S, "depot-sawmill"], connectorRef(sw, 1));
  appendPiece(layout, "buffer-turnback", false, connectorRef(east[3], 1));
  if (what.signal !== "none") layout.addSignal(connectorRef(siding[0], what.signal === "out" ? 0 : 1));
  const sim = new Sim(layout);
  const economy = new Economy(layout, sim);
  const stops = [economy.addDepot("forest", west[0]).id, economy.addDepot("sawmill", east[3]).id];
  const engines = [{ p: west[2], reversed: false }, { p: east[1], reversed: true }].map(({ p, reversed }) => {
    const r = sim.addTrain(CARS, { pieceId: p, pathIndex: 0, reversed, s: 100 });
    if (r.kind !== "placed") throw new Error("no room");
    const e = sim.getTrain(r.trainId)!.cars[0].id;
    editLine(economy, e, (st) => st.push(...stops.map((depotId) => ({ depotId, action: "auto" as const }))));
    sim.setLever(e, 1);
    return e;
  });
  economy.useDispatcher(on);
  const at = new Map<number, Set<number>>(engines.map((e) => [e, new Set()]));
  for (let i = 0; i < 120 * 240; i++) {
    sim.tick();
    economy.tick();
    for (const e of engines) for (const b of sim.findCar(e)!.train.bogies) if (b.pieceId === west[0] || b.pieceId === east[3]) at.get(e)!.add(b.pieceId);
  }
  return {
    cards: engines.map((e) => engineStatus(sim, economy, e, (d) => `depot ${d}`)),
    stuck: engines.filter((e) => economy.stalls.stuckOf(e)).length,
    /** Each train has been to both its stops. */
    runs: engines.every((e) => at.get(e)!.size === 2),
  };
}

const CARD = "Stuck: a one-way signal blocks the siding here. Take it out, or add a passing loop";

describe("stuck for a one-way signal at the only siding, the dispatcher on: the card", () => {
  for (const signal of ["in", "out"] as const) {
    it(`names the signal and what helps, whichever way it faces (${signal}): turning it doesn't, so it isn't said`, () => {
      const r = run({ signal, loop: false }, true);
      expect(r.stuck).toBe(2);
      expect(r.runs).toBe(false);
      expect(r.cards).toEqual([CARD, CARD]);
    }, 60_000);

    it(`with a passing loop added (${signal}), the trains run`, () => {
      const r = run({ signal, loop: true }, true);
      expect(r.stuck).toBe(0);
      expect(r.runs).toBe(true);
    }, 60_000);
  }

  it("with the signal taken out, the trains run", () => {
    const r = run({ signal: "none", loop: false }, true);
    expect(r.stuck).toBe(0);
    expect(r.runs).toBe(true);
  }, 60_000);
});
