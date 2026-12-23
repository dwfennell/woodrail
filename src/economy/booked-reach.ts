/**
 * Where a train's booking ends ahead of it (`bookedReach`: the one cap's reach on a granted move, routing redesign
 * §3.5), and the step a held train takes clear of the points under it (`clearPointsReach`, §4.6 F5). Track sums over
 * the booking table, kept per booking. Split out of sections.ts (`Sections`), which asks both from its reach.
 */
import { getPieceDef, type Layout } from "../track";
import { ADV_OK, advanceCursor, CAR_SPECS, COUPLER_GAP, createAdvance, flipCursor, STAND_SHORT, type Cursor, type Sim, type Train } from "../sim";
import { next } from "../routing/graph";
import type { Booked, TrackBookings } from "../routing/bookings";
import { trainLength } from "../sim/train-cars";
import { CLEAR_STEP } from "./own-way";
import { blockEdge, lengthOfPath } from "./waiting-points";
import type { TrainState } from "./sections";
import { SECTIONS_MEMO } from "./sections-memo";

/** `clearPointsReach`'s scratch for its walk (by `CLEAR_STEP`). */
const clearAdv = createAdvance();

export class BookedReach {
  constructor(
    private readonly layout: Layout,
    private readonly sim: Sim,
    private readonly books: TrackBookings,
  ) {}

  /**
   * How far (mm) ahead of its nose a train's booking ends, on the move it's granted (routing redesign §3.5: the one
   * cap's reach): from its front's piece (on the booking, or in the slot it sets out from, the booking from that slot's
   * end on) along what it has booked. Its booking's pieces are kept as each one's distance from its end to the
   * booking's (`remOf`), worked out once a booking. Infinity, as before step 7, where it has none or its front isn't on
   * it (the next look sorts it).
   */
  bookedReach(st: TrainState, train: Train, front: Cursor, net: number): number {
    const list = this.books.bookedOf(train.id);
    if (list.length === 0) return Infinity;
    const rem = this.remOf(list);
    // (To the end of the track: no hold's end in sight.)
    if (rem.size === 0) return Infinity;
    const lead = net < 0 ? train.cars[train.cars.length - 1] : train.cars[0];
    const rest = lengthOfPath(this.layout, front.pieceId, front.pathIndex) - front.s - CAR_SPECS[lead.kind].bogieInset;
    // (In the slot it sets out from: its booking begins at the slot's end. First: a move round a ring back to this slot
    // books its pieces again at the end.)
    if (st.slot >= 0 && st.beyond !== Infinity && st.exitPiece === list[0].pieceId) return rest + st.beyond + STAND_SHORT + lengthOfPath(this.layout, list[0].pieceId, list[0].path) + rem.get(list[0].pieceId * 8 + list[0].path)!;
    const here = rem.get(front.pieceId * 8 + front.pathIndex);
    if (here !== undefined) return rest + here;
    return Infinity;
  }

  /**
   * A booking's pieces (by piece × 8 + path), each with how far (mm) from its end the booking ends (a piece booked twice,
   * a way round a ring: its first time). Kept by the booking: one given back behind the tail is the same list, shorter
   * at its start, and what's left keeps its distances.
   */
  private remOf(list: readonly Booked[]): ReadonlyMap<number, number> {
    const hit = this.rems.get(list);
    if (hit) return hit;
    const rem = new Map<number, number>();
    // (Booked to the end of the track (a buffer, an open end): that's where it turns, not a hold's end. The sim brings it
    // up to the buffer; the booking's end doesn't stand it short of it.)
    if (this.endsTrack(list)) {
      this.rems.set(list, rem);
      return rem;
    }
    let acc = 0;
    for (let i = list.length - 1; i >= 0; i--) {
      rem.set(list[i].pieceId * 8 + list[i].path, acc);
      acc += lengthOfPath(this.layout, list[i].pieceId, list[i].path);
    }
    this.rems.set(list, rem);
    return rem;
  }

  /** Does a booking end at the end of the track: its last piece's way out (away from the piece before) goes nowhere? */
  private endsTrack(list: readonly Booked[]): boolean {
    const last = list[list.length - 1];
    const piece = this.layout.getPiece(last.pieceId);
    if (!piece) return false;
    const path = getPieceDef(piece.type, piece.flipped).paths[last.path];
    const to = path.to ?? -1;
    if (to < 0) return true;
    const prev = list.length > 1 ? list[list.length - 2].pieceId : -1;
    for (const end of [path.from, to]) {
      const n = next(this.layout, last.pieceId, end);
      const other = end === path.from ? to : path.from;
      // (Its way out is the end not toward the piece before (or, booked alone, either end with nothing on).)
      if (!n && (prev < 0 || next(this.layout, last.pieceId, other)?.pieceId === prev)) return true;
    }
    return false;
  }

  private readonly rems = new WeakMap<readonly Booked[], Map<number, number>>();

  /**
   * F5's step clear of the points (§4.6): for a train held in a section with points or a crossing under it behind its
   * front axle, how far to run on (a reach) for its last car to be off them, if the track that takes is plain, free and
   * booked by nobody else (then booked for it). 0: nothing to clear, or it can't.
   */
  clearPointsReach(train: Train, net: number, front: Cursor): number {
    const { layout } = this;
    const lead = net < 0 ? train.cars[train.cars.length - 1] : train.cars[0];
    const tail = net < 0 ? train.cars[0] : train.cars[train.cars.length - 1];
    const inset = CAR_SPECS[lead.kind].bogieInset;
    const rearInset = CAR_SPECS[tail.kind].bogieInset;
    // (Its rear axle, facing the way it runs; walked on to its front axle: where it last leaves points.)
    const c: Cursor = net < 0 ? { ...train.bogies[0] } : { ...train.bogies[train.bogies.length - 1] };
    if (net < 0) flipCursor(layout, c);
    const span = trainLength(train) - inset - rearInset;
    // (Where it leaves them: kept while it stands, its length and the track the same (a held train asks every tick).)
    const hit = this.leaveMemo.get(train.id);
    let leave: number;
    if (SECTIONS_MEMO.on && hit && hit.piece === c.pieceId && hit.path === c.pathIndex && hit.s === c.s && hit.reversed === c.reversed && hit.span === span && hit.revision === layout.revision) {
      leave = hit.leave;
      if (SECTIONS_MEMO.verify) {
        SECTIONS_MEMO.hits.leave++;
        if (this.leaveOf(c, span) !== leave) throw new Error(`sections memo: points under train ${train.id} differ`);
      }
    } else {
      const at = { piece: c.pieceId, path: c.pathIndex, s: c.s, reversed: c.reversed };
      leave = this.leaveOf(c, span);
      this.leaveMemo.set(train.id, { ...at, span, revision: layout.revision, leave });
    }
    if (leave < 0) return 0;
    // (Points under its front too: no step clears them.)
    if (blockEdge(layout, front.pieceId)) return 0;
    const need = leave + rearInset + COUPLER_GAP;
    // (The track it runs onto: plain, and free.)
    const ahead: Booked[] = [];
    const a: Cursor = { ...front };
    let d = 0;
    for (let k = 0; d < need + inset && k < 4096; k++) {
      advanceCursor(layout, a, CLEAR_STEP, null, clearAdv);
      d += clearAdv.moved;
      if (ahead[ahead.length - 1]?.pieceId !== a.pieceId) {
        if (blockEdge(layout, a.pieceId)) return 0;
        ahead.push({ pieceId: a.pieceId, path: a.pathIndex });
      }
      if (clearAdv.status !== ADV_OK || clearAdv.moved === 0) return 0;
    }
    if (this.books.blockerOf(train.id, ahead) !== -1) return 0;
    for (const t of this.sim.trains()) if (t !== train && t.bogies.some((b) => ahead.some((x) => x.pieceId === b.pieceId))) return 0;
    if (this.books.bookedOf(train.id).length === 0) this.books.book(train.id, ahead);
    this.clearedPoints++;
    return need + STAND_SHORT;
  }

  /**
   * Walked from a train's rear axle `c` (facing the way it runs; moved) over `span` to its front axle: how far on it
   * last leaves points or a crossing (−1: none under it, or the track ends: `clearPointsReach` then does nothing).
   */
  private leaveOf(c: Cursor, span: number): number {
    const { layout } = this;
    let walked = 0;
    let leave = -1;
    let on = c.pieceId;
    for (let k = 0; walked < span && k < 4096; k++) {
      advanceCursor(layout, c, CLEAR_STEP, null, clearAdv);
      walked += clearAdv.moved;
      if (c.pieceId !== on) {
        if (blockEdge(layout, on)) leave = walked;
        on = c.pieceId;
      }
      if (clearAdv.status !== ADV_OK || clearAdv.moved === 0) return -1;
    }
    return leave;
  }

  private readonly leaveMemo = new Map<number, { piece: number; path: number; s: number; reversed: boolean; span: number; revision: number; leave: number }>();

  /** Ticks a held train stepped on clear of points (`clearPointsReach`), for tests and reports. */
  clearedPoints = 0;
}
