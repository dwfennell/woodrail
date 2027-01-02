import type { DragTarget } from "./drag-rule";

/**
 * Long-press to pick up, on touch: a finger that rests on a piece, a train, a placed industry or cargo picks it up into a
 * drag without selecting it first. A finger that moves first pans, as it always has (see `dragMoves`), so panning a busy
 * map never grabs anything; a quick tap still selects (or, on cargo, moves it).
 *
 * HOLD_MS: 250 ms (was 380, which players found too slow to be the main way of moving things). A pan has left the
 * slop long before it: a finger landing to pan moves within a frame or two (a quick one 10 px in 30 to 60 ms, a slow
 * start by 150), and it's the slop crossed first, by the events' own times, that makes it a pan however late the moves
 * arrive. A tap is mostly over by 150 ms; a slow one held past 250 lifts the piece, but letting go unmoved puts it back
 * and selects it, as the tap would have. Well short of the phone's own long-press menus (400 to 500 ms).
 *
 * DRAW_HOLD_MS: 380 ms, drawing, on a line's body, where a drag draws a branch: a branch stroke started slowly (a few
 * pixels a frame, QA Draw N1) needs the longer wait to show it's leaving the line before the hold picks the piece up.
 *
 * HOLD_SLOP: 10 px. A finger held still wobbles a few pixels; 10 is what a tap allows here (and about what iOS allows a
 * long press), so a deliberate hold isn't spoilt by a tremble, while a pan has left it within its first frames.
 *
 * It's decided by when things happened (the events' own timestamps), not by which arrives first: on a slow phone the
 * moves of a pan can be delivered after the hold's timer, and the timer can fire late after a real hold.
 */
export const HOLD_MS = 250;
export const DRAW_HOLD_MS = 380;
export const HOLD_SLOP = 10;

/**
 * Long-press on a switch's lever to pin it (or unpin it), with a mouse as well as a finger: PIN_HOLD_MS, 450 ms. A
 * little longer than a pickup's hold, since a lever is tapped often (a tap flips it) and a slow tap mustn't pin, and
 * nothing lifts under the finger to say it's coming; still short of the phone's own long-press menus. Decided as a
 * pickup's hold is (`decideHold`, `undoesHold` with this time).
 */
export const PIN_HOLD_MS = 450;

/**
 * What can be picked up with a long press: track, a train, an industry, cargo off a pile or a wagon (props and roads
 * still want selecting first).
 */
export function holdPicksUp(target: DragTarget, pointerType: string): boolean {
  if (pointerType === "mouse") return false;
  return target === "piece" || target === "car" || target === "depot" || target === "cargo";
}

/** Where a press that may become a hold has got to. */
export type HoldOutcome = "wait" | "hold" | "pan" | "cancel";

/**
 * A press that may become a hold: `strayedAt` is when (ms after it came down, by the events' timestamps) the finger
 * first went `HOLD_SLOP` or more from where it came down, or null if it hasn't; `elapsed` is how long it's been down as
 * of the latest event seen (or now); `touches` the fingers on the screen. A second finger cancels it (two fingers move
 * the view). If it strayed before `HOLD_MS` it's a pan, whenever that move is delivered; if it rested `HOLD_MS` first
 * it's a hold, even if it has moved since (it was picked up, then dragged) or the timer that checks it ran late.
 */
export function decideHold(strayedAt: number | null, elapsed: number, touches: number, ms = HOLD_MS): HoldOutcome {
  if (touches > 1) return "cancel";
  if (strayedAt !== null && strayedAt < ms) return "pan";
  if (elapsed >= ms || strayedAt !== null) return "hold";
  return "wait";
}

/**
 * After a pickup made by the hold's timer (no move seen yet), an event delivered late: does it show the press wasn't a
 * hold after all? Yes if it happened (`at`, ms after the press, by its own timestamp) before `HOLD_MS` and the finger
 * had then strayed past the slop (a pan) or been lifted (a tap).
 */
export function undoesHold(at: number, travel: number, lifted: boolean, ms = HOLD_MS): boolean {
  return at < ms && (lifted || travel >= HOLD_SLOP);
}

/**
 * Drawing, a press on a line's body (a branch's start): this far (px) off the line, across it, and it's begun to leave
 * it (a slow-starting branch stroke), not a hold. A resting finger wobbles 4 to 6 px (QA: a 4 px wobble across the
 * line drew a switch and a curve); a slow start, a few pixels a frame, is past 7 within a few frames of the
 * hold's `DRAW_HOLD_MS`. Along the line, a wobble up to the hold's own slop.
 */
export const BRANCH_SLOP = 7;

/**
 * Drawing, a press on a line's body, the finger now (dx, dy) screen px from where it came down: has it strayed (begun
 * to leave the line: `BRANCH_SLOP` across it, `across` being the line's screen normal; or `HOLD_SLOP` any way)?
 * Strayed before `HOLD_MS`, it draws a branch rather than picking the piece up (QA: a branch stroke started slowly,
 * a few pixels a frame, picked the straight up and moved it).
 */
export function branchStrayed(dx: number, dy: number, across: readonly [number, number] | undefined): boolean {
  if (Math.hypot(dx, dy) >= HOLD_SLOP) return true;
  return !!across && Math.abs(dx * across[0] + dy * across[1]) >= BRANCH_SLOP;
}
