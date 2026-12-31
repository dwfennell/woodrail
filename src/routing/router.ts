/**
 * Routing: the one owner of which way a routed train goes, and of setting points for it (and of a lever tap on points).
 * Step 4 (docs/superpowers/specs/2026-10-30-train-routing.md §3.2, §13): route locks. Near its next points, a routed
 * train asks for every lock on its way up to the next clear point, all or none; a train behind needing the same road
 * shares a lock; each is let go behind the last axle, and the points then go back to the player's default (§3.4). The way
 * at each points is the plan's (`planWay`), or sections' granted way inside a granted move.
 * Step 5 (§3.3): waits. A train refused its points (set or held for another train's road, or pinned against its way)
 * stops `STAND_SHORT` + `OVERLAP` short of them (`reach`) and waits, naming who it waits for (`waitOf`); it never runs
 * over points set against it.
 * Step 7 (§13, §16 Q5, Q6): hand-run trains (lever on, no route) respect locks. With another train about, each looks at
 * the points just ahead of it (braking distance + `HAND_LOOK`) as they lie: free, it locks them as they lie (nothing is
 * ever set for it), so no route throws them in front of it; locked for another train's road that meets its own, it stands
 * short of them and waits (`RouteWait`), as a routed train does, for as long as that train holds them. Nothing turns it
 * back. A lever tap on points only hand-run trains hold moves them at once (§16 Q1).
 */
import { connectorRef, getPieceDef, junction, leverPoints, masksFoul, overlaps, pairLeverState, pathLength, pointsStateFor, pointsWayFrom, type Layout } from "../track";
import { CAR_SPECS, CoverIndex, engineOf, flipCursor, stopDistance, trainKey, trainOn, UnderCache, type Cursor, type Sim, type Train } from "../sim";
import { bookingsOf, type BookingTable, type TrackBookings } from "./bookings";
import { holdsOf, type PointsHold } from "./holds";
import { STAND_SHORT } from "../economy/sections";
import { againstOneWay, next, walkOn, waysFrom, type PinnedTest } from "./graph";
import { moreAgainst, planWay, WayMemory, type Lap } from "./plan";
import { stubRule } from "./stubs";
import { mouthWay, roadFacing, roadFacingTrain } from "./dead-ends";
import { trainLength } from "../sim/train-cars";

/** How often (sim ticks) routed trains ask for the points ahead. */
const STEER_TICKS = 8;
/**
 * How far beyond its braking distance (mm) a train asks for the points ahead (§3.2's set distance): about 3 s at full
 * speed, past the farthest the sim looks ahead of a train through points (a signal at red, `SIGNAL_LOOK` 300), so points
 * are set before anything reads them.
 */
export const SET_LOOK = 400;
/** The most pieces a train's way ahead is followed for its locks (to the next clear point). */
const WALK = 64;
/**
 * A train waiting for points stands this much (mm) further short of them than `STAND_SHORT` (§3.3, §11: an overlap), so
 * it's plainly waiting, clear of a train coming off the other road.
 */
export const OVERLAP = 30;
/**
 * How far beyond its braking distance (mm) a hand-run train looks for points (step 7): about the sim's crossing look, a
 * little more, so it has locked them (or seen them locked) before it would claim them there. Short, so a hand-run train
 * standing behind another doesn't lock points beyond it.
 */
export const HAND_LOOK = 80;
/**
 * Points thrown for a hand-run train (`freeRoad`, or its booked way) are its lock at once; standing, it keeps them this
 * many ticks (half a second) to set off onto them, and then lets them go (`askHand`): back to the player's way.
 */
export const THROWN_TAKE_TICKS = 60;
const NO_PIECES: ReadonlySet<number> = new Set();
/** Put back so, they aren't thrown again for that train while it stands for this many ticks (5 s): no flapping. */
export const THROWN_AGAIN_TICKS = 600;

/**
 * Why a routed train waits short of points (§3.3): they're set for (or held by) the train `by` (an engine), or pinned
 * against its way (a red switch: no way on to its stop past them till it's unpinned; the player's to fix).
 */
export type RouteWait = { kind: "points"; pieceId: number; by: number } | { kind: "pinned"; pieceId: number };

/** A train's wait (see `RouteWait`), and where it stands for it. */
type Waiting = PointsHold;

/** Pieces and paths a train has been given (sections' granted way: `follow`). */
export type AvoidTest = (pieceId: number, pathIndex: number) => boolean;

/** Is this piece points (a switch with a lever: not a signal, a deck or a lift; `track/points.ts`)? */
export function isPoints(layout: Layout, pieceId: number): boolean {
  const p = layout.getPiece(pieceId);
  return !!p && leverPoints(getPieceDef(p.type, p.flipped));
}

/** Switch defaults as saved: `[pieceId, state]`, only where the default differs from how the switch is set (§4). */
export type SavedDefaults = [number, number][];

/**
 * What a lever tap on points came to: thrown; refused while a car is on or over them (`Sim.pointsHeld`); or, locked for
 * a routed train (`by`, an engine), left set for it, the tap their new default once it has passed (§16 Q1).
 */
export type LeverResult = { ok: true } | { refused: "under-train" } | { deferred: true; by: number };

/** What the router asks of the game (the economy): its routed trains and their stops, and sections' hints. */
export interface RouterHost {
  readonly layout: Layout;
  readonly sim: Pick<Sim, "findCar" | "piecesUnder" | "pointsHeld" | "toggleSwitch" | "trains" | "getTrain" | "trainByKey" | "ticks" | "trainCount" | "hasSignals" | "pathSignalAt"> & { onTurnedRound?: Sim["onTurnedRound"] };
  /** The routed engines, in the order they're steered (the economy's routes). */
  readonly routed: { readonly size: number; keys(): Iterable<number>; has(engine: number): boolean };
  /** The piece of a routed engine's next stop (or the via point it's aimed at on the way, §3.5); −1 while none on the map. */
  goal(engine: number): number;
  /** The piece it's aimed at after `goal` (a via's next aim; −1: none): its look ahead goes on past a via point to it. */
  then?(engine: number): number;
  /** The lap its line's plans keep to (sections' `lapFor`: the user's lap rule), if any. */
  lapRule?(engine: number): Lap | undefined;
  /** Whose kept ways it keeps (stickiness, `WayMemory`): its line's (by default its own). */
  owner?(engine: number): number;
  /** A train's net drive toward its front (sign only matters; 0: not driven). */
  drive(train: Train): number;
  /** Sections' hint for a train holding a move: its way (`follow`), aimed at a piece of the slot it goes to. */
  granted(engine: number): { follow: AvoidTest; aim: number } | undefined;
  /** Its grant the dispatcher's (`ROUTE_KEEP`): the way it follows kept as its line's. */
  keepGranted?(engine: number): boolean;
  /**
   * Is this a train of a line sections manage with no move granted (§5.2)? It takes no locks: only a granted move's
   * train sets points on its line, so trains of one line never contend for them.
   */
  awaitingGrant(engine: number): boolean;
  /** Held by the dispatcher where it stands with no move on round its line at all (`Dispatcher.noWayOn`)? Absent: never. */
  noWayOn?(engine: number): boolean;
  /**
   * The pieces of the way the dispatcher has granted a train it holds (dispatcher spec §13.5 step 2: one owner of the
   * track); null: it doesn't hold it (dispatcher off, hand-run, parked). Its walk asks for no points beyond them, and
   * the "a train is coming" rule stands down there (the dispatcher has judged that).
   */
  grantedWay?(engine: number): { pieces: ReadonlySet<number>; exits: ReadonlyMap<number, number> } | null;
  /**
   * With the dispatcher on: the pieces routed trains it holds stand on (−1: met either way) or are granted, by the
   * connector each front enters it by (`Dispatcher.routedPieces`). A hand-run train's road onto one of them, facing, is
   * taken (`freeRoad`). Absent or null: none.
   */
  routedInto?(): ReadonlyMap<number, number> | null;
  /**
   * A hand-run train's way as sections booked it (working a line's track, routing redesign §3.10: `Sections.steerHint`);
   * undefined: none. Absent: `granted`'s.
   */
  bookedWay?(engine: number): { follow: AvoidTest } | undefined;
  /** The train (its id) a train waits on, the hold table's one answer (`Traffic.waitOn`); null: none or not known. */
  waitsOn?(train: Train): number | null;
  /** Engines sections just granted a move (asked for at once, and cleared here). */
  readonly soon: Set<number>;
  /**
   * Its next stop is a depot of several tracks, all taken (depot tracks): it waits short of the first of `ladder`'s
   * points on its way, for `by` (an engine on one of them). Asked right after `goal`. Null: it goes on.
   */
  fullAt?(engine: number): { ladder: ReadonlySet<number>; by: number } | null;
}

/** A route lock (§3.2): points set to `state` for the trains holding it; they don't move while anyone does. */
interface Lock {
  state: number;
  /** The end its holders come onto the points by: only trains coming the same way share it. */
  entry: number;
  holders: Set<number>;
}

/** A routed train's side of its locks, and its way ahead as last seen. */
interface Holding {
  /** The points it holds, and whether it has been on them yet (let go once its last axle is off them again). */
  held: Map<number, { state: number; entered: boolean; thrown?: number }>;
  /** The points on its way ahead and the state it wants each in, from its last look (and as asked for: `asked`). */
  want: Map<number, number>;
  asked: Want[];
  /** Pinned points in its way at its last look (`pinnedIn`), by what was looked at: none, or their piece id. */
  pinCheck: { key: string; blocked: boolean };
}

/** A point on a train's way that it asks to be set: points, the option it takes, and how many it has. */
interface Want {
  pieceId: number;
  state: number;
  ways: number;
  /** The end it comes onto them by, and how far (mm) its front is from them. */
  entry: number;
  d: number;
  /** Pinned points set against its way, with another road that would take it there: it waits. */
  pinned?: boolean;
  /** A hand-run train's points with another train on them: looked at for a lock against it, not locked (step 7). */
  seen?: boolean;
  /** Its road over them where it has no choice (`ways` 1: a crossing, trailing points), for `fouledUnder`. */
  path?: number;
  /** A hand-run train's points booked for it against the way they lie that can't be thrown now: who it waits on. */
  refuse?: number;
}

/**
 * The one owner of routing decisions: the way at points (the plan, or sections' grant), route locks, setting and
 * restoring points, and the lever gate. Costs nothing with no routed train and no lock; otherwise a short look ahead
 * per routed train every `STEER_TICKS`.
 */
export class Router {
  /** The way each line last took at points (stickiness, §3.1): written as its trains' points are set, read by all who plan. */
  readonly ways = new WayMemory();
  private readonly costOut = { cost: 0, best: 0 };
  /** Called when routing has set a switch, or put one back (its piece id: the game swings its lever, with a soft click). */
  onSwitch: ((pieceId: number) => void) | null = null;
  /** Time in the router's looks and locks (ms) and the looks made, when `timing` is on. */
  timing = false;
  ms = 0;
  looks = 0;
  /** Locks granted (per point), asks refused (all or none), and points put back. */
  granted = 0;
  refused = 0;
  restored = 0;
  /** Waits begun (a train refused its points, or stopped by pinned points: §3.3). */
  waitsBegun = 0;
  /** Hand-run trains' looks (step 7), their time (ms, when `timing`), and their waits begun (counted in `waitsBegun` too). */
  handLooks = 0;
  handMs = 0;
  handWaits = 0;
  /** Points thrown for a hand-run train: a free road (`freeRoad`), or its way as sections booked it (§3.10). */
  freeRoads = 0;
  /** Points thrown for a hand-run train and put back, not taken: for which train and when, not thrown for it again while it stands (`THROWN_AGAIN_TICKS`). */
  private readonly putBackFor = new Map<number, { tick: number; key: number }>();
  /**
   * Ticks counted for the looks: one count for routed and hand-run trains alike, so both look on the same tick, the
   * routed first. (Counted apart, a hand-run train's look could come a few ticks before a routed one's just started:
   * it locked the points as they lay, short of the route's road, and the two met head on beyond them.)
   */
  private ticks = 0;
  /** Hand-run trains' engines the router looks after (step 7): their locks as the points lie, and waits. */
  private readonly hand = new Set<number>();
  private readonly handSeen = new Set<number>();
  /**
   * Each switch's default (§3.4): the way the player last set it by hand, or as laid. Written by a lever tap the router
   * allowed and when points are laid, never by routing. Points not in it (not seen since laid) default to how they lie.
   */
  private readonly defaults = new Map<number, number>();
  /** The layout's `piecesVersion` the defaults were last brought up to date with (points laid and taken up). */
  private laidAt = -1;
  /** The layout's `piecesVersion` the locks were last checked against (locks on points taken up go). */
  private locksAt = -1;
  private readonly locks = new Map<number, Lock>();
  /** Bumped whenever a lock is taken, shared, passed on or let go (path signals read it: `Sim.pathLocks`). */
  locksVersion = 0;
  private readonly holding = new Map<number, Holding>();
  /** Points let go while a train (one with no lock: hand-run) stood on them: put back once it's off. */
  private readonly pending = new Set<number>();
  /** Loaded: each routed train takes the locks on the points it stands on, at the next look (§4). */
  private adopt = false;
  /** Points tapped while locked (§16 Q1): the lock they were tapped under (more taps on it go on round). */
  private readonly deferred = new Map<number, Lock>();
  /** Trains waiting short of points (§3.3), by engine: the hold table's row (routing/holds.ts). */
  private readonly waits: Map<number, Waiting>;
  /** The pieces along a train's way as its last walk followed them, and how far (mm) from its front each one's far end is. */
  private readonly alongIds: number[] = [];
  /** Per piece, the train over it, worked out once a tick (`otherUnder`). */
  private readonly coverIndex = new CoverIndex();
  private readonly alongAt: number[] = [];

  /**
   * The booking table (routing redesign step 3): every train holds the pieces and paths its cars cover, buffer face to
   * buffer face (§6 F1, F8), worked out at most once a sim tick when asked (`underNow`). Points or a crossing under
   * another train's car on a road that fouls the one asked for are refused: the train waits short of them instead of
   * running onto them (where the sim's crossing guard used to stop it, on them).
   */
  readonly bookings: TrackBookings;
  private readonly underCache = new UnderCache();
  /** `behind` and `keep`'s copy of a train's cover (a release may ask for others' while they read it). */
  private readonly ownUnder = new Map<number, number>();
  /** Asks refused because another train's car was over the points or crossing on a road that fouls (`fouledUnder`). */
  refusedUnder = 0;

  /** The engine `walk` is walking for (`steerTrains`), for its line's lap. */
  private engineOfWalk = -1;
  /** The stop the walk's train heads for (its grant's aim may be short of it): what a followed grant's way is kept toward. */
  private goalOfWalk = -1;

  constructor(private readonly host: RouterHost) {
    this.bookings = bookingsOf(host.layout, host.sim);
    this.waits = holdsOf(host.sim).points;
    this.waits.clear();
  }

  /** The shared table as of now, the trains moved this tick (`TrackBookings.now`, fresh). */
  private underNow(): BookingTable {
    return this.bookings.now(true);
  }

  /**
   * Another train's car over these points or this crossing on a road that fouls the one `w` takes: its engine; −1:
   * none. On that road itself, following or head on, it's the locks' and the sim's business, but for a routed train
   * (`standing`) with the other one standing there: points are never a place to wait, so it isn't let onto them behind,
   * or at, one standing over them (own-12, points 33, the dispatcher off: one stood at a red signal with its tail over
   * the points it had trailed through, and the next on its road ran on up to its tail, onto them). Not for a hand-run
   * train: refused, it stood back out of its short look, and the free road thrown for it past a routed train standing
   * on the road the points lay for (`freeRoad`, the dispatcher on) never was (step 6's routed train among hand-run ones).
   */
  private fouledUnder(w: Want, trainId: number, standing = false): number {
    if (this.host.sim.trainCount < 2 || w.state < 0) return -1;
    const { layout, sim } = this.host;
    const p = layout.getPiece(w.pieceId);
    if (!p) return -1;
    const def = getPieceDef(p.type, p.flipped);
    if (def.paths.length < 2 || def.gated) return -1;
    const path = w.ways > 1 ? waysFrom(layout, w.pieceId, w.entry)[w.state]?.path : w.path;
    if (path === undefined) return -1;
    for (const h of this.underNow().holdsOn(w.pieceId)) {
      // (Under a car only: sections' bookings ahead (step 5) are theirs to keep, the router's locks its own.)
      if (h.key === trainId || h.kind !== "under") continue;
      const others = h.mask & ~(1 << path);
      const fouls = others !== 0 && masksFoul(def, others, 1 << path);
      if (!fouls && !(standing && h.mask & (1 << path))) continue;
      const t = sim.getTrain(h.key);
      if (t && (fouls || (standing && t.speed === 0))) return engineOf(t);
    }
    return -1;
  }

  /** A crossing (or points with no choice from here) whose road `path` another train's car fouls (`fouledUnder`)? */
  private crossingFouled(pieceId: number, entry: number, path: number, trainId: number, standing = false): boolean {
    if (this.host.sim.trainCount < 2) return false;
    const p = this.host.layout.getPiece(pieceId);
    if (!p || !junction(getPieceDef(p.type, p.flipped))) return false;
    return this.fouledUnder({ pieceId, state: 0, ways: 1, entry, d: 0, path }, trainId, standing) !== -1;
  }

  /** One sim tick: routed trains ask for the points ahead, a few times a second (a train covers a few mm a tick). */
  tick(): void {
    const due = ++this.ticks % STEER_TICKS === 0;
    this.tickRouted(due);
    // (Hand-run trains, with another train about: the points just ahead, a few times a second, after the routed trains'
    // look that tick. A lone train: nothing.)
    if (due && (this.host.sim.trainCount >= 2 || this.hand.size > 0)) this.steerHand();
  }

  private tickRouted(due: boolean): void {
    const h = this.host;
    if (h.routed.size === 0) {
      if (this.routedHolding() || this.pending.size > 0) this.steerTrains();
      return;
    }
    if (due) this.steerTrains();
    // (And any just granted a move: the points on its way, now.)
    else if (h.soon.size > 0) this.steerTrains(h.soon);
    h.soon.clear();
  }

  /** Does a train that isn't hand-run hold a lock (one no longer routed, to let go)? */
  private routedHolding(): boolean {
    if (this.holding.size === 0) return false;
    for (const e of this.holding.keys()) if (!this.hand.has(e)) return true;
    return false;
  }

  /**
   * A lever tap on points (not a signal, a deck or a lift): thrown, unless a car is on or over them (the cars still to
   * come would take the other road, and the train would split). Points locked for a routed train don't move (§16 Q1, as
   * the user changed it at step 5: routed trains keep their route): the tap is their new default at once, and they go
   * back to it once the train has passed. `corner`: which of a wye's levers (#15: one at each end, `cornerLevers`).
   */
  /** The points a lever tap is throwing now (−1: none): the player's throw, which a pin doesn't stop (the invariants). */
  tapping = -1;

  lever(pieceId: number, corner = 0): LeverResult {
    const { sim, layout } = this.host;
    this.laid();
    if (sim.pointsHeld(pieceId)) return { refused: "under-train" };
    let lock = this.locks.get(pieceId);
    // (Held only by hand-run trains: they take the points as they lie, so they move at once, as before (§16 Q1); each
    // looks again at its next look.)
    if (lock && [...lock.holders].every((e) => this.hand.has(e))) {
      for (const e of lock.holders) this.holding.get(e)?.held.delete(pieceId);
      this.locks.delete(pieceId);
      this.locksVersion++;
      this.deferred.delete(pieceId);
      lock = undefined;
    }
    if (lock) {
      // (Routed trains keep their route: the points stay set for it, and go back to the tap's way once it has passed.
      // The first tap is from the way they're set, as the player sees them; more taps on the same lock go on round.)
      const piece = layout.getPiece(pieceId)!;
      const def = getPieceDef(piece.type, piece.flipped);
      const ways = Math.max(2, def.paths.filter((p) => p.from === 0).length);
      const from = this.deferred.get(pieceId) === lock ? this.defaultOf(pieceId) : layout.switchState(pieceId);
      // (A wye: only the tapped corner's lever, from the way it's shown; its other corners keep their defaults.)
      const bit = 1 << corner;
      this.defaults.set(pieceId, def.cornerLevers ? (this.defaultOf(pieceId) & ~bit) | (~from & bit) : def.pairLevers ? pairLeverState(from, corner) : (from + 1) % ways);
      this.deferred.set(pieceId, lock);
      return { deferred: true, by: lock.holders.values().next().value! };
    }
    this.tapping = pieceId;
    const thrown = sim.toggleSwitch(pieceId, corner);
    this.tapping = -1;
    if (!thrown) return { refused: "under-train" };
    // (The player's new default for these points.)
    this.defaults.set(pieceId, layout.switchState(pieceId));
    this.pending.delete(pieceId);
    return { ok: true };
  }

  /** The way points go back to once trains have passed (§3.4): the player's last lever tap, or as laid. */
  defaultOf(pieceId: number): number {
    this.laid();
    return this.defaults.get(pieceId) ?? this.host.layout.switchState(pieceId);
  }

  /** Are these points locked for a train (set for its way, §3.2)? */
  locked(pieceId: number): boolean {
    return this.locks.has(pieceId);
  }

  /** The trains (engines) holding the lock on these points; none: empty. */
  holdersOf(pieceId: number): ReadonlySet<number> {
    return this.locks.get(pieceId)?.holders ?? NO_HOLDERS;
  }

  /** How many trains hold the lock on these points (0: none). */
  holders(pieceId: number): number {
    return this.locks.get(pieceId)?.holders.size ?? 0;
  }

  /** Why a routed engine's train waits short of points (§3.3), or null: it doesn't. */
  waitOf(engine: number): RouteWait | null {
    return this.waits.get(engine)?.wait ?? null;
  }

  /** The train an engine waits for at points (an engine), and since when (a sim tick); null: none (stalls' chains). */
  waitingOn(engine: number): { engine: number; since: number } | null {
    const w = this.waits.get(engine);
    return w && w.wait.kind === "points" ? { engine: w.wait.by, since: w.since } : null;
  }

  /** The points a train waits short of (§3.3; the sim claims nothing there for it), or −1. One size check with no waits. */
  waitsAt(train: Train): number {
    if (this.waits.size === 0) return -1;
    const key = trainKey(train);
    for (const w of this.waits.values()) if (w.key === key) return w.wait.pieceId;
    return -1;
  }

  /**
   * How far (mm) ahead of its nose a train's hold ends at the points it waits for (§3.3): `OVERLAP` short of them, so
   * the one cap (`Sim.reach`, routing redesign §3.5) stands it `STAND_SHORT` + `OVERLAP` short. Infinity: it isn't
   * waiting. No waits: one size check.
   */
  reach(train: Train): number {
    if (this.waits.size === 0) return Infinity;
    return this.gapTo(train) - OVERLAP;
  }

  /** How far (mm) a waiting train's nose is from the points it waits for; Infinity: it isn't waiting (or is past them). */
  gapTo(train: Train): number {
    const key = trainKey(train);
    for (const w of this.waits.values()) {
      if (w.key !== key) continue;
      const net = this.host.drive(train);
      if (net === 0 || train.turnback >= 0 || Math.sign(net) !== w.sign) return Infinity;
      const layout = this.host.layout;
      const c = capAt;
      Object.assign(c, net > 0 ? train.bogies[0] : train.bogies[train.bogies.length - 1]);
      if (net < 0) flipCursor(layout, c);
      const rem = w.rem.get(c.pieceId);
      const piece = layout.getPiece(c.pieceId);
      // (Its front is off the way it was stopped on (or onto the points: too late to stand short): the next look sorts it.)
      if (rem === undefined || !piece) return Infinity;
      const lead = net < 0 ? train.cars[train.cars.length - 1] : train.cars[0];
      return pathLength(getPieceDef(piece.type, piece.flipped).paths[c.pathIndex].geom) - c.s + rem - CAR_SPECS[lead.kind].bogieInset;
    }
    return Infinity;
  }

  /**
   * Bring the defaults up to date with the track: points laid since take the way they lie as their default; points taken
   * up lose theirs (put back by undo, they're laid again). Only when pieces have come or gone (`piecesVersion`).
   */
  laid(): void {
    const layout = this.host.layout;
    // (Asked as the economy prunes, a train gone or the track changed: what's kept of trains no longer there goes too.
    // Their ids change with every pick-up, coupling and turn, and it kept an entry for each ever seen.)
    this.underCache.prune((id) => !!this.host.sim.getTrain(id));
    if (this.laidAt === layout.piecesVersion) return;
    this.laidAt = layout.piecesVersion;
    for (const id of this.defaults.keys()) if (!layout.getPiece(id)) this.defaults.delete(id);
    for (const id of layout.pieceIds()) if (!this.defaults.has(id) && isPoints(layout, id)) this.defaults.set(id, layout.switchState(id));
  }

  /** The defaults to save: only those that differ from how their switch is set (the rest load as they lie). */
  save(): SavedDefaults | undefined {
    this.laid();
    const layout = this.host.layout;
    const out: SavedDefaults = [];
    for (const [id, state] of this.defaults) if (state !== layout.switchState(id)) out.push([id, state]);
    return out.length > 0 ? out : undefined;
  }

  /**
   * Loaded with the save (after its switches are set): its defaults; points it doesn't name default to how they lie.
   * Locks aren't saved: at the next look each routed train locks the points it stands on, and asks again for those
   * ahead (§4); then points off their default that no train holds go back. Nothing is put back in the load itself.
   */
  restore(saved?: readonly (readonly [number, number])[]): void {
    this.defaults.clear();
    this.laidAt = -1;
    this.locks.clear();
    this.holding.clear();
    this.pending.clear();
    this.putBackFor.clear();
    this.waits.clear();
    this.deferred.clear();
    this.adopt = true;
    const layout = this.host.layout;
    for (const [id, state] of saved ?? []) if (isPoints(layout, id)) this.defaults.set(id, state);
    this.laid();
  }

  /** Each routed train (or just `only`): let go the points behind it, and ask for those ahead. */
  private steerTrains(only?: ReadonlySet<number>): void {
    const t0 = this.timing ? performance.now() : 0;
    const { layout, sim } = this.host;
    if (!only) this.tidy();
    for (const engine of this.host.routed.keys()) {
      if (only && !only.has(engine)) continue;
      const found = sim.findCar(engine);
      if (!found || found.train.derailed) {
        this.drop(engine);
        continue;
      }
      const train = found.train;
      let h = this.holding.get(engine);
      if (this.adopt) h = this.adoptUnder(engine, train, h);
      if (h) this.behind(engine, train, h);
      const net = this.host.drive(train);
      const goal = this.host.goal(engine);
      // (Stopped, with no stop to go to, or a line's train with no move granted (§5.2): it sets nothing, and lets go
      // what it holds ahead.)
      if (net === 0 || goal === -1 || this.host.awaitingGrant(engine)) {
        this.waits.delete(engine);
        if (h) {
          h.want.clear();
          h.asked = [];
          this.keep(engine, train, h, null);
        }
        // (Held by the dispatcher with no move on round its line at all (`noWayOn`): pinned points against its way, said
        // as its wait (walked for that alone, nothing asked for), as a train walking to them says it. Unsaid, it stood
        // with nothing to say why: "pinned points on the route", deadlock at 60 s. None with the dispatcher off.)
        if (net !== 0 && goal !== -1 && this.host.noWayOn?.(engine)) {
          const want = this.walk(layout, train, net > 0, goal, undefined, { held: new Map(), want: new Map(), asked: [], pinCheck: { key: "", blocked: false } }, this.host.owner?.(engine) ?? engine);
          const pin = want.length > 0 && want[want.length - 1].pinned ? want[want.length - 1] : null;
          if (pin) this.wait(engine, train, Math.sign(net), { kind: "pinned", pieceId: pin.pieceId }, pin);
        }
        continue;
      }
      // (Holding a move (sections): its way, aimed past it into the slot it goes to.)
      const grant = this.host.granted(engine);
      h ??= this.holdingOf(engine);
      this.looks++;
      const target = grant?.aim ?? goal;
      this.engineOfWalk = engine;
      this.goalOfWalk = goal;
      const want = this.walk(layout, train, net > 0, target, grant?.follow, h, this.host.owner?.(engine) ?? engine, grant ? -1 : (this.host.then?.(engine) ?? -1));
      // (Held by the dispatcher: points on its granted way only. Beyond, they're the next grant's, not locked now against
      // trains the dispatcher may send over them first.)
      const way = this.host.grantedWay?.(engine) ?? null;
      if (way) {
        const k = want.findIndex((w) => !way.pieces.has(w.pieceId));
        if (k >= 0) want.length = k;
        // (Each set as the grant has it: the dispatcher's road (a loop's other road, a detour), not the plan's own.)
        for (const w of want) {
          const ex = way.exits.get(w.pieceId);
          if (ex === undefined) continue;
          const o = waysFrom(layout, w.pieceId, w.entry).find((x) => x.exit === ex);
          if (o) w.state = o.option;
        }
      }
      // (Pinned points against its way end the walk: it asks for those before them, and waits at them.)
      const pin = want.length > 0 && want[want.length - 1].pinned ? want.pop()! : null;
      // (Every track of its next stop taken: it asks for the points before the stop's ladder, and waits short of it.)
      const full = grant ? null : (this.host.fullAt?.(engine) ?? null);
      const k = full ? want.findIndex((w) => full.ladder.has(w.pieceId)) : -1;
      const short = k >= 0 ? want[k] : null;
      if (short) want.length = k;
      h.want.clear();
      for (const w of want) h.want.set(w.pieceId, w.state);
      h.asked = want;
      this.keep(engine, train, h, want);
      const refused = this.ask(engine, h, want);
      if (refused) this.wait(engine, train, Math.sign(net), { kind: "points", pieceId: refused.stop.pieceId, by: refused.by }, refused.stop);
      else if (short) this.wait(engine, train, Math.sign(net), { kind: "points", pieceId: short.pieceId, by: full!.by }, short);
      else if (pin) this.wait(engine, train, Math.sign(net), { kind: "pinned", pieceId: pin.pieceId }, pin);
      else this.waits.delete(engine);
    }
    if (!only) {
      if (this.adopt) this.adoptDone();
      this.retry();
    }
    if (this.timing) this.ms += performance.now() - t0;
  }

  private holdingOf(engine: number): Holding {
    let h = this.holding.get(engine);
    if (!h) this.holding.set(engine, (h = { held: new Map(), want: new Map(), asked: [], pinCheck: { key: "", blocked: false } }));
    return h;
  }

  /** Locks of trains no longer routed go; so do locks on points taken up. */
  private tidy(): void {
    const { layout, routed } = this.host;
    for (const engine of [...this.holding.keys()]) if (!routed.has(engine) && !this.hand.has(engine)) this.drop(engine);
    if (this.locksAt === layout.piecesVersion) return;
    this.locksAt = layout.piecesVersion;
    for (const id of [...this.locks.keys()]) {
      if (layout.getPiece(id)) continue;
      this.locks.delete(id);
      this.locksVersion++;
      for (const h of this.holding.values()) h.held.delete(id);
    }
    for (const id of [...this.pending]) if (!layout.getPiece(id)) this.pending.delete(id);
    for (const id of [...this.deferred.keys()]) if (!layout.getPiece(id)) this.deferred.delete(id);
  }

  /** A train gone (taken off, derailed, no longer routed): its locks go with it, and the points go back (§3.2). */
  private drop(engine: number): void {
    this.waits.delete(engine);
    const h = this.holding.get(engine);
    if (!h) return;
    for (const id of [...h.held.keys()]) this.release(engine, h, id);
    this.holding.delete(engine);
  }

  /** Release behind (§3.2): each lock is let go once the train's last axle is off its points (having been on them). */
  private behind(engine: number, train: Train, h: Holding): void {
    if (h.held.size === 0) return;
    // (By the cars' ends, not the end axles (§6 F8): let go once the last car's body is off them.)
    const under = this.underCache.of(this.host.layout, train, this.ownUnder);
    for (const [id, l] of h.held) {
      if (under.has(id)) l.entered = true;
      else if (l.entered) this.release(engine, h, id);
    }
  }

  /**
   * Locks the train no longer wants (not under it, and not on its way ahead in the state it holds them: its way or
   * goal changed, it turned back): let go.
   */
  private keep(engine: number, train: Train, h: Holding, want: readonly Want[] | null): void {
    if (h.held.size === 0) return;
    const under = this.underCache.of(this.host.layout, train, this.ownUnder);
    for (const [id, l] of h.held) {
      if (under.has(id)) continue;
      if (want?.some((w) => w.pieceId === id && w.state === l.state)) continue;
      this.release(engine, h, id);
    }
  }

  /**
   * Ask for every lock on the way ahead it doesn't hold yet: granted all or none (§3.2). Each is free, or held by others
   * for the same road coming onto them the same way (shared), and points that must move have no car on them. Refused,
   * it holds nothing new, and lets go any it held beyond where it now stops: the points it must wait short of (the first
   * it doesn't hold), and who it waits for (an engine: a holder, or the train on the points), are returned.
   */
  private ask(engine: number, h: Holding, want: readonly Want[]): { stop: Want; by: number } | null {
    const { layout, sim } = this.host;
    let stop: Want | null = null;
    let by = -2;
    const trainId = sim.findCar(engine)?.train.id ?? -1;
    for (const w of want) {
      const mine = h.held.get(w.pieceId);
      if (mine?.state === w.state) continue;
      stop ??= w;
      const lock = this.locks.get(w.pieceId);
      const other = lock ? [...lock.holders].find((e) => e !== engine) : undefined;
      if (other !== undefined && (lock!.state !== w.state || (lock!.entry !== -1 && lock!.entry !== w.entry))) {
        by = other;
        break;
      }
      if (other === undefined && pointsWayFrom(layout, w.pieceId, w.entry, w.ways) !== w.state && sim.pointsHeld(w.pieceId)) {
        by = this.standingOn(w.pieceId);
        break;
      }
      // (A train keeps the track under it (step 3): another's car over them on a road that fouls this one.)
      const under = this.fouledUnder(w, trainId, true);
      if (under !== -1) {
        by = under;
        this.refusedUnder++;
        break;
      }
      // (Points are never a place to wait (the user's rule): a routed train sections don't hold (on track they don't
      // manage: no slot on it, ring1 with loops too short for its trains) isn't sent onto points with a train coming at
      // them on the single track beyond, the way it would take. It waits short of them, as a hand-run one does (`askHand`).)
      if (!mine && !this.host.granted(engine) && !this.host.grantedWay?.(engine) && isPoints(layout, w.pieceId)) {
        const out = waysFrom(layout, w.pieceId, w.entry).find((x) => x.option === w.state);
        const coming = out ? this.comingAt(w, trainId, out.exit) : -1;
        if (coming !== -1) {
          by = coming;
          break;
        }
      }
    }
    if (!stop) return null;
    if (by !== -2) {
      this.refused++;
      // (Let go beyond its stop: a waiting train holds only the points it stands on, and those before it, §5.1.)
      for (let i = want.indexOf(stop); i < want.length; i++) {
        const l = h.held.get(want[i].pieceId);
        if (l && !l.entered) this.release(engine, h, want[i].pieceId);
      }
      return { stop, by };
    }
    for (const w of want) {
      if (h.held.get(w.pieceId)?.state === w.state) continue;
      let lock = this.locks.get(w.pieceId);
      if (!lock || lock.state !== w.state) this.locks.set(w.pieceId, (lock = { state: w.state, entry: w.entry, holders: new Set() }));
      this.locksVersion++;
      lock.holders.add(engine);
      this.locksVersion++;
      h.held.set(w.pieceId, { state: w.state, entered: false });
      this.pending.delete(w.pieceId);
      this.granted++;
      // (A wye sets only the lever at the end it's come onto by: `pointsStateFor`.)
      if (pointsWayFrom(layout, w.pieceId, w.entry, w.ways) !== w.state) {
        layout.setSwitchState(w.pieceId, pointsStateFor(layout, w.pieceId, w.entry, w.state));
        this.onSwitch?.(w.pieceId);
      }
    }
    return null;
  }

  /** The engine of the train on (or over) these points (−1: none found). */
  private standingOn(pieceId: number): number {
    const t = trainOn(this.host.sim, (p) => p === pieceId, { by: "cars" });
    return t ? engineOf(t) : -1;
  }

  /**
   * It waits short of these points (§3.3): `reach` stands it `STAND_SHORT` + `OVERLAP` short of them, measured along
   * the way its last walk followed (`along`).
   */
  private wait(engine: number, train: Train, sign: number, wait: RouteWait, at: Want): void {
    const was = this.waits.get(engine);
    const same = !!was && was.wait.kind === wait.kind && was.wait.pieceId === wait.pieceId;
    if (!same) this.waitsBegun++;
    const rem = new Map<number, number>();
    for (let i = 0; i < this.alongIds.length && this.alongAt[i] <= at.d + 1e-6; i++) if (!rem.has(this.alongIds[i])) rem.set(this.alongIds[i], at.d - this.alongAt[i]);
    this.waits.set(engine, { wait, key: trainKey(train), sign, since: same ? was!.since : this.host.sim.ticks, rem });
  }

  /**
   * Let a train's lock go. Shared, the others keep it. Otherwise: if another routed train is asking for them the way
   * they're set, the lock passes to it with no move (§3.2); else one waiting for them (§3.3), first come first, asks
   * again now, so they move once, straight to its road; else the points go back to the player's default (§3.4), at
   * once, or once nobody stands on them.
   */
  private release(engine: number, h: Holding, pieceId: number): void {
    h.held.delete(pieceId);
    const lock = this.locks.get(pieceId);
    if (!lock) return;
    lock.holders.delete(engine);
    this.locksVersion++;
    if (lock.holders.size > 0) return;
    this.locks.delete(pieceId);
    this.locksVersion++;
    for (const [e, o] of this.holding) {
      if (e === engine || o.want.get(pieceId) !== lock.state) continue;
      // (Not to a hand-run train: it takes points as they lie on its own look, once moving (`askHand`). Handed one while
      // standing, it let it go on its look, back to the first: two standing trains passed the lock to and fro, each
      // waiting on the other, and the points could never be thrown for either.)
      if (this.hand.has(e)) continue;
      const asked = o.asked.find((w) => w.pieceId === pieceId);
      // (Only if the points give it its road as they lie: a wye's lever at another end may be set otherwise.)
      if (asked && pointsWayFrom(this.host.layout, pieceId, asked.entry, asked.ways) !== asked.state) continue;
      const entry = asked?.entry ?? lock.entry;
      this.locks.set(pieceId, { state: lock.state, entry, holders: new Set([e]) });
      this.locksVersion++;
      o.held.set(pieceId, { state: lock.state, entered: false });
      return;
    }
    for (const [e, w] of this.waits) {
      if (e === engine || w.wait.kind !== "points" || w.wait.pieceId !== pieceId) continue;
      // (A hand-run train has nothing set for it (§16 Q6): it looks again as the points then lie.)
      if (this.hand.has(e)) continue;
      const o = this.holding.get(e);
      if (!o || this.ask(e, o, o.asked)) continue;
      this.waits.delete(e);
      if (this.locks.has(pieceId)) return;
    }
    this.putBack(pieceId);
  }

  /** Points no train holds go back to their default, unless pinned; with a car on them, once it's off. */
  private putBack(pieceId: number): void {
    const { layout, sim } = this.host;
    if (!layout.getPiece(pieceId) || layout.isPinned(pieceId) || this.locks.has(pieceId)) return;
    const to = this.defaultOf(pieceId);
    if (layout.switchState(pieceId) === to) return;
    if (sim.pointsHeld(pieceId)) {
      this.pending.add(pieceId);
      return;
    }
    this.pending.delete(pieceId);
    layout.setSwitchState(pieceId, to);
    this.restored++;
    this.onSwitch?.(pieceId);
  }

  /** Points waiting to go back (a car was on them): now, if it's off. */
  private retry(): void {
    if (this.pending.size === 0) return;
    for (const id of [...this.pending]) {
      this.pending.delete(id);
      this.putBack(id);
    }
  }

  /** Just loaded: a routed train takes the locks on the points under it that aren't at their default (§4). */
  private adoptUnder(engine: number, train: Train, h: Holding | undefined): Holding | undefined {
    const layout = this.host.layout;
    for (const id of this.host.sim.piecesUnder(train.id)) {
      if (!isPoints(layout, id) || layout.isPinned(id) || layout.switchState(id) === this.defaultOf(id)) continue;
      h ??= this.holdingOf(engine);
      // (A wye's state is its three levers, no one road: its lock is shared with nobody, `-1`.)
      const p = layout.getPiece(id)!;
      const state = getPieceDef(p.type, p.flipped).cornerLevers ? -1 : layout.switchState(id);
      let lock = this.locks.get(id);
      // (Which end it came onto them by isn't known: any, for sharing.)
      if (!lock) this.locks.set(id, (lock = { state, entry: -1, holders: new Set() }));
      this.locksVersion++;
      lock.holders.add(engine);
      this.locksVersion++;
      h.held.set(id, { state, entered: true });
    }
    return h;
  }

  /**
   * After the first look since a load: points left off their default that no train holds (set for a route when saved,
   * the train since gone or heading elsewhere) go back.
   */
  private adoptDone(): void {
    this.adopt = false;
    const layout = this.host.layout;
    for (const id of layout.pieceIds()) if (isPoints(layout, id) && !this.locks.has(id)) this.putBack(id);
  }

  /**
   * Hand-run trains (step 7: lever on, no route), with another train about: each looks at the points just ahead of it as
   * they lie (`walkHand`), lets go those behind it, and locks those ahead (`askHand`), or waits short of points locked for
   * another train's road. Nothing is set for it (§16 Q6). Trains stopped, gone or routed now are let go.
   */
  private steerHand(): void {
    const t0 = this.timing ? performance.now() : 0;
    const { sim, routed } = this.host;
    const seen = this.handSeen;
    seen.clear();
    if (sim.trainCount >= 2)
      for (const train of sim.trains()) {
        if (train.derailed || train.turnback >= 0) continue;
        let engine = -1;
        let routedHere = false;
        for (const c of train.cars) {
          if (c.kind !== "engine") continue;
          if (engine < 0) engine = c.id;
          if (routed.has(c.id)) routedHere = true;
        }
        const net = this.host.drive(train);
        if (engine < 0 || routedHere || net === 0) continue;
        seen.add(engine);
        this.hand.add(engine);
        this.handLooks++;
        const h = this.holdingOf(engine);
        this.behind(engine, train, h);
        const want = this.walkHand(train, net > 0, engine);
        h.want.clear();
        for (const w of want) h.want.set(w.pieceId, w.state);
        h.asked = want;
        this.keep(engine, train, h, want);
        const refused = this.askHand(engine, h, want, train.speed > 0);
        if (refused) {
          const was = this.waits.get(engine);
          if (!was || was.wait.kind !== "points" || was.wait.pieceId !== refused.stop.pieceId) this.handWaits++;
          this.wait(engine, train, Math.sign(net), { kind: "points", pieceId: refused.stop.pieceId, by: refused.by }, refused.stop);
        } else this.waits.delete(engine);
      }
    for (const e of [...this.hand]) {
      if (seen.has(e)) continue;
      this.hand.delete(e);
      // (Routed now: its holding is the router's as any routed train's; else let go.)
      if (!routed.has(e)) this.drop(e);
      else this.waits.delete(e);
    }
    this.retry();
    if (this.timing) this.handMs += performance.now() - t0;
  }

  /**
   * A hand-run train's points ahead: each it would come onto within braking distance + `HAND_LOOK` of its front, the
   * way it takes them as they lie (facing or trailing), up to the first piece another train is on. The pieces it follows
   * are kept in `along` (for `wait`).
   */
  private walkHand(train: Train, forward: boolean, engine: number): Want[] {
    const layout = this.host.layout;
    const want: Want[] = [];
    this.alongIds.length = 0;
    this.alongAt.length = 0;
    const n0 = train.bogies.length - 1;
    const c: Cursor = { ...(forward ? train.bogies[0] : train.bogies[n0]) };
    if (!forward) flipCursor(layout, c);
    const piece = layout.getPiece(c.pieceId);
    if (!piece) return want;
    const path = getPieceDef(piece.type, piece.flipped).paths[c.pathIndex];
    let exit = c.reversed ? path.from : (path.to ?? -1);
    let at = c.pieceId;
    const v = train.speed;
    const lead = forward ? train.cars[0] : train.cars[train.cars.length - 1];
    const reach = stopDistance(v) + HAND_LOOK + CAR_SPECS[lead.kind].bogieInset;
    let d = pathLength(path.geom) - c.s;
    this.alongIds.push(c.pieceId);
    this.alongAt.push(d);
    const sim = this.host.sim;
    const signals = sim.hasSignals;
    for (let k = 0; k < WALK && d <= reach; k++) {
      // (A signal that holds it (held, its block or its way taken): it locks nothing beyond, standing at it. Held there
      // only by sections, for its way as the points just past lie: the free road there weighed still, as with no signal
      // (`freeRoad`; fuzz seed 66 with signals: held at the signal for the routed train on the road the points lay for,
      // the siding beside it free, the two waited on each other for good).)
      if (signals && exit !== null && exit >= 0) {
        const sig = sim.pathSignalAt(train, connectorRef(at, exit));
        if (sig?.free === false) {
          const past = sig.owned ? this.freeRoadPast(train, at, exit, engine, d) : null;
          if (past) want.push(past);
          break;
        }
      }
      const n = next(layout, at, exit);
      if (!n) break;
      const ways = waysFrom(layout, n.pieceId, n.entry);
      if (ways.length === 0) break;
      let option = ways.length > 1 ? pointsWayFrom(layout, n.pieceId, n.entry, ways.length) : 0;
      // (Its way booked by sections (a train on no line working a line's track, §3.10): the points set for it, as it
      // comes, where its booking takes them against the way they lie; not to be had (a car on them, another's lock), it
      // waits short of them. Else, the points as they lie for a road a train faces it on: thrown for a free one.)
      let refuse: number | undefined;
      const booked = ways.length > 1 ? (this.host.bookedWay ? this.host.bookedWay(engine) : this.host.granted(engine)) : undefined;
      const mine = booked ? ways.find((x) => booked.follow(n.pieceId, x.path)) : undefined;
      if (mine && mine.option !== option) {
        if (this.locks.get(n.pieceId)?.holders.has(engine) && this.locks.get(n.pieceId)!.state === mine.option) option = mine.option;
        else if (this.mayThrow(n.pieceId, engine)) {
          this.throwFor(engine, n.pieceId, n.entry, mine.option);
          option = mine.option;
        } else {
          const lock = this.locks.get(n.pieceId);
          refuse = lock ? [...lock.holders].find((e) => e !== engine) ?? -1 : this.standingOn(n.pieceId);
        }
      } else if (!mine && ways.length > 1) option = this.freeRoad(train, n.pieceId, n.entry, ways, option);
      const w = ways[option] ?? ways[0];
      // (Another train on them: only looked at (locked against it, it waits for the one they're locked for); it
      // locks nothing there or beyond.)
      const occupied = this.otherOn(n.pieceId, train.id);
      if (isPoints(layout, n.pieceId)) want.push({ pieceId: n.pieceId, state: option, ways: ways.length, entry: n.entry, d, seen: occupied || undefined, path: ways.length === 1 ? w.path : undefined, ...(refuse !== undefined ? { refuse } : {}) });
      if (refuse !== undefined) break;
      else if (ways.length === 1 && this.crossingFouled(n.pieceId, n.entry, w.path, train.id)) want.push({ pieceId: n.pieceId, state: 0, ways: 1, entry: n.entry, d, seen: true, path: w.path });
      if (occupied) break;
      const p = layout.getPiece(n.pieceId)!;
      d += pathLength(getPieceDef(p.type, p.flipped).paths[w.path].geom);
      this.alongIds.push(n.pieceId);
      this.alongAt.push(d);
      at = n.pieceId;
      exit = w.exit;
    }
    return want;
  }

  /**
   * At a signal sections hold a hand-run train at (`walkHand`): the free road at points just past it (`freeRoad`),
   * where sections haven't booked its way there. Thrown for it, those points (`d` on from its front) are its want, the
   * lock its hold, as at points it comes to with no signal; else nothing (null).
   */
  private freeRoadPast(train: Train, at: number, exit: number, engine: number, d: number): Want | null {
    const layout = this.host.layout;
    const n = next(layout, at, exit);
    if (!n || !isPoints(layout, n.pieceId)) return null;
    const ways = waysFrom(layout, n.pieceId, n.entry);
    if (ways.length < 2) return null;
    const booked = this.host.bookedWay ? this.host.bookedWay(engine) : this.host.granted(engine);
    if (booked && ways.some((x) => booked.follow(n.pieceId, x.path))) return null;
    const lies = pointsWayFrom(layout, n.pieceId, n.entry, ways.length);
    const option = this.freeRoad(train, n.pieceId, n.entry, ways, lies);
    if (option === lies && !this.holding.get(engine)?.held.has(n.pieceId)) return null;
    return { pieceId: n.pieceId, state: option, ways: ways.length, entry: n.entry, d, seen: this.otherOn(n.pieceId, train.id) || undefined };
  }

  /**
   * A hand-run train's way at facing points (routing redesign §3.10, §3.3's free road taken at booking time): as they
   * lie, unless a train stands or comes on the road they lie for facing it (`roadFacing`) and another road has none and
   * is free for it, clear of the points (`roadFree`), not against a one-way signal: then that road, the points thrown
   * and locked for it at once. Coming out of a dead end (`mouthWay`) the other road needs only no train facing it, as
   * before. The lock is its hold: let go behind it, or once it has stood `THROWN_TAKE_TICKS` without coming onto them
   * (`askHand`), and the points go back to the player's way (§3.4). Not points pinned, locked for another train, or
   * with a car on them; not thrown again for a train that stands where they were put back (`THROWN_AGAIN_TICKS`).
   * With the dispatcher on, a road onto track a routed train stands on or is granted, coming this way, is taken too
   * (`routedInto`; the dispatcher's own throw till step 9, `HAND_AHEAD`), the other road then leading on to more points;
   * and a train facing it counts only when it waits on this one (the dispatcher plans round hand-run trains going as the
   * points lie).
   * Before, the free road was taken only once a ring of waits had held 2 s (`Stalls.giveWay`, `giveWayRoad`). The
   * option it'll take.
   */
  private freeRoad(train: Train, pieceId: number, entry: number, ways: readonly { option: number; path: number; exit: number }[], option: number): number {
    const { layout, sim } = this.host;
    const engine = engineOf(train);
    if (!this.mayThrow(pieceId, engine)) return option;
    const back = this.putBackFor.get(pieceId);
    if (back && train.speed <= 0 && back.key === trainKey(train) && sim.ticks - back.tick < THROWN_AGAIN_TICKS) return option;
    let out = mouthWay(layout, sim, train, pieceId, entry, ways, option);
    if (out === option) {
      const now = ways.find((w) => w.option === option);
      if (!now) return option;
      // (With the dispatcher on, a road onto track a routed train stands on or is granted, coming this way, is taken too.)
      const into = this.host.routedInto?.() ?? null;
      const meets = (exit: number): boolean => this.routedOn(pieceId, exit);
      // (With the dispatcher on, a train facing it counts only if it waits on this one: the dispatcher plans round hand-run
      // trains going the way the points lie, and a free road taken for one with a routed train standing at its stop on
      // their road sent it into a leg the dispatcher then let that train into behind it (wye 2×mix: the two head on in
      // the line end). Waiting on each other (fuzz seed 161: the routed train for it to clear the line end, it for the
      // routed train), it takes the free road, as the give-way had it take after 2 s.)
      const faced = roadFacingTrain(layout, sim, train, pieceId, now.exit);
      const facing = !!faced && (!into || this.host.waitsOn?.(faced) === train.id);
      const routed = !facing && meets(now.exit);
      if (!facing && !routed) return option;
      const need = trainLength(train) + 2 * STAND_SHORT;
      const avoid = into && into.size > 0 ? new Set(into.keys()) : NO_PIECES;
      for (const w of ways) {
        if (w.option === option || againstOneWay(layout, pieceId, w.exit) || roadFacing(layout, sim, train, pieceId, w.exit) || meets(w.exit)) continue;
        if (!this.roadFree(pieceId, w.exit, need, train.id, avoid)) continue;
        // (Away from a routed train's grant: a road on to more points (a loop's other road), never into a dead end,
        // where it would stand in the way of the routed train's stop there (wye 2×mix: sent up the branch, the routed
        // one came to its stop on it, and the two stood nose to nose for good).)
        if (routed && walkOn(layout, pieceId, w.exit, (id) => !isPoints(layout, id), WALK) === "end") continue;
        out = w.option;
        break;
      }
      if (out === option) return option;
    }
    this.throwFor(engine, pieceId, entry, out);
    return out;
  }

  /**
   * With the dispatcher on: does the road out of points `pieceId` by `exit` (as the points beyond lie) run onto track a
   * routed train stands on, or is granted coming the other way (`routedInto`)? A hand-run train's road so is taken
   * (`freeRoad`, and sections' booking of its way at a loop: `SectionsHost.routedOn`). False with the dispatcher off.
   */
  routedOn(pieceId: number, exit: number): boolean {
    const into = this.host.routedInto?.() ?? null;
    if (!into || into.size === 0) return false;
    let m = false;
    walkOn(
      this.host.layout,
      pieceId,
      exit,
      (id, en) => {
        const v = into.get(id);
        if (v !== undefined && (v === -1 || v !== en)) m = true;
        return !m;
      },
      WALK,
    );
    return m;
  }

  /**
   * With the dispatcher on: is the road out of points `pieceId` by `exit` free for train `trainId`'s length and a little
   * more (or up to the next points) of track routed trains stand on or are granted, and of other trains (`roadFree`,
   * as `freeRoad` takes it)? True with the dispatcher off.
   */
  clearOfRouted(pieceId: number, exit: number, trainId: number): boolean {
    const into = this.host.routedInto?.() ?? null;
    if (!into || into.size === 0) return true;
    const t = this.host.sim.getTrain(trainId);
    return !!t && this.roadFree(pieceId, exit, trainLength(t) + 2 * STAND_SHORT, trainId, new Set(into.keys()));
  }

  /**
   * May these points be thrown for a hand-run train (its engine) now: points, not pinned, no car on them, and locked
   * for no other train? (`freeRoad`, and sections' booking of its way against them: `SectionsHost.mayThrow`.)
   */
  mayThrow(pieceId: number, engine: number): boolean {
    const { layout, sim } = this.host;
    if (!isPoints(layout, pieceId) || layout.isPinned(pieceId) || sim.pointsHeld(pieceId)) return false;
    const lock = this.locks.get(pieceId);
    return !lock || ![...lock.holders].some((e) => e !== engine);
  }

  /**
   * Points thrown to `option` for a hand-run train (its engine), and locked for it at once (its hold: `thrown`, see
   * `askHand`); the player's way stays their default (§3.4), and they go back to it once the lock is let go.
   */
  private throwFor(engine: number, pieceId: number, entry: number, option: number): void {
    const { layout, sim } = this.host;
    this.laid();
    if (pointsWayFrom(layout, pieceId, entry, waysFrom(layout, pieceId, entry).length) !== option) {
      layout.setSwitchState(pieceId, pointsStateFor(layout, pieceId, entry, option));
      this.freeRoads++;
      this.onSwitch?.(pieceId);
    }
    this.locks.set(pieceId, { state: option, entry, holders: new Set([engine]) });
    this.locksVersion++;
    this.holdingOf(engine).held.set(pieceId, { state: option, entered: false, thrown: sim.ticks });
    this.pending.delete(pieceId);
  }

  /** Is another train (not `trainId`) on this piece, by an axle? */
  private otherOn(pieceId: number, trainId: number): boolean {
    return trainOn(this.host.sim, (p) => p === pieceId, { except: trainId, onRails: true }) !== undefined;
  }

  /**
   * A hand-run train's locks on the points ahead, as they lie (never thrown for it, §16 Q6). Free (or held only by itself),
   * it takes them; held by others coming onto them the same way for the same road, it shares; held for a road that
   * doesn't meet its own (a crossover's other straight), it goes on by. Otherwise it's refused there: it lets go any it
   * held beyond, and the points and who holds them are returned (it waits short of them).
   */
  private askHand(engine: number, h: Holding, want: readonly Want[], moving: boolean): { stop: Want; by: number } | null {
    const trainId = this.host.sim.findCar(engine)?.train.id ?? -1;
    for (let i = 0; i < want.length; i++) {
      const w = want[i];
      if (w.refuse !== undefined) {
        for (let j = i; j < want.length; j++) {
          const l = h.held.get(want[j].pieceId);
          if (l && !l.entered) this.release(engine, h, want[j].pieceId);
        }
        return { stop: w, by: w.refuse };
      }
      const mine = h.held.get(w.pieceId);
      // (Standing (held by sections, or behind a train), it isn't coming onto them yet: it holds none ahead, so a train
      // they're needed for isn't kept waiting on one that waits itself. It still stands short of points locked against it.)
      if (!moving && mine && !mine.entered) {
        // (Points thrown for it (`freeRoad`): kept a moment for it to set off onto them; not taken, they go back, and
        // aren't thrown for it again while it stands.)
        if (mine.thrown !== undefined) {
          if (this.host.sim.ticks - mine.thrown < THROWN_TAKE_TICKS) continue;
          this.putBackFor.set(w.pieceId, { tick: this.host.sim.ticks, key: trainKey(this.host.sim.getTrain(trainId)!) });
        }
        this.release(engine, h, w.pieceId);
      } else if (mine?.state === w.state) continue;
      // (A train keeps the track under it (step 3): another's car over them on a road that fouls its own. It waits.)
      const under = this.fouledUnder(w, trainId);
      if (under !== -1) {
        for (let j = i; j < want.length; j++) {
          const l = h.held.get(want[j].pieceId);
          if (l && !l.entered) this.release(engine, h, want[j].pieceId);
        }
        this.refusedUnder++;
        return { stop: w, by: under };
      }
      // (Points are never a place to wait: not onto points with a train coming at them on the single track beyond, as
      // they lie, to the next points or the line's end. It waits short of them, and the two meet off the points.)
      if (!mine && isPoints(this.host.layout, w.pieceId)) {
        const coming = this.comingAt(w, trainId);
        if (coming !== -1) {
          for (let j = i; j < want.length; j++) {
            const l = h.held.get(want[j].pieceId);
            if (l && !l.entered) this.release(engine, h, want[j].pieceId);
          }
          return { stop: w, by: coming };
        }
      }
      const lock = this.locks.get(w.pieceId);
      const other = lock ? [...lock.holders].find((e) => e !== engine) : undefined;
      if (lock && other !== undefined) {
        const same = lock.state === w.state && (lock.entry === -1 || lock.entry === w.entry);
        if (!same) {
          if (this.apart(w, lock)) continue;
          for (let j = i; j < want.length; j++) {
            const l = h.held.get(want[j].pieceId);
            if (l && !l.entered) this.release(engine, h, want[j].pieceId);
          }
          return { stop: w, by: other };
        }
        // (Shared even with the train they're held for still on them: one following it the same way over them.)
        if (!moving) continue;
        lock.holders.add(engine);
        this.locksVersion++;
      } else if (!moving || w.seen) continue;
      else {
        this.locks.set(w.pieceId, { state: w.state, entry: w.entry, holders: new Set([engine]) });
        this.locksVersion++;
      }
      h.held.set(w.pieceId, { state: w.state, entered: false });
      this.pending.delete(w.pieceId);
    }
    return null;
  }

  /**
   * A hand-run train (its engine, or its first car) on the single track beyond points `w` as they lie (to the next
   * points, a crossing or the line's end), heading back toward them; −1 for none. For a hand-run train about to come onto them
   * (`askHand`): it waits short of them for that one, never on them.
   */
  private comingAt(w: Want, trainId: number, exit?: number): number {
    const { layout, sim } = this.host;
    const ways = waysFrom(layout, w.pieceId, w.entry, () => true);
    // (Given its way out (a routed train's): any train coming at it there counts, routed or not.)
    const any = exit !== undefined;
    if (any) ways.splice(0, ways.length, { option: w.state, path: -1, exit });
    let at = { p: w.pieceId, exit: ways[0]?.exit ?? -1 };
    for (let k = 0; k < WALK; k++) {
      const n = next(layout, at.p, at.exit);
      if (!n || layout.getPiece(n.pieceId)?.type.startsWith("buffer")) return -1;
      const t = trainOn(sim, (p) => p === n.pieceId, { except: trainId, onRails: true });
      // (Only another hand-run train: a routed one's moves are sections' to grant, and they keep a hand-run train coming
      // onto its line short of the points (`Sections.comesInto`); this one gives way to it as before.)
      if (t) return this.headsAt(t, w.pieceId, ways[0]?.exit ?? -1, !any) && (any || !t.cars.some((c) => this.host.routed.has(c.id))) ? engineOf(t) : -1;
      const on = waysFrom(layout, n.pieceId, n.entry, () => true);
      if (on.length !== 1 || isPoints(layout, n.pieceId) || on[0].exit < 0) return -1;
      at = { p: n.pieceId, exit: on[0].exit };
    }
    return -1;
  }

  /**
   * Does train `t` (driving) come to piece `pieceId` by its end `end` (head on into one leaving by it), going on as the
   * points lie, within `WALK` pieces of its front? (Not one going away round a ring and back to them from behind.)
   */
  private headsAt(t: Train, pieceId: number, end: number, turning = false): boolean {
    const { layout } = this.host;
    const net = this.host.drive(t);
    if (net === 0) return false;
    // (Turning round at the end of the line: it comes back out, its other end first (line1+siding 2× hand same: one
    // turning at the siding's buffer wasn't coming at the points yet, and the other went onto them, to meet it there).)
    // (Only for a hand-run train asking (`askHand`): a routed one sections don't hold waiting so for a hand-run train
    // turning at a siding's end stood for good with it (fuzz seed 136, a route never makes it worse).)
    const back = turning && t.turnback >= 0 ? net < 0 : net > 0;
    const c: Cursor = { ...(back ? t.bogies[0] : t.bogies[t.bogies.length - 1]) };
    if (!back) flipCursor(layout, c);
    const piece = layout.getPiece(c.pieceId);
    if (!piece) return false;
    const path = getPieceDef(piece.type, piece.flipped).paths[c.pathIndex];
    let at = { p: c.pieceId, exit: c.reversed ? path.from : (path.to ?? -1) };
    for (let k = 0; k < WALK; k++) {
      if (at.p === pieceId) return false;
      const n = next(layout, at.p, at.exit);
      if (!n) return false;
      if (n.pieceId === pieceId) return n.entry === end;
      const on = waysFrom(layout, n.pieceId, n.entry, () => true);
      if (!on[0] || on[0].exit < 0) return false;
      at = { p: n.pieceId, exit: on[0].exit };
    }
    return false;
  }

  /**
   * Is the road out of these points by `exit` free for `need` mm (no train on it, none of `avoid`'s pieces), or up to
   * the next points (beyond them it can go on)? A dead end shorter than `need` isn't: the train would stand on the points.
   */
  private roadFree(pieceId: number, exit: number, need: number, trainId: number, avoid: ReadonlySet<number>): boolean {
    const layout = this.host.layout;
    let len = 0;
    let free: boolean | null = null;
    if (need <= 0) return true;
    walkOn(
      layout,
      pieceId,
      exit,
      (id, _entry, ways) => {
        if (avoid.has(id) || this.otherOn(id, trainId) || ways.length === 0) free = false;
        else if (ways.length > 1) free = true;
        else {
          const p = layout.getPiece(id)!;
          len += pathLength(getPieceDef(p.type, p.flipped).paths[ways[0].path].geom);
          return len < need;
        }
        return false;
      },
      WALK,
    );
    return free ?? len >= need;
  }

  /** Are these points locked for trains other than the one holding `h`? */
  private lockedForOthers(pieceId: number, h: Holding): boolean {
    const lock = this.locks.get(pieceId);
    return !!lock && !(lock.holders.size === 1 && h.held.has(pieceId));
  }

  /**
   * For a path signal (signals spec §3.1, §3.3): may this train go on over these points (its way through the signal's
   * block, each with whether it has a choice of way there)? −2: yes. Else the engine holding them against it, or −1: it
   * must hold them first. A routed train must hold every points with a choice on its way (once sections have granted
   * its move, for a line's train); any train, none locked for another train's road that meets its own.
   */
  pathLocks(train: Train, points: readonly number[], choice: readonly boolean[]): number {
    let engine = -1;
    let routed = false;
    for (const c of train.cars) {
      if (c.kind !== "engine") continue;
      if (engine < 0) engine = c.id;
      if (this.host.routed.has(c.id)) {
        engine = c.id;
        routed = true;
        break;
      }
    }
    // (A line's train still waiting for its move (sections): it asks for no locks till it's granted, and is granted only
    // nearer its slot's end. It goes on to there, and waits at the points as without the signal, if it must.)
    if (routed && this.host.awaitingGrant(engine)) routed = false;
    // (Only points its last walk asked for: those beyond its stop, or past where its way is clear, it doesn't need.)
    const want = routed ? this.holding.get(engine)?.want : undefined;
    for (let i = 0; i < points.length; i++) {
      const holders = this.holdersOf(points[i]);
      if (holders.has(engine)) continue;
      const other = holders.size > 0 ? holders.values().next().value! : -1;
      if (routed && choice[i] && (!want || want.has(points[i]))) return other;
      if (other !== -1 && !this.apartFrom(points[i], engine)) return other;
    }
    return -2;
  }

  /**
   * For a path signal: the way (a path of the piece) a routed train will take over these points, come onto at `entry`:
   * as locked for it, else as the plan (or its granted move) has it. −1: as they lie (not routed, or no choice there).
   */
  pathWay(train: Train, pieceId: number, entry: number): number {
    let engine = -1;
    for (const c of train.cars) if (c.kind === "engine" && this.host.routed.has(c.id)) engine = c.id;
    if (engine < 0) return -1;
    const layout = this.host.layout;
    const ways = waysFrom(layout, pieceId, entry);
    if (ways.length < 2) return -1;
    const held = this.holding.get(engine)?.held.get(pieceId);
    if (held) return ways[held.state]?.path ?? -1;
    const goal = this.host.goal(engine);
    if (goal === -1) return -1;
    const grant = this.host.granted(engine);
    const followed = grant?.follow ? ways.filter((x) => grant.follow(pieceId, x.path)) : [];
    const best = followed.length === 1 ? followed[0].option : planWay(layout, pieceId, entry, ways, grant?.aim ?? goal, undefined, undefined, undefined, undefined, stubRule(layout, trainLength(train)));
    return best === -1 ? -1 : (ways[best]?.path ?? -1);
  }

  /** Does this train's way over these points (as at its last look) not meet the way they're locked for (`apart`)? */
  apartFrom(pieceId: number, engine: number): boolean {
    const w = this.holding.get(engine)?.asked.find((x) => x.pieceId === pieceId);
    const lock = this.locks.get(pieceId);
    return !!w && !!lock && this.apart(w, lock);
  }

  /** Do a hand-run train's road over these points (as they lie) and a lock's road not meet, so both may use them? */
  private apart(w: Want, lock: Lock): boolean {
    if (lock.entry === -1) return false;
    const layout = this.host.layout;
    const mine = waysFrom(layout, w.pieceId, w.entry)[w.state]?.path;
    const theirs = waysFrom(layout, w.pieceId, lock.entry)[lock.state]?.path;
    if (mine === undefined || theirs === undefined || mine === theirs) return false;
    const p = layout.getPiece(w.pieceId)!;
    return ((overlaps(getPieceDef(p.type, p.flipped))[mine] >> theirs) & 1) === 0;
  }

  /**
   * The points a train asks for (§3.2): along its way from its front (the plan's choice at each points, or sections'
   * granted way), the first points within its set distance (braking distance + `SET_LOOK`) or already held for it, then
   * every points on to the next clear point: plain track as long as the train, its stop, or the slot its move ends at.
   * None if no points are that near. Pinned points whose road leads nowhere toward its stop, where the other would, end
   * the walk: the last, marked `pinned` (§7: it stands short of them, its card saying to unpin). The pieces it follows are kept in `along` (for `wait`).
   */
  private walk(layout: Layout, train: Train, forward: boolean, target: number, follow: AvoidTest | undefined, h: Holding, owner: number, then = -1): Want[] {
    const want: Want[] = [];
    this.alongIds.length = 0;
    this.alongAt.length = 0;
    // The cursor at the train's front, pointing the way it goes.
    const b = forward ? train.bogies[0] : train.bogies[train.bogies.length - 1];
    const c: Cursor = { ...b };
    if (!forward) flipCursor(layout, c);
    const piece = layout.getPiece(c.pieceId);
    // (On a via point it's aimed at: on toward the aim after it.)
    if (c.pieceId === target && then !== -1) {
      target = then;
      then = -1;
    }
    if (!piece || c.pieceId === target) return want;
    const path = getPieceDef(piece.type, piece.flipped).paths[c.pathIndex];
    let exit = c.reversed ? path.from : (path.to ?? -1);
    let at = c.pieceId;
    const v = train.speed;
    const sim = this.host.sim;
    let set = stopDistance(v) + SET_LOOK;
    // (How far the next piece is from the front; and the plain track run since the last points asked for.)
    let d = pathLength(path.geom) - c.s;
    this.alongIds.push(c.pieceId);
    this.alongAt.push(d);
    let clear = -1;
    const length = trainLength(train);
    // (Points it holds not reached yet, such as the far ones of the last ask: still asked for, however far.)
    let ahead = false;
    for (const l of h.held.values()) if (!l.entered) ahead = true;
    // (Its line's trail toward the target, noted as it goes: what keeps its way at points laid since, §3.5.)
    let trail = this.ways.trailOf(owner, target);
    const signals = sim.hasSignals;
    let inWay = false;
    // (The dead ends too short for it to turn in and take another road out: its plan keeps it to the road it came in by.)
    const stubs = stubRule(layout, length);
    for (let k = 0; k < WALK && clear < length; k++) {
      // (A signal on its way (signals spec §3.3): one that holds it for something else (held, its block taken), it asks
      // for nothing beyond; a path signal within its set distance, it asks for the locks beyond it, however far.)
      if (signals && exit >= 0) {
        const sig = sim.pathSignalAt(train, connectorRef(at, exit));
        if (sig && !sig.free) break;
        if (sig && d <= set) set = Infinity;
      }
      if (want.length === 0 && d > set && !ahead) break;
      const n = next(layout, at, exit);
      // (A via point it's aimed at: the walk goes on past it toward the aim after, so points just beyond are set in time.)
      if (n && n.pieceId === target && then !== -1) {
        target = then;
        then = -1;
        trail = this.ways.trailOf(owner, target);
      }
      if (!n || n.pieceId === target) break;
      const ways = waysFrom(layout, n.pieceId, n.entry);
      if (ways.length === 0) break;
      // (Another train on the track between it and the next points: that one comes to them first. It asks for none
      // there or beyond, as a hand-run train standing behind another doesn't (`HAND_LOOK`): else, held for its road, they
      // keep the one ahead (wanting the other road) waiting on the one behind it, which waits on it (ring fuzz seed 6: a
      // routed train standing behind another at a loop's points held them for the road a hand-run train had gone into,
      // and the one ahead, for the loop's empty road, stood refused for good). One on the points themselves is followed
      // over them as before: the lock is shared.)
      if (inWay && (ways.length > 1 || this.lockedForOthers(n.pieceId, h))) break;
      if (!inWay && ways.length === 1 && !isPoints(layout, n.pieceId) && this.otherUnder(n.pieceId, train)) inWay = true;
      if (ways.length === 1 && this.pinnedIn(layout, n.pieceId, n.entry, ways, target, h)) {
        want.push({ pieceId: n.pieceId, state: -1, ways: 1, entry: n.entry, d, pinned: true });
        break;
      }
      // (Points with no choice from here (trailing through them) locked for another train (a hand-run one's way as they
      // lie, step 7, or a route's): asked for, so it shares them coming the same way, or waits short of them.)
      if (ways.length === 1 && this.lockedForOthers(n.pieceId, h)) want.push({ pieceId: n.pieceId, state: 0, ways: 1, entry: n.entry, d });
      // (A crossing, or points it trails through, with another train's car over them on a road that fouls its own:
      // asked for, so it's refused and waits short of them, step 3.)
      else if (ways.length === 1 && this.crossingFouled(n.pieceId, n.entry, ways[0].path, train.id, true)) want.push({ pieceId: n.pieceId, state: 0, ways: 1, entry: n.entry, d, path: ways[0].path });
      // (Points it trails through, with a train coming at them on the single track beyond, for a routed train sections
      // don't hold: asked for, so it's refused and waits short of them, never on them (`ask`; ring1 with loops too short).)
      else if (ways.length === 1 && isPoints(layout, n.pieceId) && !this.host.granted(this.engineOfWalk) && this.comingAt({ pieceId: n.pieceId, state: ways[0].option, ways: 1, entry: n.entry, d }, train.id, ways[0].exit) !== -1) want.push({ pieceId: n.pieceId, state: ways[0].option, ways: 1, entry: n.entry, d });
      let w = ways[0];
      if (ways.length > 1) {
        const followed = follow ? ways.filter((x) => follow(n.pieceId, x.path)) : [];
        // (Its line's way kept where two cost nearly the same: stickiness, remembered as it's set.)
        const cost = this.costOut;
        const lap = this.host.lapRule?.(this.engineOfWalk);
        let best = followed.length === 1 ? followed[0].option : planWay(layout, n.pieceId, n.entry, ways, target, undefined, this.ways.get(owner, n.pieceId, n.entry, target), cost, lap, stubs);
        // (No way on leads there: it goes on over them as they lie, and asks for them so, as a hand-run train's way is
        // booked: shared with a train ahead on that road whose lock still holds them, else it waits short of them (a
        // `points` hold naming the holder), never run onto them locked for another. Nothing set, nothing further asked
        // for. own-12-big's `lockRun` at points 79: it asked for none and ran on under the lock of the train ahead.)
        if (best === -1) {
          want.push({ pieceId: n.pieceId, state: pointsWayFrom(layout, n.pieceId, n.entry, ways.length), ways: ways.length, entry: n.entry, d });
          break;
        }
        // (Coming out of a dead end: a road no train faces it on, if one still gets there (routing spec §5 rule 8)
        // against no more one-way signals, as sections granted it.)
        if (followed.length !== 1 && !lap) {
          const out = mouthWay(layout, this.host.sim, train, n.pieceId, n.entry, ways, best, (x) => planWay(layout, n.pieceId, n.entry, [{ option: 0, path: x.path, exit: x.exit }], target, undefined, undefined, undefined, undefined, stubs) !== -1 && !moreAgainst(layout, n.pieceId, n.entry, ways, target, x.option, best, stubs));
          if (out !== best) {
            const o = { cost: Infinity };
            planWay(layout, n.pieceId, n.entry, [ways[out]], target, undefined, undefined, o, undefined, stubs);
            best = out;
            cost.cost = o.cost;
          }
        }
        if (followed.length !== 1) this.ways.set(owner, n.pieceId, n.entry, target, best, cost.cost, cost.best, layout.revision);
        // (Following the dispatcher's grant: the way it takes kept too, as its line's (`ROUTE_KEEP`: the dispatcher plans
        // through what's kept; nothing kept, a road laid since, a little shorter, took it off its way every lap).)
        // (Only where nothing's kept yet: the road it's granted to pass another train by is that meeting's, not its way.)
        else if (this.goalOfWalk >= 0 && this.host.keepGranted?.(this.engineOfWalk) && !this.ways.get(owner, n.pieceId, n.entry, this.goalOfWalk)?.way) this.ways.set(owner, n.pieceId, n.entry, this.goalOfWalk, best, NaN, NaN, layout.revision);
        want.push({ pieceId: n.pieceId, state: best, ways: ways.length, entry: n.entry, d });
        w = ways[best];
        clear = 0;
      }
      // (On its trail, once it has chosen here.)
      trail.ran(n.pieceId, n.entry);
      const p = layout.getPiece(n.pieceId)!;
      const len = pathLength(getPieceDef(p.type, p.flipped).paths[w.path].geom);
      if (clear >= 0 && ways.length === 1) clear += len;
      d += len;
      this.alongIds.push(n.pieceId);
      this.alongAt.push(d);
      at = n.pieceId;
      exit = w.exit;
    }
    return want;
  }

  /** Is another train's car over this piece (not `train`'s own)? The pieces under the trains, worked out once a tick. */
  private otherUnder(pieceId: number, train: Train): boolean {
    return this.coverIndex.otherOver(this.host.sim, this.host.sim.ticks, pieceId, train.id);
  }

  /**
   * Are these points pinned on a road that leads nowhere toward its stop, while another of
   * theirs would (§7: a red switch in the way)? The plan's cached choice says if the road they're set to leads there (the
   * usual answer, cheap); only if not is the way they'd give unpinned worked out, kept per train till what it looks at
   * changes.
   */
  private pinnedIn(layout: Layout, pieceId: number, entry: number, ways: readonly { option: number; path: number; exit: number }[], target: number, h: Holding): boolean {
    if (!layout.isPinned(pieceId) || !isPoints(layout, pieceId)) return false;
    if (planWay(layout, pieceId, entry, ways, target) !== -1) return false;
    const key = `${pieceId}:${entry}:${target}:${layout.revision}:${layout.switchesVersion}`;
    if (h.pinCheck.key === key) return h.pinCheck.blocked;
    const free: PinnedTest = (id) => id !== pieceId && layout.isPinned(id);
    const all = waysFrom(layout, pieceId, entry, free);
    const blocked = all.length > 1 && planWay(layout, pieceId, entry, all, target, free) !== -1;
    h.pinCheck = { key, blocked };
    return blocked;
  }
}


const NO_HOLDERS: ReadonlySet<number> = new Set();

/** The cursor `reach` works with (no allocation per call). */
const capAt: Cursor = { pieceId: -1, pathIndex: 0, reversed: false, s: 0 };
