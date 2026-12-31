/**
 * The booking table (routing redesign §3.2, corrected by §6 F3): who holds which road of which piece. The unit is a
 * (piece, path), not a piece: two trains may hold the two roads of a double straight, or a crossover's two straights, at
 * once, because those paths don't foul (`track/points.ts`, `masksFoul`). On a switch, a crossing, a slip or a deck, any
 * two holds whose paths foul exclude each other.
 *
 * A hold is a train's (its key: a stable number per train) mask of paths on a piece, and what it's for: `under` (the
 * track under its cars, end to end: §6 F1, F8) or `ahead` (booked on ahead of it). A train may hold several pieces, and
 * several paths on one. The table only records and answers; the rules for when to take and give back are its users'.
 */
import { getPieceDef, masksFoul, pathLength, type Layout } from "../track";
import { UnderCache, type Cursor, type Sim, type Train } from "../sim";

export type HoldKind = "under" | "ahead";

export interface Hold {
  key: number;
  mask: number;
  kind: HoldKind;
}

export class BookingTable {
  private readonly byPiece = new Map<number, Hold[]>();
  private readonly byKey = new Map<number, Set<number>>();
  /** Bumped on every change (readers that cache by it see a new table). */
  version = 0;

  constructor(private readonly layout: Layout) {}

  /** Forget every hold. */
  clear(): void {
    if (this.byPiece.size === 0) return;
    this.byPiece.clear();
    this.byKey.clear();
    this.version++;
  }

  /** Record a hold of paths `mask` on a piece for train `key` (merged with one of the same kind it has there). */
  hold(pieceId: number, key: number, mask: number, kind: HoldKind): void {
    let list = this.byPiece.get(pieceId);
    if (!list) this.byPiece.set(pieceId, (list = []));
    const h = list.find((x) => x.key === key && x.kind === kind);
    if (h) {
      if ((h.mask | mask) === h.mask) return;
      h.mask |= mask;
    } else list.push({ key, mask, kind });
    let pieces = this.byKey.get(key);
    if (!pieces) this.byKey.set(key, (pieces = new Set()));
    pieces.add(pieceId);
    this.version++;
  }

  /** Give back a train's holds on a piece (of `kind`, or all). */
  release(pieceId: number, key: number, kind?: HoldKind): void {
    const list = this.byPiece.get(pieceId);
    if (!list) return;
    const n = list.length;
    for (let i = list.length - 1; i >= 0; i--) if (list[i].key === key && (kind === undefined || list[i].kind === kind)) list.splice(i, 1);
    if (list.length === n) return;
    if (list.length === 0) this.byPiece.delete(pieceId);
    if (!list.some((h) => h.key === key)) this.byKey.get(key)?.delete(pieceId);
    this.version++;
  }

  /** Give back every hold of a train (of `kind`, or all). */
  releaseAll(key: number, kind?: HoldKind): void {
    const pieces = this.byKey.get(key);
    if (!pieces) return;
    for (const p of [...pieces]) this.release(p, key, kind);
    if (pieces.size === 0) this.byKey.delete(key);
  }

  /** The holds on a piece (none: empty). */
  holdsOn(pieceId: number): readonly Hold[] {
    return this.byPiece.get(pieceId) ?? NONE;
  }

  /** The pieces a train holds anything on. */
  piecesOf(key: number): ReadonlySet<number> {
    return this.byKey.get(key) ?? NO_PIECES;
  }

  /**
   * The first other train (its key) whose hold on this piece fouls paths `mask`; −1: none, the paths are free for
   * `key`. `kind` limits it to holds of that kind.
   */
  blocker(pieceId: number, mask: number, key: number, kind?: HoldKind): number {
    const list = this.byPiece.get(pieceId);
    if (!list) return -1;
    const p = this.layout.getPiece(pieceId);
    if (!p) return -1;
    const def = getPieceDef(p.type, p.flipped);
    for (const h of list) if (h.key !== key && (kind === undefined || h.kind === kind) && masksFoul(def, h.mask, mask)) return h.key;
    return -1;
  }

  /** Does any train but `key` hold anything on this piece? */
  heldByOther(pieceId: number, key: number): boolean {
    const list = this.byPiece.get(pieceId);
    return !!list && list.some((h) => h.key !== key);
  }
}

const NONE: readonly Hold[] = [];
const NO_PIECES: ReadonlySet<number> = new Set();

/** One piece and path of a booking ahead, in the order the train comes to them. */
export interface Booked {
  pieceId: number;
  path: number;
}

/**
 * The booking table the router and sections share (routing redesign step 5, §4.5): the track under every train, end to
 * end (step 3's holds, worked out at most once a sim tick when asked: `now`), and each train's booking ahead, which
 * sections write when they grant a move (`book`). A booking goes back piece by piece as the train's last car leaves each
 * piece (§6 F8: by the cars' ends, not the axles), and whole when it's given up (`unbook`). Keyed by train id (stable
 * across a turn round since step 3). One per sim: `bookingsOf`.
 */
export class TrackBookings {
  readonly table: BookingTable;
  private readonly underCache = new UnderCache();
  private at = -1;
  /**
   * The tick a fresh look was last taken (`now(true)`): sections look during the sim's tick, before the trains move;
   * the router after, and must see where they are now (as it did with a table of its own before step 5).
   */
  private freshAt = -1;
  /** Per train (id): the stamp its under holds were worked out for (`coverStamp`). */
  private readonly stamps = new Map<number, number>();
  /** Per train (id): its booking ahead, in order, from the first piece it hasn't yet left behind. */
  private readonly ahead = new Map<number, (Booked & { entered?: boolean })[]>();

  constructor(
    private readonly layout: Layout,
    private readonly sim: Pick<Sim, "ticks" | "trainCount" | "trains" | "getTrain">,
  ) {
    this.table = new BookingTable(layout);
  }

  /**
   * The table as of this sim tick: the track under every train (none with no other train about), and what's booked
   * ahead, given back behind each tail. Per train, its under holds are worked out again only when what its cover
   * depends on has changed (`coverStamp`): its axles' pieces and paths, a nose or tail near enough a joint for its
   * overhang to reach over, the track and the switches. `fresh`: looked at again if not yet since the trains moved this
   * tick (see `freshAt`).
   */
  now(fresh = false): BookingTable {
    const { sim, layout } = this;
    if (this.at === sim.ticks && !(fresh && this.freshAt !== sim.ticks)) return this.table;
    this.at = sim.ticks;
    if (fresh) this.freshAt = sim.ticks;
    const stamps = this.stamps;
    if (sim.trainCount < 2) {
      if (stamps.size > 0) {
        for (const id of stamps.keys()) this.table.releaseAll(id, "under");
        stamps.clear();
      }
      return this.table;
    }
    // (Trains with a stamp: one that lies derailed has none, but counts among the sim's.)
    let stamped = 0;
    for (const t of sim.trains()) {
      const id = t.id;
      const stamp = t.derailed ? 0 : coverStamp(layout, t);
      if (stamp !== 0) stamped++;
      if (stamps.get(id) === stamp) continue;
      this.table.releaseAll(id, "under");
      if (stamp === 0) {
        stamps.delete(id);
        continue;
      }
      stamps.set(id, stamp);
      for (const [p, m] of this.underCache.of(layout, t)) this.table.hold(p, id, m, "under");
      this.behind(id);
    }
    // (More stamps than trains that have one: a train gone, its holds let go. Counted against the sim's trains, a
    // derailed one made up the number and a train taken off meanwhile held the track it stood on for good.)
    if (stamps.size > stamped)
      for (const id of [...stamps.keys()])
        if (!sim.getTrain(id)) {
          this.table.releaseAll(id, "under");
          stamps.delete(id);
        }
    if (this.ahead.size > 0) for (const id of [...this.ahead.keys()]) if (!sim.getTrain(id)) this.unbook(id);
    if (sim.ticks % 600 === 0) this.underCache.prune((id) => !!sim.getTrain(id));
    return this.table;
  }

  /**
   * Book `pieces` ahead for train `trainId` (in the order it comes to them), in place of any booking it had. The caller
   * has checked they're free for it (`blockerOf`); this only records them.
   */
  book(trainId: number, pieces: readonly Booked[]): void {
    this.unbook(trainId);
    if (pieces.length === 0) return;
    const list = pieces.map((p) => ({ pieceId: p.pieceId, path: p.path }));
    this.ahead.set(trainId, list);
    for (const p of list) this.table.hold(p.pieceId, trainId, 1 << p.path, "ahead");
    this.behind(trainId);
  }

  /** Give back all of a train's booking ahead (its under holds stay: they're where it is). */
  unbook(trainId: number): void {
    if (!this.ahead.delete(trainId)) return;
    this.table.releaseAll(trainId, "ahead");
  }

  /** The trains (ids) with anything booked ahead. */
  bookedTrains(): IterableIterator<number> {
    return this.ahead.keys();
  }

  /** Is anything booked ahead? */
  anyBooked(): boolean {
    return this.ahead.size > 0;
  }

  /** Does train `trainId` hold path `path` of this piece booked ahead? */
  holdsAhead(trainId: number, pieceId: number, path: number): boolean {
    for (const h of this.table.holdsOn(pieceId)) if (h.key === trainId && h.kind === "ahead" && (h.mask >> path) & 1) return true;
    return false;
  }

  /** The train's booking ahead still held (empty: none). */
  bookedOf(trainId: number): readonly Booked[] {
    return this.ahead.get(trainId) ?? NO_BOOKED;
  }

  /**
   * The first other train (id) holding, under or ahead, a road that fouls one of `pieces` (−1: all free for
   * `trainId`). `except`: trains it may share with (one it follows), passed over.
   */
  blockerOf(trainId: number, pieces: readonly Booked[], except?: (otherId: number) => boolean): number {
    const table = this.now();
    for (const p of pieces) {
      for (const h of table.holdsOn(p.pieceId)) {
        if (h.key === trainId || (except && except(h.key))) continue;
        if (this.fouls(p.pieceId, h.mask, 1 << p.path)) return h.key;
      }
    }
    return -1;
  }

  /**
   * Release the train's booking on the pieces its last car has left, in order: a piece goes back once the train has
   * been over it and is off it, and only after every piece before it (a way that comes back round to where the train
   * stands, a balloon or a ring, keeps what's ahead of it till it gets there).
   */
  private behind(trainId: number): void {
    const list = this.ahead.get(trainId);
    if (!list) return;
    let k = 0;
    while (k < list.length) {
      const b = list[k];
      const under = this.underHere(b.pieceId, trainId);
      if (under) b.entered = true;
      if (!b.entered || under) break;
      k++;
    }
    // (Any further pieces it's over now count as come to, for next time.)
    for (let i = k; i < list.length && this.underHere(list[i].pieceId, trainId); i++) list[i].entered = true;
    if (k === 0) return;
    for (let i = 0; i < k; i++) {
      const p = list[i].pieceId;
      // (A piece the booking comes back onto further on (a way round a ring) is kept for that.)
      let again = false;
      for (let j = k; j < list.length && !again; j++) if (list[j].pieceId === p) again = true;
      if (!again) this.table.release(p, trainId, "ahead");
    }
    list.splice(0, k);
  }

  private underHere(pieceId: number, trainId: number): boolean {
    for (const h of this.table.holdsOn(pieceId)) if (h.key === trainId && h.kind === "under") return true;
    return false;
  }

  private fouls(pieceId: number, a: number, b: number): boolean {
    const p = this.layout.getPiece(pieceId);
    return !!p && masksFoul(getPieceDef(p.type, p.flipped), a, b);
  }
}

const NO_BOOKED: readonly Booked[] = [];
const booksBySim = new WeakMap<object, TrackBookings>();

/** The sim's one booking table (made on first asking). */
export function bookingsOf(layout: Layout, sim: Pick<Sim, "ticks" | "trainCount" | "trains" | "getTrain">): TrackBookings {
  let b = booksBySim.get(sim);
  if (!b) booksBySim.set(sim, (b = new TrackBookings(layout, sim)));
  return b;
}

/** How near (mm) a joint a nose or tail must be for a car's overhang to reach over it. */
const OVERHANG = 24;

function pathEnd(layout: Layout, c: Cursor): number {
  const p = layout.getPiece(c.pieceId);
  return p ? pathLength(getPieceDef(p.type, p.flipped).paths[c.pathIndex].geom) : 0;
}

/**
 * What a train's cover (`UnderCache`) depends on, as a number (never 0): its axles' pieces and paths, whether its nose
 * or tail is within an overhang of a joint, the track's revision and the switches.
 */
export function coverStamp(layout: Layout, t: Train): number {
  let stamp = (Math.imul(layout.revision, 31) ^ layout.switchesVersion ^ (t.cars.length << 20)) | 0;
  for (const x of t.bogies) stamp = (Math.imul(stamp, 0x01000193) ^ (x.pieceId * 16 + x.pathIndex)) | 0;
  const f = t.bogies[0];
  const r = t.bogies[t.bogies.length - 1];
  const near = (pathEnd(layout, f) - f.s < OVERHANG ? 1 : 0) | (r.s < OVERHANG ? 2 : 0);
  stamp = (Math.imul(stamp, 0x01000193) ^ near) | 0;
  return stamp === 0 ? 1 : stamp;
}
