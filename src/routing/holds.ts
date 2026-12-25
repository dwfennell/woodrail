import type { BlockWait } from "../economy/sections";
import type { Sim, Train } from "../sim";
import type { RouteWait } from "./router";

/**
 * The router's wait short of points (§3.3 of the routing spec): why, which train it is (its key, `trainKey`: it lasts
 * through a turn, a couple or a split) and which way it was driven, since when (the tick of the look that refused it),
 * and for each piece on its way up to the points how far (mm) from that piece's far end to them.
 */
export interface PointsHold {
  wait: RouteWait;
  key: number;
  sign: number;
  since: number;
  rem: Map<number, number>;
}

/**
 * The hold table (routing redesign steps 7 and 8): every hold on a train, in one place, so there is one place that says
 * why a train is held. Each holder writes its own row here and keeps nothing of it elsewhere: sections a line's train's
 * wait (`block`) and a train on no line's stand short of a line's train ahead (`clear`), the router its wait short of
 * points (`points`), the dispatcher its holds (`dispatched`: where each train it runs may run to, and what it waits on).
 * The readers (`TrainIntent`, routing/intent.ts, and through it the cards, the tips, the invariants and stall detection)
 * read it here; who a train waits on is one answer, `waitOn` (step 8: it was stall detection's own four-source merge).
 *
 * One per sim (`holdsOf`), as the booking table is: sections, the router and the dispatcher on one sim share it.
 */
export class HoldTable<D = unknown> {
  /** Sections': a line's train held, and what for (a train of its line, the slot ahead, room on its line), by engine. */
  readonly block = new Map<number, BlockWait>();
  /** The router's: a routed train waiting short of points set for another, or pinned against it, by engine. */
  readonly points = new Map<number, PointsHold>();
  /** The dispatcher's: the hold on each train it runs (where it may run to; what it waits on), by engine. */
  readonly dispatched = new Map<number, D>();
  /**
   * Sections': a train on no line standing short of a train ahead where a line is managed (its own way booked up to
   * that train's hold, `Sections.ownWay`; `clearReach` till routing redesign step 9): that train (its id), and the tick
   * it last did (good that tick and the next). By train id.
   */
  readonly clear = new Map<number, { by: number; tick: number }>();
  /** The train (an engine; −1: none) a `dispatched` row says its train waits on: the dispatcher's word (`waitsOnOf`). */
  dispatchedOn: (row: D) => number = () => -1;

  /**
   * The train (its id) a train waits on, the one answer (routing redesign step 8: waits are the holds that refuse it,
   * each naming its blocker): for each of its engines, sections' wait naming a train (not when `dispatched` says the
   * dispatcher runs it: sections' row is then none of its), then the dispatcher's or, with no dispatcher's, the router's
   * short of points set for another; else the sim's net (`Sim.heldBy`: short of a crossing or switch another is on,
   * close behind it, nose to nose) or, for a train on no line, the line's train it stands short of (`clear`). Null: none.
   * `sections`: sections' rows read at all (they're on).
   */
  waitOn(sim: Sim, t: Train, dispatched: (train: Train) => boolean, sections: boolean): number | null {
    const own = sections && !dispatched(t);
    for (const car of t.cars) {
      if (car.kind !== "engine") continue;
      const w = own ? this.block.get(car.id) : undefined;
      const b = w && "engine" in w ? w.engine : -1;
      if (b >= 0) {
        const by = sim.findCar(b)?.train;
        if (by) return by.id;
      }
      const d = this.dispatched.get(car.id);
      const on = d === undefined ? -1 : this.dispatchedOn(d);
      const p = on >= 0 ? undefined : this.points.get(car.id)?.wait;
      const r = on >= 0 ? on : p?.kind === "points" ? p.by : -1;
      if (r >= 0) {
        const by = sim.findCar(r)?.train;
        if (by) return by.id;
      }
    }
    return this.behind(sim, t.id);
  }

  /**
   * The train (its id) a train stands behind, held where it stands: by the sim's net (`Sim.heldBy`: short of a crossing
   * or switch another is on, close behind it, nose to nose) or, for a train on no line, short of a line's (`clear`).
   * Null: none.
   */
  behind(sim: Sim, trainId: number): number | null {
    const net = sim.heldBy(trainId);
    if (net !== null) return net;
    const c = this.clear.get(trainId);
    return c && c.tick >= sim.ticks - 1 && sim.getTrain(c.by) ? c.by : null;
  }
}

const bySim = new WeakMap<object, HoldTable>();

/** The sim's one hold table (made on first asking). */
export function holdsOf<D = unknown>(sim: object): HoldTable<D> {
  let h = bySim.get(sim);
  if (!h) bySim.set(sim, (h = new HoldTable()));
  return h as HoldTable<D>;
}
