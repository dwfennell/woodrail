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
 * It's a view over the hold table (routing/holds.ts): each wait as its holder wrote it (`held`, `points`, `block`,
 * `aside`), for the card, which says what kind of wait it is, and the one answer to who it waits on (`waitsOn`, step 8),
 * which stall detection follows. The line's room (`Sections.fullness`, `heldForRoom`, `spareOn`, `singleTrack`) isn't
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
  /**
   * The train (its id) its train waits on, the one answer (routing redesign step 8): the first of its holds in the hold
   * table that names a train (`HoldTable.waitOn`: sections', then the dispatcher's or the router's, then the sim's net or
   * a line's train it stands short of). Stall detection follows its chains of these. Null: none.
   */
  readonly waitsOn: number | null;
}
