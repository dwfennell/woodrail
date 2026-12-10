import type { Sim, Train } from "../sim";
import type { BlockWait } from "../economy/sections";
import type { Stuck } from "../economy/stalls";
import type { RouteWait } from "./router";

/**
 * A train's intent (code review C2): who runs it, where it's going, and why it waits, as one type served by
 * `Traffic.intentOf(engine)`. The cards (`game/engine-status.ts`), the tips (`game/situation-tips.ts`), the invariants
 * (`sim/invariants.ts`) and stall detection (`economy/stalls.ts`) read a train's waits from this, never from sections,
 * the router or the dispatcher themselves, so routing step 8 (waits from failed reservations, routing redesign §4)
 * changes the one producer, not five readers.
 *
 * Today it's a view over the four sources, each wait as its own source has it (`held`, `points`, `block`, `aside`):
 * where two disagree, each reader keeps the order it has always taken them in (the card names the dispatcher's, then
 * the router's, then sections'; stall detection sections', then the router's), so nothing a card says or a train does
 * changes. Step 8 makes them one. The line's room (`Sections.fullness`, `heldForRoom`, `spareOn`, `singleTrack`) isn't
 * a wait and stays sections' (the room rule stays: §3.14).
 *
 * Each field is read when asked (`Traffic.intentOf` returns a view, not a copy): a card asks for a few of them, stall
 * detection for two.
 */
export interface TrainIntent {
  /** The engine (or the first car of a train with none) it's about. */
  readonly engine: number;
  /**
   * Who runs it: the dispatcher (it holds the train: its cap and its steering), sections (it has a route or a line),
   * or the player's hand (lever on, no route: it goes anywhere).
   */
  readonly controller: "dispatcher" | "sections" | "hand";
  /** The piece it heads for (its next stop, or the via point it's aimed at); −1: none on the map. */
  readonly aim: number;
  /** Stuck for good, and why (stall detection, as of its last look); null: it isn't. */
  readonly stuck: Stuck | null;
  /**
   * Held by the dispatcher, standing, for another train (`by`, an engine) whose way its move needs; `single`: for that
   * train to clear the single line ahead (one at a time: dispatcher spec §2.2a). Null: not, or no dispatcher.
   */
  readonly held: { by: number; single: boolean } | null;
  /** Held by the dispatcher where it stands with no move on round its line at all (`Dispatcher.noWayOn`). */
  readonly noWay: boolean;
  /** Waiting short of points: set for another train, or a red (pinned) switch against its way (the router's, §3.3). */
  readonly points: RouteWait | null;
  /**
   * Sections' wait (a train of its line, the slot ahead, room on its line). With the dispatcher holding it, sections'
   * wait is none of its (left as it stood, stale): readers that know so skip it.
   */
  readonly block: BlockWait | null;
  /** The train it's letting by, stepped aside into a spare siding or platform for it (sections); −1: none. */
  readonly aside: number;
}

/** A wait that names the train it's for (`BlockWait`'s with an `engine`), and that train; −1: none. */
export function blockBy(w: BlockWait | null): number {
  return w && "engine" in w ? w.engine : -1;
}

/**
 * The train (its id) a standing train waits for, as stall detection follows its chains (routing spec §16 Q3): for each
 * of its engines, sections' wait (not for a train the dispatcher holds) and then the dispatcher's or the router's; else
 * the sim's (`Sim.heldBy`: short of a crossing or switch another is on, close behind it, nose to nose) or, for a
 * lineless train, short of a line's (`behind`). This is the four-source merge step 8 replaces with the table.
 */
export function waitedOn(sim: Sim, t: Train, intentOf: (engine: number) => TrainIntent, behind: (trainId: number) => number | null): number | null {
  for (const car of t.cars) {
    if (car.kind !== "engine") continue;
    const i = intentOf(car.id);
    const w = i.controller === "dispatcher" ? -1 : blockBy(i.block);
    if (w >= 0) {
      const by = sim.findCar(w)?.train;
      if (by) return by.id;
    }
    const held = i.held;
    const points = held ? null : i.points;
    const r = held ? held.by : points?.kind === "points" ? points.by : -1;
    if (r >= 0) {
      const by = sim.findCar(r)?.train;
      if (by) return by.id;
    }
  }
  return sim.heldBy(t.id) ?? behind(t.id);
}
