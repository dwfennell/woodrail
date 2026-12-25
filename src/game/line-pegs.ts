import type { Economy } from "../economy";

/**
 * Line pegs (spec 2026-12-10-station-line-pegs.md): a painted peg in each line's colour on the sign of every stop it
 * calls at, on the station's name board and on the Map view's labels. Pure: worked out again only when the lines
 * change (`Economy.linesVersion`), never per frame.
 */

/** What a sign draws: these colours as pegs, then "+N" for `more` lines past them. */
export interface PegRow {
  colours: string[];
  more: number;
}

/** A line calling at a stop: its id, colour and name. */
export interface LineCall {
  id: number;
  colour: string;
  name: string;
}

/** Most pegs on a station's name board, on a full Map view label, and on a compact one (then "+N"). */
export const BOARD_PEGS = 5;
export const LABEL_PEGS = 4;
export const COMPACT_PEGS = 3;

/**
 * Depot id → the lines that call there, by line id (the order the lines were made, so a peg never
 * jumps when another line is edited). A line calls at a depot when one of its stops is that depot (a via, passed, is
 * not), and counts once there however often it stops. Only a line with a train on it serves anyone: one with none
 * (or a call home, `transient`) has no peg. Two lines of one colour are two pegs.
 */
export function callsAt(economy: Economy): Map<number, LineCall[]> {
  const run = new Set(economy.lineIdOf.values());
  const lines = [...economy.lines.values()].filter((l) => !l.transient && run.has(l.id)).sort((a, b) => a.id - b.id);
  const out = new Map<number, LineCall[]>();
  for (const line of lines) {
    const seen = new Set<number>();
    for (const stop of line.stops) {
      if (seen.has(stop.depotId)) continue;
      seen.add(stop.depotId);
      const call = { id: line.id, colour: line.colour, name: line.name };
      const list = out.get(stop.depotId);
      if (list) list.push(call);
      else out.set(stop.depotId, [call]);
    }
  }
  return out;
}

/** `colours` as drawn with room for `max` pegs: all of them if they fit, else the first `max - 1` and "+N" for the rest. */
export function pegRow(colours: readonly string[], max: number): PegRow {
  if (colours.length <= max) return { colours: [...colours], more: 0 };
  const shown = Math.max(0, max - 1);
  return { colours: colours.slice(0, shown), more: colours.length - shown };
}

/** A row's key: two rows with the same key are drawn the same ("" for none). */
export function pegKey(row: PegRow | null): string {
  return row && (row.colours.length > 0 || row.more > 0) ? `${row.colours.join(",")}+${row.more}` : "";
}
