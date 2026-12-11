import type { BlockWait } from "../economy/sections";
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
 * The hold table (routing redesign step 7): every hold on a train, in one place, so there is one place that says why a
 * train is held. Each holder writes its own row here and keeps nothing of it elsewhere: sections a line's train's wait
 * (`block`), the router its wait short of points (`points`), the dispatcher its holds (`dispatched`: where each train it
 * runs may run to, and what it waits on). The readers (`TrainIntent`, routing/intent.ts, and through it the cards, the
 * tips, the invariants and stall detection) read it here. Step 8 makes the waits failed bookings, and merges the rows.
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
}

const bySim = new WeakMap<object, HoldTable>();

/** The sim's one hold table (made on first asking). */
export function holdsOf<D = unknown>(sim: object): HoldTable<D> {
  let h = bySim.get(sim);
  if (!h) bySim.set(sim, (h = new HoldTable()));
  return h as HoldTable<D>;
}
