/**
 * What the sim and its parts (bridges.ts, lifts.ts, signals.ts) share for looking ahead along the track: one scratch
 * `Advance` (the same object for all of them, as it was before they were split out of sim.ts), how a train comes up to
 * a closed end (a lift's, a raised lift bridge's), and where it stands short of a hold's end.
 */
import { createAdvance, type Cursor } from "./cursor";

/** The look ahead's scratch walk: read its status and distance straight after the walk that wrote them. */
export const lookAdv = createAdvance();
/** How far (mm) short of a lift's platform end, or of a closed lift's (or raised bridge's) end, a train's front face halts. */
export const LIFT_FACE_GAP = 2;
/** How far (mm) past its braking distance a train looks for a lift's end, and counts as coming in to one. */
export const LIFT_LOOK = 24;
/**
 * How far (mm) short of where it's held a train stands with its nose: a red mark's joint, a slot's end (sections). One
 * distance for the sim and sections (routing redesign §6 F2); "at a signal" is otherwise its front axle short of the
 * joint, not a distance.
 */
export const STAND_SHORT = 6;
/** A train fits a stretch (a loop road, a signal's waiting point) if it's this much (mm) shorter than it. */
export const ROAD_MARGIN = 2 * STAND_SHORT;
/** A block runs on through at most this many pieces (a loop with no signal in it ends somewhere). */
export const MAX_BLOCK = 64;
/** The caps' scratch walk and cursor (sim.ts's `endAhead` and `aheadOnTrack`, track-ahead.ts's `crossCap` and `rackCap`). */
export const crossAdv = createAdvance();
export const crossAt: Cursor = { pieceId: -1, pathIndex: 0, reversed: false, s: 0 };
