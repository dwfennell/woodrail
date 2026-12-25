/**
 * Active minutes: how much of a stretch of play someone was at the game, for the stats' "end" (beside its plain
 * `minutes`, the time the page was in view). The time between one input (a tap, click, key, wheel or pointer move) and
 * the next counts, but never more than `ACTIVE_GAP_MS` of it: a game left open in view adds at most that much after
 * its last input. Watching trains run for a minute or two without touching anything still counts.
 */
export const ACTIVE_GAP_MS = 3 * 60_000;

export class ActiveClock {
  /** The stretch being counted (its start, ms), NaN: none. */
  private from = Number.NaN;
  private last = 0;
  private ms = 0;

  /**
   * An input at `now`, in the stretch that began at `from` (null: not playing, nothing counted). A new `from` starts
   * the count afresh, from that stretch's start. Cheap: called on every pointer move.
   */
  input(now: number, from: number | null): void {
    if (from === null) return;
    if (from !== this.from) {
      this.from = from;
      this.last = from;
      this.ms = 0;
    }
    const gap = now - this.last;
    if (gap > 0) this.ms += gap < ACTIVE_GAP_MS ? gap : ACTIVE_GAP_MS;
    this.last = now;
  }

  /** The stretch that began at `from` ends at `now`: its active time (ms), counted to `now` as an input would. */
  end(now: number, from: number | null): number {
    if (from === null) return 0;
    this.input(now, from);
    const ms = this.ms;
    this.from = Number.NaN;
    this.ms = 0;
    return ms;
  }
}
