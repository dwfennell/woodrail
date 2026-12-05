/**
 * Steps: moments in a game that aren't goals, counted the way goals are (docs/stats.md) so the Activity dashboard can
 * see where players get to between them, and where they stop. The player never sees them. Each is sent once a railway
 * (Game mode), as a `step` event: plain counts, or under the id of a player who shares stats.
 *
 * The steps, by what they answer:
 * - The early game's wall, "Run two trains at once": `second-engine` (a second engine on the map), `two-switches` (two
 *   switches laid: a passing loop needs both).
 * - Research: `learn:<row id>` as each row is learned.
 * - Help: `explainer:<id>` (a "Learn more" sheet opened), `show-me` (Show me on a goal).
 * - Jams: `jam:<detector id>` (situation-tips.ts: a jam that lasted, whether or not its tip showed).
 */
import { getPieceDef, type PieceTypeId } from "../track";
import type { World } from "../game/world";

/** A step's id: a word, or a kind and a name ("learn:switches"); short, so the Worker keeps it whole. */
const STEP = /^[a-z0-9]+(?:[-_][a-z0-9]+)*(?::[a-z0-9]+(?:[-_][a-z0-9]+)*)?$/;
export const isStepId = (id: unknown): id is string => typeof id === "string" && id.length <= 48 && STEP.test(id);

/** The steps done in this railway (kept beside its goals: `saveSteps`). */
export class StepTracker {
  private readonly done: Set<string>;

  constructor(done: readonly string[] = []) {
    this.done = new Set(done.filter(isStepId));
  }

  /** Mark a step done; true the first time (send it then), false after, or for an id that isn't one. */
  mark(id: string): boolean {
    if (!isStepId(id) || this.done.has(id)) return false;
    this.done.add(id);
    return true;
  }

  has(id: string): boolean {
    return this.done.has(id);
  }

  ids(): string[] {
    return [...this.done];
  }
}

/**
 * The steps the railway shows now (from the goals' check, never per frame). A step already done isn't looked for again,
 * so the piece walk stops once two switches have been seen.
 */
export function worldSteps(w: World, done: (id: string) => boolean): string[] {
  const out: string[] = [];
  if (!done("second-engine") && w.sim.trainCount >= 2) out.push("second-engine");
  if (!done("two-switches")) {
    let n = 0;
    for (const id of w.layout.pieceIds()) {
      const p = w.layout.getPiece(id);
      if (p && getPieceDef(p.type as PieceTypeId, p.flipped).isSwitch && ++n >= 2) break;
    }
    if (n >= 2) out.push("two-switches");
  }
  return out;
}
