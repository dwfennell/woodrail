import { DRAW_LOOKAHEAD, type DrawLine, type PieceTypeId } from "../track";
import { msg, say, tr } from "../i18n";

/** The finger this far (mm) on with the line not growing (and nothing in its way): it's stuck (see `DrawNotice`). */
export const STALL_MM = 2 * DRAW_LOOKAHEAD + 100;
/**
 * Stuck, mid-stroke, it says so only once the finger has gone on this much further (mm) with the line still stuck: a
 * hitch the line gets past (QA: "Too sharp" on dead-straight strokes that then connected) says nothing. Stuck when
 * the finger lifts, it's said then.
 */
export const STALL_HOLD = 150;

export const TOO_SHARP = msg("Too sharp: draw a wider bend");
/** How "Couldn't join the station: …" starts (see `DrawNotice.unjoined`). */
// not shown: what a test looks for
export const UNJOINED_START = "Couldn't join ";

/**
 * What a drawn line says as it goes and when the finger lifts (DrawHand's toasts): stuck behind the finger ("Too
 * sharp", or which piece it needed and may not use), the piece it stopped at, or a piece it had to do without. Once a
 * stroke for being stuck. Pure: what to say is returned, for DrawHand to toast.
 */
export class DrawNotice {
  private told = false;
  /** How far the finger has gone (mm) since the line last grew, and in all; where it was; how far in all when it stuck. */
  private sinceGrown = 0;
  private travel = 0;
  private lastX = NaN;
  private lastZ = NaN;
  private stuckAt: number | null = null;

  constructor(
    /** What to say of a piece the line needed and may not use: not learned yet, or none left in the box. */
    private readonly outOf: (type: PieceTypeId) => string,
    /** The piece's name for "No … left" (as the tray shows it). */
    private readonly name: (type: PieceTypeId) => string,
    /** A piece not learned yet (Game mode), as the tray says it, or null. */
    private readonly unlearned: (type: PieceTypeId) => string | null = () => null,
    /**
     * Wanting this piece, say nothing mid-stroke, only at the lift if it's still wanted: a ramp, with Tunnels learned
     * (the line may yet back up and go under the hill: QA 2026-11-05 #12, "Out of ramps…" shown on a stroke that then
     * tunnelled).
     */
    private readonly quiet: (type: PieceTypeId) => boolean = () => false,
  ) {}

  /** A new stroke. */
  start(): void {
    this.told = false;
    this.sinceGrown = 0;
    this.travel = 0;
    this.lastX = NaN;
    this.lastZ = NaN;
    this.stuckAt = null;
  }

  /** The finger moved to `p` (on the ground), the line having had `before` pieces: what to say now, or null. */
  moved(line: DrawLine, p: { x: number; z: number }, before: number): string | null {
    // (Kept as numbers: nothing made on a pointer move.)
    if (!Number.isNaN(this.lastX)) {
      const d = Math.hypot(p.x - this.lastX, p.z - this.lastZ);
      this.sinceGrown += d;
      this.travel += d;
    }
    this.lastX = p.x;
    this.lastZ = p.z;
    // (Grown or taken back: not stuck. Nor while going back over the line.)
    if (line.pieces.length !== before || line.goingBack) this.sinceGrown = 0;
    // Stuck behind the finger (a corner no piece can turn, a circle too tight, or no piece left that fits), not where
    // it's blocked (that ghost shows red): said once a stroke, if it stays stuck a while.
    const stuck = line.stalled || (this.sinceGrown > STALL_MM && !line.stopped && !line.pieces.some((q) => q.blocked));
    if (!stuck) {
      this.stuckAt = null;
      return null;
    }
    this.stuckAt ??= this.travel;
    if (this.told || this.travel - this.stuckAt < STALL_HOLD) return null;
    if (line.refused && this.quiet(line.refused)) return null;
    this.told = true;
    return this.stuckWhy(line);
  }

  /**
   * The finger lifted (the line finished): what to say, or null. `placed`: how many pieces go down; `merged`: it was
   * let go on a line it comes in to (closed onto it, as a closed line is).
   */
  lifted(line: DrawLine, placed: number, merged = false): string | null {
    // (A closed line has nothing past where it closed: nothing to say.)
    const blocked = line.stopped === "closed" || merged ? null : line.pieces.find((p) => p.blocked)?.blocked;
    if (blocked) return blocked;
    if (line.refused) {
      const why = this.unlearned(line.refused);
      if (why) return why;
      // (Held back mid-stroke: said now, as it would have been, with why it didn't go under.)
      if (this.quiet(line.refused) && !this.told) return this.outOf(line.refused);
      const pieces = this.name(line.refused);
      return placed > 0 ? tr("No {pieces} left: the line used other pieces", { pieces }) : tr("No {pieces} left", { pieces });
    }
    // Left behind, and not said yet (QA: a tight U-turn laid nothing and said nothing).
    if (!this.told && line.leftBehind) return this.stuckWhy(line);
    return null;
  }

  /**
   * The line went down with its end facing `what`'s free end ("the station") a little way off, not joined: no piece,
   * nor bending the line within the joints' play, closes that gap.
   */
  unjoined(what: string): string {
    return tr("Couldn't join {track}: no pieces fit the gap. Draw in from a little further back", { track: what });
  }

  private stuckWhy(line: DrawLine): string {
    return line.refused ? this.outOf(line.refused) : say(TOO_SHARP);
  }
}
