/**
 * One-way signals in planning (the user, 2026-12-05: "on route planning, I would rather trains never went the opposite
 * way against a one-way switch"): running against a lone signal mark (the tray's One way, `againstOneWay`) costs a plan
 * more than any way round, so it's planned only where no other way leads there (the user's strong preference).
 * The payoff on the routing harness: a routed train on a ring with a siding off it by a wye, which reaches the siding
 * either way round, goes the long way round rather than run the short way against the signal; and it still serves both
 * its stops. And in the economy, on a plain ring with a train facing round against the signals: no way round them, so
 * it runs on against them as before (a preference, never a bar: nothing stands for want of a way). Seen by the game's
 * own traffic log (src/game/traffic.ts: the joint ends trains have crossed).
 */
import { describe, expect, it } from "vitest";
import { connectorRef, Layout, type PieceTypeId } from "../track";
import { Sim, SIM_HZ } from "../sim";
import { Economy } from "../economy/economy";
import { chain } from "../economy/loop-fixtures";
import { editLine } from "../game/lines";
import { economyChecks } from "../game/dev-checks";
import { TrafficLog } from "../game/traffic";
import { HarnessRun, INVARIANTS, signal, type Report, type Scenario } from "./harness";
import { ovalWithSiding } from "./scenarios";

const CARS = ["engine", "timber"] as const;

function ring(oneWay: boolean) {
  let o!: ReturnType<typeof ovalWithSiding>;
  const scenario: Scenario = {
    name: `oval with a siding${oneWay ? ", a one-way signal on the short way round" : ""}`,
    seconds: 300,
    build: (layout) => {
      o = ovalWithSiding(layout);
      // (On the joint between the short way's last curve and A, guarding trains out of A toward the wye: from the wye
      // to A that way is against it.)
      if (oneWay) signal(layout, o.a, 0);
      return { trains: [{ pieceId: o.s1, stops: [o.mine, o.a], cars: [...CARS] }] };
    },
  };
  const run = new HarnessRun(new Layout(), scenario);
  const traffic = new TrafficLog();
  run.afterStep = (r) => traffic.observe(r.sim, r.layout);
  const report: Report = run.run(scenario.seconds);
  // (The joint between A and the short way's last curve: crossed out of A (`outOfA`, with the signal) or from the curve
  // into A (`intoA`, against it).)
  const outOfA = connectorRef(o.a, 0);
  const intoA = run.layout.joinedConnector(outOfA);
  return { report, crossed: traffic.wayAt(outOfA, intoA), outOfA, intoA };
}

describe("one-way signals: a routed train goes round rather than against one", { timeout: 120_000 }, () => {
  it("without it the train runs the short way from the siding into A; with it, only the long way round, still serving both stops", () => {
    const plain = ring(false);
    INVARIANTS.forEach((k) => expect(plain.report.broke[k].first, k).toEqual([]));
    // (From the siding the short way round: the joint crossed from the last curve into A, and only that way.)
    expect(plain.crossed).toBe(plain.intoA);
    const one = ring(true);
    INVARIANTS.forEach((k) => expect(one.report.broke[k].first, k).toEqual([]));
    // (The joint crossed only out of A, with the signal: never from the curve into A, against it.)
    expect(one.crossed).toBe(one.outOfA);
    expect(one.report.arrivals[0]).toBeGreaterThanOrEqual(4);
  });
});

/**
 * An oval: forest ══ ══ (round) sawmill ══ ══ (round), a train on the straight past the forest facing the sawmill. With
 * `oneWay`, two one-way signals facing round the other way (a one-way ring of two blocks), one past each stop; `lone`,
 * only the one past the sawmill (its block the whole ring, the train's own tail in it: lone-signal.test.ts), facing round
 * the other way or (`with`) the train's way.
 */
function ovalEconomy(oneWay: boolean, lone: "" | "against" | "with" = "") {
  const layout = new Layout();
  const S: PieceTypeId = "straight-216";
  const C: PieceTypeId = "curve-large";
  const ids = chain(layout, ["depot-forest", S, S, C, C, C, C, "depot-sawmill", S, S, C, C, C, C]);
  if (layout.joinedConnector(connectorRef(ids[0], 0)) === -1) throw new Error("the oval doesn't close");
  // (Past the sawmill, guarding trains coming round the other way: on round from the sawmill to the forest is against it.)
  const cut = connectorRef(ids[9], 0);
  if (oneWay) {
    layout.addSignal(lone === "with" ? layout.joinedConnector(cut) : cut);
    if (!lone) layout.addSignal(connectorRef(ids[3], 0));
  }
  const sim = new Sim(layout);
  const economy = new Economy(layout, sim);
  const forest = economy.addDepot("forest", ids[0]);
  const mill = economy.addDepot("sawmill", ids[7]);
  const placed = sim.addTrain(["engine", "timber"], { pieceId: ids[2], pathIndex: 0, reversed: false, s: 150 });
  if (placed.kind !== "placed") throw new Error("no room");
  const engine = sim.getTrain(placed.trainId)!.cars[0].id;
  editLine(economy, engine, (st) => st.push({ depotId: forest.id, action: "auto" }, { depotId: mill.id, action: "auto" }));
  economy.routeOf(engine)!.next = 1;
  sim.setLever(engine, 1);
  const checks = economyChecks(economy, { every: 1 });
  const traffic = new TrafficLog();
  const visits = new Map<number, number>();
  let was = -1;
  for (let k = 0; k < 360 * SIM_HZ; k++) {
    sim.tick();
    economy.tick();
    traffic.observe(sim, layout);
    const r = economy.routeOf(engine)!;
    const now = r.at ? r.stops[r.next % r.stops.length].depotId : -1;
    if (now !== -1 && now !== was) visits.set(now, (visits.get(now) ?? 0) + 1);
    was = now;
  }
  checks.off();
  const broke = Object.entries(checks.broke).filter(([, b]) => b.count > 0).map(([k, b]) => `${k}: ${b.first[0]}`);
  return { broke, crossed: traffic.wayAt(cut, layout.joinedConnector(cut)), cut, against: layout.joinedConnector(cut), forest: visits.get(forest.id) ?? 0, mill: visits.get(mill.id) ?? 0 };
}

describe("one-way signals on a ring, in the economy", { timeout: 120_000 }, () => {
  it("a train facing round against them, no way round: it runs on against them, serving both stops (no bar)", () => {
    const plain = ovalEconomy(false);
    expect(plain.broke).toEqual([]);
    const one = ovalEconomy(true);
    expect(one.broke).toEqual([]);
    expect(one.crossed).toBe(one.against);
    expect(one.forest).toBeGreaterThanOrEqual(2);
    expect(one.mill).toBeGreaterThanOrEqual(2);
    expect(one.forest).toBeGreaterThanOrEqual(plain.forest - 1);
  });

  it("one lone signal, the ring one block, facing either way: the train runs on round, both stops served, no invariant broken", () => {
    const plain = ovalEconomy(false);
    for (const lone of ["against", "with"] as const) {
      const one = ovalEconomy(true, lone);
      expect(one.broke, lone).toEqual([]);
      // (The joint is crossed only the train's way round: against the signal, or with it.)
      expect(one.crossed, lone).toBe(one.against);
      expect(one.forest, lone).toBeGreaterThanOrEqual(plain.forest - 1);
      expect(one.mill, lone).toBeGreaterThanOrEqual(plain.mill - 1);
    }
  });
});
