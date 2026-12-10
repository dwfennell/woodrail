/**
 * What the sim and its parts (bridges.ts, lifts.ts) share for looking ahead along the track: one scratch `Advance`
 * (the same object for all of them, as it was before they were split out of sim.ts), and how a train comes up to a
 * closed end (a lift's, a raised lift bridge's).
 */
import { createAdvance } from "./cursor";

/** The look ahead's scratch walk: read its status and distance straight after the walk that wrote them. */
export const lookAdv = createAdvance();
/** How far (mm) short of a lift's platform end, or of a closed lift's (or raised bridge's) end, a train's front face halts. */
export const LIFT_FACE_GAP = 2;
/** How far (mm) past its braking distance a train looks for a lift's end, and counts as coming in to one. */
export const LIFT_LOOK = 24;
