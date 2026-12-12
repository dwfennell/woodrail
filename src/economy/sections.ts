import { connectorRef, getPieceDef, indexOfRef, offersChoice, pathLength, pathLengthOf, pieceOfRef, pointsWayFrom, type Layout } from "../track";
import { ADV_OK, advanceCursor, CAR_SPECS, COUPLER_GAP, createAdvance, flipCursor, SIM_HZ, stopDistance, trainOn, type Cursor, type Sim, type Train } from "../sim";
import { againstOneWay, next, SEARCH, walkOn, waysFrom } from "../routing/graph";
import { plan, planWay, type KeepTest, type Lap } from "../routing/plan";
import { stubRule, type StubRule } from "../routing/stubs";
import type { AvoidTest } from "../routing/router";
import { deadEndsOf, mouthWay } from "../routing/dead-ends";
import { engineOf, trainLength } from "../sim/train-cars";
import { bookingsOf, type Booked, type HoldKind, type TrackBookings } from "../routing/bookings";
import { holdsOf, type HoldTable } from "../routing/holds";
import { elemsByLength, type OracleSearch } from "../routing/oracle";
import { planOf, runFromAt, stateOf, swapSearch, type PlannedMove, type PlanTrain, type SwapPlan } from "../routing/swap-planner";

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
 */

/** A dead end that branches takes one train per line end, not one in all (routing redesign §4.6): on (PER_END=0: off). */
const PER_END = ((globalThis as { process?: { env: Record<string, string | undefined> } }).process?.env ?? {}).PER_END !== "0";

/** A way into a dead end (`Sections.regionWay`): its pieces there, the line end's slot, its choices at points, and
 * whether it runs against a one-way signal. */
interface RegionWay {
  pieces: ReadonlySet<number>;
  end: number;
  choices: ReadonlyMap<number, number>;
  against: boolean;
}

/** How far ahead (mm) a train in a section looks for points to stand short of (`edgeAhead`). */
const EDGE_LOOK = 600;
/** A waiting train stands this far (mm) short of the end of its slot. */
/** Sections ask the dispatcher's grant for a train it holds, not their own move for it (`dispatchedWay`): on (DISP_SECTIONS=0: off). */
export const DISP_SECTIONS = { on: ((globalThis as { process?: { env: Record<string, string | undefined> } }).process?.env ?? {}).DISP_SECTIONS !== "0" };

/**
 * What `line` works out of the track and the trains' places, kept by what it's worked out from (the regions a line's
 * network runs through, whether its trains go round one way (`oneWayRound`)), not
 * worked out afresh per line per tick. `on` off: every one worked out afresh (for comparisons). `verify`: each kept one
 * is worked out afresh too, and a difference throws (src/economy/sections-memo.test.ts).
 */
export const SECTIONS_MEMO = { on: true, verify: false, hits: { regions: 0, oneWay: 0, lap: 0, circuit: 0, loops: 0, live: 0, pair: 0, cover: 0, leave: 0 } };

/** How far short of a slot's end a train stands, and how much shorter than a road it must be: the sim's (§R F2, one each). */
export { ROAD_MARGIN, STAND_SHORT } from "../sim";
import { ROAD_MARGIN, STAND_SHORT } from "../sim";
/** A train asks for its move this far (mm) before it would start to brake for the slot's end. */
const ASK_LOOK = 24;
/** A train waiting this long (s) at its slot's end keeps what it waits for from later askers (`firstCome`). */
export const FIRST_COME_S = 10;
/** A single track this many sections long or more, shared by lines, is named on a waiting train's card (`singleTrack`). */
const SINGLE_TRACK_SECTIONS = 2;
/** How long (sim ticks, 2 s) `convoy` keeps a probe's "no slot that way" for the same train, signal, stop and points. */
const PROBE_KEEP = 240;
/** How often (sim ticks) a waiting train asks again. */
export const CHECK_TICKS = 12;
/** How far ahead (pieces) a hand-run train coming onto a line's track works its single track from (`comesInto`). */
const COMES_INTO = 3;
/** No slots (a line with no refuges). */
const NO_SLOTS: readonly number[] = [];
/** Every switch as it lies: the one way a train with no route runs through it. */
const LIES = () => true;
/** How long (s) a line's train waits for a line-mate going its way before a signal is suggested (signals spec §7). */
export const FOLLOW_HINT_S = 20;

/**
 * A slot (see the header): a loop road, a line end, or a signal's waiting point (signals spec §3.2): the plain track in
 * front of a signal the player placed, back to the next signal or points (`signalSlots`). Trains going a signal's way
 * stop there (`ways`: its `out` end is the far side of the signal's joint), if they fit; a pair of signals makes it a
 * waiting point both ways. Trains going against every signal of it, or too long for it, run through it with what's
 * either side as one move (`Way.through`).
 */
export interface Slot {
  id: number;
  kind: "road" | "end" | "signal";
  /** For a road: its loop (index in `Topology.loops`) and which road; −1 for a line end. */
  loop: number;
  road: number;
  pieces: ReadonlySet<number>;
  length: number;
  /** A waiting point's: the signal's joint end (`Signal.at`), the end past it (a connector ref), and its back end, the
   * end of its last piece trains going its way come in by. −1 for other slots. */
  mark?: number;
  out?: number;
  back?: number;
  /** A waiting point's ways in, one per mark it waits trains for (the first is `mark`/`out`/`back`). */
  ways?: SignalWay[];
}

export interface Loop {
  a: number;
  b: number;
  roads: [number, number];
  /**
   * The roads (slot ids) a train coming in at `a`, and at `b`, may be sent onto to pass. A pinned switch sends every
   * train coming at it from its stem one way; trains coming in at the other end then keep to the other road, else the
   * two would meet on the one road with no way round (see `findLoops`).
   */
  into: [number[], number[]];
}

export interface Topology {
  slots: Slot[];
  loops: Loop[];
  slotOf: ReadonlyMap<number, number>;
  sectionOf: ReadonlyMap<number, number>;
  sections: number;
  /** Loops pinned so every train takes the same road (no passing place, see `findLoops`): their pieces. */
  pinnedLoops: { a: number; b: number; pieces: number[] }[];
}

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
  /** With the dispatcher on: is that road free of routed trains' track for train `trainId`'s length (the router's `clearOfRouted`)? */
  clearOfRouted?(pieceId: number, exit: number, trainId: number): boolean;
}

/** One step of a move's way: a piece, the path along it, and the end it comes in by. */
interface Step {
  pieceId: number;
  path: number;
  entry: number;
}

interface Move {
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

/**
 * A way's `dest` when it ends at a dead end: short of a train its line has no room for (or a loop both of whose roads
 * such trains hold). Never granted: the train waits where it is for the held one (`deadEndWait`), and its stops beyond
 * (`Way.deadEnd`) can't be reached while the line is full (`unreachable`).
 */
const DEAD_END = -2;
/** `sectionUser` with a way known counts only what another train holds on that way (SECTION_ALONG=1, measuring only; off: anywhere in the section, as before step 5). */
const SECTION_ALONG = ((globalThis as { process?: { env: Record<string, string | undefined> } }).process?.env ?? {}).SECTION_ALONG === "1";
/** How far on (pieces) a train whose front is off another's way is followed, to see if it comes onto it head on (`sameWayAhead`). */
const FOLLOW_LOOK = 48;
/** `sameWayAhead` takes a train with an axle on the way going against it as in the way, not ahead: on (TAIL_AGAINST=0: off). */
/** How recent (s) a line-end turn is for `TAIL_AGAINST`: its wait in the road it turned in, and a little more. */
const TURNED_S = 60;
export const TAIL_AGAINST = ((globalThis as { process?: { env: Record<string, string | undefined> } }).process?.env ?? {}).TAIL_AGAINST !== "0";
/** The room (mm) a train following another into a slot leaves (the sim's `FOLLOW_GAP`, and some to stop in). */
const FOLLOW_ROOM = 150;
/** Waiting points on a train's way looked at by `feasible`, and its rounds of moving up. */
const FEASIBLE_ON = 4;
const FEASIBLE_STATES = 500;
/** Answers `feasible` keeps for a track, at most (then begun again). */
const FEASIBLE_KEEP = 512;
/** How long (ticks) all a line's trains stand held for one another before the swap planner looks (`swapReach`). */
const SWAP_AFTER = 3 * SIM_HZ;
/** After a search that found no plan, how long (ticks) before the next (the track unchanged). */
/** How long past `SWAP_AFTER` (ticks) Stalls hold off for a line the planner could take but hasn't started on (`swapHolds`). */
const SWAP_GRACE = SIM_HZ;
const SWAP_RETRY = 30 * SIM_HZ;
/** How long (ticks) a plan may hold a line with none of its trains coming to a stop before it's given up (`swapReach`). */
const SWAP_STUCK = 180 * SIM_HZ;
/** States the swap planner's search expands a tick (`swapReach`): under 2.5 ms here at worst, about 0.7 on average. */
const SWAP_SLICE = 20;
/** How often (ticks) a planned line looks for its next moves. */
const SWAP_LOOK = SIM_HZ / 4;
/** A planned move's way (`swapWay`): its pieces and their lengths from the train's front, its aim and follow test. */
interface SwapWay {
  pieces: number[];
  lengths: number[];
  aim: number;
  follow: AvoidTest;
}
/** `began`: the tick the move was given (a turn is done once the train has turned since). */
type SwapMove = PlannedMove & { engine: number; way: SwapWay | null; began: number; touches: Set<number> };
/** A line the swap planner has (`swapReach`). */
interface SwapState {
  plan: SwapPlan;
  engines: number[];
  revision: number;
  at: number;
  moves: SwapMove[];
  targets: number[];
  served: number[];
}
/** How far (mm) short of its slot's end a train stands with another standing just past it: that one's cars overhang its axles. */
const OVERHANG_ROOM = 60;
/** How far (mm) short of the buffer a train at a line end stands for a line-mate to turn behind it (`convoyHold`): well
 * inside the sim's reach for that (`END_BEHIND_SLACK`, 120). */
const CONVOY_NEAR = 30;
/** How long (ticks) a line-mate's turn behind a train at a line end keeps that train standing (`convoyHold`): the turn's own length and some. */
const TURN_HOLD_TICKS = 4 * 120;

/** `Sections.circling`'s walk: whether it circles, and the piece ends (piece × 8 + end) it comes in by and goes out by. */
interface Circuit {
  yes: boolean;
  ins: ReadonlySet<number>;
  outs: ReadonlySet<number>;
}
const NOT_CIRCLING: Circuit = { yes: false, ins: new Set(), outs: new Set() };
/** A train with its lever off: it covers nothing (`Sections.coverOf`). */
const EMPTY_COVER: Circuit = { yes: true, ins: new Set(), outs: new Set() };

/** Rule 3's cover of these walks (`Sections.coverOfNet`): piece → a bit for each end trains come onto it by. */
function coverMap(cs: readonly Circuit[]): Map<number, number> {
  const out = new Map<number, number>();
  for (const c of cs) for (const x of c.ins) out.set(x >> 3, (out.get(x >> 3) ?? 0) | (1 << (x & 7)));
  return out;
}

/** Rule 3 into a loop road or waiting point a train ahead stands in (`followsIn`): on (FOLLOW_IN=0: off). */
const FOLLOW_IN = ((globalThis as { process?: { env: Record<string, string | undefined> } }).process?.env ?? {}).FOLLOW_IN !== "0";

/** A held train with points under it steps on clear of them where it can (§6 F5, §4.6): on (CLEAR_POINTS=0: off). */
const CLEAR_POINTS = ((globalThis as { process?: { env: Record<string, string | undefined> } }).process?.env ?? {}).CLEAR_POINTS !== "0";

/** Rule 3 declared: a line whose trains run only one-way track needs no passing loops (§4.6): on (ROOM3=0: off). */
const ROOM3 = ((globalThis as { process?: { env: Record<string, string | undefined> } }).process?.env ?? {}).ROOM3 !== "0";

/**
 * Rule 3 declared from routes and the points (routing redesign §4.6): trains follow on one-way track. Off unless RULE3=1:
 * on the jams (24 maps × 3 seeds, dispatcher off) it cost 106 stops (rowan-2 −75, user-2026-11-21 −20, dandelion −18;
 * jams 367 → 376), against 7835 without it; the coordinator's call (report 2026-12-10, step 6).
 */
const RULE3 = ((globalThis as { process?: { env: Record<string, string | undefined> } }).process?.env ?? {}).RULE3 === "1";

/** `Sections.oneWayPair`, worked out: does neither circuit come in by an end the other goes out by (bar dead ends)? */
function oneWayPairOf(a: Circuit, b: Circuit, ends: ReturnType<typeof deadEndsOf>): boolean {
  // (Not in a dead end, nor at its mouth: one train at a time goes in and out there (`circuitFrom`).)
  const single = (x: number) => ends.regionOf.has(x >> 3) || ends.intoAt.has(x);
  for (const x of a.ins) if (b.outs.has(x) && !single(x)) return false;
  for (const x of b.ins) if (a.outs.has(x) && !single(x)) return false;
  return true;
}
const NO_AIMS: readonly number[] = [];

/** A way through a section (`Sections.wayOn`): its steps, the slot it ends at (or −1: full; `DEAD_END`), and why not. */
interface Way {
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

interface TrainState {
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

// --- Topology ---------------------------------------------------------------------------------------------------

const NONE_PINNED = () => false;
const MAX_ROAD = 40;

const lengthOfPath = pathLengthOf;

function roadTo(layout: Layout, pieceId: number, exit: number): { switchId: number; entry: number; pieces: number[]; length: number } | null {
  const pieces: number[] = [];
  let length = 0;
  let at = next(layout, pieceId, exit);
  for (let k = 0; at && k < MAX_ROAD; k++) {
    if (at.pieceId === pieceId) return null;
    const piece = layout.getPiece(at.pieceId);
    if (!piece) return null;
    const def = getPieceDef(piece.type, piece.flipped);
    if (def.isSwitch) return { switchId: at.pieceId, entry: at.entry, pieces, length };
    const ways = waysFrom(layout, at.pieceId, at.entry, NONE_PINNED);
    if (ways.length !== 1) return null;
    pieces.push(at.pieceId);
    length += pathLength(def.paths[ways[0].path].geom);
    at = next(layout, at.pieceId, ways[0].exit);
  }
  return null;
}

/**
 * Passing loops a train of `minRoad` mm fits in: both roads long enough, and trains coming at it from each end able
 * to take different roads. A pinned switch sends a train coming at it from its stem onto the one road it's set to:
 * both switches pinned to the same road, every train runs through by that one road (no passing: listed in `pinned`
 * instead); pinned to opposite roads, it's a one-way loop, each way its own road, and passes as well as any. One
 * pinned, the other free: trains in at the free end keep to the other road (`into`), so it's one-way too.
 */
function findLoops(layout: Layout, minRoad: number, pinned: { a: number; b: number; pieces: number[] }[] = []): { a: number; b: number; roads: [number[], number[]]; lengths: [number, number]; into: [number[], number[]] }[] {
  const out: { a: number; b: number; roads: [number[], number[]]; lengths: [number, number]; into: [number[], number[]] }[] = [];
  const seen = new Set<string>();
  const used = new Set<number>();
  for (const id of layout.pieceIds()) {
    const piece = layout.getPiece(id)!;
    const def = getPieceDef(piece.type, piece.flipped);
    if (!def.isSwitch) continue;
    for (let stem = 0; stem < def.connectors.length; stem++) {
      const ways = waysFrom(layout, id, stem, NONE_PINNED);
      for (let i = 0; i < ways.length; i++)
        for (let j = i + 1; j < ways.length; j++) {
          const r1 = roadTo(layout, id, ways[i].exit);
          const r2 = roadTo(layout, id, ways[j].exit);
          if (!r1 || !r2 || r1.switchId !== r2.switchId || r1.switchId === id || r1.entry === r2.entry) continue;
          const w1 = waysFrom(layout, r1.switchId, r1.entry, NONE_PINNED);
          const w2 = waysFrom(layout, r2.switchId, r2.entry, NONE_PINNED);
          if (!w1.some((x) => w2.some((y) => y.exit === x.exit))) continue;
          const key = `${Math.min(id, r1.switchId)}:${Math.max(id, r1.switchId)}`;
          if (seen.has(key)) continue;
          seen.add(key);
          if (r1.pieces.length === 0 || r2.pieces.length === 0 || r1.length < minRoad || r2.length < minRoad) continue;
          // (Which roads a train coming in at each end can take: a pinned switch, only the one it's set to.)
          const intoA = new Set<number>([0, 1]);
          if (layout.isPinned(id)) {
            const set = waysFrom(layout, id, stem)[0];
            intoA.clear();
            if (set?.exit === ways[i].exit) intoA.add(0);
            if (set?.exit === ways[j].exit) intoA.add(1);
          }
          const intoB = new Set<number>([0, 1]);
          const stemB = w1.find((x) => w2.some((y) => y.exit === x.exit))!.exit;
          if (layout.isPinned(r1.switchId)) {
            const set = waysFrom(layout, r1.switchId, stemB)[0];
            intoB.clear();
            if (set?.exit === r1.entry) intoB.add(0);
            if (set?.exit === r2.entry) intoB.add(1);
          }
          // (One end pinned, the other free: trains in at the free end keep to the road the pinned end doesn't send
          // its trains onto. Trailing through a pinned switch is fine (a train from the far road runs through it, as
          // through any switch, whichever way it's set): only the road a train is sent onto matters.)
          if (intoA.size === 1 && intoB.size === 2) intoB.delete([...intoA][0]);
          if (intoB.size === 1 && intoA.size === 2) intoA.delete([...intoB][0]);
          if (![...intoA].some((x) => [...intoB].some((y) => y !== x))) {
            pinned.push({ a: id, b: r1.switchId, pieces: [id, r1.switchId, ...r1.pieces, ...r2.pieces] });
            continue;
          }
          if ([...r1.pieces, ...r2.pieces].some((p) => used.has(p))) continue;
          for (const p of [...r1.pieces, ...r2.pieces]) used.add(p);
          out.push({ a: id, b: r1.switchId, roads: [r1.pieces, r2.pieces], lengths: [r1.length, r2.length], into: [[...intoA], [...intoB]] });
        }
    }
  }
  return out;
}

/** Does a piece offer a choice of way (a switch, a deck, a lift: `track/points.ts` `offersChoice`)? */
function branches(layout: Layout, pieceId: number): boolean {
  const p = layout.getPiece(pieceId);
  return !!p && offersChoice(getPieceDef(p.type, p.flipped));
}

/** Is a piece a stop (a depot or a station)? */
function isStopPiece(layout: Layout, pieceId: number): boolean {
  const t = layout.getPiece(pieceId)?.type ?? "";
  // (A town's station upgraded in place is a big station's kit: still a stop.)
  return t.startsWith("depot") || t.startsWith("station") || t === "kit-two-platform-station" || t === "kit-grand-terminus" || t.startsWith("kit-grand-central-");
}

function buildTopology(layout: Layout, minRoad: number): Topology {
  const slots: Slot[] = [];
  const loops: Loop[] = [];
  const slotOf = new Map<number, number>();
  const pinnedLoops: { a: number; b: number; pieces: number[] }[] = [];
  for (const l of findLoops(layout, minRoad, pinnedLoops)) {
    const roads: number[] = [];
    l.roads.forEach((pieces, road) => {
      const id = slots.length;
      slots.push({ id, kind: "road", loop: loops.length, road, pieces: new Set(pieces), length: l.lengths[road] });
      for (const p of pieces) slotOf.set(p, id);
      roads.push(id);
    });
    loops.push({ a: l.a, b: l.b, roads: [roads[0], roads[1]], into: [l.into[0].map((r) => roads[r]), l.into[1].map((r) => roads[r])] });
  }
  // Line ends: from each end (a buffer, or an end joined to nothing) back to the first piece with a choice of way.
  for (const id of layout.pieceIds()) {
    if (slotOf.has(id) || branches(layout, id)) continue;
    const piece = layout.getPiece(id)!;
    const def = getPieceDef(piece.type, piece.flipped);
    for (let c = 0; c < def.connectors.length; c++) {
      const buffer = def.paths.some((pa) => pa.to === null && pa.from === c);
      if (!buffer && next(layout, id, c) !== null) continue;
      // Walk in from this end: through this piece to its other end (a buffer: out by the end its path starts at).
      const stretch: number[] = [id];
      const pa0 = def.paths.find((x) => x.from === c || x.to === c);
      let exit0 = -1;
      if (pa0) exit0 = buffer ? c : pa0.from === c ? (pa0.to ?? -1) : pa0.from;
      let at: { pieceId: number; entry: number } | null = next(layout, id, exit0);
      let walledOff = false;
      for (let k = 0; at && k < SEARCH; k++) {
        // (Into the other end's slot of a line with no switch: that's no wall.)
        const there = slotOf.get(at.pieceId);
        if (there !== undefined && slots[there].kind === "end") break;
        if (there !== undefined || branches(layout, at.pieceId) || stretch.includes(at.pieceId)) {
          walledOff = true;
          break;
        }
        stretch.push(at.pieceId);
        const p = layout.getPiece(at.pieceId)!;
        const d = getPieceDef(p.type, p.flipped);
        // (On through the piece: the path from the end it's entered by.)
        const pa = d.paths.find((x) => x.from === at!.entry || x.to === at!.entry);
        const exit = !pa ? -1 : pa.from === at.entry ? (pa.to ?? -1) : pa.from;
        at = next(layout, at.pieceId, exit);
      }
      let pieces = stretch;
      if (!walledOff) {
        // No switch between the two ends (a plain line): this end up to and including its first stop.
        const k = stretch.findIndex((p) => isStopPiece(layout, p));
        pieces = stretch.slice(0, (k === -1 ? 0 : k) + 1);
        // (Too short a line to have two ends apart: no slot.)
        if (pieces.length >= stretch.length) continue;
      }
      if (pieces.length === 0 || pieces.some((p) => slotOf.has(p))) continue;
      const sid = slots.length;
      let length = 0;
      for (const p of pieces) length += lengthOfPath(layout, p, 0);
      slots.push({ id: sid, kind: "end", loop: -1, road: -1, pieces: new Set(pieces), length });
      for (const p of pieces) slotOf.set(p, sid);
    }
  }
  // Signals' waiting points: the plain track between signals (and between a signal and points).
  if (layout.signalCount > 0) signalSlots(layout, slots, slotOf);
  // Sections: the rest, in connected stretches.
  const sectionOf = new Map<number, number>();
  let sections = 0;
  for (const id of layout.pieceIds()) {
    if (slotOf.has(id) || sectionOf.has(id)) continue;
    const s = sections++;
    const stack = [id];
    sectionOf.set(id, s);
    while (stack.length > 0) {
      const at = stack.pop()!;
      const p = layout.getPiece(at)!;
      const d = getPieceDef(p.type, p.flipped);
      for (let c = 0; c < d.connectors.length; c++) {
        const n = next(layout, at, c);
        if (!n || slotOf.has(n.pieceId) || sectionOf.has(n.pieceId)) continue;
        sectionOf.set(n.pieceId, s);
        stack.push(n.pieceId);
      }
    }
  }
  return { slots, loops, slotOf, sectionOf, sections, pinnedLoops };
}

/** A piece that bounds a train's wait in a section: points (a choice of way), a turntable, or a crossing. */
function blockEdge(layout: Layout, pieceId: number): boolean {
  if (branches(layout, pieceId)) return true;
  const p = layout.getPiece(pieceId);
  return !!p && getPieceDef(p.type, p.flipped).paths.length > 1;
}

/**
 * Waiting points (the user, 2026-11-09: "they should just claim to the next signal"): each stretch of plain track
 * between two joints that carry signal marks (or a mark and points), none of it in another slot, is one slot. Each
 * mark whose approach it is gives it a way in (`SignalWay`): a mark facing out of its far end for trains going that way,
 * and, with a pair one each way, the other mark at its near end for trains going the other way. So both signals of a
 * pair are waiting points, and a train's move ends at the next signal it comes to going its way. Its whole length is
 * kept (`Slot.length`): a train that doesn't fit, clear of points, runs through it (`wayOn`) as through a section. One
 * shorter than the shortest train (an engine alone) is no slot: the sim still holds trains at its signals.
 */
function signalSlots(layout: Layout, slots: Slot[], slotOf: Map<number, number>): void {
  // (Joint ends that carry a mark, either side of the joint: a waiting point's track ends there.)
  const marked = new Set<number>();
  for (const m of layout.signals()) {
    marked.add(m.at);
    const o = layout.joinedConnector(m.at);
    if (o !== -1) marked.add(o);
  }
  const found = new Map<string, { ways: SignalWay[]; pieces: number[]; length: number }>();
  const taken = new Map<number, string>();
  for (const m of [...layout.signals()].sort((a, b) => a.id - b.id)) {
    const out = layout.joinedConnector(m.at);
    if (out === -1) continue;
    const pieces: number[] = [];
    let length = 0;
    let id = pieceOfRef(m.at);
    let exit = indexOfRef(m.at);
    let back = -1;
    let ended = false;
    for (let k = 0; k < MAX_ROAD; k++) {
      if (slotOf.has(id) || pieces.includes(id) || branches(layout, id)) {
        ended = pieces.length > 0;
        break;
      }
      const p = layout.getPiece(id);
      if (!p) break;
      const def = getPieceDef(p.type, p.flipped);
      const path = def.paths.find((x) => x.to === exit || (x.from === exit && x.to !== null));
      if (!path || path.to === null) break;
      const entry = path.to === exit ? path.from : path.to;
      pieces.push(id);
      length += pathLength(path.geom);
      back = connectorRef(id, entry);
      const n = next(layout, id, entry);
      // (A buffer or an open end behind it: a line end's, not a waiting point.)
      if (!n) break;
      if (marked.has(back)) {
        ended = true;
        break;
      }
      id = n.pieceId;
      exit = n.entry;
      if (k === MAX_ROAD - 1) ended = true;
    }
    if (!ended || length < SIGNAL_MIN_ROAD) continue;
    const key = [...pieces].sort((a, b) => a - b).join(",");
    const hit = found.get(key);
    if (hit) {
      hit.ways.push({ mark: m.at, out, back });
      continue;
    }
    // (Overlapping another's track without being the same stretch: the later one is a block boundary only.)
    if (pieces.some((p) => taken.has(p))) continue;
    for (const p of pieces) taken.set(p, key);
    found.set(key, { ways: [{ mark: m.at, out, back }], pieces, length });
  }
  for (const f of found.values()) {
    const id = slots.length;
    const w = f.ways[0];
    slots.push({ id, kind: "signal", loop: -1, road: -1, pieces: new Set(f.pieces), length: f.length, mark: w.mark, out: w.out, back: w.back, ways: f.ways });
    for (const p of f.pieces) slotOf.set(p, id);
  }
}

/** The shortest track a waiting point can be: an engine alone, clear of points. */
const SIGNAL_MIN_ROAD = CAR_SPECS.engine.length + 2 * STAND_SHORT;

/** A waiting point's way in for trains going one mark's way (`Slot.ways`). */
export interface SignalWay {
  /** The mark's joint end (`Signal.at`). */
  mark: number;
  /** The end past it (a connector ref), where the train goes out. */
  out: number;
  /** The waiting point's other end, where trains going this way come in. */
  back: number;
}

/** The way of a waiting point a train is in, by the end it goes out by (a connector ref); undefined: none. */
export function signalWayOut(slot: Slot, out: number): SignalWay | undefined {
  return slot.ways?.find((w) => w.out === out);
}

/** A key for the signal marks' places (the topology depends on them: waiting points), cached by `signalsVersion`. */
export function marksKey(layout: Layout): string {
  if (layout.signalCount === 0) return "";
  const hit = marksKeys.get(layout);
  if (hit && hit.v === layout.signalsVersion) return hit.key;
  const key = `|s${[...layout.signals()].map((m) => m.at).sort((a, b) => a - b).join(",")}`;
  marksKeys.set(layout, { v: layout.signalsVersion, key });
  return key;
}
const marksKeys = new WeakMap<Layout, { v: number; key: string }>();

const topoCache = new WeakMap<Layout, { key: string; byRoad: Map<number, Topology> }>();

/** The layout's slots and sections for trains of `trainLength` mm (cached per revision, pins and length). */
export function topologyOf(layout: Layout, trainLength: number): Topology {
  // (Pinned switches, and the way each is set, decide which loops pass: part of the key. There are few.)
  let pins = "";
  for (const id of layout.pinnedIds()) pins += `,${id}:${layout.switchState(id)}`;
  const key = `${layout.revision}${pins}${marksKey(layout)}`;
  let hit = topoCache.get(layout);
  if (!hit || hit.key !== key) topoCache.set(layout, (hit = { key, byRoad: new Map() }));
  // (Bucketed, so trains a few mm apart share one.)
  const minRoad = Math.ceil((trainLength + ROAD_MARGIN) / 16) * 16;
  let t = hit.byRoad.get(minRoad);
  if (!t) hit.byRoad.set(minRoad, (t = buildTopology(layout, minRoad)));
  return t;
}

/** A train's length (mm), buffer face to buffer face (`sim/train-cars.ts`; kept here for its importers). */
export { trainLength };

// --- The controller ---------------------------------------------------------------------------------------------

interface LineInfo {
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

/** A train on no line not held far back for a slot the dispatcher's train holds (`recover`): on (LOOSE_PASS=0: off). */
const LOOSE_PASS = ((globalThis as { process?: { env: Record<string, string | undefined> } }).process?.env ?? {}).LOOSE_PASS !== "0";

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
  /** Refuges by topology and line (`refugesOf`). */
  private readonly refugeCache = new WeakMap<Topology, Map<string, { way: ReadonlySet<number>; slots: readonly number[] }>>();
  /** The trains each line has room for (kept: see `line`). */
  private readonly admitted = new Map<number, Set<number>>();
  /** Per line: what `line` last worked out of its room (see there), and for what. */
  /** `line`'s scratch: the trains of the line and its peers (by train id), and its `slow` key. */
  private readonly mineScratch = new Set<number>();
  private readonly slowKey: number[] = [];
  private readonly slow = new Map<number, { key: readonly number[]; topo: Topology; blocked: ReadonlySet<number>; more: number; spareCut: boolean; parked: boolean; other: boolean; oneWay: boolean }>();
  /** When each engine was first seen on its line (for the room rule: the first ones are let run). */
  private readonly firstSeen = new Map<number, number>();
  /**
   * When each engine last came onto its line's track: put down, joined, or back from the hand or the box (a count).
   * The room rule holds the newest: the one the player has just added, and can put away again.
   */
  private readonly joinedAt = new Map<number, number>();
  private joins = 0;
  /** Each line's trains on the track as last seen (to tell which have just come). */
  private readonly seenOn = new Map<number, ReadonlySet<number>>();
  /** Lines whose player has been told, once, that a train put on it has no room (see `onFull`). */
  private readonly toldFull = new Set<number>();
  /**
   * Told once a line, when a train comes onto it with no room for it: how many trains it has room for, how many it
   * has, and how many more loops would run them all.
   */
  onFull: ((lineId: number, room: number, trains: number, more: number) => void) | null = null;
  /** Loops on each line's way, by its stops and the track's revisions. */
  // (`n` is as last asked (`shared` or not: see `loopsOn`); `plain` and `withSignals` are both, worked out together.)
  private readonly loopCount = new Map<number, { stops: readonly number[]; revision: number; topo: Topology; slotCount: number; n: number; plain: number; withSignals: number; set: ReadonlySet<number>; way: ReadonlySet<number>; regions: ReadonlySet<number>; pinnedLoop: boolean }>();
  /** Engines just granted a move: steer them now. */
  readonly steerSoon = new Set<number>();
  /**
   * Safety-net releases: none now. The 30 s net that let one of a mutual wait run on (to meet the other and turn back)
   * went with the turn-backs (routing §16 Q3); such a wait is a stall (stalls.ts). Kept at 0 for reports' columns.
   */
  readonly released = 0;
  /**
   * Trains sections book nothing for that book their own way (`ownWay`: on no line, or a line sections don't manage), by
   * train id: the tick they last did. `sweepBooked` leaves their bookings be while they're kept up.
   */
  private readonly ownBooked = new Map<number, number>();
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

  constructor(
    private readonly layout: Layout,
    private readonly sim: Sim,
    private readonly host: SectionsHost,
  ) {
    this.books = bookingsOf(layout, sim);
    this.holds = holdsOf(sim);
    // (A turn round ends a train's stand here: looked at afresh, its clear-ahead hold gone, as with a new id. What it
    // had booked ahead the way it faced goes back: it asks afresh the other way.)
    sim.onTurnedRound?.((id) => {
      this.books.unbook(id);
      this.ownBooked.delete(id);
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
      const regions = this.loopCount.get(lineId)?.regions;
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
        return this.ownWay(train, true);
      }
      // (Working the line's track, its moves are its booking: it stands short of a train ahead all the same.)
      if (this.ownBooked.delete(train.id)) this.books.unbook(train.id);
      const c = this.ownWay(train, true, false);
      if (c === 0) return 0;
      return Math.min(c, this.reachOf(train, working.engine, working.info));
    }
    const info = this.line(lineId);
    if (!info.managed) {
      this.forget(engine);
      // (Its way booked all the same, so a line's trains see it as a hold; it runs as before (the router's locks).)
      this.ownWay(train, false);
      return Infinity;
    }
    if (this.ownBooked.delete(train.id)) this.books.unbook(train.id);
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
    const planned = this.swapReach(st, info, train, front);
    if (planned !== null) return planned;
    // In a section.
    if (st.slot === -1) {
      if (st.move) return this.bookedReach(st, train, front, net);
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
          const c = this.clearPointsReach(train, net, front);
          if (c > 0) return c;
        }
        return short(room);
      };
      if (now - st.askedAt < CHECK_TICKS && !(near && !st.wait && st.nearAsked !== st.frontKey)) return st.wait ? held() : Infinity;
      st.askedAt = now;
      if (near) st.nearAsked = st.frontKey;
      if (!this.recover(st, info, train, front)) return held();
      // (Nothing in its way now: what it last waited for is over. Kept, it held the train between looks for good (a
      // train on no line going round a ring, its way no slot: `recover` let it go, the old wait stood it still; 2026-11-05).)
      if (st.wait && !st.move) {
        st.wait = null;
        st.waitSince = -1;
      }
      return st.move ? this.bookedReach(st, train, front, net) : Infinity;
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
    if (this.ownsAhead(st)) return this.bookedReach(st, train, front, net);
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
      if (this.ask(st, info)) {
        // (Nothing to ask for on this way: it isn't gated here.)
        if (!st.move) {
          st.beyond = Infinity;
          return Infinity;
        }
        return this.bookedReach(st, train, front, net);
      }
    }
    return room > 0 ? room + STAND_SHORT : 0;
  }

  /**
   * How far (mm) ahead of its nose a train's booking ends, on the move it's granted (routing redesign §3.5: the one
   * cap's reach): from its front's piece (on the booking, or in the slot it sets out from, the booking from that slot's
   * end on) along what it has booked. Its booking's pieces are kept as each one's distance from its end to the
   * booking's (`remOf`), worked out once a booking. Infinity, as before step 7, where it has none or its front isn't on
   * it (the next look sorts it; counted in `unbookedReach`).
   */
  private bookedReach(st: TrainState, train: Train, front: Cursor, net: number): number {
    const list = this.books.bookedOf(train.id);
    if (list.length === 0) {
      this.unbookedReach++;
      return Infinity;
    }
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
    this.unbookedReach++;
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
  /** Granted moves whose train had no booking to measure, or stood off it (`bookedReach`): for tests and reports. */
  unbookedReach = 0;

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
      if (this.followsInto(info, st.slot, st.engine, u)) continue;
      // (Following one standing at a waiting point's far signal in, the user's narrow permissive working (`permits`): up
      // behind it, as the sim keeps the gap.)
      const sl = st.topo.slots[st.slot];
      if (sl.kind === "signal" && this.guardedIn(sl) && this.follows(info, st.engine, u) && this.permits(info, sl, st.engine, u)) continue;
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

  /**
   * F5's step clear of the points (§4.6): for a train held in a section with points or a crossing under it behind its
   * front axle, how far to run on (a reach) for its last car to be off them, if the track that takes is plain, free and
   * booked by nobody else (then booked for it). 0: nothing to clear, or it can't.
   */
  private clearPointsReach(train: Train, net: number, front: Cursor): number {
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

  /** Is train `u` all on `standing`'s pieces and none on way `along`? */
  private offWay(u: number, along: ReadonlyMap<number, number>, standing: ReadonlySet<number>): boolean {
    const t = this.sim.findCar(u)?.train;
    return !!t && t.bogies.every((b) => standing.has(b.pieceId)) && !t.bogies.some((b) => along.has(b.pieceId));
  }

  /** Is train `u` standing with no move, waiting (along a chain of waits) on `engine`? */
  private waitsHere(u: number, engine: number): boolean {
    return this.standing(u) && this.waitsFor(u, engine);
  }

  /** Is train `u` standing, with no move held? */
  private standing(u: number): boolean {
    if (this.states.get(u)?.move) return false;
    const t = this.sim.findCar(u)?.train;
    return !!t && t.speed < 1;
  }

  /** Is `engine`'s train in a dead-end region (so going anywhere, it's coming out)? */
  private comingOut(engine: number): boolean {
    const t = this.sim.findCar(engine)?.train;
    if (!t) return false;
    const ends = deadEndsOf(this.layout);
    return ends.mouths.length > 0 && t.bogies.some((b) => ends.regionOf.has(b.pieceId));
  }

  /** Is train `u` off way `along`, or on it ahead going the same way (`sameWayAhead`)? */
  private clearOrAhead(u: number, along: ReadonlyMap<number, number>): boolean {
    const t = this.sim.findCar(u)?.train;
    if (!t) return true;
    return !t.bogies.some((b) => along.has(b.pieceId)) || this.sameWayAhead(u, along);
  }

  /**
   * The train (by name) in dead-end region `r`, or with a move granted into it, other than `engine`'s; −1: none.
   */
  private inDeadEnd(r: number, engine: number, own: Train | undefined): number {
    const ends = deadEndsOf(this.layout);
    const pieces = ends.mouths[r].pieces;
    for (const t of this.sim.trains()) {
      if (t === own || t.derailed) continue;
      if (t.bogies.some((b) => pieces.has(b.pieceId))) return engineOf(t);
    }
    const now = this.sim.ticks;
    for (const [u, st] of this.states) {
      if (u === engine) continue;
      if (this.claims(st, r, now)) return u;
      if (st.move?.steps.some((x) => pieces.has(x.pieceId))) return u;
    }
    return -1;
  }

  /**
   * Does `st`'s train claim dead-end region `r`: found free on its way in at its last ask, and it hasn't asked again
   * since, nor come onto another piece, nor stopped being sections' (routing redesign step 7: the claim lasts till its
   * next look, not a time (`CLAIM_TICKS` as was): granted, its booking keeps it; refused, its next ask claims it again).
   */
  private claims(st: TrainState, r: number, now: number): boolean {
    if (st.claim !== r) return false;
    if (st.claimAt !== st.askedAt || now - (st.capAt ?? -Infinity) > 2) return false;
    const t = this.sim.findCar(st.engine)?.train;
    return !!t && this.host.drive(t) !== 0;
  }

  /**
   * A train's way into dead-end region `r` from its first piece (`start`), choosing at points by `pick` (or `choose`'s
   * way at those it names): the region's pieces it runs over to the line end it goes to, with that line end's pieces,
   * and the line end's slot (−1: it comes to none).
   */
  private regionWay(topo: Topology, r: number, start: { pieceId: number; entry: number }, pick: (p: { pieceId: number; entry: number }, ways: ReturnType<typeof waysFrom>) => ReturnType<typeof waysFrom>[number], choose: ReadonlyMap<number, number> | null): RegionWay {
    const { layout } = this;
    const ends = deadEndsOf(layout);
    const pieces = new Set<number>();
    const choices = new Map<number, number>();
    let against = false;
    let p: { pieceId: number; entry: number } | null = start;
    for (let k = 0; p && k < SEARCH && ends.regionOf.get(p.pieceId) === r; k++) {
      pieces.add(p.pieceId);
      const sl = topo.slotOf.get(p.pieceId);
      if (sl !== undefined && topo.slots[sl].kind === "end") {
        for (const x of topo.slots[sl].pieces) pieces.add(x);
        return { pieces, end: sl, choices, against };
      }
      const ways = waysFrom(layout, p.pieceId, p.entry);
      if (ways.length === 0) break;
      const c = choose?.get(p.pieceId);
      const w = c !== undefined ? (ways.find((x) => x.path === c) ?? ways[0]) : pick(p, ways);
      if (ways.length > 1) choices.set(p.pieceId, w.path);
      if (w.exit < 0) break;
      if (againstOneWay(layout, p.pieceId, w.exit)) against = true;
      p = next(layout, p.pieceId, w.exit);
    }
    return { pieces, end: -1, choices, against };
  }

  /**
   * Every way into dead-end region `r` from `start` (`regionWay` for each choice at its points; one under the train goes
   * the way it lies), in the order the points' ways are listed.
   */
  private regionWays(topo: Topology, r: number, start: { pieceId: number; entry: number }, under: ReadonlyMap<number, number>): RegionWay[] {
    const { layout } = this;
    const ends = deadEndsOf(layout);
    const out: RegionWay[] = [];
    const todo: Map<number, number>[] = [new Map()];
    for (let n = 0; todo.length > 0 && n < 16; n++) {
      const choose = todo.shift()!;
      // (The first points not yet chosen: each of their ways is another way in.)
      let open = -1;
      let openWays: ReturnType<typeof waysFrom> = [];
      const w = this.regionWay(topo, r, start, (p, ways) => {
        const lies = under.get(p.pieceId);
        if (lies !== undefined) return ways.find((x) => x.path === lies) ?? ways[0];
        if (open === -1) {
          open = p.pieceId;
          openWays = ways;
        }
        return ways[0];
      }, choose);
      if (open === -1 || !ends.regionOf.has(open)) {
        out.push(w);
        continue;
      }
      for (const x of openWays) todo.push(new Map([...choose, [open, x.path]]));
    }
    return out;
  }

  /**
   * The train (by name) on the pieces of a way into dead-end region `r` (`regionWay`), or with a move granted over them,
   * or that claimed a way in over them, other than `engine`'s; −1: none.
   */
  private inRegionWay(r: number, pieces: ReadonlySet<number>, engine: number, own: Train | undefined): number {
    for (const t of this.sim.trains()) {
      if (t === own || t.derailed) continue;
      if (t.bogies.some((b) => pieces.has(b.pieceId))) return engineOf(t);
    }
    const now = this.sim.ticks;
    for (const [u, st] of this.states) {
      if (u === engine) continue;
      if (this.claims(st, r, now) && (!st.claimWay || [...st.claimWay].some((p) => pieces.has(p)))) return u;
      if (st.move?.steps.some((x) => pieces.has(x.pieceId))) return u;
    }
    return -1;
  }

  /**
   * At points just outside a dead end's mouth, come onto from it (coming out): the way `w`, unless a train stands or
   * comes on its road facing this one and another way has none (`mouthWay`; for a routed train, one that still reaches
   * `target`). Elsewhere `w`.
   */
  private outOfDeadEnd(own: Train | undefined, at: { pieceId: number; entry: number }, ways: readonly { option: number; path: number; exit: number }[], w: { option: number; path: number; exit: number }, target: number, lap?: Lap): { option: number; path: number; exit: number } {
    // (Round its line's lap: not out the other way round, though a train faces it on the lap's road (it waits for it).)
    if (lap) return w;
    const reaches = target < 0 ? undefined : (x: { option: number; path: number; exit: number }) => planWay(this.layout, at.pieceId, at.entry, [{ option: 0, path: x.path, exit: x.exit }], target, undefined, undefined, undefined, undefined, this.stubsFor(own)) !== -1;
    const o = mouthWay(this.layout, this.sim, own, at.pieceId, at.entry, ways, w.option, reaches);
    return o === w.option ? w : (ways.find((x) => x.option === o) ?? w);
  }

  /** Along a way's steps from its first (the train's front piece): how far (mm) past it the first points begin. */
  private edgeOn(steps: readonly Step[]): number {
    let d = 0;
    for (let i = 1; i < steps.length; i++) {
      if (blockEdge(this.layout, steps[i].pieceId)) return d;
      d += lengthOfPath(this.layout, steps[i].pieceId, steps[i].path);
    }
    return Infinity;
  }

  /** Is a piece on a move's way (its steps, or the slot it goes to)? */
  private onWay(m: Move, pieceId: number): boolean {
    return m.steps.some((s) => s.pieceId === pieceId);
  }

  /**
   * The way from the piece just past its slot's end (or from its front, in a section) through the section to the
   * next slot, choosing at each switch as steering would (for its stop), and at a loop's facing switch a road with
   * room. Null if it reaches no slot. `dest` −1: the slot ahead is full (`blockedBy` is in it, or on its way there).
   */
  private wayOn(st: TrainState, info: LineInfo, start: { pieceId: number; entry: number }, firstPath = -1, short: ReadonlySet<number> | null = null, depth = 0): Way | null {
    const { layout } = this;
    const topo = info.topo;
    let target = st.aside ? st.aside.piece : this.host.target(st.engine);
    const keep = st.aside ? undefined : this.host.keep?.(st.engine);
    const lap = this.lapFor(st.engine);
    const loose = this.host.lineOf(st.engine) < 0;
    // (Past its stop on the way (a stop in a section is called at inside the move), its way goes on toward the one
    // after, as the router aims it, not as the points lie: 2026-11-06, a train at a mill in a section was taken on into
    // the hopper shuttle's loop beyond it, which it never goes to, and waited there for good. Only where lines share
    // track (`network`), where the road as the points lie is often another line's: on a line's own track, with trains
    // on no line about, the way as they lie let it follow one going round a ring, as before. Making the two agree
    // there too waits for planning a train the way the traffic goes (the town-ring fuzz with a loop: 4 of 29 seeds
    // came to no stop).)
    const aims = loose || st.aside || !this.network().has(this.host.lineOf(st.engine)) ? null : (this.host.lap?.(st.engine) ?? null);
    let aim = aims ? aims.indexOf(target) : -1;
    // (At its stop: on toward the one after. Through a waiting point or a held loop's road too, not only between them:
    // a user's map, 2026-11-16, Rowan's stop in a waiting point too short to wait in, its way on through it still aimed
    // back at that stop, the other side of the points beyond, into the waiting point where Pepper stood wanting
    // Rowan's: each waited for the other for good.)
    // (`inside`: in a waiting point or loop road it runs through. Only for its own way: `convoy`'s probe of the way on
    // past a waiting point, aimed on so, went once round a ring of waiting points to the line end past it, and every
    // train in them was in its way (the user's map 3, 2026-11-16: Conker never let into s45, six trains standing).)
    const passed = (pieceId: number, inside = false): void => {
      if (inside && depth > 0) return;
      if (aims && aim >= 0 && aims.length > 1 && pieceId === target)
        for (let k = 0; k < aims.length && target === pieceId; k++) target = aims[(aim = (aim + 1) % aims.length)];
    };
    const steps: Step[] = [];
    const sections: number[] = [];
    const through: number[] = [];
    // (A switch under the train itself goes the way it lies: steering never throws one under a train.)
    const under = new Map<number, number>();
    const own = this.sim.findCar(st.engine)?.train;
    if (own) for (const b of own.bogies) under.set(b.pieceId, b.pathIndex);
    // (Points in a dead end where it takes a free line end other than the planned one: the way it goes there.)
    const chosen = new Map<number, number>();
    let at: { pieceId: number; entry: number } | null = start;
    const ends = deadEndsOf(layout);
    let lastRegion = -1;
    // A dead end short of `at`: its way cut back clear of switches; what's past where it stands, passed over.
    // (Named: the train given, else one standing on `on` (a train on no line there is the end of the line too), else
    // the first the line has no room for.)
    const deadEnd = (blockedBy: number, on: ReadonlySet<number>): Way => {
      const kept = this.shortOfSwitch(steps, own ? trainLength(own) : 0);
      if (blockedBy === -1) blockedBy = this.standingOn(on, own);
      return { steps: kept, sections, through, dest: DEAD_END, outBy: -1, blockedBy: blockedBy !== -1 ? blockedBy : this.heldOf(info, st.engine), deadEnd: this.beyondOf(at!, steps.slice(kept.length).map((x) => x.pieceId)) };
    };
    for (let k = 0; at && k < SEARCH; k++) {
      // A train with no room standing ahead: a dead end short of it (the rest of the way on, and its stops, passed over).
      if (short?.has(at.pieceId)) {
        return deadEnd(-1, new Set([at.pieceId]));
      }
      // Into a dead end at its mouth (routing spec §5 rule 8): only while no other train is in it or going in.
      if (depth === 0) {
        const r = ends.regionOf.get(at.pieceId);
        if (r !== undefined && r !== lastRegion && !own?.bogies.some((b) => ends.regionOf.get(b.pieceId) === r)) {
          // (One train per line end (routing redesign §4.6, §3.9 changed): its way in, to the line end it goes to, and
          // whoever is on that way or bound along it. A train in another line end of the same dead end isn't in its way:
          // the table keeps the two apart on the stem they share. Going in only to turn, a free line end at the same
          // points is taken when the planned one is held (as a loop's free road is), never against a one-way signal.)
          const pick = (p: { pieceId: number; entry: number }, ways: ReturnType<typeof waysFrom>) => {
            if (ways.length === 1) return ways[0];
            const lies = under.get(p.pieceId);
            if (lies !== undefined) return ways.find((x) => x.path === lies) ?? ways[0];
            const best = target < 0 ? -1 : planWay(layout, p.pieceId, p.entry, ways, target, undefined, keep?.(p.pieceId, p.entry, target), undefined, lap, this.stubsFor(own));
            return best === -1 ? (ways[pointsWayFrom(layout, p.pieceId, p.entry, ways.length)] ?? ways[0]) : ways[best];
          };
          // (Stepping aside into a refuge in there: the whole dead end free, as before. With a train in its other line end
          // that train comes out past the refuge's points anyway, and the one stepping aside only lost its way on (the
          // boxed-in loop line).)
          let inWay = PER_END && !st.aside ? this.regionWay(topo, r, at, pick, null) : null;
          let u = inWay ? this.inRegionWay(r, inWay.pieces, st.engine, own) : this.inDeadEnd(r, st.engine, own);
          if (u !== -1 && inWay && !loose && !st.aside && !inWay.pieces.has(target)) {
            const len = own ? trainLength(own) : 0;
            for (const alt of this.regionWays(topo, r, at, under)) {
              if (alt.end === inWay.end || alt.end < 0 || alt.against || topo.slots[alt.end].length < len + ROAD_MARGIN) continue;
              if (this.inRegionWay(r, alt.pieces, st.engine, own) !== -1) continue;
              inWay = alt;
              u = -1;
              for (const [piece, path] of alt.choices) chosen.set(piece, path);
              break;
            }
          }
          // (Going round its line's lap the other way, coming to turn here: a line-mate going round with it that only
          // claims the dead end (not in it, no move into it) lets it go first (`lapYield`).)
          if (u !== -1 && lap && this.againstLap(st.engine, lap) && !this.againstLap(u, lap) && !this.states.get(u)?.move) {
            const pieces = ends.mouths[r].pieces;
            if (!this.sim.findCar(u)?.train.bogies.some((b) => pieces.has(b.pieceId))) u = -1;
          }
          if (u !== -1 && !(inWay && inWay.end >= 0 ? this.followsInto(info, inWay.end, st.engine, u) : this.followsIntoRegion(info, r, st.engine, u))) {
            return { steps, sections, through, dest: -1, outBy: -1, blockedBy: u, mouth: true, policy: "dead-end" };
          }
          // (Free: it's going in. Claimed while it asks again on its way there, so no other goes in meanwhile.)
          st.claim = r;
          st.claimAt = this.sim.ticks;
          st.claimWay = inWay?.pieces ?? null;
        }
        lastRegion = r ?? -1;
      }
      const slot = topo.slotOf.get(at.pieceId);
      if (slot !== undefined) {
        const s = topo.slots[slot];
        if (s.kind === "signal") {
          // (Who's there matters only for its own way, not a probe's (`convoy`): not looked for then.)
          const u = depth === 0 ? this.slotUser(info, slot, st.engine) : -1;
          // Going a signal's way, and it fits there clear of points: it waits there, if the way on past the signal can
          // take it after the train ahead (`convoy`). (Probing the way on for `convoy`: on through it, whoever's there.)
          const inBy = connectorRef(at.pieceId, at.entry);
          const way = depth === 0 ? s.ways?.find((w) => w.back === inBy) : undefined;
          if (way && (!own || s.length + this.plainBehind(steps, through, topo) >= trainLength(own) + ROAD_MARGIN)) {
            if (u !== -1) return { steps, sections, through, dest: -1, outBy: -1, blockedBy: u };
            const c = this.convoy(st, info, way);
            return { steps, sections, through, dest: c === -1 ? slot : -1, outBy: -1, blockedBy: c, ...(c === -1 ? {} : { policy: "convoy" }) };
          }
          // Against it: through it, holding it and the sections either side as one move, to the slot after.
          if (u !== -1 && depth === 0) return { steps, sections, through, dest: -1, outBy: -1, blockedBy: u };
          through.push(slot);
          for (let r = 0; at && r < SEARCH && topo.slotOf.get(at.pieceId) === slot; r++) {
            const ways = waysFrom(layout, at.pieceId, at.entry);
            if (ways.length !== 1) return null;
            steps.push({ pieceId: at.pieceId, path: ways[0].path, entry: at.entry });
            passed(at.pieceId, true);
            at = next(layout, at.pieceId, ways[0].exit);
          }
          continue;
        }
        if (s.kind === "end") {
          let u = this.slotUser(info, slot, st.engine);
          // (A line-mate going to the end of it, both fitting: it follows it in and turns behind it (§16 Q9, the user's
          // (a), 2026-11-13).)
          if (u !== -1 && depth === 0 && this.followsInto(info, slot, st.engine, u)) u = -1;
          // (Held there for want of room on the line: it won't move, so the section before it is a dead end, turned
          // back in.)
          if (u !== -1 && !this.hasRoom(info, u)) return deadEnd(u, s.pieces);
          return { steps, sections, through, dest: u === -1 ? slot : -1, outBy: -1, blockedBy: u };
        }
        const loop = topo.loops[s.loop];
        const prev = steps[steps.length - 1];
        const outBy = prev?.pieceId === loop.a ? loop.b : loop.a;
        let blockedBy = -1;
        let keepSameWay = false;
        let sameWay = false;
        // A loop with a train the line has no room for standing on one road: no passing place. It runs through by the
        // other road, holding it and the section beyond as one move, to the slot after.
        if (info.blocked.has(s.loop)) {
          const free = loop.roads.find((r) => !this.heldOnRoad(info, r));
          // (Both roads held: the loop is the end of the line from here, a dead end short of it.)
          if (free === undefined) return deadEnd(-1, new Set(loop.roads.flatMap((r) => [...topo.slots[r].pieces])));
          const u = this.slotUser(info, free, st.engine);
          if (u !== -1 || !prev) return { steps, sections, through, dest: -1, outBy, blockedBy: u };
          // (A train on no line can't be sent onto the free road: the points lie for the held one's.)
          if (loose && free !== slot) return { steps, sections, through, dest: -1, outBy, blockedBy: this.slotUser(info, slot, st.engine) };
          if (free !== slot) {
            // (Its switch set for the other road, under it: that road's train is what it waits on.)
            if (under.has(prev.pieceId)) return { steps, sections, through, dest: -1, outBy, blockedBy: this.slotUser(info, slot, st.engine) };
            const w = waysFrom(layout, prev.pieceId, prev.entry).find((x) => {
              const n = next(layout, prev.pieceId, x.exit);
              return !!n && topo.slotOf.get(n.pieceId) === free;
            });
            if (!w) return { steps, sections, through, dest: -1, outBy, blockedBy: this.slotUser(info, slot, st.engine) };
            prev.path = w.path;
            at = next(layout, prev.pieceId, w.exit);
          }
          through.push(free);
          // Along the road to its far switch.
          for (let r = 0; at && r < SEARCH && topo.slotOf.get(at.pieceId) === free; r++) {
            const ways = waysFrom(layout, at.pieceId, at.entry);
            if (ways.length !== 1) return null;
            steps.push({ pieceId: at.pieceId, path: ways[0].path, entry: at.entry });
            passed(at.pieceId, true);
            at = next(layout, at.pieceId, ways[0].exit);
          }
          continue;
        }
        // The road steering takes, else the other one, if it has room and the facing switch can send it there; and
        // never a second train into a loop going out the same way as the one there (a loop holds two only to pass).
        // (Its stop on one of the roads: that road, or wait for it. It would only run past its stop on the other.)
        // (Unless the one on it waits for this one: then either road, so they don't wait on each other for good.)
        let calls = loop.roads.find((r) => topo.slots[r].pieces.has(target));
        if (calls !== undefined) {
          const u = this.slotUser(info, calls, st.engine);
          const w = u === -1 ? null : this.states.get(u)?.wait;
          if (w && "engine" in w && w.engine === st.engine) calls = undefined;
        }
        // (Only the roads trains in at this end may take: with the far end pinned, the one its trains don't use.)
        const into = prev?.pieceId === loop.a ? loop.into[0] : prev?.pieceId === loop.b ? loop.into[1] : loop.roads;
        // (A train on no line goes the way the points lie: that road first. The other road too where the router may throw
        // the facing points for it (§3.10, the free road taken at booking: the user's 2026-11-05 "it could easily keep
        // going"; the give-way took it only once a ring of waits had held).)
        // (With the dispatcher on, the other road first where the one they lie for runs onto a routed train's track,
        // standing or granted coming this way: the dispatcher's own throw for it till step 9, `HAND_AHEAD`, done at
        // booking.)
        const otherRoad = loop.roads[0] === slot ? loop.roads[1] : loop.roads[0];
        let roads = calls !== undefined ? [calls] : s.road === 0 ? loop.roads : [loop.roads[1], loop.roads[0]];
        if (loose) {
          roads = [slot];
          if (prev && !under.has(prev.pieceId) && this.host.mayThrow?.(prev.pieceId, st.engine)) {
            const into = (road: number) => waysFrom(layout, prev.pieceId, prev.entry).find((x) => topo.slotOf.get(next(layout, prev.pieceId, x.exit)?.pieceId ?? -1) === road);
            const routed = (road: number) => {
              const w = into(road);
              return !!w && !!this.host.routedOn?.(prev.pieceId, w.exit);
            };
            // (Never onto the other road where a routed train stands or is granted on it: fuzz seed 18, sent onto the road
            // a routed train was granted coming the other way, the two head on in the loop.)
            const other = into(otherRoad);
            const clear = !!other && (this.host.clearOfRouted?.(prev.pieceId, other.exit, st.trainId) ?? true);
            roads = !clear ? [slot] : routed(slot) ? [otherRoad, slot] : [slot, otherRoad];
          }
        }
        // (A train on no line about: the road it would come onto at the far end, the way those points rest, last. They
        // pass there, each on its own road.)
        if (!loose && roads.length === 2 && info.loose.length > 0 && this.restRoad(topo, loop, outBy) === roads[0]) roads = [roads[1], roads[0]];
        // (A road with a train on it, one it may follow out, after an empty one: behind it, it waits for that train to
        // go, and that one may wait for what this one holds (issue #32: a goods train was sent in behind a timber train
        // standing in a loop, the other road empty, and four trains stood in a ring of waits for good).)
        if (!loose && calls === undefined && roads.length === 2 && this.slotUser(info, roads[0], st.engine) !== -1 && this.slotUser(info, roads[1], st.engine) === -1) roads = [roads[1], roads[0]];
        for (const r of roads) {
          if (r !== calls && !into.includes(r)) continue;
          // (One it may follow, going out the same way, isn't in its way: see `follows`.)
          const u = this.slotUser(info, r, st.engine, outBy);
          if (u !== -1) {
            if (!keepSameWay) {
              blockedBy = u;
              keepSameWay = this.fair && !this.underWay(u) && this.outByOf(u, r) === outBy;
            }
            continue;
          }
          const other = r === loop.roads[0] ? loop.roads[1] : loop.roads[0];
          const o = this.slotUser(info, other, st.engine, outBy);
          // (Unless the one there waits, by way of others or not, for this one: each in a loop, each wanting the other's,
          // they'd stand for good. It comes in beside it, and the one there goes on into the loop this one has left.)
          if (o !== -1 && this.outByOf(o, other) === outBy && !this.waitsFor(o, st.engine)) {
            blockedBy = o;
            sameWay = true;
            // (A train going out the same way, standing on either road, is named over one passing through (`fair`):
            // it's what the wait is really on, and naming it lets `waitsFor` see two such trains each waiting for the
            // other's loop.)
            keepSameWay = this.fair && !this.underWay(o);
            continue;
          }
          if (prev && r !== slot) {
            if (under.has(prev.pieceId)) continue;
            const w = waysFrom(layout, prev.pieceId, prev.entry).find((x) => {
              const n = next(layout, prev.pieceId, x.exit);
              return !!n && topo.slotOf.get(n.pieceId) === r;
            });
            if (!w) continue;
            prev.path = w.path;
          }
          if (loose && prev && r !== slot) return { steps, sections, through, dest: r, outBy, blockedBy: -1, thrown: new Set([prev.pieceId]) };
          return { steps, sections, through, dest: r, outBy, blockedBy: -1 };
        }
        // (Standing on the facing points itself, every road passed over (its stop's not the one they lie for, and they
        // never move under it) and nobody named: the road they lie for is the only one it can take, its stop's or not,
        // and whoever's in it is who it waits for. Before, the way came back full naming no train, and it stood on the
        // points waiting for train −1 (an invariant break in e2e:depot-tracks; depot-tracks.test.ts "a train standing on
        // the points into them": a front axle on the split into a mill's second track, its stop the mill's own track,
        // another train in the second).)
        if (blockedBy === -1 && prev && under.has(prev.pieceId) && !roads.includes(slot)) {
          const u = this.slotUser(info, slot, st.engine, outBy);
          return u === -1 ? { steps, sections, through, dest: slot, outBy, blockedBy: -1 } : { steps, sections, through, dest: -1, outBy, blockedBy: u };
        }
        return { steps, sections, through, dest: -1, outBy, blockedBy, ...(sameWay ? { policy: "loop-same-way" } : {}) };
      }
      const sec = topo.sectionOf.get(at.pieceId);
      if (sec !== undefined && !sections.includes(sec)) sections.push(sec);
      const ways = waysFrom(layout, at.pieceId, at.entry);
      if (ways.length === 0) return null;
      let w = ways[0];
      if (k === 0 && firstPath !== -1) w = ways.find((x) => x.path === firstPath) ?? w;
      else if (ways.length > 1 && under.has(at.pieceId)) {
        const p = under.get(at.pieceId);
        w = ways.find((x) => x.path === p) ?? w;
      }
      else if (ways.length > 1 && chosen.has(at.pieceId)) {
        const p = chosen.get(at.pieceId);
        w = ways.find((x) => x.path === p) ?? w;
      }
      else if (ways.length > 1) {
        // (The router's choice: the plan's way to its stop.)
        const best = target < 0 ? -1 : planWay(layout, at.pieceId, at.entry, ways, target, undefined, keep?.(at.pieceId, at.entry, target), undefined, lap, this.stubsFor(own));
        w = best === -1 ? (ways[pointsWayFrom(layout, at.pieceId, at.entry, ways.length)] ?? ways[0]) : ways[best];
        w = this.outOfDeadEnd(own, at, ways, w, best === -1 ? -1 : target, lap);
      }
      steps.push({ pieceId: at.pieceId, path: w.path, entry: at.entry });
      // (The same place again next (a line's last stop and its first): on to the one after that.)
      passed(at.pieceId);
      at = next(layout, at.pieceId, w.exit);
    }
    return null;
  }

  /**
   * The plain track just behind a waiting point on a way (mm): its last steps, back to where they leave a section, in
   * waiting points it runs through (signal stretches, joined at signal joints, no points in them). A train too long
   * for the waiting point alone may stand there across them, its front at the signal (the user's forgiving placement:
   * "don't be too particular about where trains stand"; points are never under it). Its move holds them already.
   */
  private plainBehind(steps: readonly Step[], through: readonly number[], topo: Topology): number {
    let room = 0;
    for (let k = steps.length - 1; k >= 0; k--) {
      const sl = topo.slotOf.get(steps[k].pieceId);
      if (sl === undefined || topo.slots[sl].kind !== "signal" || !through.includes(sl)) break;
      room += lengthOfPath(this.layout, steps[k].pieceId, steps[k].path);
    }
    return room;
  }

  /**
   * May a train going a waiting point's way (`sig`) stop there, its way on past the signal not yet free (signals spec
   * §3.2)? Only if, once the trains ahead have gone on, the way on can take it: a passing loop is next (it passes any
   * train coming back there), or a waiting point its way (the same asked of it), or a line end with no other train in
   * it or on the way there. Else it would stand there in the way of a train coming back from that line end, each
   * waiting on the other. −1: yes; else the train it waits for (or `heldOf`'s).
   */
  private readonly probedNone = new Map<string, { topo: Topology; tick: number }>();

  private convoy(st: TrainState, info: LineInfo, sig: SignalWay): number {
    const topo = info.topo;
    if (sig.out < 0) return this.heldOf(info, st.engine);
    const start = { pieceId: pieceOfRef(sig.out), entry: indexOfRef(sig.out) };
    // (A probe that came to no slot (a ring of waiting points, its stop on it) walks its whole `SEARCH`: the answer
    // kept a while for the same train, signal, stop, track and points. With every signal a waiting point it's asked
    // far more often: on #32's map 3 ms a probe, 230 of them in 300 s, a quarter of the sim's time uncached.)
    const key = `${st.engine}:${sig.mark}:${this.host.target(st.engine)}:${this.layout.switchesVersion}`;
    const none = this.probedNone.get(key);
    if (none && none.topo === topo && this.sim.ticks - none.tick < PROBE_KEEP) return this.heldOf(info, st.engine);
    // (Probed: on through any waiting points, to the next loop or line end.)
    const way = this.wayOn(st, info, start, -1, null, 1);
    if (!way) {
      if (this.probedNone.size > 256) this.probedNone.clear();
      this.probedNone.set(key, { topo, tick: this.sim.ticks });
    }
    if (!way || way.dest === DEAD_END) return way && way.blockedBy !== -1 ? way.blockedBy : this.heldOf(info, st.engine);
    // (The slot the way comes to, taken or not.)
    let reached = topo.slotOf.get(start.pieceId);
    const last = way.steps[way.steps.length - 1];
    if (last) {
      const w = waysFrom(this.layout, last.pieceId, last.entry).find((x) => x.path === last.path);
      const n = w ? next(this.layout, last.pieceId, w.exit) : null;
      reached = n ? topo.slotOf.get(n.pieceId) : undefined;
    }
    if (reached === undefined || topo.slots[reached].kind === "signal") return way.blockedBy !== -1 ? way.blockedBy : this.heldOf(info, st.engine);
    const r = topo.slots[reached];
    if (r.kind === "road") {
      if (info.blocked.has(r.loop)) return way.blockedBy !== -1 ? way.blockedBy : this.heldOf(info, st.engine);
      // (A train on the way there coming the other way, or standing in a waiting point on it facing this one: between
      // two loops neither could pass the other, and with a pair of signals mid-line both would wait nose to nose for
      // good. One going the same way ahead is only followed. 2026-11-09: one pair mid-line, two trains of one line
      // starting toward each other: 0 stops in 900 s without this, 20 each with it, as before pairs were waiting points.)
      return this.comingAt(st.engine, info, this.alongOf(way.steps, topo, false));
    }
    // (A line end: nobody there, nor on the way there, nor in the waiting points between, either way.)
    for (const x of way.sections) {
      const u = this.sectionUser(info, x, st.engine);
      if (u !== -1) return u;
    }
    for (const x of [...way.through, reached]) {
      const u = this.slotUser(info, x, st.engine);
      if (u !== -1) return u;
    }
    return -1;
  }

  /**
   * A dead end's way, ending short of its last switch, with room for the whole train between it and the switch before
   * (the stops past it, `Way.deadEnd`, are those it can't reach while the line is full).
   */
  private shortOfSwitch(steps: Step[], length: number): Step[] {
    let j = steps.length;
    for (;;) {
      let k = j - 1;
      while (k >= 0 && !branches(this.layout, steps[k].pieceId)) k--;
      if (k < 0) return steps.slice(0, j);
      // Steps k+1 .. j-1 lie between the switch at k and the one cut off at j.
      let room = 0;
      for (let x = k + 1; x < j; x++) room += lengthOfPath(this.layout, steps[x].pieceId, steps[x].path);
      if (j < steps.length && room >= length + ROAD_MARGIN) return steps.slice(0, j);
      j = k;
    }
  }

  /**
   * Everything beyond a dead end: the track ahead from `at` (entered by its end `entry`), every way on, never back
   * (and `also`: the cut-off end of the way to it). The stops there can't be reached now; the route passes over them.
   */
  private beyondOf(at: { pieceId: number; entry: number }, also: Iterable<number>): Set<number> {
    const { layout } = this;
    const out = new Set<number>(also);
    const seen = new Set<number>();
    const stack = [at];
    while (stack.length > 0 && seen.size < SEARCH) {
      const n = stack.pop()!;
      const key = n.pieceId * 8 + n.entry;
      if (seen.has(key)) continue;
      seen.add(key);
      out.add(n.pieceId);
      for (const w of waysFrom(layout, n.pieceId, n.entry, () => false)) {
        const m = next(layout, n.pieceId, w.exit);
        if (m) stack.push(m);
      }
    }
    return out;
  }

  /**
   * The pieces trains of the line with no room stand on in a section, if they're all there is in it (no other train
   * on it, or holding it); null otherwise.
   */
  private heldIn(info: LineInfo, section: number, engine: number): Set<number> | null {
    const out = new Set<number>();
    for (const u of info.users) {
      if (u === engine) continue;
      const m = this.states.get(u)?.move;
      if (m && m.sections.includes(section)) return null;
      const t = this.sim.findCar(u)?.train;
      if (!t || !t.bogies.some((b) => info.topo.sectionOf.get(b.pieceId) === section)) continue;
      if (this.hasRoom(info, u) || t.speed >= 1) return null;
      for (const b of t.bogies) out.add(b.pieceId);
    }
    // (A train not working the track standing there is the end of the line too; one running there, or booked into it
    // (its own way, `ownWay`), it waits for.)
    const table = this.books.now();
    for (const t of this.othersOf(info)) {
      let there = false;
      for (const p of table.piecesOf(t.id)) if (info.topo.sectionOf.get(p) === section) there = true;
      if (!there) continue;
      if (t.speed >= 1 || this.books.bookedOf(t.id).some((b) => info.topo.sectionOf.get(b.pieceId) === section)) return null;
      for (const b of t.bogies) out.add(b.pieceId);
    }
    return out.size > 0 ? out : null;
  }

  private roomWait(st: TrainState, info: LineInfo): BlockWait {
    const loops = Math.max(0, info.loops - info.blocked.size);
    // (A line stood still for a parked train: every train of it says to move that, as moving it is what works. `more`
    // 0: it has room for them all, this one waits its turn; no loop to ask for.)
    return { kind: "room", lineId: this.host.lineOf(st.engine), trains: info.engines.length, loops, more: info.more, spare: info.spareCut, parked: info.parked, other: info.other, pinned: this.pinnedLoopOn(st.engine) };
  }

  /**
   * May `engine`'s train follow line-mate `u` into end slot `slot` and turn behind it there (§16 Q9; the user's (a),
   * 2026-11-13: a train may follow a line-mate into a line end and turn behind it)? `u` is in the slot or bound for it,
   * going to its end (not turned to come out), no other train is in it or bound for it, and the two fit one behind the
   * other. The one ahead holds off turning till the one behind has (`convoyHold`).
   */
  private followsInto(info: LineInfo, slot: number, engine: number, u: number): boolean {
    // (Routed trains working the track together: a line's, or lines' sharing it (`network`), each going its own way.)
    if (!info.users.includes(u) || !info.users.includes(engine) || info.loose.includes(u) || info.loose.includes(engine)) return false;
    const sl = info.topo.slots[slot];
    // (A signal guarding it lets the one behind in, called on: `callOnAt`.)
    if (sl.kind !== "end") return false;
    // (Only to get by, turning there: not to come to a stop of its own in there, which the one ahead would stand on.)
    if (sl.pieces.has(this.host.target(engine))) return false;
    const a = this.sim.findCar(engine)?.train;
    const b = this.sim.findCar(u)?.train;
    if (!a || !b || trainLength(a) + trainLength(b) + FOLLOW_ROOM > sl.length) return false;
    if (!this.headsToEnd(b, sl)) return false;
    // (Behind it, going the same way: in the slot already, it too goes to the end. One coming out meets it nose to nose.)
    if (a.bogies.some((x) => sl.pieces.has(x.pieceId)) && !this.headsToEnd(a, sl)) return false;
    for (const v of info.users) {
      if (v === engine || v === u) continue;
      const m = this.states.get(v)?.move;
      if (m?.dest === slot) return false;
      const t = this.sim.findCar(v)?.train;
      if (t && t.bogies.some((x) => sl.pieces.has(x.pieceId))) return false;
    }
    return true;
  }

  /**
   * The room (mm) a train going to the end of its end slot has short of the buffer while a line-mate is bound for the
   * slot behind it, or stands close behind it not yet turned (`followsInto`): null if none is.
   */
  private convoyHold(st: TrainState, info: LineInfo, train: Train, front: Cursor): number | null {
    if (st.slot < 0 || train.turnback >= 0) return null;
    const sl = st.topo.slots[st.slot];
    if (sl.kind !== "end" || !this.headsToEnd(train, sl)) return null;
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
      // it (it gets by only so, the refuge off plain points). Held for it now: else this one turns first, and it can't.)
      const vs = this.states.get(v);
      if (vs && vs.lettingBy === st.engine && !sl.pieces.has(this.host.target(v)) && trainLength(t) + trainLength(train) + FOLLOW_ROOM <= sl.length) {
        coming = v;
        continue;
      }
      if (t.turnback >= 0) continue;
      const bound = m?.dest === st.slot || (t.bogies.some((x) => sl.pieces.has(x.pieceId)) && this.headsToEnd(t, sl));
      if (bound && this.followsInto(info, st.slot, v, st.engine)) coming = v;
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

  /** `followsInto` for a dead-end region (rule 8): its end slot, by its pieces. */
  private followsIntoRegion(info: LineInfo, r: number, engine: number, u: number): boolean {
    const pieces = deadEndsOf(this.layout).mouths[r].pieces;
    for (const p of pieces) {
      const slot = info.topo.slotOf.get(p);
      if (slot !== undefined && info.topo.slots[slot].kind === "end") return this.followsInto(info, slot, engine, u);
    }
    return false;
  }

  /** Is train `t` in or bound for end slot `sl`, its front going toward the slot's end (the line's end)? */
  private headsToEnd(t: Train, sl: Slot): boolean {
    const net = this.host.drive(t);
    if (net === 0 || t.turnback >= 0) return false;
    const f = this.front(t, net < 0);
    const piece = this.layout.getPiece(f.pieceId);
    if (!piece) return false;
    const path = getPieceDef(piece.type, piece.flipped).paths[f.pathIndex];
    let at = f.pieceId;
    let exit = f.reversed ? path.from : (path.to ?? -1);
    for (let k = 0; k < SEARCH; k++) {
      const n = next(this.layout, at, exit);
      if (!n) return sl.pieces.has(at);
      const ways = waysFrom(this.layout, n.pieceId, n.entry);
      if (ways.length === 0 || ways[0].exit < 0) return sl.pieces.has(at) || sl.pieces.has(n.pieceId);
      if (ways.length > 1) return false;
      at = n.pieceId;
      exit = ways[0].exit;
    }
    return false;
  }

  /**
   * Do `engine`'s train and `u`'s fit one behind the other in a waiting point, with the sim's gap between them? Where a
   * signal guards the way in (a plain block, one train at a time), only as the user's narrow permissive working lets
   * one follow (`permits`).
   */
  private fitBehind(info: LineInfo, sl: Slot, engine: number, u: number): boolean {
    if (this.guardedIn(sl)) return this.permits(info, sl, engine, u) !== null;
    const a = this.sim.findCar(engine)?.train;
    const b = this.sim.findCar(u)?.train;
    return !!a && !!b && trainLength(a) + trainLength(b) + FOLLOW_ROOM <= sl.length;
  }

  /** Does a signal stand where trains come into waiting point `sl` (at its way in, either side of the joint)? */
  private guardedIn(sl: Slot): boolean {
    for (const w of sl.ways ?? []) if (this.layout.signalAt(w.back) || this.layout.signalAt(this.layout.joinedConnector(w.back))) return true;
    return false;
  }

  /**
   * The user's narrow permissive working (2026-11-14, (i)): may `engine`'s train follow `u`'s into waiting point `sl`,
   * a signal guarding its way in (a plain block: one train at a time)? Only behind `u` standing still at the waiting
   * point's far signal, held there, wholly in it and the one train in it; `engine` the one extra, no other in it or bound
   * for it; both routed trains of the lines working this track (a line's, or lines' sharing it); and the two fitting in
   * it one behind the other with the sim's gap: so clear of the signal at its way in and of points (a waiting point
   * runs from its signal back to the next signal or points). The way `u` stands at (its way in, for `callOnAt`), or null.
   */
  private permits(info: LineInfo, sl: Slot, engine: number, u: number): SignalWay | null {
    if (!info.users.includes(u) || !info.users.includes(engine) || info.loose.includes(u) || info.loose.includes(engine)) return null;
    const a = this.sim.findCar(engine)?.train;
    const b = this.sim.findCar(u)?.train;
    if (!a || !b || Math.abs(b.speed) >= 1 || trainLength(a) + trainLength(b) + FOLLOW_ROOM > sl.length) return null;
    if (!b.bogies.every((x) => sl.pieces.has(x.pieceId))) return null;
    const at = this.sim.redSignalAhead(b.id);
    const w = sl.ways?.find((x) => pieceOfRef(x.mark) === at);
    if (!w) return null;
    for (const t of this.sim.trains()) if (t !== a && t !== b && t.bogies.some((x) => sl.pieces.has(x.pieceId))) return null;
    for (const v of info.users) {
      if (v === engine || v === u) continue;
      const m = this.states.get(v)?.move;
      if (m && (m.dest === sl.id || m.through.includes(sl.id))) return null;
    }
    return w;
  }

  /** Does a train the line has no room for stand on this loop road? */
  private heldOnRoad(info: LineInfo, road: number): boolean {
    const pieces = info.topo.slots[road].pieces;
    for (const u of info.users) {
      if (this.hasRoom(info, u)) continue;
      const t = this.sim.findCar(u)?.train;
      if (t && t.speed < 1 && t.bogies.some((b) => pieces.has(b.pieceId))) return true;
    }
    return this.otherOn(info, (p) => pieces.has(p), { kind: "under", standing: true }) !== -1;
  }

  /**
   * The train of the line (other than `engine`) on a slot, or on its way there; −1 if none. `outBy` (a loop road's): one
   * that `engine` may follow (`follows`) going out of the road by that same switch isn't in its way, and is passed over.
   */
  private slotUser(info: LineInfo, slot: number, engine: number, outBy = -1): number {
    const sl = info.topo.slots[slot];
    const pieces = sl.pieces;
    for (const u of info.users) {
      if (u === engine) continue;
      if (outBy !== -1 && (this.follows(info, engine, u) || this.followsIn(info, slot, engine, u)) && this.outByOf(u, slot) === outBy) continue;
      // (A signal's waiting point on a circuit all go round one way: it may follow one in there, as into a loop road,
      // where the two fit (ring1, three trains, a pair of signals: the one at the signal waits for a loop road the one
      // behind can only leave into the waiting point).)
      if (sl.kind === "signal" && (this.follows(info, engine, u) || (!this.guardedIn(sl) && this.followsIn(info, slot, engine, u))) && this.fitBehind(info, sl, engine, u)) continue;
      const m = this.states.get(u)?.move;
      if (m && (m.dest === slot || m.through.includes(slot))) return u;
      const t = this.sim.findCar(u)?.train;
      if (t && t.bogies.some((b) => pieces.has(b.pieceId))) return u;
    }
    // (Any other train standing or running there, or booked into it (its own way, `ownWay`), on the line or not: its
    // engine (or first car) stands for it.)
    return this.otherOn(info, (p) => pieces.has(p));
  }

  /**
   * May `engine`'s train follow `u`'s, going the same way, into a section or loop road it's in (or on its way to)? The one
   * ahead must go round a circuit from where it is (`circling`: it never comes to the end of the track, so never turns
   * back into the one behind), and both must have room. Then where one of them is a train on no line (`LineInfo.loose`):
   * a hand-run train goes on as the points lie and never stops at a slot for good, so token working with it is only to
   * keep the two from meeting head on (play-test 2026-11-01, src/play/bugmaps/route-stuck.txt: hand-run trains running
   * round a ring one behind another stood in one section together the moment a line came to manage it, each waiting on
   * the next, round the ring). And where both are routed trains each going round a circuit, and every train working
   * the track goes round one way (`LineInfo.oneWay`; the user, 2026-11-02: "let line trains on circuits follow each
   * other too"): a line's trains on a ring follow round as hand-run ones do.
   * Trains going the same way don't meet head on; the sim keeps the one behind back from the one ahead (`followCap`: the
   * gap while it moves, close behind once it stands). A train going the other way, or one that will turn back at a line
   * end (a convoy into a dead end), keeps single-line working: one to a section.
   */
  private follows(info: LineInfo, engine: number, u: number, along?: ReadonlyMap<number, number>): boolean {
    if (!this.hasRoom(info, engine) || !this.hasRoom(info, u)) return false;
    if (this.circling(u)) {
      if (info.loose.includes(engine) || info.loose.includes(u)) return true;
      // (Two routed trains: only where nobody on the track could meet them head on. Else a train going round the other
      // way could wait for ever for a section the two never both leave: single-line working keeps it its turn.)
      if (info.oneWay && this.circling(engine)) return true;
    }
    // (Rule 3, declared (routing redesign §4.6): its way, into the slot it goes to, is all track every train working the
    // network runs one way only, the way it does. Nobody comes at it there, and the one ahead never turns back on it.)
    if (!RULE3 || !along || !info.users.includes(u) || !this.oneWayAlong(info, along)) return false;
    this.rule3Follows++;
    return true;
  }

  /** Times rule 3 let a train follow another (`follows`, `followsIn`), for tests and reports. */
  rule3Follows = 0;

  /** Could `engine`, asking with train `u` in its way, follow it (so it's worth working out its way: `follows`)? */
  private mayFollow(info: LineInfo, engine: number, u: number): boolean {
    if (info.loose.length > 0) return true;
    return info.oneWay && u >= 0 && info.users.includes(u) && this.circling(engine) && this.circling(u);
  }

  /** Is a way all one-way for its network (rule 3: `oneWayAlong`, into the slot it goes to)? */
  private oneWayWay(info: LineInfo, way: Way): boolean {
    return this.rule3On(info) && this.oneWayAlong(info, this.alongOf(way.steps, info.topo));
  }

  /** Is rule 3 on anywhere on `info`'s network (every train working it has a cover: `coverOfNet`)? */
  private rule3On(info: LineInfo): boolean {
    return RULE3 && info.users.length > 1 && this.coverOfNet(info) !== null;
  }

  /**
   * Is every piece of a way (`along`: piece → the end it comes onto it by) entered only by that end, by every train
   * working the network (`coverOfNet`)? Then it's one-way there (§3.3 rule 3, declared from routes and the points as
   * they lie, never learned: §6 F9).
   */
  private oneWayAlong(info: LineInfo, along: ReadonlyMap<number, number>): boolean {
    if (along.size === 0) return false;
    const cover = this.coverOfNet(info);
    if (!cover) return false;
    for (const [p, e] of along) if (cover.get(p) !== 1 << e) return false;
    return true;
  }

  /** Is loop road or waiting point `slot` one-way for every train working the network (`oneWayAlong`, whichever way)? */
  private oneWaySlot(info: LineInfo, slot: number): boolean {
    const cover = this.coverOfNet(info);
    if (!cover) return false;
    for (const p of info.topo.slots[slot].pieces) {
      const m = cover.get(p) ?? 0;
      if (m === 0 || (m & (m - 1)) !== 0) return false;
    }
    return true;
  }

  /**
   * Rule 3's cover of a network (§4.6): per piece, the ends (a bit each) the trains working it come onto it by, each
   * running its route round and round (a routed train by its plan at points leg by leg round its stops, turning only at
   * line ends; a hand-run one as the points lie: `circuitFrom`'s walk, `cover`). Null where one of them has none (a walk
   * that comes to no end: rule 3 is off there). Kept by the trains' covers (each kept by its front, the track, the
   * points, the signals and its aims), so a route edit, a lever or a points tap changes it the same tick.
   */
  private coverOfNet(info: LineInfo): ReadonlyMap<number, number> | null {
    const cs: Circuit[] = [];
    for (const u of info.users) {
      const c = this.coverOf(u);
      if (!c) continue;
      if (!c.yes) return null;
      cs.push(c);
    }
    const hit = this.netCoverMemo.get(info);
    if (SECTIONS_MEMO.on && hit && sameRefs(hit.cs, cs)) {
      if (SECTIONS_MEMO.verify) {
        SECTIONS_MEMO.hits.cover++;
        const fresh = coverMap(cs);
        if (fresh.size !== hit.cover.size || [...fresh].some(([p, m]) => hit.cover.get(p) !== m)) throw new Error("sections memo: a network's cover differs");
      }
      return hit.cover;
    }
    const cover = coverMap(cs);
    this.netCoverMemo.set(info, { cs, cover });
    return cover;
  }
  private readonly netCoverMemo = new WeakMap<LineInfo, { cs: readonly Circuit[]; cover: ReadonlyMap<number, number> }>();

  /**
   * Do the trains `engines` run only one-way track, one-way for all of `users` (rule 3's cover: `coverOfNet`)? Never
   * for a train with no cover, or none at all (a lever off: it may run anywhere once set going).
   */
  private lineOneWay(engines: readonly number[], users: readonly number[]): boolean {
    const cs: Circuit[] = [];
    for (const u of users) {
      const c = this.coverOf(u);
      if (!c) continue;
      if (!c.yes || (c === EMPTY_COVER && engines.includes(u))) return false;
      cs.push(c);
    }
    const cover = coverMap(cs);
    for (const e of engines) {
      const c = this.coverOf(e);
      if (!c) continue;
      for (const x of c.ins) {
        const m = cover.get(x >> 3) ?? 0;
        if ((m & (m - 1)) !== 0) return false;
      }
    }
    return true;
  }

  /** Train `u`'s cover (`circuitFrom`'s walk, `cover`): null if no train; a lever off covers nothing. */
  private coverOf(u: number): Circuit | null {
    const t = this.sim.findCar(u)?.train;
    if (!t) return null;
    const net = this.host.drive(t);
    if (net === 0) return EMPTY_COVER;
    const f = this.front(t, net < 0);
    const aims = this.host.lineOf(u) >= 0 ? (this.host.lap?.(u) ?? [this.host.target(u)]) : NO_AIMS;
    if (this.host.lineOf(u) >= 0 && aims.length === 0) return NOT_CIRCLING;
    const lap = this.lapFor(u);
    const { layout } = this;
    const lapId = lap?.id ?? "";
    const hit = this.coverMemo.get(u);
    if (
      SECTIONS_MEMO.on &&
      hit &&
      hit.piece === f.pieceId &&
      hit.path === f.pathIndex &&
      hit.reversed === f.reversed &&
      hit.revision === layout.revision &&
      hit.switches === layout.switchesVersion &&
      hit.signals === layout.signalsVersion &&
      hit.lap === lapId &&
      sameNumbers(hit.aims, aims)
    ) {
      if (SECTIONS_MEMO.verify) {
        SECTIONS_MEMO.hits.cover++;
        const fresh = this.circuitFrom(f, aims, lap, true);
        if (fresh.yes !== hit.c.yes || !sameSet(fresh.ins, hit.c.ins)) throw new Error(`sections memo: cover of ${u} differs`);
      }
      return hit.c;
    }
    const c = this.circuitFrom(f, aims, lap, true);
    this.coverMemo.set(u, { piece: f.pieceId, path: f.pathIndex, reversed: f.reversed, revision: layout.revision, switches: layout.switchesVersion, signals: layout.signalsVersion, lap: lapId, aims: [...aims], c });
    return c;
  }
  private readonly coverMemo = new Map<number, { piece: number; path: number; reversed: boolean; revision: number; switches: number; signals: number; lap: string; aims: readonly number[]; c: Circuit }>();

  /**
   * May `engine` follow `u` into loop road or waiting point `slot` by rule 3 (§4.6): the slot one-way for the network,
   * and the two fitting in it one behind the other with the sim's gap (so it never stands on the points behind).
   */
  private followsIn(info: LineInfo, slot: number, engine: number, u: number): boolean {
    if (!RULE3 || !info.users.includes(u) || !this.hasRoom(info, engine) || !this.hasRoom(info, u)) return false;
    if (!FOLLOW_IN || !this.oneWaySlot(info, slot)) return false;
    const a = this.sim.findCar(engine)?.train;
    const b = this.sim.findCar(u)?.train;
    if (!a || !b || trainLength(a) + trainLength(b) + FOLLOW_ROOM > info.topo.slots[slot].length) return false;
    this.rule3Follows++;
    return true;
  }

  /**
   * Does train `u` go on round a circuit from where it is, never coming to the end of the track (so never turning back
   * into a train behind it)? Its way as the points lie (a train on no line), or as its route's plan takes it at points
   * leg by leg round its stops (a line's: `SectionsHost.lap`), followed till it comes back onto a piece the way it was
   * before with the same aim (a circuit: true) or to an end (false). Cached by its front, the layout, the points and its
   * aims.
   */
  private circling(u: number): boolean {
    return this.circuitOf(u)?.yes ?? false;
  }

  /** `circling`'s walk for train `u`: whether it circles, and the ends of pieces it comes in by and goes out by (null: no train). */
  private circuitOf(u: number): Circuit | null {
    const t = this.sim.findCar(u)?.train;
    if (!t) return null;
    const net = this.host.drive(t);
    if (net === 0) return NOT_CIRCLING;
    const f = this.front(t, net < 0);
    const aims = this.host.lineOf(u) >= 0 ? (this.host.lap?.(u) ?? [this.host.target(u)]) : NO_AIMS;
    if (this.host.lineOf(u) >= 0 && aims.length === 0) return NOT_CIRCLING;
    const lap = this.lapFor(u);
    const { layout } = this;
    const lapId = lap?.id ?? "";
    const hit = this.circlingOf.get(u);
    if (
      hit &&
      hit.piece === f.pieceId &&
      hit.path === f.pathIndex &&
      hit.reversed === f.reversed &&
      hit.revision === layout.revision &&
      hit.switches === layout.switchesVersion &&
      hit.signals === layout.signalsVersion &&
      hit.lap === lapId &&
      sameNumbers(hit.aims, aims)
    ) {
      if (SECTIONS_MEMO.verify) {
        SECTIONS_MEMO.hits.circuit++;
        const fresh = this.circuitFrom(f, aims, lap);
        if (fresh.yes !== hit.c.yes || !sameSet(fresh.ins, hit.c.ins) || !sameSet(fresh.outs, hit.c.outs)) throw new Error(`sections memo: circuit of ${u} differs`);
      }
      return hit.c;
    }
    const c = this.circuitFrom(f, aims, lap);
    this.circlingOf.set(u, { piece: f.pieceId, path: f.pathIndex, reversed: f.reversed, revision: layout.revision, switches: layout.switchesVersion, signals: layout.signalsVersion, lap: lapId, aims: [...aims], c });
    return c;
  }
  /** Each train's circuit, kept by its front, the track, the points, the signals, its aims and its lap. */
  private readonly circlingOf = new Map<number, { piece: number; path: number; reversed: boolean; revision: number; switches: number; signals: number; lap: string; aims: readonly number[]; c: Circuit }>();

  private circuitFrom(f: Cursor, aims: readonly number[], lap?: Lap, cover = false): Circuit {
    const { layout } = this;
    const piece = layout.getPiece(f.pieceId);
    if (!piece) return NOT_CIRCLING;
    const path = getPieceDef(piece.type, piece.flipped).paths[f.pathIndex];
    let at = f.pieceId;
    let exit = f.reversed ? path.from : (path.to ?? -1);
    const entry0 = f.reversed ? (path.to ?? 7) : path.from;
    const ins = new Set<number>([at * 8 + entry0]);
    const outs = new Set<number>([at * 8 + exit]);
    const n0 = Math.max(1, aims.length);
    let j = 0;
    const seen = new Set<number>([(at * 8 + entry0) * n0 + j]);
    // (A train on a line turns back at the end of a dead end and comes out again (the user's rule: only at line ends).
    // Going round, in and out of a branch off it, it still circles: the dead end is single-line, one train in it at a
    // time (`inDeadEnd`), so it's left out of who goes which way (`oneWayRound`).)
    const ends = aims.length > 0 || cover ? deadEndsOf(layout) : null;
    let turned = false;
    let turnedIn = -1;
    // (Aims come to, for a cover: `cover`.)
    let reached = 0;
    // (Round a lap: the walk's steps, in and out, two numbers a step, and where each key's step is.)
    const seq: number[] = [];
    const seqAt = new Map<number, number>();
    for (let k = 0; k < SEARCH * n0 * (cover ? 2 : 1); k++) {
      let n = next(layout, at, exit);
      if ((!n || waysFrom(layout, n.pieceId, n.entry).every((x) => x.exit < 0)) && ends?.regionOf.has(at)) {
        // (At the end of the line: back out the way it came in.)
        n = { pieceId: at, entry: exit };
        turned = true;
        // (Turning back in two dead ends: a line it shuttles along, not a ring it goes round. Its cover goes on.)
        const r = ends!.regionOf.get(at)!;
        if (turnedIn !== -1 && turnedIn !== r && !cover) return NOT_CIRCLING;
        turnedIn = r;
      }
      if (!n) return NOT_CIRCLING;
      // (Come to its aim: on toward the one after.)
      for (let s = 0; s < aims.length && aims[j] === n.pieceId; s++) {
        j = (j + 1) % aims.length;
        reached++;
      }
      const ways = waysFrom(layout, n.pieceId, n.entry);
      if (ways.length === 0) return NOT_CIRCLING;
      const key = (n.pieceId * 8 + n.entry) * n0 + j;
      if (seen.has(key)) {
        // (A cover must come to every aim in turn: one it never comes to going on, it turns for at a stop on through
        // track (`Economy.turnAtLineEnds`), which this walk doesn't follow. No cover then: rule 3 off there.)
        if (cover && aims.length > 0 && reached < aims.length) return NOT_CIRCLING;
        // (Turned back somewhere: it circles only if, off the dead ends, it never runs a piece both ways (a ring with a
        // branch it goes up and back, not a line it shuttles along, through its loops either way).)
        // (Round its line's lap: what it runs once it's going round (from where it first came back to), not on its way
        // to it: a train put down the other way round turns in a dead end off the ring first, held for those coming at it
        // till then (`headOnAlong`).)
        let cIns = ins;
        let cOuts = outs;
        const at0 = lap ? seqAt.get(key) : undefined;
        if (at0 !== undefined) {
          cIns = new Set<number>();
          cOuts = new Set<number>();
          for (let i = at0; i < seq.length; i += 2) {
            cIns.add(seq[i]);
            cOuts.add(seq[i + 1]);
          }
        }
        // (Its cover: everything it runs from where it is, round and round, the way there too.)
        if (cover) return { yes: true, ins, outs };
        if (turned && ends) for (const x of cIns) if (cOuts.has(x) && !ends.regionOf.has(x >> 3) && !ends.intoAt.has(x)) return NOT_CIRCLING;
        return { yes: true, ins: cIns, outs: cOuts };
      }
      seen.add(key);
      const target = aims.length > 0 ? aims[j] : -1;
      let w = ways[0];
      if (ways.length > 1) {
        const best = target < 0 ? -1 : planWay(layout, n.pieceId, n.entry, ways, target, undefined, undefined, undefined, lap);
        // (Its aim no way on from here: it turns somewhere short of it (a stop that ends its line on through track),
        // which this walk doesn't follow. No cover.)
        if (cover && target >= 0 && best === -1) return NOT_CIRCLING;
        w = best === -1 ? (ways[pointsWayFrom(layout, n.pieceId, n.entry, ways.length)] ?? ways[0]) : ways[best];
      }
      if (w.exit < 0) return NOT_CIRCLING;
      if (lap) {
        seqAt.set(key, seq.length);
        seq.push(n.pieceId * 8 + n.entry, n.pieceId * 8 + w.exit);
      }
      ins.add(n.pieceId * 8 + n.entry);
      outs.add(n.pieceId * 8 + w.exit);
      at = n.pieceId;
      exit = w.exit;
    }
    return NOT_CIRCLING;
  }

  /**
   * Do all these trains (a line's network's users) go round circuits that never run a piece the other way round from one
   * another (one coming in by an end another goes out by: they could meet head on)? Then they only ever follow one
   * another, and a line of them needs no passing loop per train (the room rule's loops + 1 isn't applied: `line`).
   */
  private oneWayRound(users: readonly number[], lineId = -1): boolean {
    const cs: Circuit[] = [];
    for (const u of users) {
      const c = this.circuitOf(u);
      if (!c) continue;
      if (!c.yes) return false;
      cs.push(c);
    }
    const ends = deadEndsOf(this.layout);
    // (Kept by the circuits themselves (`circuitOf` keeps each by its train's front, the track, the points and its aims)
    // and the dead ends: the same ones, the same answer.)
    if (!SECTIONS_MEMO.on || lineId < 0) return this.oneWayOf(cs, ends);
    const hit = this.oneWayMemo.get(lineId);
    if (hit && hit.ends === ends && sameRefs(hit.cs, cs)) {
      if (SECTIONS_MEMO.verify) {
        SECTIONS_MEMO.hits.oneWay++;
        if (this.oneWayOf(cs, ends) !== hit.yes) throw new Error(`sections memo: oneWayRound of line ${lineId} differs`);
      }
      return hit.yes;
    }
    const yes = this.oneWayOf(cs, ends);
    this.oneWayMemo.set(lineId, { cs, ends, yes });
    return yes;
  }
  private readonly oneWayMemo = new Map<number, { cs: readonly Circuit[]; ends: object; yes: boolean }>();

  /** `oneWayRound` of these circuits. */
  private oneWayOf(cs: readonly Circuit[], ends: ReturnType<typeof deadEndsOf>): boolean {
    for (let a = 0; a < cs.length; a++) for (let b = a + 1; b < cs.length; b++) if (!this.oneWayPair(cs[a], cs[b], ends)) return false;
    return true;
  }

  /**
   * Do circuits `a` and `b` never run a piece the other way round from one another (`oneWayOf`, for one pair)? Kept by
   * the two circuits (`circuitOf` keeps each by its train's front, the track, the points and its aims: most ticks the
   * same objects) and the dead ends: one train's circuit changed, only its pairs are looked at again, not every pair.
   */
  private oneWayPair(a: Circuit, b: Circuit, ends: ReturnType<typeof deadEndsOf>): boolean {
    if (!SECTIONS_MEMO.on) return oneWayPairOf(a, b, ends);
    let byB = this.pairMemo.get(a);
    if (!byB || byB.ends !== ends) this.pairMemo.set(a, (byB = { ends, yes: new WeakMap() }));
    const hit = byB.yes.get(b);
    if (hit !== undefined) {
      if (SECTIONS_MEMO.verify) {
        SECTIONS_MEMO.hits.pair++;
        if (oneWayPairOf(a, b, ends) !== hit) throw new Error("sections memo: a pair of circuits' one-way answer differs");
      }
      return hit;
    }
    const yes = oneWayPairOf(a, b, ends);
    byB.yes.set(b, yes);
    return yes;
  }
  private readonly pairMemo = new WeakMap<Circuit, { ends: object; yes: WeakMap<Circuit, boolean> }>();

  /**
   * Is train `u` going the same way along `along` (piece → the end it's come onto by) ahead: its front on it, not heading
   * out by the end `along` comes in by (the same way, or joining it at points), and any move it holds never along it
   * the other way round? False if its front isn't on it (it may be coming onto it from elsewhere, or standing across it).
   */
  /** Did `engine`'s train turn at its line's end at a stop (`Sim.turnBackHere`) in the last `TURNED_S`? */
  private justTurned(engine: number): boolean {
    if (engine < 0) return false;
    const turn = this.sim.findCar(engine)?.train.lastTurn;
    return turn?.cause === "stop" && this.sim.ticks - turn.tick < TURNED_S * SIM_HZ;
  }
  private sameWayAhead(u: number, along: ReadonlyMap<number, number>, asker = -1): boolean {
    const t = this.sim.findCar(u)?.train;
    if (!t) return false;
    const net = this.host.drive(t);
    if (net === 0) return false;
    const f = this.front(t, net < 0);
    const piece = this.layout.getPiece(f.pieceId);
    if (!piece) return false;
    const path = getPieceDef(piece.type, piece.flipped).paths[f.pathIndex];
    let exit = f.reversed ? path.from : (path.to ?? -1);
    const e = along.get(f.pieceId);
    if (e !== undefined) {
      if (exit === e) return false;
    } else {
      // (Its front off the way: where it runs on to as the points lie, till it comes onto the way (the same way round,
      // or it's in the way) or runs out of look.)
      let at = f.pieceId;
      for (let k = 0; k < FOLLOW_LOOK; k++) {
        const n = next(this.layout, at, exit);
        if (!n) break;
        const ways = waysFrom(this.layout, n.pieceId, n.entry);
        if (ways.length === 0) break;
        const w = ways[pointsWayFrom(this.layout, n.pieceId, n.entry, ways.length)] ?? ways[0];
        const on = along.get(n.pieceId);
        if (on !== undefined) {
          if (w.exit === on) return false;
          break;
        }
        at = n.pieceId;
        exit = w.exit;
      }
    }
    const m = this.states.get(u)?.move;
    if (m) return !m.steps.some((s) => along.get(s.pieceId) === this.exitOf(s));
    // (`TAIL_AGAINST`: for an asker just turned at its line's end on through track (`Economy.turnAtLineEnds`: it faces
    // back the way trains come in), a train running in with no move (its front just into its slot, a loop road beside)
    // with any of its axles behind on the way going against it (its tail still over the points and the track the way
    // runs out by) isn't ahead the same way, it's in the way. Else the asker was let out onto it, and stood held short of
    // the points by the tail (the two-train map, netActed). For every asker it held trains a moment where the sim's
    // guards had let them roll up: dandelion -13, rowan-2 -29, rowan-3 -8 stops on 6 seeds' means.)
    if (TAIL_AGAINST && t.speed > 0 && this.justTurned(asker))
      for (const b of t.bogies) {
        const on = along.get(b.pieceId);
        if (on === undefined) continue;
        const bp = this.layout.getPiece(b.pieceId);
        if (!bp) continue;
        const bpath = getPieceDef(bp.type, bp.flipped).paths[b.pathIndex];
        // (Going out by the end the way comes in by (`along` holds entries): head on to it, as the front's test above.)
        const out = b.reversed === net > 0 ? bpath.from : (bpath.to ?? -1);
        if (out === on) {
          return false;
        }
      }
    return true;
  }

  /**
   * Is train `u`, on no line, going round a circuit with no move held, clear of a way (`along`: piece → the end it's come
   * onto by): not on it, and never running a piece of it the other way round (coming at it head on)? Then it isn't in
   * that way, though it's in the section: a ring is one section, and a train going round it non-stop would keep it for
   * good (2026-11-05, the town-ring fuzz: a routed train waiting in a loop to go round the other way stood for ever).
   * Going the same way it only ever follows, or is followed, and the sim keeps them apart.
   */
  private clearOfCircling(u: number, along: ReadonlyMap<number, number>): boolean {
    if (this.states.get(u)?.move) return false;
    const c = this.circuitOf(u);
    if (!c?.yes) return false;
    const t = this.sim.findCar(u)?.train;
    if (!t || t.bogies.some((b) => along.has(b.pieceId))) return false;
    for (const [p, e] of along) if (c.outs.has(p * 8 + e)) return false;
    return true;
  }

  /**
   * A train's way from `start` as steering would take it (the plan's way at points to its stop, a switch under it as it
   * lies), up to its stop's piece, a slot, or the end: piece → the end it comes onto it by. For a way that reaches no
   * slot (`wayOn` null), so a train going round a ring can be judged clear of it (`clearOfCircling`).
   */
  private walkAlong(st: TrainState, start: { pieceId: number; entry: number }, topo: Topology): Map<number, number> {
    const { layout } = this;
    const out = new Map<number, number>();
    const target = this.host.target(st.engine);
    const keep = this.host.keep?.(st.engine);
    const lap = this.lapFor(st.engine);
    const own = this.sim.findCar(st.engine)?.train;
    let at: { pieceId: number; entry: number } | null = start;
    for (let k = 0; at && k < SEARCH && !out.has(at.pieceId); k++) {
      out.set(at.pieceId, at.entry);
      if (at.pieceId === target || topo.slotOf.has(at.pieceId)) break;
      const ways = waysFrom(layout, at.pieceId, at.entry);
      if (ways.length === 0) break;
      let w = ways[0];
      const p = at.pieceId;
      const under = own?.bogies.find((b) => b.pieceId === p);
      if (ways.length > 1 && under) w = ways.find((x) => x.path === under.pathIndex) ?? w;
      else if (ways.length > 1) {
        const best = target < 0 ? -1 : planWay(layout, at.pieceId, at.entry, ways, target, undefined, keep?.(at.pieceId, at.entry, target), undefined, lap, this.stubsFor(own));
        w = best === -1 ? (ways[pointsWayFrom(layout, at.pieceId, at.entry, ways.length)] ?? ways[0]) : ways[best];
        w = this.outOfDeadEnd(own, at, ways, w, best === -1 ? -1 : target, lap);
      }
      at = next(layout, at.pieceId, w.exit);
    }
    return out;
  }

  /**
   * A move into a waiting point (`way`), and the single track on from it the train will take: its way's steps, the
   * waiting point, and on as steering would take it (`walkAlong`'s choice at points) through further waiting points
   * and the sections between, past its stops toward the next (the host's `lap`), up to the next place two trains can
   * pass (a loop's road, a line end or a refuge), or the end of the look: piece → the end it comes onto it by. For `comingAt`: a train on it not going the same
   * way ahead would meet it nose to nose.
   */
  private onwardStretch(st: TrainState, topo: Topology, way: Way): Map<number, number> {
    const out = this.alongOf(way.steps, topo);
    let lastPiece = -1;
    for (const p of out.keys()) lastPiece = p;
    if (lastPiece < 0) return out;
    const ways0 = waysFrom(this.layout, lastPiece, out.get(lastPiece)!);
    if (ways0.length !== 1 || ways0[0].exit < 0) return out;
    return this.walkOnward(st.engine, topo, out, next(this.layout, lastPiece, ways0[0].exit));
  }

  /**
   * On from `at` (`out` the pieces taken so far), as steering would take a train past its stops toward the next (the
   * host's `lap`), through waiting points and the sections between, up to the next place two trains can pass (a loop's
   * road, a line end or a refuge), or the end of the look (`onwardStretch`). Into `out`: piece → the end it comes onto
   * it by. `meet`: stop at the first piece of it come onto, by any end.
   */
  private walkOnward(engine: number, topo: Topology, out: Map<number, number>, at: { pieceId: number; entry: number } | null, meet?: ReadonlyMap<number, number>): Map<number, number> {
    const { layout } = this;
    const aims = this.host.lap?.(engine) ?? [this.host.target(engine)];
    let aim = 0;
    for (const p of out.keys()) if (aim < aims.length && p === aims[aim]) aim++;
    const keep = this.host.keep?.(engine);
    const lap = this.lapFor(engine);
    const own = this.sim.findCar(engine)?.train;
    for (let k = 0; at && k < SEARCH && !out.has(at.pieceId); k++) {
      const sl = topo.slotOf.get(at.pieceId);
      if (sl !== undefined && topo.slots[sl].kind !== "signal") break;
      out.set(at.pieceId, at.entry);
      if (meet?.has(at.pieceId)) break;
      if (aim < aims.length && at.pieceId === aims[aim]) aim++;
      if (aim >= aims.length) aim = 0;
      const ways = waysFrom(layout, at.pieceId, at.entry);
      if (ways.length === 0) break;
      let w = ways[0];
      if (ways.length > 1) {
        const target = aims[aim] ?? -1;
        const best = target < 0 ? -1 : planWay(layout, at.pieceId, at.entry, ways, target, undefined, keep?.(at.pieceId, at.entry, target), undefined, lap, this.stubsFor(own));
        w = best === -1 ? (ways[pointsWayFrom(layout, at.pieceId, at.entry, ways.length)] ?? ways[0]) : ways[best];
        w = this.outOfDeadEnd(own, at, ways, w, best === -1 ? -1 : target, lap);
      }
      if (w.exit < 0) break;
      at = next(layout, at.pieceId, w.exit);
    }
    return out;
  }

  /**
   * Another way on from where it leaves its slot (the points there giving more than one), into a free slot, through
   * free sections, with no train coming at it on the single track beyond (`onwardStretch`), that also reaches its stop:
   * that way (null: none). For a train whose short way round meets one coming at it: the long way, following.
   */
  private otherWayRound(st: TrainState, info: LineInfo, way: Way): Way | null {
    const start = { pieceId: st.exitPiece, entry: st.exitEntry };
    const ways = waysFrom(this.layout, start.pieceId, start.entry);
    if (ways.length < 2) return null;
    const taken = way.steps[0]?.pieceId === start.pieceId ? way.steps[0].path : -1;
    const target = this.host.target(st.engine);
    for (const w of ways) {
      if (w.path === taken || w.exit < 0) continue;
      const alt = this.wayOn(st, info, start, w.path);
      if (!alt || alt.dest < 0 || alt.dest === DEAD_END || (alt.steps[0]?.path ?? w.path) !== w.path) continue;
      if (alt.sections.some((x) => this.sectionUser(info, x, st.engine, this.alongOf(alt.steps, info.topo)) !== -1)) continue;
      const onward = this.onwardStretch(st, info.topo, alt);
      if (!onward.has(target) && !info.topo.slots[alt.dest].pieces.has(target)) continue;
      if (this.comingAt(st.engine, info, onward) !== -1 || this.comingOnto(st.engine, info, onward) !== -1) continue;
      return alt;
    }
    return null;
  }

  /** The end a step leaves its piece by (−1: a buffer). */
  private exitOf(s: Step): number {
    const piece = this.layout.getPiece(s.pieceId);
    if (!piece) return -1;
    const path = getPieceDef(piece.type, piece.flipped).paths[s.path];
    return path.from === s.entry ? (path.to ?? -1) : path.from;
  }

  /**
   * A way's steps, and on through the slot it comes to (the one road the points send it onto), as piece → the end each
   * is come onto by.
   */
  private alongOf(steps: readonly Step[], topo: Topology, intoSlot = true): Map<number, number> {
    const out = new Map<number, number>();
    for (const s of steps) if (!out.has(s.pieceId)) out.set(s.pieceId, s.entry);
    const last = steps[steps.length - 1];
    if (!last || !intoSlot) return out;
    let at = next(this.layout, last.pieceId, this.exitOf(last));
    const slot = at ? topo.slotOf.get(at.pieceId) : undefined;
    for (let k = 0; at && slot !== undefined && k < SEARCH && topo.slotOf.get(at.pieceId) === slot && !out.has(at.pieceId); k++) {
      out.set(at.pieceId, at.entry);
      const ways = waysFrom(this.layout, at.pieceId, at.entry);
      if (ways.length !== 1) break;
      at = next(this.layout, at.pieceId, ways[0].exit);
    }
    return out;
  }

  /**
   * The first other train on a way (`along`: piece → the end it's come onto by), or holding a move over it, that isn't
   * going the same way ahead (`sameWayAhead`): one coming at a train taking that way head on. −1: none.
   */
  private comingAt(engine: number, info: LineInfo, along: ReadonlyMap<number, number>): number {
    if (along.size === 0) return -1;
    for (const u of info.users) {
      if (u === engine) continue;
      const t = this.sim.findCar(u)?.train;
      const m = this.states.get(u)?.move;
      const on = !!t && t.bogies.some((b) => along.has(b.pieceId));
      if ((on || !!m?.steps.some((x) => along.has(x.pieceId))) && !this.sameWayAhead(u, along)) return u;
    }
    // (A train not working the track on it, or booked onto it (its own way), not going its way.)
    const table = this.books.now();
    for (const t of this.othersOf(info)) {
      let on = false;
      for (const p of table.piecesOf(t.id)) if (along.has(p)) on = true;
      if (on && !this.sameWayAhead(engineOf(t), along)) return engineOf(t);
    }
    return -1;
  }

  /**
   * A train moving into a waiting point, not yet on a way (`along`) but heading onto it head on: its move and on
   * from there as steering takes it (`walkOnward`) come onto a piece of it by the end `along` leaves it by. −1: none.
   * Single-line working: one running up to the far end of the single track, its next way onto it, is coming at a train
   * let in at this end as surely as one already on it (a user's maps, 2026-11-16: Rowan let into a waiting point going
   * south as engine 70 ran up to the one past the track's far end, going north; they met on it and stood for good).
   * Only one moving: one standing with a move held (at a red, in a jam of its own) isn't coming, and on a user's map
   * held two lines that ran well past it for good.
   */
  private comingOnto(engine: number, info: LineInfo, along: ReadonlyMap<number, number>): number {
    const own = this.sim.findCar(engine)?.train;
    if (along.size === 0 || !own) return -1;
    const mine = new Set(own.bogies.map((b) => b.pieceId));
    for (const u of info.users) {
      if (u === engine) continue;
      const st = this.states.get(u);
      const t = this.sim.findCar(u)?.train;
      if (!st || !t || st.topo !== info.topo || t.bogies.some((b) => along.has(b.pieceId))) continue;
      // (Moving into a waiting point: a train with no move, or one running into a loop's road or a line end, can wait
      // there; only one let into a waiting point is on its way to the single track beyond.)
      const m = st.move;
      if (t.speed < 1 || !m || m.dest < 0 || info.topo.slots[m.dest]?.kind !== "signal") continue;
      const out = this.alongOf(m.steps, info.topo);
      let last = -1;
      for (const p of out.keys()) last = p;
      const ws = last < 0 ? [] : waysFrom(this.layout, last, out.get(last)!);
      const at = ws.length === 1 && ws[0].exit >= 0 ? next(this.layout, last, ws[0].exit) : null;
      this.walkOnward(u, info.topo, out, at);
      // (Its way on comes to where this one stands first: it's held for this one (`comingAt`, its side), not coming.)
      let meets = false;
      for (const [p, entry] of out) {
        if (mine.has(p)) break;
        const e = along.get(p);
        if (e === undefined) continue;
        meets = e !== entry;
        break;
      }
      if (meets) return u;
    }
    return -1;
  }

  /**
   * The waiting points a train comes to on from `at` (as steering takes it, `walkOnward`), in order, at most `FEASIBLE_ON`:
   * up to the next place two trains can pass or turn (a loop's road, a line end), where it leaves the reckoning.
   */
  private nextWaits(engine: number, topo: Topology, at: { pieceId: number; entry: number } | null, from: number): number[] {
    const out: number[] = [];
    const own = this.sim.findCar(engine)?.train;
    if (!at || !own) return out;
    const need = trainLength(own) + ROAD_MARGIN;
    const walk = this.walkOnward(engine, topo, new Map(), at);
    // (Only those it waits in: going its signal's way, where it fits, the plain track of the waiting points just behind
    // counted too, as `wayOn` has it; a short one, or one facing the other way, it runs through.)
    let run = 0;
    let last = -1;
    for (const [p, entry] of walk) {
      const sl = topo.slotOf.get(p);
      if (sl === undefined) {
        run = 0;
        last = -1;
        continue;
      }
      if (topo.slots[sl].kind !== "signal") break;
      const s = topo.slots[sl];
      // (Going its signal's way: one facing the other way it runs through.)
      if (sl !== last && sl !== from && !!s.ways?.some((w) => w.back === connectorRef(p, entry)) && s.length + run >= need) {
        out.push(sl);
        if (out.length >= FEASIBLE_ON) break;
        run = 0;
      }
      last = sl;
      const ws = waysFrom(this.layout, p, entry);
      if (ws.length === 1) run += lengthOfPath(this.layout, p, ws[0].path);
    }
    return out;
  }

  /**
   * Can every train working the track still make its next moves, waiting point to waiting point, in some order, with
   * this one's move into `way.dest` granted? Each train's next waiting points (`nextWaits`, at most `FEASIBLE_ON`; past
   * its last it reaches a loop or a line end and is out of the reckoning), and a search over the orders they could move
   * up in (one into a waiting point only while no other is in it), for one where every train makes its moves. Asked only
   * where it can be made so now, without the move; a move refused waits where it is (a waiting point, or short of the
   * points ahead), never on points. A user's maps
   * (2026-11-16): four trains of four lines let one by one into a circuit of four waiting points none of the lines goes
   * round alone; each grant looked safe, the last wait closed the ring, and none moved again. −1: yes (or no either
   * way); else a train left unable to move.
   */
  private feasible(st: TrainState, info: LineInfo, way: Way): number {
    const topo = info.topo;
    // (Asked again and again while a train is held, nothing moved: the answer kept, by where every train is, what it's
    // granted and where it's going, and the points.)
    let key = `${st.engine}:${st.slot}:${way.dest}:${way.steps[0]?.pieceId ?? -1}:${this.layout.switchesVersion}`;
    for (const u of info.users) {
      if (u === st.engine) continue;
      const us = this.states.get(u);
      if (!us || us.topo !== topo) continue;
      key += `|${u}:${us.slot}:${us.move ? us.move.dest : "-"}:${us.exitPiece}:${us.exitEntry}:${this.host.target(u)}`;
    }
    for (const t of this.othersOf(info)) key += `|f${t.id}:${t.bogies[0]?.pieceId ?? -1}`;
    let kept = this.feasibleKept.get(topo);
    if (!kept) this.feasibleKept.set(topo, (kept = new Map()));
    const was = kept.get(key);
    if (was !== undefined) return was;
    if (kept.size > FEASIBLE_KEEP) kept.clear();
    const answer = this.feasibleNow(st, info, way);
    kept.set(key, answer);
    return answer;
  }
  private readonly feasibleKept = new WeakMap<Topology, Map<string, number>>();

  private feasibleNow(st: TrainState, info: LineInfo, way: Way): number {
    const topo = info.topo;
    const at = new Map<number, number>();
    const pending = new Map<number, number[]>();
    const taken = new Map<number, number>();
    for (const t of this.othersOf(info)) for (const b of t.bogies) {
      const sl = topo.slotOf.get(b.pieceId);
      if (sl !== undefined) taken.set(sl, -2 - t.id);
    }
    for (const u of info.users) {
      if (u === st.engine) continue;
      const us = this.states.get(u);
      if (!us || us.topo !== topo) continue;
      if (us.move && us.move.dest >= 0) {
        const out = this.alongOf(us.move.steps, topo);
        at.set(u, us.move.dest);
        pending.set(u, this.nextWaits(u, topo, this.onPast(out), us.move.dest));
      } else if (us.slot >= 0 && topo.slots[us.slot].kind === "signal") {
        at.set(u, us.slot);
        pending.set(u, us.exitPiece < 0 ? [] : this.nextWaits(u, topo, { pieceId: us.exitPiece, entry: us.exitEntry }, us.slot));
      } else if (us.slot >= 0) at.set(u, us.slot);
    }
    // (Searched over the orders they could move in, depth first, each state once, at most `FEASIBLE_STATES`: past that,
    // it's let go (no answer is no reason to hold a train).)
    const run = (with_: boolean): number => {
      const us: number[] = [];
      const lists: number[][] = [];
      const starts: number[] = [];
      for (const [u, l] of pending) {
        if (u === st.engine) continue;
        us.push(u);
        lists.push(l);
        starts.push(at.get(u) ?? -1);
      }
      if (with_) {
        us.push(st.engine);
        lists.push(this.nextWaits(st.engine, topo, this.onPast(this.alongOf(way.steps, topo)), way.dest));
        starts.push(way.dest);
      } else if (st.slot >= 0 && topo.slots[st.slot].kind === "signal") {
        us.push(st.engine);
        lists.push([way.dest, ...this.nextWaits(st.engine, topo, this.onPast(this.alongOf(way.steps, topo)), way.dest)].slice(0, FEASIBLE_ON));
        starts.push(st.slot);
      }
      // (Trains standing with nothing to look at (in a loop's road, a line end): where they stand, for good.)
      const fixed = new Map<number, number>();
      for (const [sl, u] of taken) fixed.set(sl, u);
      for (const [u, sl] of at) if (!us.includes(u)) fixed.set(sl, u);
      const n = us.length;
      const pos = (k: number, i: number) => (i === 0 ? starts[k] : i >= lists[k].length ? -1 : lists[k][i - 1]);
      const idx = new Array<number>(n).fill(0);
      // (Its next place a loop or a line end: out of the reckoning already.)
      for (let k = 0; k < n; k++) if (lists[k].length === 0) idx[k] = 1;
      const seen = new Set<string>();
      let worst = -1;
      let most = -1;
      const dfs = (): boolean => {
        const key = idx.join(",");
        if (seen.has(key)) return false;
        seen.add(key);
        if (seen.size > FEASIBLE_STATES) return true;
        let done = true;
        let left = 0;
        for (let k = 0; k < n; k++) if (idx[k] < Math.max(1, lists[k].length)) { done = false; left++; }
        if (done) return true;
        if (n - left > most) {
          most = n - left;
          worst = -1;
          for (let k = 0; k < n; k++) if (idx[k] < Math.max(1, lists[k].length)) { worst = us[k]; break; }
        }
        for (let k = 0; k < n; k++) {
          if (idx[k] >= lists[k].length) continue;
          const to = lists[k][idx[k]];
          if (fixed.has(to)) continue;
          let free = true;
          for (let j = 0; j < n && free; j++) if (j !== k && pos(j, idx[j]) === to) free = false;
          if (!free) continue;
          idx[k]++;
          if (dfs()) return true;
          idx[k]--;
        }
        return false;
      };
      return dfs() ? -1 : worst === -1 ? us[0] : worst;
    };
    const r0 = run(false);
    if (r0 !== -1) return -1;
    return run(true);
  }

  /** Where a way's steps (`alongOf`) lead on to past their last piece (the one road on), or null. */
  private onPast(out: ReadonlyMap<number, number>): { pieceId: number; entry: number } | null {
    let last = -1;
    for (const p of out.keys()) last = p;
    if (last < 0) return null;
    const ws = waysFrom(this.layout, last, out.get(last)!);
    return ws.length === 1 && ws[0].exit >= 0 ? next(this.layout, last, ws[0].exit) : null;
  }

  /** Is train `u` under way (moving, or holding a move)? */
  private underWay(u: number): boolean {
    return (this.sim.findCar(u)?.train.speed ?? 0) >= 1 || !!this.states.get(u)?.move;
  }

  /** Does train `u` stand waiting, held by sections, on `engine` (directly, or along a chain of such waits)? */
  private waitsFor(u: number, engine: number): boolean {
    const seen = new Set<number>();
    for (let x = u; !seen.has(x); ) {
      seen.add(x);
      const w = this.states.get(x);
      if (!w || w.move || !w.wait || !("engine" in w.wait)) return false;
      if (w.wait.engine === engine) return true;
      x = w.wait.engine;
    }
    return false;
  }

  /** The switch train `u` leaves loop road `slot` by. */
  private outByOf(u: number, slot: number): number {
    const st = this.states.get(u);
    if (st?.move && st.move.dest === slot) return st.move.outBy;
    return st?.outBy ?? -1;
  }

  /**
   * The train of the line (other than `engine`) holding a move through a section, or standing in it; −1 if none.
   * `along` (its way through the section, piece → the end it comes onto it by): one it may follow (`follows`) going the
   * same way ahead of it there isn't in its way, and is passed over.
   */
  private sectionUser(info: LineInfo, section: number, engine: number, along?: ReadonlyMap<number, number>, standing?: ReadonlySet<number>): number {
    for (const u of info.users) {
      if (u === engine) continue;
      // (Standing in the section with no room (`heldIn`), off its way: not in it.)
      if (along && standing && this.offWay(u, along, standing)) continue;
      // (Standing in the section off its way, waiting on it: not in its way (a user's map, 2026-11-16: Conker, turned
      // in a line end too short for it, its front out in the junction past it, waiting on Dandelion; Dandelion waiting on
      // it as the junction's user, though its way through it, one piece, was clear of Conker).)
      if (along && this.waitsHere(u, engine) && !this.sim.findCar(u)?.train.bogies.some((b) => along.has(b.pieceId))) continue;
      if (along && this.follows(info, engine, u, along) && this.sameWayAhead(u, along, engine)) continue;
      if (along && info.loose.includes(u) && this.clearOfCircling(u, along)) continue;
      // (Coming out of a dead end: a train standing outside, waiting to go in, isn't in its way unless it stands on its
      // way out (it takes a road clear of one facing it: `outOfDeadEnd`); one ahead the same way, it follows.)
      if (along && this.standing(u) && this.comingOut(engine) && this.clearOrAhead(u, along)) continue;
      // (The dispatcher's (`dispatchedWay`): its grant, not sections' own stale move (crossing 2×mix: a hand-run train
      // waited for good on the line's one section, held by the routed train's move sections last made for it).)
      const dw = DISP_SECTIONS.on ? this.host.dispatchedWay?.(u) : undefined;
      if (dw) {
        // (Where its way through the section is known (`along`), only on that: a section can be most of the map.)
        for (const p of dw) if (info.topo.sectionOf.get(p) === section && (!along || along.has(p))) return u;
        const t = this.sim.findCar(u)?.train;
        if (t && t.bogies.some((b) => info.topo.sectionOf.get(b.pieceId) === section)) return u;
        continue;
      }
      // (Its axles in the section, or a piece of it booked ahead (routing redesign step 5: `holdsIn`).)
      const t = this.sim.findCar(u)?.train;
      if (t && this.holdsIn(t.id, section, info.topo, SECTION_ALONG ? along : undefined, u)) return u;
    }
    // (A train not working the track (standing, on no line or another's), its cars there or its own way booked into it
    // (`ownWay`): in the way only on its way, once that's known (`along`). A section can be most of the map: #29,
    // "blocked by a train all the way on the other side".)
    return this.otherOn(info, (p) => info.topo.sectionOf.get(p) === section && (!along || along.has(p)));
  }

  /** Ask for the move on from its slot: true if granted (or nothing to ask). */
  private ask(st: TrainState, info: LineInfo): boolean {
    const topo = info.topo;
    // (In the refuge it stepped aside into: from here its ways go on toward its stops again. Out of it, it lets no one by.)
    if (st.aside && st.slot === st.aside.slot) st.aside = null;
    if (st.lettingBy !== -1 && !st.aside && st.slot !== st.lettingSlot) st.lettingBy = -1;
    if (st.exitPiece === -1) return true;
    // (At a waiting point whose signal the player holds at red: it asks for nothing past it, so it holds nothing
    // ahead; the sim stands it at the signal, and its card says why (signals spec §3.3, §6). Not a wait on a train.)
    const here = st.slot >= 0 ? topo.slots[st.slot] : undefined;
    const hereWay = here?.kind === "signal" ? signalWayOut(here, connectorRef(st.exitPiece, st.exitEntry)) : undefined;
    if (hereWay && this.layout.signalAt(hereWay.mark)?.held) {
      st.wait = null;
      st.waitSince = -1;
      return false;
    }
    const section = topo.sectionOf.get(st.exitPiece);
    // (Out of a waiting point straight into another slot (signals closer together than a section): a move to it, with
    // no section between.)
    if (section === undefined && topo.slotOf.get(st.exitPiece) === undefined) return true;
    if (!this.hasRoom(info, st.engine)) {
      this.hold(st, this.roomWait(st, info), "room");
      return false;
    }
    let u = section === undefined ? -1 : this.sectionUser(info, section, st.engine);
    // (The dispatcher's train (`dispatchedWay`): weighed again along its way through the section, as for a train on no line.)
    let alongD: Map<number, number> | undefined;
    if (u !== -1 && DISP_SECTIONS.on && this.host.dispatchedWay?.(u)) {
      const w = this.wayOn(st, info, { pieceId: st.exitPiece, entry: st.exitEntry });
      if (w && w.dest !== DEAD_END) {
        alongD = this.alongOf(w.steps, topo);
        u = this.sectionUser(info, section!, st.engine, alongD);
      }
    }
    // (Only trains the line has no room for standing in it: a dead end short of them; it waits here for them.)
    const short = u === -1 || section === undefined ? null : this.heldIn(info, section, st.engine);
    // (Trains on no line about: those in it going its way ahead of it, it may follow (`follows`).)
    let along: Map<number, number> | undefined;
    let ahead: Way | null = null;
    // (Rule 3 (§4.6): its way into the slot it goes to all one-way for the network, a train ahead going its way it
    // follows. Only then is its way weighed for it: else as before, the section whole.)
    if (u !== -1 && !short && RULE3 && info.users.includes(u) && this.rule3On(info)) {
      const w = this.wayOn(st, info, { pieceId: st.exitPiece, entry: st.exitEntry });
      if (w && w.dest !== DEAD_END) {
        const al = this.alongOf(w.steps, topo);
        if (this.oneWayAlong(info, al)) {
          ahead = w;
          along = al;
          u = this.sectionUser(info, section!, st.engine, along);
        }
      }
    }
    if (u !== -1 && !short && !along && (this.mayFollow(info, st.engine, u) || this.comingOut(st.engine) || !info.users.includes(u) || this.waitsHere(u, st.engine))) {
      ahead = this.wayOn(st, info, { pieceId: st.exitPiece, entry: st.exitEntry });
      if (ahead && ahead.dest !== DEAD_END) {
        along = this.alongOf(ahead.steps, topo);
        u = this.sectionUser(info, section!, st.engine, along);
      } else if (!ahead && (info.loose.includes(u) || this.comingOut(st.engine) || !info.users.includes(u))) {
        // (Its way reaches no slot (its stop on a ring): walked to its stop, for a train on no line going round there
        // to be in its way only if it's on it, or comes at it head on: `clearOfCircling`.)
        along = this.walkAlong(st, { pieceId: st.exitPiece, entry: st.exitEntry }, topo);
        u = this.sectionUser(info, section!, st.engine, along);
      }
    }
    if (u !== -1 && !short) {
      if (this.stepAside(st, info, u)) return true;
      this.hold(st, { kind: "section", engine: u });
      return false;
    }
    const way = ahead ?? this.wayOn(st, info, { pieceId: st.exitPiece, entry: st.exitEntry }, -1, short);
    if (short && way?.dest !== DEAD_END) {
      // (Its way doesn't run into them (standing, with no room or not on the line): they're not in its way. Any other
      // train on it, or coming, is: #29, a train parked across the map held every move through the one big section.)
      const v = way ? this.sectionUser(info, section!, st.engine, along ?? this.alongOf(way.steps, topo), short) : u;
      if (v !== -1) {
        this.hold(st, { kind: "section", engine: v });
        return false;
      }
    }
    // A dead end ahead (a train its line has no room for in the way): it waits here, in its slot, for that train.
    if (way?.dest === DEAD_END) return this.deadEndWait(st, info, way);
    // (Running through a loop that's no passing place: the sections beyond it must be free too.)
    if (way && way.dest !== -1)
      for (const x of way.sections) {
        const v = x === section ? -1 : this.sectionUser(info, x, st.engine, along ?? (info.loose.length > 0 || (info.oneWay && this.circling(st.engine)) || this.oneWayWay(info, way) ? (along = this.alongOf(way.steps, topo)) : undefined));
        if (v !== -1) {
          this.hold(st, { kind: "section", engine: v });
          return false;
        }
      }
    // (No slot ahead on this way: not one of the line's ways; left alone.)
    if (!way) return true;
    if (way.dest === -1) {
      if (this.stepAside(st, info, way.blockedBy)) return true;
      this.hold(st, { kind: "slot", engine: way.blockedBy }, way.policy ?? null);
      return false;
    }
    // (A loop's last free road is kept for a train coming the other way: `lastRoadFor`.)
    const other = this.lastRoadFor(st, info, way);
    if (other !== -1) {
      this.hold(st, { kind: "section", engine: other }, "last-road");
      return false;
    }
    // (Round its line's lap, into a dead end off the ring: after any line-mate still going round the other way, which
    // turns there to go round with it (`lapYield`).)
    const against = this.lapYield(st, info, way);
    if (against !== -1) {
      this.hold(st, { kind: "slot", engine: against }, "lap");
      return false;
    }
    // (Single-line working through waiting points: into a signal's waiting point only while no train comes at it along
    // the single track on from there, to the next place two trains can pass (`onwardStretch`). Waiting points let
    // trains follow one another; they're no place to pass. Two let in from either end of a stretch met nose to nose:
    // a user's map, 2026-11-16, nine lines sharing track, Rowan and engine 70 in waiting points side by side, for good.)
    if (info.topo.slots[way.dest]?.kind === "signal") {
      const onward = this.onwardStretch(st, info.topo, way);
      let v = this.comingAt(st.engine, info, onward);
      if (v === -1) v = this.comingOnto(st.engine, info, onward);
      if (v !== -1) {
        // (The other way round, where the points it leaves by give one that also reaches its stop: it follows round
        // behind, not meeting it (`otherWayRound`).)
        const alt = this.otherWayRound(st, info, way);
        if (alt && this.grant(st, alt, info)) return true;
        if (this.stepAside(st, info, v)) return true;
        this.hold(st, { kind: "section", engine: v }, "single-line");
        st.stretch = onward;
        return false;
      }
    }
    // (Not a move after which the trains about could no longer all make their next moves: `feasible`.)
    if (info.topo.slots[way.dest]?.kind === "signal") {
      const stuck = this.feasible(st, info, way);
      if (stuck !== -1) {
        this.hold(st, { kind: "section", engine: stuck }, "feasible");
        return false;
      }
    }
    // (First come, first served: a train that has waited long for this stretch or this loop goes first.)
    const first = this.firstCome(st, info, way);
    if (first !== -1) {
      this.hold(st, { kind: "section", engine: first }, "first-come");
      return false;
    }
    return this.grant(st, way, info);
  }

  /**
   * Stepping aside (the user's A1, 2026-11-13): held for `by`, a train coming at it head on along its way, it's sent
   * instead into a free refuge of its line (`refugesOf`: a spare siding or platform) its way runs past, turns at the
   * buffer there, and waits for `by` to pass. Granted: true. Only where it can run in going the way it faces (a refuge
   * off facing points), and the stretch to it is free.
   */
  private stepAside(st: TrainState, info: LineInfo, by: number, from?: { pieceId: number; entry: number; path: number }): boolean {
    const start = from ?? (st.exitPiece >= 0 ? { pieceId: st.exitPiece, entry: st.exitEntry, path: -1 } : null);
    if (by < 0 || st.aside || !start) return false;
    const lineId = this.host.lineOf(st.engine);
    const own = this.sim.findCar(st.engine)?.train;
    if (lineId < 0 || !own) return false;
    // (Only refuges both ways can run into (`bothWaysIn`): off plain points the train boxed in past it is the user's
    // decision 4, a convoy into a dead end, said stuck (boxed.ts; fuzz seed 125's layout). Most lines have none: then
    // nothing more is looked at, as this runs each time a train is held.)
    const refuges = this.refugesOf(lineId, info.topo, trainLength(own));
    if (refuges.length === 0) return false;
    const other = this.sim.findCar(by)?.train;
    if (!other || !this.headingAt(other, own)) return false;
    for (const r of refuges) {
      if (this.slotUser(info, r, st.engine) !== -1) continue;
      st.aside = { slot: r, piece: this.innerOf(info.topo.slots[r]), by };
      const way = this.wayOn(st, info, { pieceId: start.pieceId, entry: start.entry }, start.path);
      // (Its way to the refuge free: no other train of the line on it (in a section, the one it's in counts only ahead).)
      const ahead = new Set(way?.steps.map((x) => x.pieceId) ?? []);
      const clear = !!way && (from ? !info.users.some((u) => u !== st.engine && this.sim.findCar(u)?.train.bogies.some((b) => ahead.has(b.pieceId) && !own.bogies.some((o) => o.pieceId === b.pieceId))) : way.sections.every((x) => this.sectionUser(info, x, st.engine) === -1));
      if (way && way.dest === r && clear && this.grant(st, way, info)) {
        st.lettingBy = by;
        st.lettingSlot = r;
        st.lettingAt = this.sim.ticks;
        st.lettingFrom = this.states.get(by)?.slot ?? -1;
        return true;
      }
      st.aside = null;
    }
    return false;
  }

  /** In the refuge it stepped aside into, turned at its buffer, the train it lets by not yet gone on from where it waited. */
  private waitsAside(st: TrainState, train: Train): boolean {
    if (st.lettingBy === -1 || st.slot !== st.lettingSlot || st.lettingAt === undefined) return false;
    if (!train.lastTurn || train.lastTurn.tick < st.lettingAt) return false;
    const by = this.states.get(st.lettingBy);
    if (!by || !this.sim.findCar(st.lettingBy)) return false;
    return by.slot === st.lettingFrom && by.slot !== -1;
  }

  /** Does train `t` (driving), going on as the points lie, come onto a piece train `to` stands on, within `SEARCH` pieces? */
  private headingAt(t: Train, to: Train): boolean {
    const mine = new Set(to.bogies.map((b) => b.pieceId));
    const f = this.front(t, this.host.drive(t) < 0);
    const piece = this.layout.getPiece(f.pieceId);
    if (!piece) return false;
    const path = getPieceDef(piece.type, piece.flipped).paths[f.pathIndex];
    let at = { p: f.pieceId, exit: f.reversed ? path.from : (path.to ?? -1) };
    for (let i = 0; i < SEARCH; i++) {
      const n = next(this.layout, at.p, at.exit);
      if (!n) return false;
      if (mine.has(n.pieceId)) return true;
      const w = waysFrom(this.layout, n.pieceId, n.entry, LIES)[0];
      if (!w || w.exit < 0) return false;
      at = { p: n.pieceId, exit: w.exit };
    }
    return false;
  }


  /**
   * The swap planner (`swap-planner.ts`): a line whose trains have all stood held for one another `SWAP_AFTER`, with
   * none but its own on its track, is searched once (the dispatcher oracle from where they stand). If every one of its
   * trains can keep coming to its stops, the plan takes the line over: one train moves at a time, to where the plan
   * says it rests next, steered its way (`steerHint`), the others standing still; then the next. The cap for this train
   * (null: not a line the planner has; its rules as always). A plan goes when the track, the line's trains or their
   * places stop matching it (then the line's rules again, and a new plan only after `SWAP_RETRY`).
   */
  private swapReach(st: TrainState, info: LineInfo, train: Train, front: Cursor): number | null {
    const lineId = this.host.lineOf(st.engine);
    if (lineId < 0) return null;
    let sw = this.swaps.get(lineId);
    if (sw && (sw.revision !== this.layout.revision || sw.engines.join(",") !== info.engines.join(",") || info.loose.length > 0 || this.sim.trainCount > info.userTrains.size)) {
      this.swaps.delete(lineId);
      sw = undefined;
    }
    if (!sw) {
      // (A search under way: a slice of it a tick (`SWAP_SLICE` states), off the frame; the line's rules meanwhile.)
      let search = this.swapSearches.get(lineId);
      if (search && (search.revision !== this.layout.revision || search.engines !== info.engines.join(",") || !this.stalledForSwap(info))) {
        this.swapSearches.delete(lineId);
        search = undefined;
      }
      if (!search) {
        if (!this.stalledForSwap(info)) return null;
        const tried = this.swapTried.get(lineId);
        // (Again only a while after a search that found no plan: one that ran out, a new one from where they stand.)
        // (After one that found no plan, not again while nothing's changed: the track, the line's trains, where they stand.
        // A line held for want of room stands so for good, and a search each `SWAP_RETRY` was a phone's 2 ms a tick for
        // 5-15 s of every 30.)
        const sig = this.swapSig(info);
        if (tried && tried.failed && tried.revision === this.layout.revision && (tried.sig === sig || this.sim.ticks - tried.at < SWAP_RETRY)) return null;
        this.swapTried.set(lineId, { revision: this.layout.revision, at: this.sim.ticks, failed: false, sig });
        const stops = this.host.stopPieces(lineId);
        const trains = info.engines.map((e) => {
          const t = this.sim.findCar(e)!.train;
          return { elems: elemsByLength(this.layout, t), stops: [...stops], length: trainLength(t) };
        });
        search = { s: swapSearch(this.layout, trains), revision: this.layout.revision, engines: info.engines.join(","), tick: -1, searched: false, done: false };
        this.swapSearches.set(lineId, search);
      }
      if (search.tick !== this.sim.ticks) {
        search.tick = this.sim.ticks;
        // (Searched: then the answer, a slice a tick too.)
        if (!search.searched) search.searched = search.s.step(SWAP_SLICE);
        else search.done = search.s.finishStep(SWAP_SLICE * 40);
      }
      if (!search.done) return null;
      this.swapSearches.delete(lineId);
      const plan = planOf(search.s, info.engines.length);
      if (!plan) {
        const tried = this.swapTried.get(lineId);
        if (tried) tried.failed = true;
        return null;
      }
      sw = { plan, engines: [...info.engines], revision: this.layout.revision, at: 0, moves: [], targets: info.engines.map((e) => this.host.target(e)), served: info.engines.map(() => this.sim.ticks) };
      this.swaps.set(lineId, sw);
    }
    // (A train come to its stop since: served now; the order goes by who's waited longest.)
    for (let k = 0; k < sw.engines.length; k++) {
      const tg = this.host.target(sw.engines[k]);
      if (tg !== sw.targets[k]) {
        sw.targets[k] = tg;
        sw.served[k] = this.sim.ticks;
      }
    }
    // (No train of it come to a stop for `SWAP_STUCK`: the plan isn't working (it can't be followed where it stands). Given
    // up as a search that found no plan: the line's own rules again, and its stall said. Else the line stood held for
    // good with nothing said: a plain line of two trains, taken, delivered nothing in ten minutes.)
    if (this.sim.ticks - Math.max(...sw.served) > SWAP_STUCK) {
      this.swaps.delete(lineId);
      const tried = this.swapTried.get(lineId);
      if (tried) {
        tried.failed = true;
        tried.at = this.sim.ticks;
        tried.sig = this.swapSig(info);
      }
      return null;
    }
    // (Those not moving at rest: where they'd all be once the moves under way are done, and the next moves for those
    // free to go. A look a quarter second at most.)
    if (sw.moves.length < sw.engines.length && this.sim.ticks - sw.at >= SWAP_LOOK) {
      sw.at = this.sim.ticks;
      const idle = sw.engines.filter((e) => !sw!.moves.some((m) => m.engine === e));
      if (idle.every((e) => (this.sim.findCar(e)?.train.speed ?? 0) < 1) && !this.startSwapMoves(sw) && sw.moves.length === 0) {
        this.swaps.delete(lineId);
        return null;
      }
    }
    if (sw.moves.length === 0) return train.speed >= 1 ? Infinity : 0;
    // (The plan has the line: no move of the line's own rules kept, so the router lets go points it held for one (a train
    // standing by the points held them against the one the plan sends over them).)
    this.dropMove(st);
    const mv = sw.moves.find((x) => x.engine === st.engine);
    // (Not one of the moves: it stands where it is, for those moving.)
    if (!mv) {
      const by = sw.moves[0].engine;
      if (!st.wait || !("engine" in st.wait) || st.wait.engine !== by) this.hold(st, { kind: "slot", engine: by }, "swap");
      return 0;
    }
    st.wait = null;
    st.waitSince = -1;
    const done = () => {
      sw!.moves.splice(sw!.moves.indexOf(mv), 1);
      return 0;
    };
    if (mv.turn) {
      // (Turning round at the end of the line ahead (or behind a train standing at it: `turnsNose`): done once its front is
      // where the plan has it, or it has turned since the move began, by the sim's own count.)
      const f = elemsByLength(this.layout, train);
      const tf = mv.to.e[mv.to.e.length - 1];
      const turned = !!train.lastTurn && train.lastTurn.tick >= mv.began;
      if ((f.length > 0 && f[f.length - 1].p === tf.p && f[f.length - 1].ex === tf.ex) || turned) return done();
      return Infinity;
    }
    // (Running to where it rests: its front at the plan's front piece's end, short by the plan's `fs`.)
    const lead = this.host.drive(train) < 0 ? train.cars[train.cars.length - 1] : train.cars[0];
    const way = mv.way!;
    const i = way.pieces.indexOf(front.pieceId);
    let d = lengthOfPath(this.layout, front.pieceId, front.pathIndex) - front.s;
    for (let j = i + 1; j < way.pieces.length && i >= 0; j++) d += way.lengths[j];
    // (Short of the piece's end as a held train stands (`STAND_SHORT`): its car's nose clear of the points beyond.)
    d -= mv.to.fs + CAR_SPECS[lead.kind].bogieInset + STAND_SHORT;
    if (i < 0) d = 0;
    if (train.speed < 1 && (d <= 3 || this.sim.heldBy(train.id) !== null)) return done();
    return d > 0 ? d + STAND_SHORT : 0;
  }

  /**
   * The plan's next moves from where the line's trains stand: the first (`runFrom`), and with it those after it of other
   * trains on track none of them touches (where they stand, the way they run, where they rest), so they go together; the
   * order they'd go in then makes no odds. False: no state for where they stand, or no move.
   */
  private startSwapMoves(sw: SwapState): boolean {
    // (A train moving counts as where its move rests it.)
    const now = sw.engines.map((e) => sw.moves.find((m) => m.engine === e)?.to ?? this.planTrainOf(this.sim.findCar(e)!.train));
    const ahead = now.map((t) => {
      const f = t.e[t.e.length - 1];
      const n = f && f.ex >= 0 ? next(this.layout, f.p, f.ex) : null;
      const w = n ? waysFrom(this.layout, n.pieceId, n.entry, () => true)[0] : undefined;
      return n && w ? { p: n.pieceId, en: n.entry, ex: w.exit } : null;
    });
    let at = stateOf(sw.plan, now, ahead);
    if (at < 0) return false;
    const order = sw.engines.map((_, k) => k).sort((a, b) => sw.served[a] - sw.served[b] || a - b);
    const used = new Set<number>();
    for (const x of sw.moves) for (const p of x.touches) used.add(p);
    const before = sw.moves.length;
    for (let n = 0; n < sw.engines.length; n++) {
      const r = runFromAt(sw.plan, at, sw.targets, order);
      const m = r?.m;
      if (!r || !m || sw.moves.some((x) => x.k === m.k)) break;
      const mover = this.sim.findCar(sw.engines[m.k])!.train;
      const way = m.turn ? null : this.swapWay(mover, m);
      if (!m.turn && !way) break;
      const touches = new Set<number>([...mover.bogies.map((b) => b.pieceId), ...m.to.e.map((x) => x.p), ...(way?.pieces ?? [])]);
      if ((n > 0 || before > 0) && [...touches].some((p) => used.has(p))) break;
      for (const p of touches) used.add(p);
      sw.moves.push({ ...m, engine: sw.engines[m.k], way, began: this.sim.ticks, touches });
      // (On from the state that move leads to, for the next one.)
      if (r.s < 0) break;
      at = r.s;
    }
    return sw.moves.length > before || before > 0;
  }

  /** Have all a line's trains stood held for one another `SWAP_AFTER`, with none but its own on its track? */
  private stalledForSwap(info: LineInfo, after = SWAP_AFTER): boolean {
    if (!this.swapShape(info)) return false;
    const now = this.sim.ticks;
    for (const e of info.engines) {
      const st = this.states.get(e);
      const t = this.sim.findCar(e)?.train;
      if (!st || !t || !st.wait || st.waitSince < 0 || now - st.waitSince < after || t.speed >= 1) return false;
    }
    return true;
  }

  /**
   * Could the swap planner take this train's line, as it's laid (its trains all its own, a spare end to trade places
   * through, no signals)? Whether they're stalled aside (`stalledForSwap`). The dispatcher hands such a line over
   * (`HANDOFF`), and only such.
   */
  couldSwap(engine: number): boolean {
    const lineId = this.host.lineOf(engine);
    if (lineId < 0) return false;
    const info = this.line(lineId);
    return info.engines.includes(engine) && this.swapShape(info);
  }

  /**
   * Has this train's line a spare end to step aside into (no industry, none of its stops: the user's A1), and no signals
   * laid? The dispatcher hands a stalled stretch to sections' stepping aside then (`ASIDE`).
   */
  couldStepAside(engine: number): boolean {
    const lineId = this.host.lineOf(engine);
    if (lineId < 0 || (this.layout.signalCount > 0 && !ASIDE_SIG)) return false;
    return this.hasSpareEnd(lineId, this.line(lineId).topo);
  }

  /** Is this train stepped aside, or letting another by from where it waits (`ASIDE`'s hand back waits for it)? */
  asideNow(engine: number): boolean {
    const st = this.states.get(engine);
    return !!st && (st.aside !== null || st.lettingBy !== -1);
  }

  /** Did the swap planner search this train's line, as the track is laid now, and find no plan (`HANDOFF`)? */
  swapFailed(engine: number): boolean {
    const lineId = this.host.lineOf(engine);
    const tried = lineId < 0 ? undefined : this.swapTried.get(lineId);
    return !!tried && tried.failed && tried.revision === this.layout.revision;
  }

  /** `stalledForSwap`'s shape: its line's trains, its ends and signals; not yet whether they're stalled. */
  private swapShape(info: LineInfo): boolean {
    if (info.engines.length < 2 || info.loose.length > 0 || this.sim.trainCount > info.userTrains.size || info.users.length !== info.engines.length) return false;
    // (With a spare end to trade places through (no industry on it, none of the line's stops: the plan's `spareEnd`, the
    // user's A1); or a line with no passing loop its room rule holds a train of: the planner overrules that only where
    // its search finds every train delivering, taking turns at the ends (the user's yes, 2026-11-14; fuzz seed 19).
    // Found no such plan, the hold stands, its card saying lay a loop, and Stalls say so as before. Not with loops: a
    // search there is big (the cap, 20 000 states, and nothing found: sections-qa's put-downs on loop roads ran on for
    // minutes), and a loop is the card's fix.)
    // (Nor where a loop's pinned so it's no passing place: the plan throws points as it likes, pins or not (QA's j_pin2:
    // the planner took it, and the line delivered nothing).)
    const lineId0 = this.host.lineOf(info.engines[0]);
    // (And three line ends at least, as fuzz seed 19's: on a plain line's two the trains could only shuttle nose to
    // tail, and a loop is what it wants, as the card says.)
    let ends = 0;
    for (const sl of info.topo.slots) if (sl.kind === "end") ends++;
    const roomHeld = ends >= 3 && info.managed && info.loops === 0 && !(this.loopCount.get(lineId0)?.pinnedLoop ?? false) && info.engines.some((e) => !info.admitted.has(e));
    if (!roomHeld && !this.hasSpareEnd(lineId0, info.topo)) return false;
    // (Nor with signals laid: the plan doesn't heed them (a train held at a green one, the signal fuzz).)
    return this.layout.signalCount === 0;
  }

  /** Has the line a spare end: a line end with no industry on it (no depot piece) and none of its stops (the plan's `spareEnd`)? */
  private hasSpareEnd(lineId: number, topo: Topology): boolean {
    const key = `${lineId}|${this.layout.revision}`;
    let m = this.spareCache.get(topo);
    const hit = m?.get(key);
    if (hit !== undefined) return hit;
    const stops = new Set(this.host.stopPieces(lineId));
    let any = false;
    for (const sl of topo.slots) {
      if (sl.kind !== "end") continue;
      let spare = true;
      for (const p of sl.pieces) if (stops.has(p) || this.layout.getPiece(p)?.type.startsWith("depot")) spare = false;
      if (spare) any = true;
    }
    if (!m) this.spareCache.set(topo, (m = new Map()));
    m.set(key, any);
    return any;
  }
  private readonly spareCache = new WeakMap<Topology, Map<string, boolean>>();

  /** A train as the plan has it: its pieces by its length, and how far short of its front piece's end it stands. */
  private planTrainOf(t: Train): PlanTrain {
    const e = elemsByLength(this.layout, t);
    const f = this.front(t, this.host.drive(t) < 0);
    const lead = this.host.drive(t) < 0 ? t.cars[t.cars.length - 1] : t.cars[0];
    const fs = Math.max(0, lengthOfPath(this.layout, f.pieceId, f.pathIndex) - f.s - CAR_SPECS[lead.kind].bogieInset);
    return { e, fs: Math.round(fs) };
  }

  /**
   * The way a train goes for a planned move: from its front to the plan's front piece, come onto by the plan's end (the
   * shortest such way through any points), as the router's follow test and aim; null if none within `SEARCH` pieces.
   */
  private swapWay(t: Train, m: PlannedMove): SwapWay | null {
    const { layout } = this;
    const f = this.front(t, this.host.drive(t) < 0);
    const piece = layout.getPiece(f.pieceId);
    if (!piece) return null;
    const path = getPieceDef(piece.type, piece.flipped).paths[f.pathIndex];
    const goal = m.to.e[m.to.e.length - 1];
    const pieces = [f.pieceId];
    const lengths = [lengthOfPath(layout, f.pieceId, f.pathIndex)];
    const paths = [f.pathIndex];
    if (f.pieceId === goal.p) return this.swapWayOf(pieces, paths, lengths, goal.p);
    // (Breadth first over (piece, end come in by): each kept with the one before it and the road taken there.)
    const from = new Map<number, { prev: number; p: number; via: number }>();
    const queue: { p: number; en: number; key: number }[] = [];
    const n0 = next(layout, f.pieceId, f.reversed ? path.from : (path.to ?? -1));
    if (!n0) return null;
    queue.push({ p: n0.pieceId, en: n0.entry, key: n0.pieceId * 8 + n0.entry });
    from.set(queue[0].key, { prev: -1, p: n0.pieceId, via: -1 });
    for (let qi = 0; qi < queue.length && qi < SEARCH * 4; qi++) {
      const q = queue[qi];
      for (const w of waysFrom(layout, q.p, q.en)) {
        if (q.p === goal.p && q.en === goal.en) {
          // (Arrived: back along the way, each piece with the road taken on it.)
          const back: { p: number; path: number }[] = [{ p: q.p, path: w.path }];
          let k = q.key;
          while (from.get(k)!.prev !== -1) {
            const r = from.get(k)!;
            const prev = from.get(r.prev)!;
            back.push({ p: prev.p, path: r.via });
            k = r.prev;
          }
          back.reverse();
          for (const b of back) {
            pieces.push(b.p);
            paths.push(b.path);
            lengths.push(lengthOfPath(layout, b.p, b.path));
          }
          return this.swapWayOf(pieces, paths, lengths, goal.p);
        }
        if (w.exit < 0) continue;
        const n = next(layout, q.p, w.exit);
        if (!n) continue;
        const key = n.pieceId * 8 + n.entry;
        if (from.has(key)) continue;
        from.set(key, { prev: q.key, p: n.pieceId, via: w.path });
        queue.push({ p: n.pieceId, en: n.entry, key });
      }
    }
    return null;
  }

  private swapWayOf(pieces: number[], paths: number[], lengths: number[], aim: number): SwapWay {
    const on = new Set(pieces.map((p, i) => p * 8 + paths[i]));
    return { pieces, lengths, aim, follow: (p, path) => on.has(p * 8 + path) };
  }

  /** The swap planner's move for this engine, if it's the one moving. */
  private swapMoveOf(engine: number): SwapMove | null {
    if (this.swaps.size === 0) return null;
    const lineId = this.host.lineOf(engine);
    return lineId < 0 ? null : (this.liveSwap(lineId)?.moves.find((m) => m.engine === engine) ?? null);
  }

  /**
   * The swap planner's plan for a line, if it still holds: every train it was made for still on the line. `swapReach`
   * gives a plan up as the line's trains change, but only while it manages the line; one of two trains taken off (the
   * goals play-through's harness picked the people train up), the line was no longer managed and the plan stayed,
   * steering the other to the stop it was moving to then (`steerHint`) for good: it ran round at full speed for 137
   * minutes and never came to its next stop (2026-11-16).
   */
  private liveSwap(lineId: number): SwapState | undefined {
    const sw = this.swaps.get(lineId);
    if (!sw || sw.engines.every((e) => this.host.lineOf(e) === lineId && this.sim.findCar(e))) return sw;
    this.swaps.delete(lineId);
    return undefined;
  }

  /**
   * Is the swap planner looking for a way through for this engine's line, or taking it through one? Then its trains
   * aren't stuck (`Stalls`): they wait their turn in the plan.
   */
  swapping(engine: number): boolean {
    if (this.swaps.size === 0 && this.swapSearches.size === 0) return false;
    const lineId = this.host.lineOf(engine);
    return lineId >= 0 && (!!this.liveSwap(lineId) || this.swapSearches.has(lineId));
  }

  /**
   * Is the swap planner taking this train's line through, looking for a way, or about to (every train of a line it can
   * take standing in a wait, and it hasn't tried since the track changed, or not lately): a stall isn't said for it
   * then (stalls.ts; the user's (a), 2026-11-14). Tried and no plan found, it's said as before.
   */
  swapHolds(engine: number): boolean {
    if (!this.enabled) return false;
    if (this.swapping(engine)) return true;
    const lineId = this.host.lineOf(engine);
    if (lineId < 0) return false;
    const info = this.line(lineId);
    if (!info.engines.includes(engine) || !this.stalledForSwap(info, 0)) return false;
    // (Only till the planner should have started (`SWAP_AFTER` from when the last of them began waiting, and a little):
    // not started by then (a train turning, say, never asks it), the stall is said as before. Else held off for good,
    // a stall a test waited for was never said.)
    let since = -Infinity;
    for (const e of info.engines) since = Math.max(since, this.states.get(e)?.waitSince ?? -Infinity);
    if (this.sim.ticks - since > SWAP_AFTER + SWAP_GRACE) return false;
    const tried = this.swapTried.get(lineId);
    return !(tried && tried.failed && tried.revision === this.layout.revision && (tried.sig === this.swapSig(info) || this.sim.ticks - tried.at < SWAP_RETRY));
  }

  /** May this train turn round nose to nose with one standing at the end of the line: the swap planner's turn. */
  turnsNose(train: Train): boolean {
    if (this.swaps.size === 0) return false;
    const e = engineOf(train);
    return this.swapMoveOf(e)?.turn ?? false;
  }

  private readonly swaps = new Map<number, SwapState>();
  private readonly swapTried = new Map<number, { revision: number; at: number; failed: boolean; sig: string }>();

  /** Where a line's trains stand, for the planner's tries (`swapTried`): each engine and its front piece and path. */
  private swapSig(info: LineInfo): string {
    let sig = "";
    for (const e of info.engines) {
      const t = this.sim.findCar(e)?.train;
      const b = t?.bogies[0];
      sig += `${e}:${b ? b.pieceId * 8 + b.pathIndex : -1};`;
    }
    return sig;
  }
  private readonly swapSearches = new Map<number, { s: OracleSearch; revision: number; engines: string; tick: number; searched: boolean; done: boolean }>();

  /** A refuge's innermost piece (its buffer's neighbour, else any of its pieces): what a train stepping aside aims for. */
  private innerOf(slot: Slot): number {
    let any = -1;
    for (const p of slot.pieces) {
      any = p;
      const piece = this.layout.getPiece(p);
      if (!piece) continue;
      const def = getPieceDef(piece.type, piece.flipped);
      for (let c = 0; c < def.connectors.length; c++) {
        const n = next(this.layout, p, c);
        if (!n || this.layout.getPiece(n.pieceId)?.type.startsWith("buffer")) return p;
      }
    }
    return any;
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
   * A passing loop's last free road, kept for a train coming the other way (docs/agents/routing-cases.md, fix 2): `way`
   * takes the last free road of a loop whose every other road holds a train going the same way (it leaves by the same
   * switch), while another of the line's trains wants that loop from the other side. Then the loop would be full one
   * way and the other train could never pass (fuzz seeds 111, 126, 165): hold for it (its engine; −1: go).
   */
  private lastRoadFor(st: TrainState, info: LineInfo, way: Way): number {
    const topo = info.topo;
    if (way.dest < 0) return -1;
    const d = topo.slots[way.dest];
    if (d?.kind !== "road" || way.outBy < 0) return -1;
    const roads = topo.loops[d.loop].roads;
    for (const r of roads) {
      if (r === way.dest) continue;
      // (Each other road: a train of the line in it (or going to it) leaving by the same switch.)
      let same = false;
      const pieces = topo.slots[r].pieces;
      for (const u of info.users) {
        if (u === st.engine) continue;
        const w = this.states.get(u);
        const t = this.sim.findCar(u)?.train;
        if (!t) continue;
        const inIt = t.bogies.some((b) => pieces.has(b.pieceId));
        if (w?.move && w.move.dest === r) same = w.move.outBy === way.outBy;
        else if (inIt) same = this.headsTo(t, [topo.loops[d.loop].a, topo.loops[d.loop].b]) === way.outBy;
        else continue;
        break;
      }
      if (!same) return -1;
    }
    const loop = topo.loops[d.loop];
    for (const u of info.users) {
      // (Not for one that waits, by way of others or not, on this one: holding for it would be a ring of waits.)
      if (u === st.engine || this.waitsFor(u, st.engine)) continue;
      const t = this.sim.findCar(u)?.train;
      // (Outside the loop, coming at it by the switch this one leaves by.)
      if (t && !t.bogies.some((b) => roads.some((r) => topo.slots[r].pieces.has(b.pieceId)) || b.pieceId === loop.a || b.pieceId === loop.b) && this.headsTo(t, [loop.a, loop.b]) === way.outBy) {
        return u;
      }
      const w = this.states.get(u);
      if (!w || w.move || w.exitPiece < 0 || (w.slot >= 0 && roads.includes(w.slot))) continue;
      const theirs = this.wayOn(w, info, { pieceId: w.exitPiece, entry: w.exitEntry });
      if (!theirs || theirs.dest < 0 || theirs.dest === DEAD_END) continue;
      const td = topo.slots[theirs.dest];
      if (td?.kind === "road" && td.loop === d.loop && theirs.outBy >= 0 && theirs.outBy !== way.outBy) return u;
    }
    return -1;
  }

  /** Which of `ends` (switches) a train comes to first going forwards, points as set (−1: none within 12 pieces). */
  private headsTo(t: Train, ends: readonly number[]): number {
    const d = this.host.drive(t) < 0 ? -1 : 1;
    const lead = d > 0 ? t.bogies[0] : t.bogies[t.bogies.length - 1];
    const rev = d > 0 ? lead.reversed : !lead.reversed;
    let p = lead.pieceId;
    const piece = this.layout.getPiece(p);
    if (!piece) return -1;
    const path = getPieceDef(piece.type, piece.flipped).paths[lead.pathIndex];
    let exit = rev ? path.from : (path.to ?? -1);
    for (let i = 0; i < 12; i++) {
      if (ends.includes(p)) return p;
      const n = next(this.layout, p, exit);
      if (!n) return -1;
      p = n.pieceId;
      const ways = waysFrom(this.layout, p, n.entry);
      if (ways.length === 0) return -1;
      exit = ways[0].exit;
    }
    return -1;
  }

  /**
   * First come, first served (routing spec §5 rule 4, for sections and slots): a train of the line's network that has
   * stood waiting at its slot's end `FIRST_COME_S` or more, and longer than this one, keeps what it waits for: the
   * sections of its way and the loop (or line end) it goes to. A later ask for any of them waits for it (−1: none such).
   * Without this a train going round non-stop could take the one free loop road each time it came by, and one waiting
   * for that road stood for good (`ringLinesBothWays`). Not for one that waits, by way of others or not, for this one,
   * nor one whose way runs into the slot this one stands in: then this one must go first.
   */
  private firstCome(st: TrainState, info: LineInfo, way: Way): number {
    if (!this.fair) return -1;
    // (Only between trains on passing loops' roads, for a loop road: what one going round non-stop takes each time.)
    const topo = info.topo;
    if (st.slot < 0 || topo.slots[st.slot]?.kind !== "road" || way.dest < 0 || topo.slots[way.dest]?.kind !== "road") return -1;
    const now = this.sim.ticks;
    const mine = st.wait && st.waitSince >= 0 ? st.waitSince : now;
    let best = -1;
    let bestSince = Infinity;
    for (const u of info.users) {
      if (u === st.engine) continue;
      const w = this.states.get(u);
      if (!w || w.move || !w.wait || w.slot < 0 || w.exitPiece < 0 || w.waitSince < 0 || topo.slots[w.slot]?.kind !== "road") continue;
      if (w.wait.kind !== "section" && w.wait.kind !== "slot") continue;
      if (now - w.waitSince < FIRST_COME_S * 120 || w.waitSince >= mine || w.waitSince >= bestSince) continue;
      // (Waiting on this one by way of others: this one goes first. Straight on this one is fine: what this one holds
      // of the stretch is let go behind it, and the slot it stands in is looked at below.)
      if (!this.hasRoom(info, u) || (w.wait.engine !== st.engine && this.waitsFor(u, st.engine))) continue;
      const theirs = this.wantOf(w, info);
      if (!theirs || (st.slot >= 0 && theirs.slots.includes(st.slot))) continue;
      if (theirs.slots.includes(way.dest)) {
        best = u;
        bestSince = w.waitSince;
      }
    }
    return best;
  }

  /** What a waiting train wants (`firstCome`): the sections of its way on, and the slots it could go to at its end. */
  private wantOf(w: TrainState, info: LineInfo): { sections: readonly number[]; slots: readonly number[] } | null {
    const hit = this.wants.get(w.engine);
    if (hit && hit.tick === w.askedAt && hit.topo === info.topo) return hit.want;
    const way = this.wayOn(w, info, { pieceId: w.exitPiece, entry: w.exitEntry });
    let want: { sections: readonly number[]; slots: readonly number[] } | null = null;
    if (way && way.dest !== DEAD_END) {
      const topo = info.topo;
      let slots: number[] = [];
      if (way.dest >= 0) {
        const d = topo.slots[way.dest];
        slots = d.kind === "road" ? [...topo.loops[d.loop].roads] : [way.dest];
      } else {
        // (Held short of the slot: the one the way comes to, and for a loop road both its roads.)
        const last = way.steps[way.steps.length - 1];
        const pw = last ? waysFrom(this.layout, last.pieceId, last.entry).find((x) => x.path === last.path) : undefined;
        const n = last && pw ? next(this.layout, last.pieceId, pw.exit) : null;
        const sl = n ? topo.slotOf.get(n.pieceId) : undefined;
        if (sl !== undefined) slots = topo.slots[sl].kind === "road" ? [...topo.loops[topo.slots[sl].loop].roads] : [sl];
      }
      want = { sections: way.sections, slots };
    }
    this.wants.set(w.engine, { tick: w.askedAt, topo: info.topo, want });
    return want;
  }
  private readonly wants = new Map<number, { tick: number; topo: Topology; want: { sections: readonly number[]; slots: readonly number[] } | null }>();

  /** In a section with no move: the rest of its way to the slot ahead, unless a train of its line is on it, or coming. */
  private recover(st: TrainState, info: LineInfo, train: Train, front: Cursor): boolean {
    const { layout } = this;
    const piece = layout.getPiece(front.pieceId);
    if (!piece) return true;
    const path = getPieceDef(piece.type, piece.flipped).paths[front.pathIndex];
    const entry = front.reversed ? (path.to ?? -1) : path.from;
    const mine = new Set(train.bogies.map((b) => b.pieceId));
    // (Trains with no room standing in this section are the end of the line for one that has room: a dead end short
    // of them; it waits where it stands for them.)
    const section = info.topo.sectionOf.get(front.pieceId);
    const short = this.hasRoom(info, st.engine) && section !== undefined ? this.heldIn(info, section, st.engine) : null;
    if (short) for (const p of mine) short.delete(p);
    const way = this.wayOn(st, info, { pieceId: front.pieceId, entry }, front.pathIndex, short && short.size > 0 ? short : null);
    // (No slot on its way to its stop (a stop on a ring with no passing loop): a line-mate on that way coming at it head on
    // is in its way all the same. Held for it here, short of the points ahead (it stands short of them, `edge`), never on
    // them where they'd meet: the user's rule, points are never a place to wait.)
    if (!way) return info.users.length < 2 || !this.headOnAlong(st, info, train, { pieceId: front.pieceId, entry });
    if (way.dest === DEAD_END) return this.deadEndWait(st, info, way);
    const ahead = new Set(way.steps.map((s) => s.pieceId));
    let along = info.loose.length > 0 || (info.oneWay && this.circling(st.engine)) || this.oneWayWay(info, way) ? this.alongOf(way.steps, info.topo) : null;
    for (const u of info.users) {
      if (u === st.engine) continue;
      const t = this.sim.findCar(u)?.train;
      if (!t || (short && !this.hasRoom(info, u))) continue;
      // On its way ahead. (Unless it may follow it, going its way: see `follows`.)
      if (t.bogies.some((b) => ahead.has(b.pieceId) && !mine.has(b.pieceId))) {
        if (along && this.follows(info, st.engine, u, along) && this.sameWayAhead(u, along)) continue;
        // (Coming out of a dead end: one standing ahead the same way, it follows.)
        if (this.standing(u) && this.comingOut(st.engine) && this.sameWayAhead(u, along ?? (along = this.alongOf(way.steps, info.topo)))) continue;
        if (this.stepAside(st, info, u, { pieceId: front.pieceId, entry, path: front.pathIndex })) return true;
        return this.recoverWait(st, u, info);
      }
      // Coming the other way through it (its move's way runs over where this one stands, the other way round).
      const m = this.states.get(u)?.move;
      // (With one it may follow, only one heading out by the end it comes in by: two coming together at points the same
      // way only follow.)
      const exact = along !== null && this.follows(info, st.engine, u, along);
      if (m && m.sections.some((x) => way.sections.includes(x)) && m.steps.some((s) => mine.has(s.pieceId) && way.steps.some((w) => w.pieceId === s.pieceId && (exact ? this.exitOf(s) === w.entry : w.entry !== s.entry)))) {
        if (this.stepAside(st, info, u, { pieceId: front.pieceId, entry, path: front.pathIndex })) return true;
        return this.recoverWait(st, u, info);
      }
    }
    // (A train not working the track running on its way ahead, or booked onto it (its own way): wait for it, as for one
    // of the line's.)
    const runs = this.otherOn(info, (p) => ahead.has(p) && !mine.has(p), { moving: true });
    if (runs !== -1) return this.recoverWait(st, runs, info);
    if (way.dest === -1) {
      // (Held at a dead end's mouth: its way up to there is clear (nothing above stopped it); it comes up to the points
      // outside the mouth and stands short of them.)
      if (way.mouth) st.edge = this.edgeOn(way.steps);
      const by = way.blockedBy !== -1 ? way.blockedBy : this.inWayOf(way, train, info);
      // (`LOOSE_PASS`: a train on no line, its way into a slot the dispatcher's train holds (the points ahead lying for
      // that road): not held here, however far back. It runs on to the points, where the router throws them for it to
      // a free road (`Router.freeRoad`; the dispatcher's `HAND_AHEAD` till step 9) or stands it short (ring fuzz seed 12: three hand-run trains held round the ring for the
      // routed one standing in a loop road, it waiting for the last of them to clear the loop's far points).)
      if (LOOSE_PASS && info.loose.includes(st.engine) && by !== -1 && this.host.dispatchedWay?.(by)) return true;
      if (this.stepAside(st, info, by, { pieceId: front.pieceId, entry, path: front.pathIndex })) return true;
      return this.recoverWait(st, by, info, way.policy ?? null);
    }
    // (A loop's last free road is kept for a train coming the other way: `lastRoadFor`.)
    const keep = this.lastRoadFor(st, info, way);
    if (keep !== -1) return this.recoverWait(st, keep, info, "last-road");
    // (Round its line's lap into a dead end: after a line-mate going round the other way, as `ask`.)
    const against = this.lapYield(st, info, way);
    if (against !== -1) return this.recoverWait(st, against, info, "lap");
    // (Not a move after which the trains about could no longer all make their next moves, as `ask`.)
    if (info.topo.slots[way.dest]?.kind === "signal") {
      const stuck = this.feasible(st, info, way);
      if (stuck !== -1) return this.recoverWait(st, stuck, info, "feasible");
    }
    return this.grant(st, way, info);
  }

  /**
   * The train in a way it can't take, when the way-finder doesn't name one: the first other train (of the line or
   * not) on its steps or in the slot it would go to; −1 if none.
   */
  private inWayOf(way: Way, own: Train, info: LineInfo): number {
    const pieces = new Set(way.steps.map((x) => x.pieceId));
    for (const r of [...way.through, way.dest]) if (r >= 0) for (const p of info.topo.slots[r]?.pieces ?? []) pieces.add(p);
    const t = trainOn(this.sim, pieces, { except: own });
    return t ? engineOf(t) : -1;
  }

  /**
   * A dead end ahead (see `DEAD_END`): it holds nothing new and waits where it is for the train its line has no room for
   * (never turning back short of it, routing spec §16 Q3). Its stops past it can't be reached while the line is full.
   */
  private deadEndWait(st: TrainState, info: LineInfo, way: Way): false {
    st.lastDead = way.deadEnd ?? null;
    // (One the line has no room for is held for that: its card says how many loops to lay.)
    this.hold(st, this.hasRoom(info, st.engine) ? { kind: "slot", engine: way.blockedBy } : this.roomWait(st, info), this.hasRoom(info, st.engine) ? "dead-end" : "room");
    return false;
  }

  /** The first train standing (not running) with an axle on `pieces`, other than `own`, by its name; −1: none. */
  private standingOn(pieces: ReadonlySet<number>, own: Train | undefined): number {
    const t = trainOn(this.sim, pieces, { except: own, standing: true });
    return t ? engineOf(t) : -1;
  }

  /** The first train of the line it has no room for (other than `engine`), standing on the track; −1: none. */
  private heldOf(info: LineInfo, engine: number): number {
    for (const u of info.users) if (u !== engine && !this.hasRoom(info, u) && this.sim.findCar(u)) return u;
    return -1;
  }

  /** A train in a section waits for `u` (a mutual wait is a stall: nothing lets either go, see stalls.ts). */
  /**
   * Its way to its stop meeting no slot (`wayOn` null): a line-mate on it, coming at it head on (not going its way ahead,
   * `sameWayAhead`)? Then it's held for that one (`recoverWait`): true.
   */
  private headOnAlong(st: TrainState, info: LineInfo, train: Train, start: { pieceId: number; entry: number }): boolean {
    const along = this.walkAlong(st, start, info.topo);
    const mine = new Set(train.bogies.map((b) => b.pieceId));
    for (const u of info.users) {
      if (u === st.engine || info.loose.includes(u)) continue;
      const t = this.sim.findCar(u)?.train;
      if (!t || !t.bogies.some((b) => along.has(b.pieceId) && !mine.has(b.pieceId))) continue;
      if (this.sameWayAhead(u, along)) continue;
      // (Standing, turned away from it at the end of its way: not coming at it.)
      if (this.host.drive(t) === 0) continue;
      this.recoverWait(st, u, info);
      return true;
    }
    return false;
  }

  private recoverWait(st: TrainState, u: number, info?: LineInfo, policy: string | null = null): boolean {
    // (A train the line has no room for stays where it is, held: the others treat it as the end of the line.)
    if (info && !this.hasRoom(info, st.engine)) {
      this.hold(st, this.roomWait(st, info), "room");
      return false;
    }
    this.hold(st, { kind: "section", engine: u }, policy);
    return false;
  }

  /**
   * Hold a train (`wait`: what it waits for). `policy`: held by a rule of sections' own (the room rule, a loop's last road,
   * a convoy, the swap planner, single-line working past a signal...: `policyHold`), not because its way is taken.
   */
  private hold(st: TrainState, wait: BlockWait, policy: string | null = null): void {
    st.policy = policy;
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
    const pieces = this.movePieces(st, way, info.topo);
    if (st.trainId >= 0 && this.sim.trainCount > 1) {
      const along = this.alongOf(way.steps, info.topo);
      const by = this.books.blockerOf(st.trainId, pieces, (id) => this.sharesWith(st, info, way, along, id));
      if (by !== -1) {
        this.bookRefused++;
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
    if (this.swapping(engine)) return "swap";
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
    if (!info?.managed || !this.rule3On(info)) return false;
    const along = this.alongOf(m.steps, info.topo);
    if (!this.oneWayAlong(info, along)) return false;
    const piece = this.layout.getPiece(pieceId);
    if (!piece) return false;
    const def = getPieceDef(piece.type, piece.flipped);
    if (def.paths.length !== 1) return false;
    const path = def.paths[0];
    return along.get(pieceId) === (exit === path.from ? path.to : path.from);
  }

  /** Asks refused by the booking (a piece on the move held by another train), for tests and reports. */
  bookRefused = 0;

  /**
   * A move's pieces and paths in the order the train comes to them: its steps, and on into the slot it goes to (the one
   * road there) to that slot's end.
   */
  private movePieces(st: TrainState, way: Way, topo: Topology): Booked[] {
    const out: Booked[] = way.steps.map((s) => ({ pieceId: s.pieceId, path: s.path }));
    if (way.dest < 0) return out;
    const last = way.steps[way.steps.length - 1];
    let at = last ? next(this.layout, last.pieceId, this.exitOf(last)) : st.exitPiece >= 0 ? { pieceId: st.exitPiece, entry: st.exitEntry } : null;
    for (let k = 0; at && k < SEARCH && topo.slotOf.get(at.pieceId) === way.dest; k++) {
      const ways = waysFrom(this.layout, at.pieceId, at.entry);
      if (ways.length !== 1) break;
      out.push({ pieceId: at.pieceId, path: ways[0].path });
      if (ways[0].exit < 0) break;
      at = next(this.layout, at.pieceId, ways[0].exit);
    }
    return out;
  }

  /**
   * May `st`'s train share track on its move with train `otherId` (by id), as sections let it: one ahead of it
   * going the same way that it may follow (`follows`, or coming out of a dead end), or a line-mate into the line end it
   * goes to, to turn behind it (§16 Q9, `followsInto`).
   */
  private sharesWith(st: TrainState, info: LineInfo, way: Way, along: ReadonlyMap<number, number>, otherId: number): boolean {
    const t = this.sim.getTrain(otherId);
    if (!t) return true;
    const u = this.engineOfTrain(t);
    if (way.dest >= 0 && info.topo.slots[way.dest]?.kind === "end" && info.users.includes(u) && this.followsInto(info, way.dest, st.engine, u)) return true;
    if (!this.sameWayAhead(u, along, st.engine)) return false;
    return this.follows(info, st.engine, u, along) || this.comingOut(st.engine) || info.loose.includes(st.engine) || info.loose.includes(u);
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
      const own = this.ownBooked.get(id);
      if (own !== undefined) {
        if (!t || now - own > 2) {
          this.books.unbook(id);
          this.ownBooked.delete(id);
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

  /**
   * Has train `trainId` leave from sections to go on past the signal at this joint end (`Signal.at`)? Its part of the
   * train's booking past it (routing redesign §4.4): the sim shows the signal red for it without it, whatever the way.
   * Yes for a train sections don't hold (none of theirs, or running free); for one of theirs, if its move runs past the
   * joint, or the joint is inside the slot it's in (a signal inside a loop road or a line end: it goes on to its end),
   * or it's in a slot with no end ahead. Not at a mark it's held at short of the buffer for a line-mate following it in
   * (`convoyHold`): standing so, at a signal on its way to the buffer, it waits there (fuzz seed 52 with signals).
   */
  mayPass(ref: number, trainId: number): boolean {
    if (!this.enabled || this.layout.signalCount === 0) return true;
    const st = this.stateOfTrain(trainId);
    // (Moved by the swap planner: its planned way is its leave.)
    if (!st || this.swapping(st.engine)) return true;
    const c = this.convoyMarks.get(st.engine);
    if (c && c.mark === ref && c.trainId === trainId) return false;
    const past = this.layout.joinedConnector(ref);
    if (past === -1) return true;
    const q = pieceOfRef(past);
    const m = st.move;
    if (m) {
      const entry = indexOfRef(past);
      if (m.steps.some((x) => x.pieceId === q && x.entry === entry)) return true;
      const dest = m.dest >= 0 ? st.topo.slots[m.dest] : undefined;
      if (dest?.pieces.has(q)) return true;
    }
    if (st.slot >= 0) {
      const sl = st.topo.slots[st.slot];
      if (sl && sl.pieces.has(q) && sl.pieces.has(pieceOfRef(ref))) return true;
      return !m && st.beyond === Infinity;
    }
    // (In a section: held there with no move, it stands short of the points ahead; with none and not held, it runs free.
    // With a move, only as far as it runs.)
    return !m && !st.wait;
  }

  /**
   * Sections as the sim's signal owner (`Sim.signalOwner`, routing redesign §4.4): no leave past a signal (`mayPass`),
   * red for that train; else no say, its way past decides. Call-ons (`callOnAt`) as the user said yes to (2026-11-14).
   */
  signalOwner(): NonNullable<Sim["signalOwner"]> {
    return {
      clearFor: (ref, id) => (this.mayPass(ref, id) ? null : false),
      callOn: (ref, id) => this.callOnAt(ref, id),
      version: () => this.passVersion(),
    };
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

  /**
   * Goes up whenever `mayPass` could answer differently: a move granted or ended, a train into or out of a slot or a
   * wait, a convoy hold (the sim's aspects are worked out again only then). A signature, worked out once a tick.
   */
  passVersion(): number {
    if (this.passTick === this.sim.ticks) return this.passVer;
    this.passTick = this.sim.ticks;
    let h = this.movesVer | 0;
    if (this.enabled && this.layout.signalCount > 0) {
      for (const st of this.states.values()) {
        h = (Math.imul(h, 0x01000193) ^ (st.trainId * 4096 + (st.slot + 1) * 8 + (st.beyond === Infinity ? 4 : 0) + (st.wait ? 2 : 0) + (st.move ? 1 : 0))) | 0;
      }
      for (const [e, c] of this.convoyMarks) h = (Math.imul(h, 0x01000193) ^ (e * 31 + c.mark)) | 0;
      h = (Math.imul(h, 0x01000193) ^ (this.swaps.size * 7 + this.swapSearches.size)) | 0;
    }
    if (h !== this.passSig) {
      this.passSig = h;
      this.passVer++;
    }
    return this.passVer;
  }
  private passTick = -1;
  private passSig = 0;
  private passVer = 0;
  private movesVer = 0;

  /**
   * Is train `trainId` called on past the signal at `ref` (a connector at its mark's way out)? Its move granted into a line
   * end behind a line-mate there that it follows in to turn behind (`followsInto`, the user's (a)), the signal on its way
   * in or in that line end: the signal holds it out of the block the one ahead stands in, and the one ahead would stand
   * for it for good (the user's yes to a call-on, 2026-11-14; the 11 signal fuzz seeds).
   */
  callOnAt(ref: number, trainId: number): boolean {
    if (!this.enabled || this.layout.signalCount === 0) return false;
    // (Who's called on, worked out once a tick: the sim asks for each train at each red signal in sight.)
    if (this.callOnTick !== this.sim.ticks) {
      this.callOnTick = this.sim.ticks;
      this.callOns.clear();
      for (const st of this.states.values()) {
        const m = st.move;
        if (!m || m.dest < 0) continue;
        const lineId = this.host.lineOf(st.engine);
        if (lineId < 0) continue;
        const info = this.line(lineId);
        const sl = info.topo.slots[m.dest];
        if (!sl) continue;
        // (The user's narrow permissive working: into a waiting point behind the one train standing at its far signal,
        // past the signal at its way in only (`permits`).)
        if (sl.kind === "signal" && this.guardedIn(sl)) {
          for (const u of info.users) {
            if (u === st.engine || !this.follows(info, st.engine, u)) continue;
            const w = this.permits(info, sl, st.engine, u);
            if (w) {
              this.callOns.set(st.trainId, { sl, m, refs: [w.back, this.layout.joinedConnector(w.back)] });
              break;
            }
          }
          continue;
        }
        if (sl.kind !== "end") continue;
        for (const u of info.users) {
          if (u === st.engine) continue;
          const b = this.sim.findCar(u)?.train;
          if (b && b.bogies.some((x) => sl.pieces.has(x.pieceId)) && this.followsInto(info, m.dest, st.engine, u)) {
            this.callOns.set(st.trainId, { sl, m });
            break;
          }
        }
      }
    }
    const c = this.callOns.get(trainId);
    if (!c) return false;
    if (c.refs) return c.refs.includes(ref);
    const p = pieceOfRef(ref);
    const q = pieceOfRef(this.layout.joinedConnector(ref));
    return c.sl.pieces.has(p) || c.sl.pieces.has(q) || c.m.steps.some((x) => x.pieceId === p || x.pieceId === q);
  }
  private callOnTick = -1;
  private readonly callOns = new Map<number, { sl: Slot; m: Move; refs?: number[] }>();

  /**
   * Where a signal would let a line's trains follow each other (signals spec §7): a train of a line standing at its
   * slot's end for `FOLLOW_HINT_S` or more, waiting for a train of its line that's going the same way through the stretch
   * ahead, on a stretch long enough to split (plain track for the longest train, and room, either side of a joint). The
   * joint end nearest the middle of that run (facing the way they go), or −1. Looked at by the game now and then (once
   * a second, till told).
   */
  followSpot(): number {
    return this.followWait()?.at ?? -1;
  }

  /**
   * `followSpot` with who it's for: the joint end (`at`), the train waiting (`engine`) and the one it waits for
   * (`lead`), or null. The situation tip (src/game/situation-tips.ts) names the line and frames the waiting train.
   */
  followWait(): { at: number; engine: number; lead: number } | null {
    if (!this.enabled) return null;
    for (const st of this.states.values()) {
      const w = st.wait;
      if (!w || (w.kind !== "section" && w.kind !== "slot") || st.slot < 0 || st.exitPiece < 0 || st.waitSince < 0) continue;
      const line = this.host.lineOf(st.engine);
      if (line < 0 || this.host.lineOf(w.engine) !== line) continue;
      const info = this.lineInfo.get(line);
      if (!info?.managed) continue;
      const way = this.wayOn(st, info, { pieceId: st.exitPiece, entry: st.exitEntry });
      if (!way) continue;
      // (The one it waits for: going through the stretch ahead its way, or the other way, as its move has it.)
      const lead = this.states.get(w.engine)?.move;
      let same = false;
      let against = false;
      if (lead)
        for (const x of lead.steps) {
          const y = way.steps.find((z) => z.pieceId === x.pieceId);
          if (!y) continue;
          if (y.entry === x.entry) same = true;
          else against = true;
        }
      // (Seen going ahead its way during this wait: noted, by when the wait began.)
      if (same && !against) this.sawLead.set(st.engine, st.waitSince);
      if (this.sawLead.get(st.engine) !== st.waitSince || this.sim.ticks - st.waitSince < FOLLOW_HINT_S * SIM_HZ) continue;
      // (Not one coming back toward it now: into its slot or its loop, or through the stretch the other way.)
      if (lead) {
        const here = st.topo.slots[st.slot];
        const dest = lead.dest >= 0 ? st.topo.slots[lead.dest] : undefined;
        if (against || lead.dest === st.slot || lead.through.includes(st.slot) || (dest && here.kind === "road" && dest.kind === "road" && dest.loop === here.loop)) continue;
      }
      let longest = 0;
      for (const u of info.users) {
        const t = this.sim.findCar(u)?.train;
        if (t) longest = Math.max(longest, trainLength(t));
      }
      const spot = this.splitAt(way.steps, longest + ROAD_MARGIN);
      if (spot !== -1) return { at: spot, engine: st.engine, lead: w.engine };
    }
    return null;
  }

  /** Trains seen waiting while the train they wait for went ahead their way (by engine: that wait's start, `waitSince`). */
  private readonly sawLead = new Map<number, number>();

  /** The joint end along these steps with plain track at least `need` either side, nearest the middle; −1: none. */
  private splitAt(steps: readonly Step[], need: number): number {
    const { layout } = this;
    const len: number[] = [];
    const plain: boolean[] = [];
    for (const x of steps) {
      plain.push(!branches(layout, x.pieceId));
      len.push(lengthOfPath(layout, x.pieceId, x.path));
    }
    const before: number[] = [];
    let run = 0;
    for (let k = 0; k < steps.length; k++) {
      run = plain[k] ? run + len[k] : 0;
      before.push(run);
    }
    const after: number[] = new Array(steps.length).fill(0);
    run = 0;
    for (let k = steps.length - 1; k >= 0; k--) {
      after[k] = run;
      run = plain[k] ? run + len[k] : 0;
    }
    let best = -1;
    let bestD = Infinity;
    for (let k = 0; k < steps.length - 1; k++) {
      if (!plain[k] || before[k] < need || after[k] < need) continue;
      const w = waysFrom(layout, steps[k].pieceId, steps[k].entry).find((x) => x.path === steps[k].path);
      if (!w) continue;
      const ref = connectorRef(steps[k].pieceId, w.exit);
      if (layout.signalAt(ref)) continue;
      const d = Math.abs(before[k] - after[k]);
      if (d < bestD) {
        bestD = d;
        best = ref;
      }
    }
    return best;
  }

  /**
   * The dead ends too short for this train to turn in and take another road out (stubs.ts), for its plans: as the
   * router plans its way, so sections' ways agree with it.
   */
  private stubsFor(train: Train | undefined): StubRule | undefined {
    return train ? stubRule(this.layout, trainLength(train)) : undefined;
  }

  /** Steering for a train holding a move: its way (`follow`), aimed at a piece of the slot it goes to. */
  steerHint(engine: number): { follow: AvoidTest; aim: number } | undefined {
    if (!this.enabled) return undefined;
    const sw = this.swapMoveOf(engine);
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
    if (this.swapMoveOf(engine)?.way) return false;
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
    return info.managed && info.more > 0 ? { more: info.more, trains: info.engines.length, spare: info.spareCut, parked: info.parked, other: info.other, pinned: this.loopCount.get(lineId)?.pinnedLoop ?? false } : null;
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
    const loops = this.loopCount.get(lineId);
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
    if (!this.refugesOf(lineId, st.topo, trainLength(train)).includes(st.slot)) return -1;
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
    const was = this.seenOn.get(lineId);
    const fresh = engines.filter((e) => (was !== undefined && !was.has(e)) || !this.joinedAt.has(e)).sort((a, b) => a - b);
    for (const e of fresh) this.joinedAt.set(e, ++this.joins);
    if (fresh.length > 0 || !was || was.size !== engines.length) this.seenOn.set(lineId, new Set(engines));
    let longest = 0;
    for (const e of engines) {
      // (Car ids grow as trains are put down: the order they came to the track.)
      if (!this.firstSeen.has(e)) this.firstSeen.set(e, e);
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
    const net = this.network().get(lineId);
    const topo = net ? net.topo : topologyOf(this.layout, longest);
    // (A line of one train with only signals' waiting points on its ways, sharing a network with a line managed here: it
    // takes its turns with theirs (`turns`). Else it was a train not on their line, never asked to wait, and one of
    // theirs whose way it kept crossing waited for good: 2026-11-06, a mill's hopper shuttle and a towns line.)
    // (Each line's trains and loops looked up once in this call, not again for every peer's `turns`: `keptLoops`.)
    this.keptLive.clear();
    this.keptLoops.clear();
    const turns = (l: number) => !!net && this.liveNow(l).length === 1 && net.lines.some((x) => x !== l && this.loopsNow(x, topo) >= 0);
    const loops = engines.length >= 2 || net || (this.shared && engines.length === 1 && this.sim.trainCount > 1) ? this.loopsNow(lineId, topo, turns(lineId)) : -1;
    const peers: number[] = [];
    if (net && loops >= 0) for (const l of net.lines) if (l !== lineId && this.loopsNow(l, topo, turns(l)) >= 0) peers.push(...this.liveNow(l));
    this.keptLive.clear();
    this.keptLoops.clear();
    // (Trains on no line with their levers on, on the network's slots and sections: they work its single track too.)
    // (And those about to come onto them, short of the points: `comesInto`.)
    const loose: number[] = [];
    const looseTrains: Train[] = [];
    if (this.shared && loops >= 0 && this.sim.trainCount > engines.length + peers.length) {
      const regions = this.regionsOn(lineId, net);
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
    const others: Train[] = [];
    let more = 0;
    let spareCut = false;
    let parked = false;
    let other = false;
    let oneWay = false;
    if (managed) {
      // Every other train on the track (another line's, or one standing on its own) is in the way where it stands.
      const mine = this.mineScratch;
      mine.clear();
      for (const e of engines) mine.add(this.sim.findCar(e)?.train.id ?? -1);
      for (const e of peers) mine.add(this.sim.findCar(e)?.train.id ?? -1);
      for (const t of looseTrains) mine.add(t.id);
      for (const t of this.sim.trains()) if (!t.derailed && !mine.has(t.id)) others.push(t);
      // Which trains it has room for: kept once given (a train is never left without room mid-way), more let in as
      // room allows, in the order they came to the line. Room: a train more than its passing loops (and one more for
      // its two ends: `roomOf`), less the loops a standing train it has no room for (or one not on the line) takes a
      // road of.
      admitted = this.admitted.get(lineId) ?? new Set();
      this.admitted.set(lineId, admitted);
      for (const e of [...admitted]) if (!engines.includes(e)) admitted.delete(e);
      // (Worked out afresh every `CHECK_TICKS`, or as soon as a train comes onto or leaves the line, or the track or the
      // trains not on the line change; in between, as last worked out.)
      // (As numbers: how many engines, the engines, then the other trains' ids. Not a string built every tick.)
      const key = this.slowKey;
      key.length = 0;
      key.push(engines.length, ...engines);
      for (const t of others) key.push(t.id);
      const last = this.slow.get(lineId);
      if (last && last.topo === topo && this.sim.ticks % CHECK_TICKS !== 0 && sameNumbers(last.key, key)) {
        blocked = last.blocked;
        more = last.more;
        spareCut = last.spareCut;
        parked = last.parked;
        other = last.other;
        oneWay = last.oneWay;
      } else {
        // (Copied now: the scratch is `line`'s, and what follows may ask for another line.)
        const kept = [...key];
        const order = [...engines].sort((a, b) => this.firstSeen.get(a)! - this.firstSeen.get(b)!);
        // (The loops whose roads hold a train standing that has no room (`adm`: those with room), or one not on the line.)
        // (Only its own loops: one on another line's way is none of its room.)
        const own = this.loopCount.get(lineId)?.set ?? EMPTY;
        let byParked = false;
        const roadsHeld = (adm: ReadonlySet<number>) => {
          const b = new Set<number>();
          byParked = false;
          // (One of its own it has no room for counts moving or not: it's held, and stops where it is.)
          const mark = (t: Train, moving = false) => {
            if (!moving && t.speed >= 1) return;
            for (const x of t.bogies) {
              const sl = topo.slotOf.get(x.pieceId);
              if (sl !== undefined && topo.slots[sl].kind === "road" && own.has(topo.slots[sl].loop)) b.add(topo.slots[sl].loop);
            }
          };
          for (const e of engines) {
            if (adm.has(e)) continue;
            const t = this.sim.findCar(e)?.train;
            if (t) mark(t, true);
          }
          // (Loops a train not on the line stands on: lost to the line however many it lays, whoever else is there.)
          const lineHeld = new Set(b);
          b.clear();
          for (const t of others) {
            const before = b.size;
            mark(t);
            // (Whether every one of them is another line's, running it: then it's "another train", not a parked one.)
            if (b.size > before && !(t.cars.some((c) => c.kind === "engine" && this.host.lineOf(c.id) >= 0) && this.host.drive(t) !== 0)) byParked = true;
          }
          const gone = b.size;
          for (const x of lineHeld) b.add(x);
          return { b, gone };
        };
        // (Every train working its track going round circuits one way (none could ever meet another head on: they only
        // follow, `follows`): room for all of them, however many loops (the user, 2026-11-02: a line of 3 on a ring with
        // one loop was held "too many", though they could just follow round). Else a train more than its loops, and
        // one more for its ends.)
        oneWay = this.oneWayRound([...engines, ...peers, ...loose], lineId);
        // (Rule 3 declared (§4.6): every piece the line's own trains run is one-way for every train working the network.
        // They can never meet a train head on, so they need no passing places either: room for all of them.)
        if (!oneWay && RULE3 && ROOM3) oneWay = this.lineOneWay(engines, [...engines, ...peers, ...loose]);
        // (The line's two ends are waiting places too, where its longest train fits in each: with a passing loop, they
        // make room for a train more (3 trains on one loop: 4 places, the free one moving round like the gap in a
        // sliding puzzle; stalls-verify 2026-11-10). Not with no loop: no train passes then. Nor with a loop pinned so
        // each road is one way, or one a train not on the line stands on: there the trains can't trade places so.)
        const ends = this.endsOn(lineId, topo, longest) >= 2 && [...own].every((l) => topo.loops[l].into.every((x) => x.length > 1)) ? 1 : 0;
        // (Spare sidings and platforms off its way (the user's A1): each a place a train steps aside into to let one by,
        // a train more.)
        const refuges = this.refugesOf(lineId, topo, longest).length;
        const roomOf = (adm: ReadonlySet<number>) => {
          if (oneWay) return engines.length;
          const h = roadsHeld(adm);
          return Math.max(1, loops - h.b.size + 1 + (loops >= 1 && h.gone === 0 ? ends : 0) + refuges);
        };
        // (Passing loops to lay for all its trains, past those a train not on the line stands on; 0 if it has room
        // for them all once its own held trains are let in.)
        const toLay = (gone: number) => {
          const free = loops - gone;
          const need = engines.length - 1 - (gone === 0 ? ends : 0) - free;
          return engines.length < 2 ? 0 : free < 1 ? Math.max(1, need) : Math.max(0, need);
        };
        // (Let in first those whose holding would block most: one in a section holds the single track; one at a line end
        // holds its stop; one standing on a loop's road costs only that loop, and is let in last.)
        const where = (e: number): number => {
          const t = this.sim.findCar(e)?.train;
          if (!t) return 9;
          let road = false;
          let end = false;
          let sec = false;
          for (const x of t.bogies) {
            const sl = topo.slotOf.get(x.pieceId);
            if (sl === undefined || topo.slots[sl].kind === "signal") sec = true;
            else if (topo.slots[sl].kind === "road") road = true;
            else end = true;
          }
          return sec ? 0 : end ? 1 : road ? 2 : 3;
        };
        // (The newest last: the one held when room runs out is the one just put on the line. The player put it there,
        // and can take it off again (its card's Remove, or picked up).)
        const newest = (a: number, b: number) => (this.joinedAt.get(a) ?? 0) - (this.joinedAt.get(b) ?? 0);
        // (Those whose holding would block most first, as `where` says; of those alike, the newest last.)
        const byWhere = (a: number, b: number) => where(a) - where(b) || newest(a, b);
        // (Not one standing where a train let in is on its way to: the other has it; this one is the end of its way.)
        const inWay = (e: number, adm: ReadonlySet<number>): boolean => {
          const t = this.sim.findCar(e)?.train;
          if (!t) return false;
          for (const u of adm) {
            const m = this.states.get(u)?.move;
            if (!m) continue;
            const dest = m.dest >= 0 ? topo.slots[m.dest]?.pieces : undefined;
            if (t.bogies.some((b) => m.steps.some((x) => x.pieceId === b.pieceId) || !!dest?.has(b.pieceId))) return true;
          }
          return false;
        };
        // Let in as many as there's room for, counting the room one frees itself (one standing alone on a loop's road
        // gives that loop back once let in). Twice round: one let in may make room for one passed over before.
        const fill = (adm: Set<number>, not = -1) => {
          const asked = order.filter((e) => !adm.has(e) && e !== not).sort(byWhere);
          for (const e of [...asked, ...asked]) {
            if (adm.has(e) || inWay(e, adm)) continue;
            adm.add(e);
            if (adm.size > roomOf(adm)) adm.delete(e);
          }
        };
        fill(admitted);
        // (A train just come with no room for it: the player's told once a line what the line has room for.)
        if (this.onFull && !this.toldFull.has(lineId) && fresh.some((e) => !admitted.has(e))) {
          this.toldFull.add(lineId);
          const room = roomOf(admitted);
          this.onFull(lineId, room, engines.length, Math.max(1, toLay(roadsHeld(admitted).gone)));
        }
        // Too many for the room left (a train came to stand on a loop's road): one gives up its room, never mid-way (only
        // one standing with no move, never one in a section: held there it'd block the line). The one whose giving up
        // lets the most run (others may be let in then), then one at a line end, then the one that came last.
        const stops = new Set(this.host.stopPieces(lineId));
        const onStop = (e: number) => !!this.sim.findCar(e)?.train.bogies.some((b) => stops.has(b.pieceId));
        for (let k = 0; k < engines.length && admitted.size > roomOf(admitted); k++) {
          // (One still running in a slot is weighed too: if it's the best, the others wait for it to stand.)
          const can = [...admitted].filter((e) => {
            const st = this.states.get(e);
            if (st?.move) return false;
            const w = where(e);
            return w === 1 || w === 2;
          });
          let best: { e: number; adm: Set<number>; n: number } | null = null;
          for (const e of can) {
            const adm = new Set(admitted);
            adm.delete(e);
            fill(adm, e);
            const n = adm.size <= roomOf(adm) ? adm.size : -1;
            // (Of those letting as many run: one off its stops first (held on a stop, that stop is lost to the others).)
            // (Of those letting as many run: one off its stops first (held on a stop, that stop is lost to the others),
            // then by where it stands, then the newest.)
            const cmp = !best ? -1 : n !== best.n ? best.n - n : onStop(e) !== onStop(best.e) ? (onStop(e) ? 1 : -1) : where(e) !== where(best.e) ? where(e) - where(best.e) : newest(best.e, e);
            const better = cmp < 0;
            if (better) best = { e, adm, n };
          }
          if (!best || (this.sim.findCar(best.e)?.train.speed ?? 0) >= 1) break;
          admitted.clear();
          for (const e of best.adm) admitted.add(e);
        }
        // One standing at a line end with no move gives its room to more than one held on loops' roads (each gives its
        // loop back once let in). Looked at every `CHECK_TICKS`.
        if (this.sim.ticks % CHECK_TICKS === 0 && admitted.size < engines.length)
          for (const e of [...admitted]) {
            const st = this.states.get(e);
            if ((st?.move) || where(e) !== 1 || (this.sim.findCar(e)?.train.speed ?? 1) >= 1) continue;
            const adm = new Set(admitted);
            adm.delete(e);
            fill(adm, e);
            if (adm.size <= admitted.size || adm.size > roomOf(adm)) continue;
            admitted.clear();
            for (const x of adm) admitted.add(x);
            break;
          }
        const held = roadsHeld(admitted);
        blocked = held.b;
        // A loop with a train not on the line standing on each of its roads cuts the line in two: no loop laid elsewhere
        // gets a train past it. Only moving one of those trains does.
        for (const l of own) {
          let roads = 0;
          let taken = 0;
          for (const sl of topo.slots) {
            if (sl.kind !== "road" || sl.loop !== l) continue;
            roads++;
            if (others.some((t) => t.speed < 1 && t.bogies.some((x) => sl.pieces.has(x.pieceId)))) taken++;
          }
          if (roads > 0 && taken === roads) spareCut = true;
        }
        // (So does one left standing, lever off, in a section on its way: on the single track there.)
        const way = this.loopCount.get(lineId)?.way ?? EMPTY;
        for (const t of others)
          if (t.speed < 1 && this.host.drive(t) === 0 && t.bogies.some((x) => way.has(x.pieceId) && topo.sectionOf.has(x.pieceId))) spareCut = true;
        // (Loops to lay: enough for its trains with its ends (`toLay`), past those a train not on the line stands on.
        // Its own held trains count as trains: once there's room they're let in and give their loop back.)
        if (engines.length > admitted.size) more = toLay(held.gone);
        parked = held.gone > 0;
        other = parked && !byParked;
        this.slow.set(lineId, { key: kept, topo, blocked, more, spareCut, parked, other, oneWay });
      }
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

  /**
   * The road of a loop a train on no line coming at it from outside through switch `sw` (one of its two) takes: the way
   * the points rest (−1: not known).
   */
  private restRoad(topo: Topology, loop: Loop, sw: number): number {
    const { layout } = this;
    const piece = layout.getPiece(sw);
    if (!piece) return -1;
    const def = getPieceDef(piece.type, piece.flipped);
    for (let c = 0; c < def.connectors.length; c++) {
      const n = next(layout, sw, c);
      const sl = n ? topo.slotOf.get(n.pieceId) : undefined;
      if (sl !== undefined && (sl === loop.roads[0] || sl === loop.roads[1])) continue;
      const ways = waysFrom(layout, sw, c);
      if (ways.length === 0) continue;
      const w = ways.length > 1 ? ways[(this.host.restsAt?.(sw) ?? layout.switchState(sw)) % ways.length] : ways[0];
      const m = next(layout, sw, w.exit);
      return (m && topo.slotOf.get(m.pieceId)) ?? -1;
    }
    return -1;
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
   * Lines sharing track (single-line working across lines): lines whose ways run through a slot or section in common
   * (in the topology for the longest train of any line) are one network, transitively. Each such line's trains use one
   * topology, for the network's longest train, and ask for their moves among every train of the network's lines (its
   * `users`), so two lines' trains meet at a passing loop, taking its different roads, as one line's do. A line on
   * track of its own isn't in it: it runs exactly as before. Worked out again only when the track, the pins, the lines'
   * stops or their trains change (a key per tick: a few lookups a line); nothing with fewer than two trains on lines.
   */
  private network(): ReadonlyMap<number, { topo: Topology; lines: readonly number[] }> {
    if (this.netTick === this.sim.ticks) return this.netOf;
    this.netTick = this.sim.ticks;
    this.netOf = this.shared ? this.networkNow() : NO_NETWORK;
    return this.netOf;
  }
  private netTick = -1;
  private netOf: ReadonlyMap<number, { topo: Topology; lines: readonly number[] }> = new Map();

  private networkNow(): ReadonlyMap<number, { topo: Topology; lines: readonly number[] }> {
    const engines: number[] = [];
    for (const t of this.sim.trains()) {
      if (t.derailed) continue;
      for (const car of t.cars)
        if (car.kind === "engine" && this.host.lineOf(car.id) >= 0) {
          engines.push(car.id);
          break;
        }
    }
    if (engines.length < 2) return NO_NETWORK;
    const longest = new Map<number, number>();
    for (const e of engines) {
      const l = this.host.lineOf(e);
      const len = trainLength(this.sim.findCar(e)!.train);
      longest.set(l, Math.max(longest.get(l) ?? 0, Math.ceil((len + ROAD_MARGIN) / 16)));
    }
    if (longest.size < 2) return NO_NETWORK;
    // (Its key: the track's revision, the pins and the way each lies, the signals' marks, and per line its longest train
    // and its stops. Numbers, not a string built each tick.)
    const lines = [...longest.keys()].sort((a, b) => a - b);
    const marks = marksKey(this.layout);
    const key: number[] = [this.layout.revision, this.layout.pinnedCount];
    for (const id of this.layout.pinnedIds()) key.push(id, this.layout.switchState(id));
    for (const l of lines) {
      const stops = this.host.stopPieces(l);
      key.push(l, longest.get(l)!, stops.length, ...stops);
    }
    if (this.net && this.net.marks === marks && sameNumbers(this.net.key, key)) return this.net.of;
    // (Regions, in the topology for the longest train of all: those its ways run through.)
    let all = 0;
    for (const n of longest.values()) all = Math.max(all, n);
    const wide = topologyOf(this.layout, all * 16 - ROAD_MARGIN);
    const regions = new Map<number, Set<number>>();
    for (const l of lines) {
      const r = new Set<number>();
      for (const p of this.wayOf(l)) {
        const x = regionOf(wide, p);
        if (x !== null) r.add(x);
      }
      regions.set(l, r);
    }
    // (Joined where they share one, transitively.)
    const root = new Map<number, number>(lines.map((l) => [l, l]));
    const find = (l: number): number => {
      while (root.get(l) !== l) l = root.get(l)!;
      return l;
    };
    for (let i = 0; i < lines.length; i++)
      for (let j = i + 1; j < lines.length; j++) {
        const a = regions.get(lines[i])!;
        const b = regions.get(lines[j])!;
        let shared = false;
        for (const x of a)
          if (b.has(x)) {
            shared = true;
            break;
          }
        if (shared) root.set(find(lines[j]), find(lines[i]));
      }
    const groups = new Map<number, number[]>();
    for (const l of lines) {
      const g = groups.get(find(l)) ?? [];
      g.push(l);
      groups.set(find(l), g);
    }
    const of = new Map<number, { topo: Topology; lines: readonly number[] }>();
    for (const g of groups.values()) {
      if (g.length < 2) continue;
      let n = 0;
      for (const l of g) n = Math.max(n, longest.get(l)!);
      const topo = topologyOf(this.layout, n * 16 - ROAD_MARGIN);
      for (const l of g) of.set(l, { topo, lines: g });
    }
    this.net = { key, marks, of };
    return of;
  }
  private net: { key: readonly number[]; marks: string; of: ReadonlyMap<number, { topo: Topology; lines: readonly number[] }> } | null = null;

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
  private ownWay(train: Train, stand: boolean, book = true): number {
    const net = this.host.drive(train);
    if (net === 0 || train.turnback >= 0 || !this.enabled || this.sim.trainCount < 2 || this.sim.ticks - this.managedTick > 1) {
      if (book && this.ownBooked.delete(train.id)) this.books.unbook(train.id);
      return Infinity;
    }
    const { layout } = this;
    const table = this.books.now();
    const c = this.front(train, net < 0);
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
   * The regions a line's network runs through (`loopsOn`'s, of it and the lines it shares a network with), kept by those:
   * the same sets, the same union.
   */
  private regionsOn(lineId: number, net: { lines: readonly number[] } | undefined): ReadonlySet<number> {
    const of = (l: number) => this.loopCount.get(l)?.regions ?? EMPTY;
    const union = () => {
      const regions = new Set<number>(of(lineId));
      if (net) for (const l of net.lines) for (const r of of(l)) regions.add(r);
      return regions;
    };
    if (!SECTIONS_MEMO.on) return union();
    const from = [of(lineId)];
    if (net) for (const l of net.lines) from.push(of(l));
    const hit = this.regionsMemo.get(lineId);
    if (hit && sameRefs(hit.from, from)) {
      if (SECTIONS_MEMO.verify) {
        SECTIONS_MEMO.hits.regions++;
        const fresh = union();
        if (fresh.size !== hit.regions.size || [...fresh].some((r) => !hit.regions.has(r))) throw new Error(`sections memo: regions of line ${lineId} differ`);
      }
      return hit.regions;
    }
    const regions = union();
    this.regionsMemo.set(lineId, { from, regions });
    return regions;
  }
  private readonly regionsMemo = new Map<number, { from: readonly ReadonlySet<number>[]; regions: ReadonlySet<number> }>();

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

  /**
   * The lap of `engine`'s line (the user's lap rule, 2026-11-13): where two or more of its trains go round a ring of its
   * way with no passing loop on it (dead ends off it allowed), the way round its first train (by engine) goes, as it
   * was first found. Plans for its trains keep to it (`Lap`): one put down the other way round turns in a dead end off
   * the ring and comes out going round with the others, so they follow one another, never meeting head on (branch 2×
   * opposed). Undefined where there's none.
   */
  /**
   * A line-mate going round its line's lap the other way (`againstLap`) while this one, going round with it, asks to go
   * into a dead end off the ring: that one (−1: none). It goes first: it turns there to go round with the rest; this one
   * turned there first comes out facing it, with nowhere to turn (branch 2× opposed: both stood for good).
   */
  private lapYield(st: TrainState, info: LineInfo, way: Way): number {
    const lap = this.lapFor(st.engine);
    if (!lap || way.dest < 0 || info.topo.slots[way.dest]?.kind !== "end" || this.againstLap(st.engine, lap)) return -1;
    for (const u of info.users) if (u !== st.engine && !info.loose.includes(u) && this.againstLap(u, lap)) return u;
    return -1;
  }

  /** Is train `u` going round the ring of `lap` the other way (its front on the ring, heading against it)? */
  private againstLap(u: number, lap: Lap): boolean {
    const t = this.sim.findCar(u)?.train;
    if (!t) return false;
    const net = this.host.drive(t);
    if (net === 0) return false;
    const f = this.front(t, net < 0);
    const piece = this.layout.getPiece(f.pieceId);
    if (!piece) return false;
    const path = getPieceDef(piece.type, piece.flipped).paths[f.pathIndex];
    return lap.against(f.pieceId, f.reversed ? path.from : (path.to ?? -1));
  }

  /** `lapFor`, for the router (its walk's plans keep to the same lap). */
  lapRule(engine: number): Lap | undefined {
    return this.enabled ? this.lapFor(engine) : undefined;
  }

  private lapFor(engine: number): Lap | undefined {
    const lineId = this.host.lineOf(engine);
    if (lineId < 0) return undefined;
    // (Lines sharing its track (`network`) go round one lap: the user's (a) is about trains on one track, not line labels.)
    const lines = this.network().get(lineId)?.lines ?? [lineId];
    let first = lines[0];
    for (let i = 1; i < lines.length; i++) if (lines[i] < first) first = lines[i];
    const hit = this.laps.get(first);
    // (Its lines compared as numbers, not a string joined at every ask.)
    const same = !!hit && hit.revision === this.layout.revision && sameNumbers(hit.lines, lines);
    if (same && (hit.lap || this.sim.ticks === hit.at)) return hit.lap ?? undefined;
    const engines: number[] = [];
    for (const l of lines) engines.push(...this.host.live(l));
    // (None found: looked for again each tick, as its trains move onto the ring. Kept by what `findLap` walks from: the
    // lines' ways, the dead ends, the points and decks, and each train's front and the way it's driven.)
    const from = SECTIONS_MEMO.on && engines.length >= 2 ? this.lapFrom(lines, engines) : null;
    if (from && same && !hit.lap && hit.from && sameRefs(hit.from.refs, from.refs) && sameNumbers(hit.from.nums, from.nums)) {
      if (SECTIONS_MEMO.verify) {
        SECTIONS_MEMO.hits.lap++;
        if (this.findLap(lines, engines) !== null) throw new Error(`sections memo: lap of lines ${lines} differs`);
      }
      hit.at = this.sim.ticks;
      return undefined;
    }
    const lap = engines.length < 2 ? null : this.findLap(lines, engines);
    this.laps.set(first, { revision: this.layout.revision, lines: [...lines], at: this.sim.ticks, lap, from });
    return lap ?? undefined;
  }
  private readonly laps = new Map<number, { revision: number; lines: readonly number[]; at: number; lap: Lap | null; from: { refs: readonly object[]; nums: readonly number[] } | null }>();

  /** What `findLap(lines, engines)` is worked out from, besides the track's revision (see `lapFor`). */
  private lapFrom(lines: readonly number[], engines: readonly number[]): { refs: readonly object[]; nums: readonly number[] } {
    const refs: object[] = [deadEndsOf(this.layout)];
    for (const l of lines) refs.push(this.wayOf(l));
    const nums: number[] = [this.layout.switchesVersion, this.layout.decksVersion];
    for (const e of [...engines].sort((a, b) => a - b)) {
      const t = this.sim.findCar(e)?.train;
      if (!t) {
        nums.push(e, -1);
        continue;
      }
      const back = this.host.drive(t) < 0;
      const b = back ? t.bogies[t.bogies.length - 1] : t.bogies[0];
      nums.push(e, back ? 1 : 0, b.pieceId, b.pathIndex, b.reversed ? 1 : 0);
    }
    return { refs, nums };
  }

  /** `lapFor`'s walk: round the ring from the first of `engines` on it going, the way it goes. */
  private findLap(lines: readonly number[], engines: readonly number[]): Lap | null {
    const { layout } = this;
    const way = new Set<number>();
    for (const l of lines) for (const p of this.wayOf(l)) way.add(p);
    const ends = deadEndsOf(layout);
    const ring = (p: number) => way.has(p) && !ends.regionOf.has(p);
    for (const e of [...engines].sort((a, b) => a - b)) {
      const t = this.sim.findCar(e)?.train;
      if (!t) continue;
      // (Standing (put down, not yet going): its engine's end first, the way it'll go.)
      const f = this.front(t, this.host.drive(t) < 0);
      if (!ring(f.pieceId)) continue;
      const piece = layout.getPiece(f.pieceId);
      if (!piece) continue;
      const path = getPieceDef(piece.type, piece.flipped).paths[f.pathIndex];
      const exit0 = f.reversed ? path.from : (path.to ?? -1);
      if (exit0 < 0) continue;
      const outs = new Map<number, number>([[f.pieceId, exit0]]);
      let at = f.pieceId;
      let exit = exit0;
      let closed = false;
      for (let k = 0; k < SEARCH; k++) {
        const n = next(layout, at, exit);
        if (!n) break;
        if (n.pieceId === f.pieceId) {
          closed = n.entry !== exit0;
          break;
        }
        // (On round the ring: of the ways on, those onto ring pieces. Two: a passing loop on it, no lap.)
        const ws = waysFrom(layout, n.pieceId, n.entry).filter((w) => {
          const m = next(layout, n.pieceId, w.exit);
          return !!m && ring(m.pieceId);
        });
        if (ws.length !== 1 || outs.has(n.pieceId)) break;
        outs.set(n.pieceId, ws[0].exit);
        at = n.pieceId;
        exit = ws[0].exit;
      }
      if (!closed) continue;
      return {
        id: `lap:${lines.join(",")}:${layout.revision}:${f.pieceId}:${exit0}`,
        against: (p, x) => {
          const o = outs.get(p);
          if (o === undefined || o === x) return false;
          const m = next(layout, p, x);
          return !!m && ring(m.pieceId);
        },
      };
    }
    return null;
  }

  /** A line's ends (end slots on its way) its longest train, `length` mm, fits in. */
  private endsOn(lineId: number, topo: Topology, length: number): number {
    const way = this.loopCount.get(lineId)?.way;
    if (!way) return 0;
    let n = 0;
    for (const sl of topo.slots) {
      if (sl.kind !== "end" || sl.length < length) continue;
      for (const p of sl.pieces)
        if (way.has(p)) {
          n++;
          break;
        }
    }
    return n;
  }

  /**
   * Can trains going either way along the line come into a refuge through its mouth piece (its end `into` toward the
   * refuge)? A wye's leg, or a branch off a wye's straight across: from both its other ends. Not a siding off plain
   * points: only those coming at the points from their stem can run in, and with no train following another into a line
   * end (the user's decision 4) the same train would always be the one to step aside and never reach its far stop.
   */
  private bothWaysIn(mouth: number, into: number): boolean {
    const piece = this.layout.getPiece(mouth);
    if (!piece) return false;
    const def = getPieceDef(piece.type, piece.flipped);
    const from = new Set<number>();
    for (const path of def.paths) {
      if (path.to === into && path.from !== into) from.add(path.from);
      if (path.from === into && path.to !== undefined && path.to !== null && path.to !== into) from.add(path.to);
    }
    return from.size >= 2;
  }
  /**
   * Coming out of a refuge off plain points (`mouth`, come onto by its end `into`... the way it leaves by), the line
   * end it runs on to and turns in: does it hold two trains of `length` mm one behind the other? Off plain points, only
   * trains heading one way run into a refuge; the one that stepped aside gets by only by following its line-mate into
   * that end and turning behind it (`followsInto`, the user's (a)). Fuzz seed 7: that end too short, it never got by.
   */
  private convoyEndPast(topo: Topology, mouth: number, into: number, length: number): boolean {
    // (Out of the refuge: through the points from the end that leads into it, on as the track goes to a line end.)
    const piece = this.layout.getPiece(mouth);
    if (!piece) return false;
    const def = getPieceDef(piece.type, piece.flipped);
    const out = def.paths.find((q) => q.from === into || q.to === into);
    if (!out) return false;
    // (On every way the points give, through passing loops too: any line end there that holds two will do (fuzz seed
    // 125: out of the spare end and back through two loops to the far end, to turn behind the train there).)
    const seen = new Set<number>();
    const stack: { pieceId: number; exit: number; k: number }[] = [{ pieceId: mouth, exit: out.from === into ? (out.to ?? -1) : out.from, k: 0 }];
    while (stack.length > 0) {
      const at = stack.pop()!;
      if (at.exit < 0 || at.k >= SEARCH) continue;
      const n = next(this.layout, at.pieceId, at.exit);
      if (!n) continue;
      const key = n.pieceId * 8 + n.entry;
      if (seen.has(key)) continue;
      seen.add(key);
      const sl = topo.slotOf.get(n.pieceId);
      if (sl !== undefined && topo.slots[sl].kind === "end") {
        if (topo.slots[sl].length >= 2 * length + FOLLOW_ROOM) return true;
        continue;
      }
      for (const w of waysFrom(this.layout, n.pieceId, n.entry)) stack.push({ pieceId: n.pieceId, exit: w.exit, k: at.k + 1 });
    }
    return false;
  }

  /**
   * A line's refuges (the user's A1, 2026-11-13): spare sidings and platforms off its way where a train of it can step
   * aside to let another by. Line ends (end slots) not on its way, joined to it where trains going either way can run
   * in (`bothWaysIn`), that its longest train fits, with no industry on them (no depot piece) and no line's stop: their
   * slots. Worked out per topology and line way.
   */
  private refugesOf(lineId: number, topo: Topology, length: number): readonly number[] {
    const way = this.loopCount.get(lineId)?.way;
    if (!way) return NO_SLOTS;
    const key = `${lineId}|${length}`;
    const hit = this.refugeCache.get(topo)?.get(key);
    if (hit && hit.way === way) return hit.slots;
    const out: number[] = [];
    // (Off plain points, only trains heading one way run in; the one that stepped aside gets by only by following its
    // line-mate into a line end and turning behind it (`followsInto`, the user's (a)): only where one of the line's ends
    // holds two of its trains. Else none (fuzz seed 7: its end too short, the one that stepped aside never got by).)
    for (let i = 0; i < topo.slots.length; i++) {
      const sl = topo.slots[i];
      if (sl.kind !== "end" || sl.length < length) continue;
      let onWay = false;
      let spare = true;
      let joined = false;
      for (const p of sl.pieces) {
        if (way.has(p)) onWay = true;
        if (this.layout.getPiece(p)?.type.startsWith("depot")) spare = false;
        const piece = this.layout.getPiece(p);
        if (!piece) continue;
        const def = getPieceDef(piece.type, piece.flipped);
        for (let c = 0; c < def.connectors.length; c++) {
          const n = next(this.layout, p, c);
          if (n && !sl.pieces.has(n.pieceId) && way.has(n.pieceId) && (this.bothWaysIn(n.pieceId, n.entry) || this.convoyEndPast(topo, n.pieceId, n.entry, length))) joined = true;
        }
      }
      if (!onWay && spare && joined) out.push(i);
    }
    let m = this.refugeCache.get(topo);
    if (!m) this.refugeCache.set(topo, (m = new Map()));
    m.set(key, { way, slots: out });
    return out;
  }

  /** Is a loop on its line's way pinned so it's no passing place (see `findLoops`)? */
  private pinnedLoopOn(engine: number): boolean {
    return this.loopCount.get(this.host.lineOf(engine))?.pinnedLoop ?? false;
  }

  /**
   * `loopsOn` within one `line` call: looked up (its stops asked for and compared) once, then each ask only sets which
   * count it last gave (`passingLoops` reads that), as `loopsOn` does. Nothing it's worked out from changes within the
   * call. (`SECTIONS_MEMO`; `verify`: asked afresh too.)
   */
  private loopsNow(lineId: number, topo: Topology, shared = false): number {
    if (!SECTIONS_MEMO.on) return this.loopsOn(lineId, topo, shared);
    const hit = this.keptLoops.get(lineId);
    if (hit && hit.topo === topo) {
      hit.n = shared ? hit.withSignals : hit.plain;
      if (SECTIONS_MEMO.verify) {
        SECTIONS_MEMO.hits.loops++;
        const fresh = this.loopsOn(lineId, topo, shared);
        if (fresh !== hit.n || this.loopCount.get(lineId) !== hit) throw new Error(`SECTIONS_MEMO: loopsOn(${lineId}) kept ${hit.n}, fresh ${fresh}`);
      }
      return hit.n;
    }
    const n = this.loopsOn(lineId, topo, shared);
    this.keptLoops.set(lineId, this.loopCount.get(lineId)!);
    return n;
  }
  private readonly keptLoops = new Map<number, { topo: Topology; n: number; plain: number; withSignals: number }>();

  /** The host's `live` within one `line` call: asked once a line (it goes over every routed engine). */
  private liveNow(lineId: number): readonly number[] {
    if (!SECTIONS_MEMO.on) return this.host.live(lineId);
    const hit = this.keptLive.get(lineId);
    if (hit) {
      if (SECTIONS_MEMO.verify) {
        SECTIONS_MEMO.hits.live++;
        if (!sameNumbers(hit, this.host.live(lineId))) throw new Error(`SECTIONS_MEMO: live(${lineId}) kept ${hit}`);
      }
      return hit;
    }
    const live = this.host.live(lineId);
    this.keptLive.set(lineId, live);
    return live;
  }
  private readonly keptLive = new Map<number, readonly number[]>();

  /**
   * Passing loops on a line's ways between its stops (−1: none of its ways touch a slot: it's left alone). `shared`:
   * signals' waiting points count as slots too (a one-train line taking turns in a network: see `line`).
   */
  private loopsOn(lineId: number, topo: Topology, shared = false): number {
    const stops = this.host.stopPieces(lineId);
    const hit = this.loopCount.get(lineId);
    // (Kept by its stops, the track's revision and the topology (pinning a loop's switches changes it, not the track's
    // revision). Only the count depends on `shared`, so both are worked out at once: `line` asks for a line both ways
    // in a tick (`turns`), and keyed by `shared` too it was worked out afresh at every ask.)
    if (hit && hit.topo === topo && hit.revision === this.layout.revision && hit.slotCount === topo.slots.length && sameNumbers(hit.stops, stops)) {
      hit.n = shared ? hit.withSignals : hit.plain;
      return hit.n;
    }
    const loops = new Set<number>();
    const way = this.wayOf(lineId);
    let slots = 0;
    let signalSlots = 0;
    for (const piece of way) {
      const s = topo.slotOf.get(piece);
      if (s === undefined) continue;
      // (A waiting point alone doesn't make a line managed: an oval with signals is the sim's block working, §3.4.)
      // (Sharing a network with other lines, signals' waiting points count too: it takes its turns with theirs.)
      if (topo.slots[s].kind !== "signal") slots++;
      else signalSlots++;
      if (topo.slots[s].kind === "road") loops.add(topo.slots[s].loop);
    }
    const plain = slots === 0 ? -1 : loops.size;
    const withSignals = slots + signalSlots === 0 ? -1 : loops.size;
    const n = shared ? withSignals : plain;
    // (Its network: the slots and sections its ways run through, and its loops' other roads. A train elsewhere, on
    // track it doesn't use or a layout of its own, is none of its business.)
    const regions = new Set<number>();
    for (const p of way) {
      const r = regionOf(topo, p);
      if (r !== null) regions.add(r);
    }
    for (const sl of topo.slots) if (sl.kind === "road" && loops.has(sl.loop)) regions.add(sl.id);
    // (A dead end its ways go into, all of it: a train anywhere in there is in its way going in (routing spec §5 rule 8).)
    const ends = deadEndsOf(this.layout);
    if (ends.mouths.length > 0) {
      const touched = new Set<number>();
      for (const p of way) {
        const r = ends.regionOf.get(p);
        if (r !== undefined) touched.add(r);
      }
      for (const r of touched)
        for (const p of ends.mouths[r].pieces) {
          const x = regionOf(topo, p);
          if (x !== null) regions.add(x);
        }
    }
    // (A loop on its way pinned so every train takes one road: no passing place till it's unpinned.)
    const pinnedLoop = topo.pinnedLoops.some((pl) => pl.pieces.some((p) => way.has(p)));
    this.loopCount.set(lineId, { stops, revision: this.layout.revision, topo, slotCount: topo.slots.length, n, plain, withSignals, set: loops, way, regions, pinnedLoop });
    return n;
  }

  /** The pieces of a line's ways between its stops (cached by its stops and the track's revision). */
  private wayOf(lineId: number): ReadonlySet<number> {
    const stops = this.host.stopPieces(lineId);
    const key = `${stops.join(",")}|${this.layout.revision}`;
    const hit = this.ways.get(lineId);
    if (hit && hit.key === key) return hit.way;
    const way = new Set<number>();
    for (let i = 0; i < stops.length; i++) {
      const a = stops[i];
      const b = stops[(i + 1) % stops.length];
      if (a === b) continue;
      for (const piece of this.wayPieces(a, b)) way.add(piece);
    }
    this.ways.set(lineId, { key, way });
    return way;
  }
  private readonly ways = new Map<number, { key: string; way: ReadonlySet<number> }>();

  /** The pieces a train goes over from stop piece `from` to stop piece `to`, whichever way out of `from` reaches it. */
  private wayPieces(from: number, to: number): number[] {
    const { layout } = this;
    const out: number[] = [];
    const p = layout.getPiece(from);
    if (!p) return out;
    const def = getPieceDef(p.type, p.flipped);
    for (let c = 0; c < def.connectors.length; c++) {
      if (!plan(layout, { pieceId: from, entry: c, lead: true }, to)) continue;
      let at: { pieceId: number; entry: number } | null = { pieceId: from, entry: c };
      const seen = new Set<number>();
      for (let k = 0; at && k < SEARCH && at.pieceId !== to; k++) {
        const key = at.pieceId * 8 + at.entry;
        if (seen.has(key)) break;
        seen.add(key);
        out.push(at.pieceId);
        const ways = waysFrom(layout, at.pieceId, at.entry);
        if (ways.length === 0) break;
        const best: number = ways.length > 1 ? planWay(layout, at.pieceId, at.entry, ways, to) : 0;
        const w: { exit: number } = ways[best === -1 ? 0 : best];
        // (The end of the line: back the way it came.)
        at = next(layout, at.pieceId, w.exit) ?? next(layout, at.pieceId, at.entry);
      }
    }
    return out;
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
    for (const e of [...this.joinedAt.keys()]) if (!engines.has(e)) this.joinedAt.delete(e);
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

  /** Passing loops on a line's ways, as last worked out (−1: not known, or none of its ways touch a slot). */
  passingLoops(lineId: number): number {
    return this.loopCount.get(lineId)?.n ?? -1;
  }

  /** Is this engine one its line has no room for (held where it stands)? */
  heldForRoom(engine: number): boolean {
    const lineId = this.host.lineOf(engine);
    if (lineId < 0) return false;
    const info = this.line(lineId);
    return info.managed && info.engines.includes(engine) && !info.admitted.has(engine);
  }

  /**
   * What a save keeps of an engine's place on its line: when it came (`joinedAt`: the newest is the one held), and
   * whether its line has no room for it now.
   */
  savedPlace(engine: number): { joined?: number; held?: true } {
    const joined = this.joinedAt.get(engine);
    const lineId = this.host.lineOf(engine);
    const info = this.enabled && lineId >= 0 ? this.line(lineId) : null;
    const held = !!info?.managed && info.engines.includes(engine) && !info.admitted.has(engine);
    return { ...(joined !== undefined ? { joined } : {}), ...(held ? { held: true as const } : {}) };
  }

  /** A loaded engine's place on its line, as saved (`savedPlace`): when it came, and (not held) that it has room. */
  restorePlace(engine: number, lineId: number, place: { joined?: number; held?: boolean }): void {
    if (place.joined !== undefined) {
      this.joinedAt.set(engine, place.joined);
      this.joins = Math.max(this.joins, place.joined);
    }
    if (place.held) this.heldOnLoad.add(lineId);
    else {
      let adm = this.admitted.get(lineId);
      if (!adm) this.admitted.set(lineId, (adm = new Set()));
      adm.add(engine);
    }
  }

  /**
   * Loading done: lines with no train held keep no admission of their own from the save (worked out afresh, as
   * ever); those with one held keep theirs, so the same train stays held.
   */
  restored(): void {
    for (const lineId of [...this.admitted.keys()]) if (!this.heldOnLoad.has(lineId)) this.admitted.delete(lineId);
    this.heldOnLoad.clear();
  }
  private readonly heldOnLoad = new Set<number>();

  /** Has this line's player been told it's full (`onFull`)? Kept in a save, so it isn't said again. */
  toldFullOn(lineId: number): boolean {
    return this.toldFull.has(lineId);
  }

  markToldFull(lineId: number): void {
    this.toldFull.add(lineId);
  }

  putAwayFor(engine: number): number {
    const lineId = this.host.lineOf(engine);
    if (lineId < 0) return -1;
    const info = this.line(lineId);
    if (!info.managed || !info.engines.includes(engine)) return -1;
    let best = -1;
    for (const e of info.engines) {
      if (info.admitted.has(e)) continue;
      if (e === engine) return e;
      if (best === -1 || (this.joinedAt.get(e) ?? 0) > (this.joinedAt.get(best) ?? 0)) best = e;
    }
    return best;
  }
}

const EMPTY: ReadonlySet<number> = new Set();
const NO_NETWORK: ReadonlyMap<number, { topo: Topology; lines: readonly number[] }> = new Map();

/** The same numbers in the same order? */
/** The same members. */
function sameSet(a: ReadonlySet<number>, b: ReadonlySet<number>): boolean {
  if (a.size !== b.size) return false;
  for (const x of a) if (!b.has(x)) return false;
  return true;
}

/** The same things in the same order (by identity). */
function sameRefs<T>(a: readonly T[], b: readonly T[]): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
  return true;
}

function sameNumbers(a: readonly number[], b: readonly number[]): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
  return true;
}

/** A piece's slot (its id) or section (−1 − its id), as one number; null for a piece in neither. */
function regionOf(topo: Topology, pieceId: number): number | null {
  const sl = topo.slotOf.get(pieceId);
  if (sl !== undefined) return sl;
  const sc = topo.sectionOf.get(pieceId);
  return sc !== undefined ? -1 - sc : null;
}
/** The step (mm) a train's own way stands it short of another's axle by, and `clearPointsReach` walks by (`ownWay`). */
const CLEAR_STEP = 16;
const clearAdv = createAdvance();
