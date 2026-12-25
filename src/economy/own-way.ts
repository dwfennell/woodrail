/**
 * Trains sections book nothing for book their own way (routing redesign §3.10, `ownWay`): on no line, or on a line
 * sections don't manage, the way just ahead as the points lie, in the table a line's trains book in, so a line's trains
 * see it as a hold; a train on no line stands where it ends. Split out of sections.ts (`Sections`), which asks it from
 * its reach and keeps `ownWayOf` as a delegate.
 */
import { getPieceDef, pointsWayFrom, type Layout } from "../track";
import { CAR_SPECS, COUPLER_GAP, STAND_SHORT, stopDistance, type Cursor, type Sim, type Train } from "../sim";
import { next, SEARCH, waysFrom } from "../routing/graph";
import type { Booked, TrackBookings } from "../routing/bookings";
import type { HoldTable } from "../routing/holds";
import { lengthOfPath } from "./waiting-points";
import type { SectionsHost } from "./sections";

/** The step (mm) a train's own way stands it short of another's axle by, and `clearPointsReach` walks by (`ownWay`). */
export const CLEAR_STEP = 16;

/** What a train's own way reads of sections. */
export interface OwnWayHost {
  /** Are sections on (`Sections.enabled`)? */
  enabled(): boolean;
  /** The last tick a line was managed (`Sections.line`). */
  managedTick(): number;
  /** A train's front cursor (its tail's, flipped, `back`). */
  front(train: Train, back: boolean): Cursor;
}

export class OwnWays {
  constructor(
    private readonly layout: Layout,
    private readonly sim: Sim,
    private readonly host: SectionsHost,
    private readonly books: TrackBookings,
    private readonly holds: HoldTable,
    private readonly h: OwnWayHost,
  ) {}

  /**
   * Trains sections book nothing for that book their own way (`ownWay`: on no line, or a line sections don't manage), by
   * train id: the tick they last did. `sweepBooked` leaves their bookings be while they're kept up.
   */
  readonly ownBooked = new Map<number, number>();

  /**
   * A train sections book nothing for books its own way (routing redesign §3.10): on no line (hand-run, or put down off a
   * line's network), or on a line sections don't manage. Where a line is managed and another train is about, its way
   * just ahead, the points as they lie, from its front to its stopping distance and a little more, is booked in the
   * table the line's trains book in, up to the first piece another train holds (under its cars or booked): so a line's
   * train sees it as a hold, as it sees another line's train's booking, and isn't sent into its way. Its lever off,
   * turning, or no line managed: nothing (what it had goes back).
   *
   * `stand`: it stands short of what it can't book (a train on no line): its reach, how far (mm) ahead of its nose its
   * booking ends where another train holds the next piece (short of that train's nearest axle on it, as `clearReach`
   * stood it till step 9); Infinity where it booked as far as it looks. Standing so, the train it stands short of is the
   * hold table's `clear` row (`HoldTable.waitOn`). Not `stand` (a line's train sections don't manage): booked, and it runs
   * as before (Infinity). Not `book` (a train on no line working a line's track, its moves its booking): only its reach.
   */
  ownWay(train: Train, stand: boolean, book = true): number {
    const net = this.host.drive(train);
    if (net === 0 || train.turnback >= 0 || !this.h.enabled() || this.sim.trainCount < 2 || this.sim.ticks - this.h.managedTick() > 1) {
      if (book && this.ownBooked.delete(train.id)) this.books.unbook(train.id);
      return Infinity;
    }
    const { layout } = this;
    const table = this.books.now();
    const c = this.h.front(train, net < 0);
    const lead = net < 0 ? train.cars[train.cars.length - 1] : train.cars[0];
    const inset = CAR_SPECS[lead.kind].bogieInset;
    const gap = 2 * inset + COUPLER_GAP;
    const look = stopDistance(train.speed) + gap + 4 * CLEAR_STEP;
    const list: Booked[] = [];
    let reach = Infinity;
    let by = -1;
    // (From its front axle: another train's axle ahead on its own piece first, then piece by piece along the way.)
    let at = c.pieceId;
    let len = lengthOfPath(layout, at, c.pathIndex);
    let d = -c.s;
    let path = c.pathIndex;
    let forward = !c.reversed;
    let entry = -1;
    for (let k = 0; k < SEARCH; k++) {
      if (k > 0) {
        // (Another train's hold on it, by a road that meets its own: it stands short of it. Not booking (a line's
        // track it works), only another's cars: the moves are sections'.)
        const b = table.blocker(at, 1 << path, train.id, book ? undefined : "under");
        if (b !== -1) by = b;
      }
      // (Another train's axle on its road here, ahead of it: up to that. Not onto points or a crossing another train is
      // on, behind it or not (§3.8: the piece is the unit there): short of them, so it never stands on them behind a
      // train that stops with its tail on them (route-stuck.txt, two hand-run trains following round the ring).)
      const plain = k === 0 || by === -1 || this.plainPiece(at);
      const first = plain ? this.axleAhead(train, at, path, forward, k === 0 ? c.s : -Infinity, len) : null;
      if (first !== null) {
        by = first.trainId;
        reach = d + first.along - gap;
      } else if (by !== -1) reach = d - inset;
      if (by !== -1) break;
      if (k > 0) list.push({ pieceId: at, path });
      d += len;
      if (d - inset > look) break;
      const piece = layout.getPiece(at);
      if (!piece) break;
      const p = getPieceDef(piece.type, piece.flipped).paths[path];
      const exit = forward ? (p.to ?? -1) : p.from;
      const n = exit < 0 ? null : next(layout, at, exit);
      if (!n) break;
      const ways = waysFrom(layout, n.pieceId, n.entry);
      if (ways.length === 0) break;
      const w = ways.length > 1 ? (ways[pointsWayFrom(layout, n.pieceId, n.entry, ways.length)] ?? ways[0]) : ways[0];
      at = n.pieceId;
      entry = n.entry;
      path = w.path;
      const np = layout.getPiece(at)!;
      forward = getPieceDef(np.type, np.flipped).paths[path].from === entry;
      len = lengthOfPath(layout, at, path);
    }
    if (book) this.keepOwn(train.id, list);
    if (!stand || by === -1) return Infinity;
    const room = Math.max(0, reach);
    // (Within a step of it: as good as there. It waits for that one, however long (routing spec §16 Q3), saying who for:
    // the hold table's `clear` row, read as its wait (`HoldTable.waitOn`).)
    if (room <= CLEAR_STEP) {
      const clear = this.holds.clear;
      clear.set(train.id, { by, tick: this.sim.ticks });
      if (clear.size > 4 * this.sim.trainCount) for (const [id, x] of clear) if (x.tick < this.sim.ticks - 1) clear.delete(id);
      return 0;
    }
    return room - CLEAR_STEP + STAND_SHORT;
  }

  /**
   * Of the other trains, the nearest axle on piece `pieceId`'s road `path` ahead of `from` (how far along it, the way a
   * train going `forward` (from the path's start) runs it), and its train; null: none. With `from` −Infinity, any on it.
   */
  private axleAhead(own: Train, pieceId: number, path: number, forward: boolean, from: number, len: number): { trainId: number; along: number } | null {
    let best: { trainId: number; along: number } | null = null;
    for (const h of this.books.now().holdsOn(pieceId)) {
      if (h.key === own.id || h.kind !== "under" || !((h.mask >> path) & 1)) continue;
      const t = this.sim.getTrain(h.key);
      if (!t || t.derailed) continue;
      for (const b of t.bogies) {
        if (b.pieceId !== pieceId || b.pathIndex !== path) continue;
        // (The cursor's own way along the path is `s`; turned to this train's way, its distance from where it came on.)
        const along = b.reversed === !forward ? b.s : len - b.s;
        if (along < from - 1e-6) continue;
        if (!best || along < best.along) best = { trainId: t.id, along };
      }
    }
    return best;
  }

  /** A piece with one path (not points, a crossing or a deck)? */
  private plainPiece(pieceId: number): boolean {
    const piece = this.layout.getPiece(pieceId);
    return !!piece && getPieceDef(piece.type, piece.flipped).paths.length === 1;
  }

  /** Book a train's own way (`ownWay`): `list` in place of what it had, unless that's the same pieces. */
  private keepOwn(trainId: number, list: readonly Booked[]): void {
    this.ownBooked.set(trainId, this.sim.ticks);
    const had = this.books.bookedOf(trainId);
    if (had.length === list.length && had.every((x, i) => x.pieceId === list[i].pieceId && x.path === list[i].path)) return;
    if (list.length === 0) this.books.unbook(trainId);
    else this.books.book(trainId, list);
  }

  /** Is this train's booking its own way (`ownWay`), not a move sections granted it? */
  ownWayOf(trainId: number): boolean {
    return this.ownBooked.has(trainId);
  }
}
