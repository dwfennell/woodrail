import { connectorRef, getPieceDef, pointsWayFrom, type Layout } from "../track";
import { CAR_SPECS, flipCursor, stopDistance, type Cursor, type Sim, type Train } from "../sim";
import { next, SEARCH, walkOn, waysFrom } from "../routing/graph";
import type { KeepTest, Lap } from "../routing/plan";
import type { AvoidTest } from "../routing/router";
import { engineOf, trainLength } from "../sim/train-cars";
import { bookingsOf, type HoldKind, type TrackBookings } from "../routing/bookings";
import { holdsOf, type HoldTable } from "../routing/holds";
import { SwapLines } from "./swap-lines";
import { OwnWays } from "./own-way";
import { BookedReach } from "./booked-reach";
import { SignalPass } from "./signal-pass";
import { Feasible } from "./feasible";
import { LIES, Moves } from "./moves";
import { Circuits, RULE3 } from "./circuits";
import { Networks } from "./networks";
import { Room } from "./room";
import { CHECK_TICKS } from "./sections-memo";
import { blockEdge, lengthOfPath, regionOf, topologyOf, type Slot, type Topology } from "./waiting-points";

/** The waiting points (waiting-points.ts), for sections' importers. */
export { marksKey, signalWayOut, topologyOf, type Loop, type SignalWay, type Slot, type Topology } from "./waiting-points";

/**
 * Sections and slots: trains that wait for each other on single track (token working; a line's own, and lines sharing
 * track). See
 * docs/superpowers/specs/2026-10-20-crossing-rethink.md.
 *
 * - **Slots** are places a train can stand without blocking anyone: each road of a passing loop (both roads long
 *   enough for the line's longest train, neither switch pinned), and each line end: the track from a buffer (or an
 *   open end) back to the first switch. On a line with no switch at all, each end up to and including its first stop.
 *   A slot holds one train.
 * - **Sections** are the rest: the track between slots (the switches too), each a connected stretch.
 * - **A move**: a train in a slot comes up to the slot's end (its front about to leave it) and asks for the section
 *   ahead and a slot at its far end. It's granted only if no other train of its line holds that section or stands in
 *   it, and the far slot has room: no train of the line on it or on its way to it, and, for a loop road, the loop's other
 *   road isn't held by a train going out the same way (a loop holds two trains only when they pass). Otherwise it
 *   stands at the slot's end (short of the switch) and asks again. The section is let go once the train's tail is out
 *   of it. Stops in a section are called at inside the move.
 * - **Turning** happens only in slots: trains turn back only at line ends (the sim's buffers), which are slots; a granted
 *   move never meets a train of its line head on, and nothing here turns a train. A wait that can't end (a ring, a
 *   line over room whose held train is in the way) is never broken by turning a train back (routing spec §16 Q3): the
 *   trains stand, and economy/stalls.ts says why on their cards.
 * - **Room rule**: a line takes one train more than it has passing loops on its way (a loop per extra train), and one
 *   more again once it has a loop where both its ends fit its longest train (each end waits a train: 3 trains on one
 *   loop). The rest are held (never sent into a section), with the reason (`waitOf`: kind "room", and how many loops to
 *   lay).
 * - **A train in a section with no move** (put down there, a loaded game, a second train joining the line) asks for
 *   the rest of its way to the slot ahead; it waits only for a train of its line on that way, or coming the other way.
 * - **Lines sharing track** (single-line working across lines, routing spec §16 Q3 follow-up): lines whose ways run
 *   through a slot or section in common are one network (`network`). Their trains share one topology (for the longest
 *   of them) and each asks for its moves among them all (`LineInfo.users`), so two lines' trains never meet head on in a
 *   section: they meet at a passing loop, each on its own road, as one line's do. A line of one train is managed then
 *   too. The room rule stays each line's own (its trains, its loops). A train on no line with its lever on, on such a
 *   network, works it as well (`LineInfo.loose`), going the way the points lie: it's sent only onto the road its points
 *   lie for, and a line's train meeting it at a loop takes the other road (`restRoad`).
 * - **A lone train** (or a line with no slot on its way, alone on its network) is left alone: the cost is a map lookup,
 *   and it runs exactly as without sections.
 *
 * Cost: slots and sections are worked out once per layout revision (and routing version, and road length). Per tick,
 * a train of a managed line costs a few lookups: what's ahead of it is worked out again only when its front comes onto
 * another piece, and a waiting train asks again every `CHECK_TICKS`.
 *
 * Modules (split out of this file after routing redesign step 9; `Sections` is their coordinator: it makes each once,
 * with a host of what it reads here, keeps the trains' states, works out each line once a tick (`line`), gives each
 * train its reach, grants and holds, and keeps the public calls):
 * - waiting-points.ts: the slots and sections (`topologyOf`);
 * - moves.ts: the ways trains are granted, who's on them and who may follow whom (`wayOn`, `ask`, `recover`);
 * - room.ts: the room rule (the lines' loops and refuges, the trains each has room for, places a save keeps);
 * - networks.ts: the lines' ways, and the networks lines sharing track make;
 * - circuits.ts: circuits, one way round, rule 3's cover, laps;
 * - swap-lines.ts: the swap planner's hold on a line;
 * - signal-pass.ts: what sections say to the signals;
 * - feasible.ts: whether a way's trains can all move up through its waiting points;
 * - booked-reach.ts: where a train's booking ends, and its step clear of the points;
 * - own-way.ts: the ways trains sections book nothing for book of their own;
 * - sections-memo.ts: what they keep (`SECTIONS_MEMO`), `CHECK_TICKS`, the key comparisons.
 */

/** How far ahead (mm) a train in a section looks for points to stand short of (`edgeAhead`). */
const EDGE_LOOK = 600;
/** A waiting train stands this far (mm) short of the end of its slot. */
/** Sections ask the dispatcher's grant for a train it holds (moves.ts). */
export { DISP_SECTIONS, FIRST_COME_S, TAIL_AGAINST } from "./moves";

/** What sections keep, and the switch to work it afresh (sections-memo.ts), for its test. */
export { SECTIONS_MEMO } from "./sections-memo";

/** How far short of a slot's end a train stands, and how much shorter than a road it must be: the sim's (§R F2, one each). */
export { ROAD_MARGIN, STAND_SHORT } from "../sim";
import { STAND_SHORT } from "../sim";
/** A train asks for its move this far (mm) before it would start to brake for the slot's end. */
const ASK_LOOK = 24;
/** A single track this many sections long or more, shared by lines, is named on a waiting train's card (`singleTrack`). */
const SINGLE_TRACK_SECTIONS = 2;
/** How often (sim ticks) a waiting train asks again (sections-memo.ts). */
export { CHECK_TICKS } from "./sections-memo";
/** How far ahead (pieces) a hand-run train coming onto a line's track works its single track from (`comesInto`). */
const COMES_INTO = 3;
/** How long (s) a line's train waits for a line-mate going its way before a signal is suggested (signal-pass.ts). */
export { FOLLOW_HINT_S } from "./signal-pass";

/** Why a train is held (for its card, later). */
export type BlockWait =
  /** Its section is held, or stood in, by that train of its line. */
  | { kind: "section"; engine: number }
  /** The slot ahead (a loop road, a line end) is full or on another's way: waiting for that train. */
  | { kind: "slot"; engine: number }
  /** The line has more trains than places to pass: `trains`, `loops` passing loops; lay `more` more (or take a train off). */
  | { kind: "room"; lineId: number; trains: number; loops: number; more: number; spare: boolean; parked: boolean; other: boolean; pinned: boolean }
  /** That train of its line was put down facing it in the same slot: each waits on the other (a stall: see stalls.ts). */
  | { kind: "facing"; engine: number };

/** What sections read of the economy. */
export interface SectionsHost {
  /** The line an engine runs (−1: none). */
  lineOf(engine: number): number;
  /** The engines of a line on the track now (not derailed), in a steady order. */
  live(lineId: number): readonly number[];
  /** The stop piece a routed engine steers for now (−1: none). */
  target(engine: number): number;
  /** The pieces of a line's stops (for counting its loops), and a key that changes when they do. */
  stopPieces(lineId: number): readonly number[];
  /** The net drive of a train toward its front (only the sign matters). */
  drive(train: Train): number;
  /** Move an engine's route on past its stops on these pieces (they can't be reached now). */
  skipStops(engine: number, pieces: ReadonlySet<number>): void;
  /** Are these two pieces tracks of the same depot (a depot of several tracks)? A train there calls at its stop. */
  sameDepot?(a: number, b: number): boolean;
  /** The way points lie once trains have passed (the router's default; as they lie now if not given). */
  restsAt?(pieceId: number): number;
  /**
   * A routed engine's aims round one lap from its aim now (`target` first): the stops and via points it heads for, in
   * order (see `circling`). Without it, its `target` alone.
   */
  lap?(engine: number): readonly number[];
  /** The ways a routed engine's line keeps (stickiness: the router's `ways`), so a move is granted the way it'll take. */
  keep?(engine: number): KeepTest | undefined;
  /**
   * A train the dispatcher holds (its engine): the track it's granted (where it stands and its hold); undefined: not the
   * dispatcher's. Sections' own move for it goes stale (it isn't steered by sections): in a section by this, and where
   * it stands, only (`DISP_SECTIONS`).
   */
  dispatchedWay?(engine: number): ReadonlySet<number> | undefined;
  /** A train the dispatcher holds where it stands (its engine): the train it waits on (−1: none, or not the dispatcher's). */
  dispatchedWaitsOn?(engine: number): number;
  /** A train the dispatcher holds where it stands (its engine): the tick it has stood since (−1: none). */
  dispatchedStood?(engine: number): number;
  /**
   * May the router throw these points for a hand-run train's booking (routing redesign §3.10): points, not pinned, no
   * car on them, not locked for another train (the router's `mayThrow`)? Absent: never (they go the way they lie).
   */
  mayThrow?(pieceId: number, engine: number): boolean;
  /**
   * With the dispatcher on: does the road out of these points by `exit` run onto track a routed train stands on, or is
   * granted coming the other way (the router's `routedOn`)? A train on no line is booked onto a loop's other road then.
   */
  routedOn?(pieceId: number, exit: number): boolean;
  /**
   * With the dispatcher on where this train is: does it never step aside past a one-way signal its own way needn't meet (`asideAgainst`)?
   * The user, 2026-12-24: a line that only runs so is a bad setup, "a legitimate jam". Off, it does, as before.
   */
  strictAside?(engine: number): boolean;
  /** With the dispatcher on: is that road free of routed trains' track for train `trainId`'s length (the router's `clearOfRouted`)? */
  clearOfRouted?(pieceId: number, exit: number, trainId: number): boolean;
}

/** One step of a move's way: a piece, the path along it, and the end it comes in by. */
export interface Step {
  pieceId: number;
  path: number;
  entry: number;
}

export interface Move {
  /** The sections it holds (more than one when it runs through a loop that's no passing place: see `Way.through`). */
  sections: number[];
  /** The slot it goes to (−1: a move with no slot at its end, let go). */
  dest: number;
  /** For a loop road: the switch it leaves the loop by (−1: n/a). */
  outBy: number;
  steps: Step[];
  /** Pieces and paths of its way (steering's `follow`), and a piece beyond them to aim at. */
  follow: AvoidTest;
  aim: number;
  /** When (sim tick) it was granted. */
  since: number;
  /** Loop roads it runs through without stopping (a loop whose other road holds a train with no room). */
  through: number[];
  /** A train on no line's: points on its way booked against the way they lie, the router to throw them for it. */
  thrown?: ReadonlySet<number>;
}

/** How far (mm) short of its slot's end a train stands with another standing just past it: that one's cars overhang its axles. */
const OVERHANG_ROOM = 60;
/** How far (mm) short of the buffer a train at a line end stands for a line-mate to turn behind it (`convoyHold`): well
 * inside the sim's reach for that (`END_BEHIND_SLACK`, 120). */
const CONVOY_NEAR = 30;
/** How long (ticks) a line-mate's turn behind a train at a line end keeps that train standing (`convoyHold`): the turn's own length and some. */
const TURN_HOLD_TICKS = 4 * 120;

/** A held train with points under it steps on clear of them where it can (§6 F5, §4.6): on (CLEAR_POINTS=0: off). */
const CLEAR_POINTS = ((globalThis as { process?: { env: Record<string, string | undefined> } }).process?.env ?? {}).CLEAR_POINTS !== "0";

/** A way through a section (`Sections.wayOn`): its steps, the slot it ends at (or −1: full; `DEAD_END`), and why not. */
export interface Way {
  steps: Step[];
  sections: number[];
  through: number[];
  dest: number;
  outBy: number;
  blockedBy: number;
  deadEnd?: ReadonlySet<number>;
  /** Stopped at a dead end's mouth (another train in there): it may come up to the points outside, and stand short. */
  mouth?: boolean;
  /** `dest` −1 by a rule of sections' own, not a full slot: which (`hold`'s `policy`). */
  policy?: string;
  /** A train on no line's way: points it takes against the way they lie (`Move.thrown`). */
  thrown?: ReadonlySet<number>;
}

export interface TrainState {
  engine: number;
  /** Trains that held it earlier in this wait and have gone on since (`goneFirst`; empty, or none: a wait of one). */
  passedBy?: Set<number>;
  trainId: number;
  /** Its front's piece, path and way, as last looked (`-1`: not yet). */
  frontKey: number;
  tailPiece: number;
  /** Where its front is: a slot id, or −1 in a section. */
  slot: number;
  /** In a slot: how far (mm) from the end of its front piece to where it stands short of the slot's end (Infinity: no end ahead). */
  beyond: number;
  /** The piece just past its slot's end, and the end it's entered by. */
  exitPiece: number;
  exitEntry: number;
  move: Move | null;
  wait: BlockWait | null;
  askedAt: number;
  waitSince: number;
  /** The switch it leaves its loop road by (it stands in, or was put down in, a loop road), −1 if not known. */
  outBy: number;
  /** The topology its slot and move are on (another: worked out afresh). */
  topo: Topology;
  /** Held for a section (`wait` "section"): which (`handWaits`); undefined: not so. */
  waitSection?: number;
  /** In a slot: the pieces from its front on to the slot's end (to see a train put down facing it). */
  ahead: Set<number>;
  /** When it last looked for a train facing it, and whether it's holding for one. */
  facedAt: number;
  faceHold: boolean;
  /** Held for a train standing just past its slot's end: it pulls up short of that one's overhang, not stopping dead. */
  faceShort: boolean;
  /** What lay past its last dead end (its stops there can't be reached while the line is full). */
  lastDead: ReadonlySet<number> | null;
  /** In a section: how far (mm) past its front's piece the next points or crossing ahead begin (Infinity: none near). */
  edge: number;
  /** The front (`frontKey`) it last asked from as it came up to them. */
  nearAsked: number;
  /** A dead end its way goes into, found free (−1: none), and when: going in, it's in there for others (`inDeadEnd`). */
  claim: number;
  claimAt: number;
  /** The pieces of its way in that claim (`regionWay`); null: the whole dead end. */
  claimWay?: ReadonlySet<number> | null;
  /**
   * Stepping aside (the user's A1, 2026-11-13): a spare siding or platform (`refuges`) it's sent into to let a train
   * coming the other way by: the slot, the piece it aims for there, and the train it lets by. Its ways go there till
   * it's in it; then it waits there, turned at the buffer, and goes on its way once that one has passed.
   */
  aside: { slot: number; piece: number; by: number } | null;
  /** The layout's points version its move was last checked against (a train on no line: `liesAsMove`). */
  moveSw?: number;
  /** In a refuge, letting this train by (for its card): −1 for none; and that refuge's slot. */
  lettingBy: number;
  lettingSlot: number;
  /** When it was sent in (ticks), and the slot the train it lets by stood in then: that one has passed once it's left it. */
  lettingAt?: number;
  lettingFrom?: number;
  /** Standing there for it now (`waitsAside`), its wait that train. */
  asideHeld?: boolean;
  /**
   * Held at a waiting point for a train coming at it on the single track on from there: that stretch (`onwardStretch`,
   * piece → the end it's come onto by, in order), for its card (`singleTrack`). Let go with any other hold.
   */
  stretch?: ReadonlyMap<number, number>;
  /** Held by a rule of sections' own, not for want of track (`hold`): which (null: its way is taken). */
  policy?: string | null;
  /** The tick sections last limited it (`reachOf`): a train they've stopped limiting gives back its booking (`sweepBooked`). */
  capAt?: number;
}

/** A train's length (mm), buffer face to buffer face (`sim/train-cars.ts`; kept here for its importers). */
export { trainLength };

// --- The controller ---------------------------------------------------------------------------------------------

export interface LineInfo {
  engines: readonly number[];
  /**
   * Every train that works the line's single track with it: its own and those of the other lines sharing its network
   * (`network`), each asking for its moves as the line's own do (single-line working across lines). Its own first.
   */
  users: readonly number[];
  /** Of those, the trains on no line with their levers on (by their engines): they go the way the points lie. */
  loose: readonly number[];
  topo: Topology;
  /** Its passing loops (on its stops' ways), and how many trains it takes; admitted engines. */
  loops: number;
  admitted: ReadonlySet<number>;
  managed: boolean;
  /** Loops (indices in the topology) a train with no room stands on a road of: no passing place for the others. */
  blocked: ReadonlySet<number>;
  /** Trains the line has no room for (for cards: how many more loops). */
  more: number;
  /**
   * Every train working its track goes round circuits one way round, none against another (`oneWayRound`): its routed
   * trains may follow each other (`follows`), and the room rule isn't applied.
   */
  oneWay: boolean;
  /** The trains (by id) of `users`: every other train is in the way where it holds track in the table (`otherOn`). */
  userTrains: ReadonlySet<number>;
  /** A loop of its line has a train not on the line standing on each road: only moving one helps (see `line`). */
  spareCut: boolean;
  /** A train not on the line stands on a road of one of its loops (moving it gives the loop back). */
  parked: boolean;
  /** The trains not on it standing on its loops' roads are all another line's, running it ("another train"). */
  other: boolean;
}

const ASIDE_SIG = ((globalThis as { process?: { env: Record<string, string | undefined> } }).process?.env ?? {}).ASIDE_SIG !== "0";
export class Sections {
  /** Off: nothing is held (for comparisons). */
  enabled = true;
  /**
   * Off: each line works its own single track alone, other lines' trains and those on no line only in its way where they
   * are (as before single-line working across lines; for the harness's router cases and comparisons).
   */
  shared = true;
  /**
   * Off: no first-come order (`firstCome`), and a wait at a loop names whichever train it last looked at (as before;
   * for comparisons, and the stalls test of a train kept waiting by one going round non-stop).
   */
  fair = true;
  private readonly states = new Map<number, TrainState>();
  private lineTick = -1;
  private readonly lineInfo = new Map<number, LineInfo>();
  /** Engines just granted a move: steer them now. */
  readonly steerSoon = new Set<number>();
  /**
   * Safety-net releases: none now. The 30 s net that let one of a mutual wait run on (to meet the other and turn back)
   * went with the turn-backs (routing §16 Q3); such a wait is a stall (stalls.ts). Kept at 0 for reports' columns.
   */
  readonly released = 0;
  /** The last tick a line was managed (see `ownWay`). */
  private managedTick = -Infinity;
  /** Moves given up for a train come to stand on their way (see `cutMoves`). */
  cut = 0;
  /** Moves granted, and asks refused (counters for tests and the play-through). */
  granted = 0;
  refused = 0;
  /** Time spent in `reach` (ms) and calls, when `timing` is on. */
  timing = false;
  capMs = 0;
  capCalls = 0;

  /** The booking table shared with the router (routing redesign step 5): a granted move is booked in it. */
  private readonly books: TrackBookings;
  /** The hold table (routing redesign step 7): its trains' waits (`TrainState.wait`) are its `block` row. */
  private readonly holds: HoldTable;

  /** The swap planner's hold on a line: swap-lines.ts. */
  private readonly swap: SwapLines;
  /** The moves: the ways trains are granted, who's on them, who may follow whom: moves.ts. */
  private readonly moves: Moves;
  /** Whether the trains on a way can all keep moving up through its waiting points: feasible.ts. */
  private readonly feas: Feasible;
  /** What sections say to the signals: signal-pass.ts. */
  private readonly pass: SignalPass;
  /** Where a train's booking ends, and its step clear of the points: booked-reach.ts. */
  private readonly reaches: BookedReach;
  /** The ways trains sections book nothing for book of their own: own-way.ts. */
  private readonly own: OwnWays;
  /** The lines' ways, and the networks of lines sharing track: networks.ts. */
  private readonly nets: Networks;
  /** Circuits, one way round, rule 3's cover and laps: circuits.ts. */
  private readonly circuits: Circuits;
  /** The room rule: the lines' loops and refuges, the trains each has room for, and their places kept: room.ts. */
  private readonly room: Room;

  constructor(
    private readonly layout: Layout,
    private readonly sim: Sim,
    private readonly host: SectionsHost,
  ) {
    this.books = bookingsOf(layout, sim);
    this.holds = holdsOf(sim);
    this.reaches = new BookedReach(layout, sim, this.books);
    // (Whether a way's trains can all move up (feasible.ts), from sections' trains and walks.)
    this.feas = new Feasible(layout, sim, host, {
      states: this.states,
      othersOf: (info) => this.othersOf(info),
      alongOf: (steps, topo, intoSlot) => this.moves.alongOf(steps, topo, intoSlot),
      walkOnward: (engine, topo, out, at, meet) => this.moves.walkOnward(engine, topo, out, at, meet),
    });
    // (Their own ways, for trains sections book nothing for (own-way.ts), in the table and the holds.)
    this.own = new OwnWays(layout, sim, host, this.books, this.holds, {
      enabled: () => this.enabled,
      managedTick: () => this.managedTick,
      front: (train, back) => this.front(train, back),
    });
    // (The lines' ways and networks (networks.ts), by their stops and trains.)
    this.nets = new Networks(layout, sim, host, { shared: () => this.shared });
    // (The trains' circuits and laps (circuits.ts), on the lines' networks and ways.)
    this.circuits = new Circuits(layout, sim, host, {
      enabled: () => this.enabled,
      front: (train, back) => this.front(train, back),
      network: () => this.nets.network(),
      wayOf: (lineId) => this.nets.wayOf(lineId),
    });
    // (The room rule (room.ts), on the lines' ways, their trains' circuits and sections' moves.)
    this.room = new Room(layout, sim, host, {
      enabled: () => this.enabled,
      states: this.states,
      line: (lineId) => this.line(lineId),
      wayOf: (lineId) => this.nets.wayOf(lineId),
      oneWayRound: (users, lineId) => this.circuits.oneWayRound(users, lineId),
      lineOneWay: (engines, users) => this.circuits.lineOneWay(engines, users),
    });
    // (The swap planner's hold on a line (swap-lines.ts), with sections' trains, lines and holds.)
    this.swap = new SwapLines(layout, sim, host, {
      enabled: () => this.enabled,
      states: this.states,
      loopCount: this.room.loopCount,
      line: (lineId) => this.line(lineId),
      front: (train, back) => this.front(train, back),
      dropMove: (st, arrived) => this.dropMove(st, arrived),
      hold: (st, wait, policy) => this.hold(st, wait, policy),
    });
    // (What sections say to the signals (signal-pass.ts), from their trains, moves and holds.)
    this.pass = new SignalPass(layout, sim, host, {
      enabled: () => this.enabled,
      states: this.states,
      lineInfo: this.lineInfo,
      convoyMarks: this.convoyMarks,
      swap: this.swap,
      movesVer: () => this.movesVer,
      stateOfTrain: (trainId) => this.stateOfTrain(trainId),
      line: (lineId) => this.line(lineId),
      guardedIn: (sl) => this.moves.guardedIn(sl),
      follows: (info, engine, u, along) => this.moves.follows(info, engine, u, along),
      permits: (info, sl, engine, u) => this.moves.permits(info, sl, engine, u),
      followsInto: (info, slot, engine, u) => this.moves.followsInto(info, slot, engine, u),
      wayOn: (st, info, start, firstPath, short, depth) => this.moves.wayOn(st, info, start, firstPath, short, depth),
    });
    // (The moves (moves.ts), with sections' trains, holds and grants, and the other modules.)
    this.moves = new Moves(layout, sim, host, this.books, {
      states: this.states,
      fair: () => this.fair,
      circuits: this.circuits,
      nets: this.nets,
      feas: this.feas,
      room: this.room,
      front: (train, back) => this.front(train, back),
      hasRoom: (info, u) => this.hasRoom(info, u),
      othersOf: (info) => this.othersOf(info),
      otherOn: (info, on, opts) => this.otherOn(info, on, opts),
      holdsIn: (trainId, section, topo, along, engine) => this.holdsIn(trainId, section, topo, along, engine),
      hold: (st, wait, policy) => this.hold(st, wait, policy),
      roomWait: (st, info) => this.roomWait(st, info),
      grant: (st, way, info) => this.grant(st, way, info),
      engineOfTrain: (t) => this.engineOfTrain(t),
    });
    // (A turn round ends a train's stand here: looked at afresh, its clear-ahead hold gone, as with a new id. What it
    // had booked ahead the way it faced goes back: it asks afresh the other way.)
    sim.onTurnedRound?.((id) => {
      this.books.unbook(id);
      this.own.ownBooked.delete(id);
      this.holds.clear.delete(id);
      for (const st of this.states.values()) if (st.trainId === id) st.trainId = -1;
    });
  }

  /** Is a train on a managed line's network now (a line of two or more trains, its slots and sections)? */
  managing(engineCarId: number): boolean {
    if (!this.enabled || this.sim.ticks - this.managedTick > 1) return false;
    // (Only a managed line whose network it's on: a train on a layout of its own is no line's business.)
    const t = this.sim.findCar(engineCarId)?.train;
    if (!t) return false;
    for (const [lineId, info] of this.lineInfo) {
      if (!info.managed) continue;
      const regions = this.room.loopCount.get(lineId)?.regions;
      if (regions && t.bogies.some((b) => regions.has(regionOf(info.topo, b.pieceId) ?? NaN))) return true;
    }
    return false;
  }

  /** The speed limit sections put on a powered train (Infinity: none). */
  /**
   * How far (mm) ahead of its front axle a train held in its slot will stand (short of the slot's end), as of its last
   * limit; Infinity if it isn't held so. A path signal it comes to needs only that much of its way free (`Sim.standsWithin`).
   */
  standsWithin(train: Train): number {
    return this.stands.get(train.id) ?? Infinity;
  }
  private readonly stands = new Map<number, number>();

  /**
   * How far (mm) ahead of its nose what sections hold for a powered train ends (Infinity: no end in sight): its part
   * of the one cap (`Sim.reach`, routing redesign §3.5). The end of its booking on a move it's granted; else short of
   * its slot's end, or the points or crossing it waits short of in a section; nearer for a hold of sections' own
   * (facing, the convoy's mark, a swap, aside).
   */
  reach(train: Train): number {
    if (!this.enabled) return Infinity;
    if (!this.timing) return this.reachIn(train);
    const t0 = performance.now();
    try {
      return this.reachIn(train);
    } finally {
      this.capMs += performance.now() - t0;
      this.capCalls++;
    }
  }

  private reachIn(train: Train): number {
    let engine = -1;
    let lineId = -1;
    for (const car of train.cars) {
      if (car.kind !== "engine") continue;
      const l = this.host.lineOf(car.id);
      if (l >= 0) {
        engine = car.id;
        lineId = l;
        break;
      }
    }
    // (A train on no line, running where a line is managed: it stops short of a train ahead of it, whatever train. On a
    // managed line's network, it works the single track with the line's trains too, going the way the points lie.)
    if (engine === -1) {
      const working = this.shared && this.sim.trainCount > 1 ? this.workingFor(train) : null;
      if (!working) {
        // (Taken off its line: what it held, and why it waited, are forgotten.)
        for (const car of train.cars) if (car.kind === "engine") this.forget(car.id);
        return this.own.ownWay(train, true);
      }
      // (Working the line's track, its moves are its booking: it stands short of a train ahead all the same.)
      if (this.own.ownBooked.delete(train.id)) this.books.unbook(train.id);
      const c = this.own.ownWay(train, true, false);
      if (c === 0) return 0;
      return Math.min(c, this.reachOf(train, working.engine, working.info));
    }
    const info = this.line(lineId);
    if (!info.managed) {
      this.forget(engine);
      // (Its way booked all the same, so a line's trains see it as a hold; it runs as before (the router's locks).)
      this.own.ownWay(train, false);
      return Infinity;
    }
    if (this.own.ownBooked.delete(train.id)) this.books.unbook(train.id);
    return this.reachOf(train, engine, info);
  }

  /**
   * A train on no line with its lever on, on a managed line's network (one of its `users`): the line's info, and the
   * engine it's named by; null if it's on none.
   */
  private workingFor(train: Train): { engine: number; info: LineInfo } | null {
    const engine = engineOf(train);
    for (const l of this.netLines()) {
      const info = this.line(l);
      if (info.managed && info.loose.includes(engine)) return { engine, info };
    }
    return null;
  }

  /** The lines with a train on the track now (once a tick). */
  private netLines(): readonly number[] {
    if (this.linesTick === this.sim.ticks) return this.linesNow;
    this.linesTick = this.sim.ticks;
    const out = new Set<number>();
    for (const t of this.sim.trains()) {
      if (t.derailed) continue;
      for (const car of t.cars) {
        if (car.kind !== "engine") continue;
        const l = this.host.lineOf(car.id);
        if (l >= 0) {
          out.add(l);
          break;
        }
      }
    }
    this.linesNow = [...out];
    return this.linesNow;
  }
  private linesTick = -1;
  private linesNow: readonly number[] = [];

  /** Sections' limit for a train working a managed line's single track (its own, a line's sharing it, or on no line). */
  private reachOf(train: Train, engine: number, info: LineInfo): number {
    this.stands.delete(train.id);
    const net = this.host.drive(train);
    // (Turning back: the sim counts it down standing; a limit of 0 then would read as a crane holding it.)
    if (net === 0 || train.turnback >= 0) {
      // (Its lever off: what it booked ahead goes back, and with it the move (F11: a parked train holds no far track).)
      if (net === 0 && train.turnback < 0) {
        const was = this.states.get(engine);
        if (was?.move) this.dropMove(was);
        else this.books.unbook(train.id);
      }
      return Infinity;
    }
    this.sweepBooked();
    let st = this.states.get(engine);
    if (!st) {
      st = this.stateFor({ engine, trainId: train.id, frontKey: -1, tailPiece: -1, slot: -1, beyond: Infinity, exitPiece: -1, exitEntry: -1, move: null, askedAt: -Infinity, waitSince: -1, outBy: -1, topo: info.topo, ahead: new Set(), facedAt: -Infinity, faceHold: false, faceShort: false, lastDead: null, edge: Infinity, nearAsked: -1, claim: -1, claimAt: -Infinity, aside: null, lettingBy: -1, lettingSlot: -1 } as Omit<TrainState, "wait">);
      this.states.set(engine, st);
    }
    st.capAt = this.sim.ticks;
    const topo = info.topo;
    // (The track changed: where everything is, worked out afresh; a move on the old track is given up.)
    if (st.topo !== topo) {
      st.topo = topo;
      this.dropMove(st);
      st.frontKey = -1;
    }
    const front = this.front(train, net < 0);
    // (A train on no line goes the way the points lie: thrown by the player under its move, its move is let go, and it
    // asks again from where it is (fuzz seed 161: a lever tapped ahead of a hand-run train sent it into the leg another
    // stood in, its move granted for the other).)
    if (st.move && info.loose.includes(engine) && st.moveSw !== this.layout.switchesVersion) {
      st.moveSw = this.layout.switchesVersion;
      if (!this.liesAsMove(st.move, front.pieceId)) {
        this.dropMove(st);
        st.askedAt = -Infinity;
        st.frontKey = -1;
      }
    }
    const frontKey = (front.pieceId * 8 + front.pathIndex) * 2 + (front.reversed ? 1 : 0);
    if (frontKey !== st.frontKey || st.trainId !== train.id) {
      st.frontKey = frontKey;
      st.trainId = train.id;
      this.look(st, topo, front);
    }
    const now = this.sim.ticks;
    // (Its line stalled and handed to the swap planner: its move, or standing still for another's: `swapReach`.)
    const planned = this.swap.swapReach(st, info, train, front);
    if (planned !== null) return planned;
    // In a section.
    if (st.slot === -1) {
      if (st.move) return this.reaches.bookedReach(st, train, front, net);
      // (Points or a crossing ahead: asked again as it comes up to them, and held, it stands short of them, never on
      // them (routing spec §5 rule 9: a train held on points is in the way of every train that goes over them).)
      const lead = net < 0 ? train.cars[train.cars.length - 1] : train.cars[0];
      const room = st.edge === Infinity ? Infinity : lengthOfPath(this.layout, front.pieceId, front.pathIndex) - front.s + st.edge - CAR_SPECS[lead.kind].bogieInset - STAND_SHORT;
      const short = (r: number) => (r === Infinity ? 0 : r > 0 ? r + STAND_SHORT : 0);
      const near = room <= stopDistance(train.speed) + ASK_LOOK;
      // (Held with points behind under it, and no points ahead to stand short of: it steps on just clear of them, over
      // free track nobody's booked, so they're free for everyone else (§6 F5, routing redesign §4.6).)
      const held = () => {
        if (room === Infinity && CLEAR_POINTS) {
          const c = this.reaches.clearPointsReach(train, net, front);
          if (c > 0) return c;
        }
        return short(room);
      };
      if (now - st.askedAt < CHECK_TICKS && !(near && !st.wait && st.nearAsked !== st.frontKey)) return st.wait ? held() : Infinity;
      st.askedAt = now;
      if (near) st.nearAsked = st.frontKey;
      if (!this.moves.recover(st, info, train, front)) return held();
      // (Nothing in its way now: what it last waited for is over. Kept, it held the train between looks for good (a
      // train on no line going round a ring, its way no slot: `recover` let it go, the old wait stood it still; 2026-11-05).)
      if (st.wait && !st.move) {
        st.wait = null;
        st.waitSince = -1;
      }
      return st.move ? this.reaches.bookedReach(st, train, front, net) : Infinity;
    }
    const lead = net < 0 ? train.cars[train.cars.length - 1] : train.cars[0];
    // In a slot, with a train of its line put down facing it on the way to the slot's end: one gives way. (With one
    // standing just past the slot's end: up to short of its overhang.)
    if (this.facing(st, info, train)) {
      if (!st.faceShort || st.beyond === Infinity) return 0;
      const r = lengthOfPath(this.layout, front.pieceId, front.pathIndex) - front.s + st.beyond - CAR_SPECS[lead.kind].bogieInset - OVERHANG_ROOM;
      return r > 0 ? r + STAND_SHORT : 0;
    }
    // In a slot, with its move on from it granted: to its booking's end.
    if (this.ownsAhead(st)) return this.reaches.bookedReach(st, train, front, net);
    // (Stepped aside and turned at the refuge's buffer: it stands there till the train it lets by has passed, gone on
    // from where it waited. Come up to the points first, it held the refuge's way in as well as its way out: wye-spare
    // 3×one opposed, the one it let by waiting for a third that came up the other leg, and none could ever move again.)
    // (Waiting for that train, as a hold: the planner sees the line stalled when it is (`stalledForSwap`).)
    if (this.waitsAside(st, train)) {
      if (!st.asideHeld) this.hold(st, { kind: "slot", engine: st.lettingBy }, "aside");
      st.asideHeld = true;
      return 0;
    }
    if (st.asideHeld) {
      st.asideHeld = false;
      st.wait = null;
      st.waitSince = -1;
    }
    // (Going to the end of a line end with a line-mate following it in: it stands short of the buffer, not turning till
    // that one has turned behind it (`followsInto`): turned, it would meet it nose to nose.)
    const hold = this.convoyHold(st, info, train, front);
    // (Standing so, at a signal on its way to the buffer: that signal shows red to it (`mayPass`). Only standing:
    // with ground still to cover, a signal inside the line end short of where it stands held it there, too far from the
    // buffer for the one behind to turn behind it (fuzz seed 52 with signals).)
    if (hold !== null && hold <= CONVOY_NEAR) this.convoyMarks.set(st.engine, { mark: this.markAhead(front), trainId: train.id });
    else this.convoyMarks.delete(st.engine);
    // (Near enough the buffer that the one behind turns behind it (the sim's end of the line behind a train, within its
    // length and a little): it stands there.)
    if (hold !== null) return hold > CONVOY_NEAR ? hold - CONVOY_NEAR + STAND_SHORT : 0;
    if (st.beyond === Infinity) return Infinity;
    const room = lengthOfPath(this.layout, front.pieceId, front.pathIndex) - front.s + st.beyond - CAR_SPECS[lead.kind].bogieInset;
    // (Not a waiting point's: it waits at the signal there. And only where the train fits in its slot: pulled up to the
    // end, it's off the points behind; one too long for it gains nothing by moving up.)
    const sl = topo.slots[st.slot];
    if (sl && sl.kind !== "signal" && trainLength(train) <= sl.length) this.stands.set(train.id, room);
    // (Or standing at a red signal short of its slot's end, one that's no waiting point (a pair in a line end): it asks
    // from there. A path signal shows clear only once the router has its way locked, which waits for this grant, so
    // asking only at the slot's end it stood at the signal for good, and the line's train waiting for its slot too
    // (signals audit, 2026-11-06). Not at one held by hand: there it holds nothing ahead (signals spec §3.3).)
    const atRed = room > 0 && train.speed < 1 && this.sim.atRedSignal(train.id) && !this.sim.redHeldByHand(train.id);
    if ((atRed || room <= stopDistance(train.speed) + ASK_LOOK) && now - st.askedAt >= CHECK_TICKS) {
      st.askedAt = now;
      if (this.moves.ask(st, info)) {
        // (Nothing to ask for on this way: it isn't gated here.)
        if (!st.move) {
          st.beyond = Infinity;
          return Infinity;
        }
        return this.reaches.bookedReach(st, train, front, net);
      }
    }
    return room > 0 ? room + STAND_SHORT : 0;
  }

  /**
   * A train of its line put down facing it in its slot, on the way to the slot's end (looked at every `CHECK_TICKS`):
   * each waits on the other, nose to nose (nothing turns either back, routing spec §16 Q3: a stall, said on their
   * cards by stalls.ts, till the player moves one). True: it's held.
   */
  private facing(st: TrainState, info: LineInfo, train: Train): boolean {
    const now = this.sim.ticks;
    if (now - st.facedAt < CHECK_TICKS) return st.faceHold;
    st.facedAt = now;
    st.faceHold = false;
    st.faceShort = false;
    // (One the line has no room for is held for that, whatever stands by it: its card says how many loops to lay.)
    const why = (w: BlockWait): BlockWait => (this.hasRoom(info, st.engine) ? w : this.roomWait(st, info));
    const slotPieces = st.topo.slots[st.slot].pieces;
    // (A train not working the track standing ahead of it in its slot, its cars there: it waits behind it, not running
    // into it.)
    const ahead = this.otherOn(info, (p) => st.ahead.has(p), { own: train, kind: "under", standing: true });
    if (ahead !== -1) {
      st.faceHold = true;
      this.hold(st, why({ kind: "slot", engine: ahead }));
      return true;
    }
    // (Any train standing just past its slot's end, its own move not granted on through it: it waits short of it, not
    // running up to the end of the slot into its overhang.)
    if (st.exitPiece !== -1 && !this.ownsAhead(st))
      for (const t of this.sim.trains()) {
        if (t === train || t.speed >= 1 || !t.bogies.some((b) => b.pieceId === st.exitPiece)) continue;
        const u = engineOf(t);
        st.faceHold = true;
        // (Still on the points behind, it pulls up into its slot, short of the overhang (`OVERHANG_ROOM`): stopped where it
        // is, it stood with its tail on them (ring2, three trains, one put down on the far points).)
        st.faceShort = train.bogies.some((b) => {
          const p = this.layout.getPiece(b.pieceId);
          return !!p && getPieceDef(p.type, p.flipped).paths.length > 1;
        });
        this.hold(st, why({ kind: "slot", engine: u }));
        return true;
      }
    for (const u of info.users) {
      if (u === st.engine) continue;
      const tu = this.sim.findCar(u)?.train;
      if (!tu || !tu.bogies.some((b) => slotPieces.has(b.pieceId))) continue;
      // (Following a line-mate in to turn behind it (`followsInto`): up close behind it, as the sim keeps the gap.)
      if (this.moves.followsInto(info, st.slot, st.engine, u)) continue;
      // (Following one standing at a waiting point's far signal in, the user's narrow permissive working (`permits`): up
      // behind it, as the sim keeps the gap.)
      const sl = st.topo.slots[st.slot];
      if (sl.kind === "signal" && this.moves.guardedIn(sl) && this.moves.follows(info, st.engine, u) && this.moves.permits(info, sl, st.engine, u)) continue;
      const mineOn = train.bogies.map((b) => b.pieceId);
      const ahead = tu.bogies.some((b) => st.ahead.has(b.pieceId) && !mineOn.includes(b.pieceId));
      if (!ahead) continue;
      // (Facing: each on the other's way. One behind the other the same way only follows. Worked out from where the
      // other stands, so one not asked for a limit yet (held by a crane, say) counts too.)
      const theirs = this.aheadIn(tu, st.slot, st.topo);
      if (!theirs || !mineOn.some((p) => theirs.ahead.has(p))) {
        // (Not facing it, but standing ahead of it in the slot: it waits behind, not running into it.)
        if (tu.speed < 1) {
          st.faceHold = true;
          this.hold(st, why({ kind: "slot", engine: u }));
          return true;
        }
        continue;
      }
      st.faceHold = true;
      this.hold(st, why({ kind: "facing", engine: u }), "facing");
      return true;
    }
    if (st.wait?.kind === "facing") st.wait = null;
    return false;
  }

  /** The pieces of slot `slot` from a train's front to the slot's end, and whether the slot has an end that way. */
  private aheadIn(train: Train, slot: number, topo: Topology): { ahead: Set<number>; exit: boolean } | null {
    const { layout } = this;
    const net = this.host.drive(train);
    if (net === 0) return null;
    const front = this.front(train, net < 0);
    if (topo.slotOf.get(front.pieceId) !== slot) return null;
    const ahead = new Set<number>([front.pieceId]);
    const piece = layout.getPiece(front.pieceId);
    if (!piece) return null;
    const path = getPieceDef(piece.type, piece.flipped).paths[front.pathIndex];
    let exit = front.reversed ? path.from : (path.to ?? -1);
    let at = front.pieceId;
    for (let k = 0; k < SEARCH; k++) {
      const n = next(layout, at, exit);
      if (!n) return { ahead, exit: false };
      if (topo.slotOf.get(n.pieceId) !== slot) return { ahead, exit: true };
      ahead.add(n.pieceId);
      const ways = waysFrom(layout, n.pieceId, n.entry);
      if (ways.length !== 1) return { ahead, exit: true };
      at = n.pieceId;
      exit = ways[0].exit;
    }
    return { ahead, exit: true };
  }

  /** Does it hold the move on from the slot it's in (granted at this slot's end)? */
  /** Do the points on a move's way ahead of `fromPiece` lie the way it runs? */
  private liesAsMove(m: Move, fromPiece: number): boolean {
    const i = m.steps.findIndex((x) => x.pieceId === fromPiece);
    for (let k = i + 1; k < m.steps.length; k++) {
      const x = m.steps[k];
      // (Booked against the way they lie: the router throws them for it as it comes (§3.10).)
      if (m.thrown?.has(x.pieceId)) continue;
      const ways = waysFrom(this.layout, x.pieceId, x.entry);
      if (ways.length < 2) continue;
      const lie = ways[pointsWayFrom(this.layout, x.pieceId, x.entry, ways.length)] ?? ways[0];
      if (lie.path !== x.path) return false;
    }
    return true;
  }

  private ownsAhead(st: TrainState): boolean {
    const m = st.move;
    if (!m || st.exitPiece === -1) return false;
    // (Or the slot it's going to is next: out of a waiting point straight into it, no section between, or out of one it
    // runs through, too short for it, into the one it stands in across both.)
    return m.steps.some((x) => x.pieceId === st.exitPiece) || (m.dest >= 0 && !!st.topo.slots[m.dest]?.pieces.has(st.exitPiece));
  }

  /** The cursor at a train's front, pointing the way it goes. */
  private front(train: Train, back: boolean): Cursor {
    const c: Cursor = { ...(back ? train.bogies[train.bogies.length - 1] : train.bogies[0]) };
    if (back) flipCursor(this.layout, c);
    return c;
  }

  /** Its front came onto another piece: where it is, how far to its slot's end, and whether its move is over. */
  private look(st: TrainState, topo: Topology, front: Cursor): void {
    const { layout } = this;
    const slot = topo.slotOf.get(front.pieceId);
    st.slot = slot ?? -1;
    st.beyond = Infinity;
    st.exitPiece = -1;
    st.exitEntry = -1;
    st.askedAt = -Infinity;
    const piece = layout.getPiece(front.pieceId);
    if (!piece) return;
    const path = getPieceDef(piece.type, piece.flipped).paths[front.pathIndex];
    const m = st.move;
    if (m) {
      if (slot !== undefined) {
        // At its move's far slot: the move is over. (Its tail still in the section keeps others out:
        // they look at where trains stand, too.) Back in the slot it set out from (turned round): given up.
        if (slot === m.dest) this.dropMove(st, true);
        else if (!this.onWay(m, front.pieceId)) this.dropMove(st);
      } else {
        // In the section, off its way, or going the other way along it (turned round): given up; it asks afresh.
        const entry = front.reversed ? (path.to ?? -1) : path.from;
        if (!m.steps.some((s) => s.pieceId === front.pieceId && s.entry === entry)) this.dropMove(st);
      }
    }
    st.ahead.clear();
    st.edge = Infinity;
    if (slot === undefined) {
      st.edge = this.edgeAhead(front);
      return;
    }
    // (On a loop's road with its stop on the other road (it was sent round by the free road): it can't call there
    // this time; its route goes on to the stop after.)
    const sl = topo.slots[slot];
    if (sl.kind === "road") {
      const loop = topo.loops[sl.loop];
      const other = topo.slots[loop.roads[0] === slot ? loop.roads[1] : loop.roads[0]].pieces;
      const target = this.host.target(st.engine);
      // (Not when this road is a track of the same depot as its stop: depot tracks. It calls there.)
      if (target >= 0 && other.has(target) && !sl.pieces.has(target) && ![...sl.pieces].some((p) => this.host.sameDepot?.(p, target))) this.host.skipStops(st.engine, other);
    }
    st.ahead.add(front.pieceId);
    let exit = front.reversed ? path.from : (path.to ?? -1);
    let beyond = -STAND_SHORT;
    let at = front.pieceId;
    for (let k = 0; k < SEARCH; k++) {
      const n = next(layout, at, exit);
      if (!n) return;
      if (topo.slotOf.get(n.pieceId) === slot) st.ahead.add(n.pieceId);
      if (topo.slotOf.get(n.pieceId) !== slot) {
        st.beyond = beyond;
        st.exitPiece = n.pieceId;
        st.exitEntry = n.entry;
        if (topo.slots[slot].kind === "road") st.outBy = n.pieceId;
        return;
      }
      const ways = waysFrom(layout, n.pieceId, n.entry);
      if (ways.length !== 1) return;
      beyond += lengthOfPath(layout, n.pieceId, ways[0].path);
      at = n.pieceId;
      exit = ways[0].exit;
    }
  }

  /**
   * From a front in a section, as the points lie: how far (mm) past its piece the next points or crossing begin, within
   * `EDGE_LOOK` (Infinity: none). Worked out as its front comes onto a piece.
   */
  private edgeAhead(front: Cursor): number {
    const { layout } = this;
    const piece = layout.getPiece(front.pieceId);
    if (!piece) return Infinity;
    const path = getPieceDef(piece.type, piece.flipped).paths[front.pathIndex];
    let d = 0;
    let found = Infinity;
    walkOn(
      layout,
      front.pieceId,
      front.reversed ? path.from : (path.to ?? -1),
      (id, _entry, ways) => {
        if (blockEdge(layout, id)) {
          found = d;
          return false;
        }
        if (ways.length !== 1 || ways[0].exit < 0) return false;
        d += lengthOfPath(layout, id, ways[0].path);
        return d <= EDGE_LOOK;
      },
      SEARCH,
    );
    return found;
  }

  /** Is a piece on a move's way (its steps, or the slot it goes to)? */
  private onWay(m: Move, pieceId: number): boolean {
    return m.steps.some((s) => s.pieceId === pieceId);
  }

  private roomWait(st: TrainState, info: LineInfo): BlockWait {
    const loops = Math.max(0, info.loops - info.blocked.size);
    // (A line stood still for a parked train: every train of it says to move that, as moving it is what works. `more`
    // 0: it has room for them all, this one waits its turn; no loop to ask for.)
    return { kind: "room", lineId: this.host.lineOf(st.engine), trains: info.engines.length, loops, more: info.more, spare: info.spareCut, parked: info.parked, other: info.other, pinned: this.room.pinnedLoopOn(st.engine) };
  }

  /**
   * The room (mm) a train going to the end of its end slot has short of the buffer while a line-mate is bound for the
   * slot behind it, or stands close behind it not yet turned (`followsInto`): null if none is.
   */
  private convoyHold(st: TrainState, info: LineInfo, train: Train, front: Cursor): number | null {
    if (st.slot < 0 || train.turnback >= 0) return null;
    const sl = st.topo.slots[st.slot];
    if (sl.kind !== "end" || !this.moves.headsToEnd(train, sl)) return null;
    let coming = -1;
    let turning = false;
    for (const v of info.users) {
      if (v === st.engine) continue;
      const m = this.states.get(v)?.move;
      const t = this.sim.findCar(v)?.train;
      if (!t) continue;
      // (Turning round behind it now: it stands till that one has, or the sim calls the turn off.)
      if (t.turnback >= 0 && t.bogies.some((x) => sl.pieces.has(x.pieceId)) && this.endBehindOf(t, sl, train)) {
        coming = v;
        turning = true;
        continue;
      }
      // (One standing aside in a refuge to let this one by: it comes out after it, and follows it in here to turn behind
      // it (it gets by only so, the refuge off plain points). Held for it now: else this one turns first, and it can't.
      // Only where it may follow it in (`followsInto`, as its own ask weighs it): a hand-run train it may not follow
      // (fuzz seed 66: held short of the buffer for the routed train in the siding, which waited on it for the slot).)
      const vs = this.states.get(v);
      if (vs && vs.lettingBy === st.engine && this.moves.followsInto(info, st.slot, v, st.engine)) {
        coming = v;
        continue;
      }
      if (t.turnback >= 0) continue;
      const bound = m?.dest === st.slot || (t.bogies.some((x) => sl.pieces.has(x.pieceId)) && this.moves.headsToEnd(t, sl));
      if (bound && this.moves.followsInto(info, st.slot, v, st.engine)) coming = v;
    }
    if (coming === -1) return null;
    // (Not the one behind: only the train nearest the buffer holds. Ahead of it, to the end, no other train.)
    const ahead = new Set<number>();
    {
      const pc = this.layout.getPiece(front.pieceId);
      if (pc) {
        const pth = getPieceDef(pc.type, pc.flipped).paths[front.pathIndex];
        let at0 = front.pieceId;
        let ex = front.reversed ? pth.from : (pth.to ?? -1);
        for (let k = 0; k < SEARCH; k++) {
          const n = next(this.layout, at0, ex);
          if (!n) break;
          ahead.add(n.pieceId);
          const ws = waysFrom(this.layout, n.pieceId, n.entry);
          if (ws.length === 0 || ws[0].exit < 0) break;
          at0 = n.pieceId;
          ex = ws[0].exit;
        }
      }
    }
    const own = new Set(train.bogies.map((x) => x.pieceId));
    for (const v of info.users) {
      if (v === st.engine) continue;
      const t = this.sim.findCar(v)?.train;
      if (t && t.bogies.some((x) => ahead.has(x.pieceId) && !own.has(x.pieceId))) return null;
    }
    // (What it waits for, on its card and for the wait chains: the one coming in behind it.)
    if (!st.wait || !("engine" in st.wait) || st.wait.engine !== coming || st.policy !== "convoy") this.hold(st, { kind: "slot", engine: coming }, "convoy");
    // (That one up close behind it: it stands still now, for the sim to turn that one round behind it.)
    const ct = this.sim.findCar(coming)?.train;
    if (turning || (ct && this.sim.heldBy(ct.id) === train.id)) return 0;
    // (To the end: the pieces on from its front to the buffer.)
    const piece = this.layout.getPiece(front.pieceId);
    if (!piece) return 0;
    const path = getPieceDef(piece.type, piece.flipped).paths[front.pathIndex];
    let d = lengthOfPath(this.layout, front.pieceId, front.pathIndex) - front.s;
    let at = front.pieceId;
    let exit = front.reversed ? path.from : (path.to ?? -1);
    for (let k = 0; k < SEARCH; k++) {
      const n = next(this.layout, at, exit);
      if (!n) break;
      const ways = waysFrom(this.layout, n.pieceId, n.entry);
      if (ways.length === 0 || ways[0].exit < 0) break;
      d += lengthOfPath(this.layout, n.pieceId, ways[0].path);
      at = n.pieceId;
      exit = ways[0].exit;
    }
    const lead = this.host.drive(train) < 0 ? train.cars[train.cars.length - 1] : train.cars[0];
    return d - CAR_SPECS[lead.kind].bogieInset - STAND_SHORT;
  }

  /** The first signal (its joint end) on the plain track on from a front to the end of the line, or −1. */
  private markAhead(front: Cursor): number {
    if (this.layout.signalCount === 0) return -1;
    const piece = this.layout.getPiece(front.pieceId);
    if (!piece) return -1;
    const path = getPieceDef(piece.type, piece.flipped).paths[front.pathIndex];
    let at = front.pieceId;
    let exit = front.reversed ? path.from : (path.to ?? -1);
    for (let k = 0; k < SEARCH && exit >= 0; k++) {
      const ref = connectorRef(at, exit);
      if (this.layout.signalAt(ref)) return ref;
      const n = next(this.layout, at, exit);
      if (!n) return -1;
      const ways = waysFrom(this.layout, n.pieceId, n.entry);
      if (ways.length !== 1) return -1;
      at = n.pieceId;
      exit = ways[0].exit;
    }
    return -1;
  }
  /** Trains `convoyHold` holds at a line end, by engine: the signal ahead of each (−1: none) and its train. */
  private readonly convoyMarks = new Map<number, { mark: number; trainId: number }>();

  /** Is train `t`, turning round, doing so close behind `ahead` in end slot `sl` (in it, nearer its mouth)? */
  private endBehindOf(t: Train, sl: Slot, ahead: Train): boolean {
    if (!ahead.bogies.some((x) => sl.pieces.has(x.pieceId))) return false;
    return t.lastTurn !== undefined && t.lastTurn !== null && this.sim.ticks - t.lastTurn.tick <= TURN_HOLD_TICKS;
  }

  /** In the refuge it stepped aside into, turned at its buffer, the train it lets by not yet gone on from where it waited. */
  private waitsAside(st: TrainState, train: Train): boolean {
    if (st.lettingBy === -1 || st.slot !== st.lettingSlot || st.lettingAt === undefined) return false;
    if (!train.lastTurn || train.lastTurn.tick < st.lettingAt) return false;
    const by = this.states.get(st.lettingBy);
    if (!by || !this.sim.findCar(st.lettingBy)) return false;
    return by.slot === st.lettingFrom && by.slot !== -1;
  }

  /**
   * Has this train's line a spare end to step aside into (no industry, none of its stops: the user's A1), and no signals
   * laid? The dispatcher hands a stalled stretch to sections' stepping aside then (`ASIDE`).
   */
  couldStepAside(engine: number): boolean {
    const lineId = this.host.lineOf(engine);
    if (lineId < 0 || (this.layout.signalCount > 0 && !ASIDE_SIG)) return false;
    return this.swap.hasSpareEnd(lineId, this.line(lineId).topo);
  }

  /** Is stepping aside ruled out for this train only by a one-way signal (`Moves.asideShut`)? */
  asideShut(engine: number): boolean {
    const lineId = this.host.lineOf(engine);
    return lineId >= 0 && this.moves.asideShut(engine, this.line(lineId).topo);
  }

  // ---- what sections say to the signals: signal-pass.ts ----

  /** `SignalPass.mayPass` (signal-pass.ts). */
  mayPass(ref: number, trainId: number): boolean {
    return this.pass.mayPass(ref, trainId);
  }

  /** `SignalPass.signalOwner` (signal-pass.ts). */
  signalOwner(): NonNullable<Sim["signalOwner"]> {
    return this.pass.signalOwner();
  }

  /** `SignalPass.passVersion` (signal-pass.ts). */
  passVersion(): number {
    return this.pass.passVersion();
  }

  /** `SignalPass.callOnAt` (signal-pass.ts). */
  callOnAt(ref: number, trainId: number): boolean {
    return this.pass.callOnAt(ref, trainId);
  }

  /** `SignalPass.followSpot` (signal-pass.ts). */
  followSpot(): number {
    return this.pass.followSpot();
  }

  /** `SignalPass.followWait` (signal-pass.ts). */
  followWait(): { at: number; engine: number; lead: number } | null {
    return this.pass.followWait();
  }

  // ---- where bookings end: booked-reach.ts ----

  /** Held trains stepped on clear of the points under them (`BookedReach.clearedPoints`), for tests. */
  get clearedPoints(): number {
    return this.reaches.clearedPoints;
  }

  // ---- the room rule: room.ts ----

  /** Told once a line, when a train comes onto it with no room for it (`Room.onFull`, room.ts). */
  get onFull(): ((lineId: number, room: number, trains: number, more: number) => void) | null {
    return this.room.onFull;
  }
  set onFull(f: ((lineId: number, room: number, trains: number, more: number) => void) | null) {
    this.room.onFull = f;
  }

  /** `Room.passingLoops` (room.ts). */
  passingLoops(lineId: number): number {
    return this.room.passingLoops(lineId);
  }

  /** `Room.savedPlace` (room.ts). */
  savedPlace(engine: number): { joined?: number; held?: true } {
    return this.room.savedPlace(engine);
  }

  /** `Room.restorePlace` (room.ts). */
  restorePlace(engine: number, lineId: number, place: { joined?: number; held?: boolean }): void {
    this.room.restorePlace(engine, lineId, place);
  }

  /** `Room.restored` (room.ts). */
  restored(): void {
    this.room.restored();
  }

  /** `Room.toldFullOn` (room.ts). */
  toldFullOn(lineId: number): boolean {
    return this.room.toldFullOn(lineId);
  }

  /** `Room.markToldFull` (room.ts). */
  markToldFull(lineId: number): void {
    this.room.markToldFull(lineId);
  }

  /** `Room.putAwayFor` (room.ts). */
  putAwayFor(engine: number): number {
    return this.room.putAwayFor(engine);
  }

  // ---- circuits and laps: circuits.ts ----

  /** `Circuits.lapRule` (circuits.ts). */
  lapRule(engine: number): Lap | undefined {
    return this.circuits.lapRule(engine);
  }

  // ---- trains' own ways: own-way.ts ----

  /** `OwnWays.ownWayOf` (own-way.ts). */
  ownWayOf(trainId: number): boolean {
    return this.own.ownWayOf(trainId);
  }

  // ---- the swap planner's hold on a line: swap-lines.ts ----

  /** `SwapLines.couldSwap` (swap-lines.ts). */
  couldSwap(engine: number): boolean {
    return this.swap.couldSwap(engine);
  }

  /** `SwapLines.swapFailed` (swap-lines.ts). */
  swapFailed(engine: number): boolean {
    return this.swap.swapFailed(engine);
  }

  /** `SwapLines.swapping` (swap-lines.ts). */
  swapping(engine: number): boolean {
    return this.swap.swapping(engine);
  }

  /** `SwapLines.swapHolds` (swap-lines.ts). */
  swapHolds(engine: number): boolean {
    return this.swap.swapHolds(engine);
  }

  /** `SwapLines.turnsNose` (swap-lines.ts). */
  turnsNose(train: Train): boolean {
    return this.swap.turnsNose(train);
  }

  /** Is this train stepped aside, or letting another by from where it waits (`ASIDE`'s hand back waits for it)? */
  asideNow(engine: number): boolean {
    const st = this.states.get(engine);
    return !!st && (st.aside !== null || st.lettingBy !== -1);
  }

  /**
   * Does a train on no line, its lever on, run into the line's track (`regions`) within `COMES_INTO` pieces ahead, the
   * way the points lie (as it will run: it has no route to set them)? Then it works the line's single track from there,
   * asking for the way short of the points it comes on by, not once it's on them (stalls-verify 2026-11-10, fuzz seed
   * 161: one coming out of a siding was held with its front on the points, the line's only way through, and the line's
   * train stood for good). The user's rule: points are never a place to wait.
   */
  private comesInto(t: Train, topo: Topology, regions: ReadonlySet<number>): boolean {
    const front = this.front(t, this.host.drive(t) < 0);
    const piece = this.layout.getPiece(front.pieceId);
    if (!piece) return false;
    const path = getPieceDef(piece.type, piece.flipped).paths[front.pathIndex];
    let at = { p: front.pieceId, exit: front.reversed ? path.from : (path.to ?? -1) };
    for (let i = 0; i < COMES_INTO; i++) {
      const n = next(this.layout, at.p, at.exit);
      if (!n) return false;
      if (regions.has(regionOf(topo, n.pieceId) ?? NaN)) return true;
      const way = waysFrom(this.layout, n.pieceId, n.entry, LIES)[0];
      if (!way || way.exit < 0) return false;
      at = { p: n.pieceId, exit: way.exit };
    }
    return false;
  }

  /**
   * Hold a train (`wait`: what it waits for). `policy`: held by a rule of sections' own (the room rule, a loop's last road,
   * a convoy, the swap planner, single-line working past a signal...: `policyHold`), not because its way is taken.
   */
  private hold(st: TrainState, wait: BlockWait, policy: string | null = null): void {
    st.policy = policy;
    st.waitSection = undefined;
    if (!st.wait) {
      st.waitSince = this.sim.ticks;
      st.passedBy?.clear();
    } else if ("engine" in st.wait && "engine" in wait && st.wait.engine >= 0 && wait.engine !== st.wait.engine) {
      // (Held for another now: the one before went on first, or some other way round.)
      (st.passedBy ??= new Set()).add(st.wait.engine);
    }
    if ("engine" in wait) st.passedBy?.delete(wait.engine);
    st.stretch = undefined;
    st.wait = wait;
    this.refused++;
  }

  /**
   * Grant a move by booking it (routing redesign step 5, §4.5): its pieces and paths (`movePieces`) taken in the shared
   * table all or none. Another train holding a road on it that fouls (under its cars, or booked) refuses it: the train
   * waits for that one, and false. Passed over: a train it may follow going the same way (`sharesWith`), as sections
   * always let it.
   */
  private grant(st: TrainState, way: Way, info: LineInfo): boolean {
    const pieces = this.moves.movePieces(st, way, info.topo);
    if (st.trainId >= 0 && this.sim.trainCount > 1) {
      const along = this.moves.alongOf(way.steps, info.topo);
      const by = this.books.blockerOf(st.trainId, pieces, (id) => this.moves.sharesWith(st, info, way, along, id));
      if (by !== -1) {
        const t = this.sim.getTrain(by);
        this.hold(st, { kind: "section", engine: t ? this.engineOfTrain(t) : -1 });
        return false;
      }
    }
    const keys = new Set(way.steps.map((s) => s.pieceId * 8 + s.path));
    let aim = way.steps.length > 0 ? way.steps[way.steps.length - 1].pieceId : -1;
    if (way.dest >= 0)
      for (const p of st.topo.slots[way.dest].pieces) {
        aim = p;
        break;
      }
    this.movesVer++;
    st.move = { sections: way.sections, through: way.through, dest: way.dest, outBy: way.outBy, steps: way.steps, follow: (pieceId, path) => keys.has(pieceId * 8 + path), aim, since: this.sim.ticks, ...(way.thrown ? { thrown: way.thrown } : {}) };
    if (st.trainId >= 0) this.books.book(st.trainId, pieces);
    st.wait = null;
    st.waitSince = -1;
    this.granted++;
    this.steerSoon.add(st.engine);
    return true;
  }

  /**
   * Held by a rule of sections' own (see `hold`), not because its way is taken: which (null: not so held). The booking
   * core keeps these rules (routing redesign §4.5), so its shadow takes them as given, as the room rule.
   */
  policyHold(engine: number): string | null {
    if (this.heldForRoom(engine)) return "room";
    if (this.swap.swapping(engine)) return "swap";
    const st = this.states.get(engine);
    if (!st) return null;
    if (st.lettingBy !== -1 && st.asideHeld) return "aside";
    return st.wait ? (st.policy ?? null) : null;
  }

  /**
   * Rule 3 for the reservation shadow (routing redesign §4.6): is `engine`'s granted move one it may follow on (all of
   * it one-way for its network: `oneWayAlong`), and is plain piece `pieceId`, left by `exit`, on it the way it runs?
   * Then every joint on it is a waiting point for the shadow, as the core lets it follow there. False with no move.
   */
  followsOneWay(engine: number, pieceId: number, exit: number): boolean {
    if (!RULE3) return false;
    const m = this.states.get(engine)?.move;
    if (!m) return false;
    const lineId = this.host.lineOf(engine);
    let info = lineId >= 0 ? this.lineInfo.get(lineId) : undefined;
    if (!info) for (const x of this.lineInfo.values()) if (x.loose.includes(engine)) info = x;
    if (!info?.managed || !this.circuits.rule3On(info)) return false;
    const along = this.moves.alongOf(m.steps, info.topo);
    if (!this.circuits.oneWayAlong(info, along)) return false;
    const piece = this.layout.getPiece(pieceId);
    if (!piece) return false;
    const def = getPieceDef(piece.type, piece.flipped);
    if (def.paths.length !== 1) return false;
    const path = def.paths[0];
    return along.get(pieceId) === (exit === path.from ? path.to : path.from);
  }

  /**
   * Once a tick: the table brought up to date (`TrackBookings.now`), and the booking of a train sections no longer limit (the dispatcher took it back, it left its line) goes
   * back. Its move, if any, stays as it was for the dispatcher's reading (`DISP_SECTIONS`).
   */
  private sweepBooked(): void {
    const now = this.sim.ticks;
    if (this.sweptAt === now) return;
    this.sweptAt = now;
    // (The table kept up every tick while anything is booked, so a booking goes back piece by piece behind each tail,
    // none missed between asks.)
    if (this.books.anyBooked()) this.books.now();
    if (!this.books.anyBooked()) return;
    for (const id of [...this.books.bookedTrains()]) {
      const t = this.sim.getTrain(id);
      // (Its own way (`ownWay`), kept up every tick it runs: let go once it isn't.)
      const own = this.own.ownBooked.get(id);
      if (own !== undefined) {
        if (!t || now - own > 2) {
          this.books.unbook(id);
          this.own.ownBooked.delete(id);
        }
        continue;
      }
      const st = t ? this.stateOfTrain(id) : undefined;
      // (Gone, its lever off and not turning (F11: a parked train holds no far track), not limited by sections for two
      // ticks (the dispatcher's again, off its line): given back.)
      if (!t || !st || (this.host.drive(t) === 0 && t.turnback < 0) || now - (st.capAt ?? now) > 2) {
        this.books.unbook(id);
        if (st?.move && t && this.host.drive(t) === 0 && t.speed < 1) this.dropMove(st);
      }
    }
  }
  private sweptAt = -1;

  /**
   * Does train `trainId` stand in `section` (an axle there, as before) or hold a piece of it booked ahead (routing
   * redesign step 5); with `along`, on that way? (By axles, not the cars' ends: a nose overhanging the first piece past
   * a slot doesn't take the section; the booking's own check goes by cars and paths, `grant`.)
   */
  private holdsIn(trainId: number, section: number, topo: Topology, along?: ReadonlyMap<number, number>, engine = -1): boolean {
    const t = this.sim.getTrain(trainId);
    if (t?.bogies.some((b) => topo.sectionOf.get(b.pieceId) === section && (!along || along.has(b.pieceId)))) return true;
    const booked = this.books.bookedOf(trainId);
    if (booked.length === 0) {
      // (Not limited by sections now (the dispatcher's again): its last move still counts, as before step 5.)
      const st = engine >= 0 ? this.states.get(engine) : this.stateOfTrain(trainId);
      return !!st?.move && st.move.sections.includes(section);
    }
    const table = this.books.now();
    for (const b of booked) {
      if (topo.sectionOf.get(b.pieceId) !== section || (along && !along.has(b.pieceId))) continue;
      // (Booked and over it now, by a car's overhang alone: where it stands, counted by its axles above.)
      if (table.holdsOn(b.pieceId).some((h) => h.key === trainId && h.kind === "under")) continue;
      return true;
    }
    return false;
  }

  /** Forget an engine's state, and give back what it booked. */
  private forget(engine: number): void {
    const st = this.states.get(engine);
    if (!st) return;
    if (st.trainId >= 0) this.books.unbook(st.trainId);
    this.states.delete(engine);
    this.holds.block.delete(engine);
  }

  /**
   * A train's state, its `wait` the hold table's row (routing/holds.ts, routing redesign step 7): sections keep no wait
   * of their own; the cards and stalls read it there.
   */
  private stateFor(st: Omit<TrainState, "wait">): TrainState {
    const block = this.holds.block;
    const e = st.engine;
    block.delete(e);
    return Object.defineProperty(st, "wait", {
      get: () => block.get(e) ?? null,
      set: (w: BlockWait | null) => {
        if (w) block.set(e, w);
        else block.delete(e);
      },
      enumerable: true,
    }) as TrainState;
  }

  /** The engine sections know a train by: its line's engine, else its first engine. */
  private engineOfTrain(t: Train): number {
    for (const car of t.cars) if (car.kind === "engine" && this.states.has(car.id)) return car.id;
    return engineOf(t);
  }

  /**
   * A move given up (off its way, turned, the track or its lever changed): its booking goes back (all but what's under
   * it). `arrived`: come to its far slot, the booking left to go back behind its tail.
   */
  private dropMove(st: TrainState, arrived = false): void {
    st.move = null;
    this.movesVer++;
    if (!arrived && st.trainId >= 0) this.books.unbook(st.trainId);
  }

  /** The sections state of the train with this id (a lookup kept a tick). */
  private stateOfTrain(trainId: number): TrainState | undefined {
    if (this.byTrainTick !== this.sim.ticks || this.byTrainSize !== this.states.size) {
      this.byTrainTick = this.sim.ticks;
      this.byTrainSize = this.states.size;
      this.byTrain.clear();
      for (const st of this.states.values()) this.byTrain.set(st.trainId, st);
    }
    const st = this.byTrain.get(trainId);
    return st && st.trainId === trainId ? st : undefined;
  }
  private readonly byTrain = new Map<number, TrainState>();
  private byTrainTick = -1;
  private byTrainSize = -1;

  private movesVer = 0;

  /**
   * The pieces of the ways sections have booked for trains on no line (hand-run trains: their moves' steps), by piece:
   * the train (engine) booked over it. The dispatcher grants no road one of them is booked onto (`HAND_BOOKED`).
   */
  handWaits(): { engine: number; by: number; since: number; pieces: ReadonlySet<number> }[] {
    const out: { engine: number; by: number; since: number; pieces: ReadonlySet<number> }[] = [];
    if (!this.enabled) return out;
    for (const st of this.states.values()) {
      if (st.waitSection === undefined || st.wait?.kind !== "section" || st.waitSince < 0 || this.host.lineOf(st.engine) >= 0) continue;
      out.push({ engine: st.engine, by: st.wait.engine, since: st.waitSince, pieces: sectionPieces(st.topo, st.waitSection) });
    }
    return out;
  }

  /**
   * (`handWaits` above: trains on no line (hand-run) held by sections for a section, and the train (engine) named, since
   * when (tick), the section's pieces. The dispatcher gives them a turn (`HAND_TURN`).)
   */
  handBooked(): ReadonlyMap<number, number> {
    const out = new Map<number, number>();
    if (!this.enabled) return out;
    for (const st of this.states.values()) {
      if (!st.move || this.host.lineOf(st.engine) >= 0) continue;
      // (Only a loop's road it's booked into: there a routed train granted in would meet it with no way past. Its way on
      // elsewhere, a ring's track it runs round ahead of a routed one, is no road taken (ring fuzz seeds 1 and 6: taken,
      // the routed trains came to half their stops).)
      const dest = st.move.dest >= 0 ? st.topo.slots[st.move.dest] : undefined;
      if (!dest || dest.kind !== "road") continue;
      // (The slot it's booked to (a loop's road), whole.)
      if (st.move.dest >= 0) for (const p of st.topo.slots[st.move.dest]?.pieces ?? []) if (!out.has(p)) out.set(p, st.engine);
      // (Past the last step, by the road its path there takes: the points' road it's booked onto.)
      const last = st.move.steps[st.move.steps.length - 1];
      const lp = last ? this.layout.getPiece(last.pieceId) : undefined;
      if (last && lp) {
        const path = getPieceDef(lp.type, lp.flipped).paths[last.path];
        const exit = path ? (path.from === last.entry ? path.to : path.from) : null;
        const n = exit === null || exit === undefined || exit < 0 ? null : next(this.layout, last.pieceId, exit);
        if (n && !out.has(n.pieceId)) out.set(n.pieceId, st.engine);
      }
    }
    return out;
  }

  /** Steering for a train holding a move: its way (`follow`), aimed at a piece of the slot it goes to. */
  steerHint(engine: number): { follow: AvoidTest; aim: number } | undefined {
    if (!this.enabled) return undefined;
    const sw = this.swap.swapMoveOf(engine);
    if (sw) return sw.way ? { follow: sw.way.follow, aim: sw.way.aim } : undefined;
    const m = this.states.get(engine)?.move;
    return m && m.aim !== -1 ? { follow: m.follow, aim: m.aim } : undefined;
  }

  /**
   * Is this a train of a line sections manage, with no move granted (routing §5.2)? It sets no points: only a granted
   * move's train does, so a train held on a branch never throws the points under another's move (QA B1).
   */
  awaitingGrant(engine: number): boolean {
    if (!this.enabled) return false;
    // (The swap planner's mover: steered the planned way.)
    if (this.swap.swapMoveOf(engine)?.way) return false;
    const st = this.states.get(engine);
    return !!st && !st.move;
  }

  /**
   * How full the engine's line is: trains it has no room for (and so how many more passing loops it needs), and its
   * trains; null if it has room for all of them (or isn't managed).
   */
  fullness(engine: number): { more: number; trains: number; spare: boolean; parked: boolean; other: boolean; pinned: boolean } | null {
    if (!this.enabled) return null;
    const lineId = this.host.lineOf(engine);
    if (lineId < 0) return null;
    const info = this.line(lineId);
    return info.managed && info.more > 0 ? { more: info.more, trains: info.engines.length, spare: info.spareCut, parked: info.parked, other: info.other, pinned: this.room.loopCount.get(lineId)?.pinnedLoop ?? false } : null;
  }

  /**
   * A train not on the engine's line standing on a road of one of its line's passing loops: the one to move (its name in
   * waits, a parked one before one with its lever on); −1 for none. For cards (who's in the way), not per tick.
   */
  spareOn(engine: number): number {
    if (!this.enabled) return -1;
    const lineId = this.host.lineOf(engine);
    if (lineId < 0) return -1;
    const info = this.line(lineId);
    const loops = this.room.loopCount.get(lineId);
    if (!info.managed || !loops) return -1;
    const { topo, set } = loops;
    let found = -1;
    for (const t of this.othersOf(info)) {
      if (t.speed >= 1) continue;
      const onRoad = t.bogies.some((x) => {
        const sl = topo.slotOf.get(x.pieceId);
        return sl !== undefined && topo.slots[sl].kind === "road" && set.has(topo.slots[sl].loop);
      });
      if (!onRoad) continue;
      if (this.host.drive(t) === 0) return engineOf(t);
      if (found === -1) found = engineOf(t);
    }
    return found;
  }

  /** Is the stop it's heading for beyond a train its line has no room for (it will wait short of it)? */
  unreachable(engine: number): boolean {
    const st = this.states.get(engine);
    if (!st) return false;
    const target = this.host.target(engine);
    // (Its stop held by a train of its line it has no room for, standing there: it can't get in.)
    if (this.heldAt(engine, target)) return true;
    // (Past a dead end it has waited short of, while its line is still full.)
    if (!st.lastDead) return false;
    if (!this.fullness(engine)) {
      st.lastDead = null;
      return false;
    }
    return st.lastDead.has(target);
  }

  /** Why a train is held (null: it isn't). */
  /**
   * Waiting at a waiting point for trains coming at it on a long single track shared by lines (the user's map1,
   * 2026-11-16: five lines on one stretch of sixteen waiting points and no passing place; two lines' trains waited
   * there nearly all the time): the stretch's pieces, in the order it would run them, and how many lines use it (its
   * own, and those with a train on it, a move over it or a stop on it). For its card: where a passing loop helps. Only
   * a stretch of `SINGLE_TRACK_SECTIONS` sections or more, used by two lines or more. Null: none such.
   */
  singleTrack(engine: number): { pieces: readonly number[]; lines: number } | null {
    if (!this.enabled) return null;
    const st = this.states.get(engine);
    const stretch = st?.stretch;
    if (!st || !stretch || st.move || !st.wait) return null;
    const topo = st.topo;
    const sections = new Set<number>();
    for (const p of stretch.keys()) {
      const x = topo.sectionOf.get(p);
      if (x !== undefined) sections.add(x);
    }
    if (sections.size < SINGLE_TRACK_SECTIONS) return null;
    const own = this.host.lineOf(engine);
    const lines = new Set<number>(own >= 0 ? [own] : []);
    for (const [u, w] of this.states) {
      const l = this.host.lineOf(u);
      if (l < 0 || lines.has(l)) continue;
      const t = this.sim.findCar(u)?.train;
      if ((t && t.bogies.some((b) => stretch.has(b.pieceId))) || w.move?.steps.some((x) => stretch.has(x.pieceId)) || this.host.stopPieces(l).some((p) => stretch.has(p))) lines.add(l);
    }
    return lines.size >= 2 ? { pieces: [...stretch.keys()], lines: lines.size } : null;
  }

  /**
   * The train it's letting by, stepped aside into a spare siding or platform for it (the user's A1, `stepAside`): for
   * its card ("Letting the Red line by"). −1: none.
   */
  lettingBy(engine: number): number {
    if (!this.enabled) return -1;
    const st = this.states.get(engine);
    if (!st) return -1;
    if (st.lettingBy !== -1) return st.lettingBy;
    return this.standsAside(st);
  }

  /**
   * A train standing in a refuge of its line (`refugesOf`: a spare siding or platform, none of its stops) waiting for
   * another train: the one it lets by, for its card (or −1). Sections' own step-aside (`lettingBy`) isn't kept in a
   * save, so a game loaded with a train standing aside said only "Waiting for the … train" (a user's map, 2026-11-16:
   * a train in a ring's spare dead end, "unclear why"). Only for the card: what the train does is sections' own.
   */
  private standsAside(st: TrainState): number {
    const w = st.wait;
    if (st.slot < 0 || !w || (w.kind !== "slot" && w.kind !== "section") || w.engine < 0 || w.engine === st.engine) return -1;
    const lineId = this.host.lineOf(st.engine);
    const train = this.sim.findCar(st.engine)?.train;
    if (lineId < 0 || !train || train.speed >= 1) return -1;
    if (!this.room.refugesOf(lineId, st.topo, trainLength(train)).includes(st.slot)) return -1;
    if (st.topo.slots[st.slot].pieces.has(this.host.target(st.engine))) return -1;
    return w.engine;
  }

    waitOf(engine: number): BlockWait | null {
    if (!this.enabled) return null;
    const w = this.states.get(engine)?.wait ?? null;
    // (Let in since it was held: no longer held for room, though it hasn't asked again yet.)
    return w?.kind === "room" && this.admittedNow(engine) ? null : w;
  }

  /** Has its line room for it now (let in since it was held for room)? */
  admittedNow(engine: number): boolean {
    const lineId = this.host.lineOf(engine);
    return lineId >= 0 && this.line(lineId).admitted.has(engine);
  }

  /**
   * How many other trains have held this one in its present wait and gone on since (the card: "Waiting for the line to
   * Teasel End: 3 trains have gone first"; Wren's map, 2026-11-18, its card named each in turn). 0: none, or not waiting.
   */
  goneFirst(engine: number): number {
    const st = this.states.get(engine);
    return st?.wait ? (st.passedBy?.size ?? 0) : 0;
  }

  /** Where a train's front is (a slot id, or −1 in a section) and its move, for tests. */
  stateOf(engine: number): { slot: number; move: { section: number; dest: number } | null; exit: number; beyond: number } | null {
    const st = this.states.get(engine);
    return st ? { slot: st.slot, move: st.move ? { section: st.move.sections[0], dest: st.move.dest } : null, exit: st.exitPiece, beyond: Math.round(st.beyond) } : null;
  }

  /** A line's trains, topology, loops and the trains it takes (looked at once a tick). */
  private line(lineId: number): LineInfo {
    if (this.lineTick !== this.sim.ticks) {
      this.lineTick = this.sim.ticks;
      this.lineInfo.clear();
    }
    let info = this.lineInfo.get(lineId);
    if (info) return info;
    const engines = this.host.live(lineId);
    // (Just come onto it, in the order of their ids when several come at once: the newest last. The line first looked at,
    // those it had already, as a save keeps them (`restorePlace`), aren't new: the same one stays the newest, and its
    // player isn't told again.)
    const fresh = this.room.seen(lineId, engines);
    let longest = 0;
    for (const e of engines) {
      const t = this.sim.findCar(e)?.train;
      if (t) longest = Math.max(longest, trainLength(t));
      // (Stopped by the player, its levers off, and standing: a move it was granted is let go, and it asks again once
      // it's sent on (`reachOf` isn't asked for a train with no drive). Kept, it held the way it was granted for good: a
      // user's map (2026-11-16), a hopper train stopped in a balloon loop by the quarry with its move to the forest yard
      // granted, and a timber train waited for it ever after, "Stuck: the train parked by the quarry is in the way",
      // though it stood nowhere on its way.)
      const st = t && t.speed < 1 ? this.states.get(e) : undefined;
      if (st?.move && this.host.drive(t!) === 0) {
        this.dropMove(st);
        st.askedAt = -Infinity;
        st.frontKey = -1;
      }
    }
    // (Sharing its network with other lines: one topology for them all (for the longest train of any), and their trains
    // work the single track with its own.)
    const net = this.nets.network().get(lineId);
    const topo = net ? net.topo : topologyOf(this.layout, longest);
    // (A line of one train with only signals' waiting points on its ways, sharing a network with a line managed here: it
    // takes its turns with theirs (`turns`). Else it was a train not on their line, never asked to wait, and one of
    // theirs whose way it kept crossing waited for good: 2026-11-06, a mill's hopper shuttle and a towns line.)
    // (Each line's trains and loops looked up once in this call, not again for every peer's `turns`: `keptLoops`.)
    this.room.forgetKept();
    const turns = (l: number) => !!net && this.room.liveNow(l).length === 1 && net.lines.some((x) => x !== l && this.room.loopsNow(x, topo) >= 0);
    const loops = engines.length >= 2 || net || (this.shared && engines.length === 1 && this.sim.trainCount > 1) ? this.room.loopsNow(lineId, topo, turns(lineId)) : -1;
    const peers: number[] = [];
    if (net && loops >= 0) for (const l of net.lines) if (l !== lineId && this.room.loopsNow(l, topo, turns(l)) >= 0) peers.push(...this.room.liveNow(l));
    this.room.forgetKept();
    // (Trains on no line with their levers on, on the network's slots and sections: they work its single track too.)
    // (And those about to come onto them, short of the points: `comesInto`.)
    const loose: number[] = [];
    const looseTrains: Train[] = [];
    if (this.shared && loops >= 0 && this.sim.trainCount > engines.length + peers.length) {
      const regions = this.room.regionsOn(lineId, net);
      for (const t of this.sim.trains()) {
        // (An engine, none of its engines on a line, and driven: the cheap looks first, in one pass over its cars.)
        if (t.derailed) continue;
        let engine = false;
        let onLine = false;
        for (const c of t.cars) {
          if (c.kind !== "engine") continue;
          engine = true;
          if (this.host.lineOf(c.id) >= 0) {
            onLine = true;
            break;
          }
        }
        if (!engine || onLine || this.host.drive(t) === 0) continue;
        if (!t.bogies.some((b) => regions.has(regionOf(topo, b.pieceId) ?? NaN)) && !this.comesInto(t, topo, regions)) continue;
        loose.push(engineOf(t));
        looseTrains.push(t);
      }
    }
    const managed = loops >= 0 && (engines.length >= 2 || peers.length > 0 || loose.length > 0);
    let admitted: Set<number> = new Set();
    let blocked: ReadonlySet<number> = EMPTY;
    let more = 0;
    let spareCut = false;
    let parked = false;
    let other = false;
    let oneWay = false;
    if (managed) {
      // (The room rule (room.ts): which trains it has room for, and what holds the rest.)
      this.room.admit(lineId, engines, peers, loose, looseTrains, topo, loops, longest, fresh);
      const v = this.room.verdict;
      admitted = v.admitted;
      blocked = v.blocked;
      more = v.more;
      spareCut = v.spareCut;
      parked = v.parked;
      other = v.other;
      oneWay = v.oneWay;
      // Trains gone from the line give up what they held.
      for (const [e, st] of this.states) if (this.host.lineOf(e) === lineId && !engines.includes(e)) this.forget(st.engine);
    }
    const users = peers.length + loose.length > 0 ? [...engines, ...peers, ...loose] : engines;
    const userTrains = new Set<number>();
    for (const e of users) {
      const t = this.sim.findCar(e)?.train;
      if (t) userTrains.add(t.id);
    }
    info = { engines, users, loose, topo, loops, admitted, managed, blocked, more, oneWay, userTrains, spareCut, parked, other };
    this.lineInfo.set(lineId, info);
    if (managed) {
      this.managedTick = this.sim.ticks;
      if (this.sim.ticks % 3 === 0) this.cutMoves(info);
    }
    return info;
  }

  /** Does its line have room for `u`, one of the line's users (its own train, or one of a line sharing its network)? */
  private hasRoom(info: LineInfo, u: number): boolean {
    if (info.engines.includes(u)) return info.admitted.has(u);
    const lineId = this.host.lineOf(u);
    if (lineId < 0) return true;
    const other = this.line(lineId);
    return !other.managed || other.admitted.has(u);
  }

  /**
   * The trains not working `info`'s track (not one of its `users`): on no line off its network, another line's that
   * isn't a peer, parked. Each holds track in the table like any other: under its cars, and, running, its own way ahead
   * (`ownWay`, routing redesign §3.10). Before step 9 sections kept them as a list a line (`foreign`) and guessed where
   * a running one would go next, any way at the points (`zoneOf`).
   */
  private othersOf(info: LineInfo): Train[] {
    const out: Train[] = [];
    if (this.sim.trainCount <= info.userTrains.size) return out;
    for (const t of this.sim.trains()) if (!t.derailed && !info.userTrains.has(t.id)) out.push(t);
    return out;
  }

  /**
   * A train not working `info`'s track (`othersOf`; not `own`) holding a piece `on` takes, in the table: under its cars
   * (`kind` "under"), booked ahead (its own way: "ahead"), or either; `standing` or `moving` only, if asked. Its engine
   * (or first car); −1: none.
   */
  private otherOn(info: LineInfo, on: (pieceId: number) => boolean, opts: { own?: Train; kind?: HoldKind; standing?: boolean; moving?: boolean } = {}): number {
    if (this.sim.trainCount <= info.userTrains.size) return -1;
    const table = this.books.now();
    for (const t of this.sim.trains()) {
      if (t.derailed || t === opts.own || info.userTrains.has(t.id)) continue;
      if ((opts.standing && t.speed >= 1) || (opts.moving && t.speed < 1)) continue;
      for (const p of table.piecesOf(t.id)) {
        if (!on(p)) continue;
        if (opts.kind && !table.holdsOn(p).some((h) => h.key === t.id && h.kind === opts.kind)) continue;
        return engineOf(t);
      }
    }
    return -1;
  }

  /**
   * A train put down (or come to stand) on the way ahead of a move, or in the slot it's going to: the move is given up,
   * and it asks again (it stops, and waits as for any train in its way). Only standing trains count, and
   * held ones (they stop where they are): a granted way has no other train of the line with room moving on it, and one
   * not on the line moving is waited for elsewhere.
   */
  /**
   * A move given up for a train standing on its way ahead (a line-mate it was let follow that has stopped, one the line
   * has no room for, one put down there, a train on no line): it asks again (§6 F11). Since step 5 nothing else takes
   * a booking back: the zones guessed for trains not on the line (their running into a move's way) no longer cut it,
   * the booking keeps it. Checked every 3 ticks.
   */
  private cutMoves(info: LineInfo): void {
    let any = false;
    const movers = info.loose.length > 0 ? [...info.admitted, ...info.loose] : info.admitted;
    for (const e of movers) if (this.states.get(e)?.move) any = true;
    if (!any) return;
    const standing: Train[] = [];
    // (One of its own with no room counts moving or not: it's held, and stops where it is.)
    for (const e of info.users) {
      const t = this.sim.findCar(e)?.train;
      if (t && (t.speed < 1 || !this.hasRoom(info, e))) standing.push(t);
    }
    for (const t of this.othersOf(info)) if (t.speed < 1) standing.push(t);
    if (standing.length === 0) return;
    for (const e of movers) {
      const st = this.states.get(e);
      const m = st?.move;
      if (!st || !m) continue;
      const own = this.sim.findCar(e)?.train;
      if (!own) continue;
      const mine = new Set(own.bogies.map((b) => b.pieceId));
      // (From its front on.)
      let from = 0;
      for (let k = m.steps.length - 1; k >= 0; k--)
        if (mine.has(m.steps[k].pieceId)) {
          from = k;
          break;
        }
      const ahead = new Set<number>();
      for (let k = from; k < m.steps.length; k++) if (!mine.has(m.steps[k].pieceId)) ahead.add(m.steps[k].pieceId);
      if (m.dest >= 0) for (const p of st.topo.slots[m.dest]?.pieces ?? []) if (!mine.has(p)) ahead.add(p);
      if (ahead.size === 0) continue;
      if (!standing.some((t) => t !== own && t.bogies.some((b) => ahead.has(b.pieceId)))) continue;
      this.dropMove(st);
      st.askedAt = -Infinity;
      st.frontKey = -1;
      this.cut++;
    }
  }

  /** Forget engines no longer routed (the economy prunes). */
  prune(engines: ReadonlySet<number>): void {
    for (const e of [...this.states.keys()]) if (!engines.has(e)) this.forget(e);
    // (A wait on a train taken off the track (put away, say) is over: it asks again at once.)
    for (const st of this.states.values())
      if (st.wait && "engine" in st.wait && st.wait.engine >= 0 && !this.sim.findCar(st.wait.engine)) {
        st.wait = null;
        st.waitSince = -1;
        st.askedAt = -Infinity;
      }
    for (const e of [...this.room.joinedAt.keys()]) if (!engines.has(e)) this.room.joinedAt.delete(e);
  }

  /** Does a train this engine's line has no room for stand on this piece, or at the line end it's at? */
  private heldAt(engine: number, pieceId: number): boolean {
    const lineId = this.host.lineOf(engine);
    if (lineId < 0 || pieceId < 0) return false;
    const info = this.line(lineId);
    if (!info.managed || !info.admitted.has(engine)) return false;
    for (const e of info.engines) {
      if (info.admitted.has(e)) continue;
      const t = this.sim.findCar(e)?.train;
      if (!t) continue;
      for (const b of t.bogies) {
        if (b.pieceId === pieceId) return true;
        const sl = info.topo.slotOf.get(b.pieceId);
        if (sl !== undefined && info.topo.slots[sl].kind === "end" && info.topo.slots[sl].pieces.has(pieceId)) return true;
      }
    }
    return false;
  }

  /** Is this engine one its line has no room for (held where it stands)? */
  heldForRoom(engine: number): boolean {
    const lineId = this.host.lineOf(engine);
    if (lineId < 0) return false;
    const info = this.line(lineId);
    return info.managed && info.engines.includes(engine) && !info.admitted.has(engine);
  }

}

const EMPTY: ReadonlySet<number> = new Set();

const sectionPiecesOf = new WeakMap<Topology, Map<number, Set<number>>>();
/** The pieces of section `s` of a topology (cached per topology). */
function sectionPieces(topo: Topology, s: number): ReadonlySet<number> {
  let m = sectionPiecesOf.get(topo);
  if (!m) {
    m = new Map();
    for (const [p, x] of topo.sectionOf) {
      let set = m.get(x);
      if (!set) m.set(x, (set = new Set()));
      set.add(p);
    }
    sectionPiecesOf.set(topo, m);
  }
  return m.get(s) ?? new Set();
}
