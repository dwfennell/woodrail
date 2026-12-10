import { type SignalMode, connectorRef, doubleTrack, junction, overlaps, isRack, routeFrom, type RouteStep, DECK_GLIDE_S, getPieceDef, indexOfRef, pairLeverState, MAX_CONNECTORS, normalizeAngle, pathExitConnector, pathLength, pieceOfRef, type Layout, type PieceDef } from "../track";
import { CAR_SPECS, COUPLER_GAP, opposite, type CarKind, type CarLook, type Pole } from "./cars";
import {
  ADV_BUFFER,
  ADV_OK,
  ADV_OPEN_END,
  advanceCursor,
  createAdvance,
  createWorldSample,
  cursorWorld,
  flipCursor,
  type Cursor,
  type RouteMemory,
  type WorldSample,
} from "./cursor";
import { nearestCursor } from "./nearest";
import { cleanEngineName, pickEngineName } from "./engine-names";
import { ACCELERATION, brakeTo, ENGINE_SPEED, stopDistance } from "./brakes";
import { driveOf, hasEngine, trainLength } from "./train-cars";

/**
 * `findCar` remembers where it last found each car and looks there first; and each train's end faces, and a box round
 * it, are kept as its axles' world places are worked out (`keepFaces`), for the contact checks (`resolveContacts`,
 * `followCap`: every pair of trains a tick) to read, and to pass over a pair too far apart to touch. `on` off: it
 * searches every train, and works every face out afresh, for comparisons. `verify` (or `MEMO_VERIFY=1` in the
 * environment, for the long fuzz): each remembered answer is worked out afresh too, and a difference throws
 * (src/economy/sections-memo.test.ts).
 */
export const SIM_MEMO = { on: true, verify: ((globalThis as { process?: { env: Record<string, string | undefined> } }).process?.env ?? {}).MEMO_VERIFY === "1", hits: { car: 0, faces: 0 } };

export const SIM_HZ = 120;
export const SIM_DT = 1 / SIM_HZ;
/** How long (ticks) a call-on past a signal is remembered for the invariants (`Sim.calledOn`). */
const CALL_ON_KEEP = 10 * SIM_HZ;
/** A train stopped at the end of the line waits this long (2 s) before driving back. */
export const TURNBACK_TICKS = 2 * SIM_HZ;
/**
 * How far back (mm) an engine following another train's engine runs while that one moves (issue #6: about a wagon's
 * length, a gap that reads at a glance), easing down to it (`followCap`); how close it pulls up behind one standing
 * (the stop-short margin: the user's call on #6, it closes up once the one ahead has stopped); and how far apart two
 * engines met head on stand.
 */
const FOLLOW_GAP = 70;
const STOP_GAP = 10;
const NOSE_GAP = 40;
/** How far (mm) an end axle sits in from its car's end face, at most, for `aheadOnTrack`'s reach. */
const FOLLOW_LOOK_PAST = 24;
/**
 * The last resort in `resolveContacts`: within this (mm, and a tick's move) of another engine's back, a follower keeps
 * pace with it. Inside `STOP_GAP`, so it doesn't cut short `followCap`'s easing in (a sudden stop); and small, so
 * trains side by side on a loop's two roads (72 mm apart) never count.
 */
const CONTACT_FOLLOW = 4;
/** For this long (2 s) after coming off a lift, a train still has the right of way over one coming toward it. */
const LIFT_GRACE = 2 * SIM_HZ;
/** Slower than this (mm/s) a train is standing: it doesn't move (or ask for frames) at all. */
const MIN_SPEED = 0.01;

/** How far along the track (mm) a train put back (or loaded) may be moved to find room: a few train lengths. */
const PUT_BACK_REACH = 1200;
/** How far along the track (mm) a re-railed train may be slid to find room, and in what steps. */
const RERAIL_SLIDE = 1200;
const RERAIL_STEP = 24;
/** How far (mm) a part uncoupled from its train is set back from the rest: a small visible gap. */
const DECOUPLE_GAP = 8;
/** How far (mm) a turned train is set down away from the buffer it turned at. */
const TURN_CLEARANCE = 0.05;
/** With no room to turn round at the end of the line, how long (ticks) a train waits before trying again. */
const TURN_RETRY_TICKS = SIM_HZ / 2;
/**
 * How much further (mm) than the standing train's length the piece the line ends on may begin, for `endOfLineBehind`:
 * the follower's inset and gap, the standing train a little short of the end, and a short end piece.
 */
const END_BEHIND_SLACK = 120;

// Motion tuning (mm, s). (Top speed and braking: ./brakes.)
export { ACCELERATION, ENGINE_SPEED } from "./brakes";
const SIDE_HIT_DISTANCE = 12;
/** How far ahead (mm) a train looks for a signal at red, and in what steps: well past its stopping distance. */
const SIGNAL_LOOK = 300;
const SIGNAL_STEP = 12;
/**
 * How far (mm) short of where it's held a train stands with its nose: a red mark's joint, a slot's end (sections). One
 * distance for the sim and sections (routing redesign §6 F2); "at a signal" is otherwise its front axle short of the
 * joint, not a distance.
 */
export const STAND_SHORT = 6;
/** A train fits a stretch (a loop road, a signal's waiting point) if it's this much (mm) shorter than it. */
export const ROAD_MARGIN = 2 * STAND_SHORT;
/** A block runs on through at most this many pieces (a loop with no signal in it ends somewhere). */
const MAX_BLOCK = 64;
/**
 * Where paths meet (a crossing, a switch's roads by its stem: see `track/points.ts` `overlaps`): how far (mm) past its stopping
 * distance a train looks for a piece another train is on or coming onto by a path that meets its own, and how far
 * (mm) short of that piece its front face stops.
 */
const CROSS_LOOK = 24;
const CROSS_GAP = 4;
/**
 * A train coming up to facing points that another train has just left waits this long (s) once they're clear before it
 * goes onto them: time for the player to throw them, so the two go different ways.
 */
export const POINTS_CLEAR_S = 0.5;
/** A train that may not climb a rack stops with its nose this far (mm) short of the rack's joint. */
const RACK_GAP = 6;
/** A train with a rack engine runs this much slower on a rack (its cog clacking round). */
export const RACK_SLOW = 0.5;
/** Paths a piece may have, for keying a piece's path (`crossClaims`). */
const MAX_PATHS = 16;

export interface Car {
  readonly id: number;
  readonly kind: CarKind;
  /** +1 when the car's own front points toward the train's front. */
  facing: 1 | -1;
  /** Pole on the car's own front face; the rear face has the opposite pole. */
  readonly frontPole: Pole;
  /** Engines only: -1 reverse, 0 off, 1 forward, relative to the car's own front. */
  lever: -1 | 0 | 1;
}

export interface Train {
  readonly id: number;
  /** Ticks left before a train resting on a turnback buffer reverses; −1 when not waiting. */
  turnback: number;
  /**
   * Why it last turned back (a buffer, or track that just stops), the piece its front was on, and
   * when (`Sim.ticks`): the engine card says so while it waits and a while after.
   */
  lastTurn?: { cause: TurnCause; pieceId: number; tick: number };
  /** When an engine's lever was last set (`Sim.ticks`): a train just told to go isn't "waiting" yet. */
  leverTick?: number;
  cars: Car[];
  /** Two per car in train order: car0 front, car0 rear, car1 front, … */
  bogies: Cursor[];
  /** Speed along the train's front direction, always ≥ 0 (a negative result flips the train). */
  speed: number;
  derailed: boolean;
  memory: RouteMemory;
  /** World samples of each bogie, refreshed every tick. */
  world: WorldSample[];
}

/**
 * A train's stable key: its lowest engine car id (else, with no engine, its lowest car id). `Train.id` changes when a
 * train turns round, couples or splits; this doesn't: a turned train keeps its cars, a coupled one keeps the key of
 * the part with the lowest engine, and of a split the part with that engine keeps it. Car ids last across a save (v14),
 * so the key does too. Per-train state that must outlive those changes is kept by it (`Sim.held`, `crossClaims`,
 * `turnBlocked`, `endBehind`; the router's waits).
 */
export function trainKey(train: Train): number {
  let engine = -1;
  let any = -1;
  for (const c of train.cars) {
    if (c.kind === "engine" && (engine < 0 || c.id < engine)) engine = c.id;
    if (any < 0 || c.id < any) any = c.id;
  }
  return engine >= 0 ? engine : any;
}

/**
 * Why a train last turned back: a buffer, or track that just stops (an open end). Trains turn round only at the end of
 * the track (routing spec §16 Q3): one in another's way waits for it, however long (see `heldBy`).
 */
/** Why it turned back: a buffer, track that just stops, or its line ending at a stop on through track (`turnBackHere`). */
export type TurnCause = "buffer" | "open-end" | "stop";

/**
 * A train turned round, as told to `Sim.onTurn` (tests and dev checks: the `midTurn` invariant). `how`: at the end of
 * its wait at a line end ("line-end": a buffer, an open end, or close behind a train standing at one, §16 Q9), by
 * `turnNow` ("now": the card's Continue, or giving way), or by `liftAndTurn` ("lift": the player's Reverse on a ring
 * line). `atLineEnd`: the track ahead of its front ended within `LINE_END_NEAR` as it turned.
 */
export interface TurnSeen {
  key: number;
  trainId: number;
  newTrainId: number;
  pieceId: number;
  how: "line-end" | "now" | "lift";
  atLineEnd: boolean;
}

/** How near the end of the track (mm ahead of its front axle) a train turned by `turnNow` must be to be at the line's end. */
export const LINE_END_NEAR = 60;

/**
 * How one train holds another where it stands (`Sim.heldBy`): short of a crossing or switch it's on or coming onto
 * ("cross"), close behind it ("follow"), nose to nose with it ("nose"), against its side ("side"), or at the end of the
 * line with no room to turn round for it ("turn"), or at a red signal whose block (or way, past a path signal) it's on or
 * holds the points of ("signal").
 */
export type HeldHow = "cross" | "follow" | "nose" | "side" | "turn" | "signal";

export type SimEvent =
  | { readonly kind: "derailed"; readonly trainId: number }
  | { readonly kind: "coupled"; readonly trainId: number; readonly absorbedTrainId: number }
  | { readonly kind: "buffer"; readonly trainId: number }
  /** A train was lifted and turned round at a turnback buffer (it keeps its id, `newTrainId` the same; and its cars). */
  | { readonly kind: "turned"; readonly trainId: number; readonly newTrainId: number }
  /** A train came onto a lift too long to fit on its platform: it runs to the platform's end and turns back. */
  | { readonly kind: "lift-refused"; readonly trainId: number; readonly pieceId: number; readonly carIds: readonly number[] }
  /** An axle rolled over a joint between pieces (the toy's clickety-clack). */
  | { readonly kind: "joint"; readonly trainId: number; readonly bogie: number };

/** Distance of each bogie behind the front one, for a train of these cars. */
function bogieOffsets(kinds: readonly CarKind[]): number[] {
  const offsets: number[] = [];
  let d = 0;
  for (let i = 0; i < kinds.length; i++) {
    const spec = CAR_SPECS[kinds[i]];
    if (i > 0) d += COUPLER_GAP + spec.bogieInset;
    offsets.push(d);
    d += spec.length - 2 * spec.bogieInset;
    offsets.push(d);
    d += spec.bogieInset;
  }
  return offsets;
}

export type AddTrainResult = { readonly kind: "placed"; readonly trainId: number } | { readonly kind: "no-room" };

/** Flat per-car state for the renderer. transforms stride 6: x, y, z, heading, pitch, roll. */
export interface SimSnapshot {
  count: number;
  ids: Int32Array;
  kinds: Uint8Array;
  trainIds: Int32Array;
  derailed: Uint8Array;
  /** Engine lever (-1, 0, 1); 0 for unpowered cars. */
  levers: Int8Array;
  transforms: Float32Array;
}

export function createSnapshot(capacity = 64): SimSnapshot {
  return {
    count: 0,
    ids: new Int32Array(capacity),
    kinds: new Uint8Array(capacity),
    trainIds: new Int32Array(capacity),
    derailed: new Uint8Array(capacity),
    levers: new Int8Array(capacity),
    transforms: new Float32Array(capacity * 6),
  };
}

const adv = createAdvance();
/** How far (mm) `coveredBy` steps over a piece's end onto the next. */
const COVER_OVER = 0.5;
const coverAdv = createAdvance();
const EMPTY_PIECES: ReadonlySet<number> = new Set();

/** A train's pieces (see `Sim.coveredBy`), and where its axles were then. */
interface Cover {
  bogies: readonly Cursor[];
  /** Each axle's piece and path (piece × 8 + path), when worked out. */
  at: readonly number[];
  /**
   * The track then (`Layout`'s revision, joints and switches versions): an edit, or a switch thrown under the train,
   * changes what's between its axles, so it's worked out again (QA N2).
   */
  track: number;
  joints: number;
  switches: number;
  pieces: ReadonlySet<number>;
}
const lookAdv = createAdvance();
const crossAdv = createAdvance();
const crossAt: Cursor = { pieceId: -1, pathIndex: 0, reversed: false, s: 0 };
const face = { x: 0, y: 0, z: 0 };
const otherFace = { x: 0, y: 0, z: 0 };
const followFace = { x: 0, y: 0, z: 0 };
const followOther = { x: 0, y: 0, z: 0 };
/** `keepFaces`' and `facesOf`'s scratch face. */
const keptFace = { x: 0, y: 0, z: 0 };
/**
 * A train's kept faces (`Sim.keepFaces`), in a Float64Array: its front face's x, y, z (`F_X`…), its rear face's
 * (`R_X`…), and the box (x and z) round its axles and both faces (`MIN_X`…). Every point the contact checks measure
 * to (an end face, or a point along a car between its axles) is in the box.
 */
const F_X = 0;
const F_Y = 1;
const F_Z = 2;
const R_X = 3;
const R_Y = 4;
const R_Z = 5;
const MIN_X = 6;
const MIN_Z = 7;
const MAX_X = 8;
const MAX_Z = 9;
const FACES = 10;
/**
 * Is (x, z) further than `far` (mm) from kept faces `k`'s box, in x or in z, so further than that from every point in
 * it? (A NaN anywhere reads as near: the pair is looked at as before.)
 */
function farFrom(k: Float64Array, x: number, z: number, far: number): boolean {
  return k[MIN_X] - x > far || x - k[MAX_X] > far || k[MIN_Z] - z > far || z - k[MAX_Z] > far;
}

export class Sim {
  private nextTrainId = 1;
  private nextCarId = 1;
  /** The trains by id, in the order they were put on (`trains()`): one turned round, split or re-railed goes to the end. */
  private readonly byId = new Map<number, Train>();
  private events: SimEvent[] = [];
  /**
   * Optional speed limit for a powered train this tick (mm/s), set by the economy so trains crawl through depots and
   * halt with a wagon under the crane. Infinity for no limit; 0 holds the train where it is.
   */
  speedCap: ((train: Train) => number) | null = null;
  /**
   * Optional: the points a train is held short of by routing (the router's wait, §3.3), or −1. It claims nothing there
   * (`crossCap`): it isn't coming onto them till they're its, and a claim would stop the train they're set for.
   */
  waitsAt: ((train: Train) => number) | null = null;
  /**
   * Optional: how far (mm) ahead of its front axle a train will stand, held short of a loop road's or line end's end by
   * sections (Infinity: not held so). A path signal it stands at, its tail still on points behind, shows it clear with
   * its way free only up to there when that's short of the block's first points: a pair inside a loop road (issue #31)
   * stood red for a train that only had to pull up to the road's end, its tail left on the points behind.
   */
  standsWithin: ((train: Train) => number) | null = null;
  /** May this train turn round nose to nose with a train standing at the end of the line (`endOfLineBehind`)? Sections'. */
  turnsNose: ((train: Train) => boolean) | null = null;
  /** Optional top speed for a powered train (mm/s): a mode's faster engines. Null: every train runs at `ENGINE_SPEED`. */
  topSpeed: ((train: Train) => number) | null = null;
  /** Optional: how quickly a powered train gets up to speed and stops, against the usual (2: twice as quick). */
  quickness: ((train: Train) => number) | null = null;
  /**
   * Optional (Game mode): may this train run onto a rack (`isRack`: it has a rack engine)? One that may not stops short
   * of a rack's end and waits there (`rackHeld`); one that may runs `RACK_SLOW` on it. Null: any train may (Sandbox).
   */
  mayRack: ((train: Train) => boolean) | null = null;
  /** The racks on the layout, found again when its pieces change (`Layout.piecesVersion`). */
  private racks = new Set<number>();
  private racksVersion = -1;
  /** The tick each train (by id) last stood short of a rack it may not climb, and that rack. */
  private readonly rackStops = new Map<number, { tick: number; pieceId: number }>();

  /**
   * The signals on the layout, found again after the track or the marks change (see `trackChanged`): old signal pieces
   * (each road's, keyed by `signalKey`) and the player's marks on joints (`Layout.signals`, keyed by `markKey`), read as
   * one list (signals spec §9: a piece is a mark at its far joint, with its stop point where it is on the piece).
   */
  private signals: SignalAt[] | null = null;
  /** The marks' keys by the joint end they guard (`Signal.at`), for looks ahead and the ends of blocks. */
  private readonly marksAt = new Map<number, number>();
  /** `Layout.signalsVersion` the list was found at. */
  private marksVersion = -1;
  /** Signals by key, and by the joint end they guard (a connector ref: the way out of the piece trains come from). */
  private readonly signalByKey = new Map<number, SignalAt>();
  private readonly signalByExit = new Map<number, SignalAt>();
  /** How many old signal pieces' roads there are (none, and no marks: a path-signal ask is one check). */
  private legacySignals = 0;
  /** The pieces signals guard trains coming from (each signal's `pieceId`). */
  private readonly approaches = new Set<number>();
  /** A stamp of what aspects depend on (trains' pieces, points, locks), as they were last worked out (`updateSignals`). */
  private signalStamp = -1;
  /** Pieces with a train on them, as of the last time aspects were worked out: the paths (a bit each) and one train. */
  private readonly onPieces = new Map<number, { paths: number; trainId: number }>();
  /** The train on each plain block (by key), −1: none. */
  private readonly blockBy = new Map<number, number>();
  /** Each train's answer at each signal it comes to (`bookedPast`), till something changes (`updateSignals`). */
  private readonly bookCache = new Map<string, Booked>();
  private readonly pathPoints: number[] = [];
  private readonly pathChoice: boolean[] = [];
  /** What the nearest train coming to each signal was answered this tick, and last tick (shown: `showSignals`). */
  private comingNear = new Map<number, Booked>();
  /** How far ahead of each the train it shows this tick (`comingNear`) has its stop point: the nearest one's shown. */
  private readonly comingDist = new Map<number, number>();
  /** Signals at rest (no train coming): clear while no train is on the block, not held (`updateSignals`). */
  private readonly restClear = new Map<number, boolean>();
  private comingSeen = new Map<number, Booked>();
  /** The plain track (mm) behind each mark's joint, back to points (`standRoom`), as of `standRoomAt`. */
  private readonly standRooms = new Map<number, number>();
  private standRoomAt = -1;
  /**
   * The router's locks, for path signals (signals spec §3.1, §3.3): `locks` gives −2 if a train may go on over these
   * points (each with whether it has a choice of way there), else the engine holding them against it (−1: no one, it
   * must hold them first); `version` changes whenever a lock does. Null: no router (the way's trains alone).
   */
  pathLocks: {
    locks(train: Train, points: readonly number[], choice: readonly boolean[]): number;
    /** A routed train's way over points with a choice (a path of the piece), come onto at `entry`; −1: as they lie. */
    way(train: Train, pieceId: number, entry: number): number;
    version(): number;
  } | null = null;
  /**
   * A train's leave to go on past a signal (routing redesign §4.4, step 4: part of its booking past it), from whoever
   * grants it track: sections (with the dispatcher off) or the dispatcher. `clearFor` a train at a signal's joint end
   * (`Signal.at`): false, it has no leave past (red for it, whatever the way: it waits there for its turn); true, the
   * owner vouches for the way past too (the dispatcher's holds); null, no say (its way past decides). `aspect` what a
   * signal at rest shows (null: its block decides). `callOn`: let past at red into a line end behind a line-mate
   * standing there (the user's yes, 2026-11-14). `version` moves whenever an answer would. Null: nobody grants track.
   */
  signalOwner: { clearFor(ref: number, trainId: number): boolean | null; aspect?(ref: number): boolean | null; callOn?(ref: number, trainId: number): boolean; version(): number } | null = null;
  /**
   * Call-ons (the user's yes, 2026-11-14): a signal passed at red by a line-mate let into the line end behind the train
   * standing there, to turn behind it (`signalOwner.callOn`): by `${signal key}:${train id}`, the tick. For the invariants
   * (`calledOn`).
   */
  private readonly callOns = new Map<string, number>();
  /** Each signal's aspect as of this tick, by key (`signalKey`): true at clear (its block's free), false at red. */
  private readonly aspects = new Map<number, boolean>();
  /** Goes up whenever a signal's aspect changes, so the view redraws only then. */
  signalsVersion = 0;

  constructor(readonly layout: Layout) {}

  get trainCount(): number {
    return this.byId.size;
  }

  /**
   * Every train, in the order of `trainIds()`, without a new array: the map's own iterator, live. Don't put on, take
   * off, turn round, split or re-rail a train while going through it (each moves a train to the end, so it would come
   * round again): take `trainIds()`, a copy, for that.
   */
  trains(): IterableIterator<Train> {
    return this.byId.values();
  }

  /** The trains' ids, a copy: for a loop that changes the trains (`trains()` doesn't allow it). */
  trainIds(): number[] {
    return [...this.byId.keys()];
  }

  getTrain(id: number): Train | undefined {
    return this.byId.get(id);
  }

  findCar(carId: number): { train: Train; index: number } | undefined {
    // (Where it was last found, if it's still there: that train still on the track, the car still at that place in it.
    // A car is in one train, so that's the train a search would find. Asked hundreds of times a tick by the economy
    // (a car's goods, its line's trains), the search went over every car on the map. `SIM_MEMO`.)
    const kept = SIM_MEMO.on ? this.carAt.get(carId) : undefined;
    if (kept && kept.train.cars[kept.index]?.id === carId && this.byId.get(kept.train.id) === kept.train) {
      if (SIM_MEMO.verify) {
        SIM_MEMO.hits.car++;
        const fresh = this.searchCar(carId);
        if (fresh?.train !== kept.train || fresh.index !== kept.index) throw new Error(`SIM_MEMO: car ${carId} kept in train ${kept.train.id} at ${kept.index}, found ${fresh ? `in ${fresh.train.id} at ${fresh.index}` : "nowhere"}`);
      }
      return { train: kept.train, index: kept.index };
    }
    const found = this.searchCar(carId);
    if (!SIM_MEMO.on) return found;
    // (A car gone from the track is forgotten: what's kept holds no train taken off.)
    if (!found) this.carAt.delete(carId);
    else if (kept) {
      kept.train = found.train;
      kept.index = found.index;
    } else this.carAt.set(carId, { train: found.train, index: found.index });
    return found;
  }

  private searchCar(carId: number): { train: Train; index: number } | undefined {
    for (const train of this.byId.values()) {
      const index = train.cars.findIndex((c) => c.id === carId);
      if (index !== -1) return { train, index };
    }
    return undefined;
  }
  /** Where each car was last found (`findCar`): checked before it's used, never trusted. */
  private readonly carAt = new Map<number, { train: Train; index: number }>();

  drainEvents(): SimEvent[] {
    const e = this.events;
    this.events = [];
    return e;
  }

  /**
   * Put a train down over a dropped point: centred on it, or slid along the track (still covering the point) when a
   * dead end or a switch is too close for it to be centred. `carIds` as for `addTrain`.
   */
  addTrainAround(kinds: readonly CarKind[], at: Cursor, carIds?: readonly number[]): AddTrainResult {
    const offsets = bogieOffsets(kinds);
    const span = offsets[offsets.length - 1];
    // Shifts of the front ahead of the point, nearest centred first; 0 lays the train out behind the point.
    const step = 6;
    const shifts = [span / 2];
    for (let k = step; k <= span / 2; k += step) shifts.push(span / 2 + k, span / 2 - k);
    shifts.push(0, span);
    for (const shift of shifts) {
      const front = { ...at };
      if (shift > 0 && advanceCursor(this.layout, front, shift, null, adv).status !== ADV_OK) continue;
      const r = this.addTrain(kinds, front, carIds);
      if (r.kind === "placed") return r;
    }
    return { kind: "no-room" };
  }

  /** The next car and train ids to be handed out (a save keeps them, v14, so ids aren't reused after a load). */
  idCounters(): { car: number; train: number } {
    return { car: this.nextCarId, train: this.nextTrainId };
  }

  /** Go on from these ids (a load: never below an id already handed out). */
  setIdCounters(ids: { car: number; train: number }): void {
    this.nextCarId = Math.max(this.nextCarId, ids.car);
    this.nextTrainId = Math.max(this.nextTrainId, ids.train);
  }

  /** Is a car with this id on the sim? */
  hasCar(carId: number): boolean {
    return this.findCar(carId) !== undefined;
  }

  /**
   * Put a train back where it was (its leading axle at `lead`); or, when that's taken (another train ran in while it
   * was in the hand, a derailed train lying across another after a crash), on the nearest free stretch along the track
   * either way, within `PUT_BACK_REACH`: so a train lifted, or saved, is never lost where it can fit. `carIds` as for
   * `addTrain`.
   */
  putBack(kinds: readonly CarKind[], lead: Cursor, carIds?: readonly number[]): AddTrainResult {
    const placed = this.addTrain(kinds, lead, carIds);
    if (placed.kind === "placed") return placed;
    const ways = [{ ...lead }, { ...lead }];
    flipCursor(this.layout, ways[1]);
    const open = [true, true];
    for (let moved = 24; moved <= PUT_BACK_REACH; moved += 24) {
      for (let k = 0; k < 2; k++) {
        if (!open[k]) continue;
        advanceCursor(this.layout, ways[k], 24, null, adv);
        if (adv.status !== ADV_OK) {
          open[k] = false;
          continue;
        }
        const at = { ...ways[k] };
        if (k === 1) flipCursor(this.layout, at);
        const r = this.addTrainAround(kinds, at, carIds);
        if (r.kind === "placed") return r;
      }
    }
    return placed;
  }

  /**
   * Place a train whose leading axle sits at `at`, cars trailing behind it. `carIds` reuses the ids of cars being put
   * back (picked up, re-railed), so anything keyed by car id (cargo) stays with them.
   */
  addTrain(kinds: readonly CarKind[], at: Cursor, carIds?: readonly number[], trainId?: number): AddTrainResult {
    const offsets = bogieOffsets(kinds);
    const bogies: Cursor[] = [];
    for (const off of offsets) {
      const c = { ...at };
      flipCursor(this.layout, c);
      advanceCursor(this.layout, c, off, null, adv);
      if (adv.status !== ADV_OK) return { kind: "no-room" };
      flipCursor(this.layout, c);
      bogies.push(c);
    }
    if (this.occupied(bogies)) return { kind: "no-room" };
    const train: Train = {
      id: trainId ?? this.nextTrainId++,
      turnback: -1,
      cars: kinds.map((kind, i) => ({ id: carIds?.[i] ?? this.nextCarId++, kind, facing: 1, frontPole: "N", lever: 0 })),
      bogies,
      speed: 0,
      derailed: false,
      memory: new Map(),
      world: bogies.map(() => createWorldSample()),
    };
    this.byId.set(train.id, train);
    for (const car of train.cars) if (car.kind === "engine" && !this.names.has(car.id)) this.nameEngine(car.id);
    // Put down straddling a switch on the road its points aren't set for (its front out along a branch, its back on
    // the trunk): the rest follow its road onto the switch, not the points, or the train splits across both roads.
    this.rememberStraddledSwitches(train);
    this.refreshWorld(train);
    return { kind: "placed", trainId: train.id };
  }

  /**
   * The train (its id) in the way of turning this one round where it stands (`turnAround`'s room check, from its rear
   * axle back over its stretch), or null: none (the track itself has no room).
   */
  private turnBlocker(train: Train): number | null {
    const n = train.bogies.length;
    const lead = { ...train.bogies[n - 1] };
    flipCursor(this.layout, lead);
    advanceCursor(this.layout, lead, TURN_CLEARANCE, null, adv);
    const offsets = bogieOffsets(train.cars.map((c) => c.kind));
    const bogies: Cursor[] = [];
    for (const off of offsets) {
      const c = { ...lead };
      flipCursor(this.layout, c);
      advanceCursor(this.layout, c, off, null, adv);
      if (adv.status !== ADV_OK) return null;
      flipCursor(this.layout, c);
      bogies.push(c);
    }
    const t = this.occupant(bogies, train);
    return t ? t.id : null;
  }

  /** Would a train with these axles overlap a car already on the floor? */
  private occupied(bogies: Cursor[]): boolean {
    return this.occupant(bogies, null) !== null;
  }

  /** The train with a car where a train with these axles would be (not `except`), or null. */
  private occupant(bogies: Cursor[], except: Train | null): Train | null {
    const w = createWorldSample();
    for (const b of bogies) {
      cursorWorld(this.layout, b, w);
      for (const t of this.byId.values()) {
        if (t === except) continue;
        for (let c = 0; c < t.cars.length; c++) {
          const f = t.world[2 * c];
          const r = t.world[2 * c + 1];
          const inset = CAR_SPECS[t.cars[c].kind].bogieInset;
          const dx = f.x - r.x;
          const dz = f.z - r.z;
          const len = Math.hypot(dx, dz) || 1;
          const proj = ((w.x - r.x) * dx + (w.z - r.z) * dz) / len;
          if (proj < -inset - 10 || proj > len + inset + 10) continue;
          const lateral = Math.abs((w.x - r.x) * dz - (w.z - r.z) * dx) / len;
          if (lateral < 20 && Math.abs(w.y - f.y) < 30) return t;
        }
      }
    }
    return null;
  }

  removeTrain(id: number): boolean {
    const t = this.byId.get(id);
    if (t) {
      const key = trainKey(t);
      this.turnBlocked.delete(key);
      this.endBehind.delete(key);
    }
    return this.byId.delete(id);
  }

  /** The train with this key (`trainKey`) now, if any. */
  trainByKey(key: number): Train | undefined {
    for (const t of this.byId.values()) if (trainKey(t) === key) return t;
    return undefined;
  }

  /** Each car's look, by id (it follows the car when it's picked up and put down again, as ids do). */
  private readonly looks = new Map<number, CarLook>();

  /** Goes up whenever a car's look changes on the track (an engine swapped: its model is built again). */
  looksVersion = 0;

  setLook(carId: number, look: CarLook): void {
    if ((this.looks.get(carId) ?? "classic") === look) return;
    if (look === "classic") this.looks.delete(carId);
    else this.looks.set(carId, look);
    this.looksVersion++;
  }

  lookOf(carId: number): CarLook {
    return this.looks.get(carId) ?? "classic";
  }

  /** Each engine's name, by car id (given as it's first put down: `pickEngineName`; it follows the car, as looks do). */
  private readonly names = new Map<number, string>();
  /** Goes up whenever an engine's name changes (its plate is painted again). */
  namesVersion = 0;

  /** An engine's name ("" for a car that has none: not an engine, or not on the track). */
  nameOf(carId: number): string {
    return this.names.get(carId) ?? "";
  }

  /** Name an engine (as the player typed it: `cleanEngineName`). False when nothing's left of it, or no such engine. */
  setName(carId: number, raw: string): boolean {
    const name = cleanEngineName(raw);
    const found = this.findCar(carId);
    if (!name || !found || found.train.cars[found.index].kind !== "engine") return false;
    if (this.names.get(carId) !== name) {
      this.names.set(carId, name);
      this.namesVersion++;
    }
    return true;
  }

  /**
   * Each engine's livery from the paint shop, by car id (game/paint-shop.ts: a colour scheme's id; none: as it came).
   * Looks only: the sim never reads it, but it follows the car, as names and looks do.
   */
  private readonly liveries = new Map<number, string>();
  /** Goes up whenever an engine is painted (its model is built again). */
  liveriesVersion = 0;

  liveryOf(carId: number): string {
    return this.liveries.get(carId) ?? "";
  }

  /** Paint an engine (`""`: back as it came). */
  setLivery(carId: number, livery: string): void {
    if ((this.liveries.get(carId) ?? "") === livery) return;
    if (livery) this.liveries.set(carId, livery);
    else this.liveries.delete(carId);
    this.liveriesVersion++;
  }

  /** Give a new engine a name no other engine on the track has. */
  private nameEngine(carId: number): void {
    const taken = new Set<string>();
    for (const t of this.byId.values()) for (const c of t.cars) if (c.kind === "engine" && c.id !== carId && this.names.has(c.id)) taken.add(this.names.get(c.id)!);
    this.names.set(carId, pickEngineName(carId, taken));
    this.namesVersion++;
  }

  setLever(carId: number, lever: -1 | 0 | 1): boolean {
    const found = this.findCar(carId);
    if (!found || !CAR_SPECS[found.train.cars[found.index].kind].powered) return false;
    found.train.cars[found.index].lever = lever;
    found.train.leverTick = this.ticks;
    // Whoever set the lever has decided where the train goes: a pending turnback no longer applies.
    found.train.turnback = -1;
    return true;
  }

  /**
   * Turn a standing routed train back where it stands, its line ending at the stop it's at though the track runs on
   * (economy `turnAtLineEnds`): it waits `TURNBACK_TICKS`, as at a buffer, then turns round (a line-end turn). False
   * (nothing done) if it's moving, derailed, riding a deck, or turning back already. `pieceId`: the stop's piece (for
   * its card: where the line ends).
   */
  turnBackHere(trainId: number, pieceId: number): boolean {
    const t = this.byId.get(trainId);
    if (!t || t.derailed || t.speed >= 1 || t.turnback >= 0 || t.bogies.length === 0) return false;
    if (this.rides.size > 0 && this.riding(t)) return false;
    t.speed = 0;
    t.turnback = TURNBACK_TICKS;
    t.lastTurn = { cause: "stop", pieceId, tick: this.ticks };
    return true;
  }

  /**
   * Turn a standing train round now, as it would be at the end of its wait at the end of the line (`turnAround`): its
   * pending turnback is dropped. Returns the turned train (its id and its cars' kept), or null (nothing done) if
   * it's moving, derailed, riding a deck, or there's no room to set it down turned round.
   */
  turnNow(trainId: number): Train | null {
    const t = this.byId.get(trainId);
    if (!t || t.derailed || t.speed >= 1 || t.bogies.length === 0) return null;
    if (this.rides.size > 0 && this.riding(t)) return null;
    const atLineEnd = this.onTurn !== null && this.endAhead(t, LINE_END_NEAR) !== null;
    const turned = this.turnAround(t);
    if (!turned) return null;
    turned.lastTurn = t.lastTurn;
    this.events.push({ kind: "turned", trainId: t.id, newTrainId: turned.id });
    this.onTurn?.({ key: trainKey(t), trainId: t.id, newTrainId: turned.id, pieceId: t.bogies[0].pieceId, how: "now", atLineEnd });
    return turned;
  }

  /**
   * Lift a train, moving or not, and put it down turned round where it stands (`turnAround`), as a child turns a toy
   * train the other way: it sets off again from standing (its levers kept), its pending turnback dropped. A line run
   * the other way round on a ring (lines.ts `reverseLine`). Returns the turned train, or why it couldn't be: off the
   * track ("derailed"), riding a lift or turntable deck ("riding"), or no room to set it down turned round ("no-room",
   * `by`: the train in the way, if one is).
   */
  liftAndTurn(trainId: number): { kind: "turned"; train: Train } | { kind: "derailed" | "riding" | "none" } | { kind: "no-room"; by: number | null } {
    const t = this.byId.get(trainId);
    if (!t || t.bogies.length === 0) return { kind: "none" };
    if (t.derailed) return { kind: "derailed" };
    if (this.rides.size > 0 && this.riding(t)) return { kind: "riding" };
    const atLineEnd = this.onTurn !== null && this.endAhead(t, LINE_END_NEAR) !== null;
    const turned = this.turnAround(t);
    if (!turned) return { kind: "no-room", by: this.turnBlocker(t) };
    turned.lastTurn = t.lastTurn;
    this.turnBlocked.delete(trainKey(t));
    this.events.push({ kind: "turned", trainId: t.id, newTrainId: turned.id });
    this.onTurn?.({ key: trainKey(t), trainId: t.id, newTrainId: turned.id, pieceId: t.bogies[0].pieceId, how: "lift", atLineEnd });
    return { kind: "turned", train: turned };
  }

  /** Turn a car around in place (swaps which magnet faces which way). */
  flipCar(carId: number): boolean {
    const found = this.findCar(carId);
    if (!found) return false;
    const car = found.train.cars[found.index];
    car.facing = car.facing === 1 ? -1 : 1;
    found.train.turnback = -1;
    return true;
  }

  /**
   * Swap ends: the engine runs round its train to the other end and faces the new way, the wagons staying just where
   * they are on the track (as at the end of a real line), so it leads the other way instead of pushing. An engine on
   * its own, one in the middle of a train, or a train with an engine at each end just turns round. Only while the
   * train's stopped; refused where there's no room for the engine at the other end (a buffer, the end of the track,
   * another train). The train keeps its id (a depot working it carries on).
   */
  /**
   * Why Swap ends would be refused now, without trying it (the card greys the button): "moving" (or riding a turning
   * deck), "none" (no such engine, or off the rails), or null. (Room at the other end is only known by trying.)
   */
  runAroundRefusal(engineCarId: number): "moving" | "none" | null {
    const found = this.findCar(engineCarId);
    if (!found || found.train.derailed) return "none";
    const t = found.train;
    // Riding a turning deck: it's moving.
    if (this.rides.size > 0 && this.riding(t)) return "moving";
    // Only turning it (see `runAround`): fine moving or not.
    if (this.runAroundOnlyTurns(t, found.index)) return null;
    return t.speed > 0 ? "moving" : null;
  }

  /** Nothing to run round (an engine alone, mid-train, or with another engine at the far end): Swap ends turns it. */
  private runAroundOnlyTurns(t: Train, i: number): boolean {
    const n = t.cars.length;
    const atFront = i === 0;
    return n === 1 || !(atFront || i === n - 1) || t.cars[atFront ? n - 1 : 0].kind === "engine";
  }

  runAround(engineCarId: number): "ran-round" | "turned" | "moving" | "no-room" | "none" {
    const refused = this.runAroundRefusal(engineCarId);
    if (refused) return refused;
    const found = this.findCar(engineCarId)!;
    const t = found.train;
    const n = t.cars.length;
    const i = found.index;
    const engine = t.cars[i];
    const atFront = i === 0;
    if (this.runAroundOnlyTurns(t, i)) {
      // Nothing to run round: turn it (moving or not, as ever), and the train goes the other way (led by its other
      // engine, if it has one).
      this.flipCar(engineCarId);
      return "turned";
    }
    const cars = atFront ? [...t.cars.slice(1), engine] : [engine, ...t.cars.slice(0, n - 1)];
    const offsets = bogieOffsets(cars.map((c) => c.kind));
    // The new front axle: the first wagon's (staying put) when the engine goes to the back; ahead of it by the
    // engine's length when the engine comes to the front.
    const at: Cursor = { ...t.bogies[atFront ? 2 : 0] };
    if (!atFront) {
      advanceCursor(this.layout, at, offsets[2], null, adv);
      if (adv.status !== ADV_OK) return "no-room";
    }
    const bogies: Cursor[] = [];
    for (const off of offsets) {
      const c = { ...at };
      flipCursor(this.layout, c);
      advanceCursor(this.layout, c, off, null, adv);
      if (adv.status !== ADV_OK) return "no-room";
      flipCursor(this.layout, c);
      bogies.push(c);
    }
    this.byId.delete(t.id);
    const blocked = this.occupied(bogies);
    this.byId.set(t.id, t);
    if (blocked) return "no-room";
    // Facing out from its new end, so it leads.
    engine.facing = atFront ? -1 : 1;
    engine.lever = 0;
    t.cars = cars;
    t.bogies = bogies;
    t.world = bogies.map(() => createWorldSample());
    t.memory = new Map();
    t.turnback = -1;
    this.rememberStraddledSwitches(t);
    this.refreshWorld(t);
    return "ran-round";
  }

  /**
   * Uncouple a car from its neighbour on the engine's side. An engine comes away from its cars (or, in the middle of
   * a train, keeps the ones in front of it). The part with an engine keeps the train's id; the other part becomes a
   * new train, set back a few mm so the gap shows. Only while the train's stopped. Neither part is moving, so they
   * stay apart until an engine drives them together again.
   */
  /** Where `decouple` would split the car's train (the index of the first car of the rear part). */
  private decoupleAt(t: Train, i: number): number {
    const n = t.cars.length;
    if (t.cars[i].kind === "engine") return i === 0 ? 1 : i === n - 1 ? n - 1 : i + 1;
    // The nearest engine decides which side is "the engine's side" (the front, if there's none).
    let e = -1;
    for (let j = 0; j < n; j++) {
      if (t.cars[j].kind === "engine" && (e < 0 || Math.abs(j - i) < Math.abs(e - i))) e = j;
    }
    return e > i ? i + 1 : i;
  }

  /**
   * Why Decouple would be refused now, without trying it (the cards grey the button): "moving" (or riding a turning
   * deck), "alone" (nothing coupled on that side), "none" (no such car, or off the rails), or null.
   */
  decoupleRefusal(carId: number): "moving" | "alone" | "none" | null {
    const found = this.findCar(carId);
    if (!found || found.train.derailed) return "none";
    const t = found.train;
    // Riding a turning deck: it's moving.
    if (this.rides.size > 0 && this.riding(t)) return "moving";
    const k = this.decoupleAt(t, found.index);
    if (k <= 0 || k >= t.cars.length) return "alone";
    return t.speed > 0 ? "moving" : null;
  }

  decouple(carId: number): { kind: "decoupled"; trainId: number } | { kind: "moving" } | { kind: "alone" } | { kind: "none" } {
    const refused = this.decoupleRefusal(carId);
    if (refused) return { kind: refused };
    const found = this.findCar(carId)!;
    const t = found.train;
    const i = found.index;
    const k = this.decoupleAt(t, i);
    const frontHas = t.cars.slice(0, k).some((c) => c.kind === "engine");
    const rearHas = t.cars.slice(k).some((c) => c.kind === "engine");
    const frontKeeps = frontHas || rearHas ? frontHas : i < k;
    const carsA = t.cars.slice(0, k);
    const carsB = t.cars.slice(k);
    const bogiesA = t.bogies.slice(0, 2 * k);
    const bogiesB = t.bogies.slice(2 * k);
    const part: Train = {
      id: this.nextTrainId++,
      turnback: -1,
      cars: frontKeeps ? carsB : carsA,
      bogies: frontKeeps ? bogiesB : bogiesA,
      speed: 0,
      derailed: false,
      memory: new Map(t.memory),
      world: (frontKeeps ? bogiesB : bogiesA).map(() => createWorldSample()),
    };
    t.cars = frontKeeps ? carsA : carsB;
    t.bogies = frontKeeps ? bogiesA : bogiesB;
    t.world = t.bogies.map(() => createWorldSample());
    t.speed = 0;
    t.turnback = -1;
    this.refreshWorld(t);
    // Set the part that went away from the other one: back if it's the rear part, forward if it's the front.
    const moved: Cursor[] = [];
    for (const b of part.bogies) {
      const c = { ...b };
      if (frontKeeps) flipCursor(this.layout, c);
      advanceCursor(this.layout, c, DECOUPLE_GAP, null, adv);
      if (adv.status !== ADV_OK) break;
      if (frontKeeps) flipCursor(this.layout, c);
      moved.push(c);
    }
    if (moved.length === part.bogies.length) {
      this.byId.delete(t.id);
      const blocked = this.occupied(moved);
      this.byId.set(t.id, t);
      if (!blocked) part.bogies = moved;
    }
    this.byId.set(part.id, part);
    this.rememberStraddledSwitches(t);
    this.rememberStraddledSwitches(part);
    this.refreshWorld(part);
    return { kind: "decoupled", trainId: part.id };
  }

  /**
   * Call after the layout changes: trains on removed or lifted pieces derail, as do trains on any piece in
   * `moved` (rotated, moved or flipped out from under them).
   */
  trackChanged(moved: readonly number[] = []): void {
    // Signals are found again (their aspects worked out on the next tick).
    this.signals = null;
    this.lifts = null;
    for (const train of this.byId.values()) {
      if (train.derailed) continue;
      for (const b of train.bogies) {
        if (!this.layout.getPiece(b.pieceId) || this.layout.isLifted(b.pieceId) || moved.includes(b.pieceId)) {
          this.derail(train);
          break;
        }
      }
    }
  }

  /**
   * Is any (railed) train on this piece? Under a car counts, not only under a wheel: a short piece between a car's
   * two bogies, or between two cars, is as taken as one a bogie stands on (see `coveredBy`).
   */
  pieceOccupied(pieceId: number): boolean {
    for (const t of this.byId.values()) if (!t.derailed && this.coveredBy(t).pieces.has(pieceId)) return true;
    return false;
  }

  /** The pieces under a train's cars, end to end (empty for one off the rails or not there). */
  piecesUnder(trainId: number): ReadonlySet<number> {
    const t = this.byId.get(trainId);
    return t && !t.derailed ? this.coveredBy(t).pieces : EMPTY_PIECES;
  }

  /** Per train: the pieces under its cars, and where its end axles were when worked out (see `coveredBy`). */
  private readonly covers = new Map<number, Cover>();

  /**
   * The pieces under a train, from its last axle to its first: its axles' pieces and those walked along the track
   * between (piece to piece), under its cars and their couplings. Not past its end axles: a switch just ahead under
   * the front's overhang is still its to throw. Worked out again only when an axle has come onto another piece, or
   * the train changed.
   */
  private coveredBy(train: Train): Cover {
    const b = train.bogies;
    const last = b[b.length - 1];
    // (Between two axles on given pieces the track between is given too: worked out again only when an axle has come
    // onto another piece, not as it rolls along one.)
    const hit = this.covers.get(train.id);
    const L = this.layout;
    if (hit && hit.bogies === b && hit.at.length === b.length && hit.track === L.revision && hit.joints === L.jointsVersion && hit.switches === L.switchesVersion) {
      let same = true;
      for (let i = 0; i < b.length && same; i++) if (hit.at[i] !== b[i].pieceId * 8 + b[i].pathIndex) same = false;
      if (same) return hit;
    }
    const pieces = new Set<number>();
    for (const x of b) pieces.add(x.pieceId);
    if (b.length > 0) {
      // (Piece to piece: to the end of the one it's on, just over onto the next, while the distance lasts.)
      const walk = (from: Cursor, dist: number) => {
        const c = { ...from };
        for (let done = 0, k = 0; k < 64; k++) {
          const piece = this.layout.getPiece(c.pieceId);
          if (!piece) break;
          const rest = pathLength(getPieceDef(piece.type, piece.flipped).paths[c.pathIndex].geom) - c.s;
          if (done + rest >= dist) break;
          advanceCursor(this.layout, c, rest + COVER_OVER, null, coverAdv);
          if (coverAdv.status !== ADV_OK || coverAdv.moved === 0) break;
          done += coverAdv.moved;
          pieces.add(c.pieceId);
        }
      };
      // (Last axle to first: the cars' lengths and the gaps between, less the first's and last's overhangs.)
      let span = (train.cars.length - 1) * COUPLER_GAP - CAR_SPECS[train.cars[0].kind].bogieInset - CAR_SPECS[train.cars[train.cars.length - 1].kind].bogieInset;
      for (const car of train.cars) span += CAR_SPECS[car.kind].length;
      walk(last, span);
    }
    const cover: Cover = { bogies: b, at: b.map((x) => x.pieceId * 8 + x.pathIndex), track: L.revision, joints: L.jointsVersion, switches: L.switchesVersion, pieces };
    if (this.covers.size > this.byId.size + 8) for (const id of this.covers.keys()) if (!this.byId.has(id)) this.covers.delete(id);
    this.covers.set(train.id, cover);
    return cover;
  }

  /** Fresh car ids, for cars about to be put on the track (so anything shown for them beforehand can match). */
  newCarIds(count: number): number[] {
    const ids: number[] = [];
    for (let i = 0; i < count; i++) ids.push(this.nextCarId++);
    return ids;
  }

  /** Put a (derailed) train back on the nearest track, motor off. Returns the new train id, or -1 if there is no room. */
  rerail(trainId: number, maxDistance = 150, near?: { x: number; z: number }): number {
    const train = this.byId.get(trainId);
    if (!train) return -1;
    const lead = train.world[0];
    const at = near ?? lead;
    const kinds = train.cars.map((c) => c.kind);
    const ids = train.cars.map((c) => c.id);
    for (const heading of [lead.heading, lead.heading + Math.PI]) {
      const near = nearestCursor(this.layout, at.x, at.z, maxDistance, heading);
      if (!near) return -1;
      this.byId.delete(trainId);
      // Where it lies, or slid along the track either way to the nearest stretch that's free (another train may be
      // lying where it came off).
      for (let d = 0; d <= RERAIL_SLIDE; d += RERAIL_STEP) {
        for (const way of d === 0 ? [1] : [1, -1]) {
          const c = { ...near.cursor };
          if (d > 0) {
            if (way === -1) flipCursor(this.layout, c);
            if (advanceCursor(this.layout, c, d, null, adv).status !== ADV_OK) continue;
            if (way === -1) flipCursor(this.layout, c);
          }
          const placed = this.addTrainAround(kinds, c, ids);
          if (placed.kind === "placed") return placed.trainId;
        }
      }
      this.byId.set(trainId, train);
    }
    return -1;
  }

  /**
   * Step a switch to its next route (two-way switches flip; a three-way steps round its three; a turntable's deck turns
   * to its next road). False if it can't: a deck doesn't turn with a train on it, and points don't move under one.
   * `corner`: which of a wye's levers (one at each end: `PieceDef.cornerLevers`, its bit of the state).
   */
  toggleSwitch(pieceId: number, corner = 0): boolean {
    const piece = this.layout.getPiece(pieceId);
    const def = piece ? getPieceDef(piece.type, piece.flipped) : null;
    // A signal piece's lever holds its (first) signal at red, or lets it go.
    if (def?.signal) {
      this.toggleSignal(pieceId, 0);
      return true;
    }
    if (this.pointsHeld(pieceId)) return false;
    if (def?.gated && this.deckRefusal(pieceId)) return false;
    // A lift sends its platform to its other end, with any train standing on it.
    // A lift bridge goes up for a while, and comes down by itself.
    if (def?.drawbridge) return this.raiseBridge(pieceId);
    if (def?.lift) return this.carry(pieceId, (this.layout.switchState(pieceId) + 1) % def.paths.length, def.lift.seconds) !== null;
    if (def?.cornerLevers) {
      this.layout.setSwitchState(pieceId, this.layout.switchState(pieceId) ^ (1 << corner));
      this.updateSignals();
      return true;
    }
    // (A double three-way: the tapped branch's lever, the other put back.)
    if (def?.pairLevers) {
      this.layout.setSwitchState(pieceId, pairLeverState(this.layout.switchState(pieceId), corner));
      this.updateSignals();
      return true;
    }
    const routes = !def ? 2 : def.gated ? def.paths.length : def.paths.filter((p) => p.from === 0).length;
    const was = this.layout.switchState(pieceId);
    if (def?.gated) return this.turnDeck(pieceId, def, (was + 1) % routes, false);
    this.layout.setSwitchState(pieceId, (was + 1) % Math.max(2, routes));
    // A signal held or let go shows it at once (even paused).
    this.updateSignals();
    return true;
  }

  /**
   * Turn a deck (a turntable's, a transfer table's: not a lift) straight to road `road` (Turntable controls: a tap on a
   * road turns the deck to it), over one glide however far round, carrying any train standing wholly on it. False if
   * it can't turn now (`deckRefusal`), it isn't a deck, or it lies along that road already.
   */
  turnDeckTo(pieceId: number, road: number): boolean {
    const piece = this.layout.getPiece(pieceId);
    const def = piece ? getPieceDef(piece.type, piece.flipped) : null;
    if (!def?.gated || def.lift || this.deckRefusal(pieceId)) return false;
    const to = ((road % def.paths.length) + def.paths.length) % def.paths.length;
    if (this.layout.switchState(pieceId) % def.paths.length === to) return false;
    // (Its model always turns on round the same way, `KitStateMotion.round`: a train on it goes round with it.)
    return this.turnDeck(pieceId, def, to, true);
  }

  /**
   * A deck set to road `to`: it joins nothing till it's there, and carries round any train standing on it (`forward`:
   * round the way its model turns, however far, rather than the nearer way).
   */
  private turnDeck(pieceId: number, def: PieceDef, to: number, forward: boolean): boolean {
    const was = this.layout.switchState(pieceId);
    this.layout.setSwitchState(pieceId, to);
    this.layout.setDeckTurning(pieceId, true);
    const done = this.ticks + Math.round(DECK_GLIDE_S * SIM_HZ);
    this.decksTurning.set(pieceId, done);
    this.startRide(pieceId, was % def.paths.length, to, done, forward);
    this.updateSignals();
    return true;
  }

  /**
   * Are these points held by a train on or over them (any car, `piecesUnder`)? Then they can't be thrown: the cars still
   * to come onto them would take the other road (a wye's or a crossover's choice from a branch isn't remembered), and the
   * train would split. Decks, lifts and signals aren't points.
   */
  pointsHeld(pieceId: number): boolean {
    const piece = this.layout.getPiece(pieceId);
    const def = piece && getPieceDef(piece.type, piece.flipped);
    return !!def?.isSwitch && !def.gated && !def.signal && this.pieceOccupied(pieceId);
  }

  /**
   * Why a deck (a turntable's) can't turn now: a train partly on it (it would be torn apart), or one on it that's
   * moving or waiting to turn back, or it's still carrying one round. Null if it can: empty, or carrying trains
   * standing wholly on it (they turn with it: an engine turned round).
   */
  deckRefusal(pieceId: number): DeckRefusal | null {
    // (Points: see `pointsHeld`. Signals are thrown whatever stands on them.)
    const piece = this.layout.getPiece(pieceId);
    const def = piece && getPieceDef(piece.type, piece.flipped);
    if (!def?.gated) return null;
    if (this.rides.has(pieceId) || (def.lift && this.layout.deckTurning(pieceId))) return "turning";
    for (const t of this.byId.values()) {
      if (t.derailed) continue;
      let on = 0;
      for (const b of t.bogies) if (b.pieceId === pieceId) on++;
      if (on === 0) continue;
      if (on < t.bogies.length) return "partly";
      if (t.speed > 0 || t.turnback >= 0) return "moving";
    }
    // A lift waits for a train coming in to its open end (it would run off the end of the line).
    if (def.lift && this.approaching(pieceId)) return "approaching";
    return null;
  }

  /** Ticks run so far (for how long ago something happened). */
  ticks = 0;

  /** Decks turning (see `toggleSwitch`): the tick each is at its next road. */
  private readonly decksTurning = new Map<number, number>();

  /**
   * Trains riding a turning deck, by deck: held still, set on the deck's new road at once (their axles), but drawn
   * carried round from where they stood (`world`), over the deck's glide: a turn by `angle` about (cx, cz), or a slide
   * by (dx, dz) where the deck slides.
   */
  private readonly rides = new Map<
    number,
    { trainIds: number[]; from: WorldSample[][]; angle: number; cx: number; cz: number; dx: number; dz: number; dy: number; start: number; done: number }
  >();

  /**
   * A deck turned from road `from` to `to`: the trains standing on it go with it. Each axle goes to the same place on
   * the new road (its start is the old one's turned or slid there); on a turntable turned past half round the new road
   * points the other way, so the train runs along it the other way.
   */
  private startRide(pieceId: number, from: number, to: number, done: number, forward = false): void {
    const piece = this.layout.getPiece(pieceId)!;
    const def = getPieceDef(piece.type, piece.flipped);
    const riders = [...this.byId.values()].filter((t) => !t.derailed && t.bogies.length > 0 && t.bogies.every((b) => b.pieceId === pieceId));
    if (riders.length === 0 || from === to) return;
    const a = def.paths[from].geom;
    const b = def.paths[to].geom;
    if (a.kind !== "line" || b.kind !== "line") return;
    // The old road's start, turned onto the new road's: by the angle between them, or half round more if that's
    // nearer (then the new road runs the other way).
    let angle = normalizeAngle(b.start.heading - a.start.heading);
    // (Turned straight to a road, `turnDeckTo`, the deck goes on round the way its model turns, up to half round, its
    // road the same either way along: so does the train, the new road then run the other way if the turn's back.)
    const flip = forward ? angle < -1e-9 : Math.abs(angle) > Math.PI / 2;
    if (flip) angle = normalizeAngle(angle + Math.PI);
    const from0 = riders.map((t) => t.world.map((w) => ({ ...w })));
    for (const t of riders) {
      for (const c of t.bogies) {
        c.pathIndex = to;
        // (A cursor's `s` is from where it starts travelling: the same distance from the turned start, on the new
        // road run the other way.)
        if (flip) c.reversed = !c.reversed;
      }
      t.memory.clear();
      this.refreshWorld(t);
    }
    // The move as the world sees it: one axle from where it stood to where it is now gives the turn's centre (or, no
    // turn, the slide).
    const p = from0[0][0];
    const q = riders[0].world[0];
    const ch = Math.cos(angle);
    const sh = Math.sin(angle);
    let cx = 0;
    let cz = 0;
    if (Math.abs(angle) > 1e-9) {
      // q − c = R(p − c): c = (I − R)⁻¹ (q − R p).
      const rx = q.x - (ch * p.x - sh * p.z);
      const rz = q.z - (sh * p.x + ch * p.z);
      const m00 = 1 - ch;
      const m01 = sh;
      const m10 = -sh;
      const m11 = 1 - ch;
      const det = m00 * m11 - m01 * m10;
      cx = (m11 * rx - m01 * rz) / det;
      cz = (-m10 * rx + m00 * rz) / det;
    }
    this.rides.set(pieceId, { trainIds: riders.map((t) => t.id), from: from0, angle, cx, cz, dx: q.x - p.x, dz: q.z - p.z, dy: 0, start: this.ticks, done });
    for (let i = 0; i < riders.length; i++) this.drawCarried(riders[i], from0[i], 0, angle, cx, cz, q.x - p.x, q.z - p.z, 0);
  }

  /** A riding train drawn `e` (0 to 1) of the way round (or across, or up) from where it stood. */
  private drawCarried(t: Train, from: readonly WorldSample[], e: number, angle: number, cx: number, cz: number, dx: number, dz: number, dy: number): void {
    const turn = Math.abs(angle) > 1e-9;
    const ch = Math.cos(angle * e);
    const sh = Math.sin(angle * e);
    for (let i = 0; i < t.world.length && i < from.length; i++) {
      const f = from[i];
      const w = t.world[i];
      if (turn) {
        w.x = cx + ch * (f.x - cx) - sh * (f.z - cz);
        w.z = cz + sh * (f.x - cx) + ch * (f.z - cz);
        w.heading = normalizeAngle(f.heading + angle * e);
      } else {
        w.x = f.x + dx * e;
        w.z = f.z + dz * e;
        w.heading = f.heading;
      }
      w.y = f.y + dy * e;
      w.slope = f.slope;
    }
  }

  /** Riding trains carried on with their decks; a ride over, they're drawn where they now stand. */
  private updateRides(): void {
    this.ridesVersion++;
    for (const [id, r] of this.rides) {
      const over = this.ticks >= r.done;
      const u = over ? 1 : (this.ticks - r.start) / (r.done - r.start);
      const e = u * u * (3 - 2 * u);
      r.trainIds.forEach((tid, i) => {
        const t = this.byId.get(tid);
        // (One that came off the rails meanwhile, a deck picked up under it, lies where it fell.)
        if (!t || t.derailed) return;
        if (over) this.refreshWorld(t);
        else this.drawCarried(t, r.from[i], e, r.angle, r.cx, r.cz, r.dx, r.dz, r.dy);
      });
      if (over) this.rides.delete(id);
    }
  }

  /** Is a train standing on this deck (one it would carry round if it turned)? */
  /**
   * The deck (a turntable's: a gated piece) the train with this car stands still wholly on, or -1: moving or waiting to
   * turn back, partly on, derailed, or on ordinary track. (A tap there is the deck's: see `Interaction.pick`.)
   */
  deckUnder(carId: number): number {
    const found = this.findCar(carId);
    if (!found) return -1;
    const t = found.train;
    if (t.derailed || t.speed > 0 || t.turnback >= 0 || t.bogies.length === 0) return -1;
    const pieceId = t.bogies[0].pieceId;
    if (t.bogies.some((b) => b.pieceId !== pieceId)) return -1;
    const piece = this.layout.getPiece(pieceId);
    return piece && getPieceDef(piece.type, piece.flipped).gated ? pieceId : -1;
  }

  deckCarries(pieceId: number): boolean {
    for (const t of this.byId.values()) if (!t.derailed && t.bogies.some((b) => b.pieceId === pieceId)) return true;
    return false;
  }

  /** Is this train standing: not moving, nor riding a turning deck? (What a wagon card's Empty needs.) */
  standing(train: Train): boolean {
    return train.speed <= 0 && !(this.rides.size > 0 && this.riding(train));
  }

  /** Is this train riding a turning deck (held still)? */
  private riding(train: Train): boolean {
    for (const r of this.rides.values()) if (r.trainIds.includes(train.id)) return true;
    return false;
  }

  // ---- lifts (a train lift: `PieceDef.lift`) ------------------------------------------------------------------

  /** Goes up on every tick a deck or lift is carrying (or moving empty), so its moving parts are redrawn only then. */
  ridesVersion = 0;
  /** The lifts on the layout (found again after the track changes), or null till then. */
  private lifts: number[] | null = null;
  /** Ticks each lift's been ready to go (a train halted on it, or one waiting at its far end): its dwell. */
  private readonly liftWaits = new Map<number, number>();
  /** Lifts a train is waiting at the far (closed) end of this tick: they come for it once empty. */
  private readonly liftCalls = new Set<number>();
  /** Trains told they're too long for a lift (once each time they come onto one). */
  private readonly liftRefused = new Set<number>();

  /**
   * The new move: carry the trains standing wholly on a deck from the road it lies on (end A) to road `to` (end B)
   * over `seconds`. Each axle goes at once to the same spot on the new road (straight roads: the spot across, or above,
   * from where it stood), running the same way, so a train driving in drives on out at the far end with its lever
   * left on; the trains are drawn carried there over the time (`ridesVersion`), held still, nothing coupling to them.
   * The deck joins nothing meanwhile (`Layout.deckTurning`: the far end holds trains like a red signal). It moves only
   * as the sim ticks, so paused, a ride holds where it is. A lift's tap, and its own ride once a train's halted on it,
   * come here. The riders' ids, or null if it can't (`deckRefusal`, or not straight roads).
   */
  carry(pieceId: number, to: number, seconds: number): number[] | null {
    const piece = this.layout.getPiece(pieceId);
    const def = piece && getPieceDef(piece.type, piece.flipped);
    if (!def?.gated || this.deckRefusal(pieceId)) return null;
    const from = this.layout.switchState(pieceId) % def.paths.length;
    const a = def.paths[from]?.geom;
    const b = def.paths[to]?.geom;
    if (from === to || a?.kind !== "line" || b?.kind !== "line") return null;
    const done = this.ticks + Math.max(1, Math.round(seconds * SIM_HZ));
    this.layout.setSwitchState(pieceId, to);
    this.layout.setDeckTurning(pieceId, true);
    this.decksTurning.set(pieceId, done);
    const riders = [...this.byId.values()].filter((t) => !t.derailed && t.bogies.length > 0 && t.bogies.every((c) => c.pieceId === pieceId));
    const from0 = riders.map((t) => t.world.map((w) => ({ ...w })));
    const lenA = a.length;
    const lenB = b.length;
    const bh = b.start.heading;
    for (const t of riders) {
      for (const c of t.bogies) {
        // Where it stands in the piece, and which way it runs; then the same on the new road.
        const u = c.reversed ? lenA - c.s : c.s;
        const px = a.start.x + u * Math.cos(a.start.heading);
        const pz = a.start.z + u * Math.sin(a.start.heading);
        const way = a.start.heading + (c.reversed ? Math.PI : 0);
        const ub = Math.min(lenB, Math.max(0, (px - b.start.x) * Math.cos(bh) + (pz - b.start.z) * Math.sin(bh)));
        c.pathIndex = to;
        c.reversed = Math.cos(way - bh) < 0;
        c.s = c.reversed ? lenB - ub : ub;
      }
      t.memory.clear();
      this.refreshWorld(t);
    }
    // The move as the world sees it (one axle from where it stood to where it is now; empty, the roads' own).
    const p = from0[0]?.[0];
    const q = riders[0]?.world[0];
    const dx = p && q ? q.x - p.x : 0;
    const dz = p && q ? q.z - p.z : 0;
    const dy = p && q ? q.y - p.y : b.y0 - a.y0;
    this.rides.set(pieceId, { trainIds: riders.map((t) => t.id), from: from0, angle: 0, cx: 0, cz: 0, dx, dz, dy, start: this.ticks, done });
    for (let i = 0; i < riders.length; i++) this.drawCarried(riders[i], from0[i], 0, 0, 0, 0, dx, dz, dy);
    this.updateSignals();
    return riders.map((t) => t.id);
  }

  /**
   * Where a lift's platform stands: 0 at its first end (path 0), 1 at its second, between while it's carrying (eased,
   * as its riders are drawn). Its switch state for any other piece.
   */
  liftPosition(pieceId: number): number {
    const piece = this.layout.getPiece(pieceId);
    const def = piece && getPieceDef(piece.type, piece.flipped);
    if (!def) return 0;
    if (def.drawbridge) return this.bridgePosition(pieceId);
    const at = this.layout.switchState(pieceId) % Math.max(1, def.paths.length);
    const r = this.rides.get(pieceId);
    if (!r || !def.lift) return at;
    const u = Math.min(1, Math.max(0, (this.ticks - r.start) / (r.done - r.start)));
    const e = u * u * (3 - 2 * u);
    return 1 - at + (2 * at - 1) * e;
  }

  private readonly ridingOut: number[] = [];

  /**
   * The lifts riding now (carrying a train, or going empty), for their sound: none (a comparison) while nothing rides.
   * The list is reused: read it before the next call.
   */
  ridingLifts(): readonly number[] {
    this.ridingOut.length = 0;
    if (this.rides.size === 0) return this.ridingOut;
    for (const id of this.rides.keys()) if (this.liftDef(id)) this.ridingOut.push(id);
    return this.ridingOut;
  }

  /**
   * May this lift be taken up, moved, turned or flipped now? Not while it's carrying a train or going (it would leave
   * the train in mid-air), nor with a train on it: false then. True for any other piece.
   */
  liftFree(pieceId: number): boolean {
    if (!this.liftDef(pieceId)) return true;
    return !this.rides.has(pieceId) && !this.layout.deckTurning(pieceId) && !this.pieceOccupied(pieceId);
  }

  /** The lifts that mustn't be taken up or moved now (`liftFree`): none, at once, on a layout without a lift. */
  heldLifts(): number[] {
    if (this.lifts !== null && this.lifts.length === 0) return [];
    const out: number[] = [];
    for (const id of this.lifts ?? this.layout.pieceIds()) if (this.liftDef(id) && !this.liftFree(id)) out.push(id);
    return out;
  }

  /** A train at a lift, for its engine's card: being carried, waiting at it (held at its far end, or on it), or null. */
  liftState(trainId: number): "riding" | "waiting" | null {
    const t = this.byId.get(trainId);
    if (!t || t.derailed || !this.lifts || this.lifts.length === 0) return null;
    for (const [id, r] of this.rides) if (r.trainIds.includes(t.id) && this.liftDef(id)) return "riding";
    return t.speed < 1 && driveOf(t) !== 0 && this.liftCap(t, false) === 0 ? "waiting" : null;
  }

  /**
   * Lift bridges up (or on their way up or down), by piece id: the tick each began to rise. It rises over
   * `BRIDGE_RISE_S`, stays up `BRIDGE_UP_S`, comes down over `BRIDGE_RISE_S`, and joins nothing meanwhile
   * (`Layout.deckTurning`): trains coming to it halt at its end, as at a closed lift. Not saved: a loaded bridge is down.
   */
  private readonly raised = new Map<number, number>();

  /** A lift bridge's def, or undefined. */
  private bridgeDef(pieceId: number): PieceDef | undefined {
    const p = this.layout.getPiece(pieceId);
    const def = p && getPieceDef(p.type, p.flipped);
    return def?.drawbridge ? def : undefined;
  }

  /**
   * Raise a lift bridge for a boat (the water's hook, or a tap): up, a while, and down by itself. Refused (false) with
   * a train on it or coming in within its braking distance, or while it's already up: the boat waits and asks again.
   */
  raiseBridge(pieceId: number): boolean {
    if (!this.bridgeDef(pieceId) || this.raised.has(pieceId) || this.pieceOccupied(pieceId) || this.approaching(pieceId)) return false;
    this.raised.set(pieceId, this.ticks);
    this.layout.setDeckTurning(pieceId, true);
    this.ridesVersion++;
    return true;
  }

  /** Is this lift bridge up (or moving): a boat may pass under it while `bridgeOpen`. */
  bridgeRaised(pieceId: number): boolean {
    return this.raised.has(pieceId);
  }

  /** Is this lift bridge all the way up now (a boat under it passes)? */
  bridgeOpen(pieceId: number): boolean {
    const at = this.raised.get(pieceId);
    if (at === undefined) return false;
    const t = (this.ticks - at) / SIM_HZ;
    return t >= BRIDGE_RISE_S && t <= BRIDGE_RISE_S + BRIDGE_UP_S;
  }

  /** How high a raised bridge's span stands: 0 down, 1 up, eased between. */
  private bridgePosition(pieceId: number): number {
    const at = this.raised.get(pieceId);
    if (at === undefined) return 0;
    const t = (this.ticks - at) / SIM_HZ;
    const u = t < BRIDGE_RISE_S ? t / BRIDGE_RISE_S : t <= BRIDGE_RISE_S + BRIDGE_UP_S ? 1 : Math.max(0, 1 - (t - BRIDGE_RISE_S - BRIDGE_UP_S) / BRIDGE_RISE_S);
    return u * u * (3 - 2 * u);
  }

  /** Each raised bridge, once a tick: its span moving (redrawn) or held up, and down again in the end. */
  private updateBridges(): void {
    for (const [id, at] of this.raised) {
      const t = (this.ticks - at) / SIM_HZ;
      if (!this.bridgeDef(id) || t >= 2 * BRIDGE_RISE_S + BRIDGE_UP_S) {
        this.raised.delete(id);
        this.layout.setDeckTurning(id, false);
        this.ridesVersion++;
      } else if (t < BRIDGE_RISE_S || t > BRIDGE_RISE_S + BRIDGE_UP_S) this.ridesVersion++;
    }
  }

  /**
   * How fast a train may go for a raised lift bridge ahead: to halt with its front face at the joint, as at a closed
   * lift. Infinity otherwise (and at once with none up).
   */
  private bridgeCap(train: Train): number {
    if (this.raised.size === 0) return Infinity;
    const lead = train.bogies[0];
    const inset = CAR_SPECS[train.cars[0].kind].bogieInset;
    const v = train.speed;
    const c: Cursor = { ...lead };
    advanceCursor(this.layout, c, stopDistance(v) + 2 * v * SIM_DT + LIFT_LOOK + inset, null, lookAdv);
    if (lookAdv.status !== ADV_OPEN_END) return Infinity;
    const p = this.layout.getPiece(c.pieceId)!;
    const exit = pathExitConnector(getPieceDef(p.type, p.flipped), c.pathIndex, c.reversed);
    const joined = exit < 0 ? -1 : this.layout.joinedConnector(connectorRef(c.pieceId, exit));
    if (joined === -1 || !this.raised.has(pieceOfRef(joined))) return Infinity;
    return brakeTo(lookAdv.moved - inset - LIFT_FACE_GAP);
  }

  /** A train held at a raised lift bridge, for its engine's card. */
  bridgeWait(trainId: number): boolean {
    const t = this.byId.get(trainId);
    return !!t && !t.derailed && t.speed < 1 && driveOf(t) !== 0 && this.bridgeCap(t) === 0;
  }

  /** A lift piece's def, or undefined. */
  private liftDef(pieceId: number): PieceDef | undefined {
    const p = this.layout.getPiece(pieceId);
    const def = p && getPieceDef(p.type, p.flipped);
    return def?.lift ? def : undefined;
  }

  /**
   * How fast a train may go for the lifts: on a platform, coming in, to halt with its front just short of its end (if
   * it fits: else it runs on to the end and turns back, told so once); coming up to a lift's end that's closed (its
   * platform away or moving) or busy (another train on it), to halt with its front face at the joint, as at a red
   * signal (and, standing there, it calls the platform: `record`). Infinity otherwise.
   */
  private liftCap(train: Train, record: boolean): number {
    const lead = train.bogies[0];
    const def = this.liftDef(lead.pieceId);
    if (def) {
      // Heading out (carried, or turned back at the end): away it goes.
      if (lead.reversed) return Infinity;
      const len = pathLength(def.paths[lead.pathIndex].geom);
      if (trainLength(train) > len - 2 * LIFT_FACE_GAP) {
        if (record && !this.liftRefused.has(train.id)) {
          this.liftRefused.add(train.id);
          this.events.push({ kind: "lift-refused", trainId: train.id, pieceId: lead.pieceId, carIds: train.cars.map((c) => c.id) });
        }
        return Infinity;
      }
      return brakeTo(len - LIFT_FACE_GAP - CAR_SPECS[train.cars[0].kind].bogieInset - lead.s);
    }
    if (record && this.liftRefused.size > 0) this.liftRefused.delete(train.id);
    const inset = CAR_SPECS[train.cars[0].kind].bogieInset;
    const v = train.speed;
    const look = stopDistance(v) + 2 * v * SIM_DT + LIFT_LOOK + inset;
    const c: Cursor = { ...lead };
    advanceCursor(this.layout, c, look, null, lookAdv);
    let liftId = -1;
    let dist = 0;
    let on: Train | null = null;
    if (lookAdv.status === ADV_OPEN_END) {
      // The end it runs to: a lift's, closed?
      const p = this.layout.getPiece(c.pieceId)!;
      const exit = pathExitConnector(getPieceDef(p.type, p.flipped), c.pathIndex, c.reversed);
      const joined = exit < 0 ? -1 : this.layout.joinedConnector(connectorRef(c.pieceId, exit));
      if (joined === -1 || !this.liftDef(pieceOfRef(joined))) return Infinity;
      liftId = pieceOfRef(joined);
      dist = lookAdv.moved;
    } else if (c.pieceId !== lead.pieceId && this.liftDef(c.pieceId) && (on = this.liftUser(c.pieceId, train))) {
      liftId = c.pieceId;
      dist = lookAdv.moved - c.s;
    } else return Infinity;
    const room = dist - inset - LIFT_FACE_GAP;
    if (record && v < 1 && room < 1) {
      this.liftCalls.add(liftId);
      // (Another train on the lift: it waits for that one, however long, saying who for.)
      if (on) this.holdBy(train, on, "follow");
    }
    return brakeTo(room);
  }

  /** Is this train coming off a lift: on its platform, or off it within the last `LIFT_GRACE` ticks? */
  private comingOffLift(t: Train): boolean {
    if (!this.lifts || this.lifts.length === 0) return false;
    if (this.onLift(t)) return true;
    const off = this.offLift.get(t.id);
    return off !== undefined && this.ticks - off < LIFT_GRACE;
  }

  /** When each train was last on a lift (`Sim.ticks`), for `comingOffLift`: kept a moment, then forgotten. */
  private readonly offLift = new Map<number, number>();
  /**
   * Who's on the way onto each piece where paths meet, by the path it'll take (`pieceId * MAX_PATHS + path`): the train,
   * and the tick it said so (good that tick and the next). See `crossCap`.
   */
  /**
   * Told of every turn round (`TurnSeen`), after it: the tests' and dev checks' `midTurn`. Null (the game's default):
   * nothing is worked out for it. Setting it changes no move.
   */
  onTurn: ((e: TurnSeen) => void) | null = null;
  /** Told when a train has turned round (`onTurnedRound`): it keeps its id, so per-run state is cleared by its owners. */
  private readonly turnedHooks: ((trainId: number) => void)[] = [];

  /**
   * Be told when a train turns round end for end (at the end of its line, by the player, lifted): it keeps its id
   * (routing redesign step 3), so state kept per run (a visit to a stop, a school run's pass, a service) ends here, as
   * it ended when a turn gave a new id. Returns a function that stops the telling.
   */
  onTurnedRound(fn: (trainId: number) => void): () => void {
    this.turnedHooks.push(fn);
    return () => {
      const i = this.turnedHooks.indexOf(fn);
      if (i >= 0) this.turnedHooks.splice(i, 1);
    };
  }
  private readonly crossClaims = new Map<number, { key: number; tick: number }>();
  /** Points a train coming up to them last saw another train on (`onPoints`), and when. */
  private readonly pointsSeen = new Map<number, { key: number; tick: number }>();
  /**
   * Trains held where they stand by another train (`heldBy`): short of a piece where paths meet that it's on or coming
   * onto (`crossCap`), close behind it or nose to nose with it (`followCap`), or against its side; and the tick it was
   * last so (good that tick and the next). By train key (`trainKey`), as is `by`.
   */
  private readonly held = new Map<number, { by: number; how: HeldHow; tick: number }>();
  /** Trains waiting at the end of the line with no room to turn round: the train in the way (`Sim.tick`). By key. */
  private readonly turnBlocked = new Map<number, number>();
  /**
   * Trains waiting to turn back close behind a train standing at the end of the line: that train (`endOfLineBehind`).
   * By key.
   */
  private readonly endBehind = new Map<number, number>();
  /** The train (its key: its lowest engine's id) this one is turning back close behind (§16 Q9), or −1. */
  turnedBehind(train: Train): number {
    return this.endBehind.get(trainKey(train)) ?? -1;
  }

  /**
   * A train pulled up close behind another standing at the end of the line (the user's decision, routing spec §16 Q9):
   * that train is its end of the line, so it waits there and turns round as at a buffer (the end-of-line flip), and
   * heads back engine first. Only where the track ahead ends (a buffer or open end, no points with a choice) within
   * the standing train's length and a little: mid-line, a train in the way is waited for, never turned back from (§16
   * Q3). Asked only of a train standing held close behind another ("follow", this tick).
   */
  private endOfLineBehind(train: Train): void {
    const h = this.held.get(trainKey(train));
    // (Close behind it, or met nose to nose with it: either way it stands at the end of the line, and this one turns.)
    if (!h || (h.how !== "follow" && (h.how !== "nose" || !this.turnsNose?.(train))) || h.tick !== this.ticks) return;
    const b = this.trainByKey(h.by);
    // (Not a train on a lift or a turntable's deck: that's a ride, waited for, not the end of the line.)
    if (!b || b.derailed || b.speed > 0 || this.onLift(b) || (this.rides.size > 0 && this.riding(b))) return;
    const net = driveOf(train);
    if (net <= 0) return;
    let len = 0;
    for (const c of b.cars) len += CAR_SPECS[c.kind].length;
    const end = this.endAhead(train, len + COUPLER_GAP * b.cars.length + END_BEHIND_SLACK);
    if (!end) return;
    train.turnback = TURNBACK_TICKS;
    train.lastTurn = { cause: end.cause, pieceId: end.pieceId, tick: this.ticks };
    this.endBehind.set(trainKey(train), h.by);
    this.events.push({ kind: "buffer", trainId: train.id });
  }

  /**
   * Where the track ahead of a train's front ends (a buffer, or track that just stops) within `within` mm, with no
   * points that give a choice on the way; null if it doesn't.
   */
  private endAhead(train: Train, within: number): { cause: TurnCause; pieceId: number } | null {
    const c = crossAt;
    Object.assign(c, train.bogies[0]);
    let dist = -c.s;
    for (let k = 0; k < MAX_BLOCK; k++) {
      const piece = this.layout.getPiece(c.pieceId);
      if (!piece) return null;
      const def = getPieceDef(piece.type, piece.flipped);
      // (A lift or a turntable's deck goes on somewhere else: not the end of the line.)
      if (def.lift || def.gated) return null;
      const path = def.paths[c.pathIndex];
      // (Points that would give a choice from this end: not the end of the line.)
      const entry = c.reversed ? path.to : path.from;
      if (k > 0 && def.paths.filter((p) => p.from === entry || p.to === entry).length > 1) return null;
      // (This piece begins beyond the reach: the end, if any, is too far.)
      if (dist > within) return null;
      const len = pathLength(path.geom);
      dist += len;
      advanceCursor(this.layout, c, len - c.s + 0.01, null, crossAdv);
      if (crossAdv.status === ADV_BUFFER || crossAdv.status === ADV_OPEN_END) return { cause: crossAdv.status === ADV_BUFFER ? "buffer" : "open-end", pieceId: c.pieceId };
      if (crossAdv.status !== ADV_OK) return null;
      c.s = 0;
    }
    return null;
  }

  /**
   * The train (its id) holding this one where it stands, this tick or the last: one it waits for short of a crossing or
   * switch, one it's close behind, or one it has met nose to nose; null if none. Nothing turns it back: it waits as long
   * as that train stays (routing spec §16 Q3), and wait chains (economy/stalls.ts) see who for.
   */
  heldBy(trainId: number): number | null {
    const t = this.byId.get(trainId);
    const h = t && this.held.get(trainKey(t));
    if (!h || h.tick < this.ticks - 1) return null;
    return this.trainByKey(h.by)?.id ?? null;
  }

  /** How `heldBy`'s train holds this one (null: none does). */
  heldHow(trainId: number): HeldHow | null {
    const t = this.byId.get(trainId);
    const h = t && this.held.get(trainKey(t));
    return h && h.tick >= this.ticks - 1 && this.trainByKey(h.by) ? h.how : null;
  }

  private holdBy(train: Train, by: Train, how: HeldHow): void {
    const key = trainKey(train);
    const h = this.held.get(key);
    if (h) {
      h.by = trainKey(by);
      h.how = how;
      h.tick = this.ticks;
      return;
    }
    this.held.set(key, { by: trainKey(by), how, tick: this.ticks });
    // (Trains come and go: what's said of gone ones, or long ago, goes.)
    if (this.held.size > 4 * this.byId.size) for (const [k, x] of this.held) if (x.tick < this.ticks - 1 || !this.trainByKey(k)) this.held.delete(k);
  }

  /** Is any of this train on a lift's platform? */
  private onLift(t: Train): boolean {
    if (!this.lifts || this.lifts.length === 0) return false;
    for (const b of t.bogies) if (this.liftDef(b.pieceId)) return true;
    return false;
  }

  /** A train other than `me` on this lift, or null. */
  private liftUser(pieceId: number, me: Train): Train | null {
    for (const t of this.byId.values()) {
      if (t === me || t.derailed) continue;
      for (const b of t.bogies) if (b.pieceId === pieceId) return t;
    }
    return null;
  }

  /**
   * Is a train coming in to this lift within its braking distance (and a margin), so that if the lift went now it
   * would run up to the end it closes? Trains on it are looked at by the caller.
   */
  private approaching(pieceId: number): boolean {
    for (const t of this.byId.values()) {
      if (t.derailed || t.bogies.length === 0 || t.bogies.some((b) => b.pieceId === pieceId)) continue;
      const net = driveOf(t);
      if (t.speed === 0 && net === 0) continue;
      // Standing, held at a lift's end (waiting behind the train it's carrying) or at a red signal: it isn't coming.
      if (t.speed === 0 && (this.liftCap(t, false) === 0 || this.signalCap(t) === 0 || this.bridgeCap(t) === 0)) continue;
      // Standing, about to set off backwards: its back leads.
      const back = t.speed === 0 && net < 0;
      const c: Cursor = { ...(back ? t.bogies[t.bogies.length - 1] : t.bogies[0]) };
      if (back) flipCursor(this.layout, c);
      const inset = CAR_SPECS[t.cars[back ? t.cars.length - 1 : 0].kind].bogieInset;
      advanceCursor(this.layout, c, stopDistance(t.speed) + LIFT_LOOK + inset, null, lookAdv);
      if (c.pieceId === pieceId) return true;
    }
    return false;
  }

  /**
   * Each lift, once a tick: a train halted on its platform (its lever on), or one waiting at its far end while it
   * stands empty, makes it ready; ready for `LIFT_DWELL` ticks, and no train coming in, it goes (`carry`).
   */
  private updateLifts(): void {
    if (this.lifts === null) {
      this.lifts = [];
      for (const id of this.layout.pieceIds()) if (this.liftDef(id)) this.lifts.push(id);
      for (const id of this.liftWaits.keys()) if (!this.lifts.includes(id)) this.liftWaits.delete(id);
    }
    for (const id of this.liftRefused) if (!this.byId.has(id)) this.liftRefused.delete(id);
    for (const id of this.lifts) {
      const def = this.liftDef(id);
      if (!def || this.layout.isLifted(id) || this.rides.has(id)) {
        this.liftWaits.delete(id);
        continue;
      }
      const at = this.layout.switchState(id) % def.paths.length;
      let partly = false;
      let ridersReady = true;
      let riders = 0;
      let halted = false;
      for (const t of this.byId.values()) {
        if (t.derailed) continue;
        let on = 0;
        for (const b of t.bogies) if (b.pieceId === id) on++;
        if (on === 0) continue;
        if (on < t.bogies.length) partly = true;
        riders++;
        if (t.speed !== 0 || t.turnback >= 0) ridersReady = false;
        const lead = t.bogies[0];
        if (driveOf(t) !== 0 && !lead.reversed && lead.pathIndex === at && this.liftCap(t, false) === 0) halted = true;
      }
      const ready = !partly && (riders > 0 ? ridersReady && halted : this.liftCalls.has(id));
      if (!ready) {
        this.liftWaits.delete(id);
        continue;
      }
      const n = (this.liftWaits.get(id) ?? 0) + 1;
      this.liftWaits.set(id, n);
      if (n < LIFT_DWELL || this.approaching(id)) continue;
      this.liftWaits.delete(id);
      this.carry(id, (at + 1) % def.paths.length, def.lift!.seconds);
    }
    this.liftCalls.clear();
  }

  tick(): void {
    this.ticks++;
    if (this.rides.size > 0) this.updateRides();
    if (this.raised.size > 0) this.updateBridges();
    if (this.lifts === null || this.lifts.length > 0) {
      this.updateLifts();
      // (Who's on a lift now, for `comingOffLift`; those long off it forgotten.)
      for (const t of this.byId.values()) if (!t.derailed && this.onLift(t)) this.offLift.set(t.id, this.ticks);
      for (const [id, at] of this.offLift) if (this.ticks - at >= LIFT_GRACE || !this.byId.has(id)) this.offLift.delete(id);
    }
    if (this.decksTurning.size > 0) {
      for (const [id, done] of this.decksTurning)
        if (done <= this.ticks) {
          this.layout.setDeckTurning(id, false);
          this.decksTurning.delete(id);
        }
    }
    this.updateSignals();
    if (this.signals !== null && this.signals.length > 0) this.showSignals();
    for (const train of this.byId.values()) {
      if (train.derailed) continue;
      // Riding a turning deck: held where it stands till the deck's there.
      if (this.rides.size > 0 && this.riding(train)) continue;
      // Waiting at the end of the line beside a crane with work for it (a depot at the line's end): it turns round only
      // once the crane's done (it's asked each tick, as when moving, so it can see the train has stopped). Its wait
      // counts down meanwhile (load in place: it stood there loading; the wait was held till the crane was done).
      const craneHolds = train.turnback >= 0 && this.speedCap !== null && this.speedCap(train) === 0;
      if (train.turnback >= 0 && (train.turnback > 0 || !craneHolds) && --train.turnback < 0) {
        // Waited long enough at the end of the line: lift the train and turn it round, so it heads back out the way
        // it came, its engine leading as before.
        const turned = this.turnAround(train);
        if (turned) {
          turned.lastTurn = train.lastTurn;
          this.turnBlocked.delete(trainKey(train));
          this.endBehind.delete(trainKey(train));
          this.events.push({ kind: "turned", trainId: train.id, newTrainId: turned.id });
          this.onTurn?.({ key: trainKey(train), trainId: train.id, newTrainId: turned.id, pieceId: train.bogies[0].pieceId, how: "line-end", atLineEnd: true });
          continue; // moves from next tick, as a new train
        }
        // No room to set it down turned round (another train close behind it, as a rule): it waits there and tries
        // again, held by that train (`heldBy`, "turn"), never sent back pushing (routing spec §16 Q4). A wait that can't
        // end is a stall, said on its card.
        train.turnback = TURN_RETRY_TICKS;
        const by = this.turnBlocker(train);
        const b = by === null ? undefined : this.byId.get(by);
        if (b) this.turnBlocked.set(trainKey(train), trainKey(b));
        else this.turnBlocked.delete(trainKey(train));
      }
      if (this.turnBlocked.size > 0 && train.turnback >= 0) {
        const by = this.turnBlocked.get(trainKey(train));
        const b = by === undefined ? undefined : this.trainByKey(by);
        if (b) this.holdBy(train, b, "turn");
      } else if (this.turnBlocked.size > 0) this.turnBlocked.delete(trainKey(train));
      // Waiting to turn back behind a train standing at the end of the line: if that train moves off first, it waits
      // no more and goes on.
      if (train.turnback >= 0 && this.endBehind.size > 0) {
        const by = this.endBehind.get(trainKey(train));
        const b = by === undefined ? undefined : this.trainByKey(by);
        if (by !== undefined && (!b || b.speed > 0)) {
          this.endBehind.delete(trainKey(train));
          train.turnback = -1;
        }
      }
      // Waiting to turn back, it stands still (not pressing on into a buffer or a train it met).
      if (train.turnback >= 0) continue;
      this.move(train);
      if (train.speed < 1 && this.byId.size > 1) this.endOfLineBehind(train);
    }
    this.resolveContacts();
  }

  // ---- signals: block working -----------------------------------------------------------------------------

  /**
   * Is this signal at clear (true), or red (false)? `road`: which of a signal piece's paths it guards (a gantry has one
   * on each of its roads; a plain signal just the one). A signal not yet worked out shows clear.
   */
  signalClear(pieceId: number, road = 0): boolean {
    return this.aspects.get(signalKey(pieceId, road)) ?? true;
  }

  /**
   * A signal piece's aspects as one number: a bit for each of its roads at red (road 0's is 1), so 0 when all are clear
   * (a signal skin's model shows it: `KitStateMotion.source`). 0 for any other piece.
   */
  redSignals(pieceId: number): number {
    const p = this.layout.getPiece(pieceId);
    const def = p && getPieceDef(p.type, p.flipped);
    if (!def?.signal) return 0;
    let red = 0;
    for (let road = 0; road < def.paths.length; road++) if (!this.signalClear(pieceId, road)) red += 1 << road;
    return red;
  }

  /** Hold one of a signal piece's signals at red by hand, or let it go (each road's hold is a bit of its state). */
  toggleSignal(pieceId: number, road = 0): void {
    this.layout.setSwitchState(pieceId, this.layout.switchState(pieceId) ^ (1 << road));
    // Shown at once (even paused).
    this.updateSignals(true);
  }

  /**
   * Is the way an engine's own front points (`way` 1), or its back (−1), up against the end of the line: a buffer or
   * track that just stops, within `within`? (For the engine card: a stopped train offers to go the open way.)
   */
  engineBlocked(engineCarId: number, way: 1 | -1, within = 6): boolean {
    const found = this.findCar(engineCarId);
    if (!found) return false;
    const t = found.train;
    // The train's leading end (bogie 0) is where an engine facing 1 points its front.
    const leading = way * found.train.cars[found.index].facing === 1;
    const c: Cursor = { ...(leading ? t.bogies[0] : t.bogies[t.bogies.length - 1]) };
    if (!leading) flipCursor(this.layout, c);
    advanceCursor(this.layout, c, within, null, lookAdv);
    return lookAdv.status === ADV_BUFFER || lookAdv.status === ADV_OPEN_END;
  }

  /** Is this train standing at a red signal, waiting for it to clear (for the engine card)? */
  atRedSignal(trainId: number): boolean {
    const t = this.byId.get(trainId);
    return !!t && !t.derailed && t.speed < 1 && this.signalCap(t) === 0;
  }

  /** Held at red by hand (a tap; saved with the switch states: a bit for each road), whatever the line ahead. */
  signalHeld(pieceId: number, road = 0): boolean {
    return ((this.layout.switchState(pieceId) >> road) & 1) === 1;
  }

  /** The layout's signals and track as the aspects were last worked out at (`updateSignals`). */
  private aspectsAt = { signals: -1, revision: -1 };

  /**
   * Is this mark (a `Layout` signal id) at clear? Worked out first if signals or track changed since the aspects were
   * (a signal just put down, moved or turned, even paused, with no tick to come: it shows what its block holds at once).
   */
  markClear(id: number): boolean {
    if (this.aspectsAt.signals !== this.layout.signalsVersion || this.aspectsAt.revision !== this.layout.revision) this.updateSignals();
    return this.aspects.get(markKey(id)) ?? true;
  }

  /**
   * Why a mark shows what it shows, for its card (signals audit U6): held at red, set Always green, a train on the line
   * ahead (`by`: its id), a train waiting here for its turn (no leave past it: `by`, that train), waiting for a train's
   * way through the points, or clear. `room`: the plain track behind it (mm), back to points (`standRoom`): a train
   * longer than that, less `ROAD_MARGIN`, can't wait at it clear of the points, and runs on past it (§4.4).
   */
  markWhy(id: number): { clear: boolean; why: "held" | "forced" | "train" | "turn" | "points" | "clear"; by: number; room: number } {
    const clear = this.markClear(id);
    const m = this.layout.getSignal(id);
    const g = this.signalByKey.get(markKey(id));
    if (!m || !g) return { clear, why: "clear", by: -1, room: Infinity };
    const room = this.standRoom(m.at);
    if (m.held) return { clear: false, why: "held", by: -1, room };
    if (m.forced) return { clear, why: "forced", by: -1, room };
    if (clear) return { clear, why: "clear", by: -1, room };
    // (The nearest train coming to it: what it was answered.)
    const near = this.comingSeen.get(g.key);
    if (near && !near.clear) return { clear, why: near.why === "turn" ? "turn" : near.why === "points" ? "points" : "train", by: near.by, room };
    const by = this.blockBy.get(g.key) ?? -1;
    return { clear, why: by === -1 && g.junction ? "points" : "train", by, room };
  }

  /** Set how a mark works (its card: Auto, Always red, Always green). Shown at once (even paused). */
  setMarkMode(id: number, mode: SignalMode): void {
    if (!this.layout.getSignal(id)) return;
    this.layout.setSignalMode(id, mode);
    this.updateSignals(true);
  }

  /** Hold a mark at red by hand, or let it go (a tap on it: held, back to Auto). Shown at once (even paused). */
  toggleMark(id: number): void {
    const m = this.layout.getSignal(id);
    if (!m) return;
    this.layout.setSignalHeld(id, !m.held);
    this.updateSignals(true);
  }

  /**
   * The signals as the sim reads them (for the harness and reports): each one's key (`signalKey` for an old piece's
   * road, `markKey` for a mark), the piece trains come from and the end of it they leave by, crossing the joint it
   * guards, whether it's at clear, whether its block has points or a crossing in it (a path signal), and whether it's set
   * Always green. Fresh as of the last tick.
   */
  signalList(): readonly { key: number; pieceId: number; exit: number; clear: boolean; junction: boolean; forced: boolean }[] {
    this.findSignals();
    return this.signals!.map((g) => ({ key: g.key, pieceId: g.pieceId, exit: g.exit, clear: this.aspects.get(g.key) ?? true, junction: g.junction, forced: this.isForced(g) }));
  }

  /** The pieces of a signal's block (by key, as `signalList`), in the order they were found (the harness's checks). */
  signalBlock(key: number): number[] {
    this.findSignals();
    return [...(this.signalByKey.get(key)?.block.keys() ?? [])];
  }

  /** The red signal a train is held by or braking for, by key (`signalList`), or −1. */
  redSignalKeyAhead(trainId: number): number {
    const t = this.byId.get(trainId);
    return t ? (this.redAhead(t)?.key ?? -1) : -1;
  }

  /** Since when (tick) each train (by id) has stood at a red signal, as `signalCap` stops it there. */
  private readonly redSince = new Map<number, number>();

  /** How long (s) a train has stood at a red signal: 0 if it isn't standing at one (signals spec §6). */
  redWaitSeconds(trainId: number): number {
    const t = this.byId.get(trainId);
    const since = this.redSince.get(trainId);
    if (!t || since === undefined || !this.atRedSignal(trainId)) return 0;
    return (this.ticks - since) / SIM_HZ;
  }

  /** Is the red signal a train stands at, or brakes for, held at red by hand (a tap, or its card)? */
  redHeldByHand(trainId: number): boolean {
    const key = this.redSignalKeyAhead(trainId);
    if (key === -1) return false;
    const g = this.signals?.find((x) => x.key === key);
    return !!g && this.isHeld(g);
  }

  /** Are there any signals (marks or old signal pieces)? (None: the router's walks ask nothing of them.) */
  get hasSignals(): boolean {
    if (this.layout.signalCount > 0) return true;
    this.findSignals();
    return this.legacySignals > 0;
  }

  /**
   * Signals' aspects, each tick (routing redesign §3.6, §4.4): each shows what the nearest train coming to it last tick
   * was answered (`bookedPast`, noted by `comingTo`); with none coming, its rest (`restClear`).
   */
  private showSignals(): void {
    const seen = this.comingNear;
    this.comingNear = this.comingSeen;
    this.comingNear.clear();
    this.comingDist.clear();
    this.comingSeen = seen;
    for (const g of this.signals!) {
      const near = seen.get(g.key);
      const clear = !this.isHeld(g) && (near ? near.clear : (this.restClear.get(g.key) ?? true));
      if (this.aspects.get(g.key) !== clear) {
        this.aspects.set(g.key, clear);
        this.signalsVersion++;
      }
    }
  }

  /**
   * Is there a signal guarding this joint end (a connector ref, the way out of a piece), and has this train leave and
   * its way free past it (`bookedPast`, the router's locks aside: they're what the router asks for)? For the router
   * (signals spec §3.3): within its set distance of one it asks for the locks beyond it; at one that holds it, it asks
   * for nothing beyond. null: no signal there.
   */
  pathSignalAt(train: Train, ref: number): { free: boolean } | null {
    if (this.layout.signalCount === 0 && this.legacySignals === 0) return null;
    this.findSignals();
    const g = this.signalByExit.get(ref);
    if (!g) return null;
    return { free: this.bookedPast(train, g, false, -1).clear };
  }

  /** The list of signals and their blocks, found again if the track or the marks changed since. */
  private findSignals(): void {
    if (this.signals !== null && this.marksVersion === this.layout.signalsVersion) return;
    this.marksVersion = this.layout.signalsVersion;
    const list: SignalAt[] = [];
    let legacy = 0;
    for (const id of this.layout.pieceIds()) {
      const p = this.layout.getPiece(id)!;
      const def = getPieceDef(p.type, p.flipped);
      if (!def.signal) continue;
      for (let road = 0; road < def.paths.length; road++) {
        const far = def.paths[road].to;
        list.push({ key: signalKey(id, road), pieceId: id, exit: far ?? -1, road, markId: -1, block: new Map(), junction: false });
        legacy++;
      }
    }
    this.legacySignals = legacy;
    this.marksAt.clear();
    for (const m of this.layout.signals()) {
      const key = markKey(m.id);
      list.push({ key, pieceId: pieceOfRef(m.at), exit: indexOfRef(m.at), road: -1, markId: m.id, block: new Map(), junction: false });
      this.marksAt.set(m.at, key);
    }
    this.signalByKey.clear();
    this.signalByExit.clear();
    for (const g of list) {
      this.findBlock(g);
      this.signalByKey.set(g.key, g);
      if (g.exit >= 0) this.signalByExit.set(connectorRef(g.pieceId, g.exit), g);
    }
    this.signals = list;
    this.approaches.clear();
    for (const g of list) this.approaches.add(g.pieceId);
    this.signalStamp = -1;
    for (const key of this.aspects.keys()) if (!this.signalByKey.has(key)) this.aspects.delete(key);
  }

  /**
   * A signal's block (signals spec §3.1): the track reached from its far side, every way through points, till any signal
   * (a mark facing either way: at its joint; a signal piece: on it), a buffer or an open end. Each piece with the paths
   * of it the block takes (a bit each). A junction block has points or a crossing in it.
   */
  private findBlock(g: SignalAt): void {
    g.block.clear();
    g.junction = false;
    // (A road that ends at a buffer in the piece has no block beyond it.)
    if (g.exit < 0) return;
    const marks = this.marksAt.size > 0;
    const start = connectorRef(g.pieceId, g.exit);
    const stack = [start];
    const seen = new Set<number>();
    while (stack.length > 0 && g.block.size < MAX_BLOCK) {
      const ref = stack.pop()!;
      // (A mark facing on at this joint: the block ends there.)
      if (ref !== start && marks && this.marksAt.has(ref)) continue;
      const next = this.layout.joinedConnector(ref);
      // (A mark facing back at this joint: the block ends at it. Not at its own joint: there a mark facing back is its
      // set partner, guarding the other way, and the block starts past it.)
      if (next === -1 || seen.has(next) || (marks && ref !== start && this.marksAt.has(next))) continue;
      seen.add(next);
      const id = pieceOfRef(next);
      if (id === g.pieceId && g.markId === -1) continue;
      const p = this.layout.getPiece(id);
      if (!p) continue;
      const def = getPieceDef(p.type, p.flipped);
      const entry = indexOfRef(next);
      const ways = pathsAt(def, entry);
      g.block.set(id, (g.block.get(id) ?? 0) | ways);
      if (def.paths.length > 1 && !doubleTrack(def)) g.junction = true;
      // (A signal piece ends it, on it.)
      if (def.signal) continue;
      def.paths.forEach((path, i) => {
        if (((ways >> i) & 1) === 0) return;
        const out = path.from === entry ? path.to : path.from;
        if (out !== null && out !== undefined) stack.push(connectorRef(id, out));
      });
    }
  }

  private isHeld(g: SignalAt): boolean {
    return g.markId === -1 ? this.signalHeld(g.pieceId, g.road) : !!this.layout.getSignal(g.markId)?.held;
  }

  /**
   * Set Always green on its card (a mark's `forced`): never red for a train on its block or way. Safe all the same:
   * trains keep their distance as on track with no signals (`followCap`: easing up behind one ahead, stopping short of
   * it or of one met head on; `crossCap`: waiting at points or a crossing another is on), and the router's grants and
   * locks still hold a train where they would (`gatedFor`, `pathLocks`).
   */
  private isForced(g: SignalAt): boolean {
    return g.markId !== -1 && !!this.layout.getSignal(g.markId)?.forced;
  }

  /**
   * Each signal's aspect (signals spec §3.1, §8). A plain block's signal: red while it's held, or while any train stands
   * on its block. A path signal's (points in its block): red unless the train coming to it has its way through the block
   * free and the router's locks on it (`pathLocks`): worked out for each train coming to it (`pathFor`), shown as the
   * nearest one's. Worked out again only when something it depends on changed (a train onto or off a piece, points
   * thrown, a hold, a lock): a tick with no change costs a few compares (`force`: a hold changed, show it now).
   *
   * A signal piece has a signal on each of its paths (`PieceDef.signal`): a plain signal one, a gantry over two roads
   * two, each guarding its own road from the path's `from` end to its `to` end, with a block of its own beyond.
   */
  private updateSignals(force = false): void {
    this.findSignals();
    const list = this.signals!;
    if (list.length === 0) return;
    // Pieces with a train on them: which of their paths (a bit each); and a stamp of all of it.
    let stamp = (this.layout.switchesVersion * 31 + this.byId.size) | 0;
    for (const t of this.byId.values()) {
      if (t.derailed) continue;
      for (const b of t.bogies) stamp = (Math.imul(stamp, 0x01000193) ^ (b.pieceId * 16 + b.pathIndex)) | 0;
    }
    stamp = (Math.imul(stamp, 0x01000193) ^ (this.pathLocks ? this.pathLocks.version() : 0)) | 0;
    stamp = (Math.imul(stamp, 0x01000193) ^ (this.signalOwner ? this.signalOwner.version() : 0)) | 0;
    // (Signals placed, moved or turned, and track laid or taken up, change blocks: worked out again then too, though no
    // train moved. Before, a signal put down beside a standing train showed clear, the default, till a train moved.)
    stamp = (Math.imul(stamp, 0x01000193) ^ this.layout.signalsVersion) | 0;
    stamp = (Math.imul(stamp, 0x01000193) ^ this.layout.revision) | 0;
    this.aspectsAt = { signals: this.layout.signalsVersion, revision: this.layout.revision };
    if (!force && stamp === this.signalStamp) return;
    this.signalStamp = stamp;
    this.bookCache.clear();
    const occupied = this.onPieces;
    occupied.clear();
    for (const t of this.byId.values()) {
      if (t.derailed) continue;
      for (const b of t.bogies) {
        const o = occupied.get(b.pieceId);
        if (!o) occupied.set(b.pieceId, { paths: 1 << b.pathIndex, trainId: t.id });
        else o.paths |= 1 << b.pathIndex;
      }
    }
    for (const g of list) {
      if (!this.layout.getPiece(g.pieceId) || this.layout.isLifted(g.pieceId)) continue;
      // (At rest, no train coming: green while no train is on its block (Always green: whatever's there), unless the
      // owner says (the dispatcher's holds). A train coming shows its own answer: `showSignals`. Worked out here, on a
      // change, not every tick.)
      const held = this.isHeld(g);
      const by = held ? -1 : this.blockOccupant(g, -1);
      this.blockBy.set(g.key, by);
      const owned = this.signalOwner?.aspect && g.exit >= 0 && !held ? this.signalOwner.aspect(connectorRef(g.pieceId, g.exit)) : null;
      const rest = owned ?? (!held && (by === -1 || this.isForced(g)));
      this.restClear.set(g.key, rest);
      if (!this.comingSeen.has(g.key) && this.aspects.get(g.key) !== rest) {
        this.aspects.set(g.key, rest);
        this.signalsVersion++;
      }
    }
  }

  /** The first train (its id) on a signal's block other than `self`, or −1. On double track only the block's road counts. */
  private blockOccupant(g: SignalAt, self: number): number {
    for (const [id, ways] of g.block) {
      const o = this.onPieces.get(id);
      if (!o || o.trainId === self) continue;
      const p = this.layout.getPiece(id);
      if (!p) continue;
      const def = getPieceDef(p.type, p.flipped);
      if (!doubleTrack(def) || (o.paths & ways) !== 0) return o.trainId;
    }
    return -1;
  }

  /** Is any of this train's bogies on points or a crossing? */
  private straddlesPoints(train: Train): boolean {
    for (const b of train.bogies) {
      const p = this.layout.getPiece(b.pieceId);
      if (p && getPieceDef(p.type, p.flipped).paths.length > 1) return true;
    }
    return false;
  }

  /**
   * The plain track (mm) behind a joint end (a mark's `at`), back to the first points or crossing (`junction`), a buffer
   * or an open end: where a train held at a signal there stands, clear of points (routing redesign §3.12a, §4.4).
   * Worked out once per track revision.
   */
  standRoom(ref: number): number {
    if (this.standRoomAt !== this.layout.revision) {
      this.standRooms.clear();
      this.standRoomAt = this.layout.revision;
    }
    const hit = this.standRooms.get(ref);
    if (hit !== undefined) return hit;
    let room = 0;
    let id = pieceOfRef(ref);
    let exit = indexOfRef(ref);
    for (let k = 0; k < 4 * MAX_BLOCK; k++) {
      const p = this.layout.getPiece(id);
      if (!p) break;
      const def = getPieceDef(p.type, p.flipped);
      if (junction(def)) break;
      const path = def.paths.find((x) => x.to === exit || x.from === exit);
      if (!path) break;
      room += pathLength(path.geom);
      const back = path.to === exit ? path.from : path.to;
      if (back === null || back === undefined) break;
      const joined = this.layout.joinedConnector(connectorRef(id, back));
      // (Round a ring of plain track back to the joint: all of it.)
      if (joined === -1 || joined === ref) break;
      id = pieceOfRef(joined);
      exit = indexOfRef(joined);
    }
    this.standRooms.set(ref, room);
    return room;
  }

  /** May a train of `length` (mm) wait at the mark at `ref`: does it fit behind it, clear of points (`standRoom`)? */
  private waitPoint(ref: number, length: number): boolean {
    return this.standRoom(ref) >= length + ROAD_MARGIN;
  }

  /**
   * A train's booking past a signal (routing redesign §3.6, §4.4): what it's answered there, red or green, the same for
   * a plain block's signal and a path signal. Red if it's held by hand; red if whoever grants it track gives it no leave
   * past (`signalOwner.clearFor` false: `turn`); green if that one vouches for the way too (the dispatcher's holds);
   * else green iff its way past is free (`wayPast`). `locks`: the router's locks on points with a choice count (not for
   * the router's own ask, `pathSignalAt`). `dist`: how far ahead its stop point is (−1: not coming to it, the router's).
   */
  private bookedPast(train: Train, g: SignalAt, locks: boolean, dist: number): Booked {
    // (Held by sections short of the end of the slot it's in (a loop road's, a line end's): it needs its way only up to
    // where it will stand. Only for a train still on points behind the signal, or one too long to wait at it: pulling up
    // clears the points for the trains that cross there (issue #31's tail on the loop's points); one clear of them
    // waits at the signal as before.)
    let stand = Infinity;
    if (dist >= 0 && this.standsWithin) {
      const within = this.standsWithin(train);
      if (within !== Infinity && (this.straddlesPoints(train) || (g.markId !== -1 && g.exit >= 0 && !this.waitPoint(connectorRef(g.pieceId, g.exit), trainLength(train))))) stand = Math.max(0, within - dist);
    }
    const cacheKey = `${train.id}:${g.key}:${locks ? 1 : 0}${stand === Infinity ? "" : `:${Math.round(stand)}`}`;
    const hit = this.bookCache.get(cacheKey);
    if (hit) return hit;
    let r: Booked;
    const owns = this.signalOwner && g.exit >= 0 ? this.signalOwner.clearFor(connectorRef(g.pieceId, g.exit), train.id) : null;
    if (this.isHeld(g)) r = HELD;
    else if (owns === false) r = TURN;
    else if (owns === true) r = BOOKED;
    else r = this.wayPast(train, g, locks, stand);
    this.bookCache.set(cacheKey, r);
    return r;
  }

  /**
   * Is the next signal facing on along the plain track from this piece's end (`at`, `exit`) one a train of `length`
   * can't wait at (`waitPoint`)? False at points, a mark facing back, a line end or its own signal (`start`) first.
   */
  private noWaitAhead(at: number, exit: number, length: number, start: number): boolean {
    if (this.marksAt.size === 0) return false;
    for (let n = 0; n < MAX_BLOCK; n++) {
      const ref = connectorRef(at, exit);
      if (this.marksAt.has(ref)) return ref !== start && !this.waitPoint(ref, length);
      const next = this.layout.joinedConnector(ref);
      if (next === -1 || this.marksAt.has(next) || !routeFrom(this.layout, at, exit, sightStep)) return false;
      const p = this.layout.getPiece(sightStep.pieceId);
      if (!p) return false;
      const def = getPieceDef(p.type, p.flipped);
      if (def.paths.length > 1 || def.signal) return false;
      at = sightStep.pieceId;
      exit = pathExitConnector(def, sightStep.pathIndex, sightStep.reversed);
      if (exit === -1) return false;
    }
    return false;
  }

  /**
   * A train's way past a signal (`bookedPast`): as the points lie, or as the router has them for it, up to the first
   * place it may wait (routing redesign §4.4): the next mark facing its way that it fits behind clear of points
   * (`waitPoint`; one it doesn't fit behind is passed), a mark facing back, the clear point past the last points (plain
   * track as long as it, as the router asks; but past or before a mark it can't wait at, on to the next it can, or to
   * more points), or `stand` mm past the joint. Free if no other train's car is on it
   * (Always green: not looked for) and, with `locks`, the router has its points with a choice locked for it
   * (`pathLocks`: a routed train must hold every points with a choice on it; any train, none locked for another's road).
   */
  private wayPast(train: Train, g: SignalAt, locks: boolean, stand: number): Booked {
    const points = this.pathPoints;
    points.length = 0;
    const choice = this.pathChoice;
    choice.length = 0;
    let r: Booked = BOOKED;
    const forced = this.isForced(g);
    const marks = this.marksAt.size > 0;
    let at = g.pieceId;
    let exit = g.exit;
    if (exit < 0) return r;
    const start = connectorRef(at, exit);
    const length = trainLength(train);
    // (A signal on points' exit (a loop's entry): its train has crossed them once past it, so the plain track from the
    // joint counts to the clear point, as the router asks. Counted only from the next points, the booking ran on over
    // a loop road the train fits on, past a mark beyond the far points too short to wait at, into the line end there:
    // red for a train sections would let onto the road (fuzz seed 85 with signals, 2026-12-09). Only for a junction
    // block, one with points in it: a plain block's signal books its whole block (`blockOne`), wherever it stands.)
    const own = g.junction ? this.layout.getPiece(at) : undefined;
    const ownDef = own ? getPieceDef(own.type, own.flipped) : null;
    let plain = ownDef && ownDef.isSwitch && !ownDef.gated && !ownDef.signal ? 0 : -1;
    let walked = 0;
    // (Past a mark it can't wait at, or coming to one: the clear point is no end, it would stand at that mark.)
    let noWait = false;
    for (let n = 0; n < MAX_BLOCK && walked < stand; n++) {
      // (At the clear point past the last points: its booking ends here, as the router asks, unless the next signal on
      // this plain track is one it can't wait at.)
      if (plain >= length && !noWait) {
        if (!this.noWaitAhead(at, exit, length, start)) break;
        noWait = true;
      }
      const ref = connectorRef(at, exit);
      // (A mark facing on: its booking ends at one it may wait at (or back round at its own); one it can't wait at,
      // clear of points, is passed.)
      if (n > 0 && marks && this.marksAt.has(ref)) {
        if (ref === start || this.waitPoint(ref, length)) break;
        noWait = true;
      }
      const next = this.layout.joinedConnector(ref);
      // (A mark facing back: its block ends there. Not at its own joint: a mark facing back there is its set partner.)
      if (next === -1 || (marks && n > 0 && this.marksAt.has(next))) break;
      if (!routeFrom(this.layout, at, exit, pathStep)) break;
      const id = pathStep.pieceId;
      const p = this.layout.getPiece(id)!;
      const def = getPieceDef(p.type, p.flipped);
      // (Past the clear point (plain track as long as it past the last points): it goes on to the next signal, where
      // it may be held, over the plain track there; not onto more points, the router's to ask for.)
      if (plain >= length && def.paths.length > 1) break;
      // (Points with a choice: a routed train's way is the router's, not as they lie.)
      if (this.pathLocks && def.isSwitch && !def.gated) {
        const way = this.pathLocks.way(train, id, indexOfRef(next));
        if (way >= 0 && way !== pathStep.pathIndex) {
          pathStep.pathIndex = way;
          pathStep.reversed = def.paths[way].to === indexOfRef(next);
        }
      }
      const o = forced ? undefined : this.onPieces.get(id);
      if (o && o.trainId !== train.id && (!doubleTrack(def) || ((o.paths >> pathStep.pathIndex) & 1) === 1)) {
        r = { clear: false, by: o.trainId, why: "train" };
        break;
      }
      if (def.isSwitch && !def.gated && !def.signal) {
        points.push(id);
        choice.push(pathsAt(def, indexOfRef(next)) !== 1 << pathStep.pathIndex);
        plain = 0;
      } else if (plain >= 0) plain += pathLength(def.paths[pathStep.pathIndex].geom);
      if (def.signal) break;
      exit = pathExitConnector(def, pathStep.pathIndex, pathStep.reversed);
      if (exit === -1) break;
      walked += pathLength(def.paths[pathStep.pathIndex].geom);
      at = id;
    }
    if (r.clear && locks && this.pathLocks && points.length > 0) {
      const by = this.pathLocks.locks(train, points, choice);
      if (by !== -2) r = { clear: false, by: by >= 0 ? (this.findCar(by)?.train.id ?? -1) : -1, why: "points" };
    }
    return r;
  }

  /**
   * How fast a train may go so as to stop at the next signal ahead showing red (its stop point, just short of the post),
   * braking as it does at the end of the line: Infinity when there's none within sight.
   */
  private signalCap(train: Train): number {
    const red = this.redAhead(train);
    if (red === null || red.dist >= 0.5) this.redSince.delete(train.id);
    if (red === null) return Infinity;
    if (red.dist >= 0.5) return Math.sqrt(2 * ACCELERATION * (red.dist - 0.5));
    if (!this.redSince.has(train.id)) this.redSince.set(train.id, this.ticks);
    // (Standing at it for a train on its block or way, or holding its points: held by that train, for wait chains.)
    const by = red.by >= 0 ? this.byId.get(red.by) : undefined;
    if (by && by !== train) this.holdBy(train, by, "signal");
    return 0;
  }

  /** Was this train called on past this signal lately (`callOns`)? */
  calledOn(key: number, trainId: number): boolean {
    const at = this.callOns.get(`${key}:${trainId}`);
    return at !== undefined && this.ticks - at <= CALL_ON_KEEP;
  }

  /**
   * Why the red signal a train is held by or braking for is red (for the engine card): the train on its way past, or
   * holding its points (a train id), or none (held by hand, waiting for its turn, or no red ahead). Each train is
   * answered for itself (routing redesign §4.4), so it's never red for it for another train's turn: `gated` is false.
   */
  redCause(trainId: number): { by: number; gated: boolean } {
    const t = this.byId.get(trainId);
    const red = t ? this.redAhead(t) : null;
    return { by: red && red.by !== trainId ? red.by : -1, gated: false };
  }

  /** The red signal (its piece) a train is held by or braking for, or −1 (for the engine card and reports). */
  redSignalAhead(trainId: number): number {
    const t = this.byId.get(trainId);
    const red = t ? this.redAhead(t) : null;
    return red === null ? -1 : red.key < 0 ? pieceOfRef(this.layout.getSignal(markOfKey(red.key))?.at ?? -1) : signalPiece(red.key);
  }

  /**
   * Is this signal red for this train, its stop point `dist` ahead? Its own answer (`bookedPast`), noted as the train
   * coming to it, for its aspect (`comingTo`).
   */
  private redFor(train: Train, g: SignalAt, dist: number): { by: number } | null {
    // (Called on: let past it at red into the line end behind a line-mate standing there, to turn behind it.)
    if (g.markId !== -1 && g.exit >= 0 && this.signalOwner?.callOn?.(connectorRef(g.pieceId, g.exit), train.id)) {
      if (this.callOns.size > 64) for (const [k, at] of this.callOns) if (this.ticks - at > CALL_ON_KEEP) this.callOns.delete(k);
      this.callOns.set(`${g.key}:${train.id}`, this.ticks);
      return null;
    }
    const r = this.bookedPast(train, g, true, Math.max(0, dist));
    // (Standing at it, held there by the router short of points beyond (its wait, §3.3): shown red, its way through the
    // points not yet its. Shown only: the router holds it already, and a red it acted on too cost throughput (rowan's
    // pairs held each other on sections' waits, 2026-12-09 jams: −209 stops over 24 maps).)
    const routed = r.clear && dist < 1 && this.waitsAt !== null && this.waitsAt(train) !== -1;
    this.comingTo(g.key, routed ? POINTS : r.why === "turn" ? { clear: false, by: train.id, why: "turn" } : r, dist);
    return r.clear ? null : { by: r.by };
  }

  /**
   * A train coming to a signal, its stop point `dist` ahead, was answered `r`: shown next tick if it's the nearest one
   * coming. (By distance, not by who asked first: where two roads meet before a signal, a train held on one, moved
   * first, showed its red to a train on the other running past on its way: a redRun, 2026-11-07.)
   */
  private comingTo(key: number, r: Booked, dist: number): void {
    const near = this.comingDist.get(key);
    if (near !== undefined && near <= dist) return;
    this.comingNear.set(key, r);
    this.comingDist.set(key, dist);
  }

  /** Is the piece some signal guards trains coming from (`SignalAt.pieceId`) within sight ahead of this train's front? */
  private approachInSight(train: Train): boolean {
    const b = train.bogies[0];
    let at = b.pieceId;
    let p = this.layout.getPiece(at);
    if (!p) return false;
    let def = getPieceDef(p.type, p.flipped);
    let d = pathLength(def.paths[b.pathIndex].geom) - b.s;
    let path = b.pathIndex;
    let reversed = b.reversed;
    for (let n = 0; n < MAX_BLOCK; n++) {
      if (this.approaches.has(at)) return true;
      if (d > SIGNAL_LOOK + SIGNAL_STEP) return false;
      const exit = pathExitConnector(def, path, reversed);
      if (exit === -1 || !routeFrom(this.layout, at, exit, sightStep)) return false;
      at = sightStep.pieceId;
      path = sightStep.pathIndex;
      reversed = sightStep.reversed;
      p = this.layout.getPiece(at)!;
      def = getPieceDef(p.type, p.flipped);
      d += pathLength(def.paths[path].geom);
    }
    return false;
  }

  /**
   * Is a train past a signal's stop point passing it? Yes, but for one the owner holds short of it (its hold ends
   * there: it stands past the stop point, held up close behind another): shown clear for it, it kept the signal green
   * with it held (user-2026-11-21 seed 3: greenHeld).
   */
  private mayPass(train: Train, g: SignalAt): boolean {
    if (!this.signalOwner || g.exit < 0) return true;
    return this.signalOwner.clearFor(connectorRef(g.pieceId, g.exit), train.id) !== false;
  }

  /** A train is passing this signal (moving, past its stop point, short of its joint): shown clear while it does. */
  private passing(key: number): void {
    this.comingTo(key, BOOKED, -Infinity);
  }

  /** The red signal a train is running toward (by key), how far its stop point is ahead of the front axle, and who holds it; or null. */
  private redAhead(train: Train): { key: number; dist: number; by: number } | null {
    if (!this.signals || this.signals.length === 0) return null;
    // (Every signal answers each train coming to it for itself, whatever it shows. First, piece by piece: no signal's approach piece within sight, nothing to look for.)
    if (!this.approachInSight(train)) return null;
    const marks = this.marksAt.size > 0;
    // (A mark's stop point: the train's nose `STAND_SHORT` short of its joint.)
    const markStand = STAND_SHORT + CAR_SPECS[train.cars[0].kind].bogieInset;
    // Walk ahead of the front axle a step at a time, looking for the stop point of a red signal it's running toward.
    const c: Cursor = { ...train.bogies[0] };
    let walked = 0;
    let passed = 0;
    // (Standing short of a mark's joint, however far past its stop point: it's at that signal (§6 F2: "at" is a fact,
    // its front axle not over the joint, not a distance). Moving past the stop point: too late to stand short, passing.)
    const standing = Math.abs(train.speed) < 1;
    for (let k = 0; walked <= SIGNAL_LOOK; k++) {
      const piece = c.pieceId;
      if (k > 0) {
        advanceCursor(this.layout, c, SIGNAL_STEP, null, lookAdv);
        walked += lookAdv.moved;
      }
      const p = this.layout.getPiece(c.pieceId);
      const def = p ? getPieceDef(p.type, p.flipped) : undefined;
      const stopAt = def?.signal?.stopAt;
      if (stopAt !== undefined && !c.reversed) {
        const g = this.signalByKey.get(signalKey(c.pieceId, c.pathIndex));
        // Short of the stop point: brake to it. Stepped onto the piece already past it: it was within this step.
        // (Already past it where the axle stands: that signal's behind; look on.)
        let dist = -1;
        if (c.s <= stopAt) dist = walked + stopAt - c.s;
        else if (k > 0 && c.pieceId !== piece) dist = walked - (c.s - stopAt);
        const red = g && dist >= 0 ? this.redFor(train, g, dist) : null;
        if (red) return { key: g!.key, dist, by: red.by };
        // (A signal it's passing, past its stop point: shown clear for it.)
        if (g && dist < 0 && k === 0 && this.mayPass(train, g)) this.passing(g.key);
      }
      if (marks && def) {
        const exit = pathExitConnector(def, c.pathIndex, c.reversed);
        const key = exit === -1 ? undefined : this.marksAt.get(connectorRef(c.pieceId, exit));
        if (key !== undefined && key !== passed) {
          // (Past the stop point where the axle stands: it's too late to stand short; look on.)
          const dist = walked + pathLength(def.paths[c.pathIndex].geom) - c.s - markStand;
          if (k === 0 && dist < 0 && !standing) {
            passed = key;
            const pg = this.signalByKey.get(key)!;
            if (this.mayPass(train, pg)) this.passing(key);
          } else {
            const red = this.redFor(train, this.signalByKey.get(key)!, dist);
            if (red) return { key, dist: Math.max(0, dist), by: red.by };
            passed = key;
          }
        }
      }
      if (k > 0 && (lookAdv.status !== ADV_OK || lookAdv.moved === 0)) return null;
    }
    return null;
  }

  writeSnapshot(snap: SimSnapshot): SimSnapshot {
    let n = 0;
    for (const t of this.byId.values()) n += t.cars.length;
    if (snap.ids.length < n) Object.assign(snap, createSnapshot(Math.max(n, snap.ids.length * 2)));
    let i = 0;
    for (const train of this.byId.values()) {
      for (let c = 0; c < train.cars.length; c++) {
        const car = train.cars[c];
        const f = train.world[2 * c];
        const r = train.world[2 * c + 1];
        const dx = f.x - r.x;
        const dz = f.z - r.z;
        const flat = Math.hypot(dx, dz);
        const o = i * 6;
        snap.ids[i] = car.id;
        snap.kinds[i] = CAR_SPECS[car.kind].index;
        snap.trainIds[i] = train.id;
        snap.derailed[i] = train.derailed ? 1 : 0;
        snap.levers[i] = car.lever;
        snap.transforms[o] = (f.x + r.x) / 2;
        snap.transforms[o + 1] = (f.y + r.y) / 2;
        snap.transforms[o + 2] = (f.z + r.z) / 2;
        // Heading of the car's own front; pitch positive when its own front is higher.
        const heading = Math.atan2(dz, dx) + (car.facing === 1 ? 0 : Math.PI);
        snap.transforms[o + 3] = heading;
        snap.transforms[o + 4] = Math.atan2(f.y - r.y, flat) * car.facing;
        snap.transforms[o + 5] = 0;
        i++;
      }
    }
    snap.count = n;
    return snap;
  }

  private move(train: Train): void {
    // A toy, not a simulation: with its lever on a train runs at the one speed (slopes and loads don't change it),
    // easing up to it and, lever off, easing to a stop.
    const net = driveOf(train);
    let target = net === 0 ? 0 : Math.sign(net) * (this.topSpeed ? this.topSpeed(train) : ENGINE_SPEED);
    // (A rack engine's train climbs a rack slowly, its cog clacking round.)
    if (target !== 0 && this.mayRack !== null && this.onRack(train)) target *= RACK_SLOW;
    const cap = net !== 0 ? Math.min(this.speedCap ? this.speedCap(train) : Infinity, this.signalCap(train), this.lifts && this.lifts.length > 0 ? this.liftCap(train, true) : Infinity, this.bridgeCap(train)) : Infinity;
    if (target > cap) target = cap;
    let v = train.speed;
    const step = ACCELERATION * (this.quickness ? this.quickness(train) : 1) * SIM_DT;
    v = Math.abs(target - v) <= step ? target : v + Math.sign(target - v) * step;
    // A crane holding the train (cap 0) holds it there and then.
    if (v > cap) v = cap;
    if (v < 0) {
      this.flipTrain(train);
      v = -v;
    }
    // Behind another train's engine, it eases down to the gap it holds back at, and keeps it (else it would step into it
    // each tick and be stopped after: a creep that reads as standing still).
    if (v > 0 && this.byId.size > 1 && hasEngine(train)) v = Math.min(v, this.followCap(train, v));
    // Coming to a crossing, or a switch, another train is on or coming onto by the other road: it stops short and waits.
    if (v > 0 && this.byId.size > 1) v = Math.min(v, this.crossCap(train, v));
    // Coming to a rack it has no rack engine for: it stops short and waits (Game mode).
    if (v > 0 && this.mayRack !== null) v = Math.min(v, this.rackCap(train, v));
    // (Too slow to see: standing.)
    if (v < MIN_SPEED) v = 0;
    train.speed = v;
    if (v === 0) return;

    const lead = train.bogies[0];
    let piece = lead.pieceId;
    advanceCursor(this.layout, lead, v * SIM_DT, train.memory, adv, train.bogies.length);
    const moved = adv.moved;
    const status = adv.status;
    if (lead.pieceId !== piece) this.events.push({ kind: "joint", trainId: train.id, bogie: 0 });
    for (let i = 1; i < train.bogies.length; i++) {
      piece = train.bogies[i].pieceId;
      advanceCursor(this.layout, train.bogies[i], moved, train.memory, adv, train.bogies.length);
      if (train.bogies[i].pieceId !== piece) this.events.push({ kind: "joint", trainId: train.id, bogie: i });
    }
    if (status === ADV_BUFFER || status === ADV_OPEN_END) {
      // The end of the line (a buffer, or track that just stops): the train stops there, waits, and turns back.
      train.speed = 0;
      if (train.turnback < 0) {
        train.turnback = TURNBACK_TICKS;
        train.lastTurn = { cause: status === ADV_BUFFER ? "buffer" : "open-end", pieceId: train.bogies[0].pieceId, tick: this.ticks };
      }
      this.events.push({ kind: "buffer", trainId: train.id });
    }
    this.refreshWorld(train);
  }

  private flipTrain(train: Train): void {
    train.cars.reverse();
    for (const car of train.cars) car.facing = car.facing === 1 ? -1 : 1;
    train.bogies.reverse();
    for (const b of train.bogies) flipCursor(this.layout, b);
    train.world.reverse();
    this.rememberStraddledSwitches(train);
    train.speed = -train.speed;
    this.refreshWorld(train);
  }

  /**
   * Turn a train end for end where it stands, as a child lifts a toy train and puts it back the other way round: the
   * same stretch of track, the cars in mirrored order (what was nearest the front is now at the far end, leading),
   * each car facing the other way. Cars keep their ids and levers, so the engine drives off away from where it was
   * heading. The train keeps its id too (routing redesign step 3): a lock, a wait or a card follows it through the turn;
   * what was kept per run is cleared by its owners (`onTurnedRound`). Returns the turned train, or null (and leaves the
   * train as it was) if it doesn't fit.
   */
  private turnAround(train: Train): Train | null {
    const n = train.bogies.length;
    // The new front axle goes where the old rear axle was, heading back the other way.
    const lead = { ...train.bogies[n - 1] };
    flipCursor(this.layout, lead);
    // Its axles span the same stretch as before (the far one where the old front one was, which is as far as the
    // track goes at a buffer); a whisker out from the buffer, so rounding never puts that axle past its end.
    advanceCursor(this.layout, lead, TURN_CLEARANCE, null, adv);
    const kinds = train.cars.map((c) => c.kind);
    const ids = train.cars.map((c) => c.id);
    const facings = train.cars.map((c) => c.facing);
    const levers = train.cars.map((c) => c.lever);
    this.byId.delete(train.id);
    // Mirrored: the old front car is the new front car, now at the other end of the stretch.
    const placed = this.addTrain(kinds, lead, ids, train.id);
    if (placed.kind !== "placed") {
      this.byId.set(train.id, train);
      return null;
    }
    // (This run's state, kept by id, ends with the turn, as it did when a turn gave a new id.)
    this.liftRefused.delete(train.id);
    this.offLift.delete(train.id);
    this.redSince.delete(train.id);
    this.rackStops.delete(train.id);
    this.covers.delete(train.id);
    this.bookCache.clear();
    for (const fn of this.turnedHooks) fn(train.id);
    const t = this.byId.get(placed.trainId)!;
    t.cars.forEach((car, i) => {
      car.facing = facings[i];
      car.lever = levers[i];
    });
    // Turned round with its new front on a switch it had trailed through from a branch (set the other way): the rest
    // follow its front's path, not the switch's setting, or the train splits across both roads.
    this.rememberStraddledSwitches(t);
    return t;
  }

  /**
   * After a train turns round, the switch choices it remembered no longer apply. But a train that turns round while
   * part of it is on a switch (heading out along one of its paths) must have the rest follow that same path when they
   * come onto the switch from its trunk, whichever way the switch is set now: otherwise the train splits.
   */
  private rememberStraddledSwitches(train: Train): void {
    train.memory.clear();
    const b = train.bogies;
    for (let i = b.length - 1; i >= 0; i--) {
      const c = b[i];
      // On a switch, travelling from its trunk end out along a path; the axles behind it (higher indices) follow.
      // (Only those not on it already: going from the back, the first axle found on a switch is the rearmost there. One
      // counted that was on it already never came onto it, so the memory outlived the train's pass and sent its front
      // that way the next time round, against the points: a split.)
      if (i < b.length - 1 && b[i + 1].pieceId === c.pieceId) continue;
      if (c.reversed || train.memory.has(c.pieceId)) continue;
      const piece = this.layout.getPiece(c.pieceId);
      if (!piece || !getPieceDef(piece.type, piece.flipped).isSwitch) continue;
      const behind = b.length - 1 - i;
      if (behind > 0) train.memory.set(c.pieceId, { path: c.pathIndex, remaining: behind });
    }
  }

  private derail(train: Train): void {
    if (train.derailed) return;
    train.derailed = true;
    this.events.push({ kind: "derailed", trainId: train.id });
  }

  private refreshWorld(train: Train): void {
    for (let i = 0; i < train.bogies.length; i++) cursorWorld(this.layout, train.bogies[i], train.world[i]);
    this.keepFaces(train);
  }

  /**
   * Work out and keep this train's end faces and the box round it (`FACES`), from its axles' world places and its end
   * cars: wherever those change (`refreshWorld`, which a move, a flip, a turn, a split and a rerail end with, and
   * `couple`). `SIM_MEMO`.
   */
  private keepFaces(train: Train): void {
    let k = this.faces.get(train);
    if (!k) this.faces.set(train, (k = new Float64Array(FACES)));
    this.endFace(train, true, keptFace);
    k[F_X] = keptFace.x;
    k[F_Y] = keptFace.y;
    k[F_Z] = keptFace.z;
    this.endFace(train, false, keptFace);
    k[R_X] = keptFace.x;
    k[R_Y] = keptFace.y;
    k[R_Z] = keptFace.z;
    let minX = Math.min(k[F_X], k[R_X]);
    let maxX = Math.max(k[F_X], k[R_X]);
    let minZ = Math.min(k[F_Z], k[R_Z]);
    let maxZ = Math.max(k[F_Z], k[R_Z]);
    for (const w of train.world) {
      minX = Math.min(minX, w.x);
      maxX = Math.max(maxX, w.x);
      minZ = Math.min(minZ, w.z);
      maxZ = Math.max(maxZ, w.z);
    }
    k[MIN_X] = minX;
    k[MIN_Z] = minZ;
    k[MAX_X] = maxX;
    k[MAX_Z] = maxZ;
  }

  /**
   * This train's kept faces (`keepFaces`), kept now if they weren't. `SIM_MEMO.verify`: each worked out afresh too, and
   * a difference throws.
   */
  private facesOf(train: Train): Float64Array {
    let k = this.faces.get(train);
    if (!k) {
      this.keepFaces(train);
      k = this.faces.get(train)!;
    } else if (SIM_MEMO.verify) {
      SIM_MEMO.hits.faces++;
      for (const front of [true, false]) {
        this.endFace(train, front, keptFace);
        const o = front ? F_X : R_X;
        if (!Object.is(k[o], keptFace.x) || !Object.is(k[o + 1], keptFace.y) || !Object.is(k[o + 2], keptFace.z)) {
          throw new Error(`SIM_MEMO: train ${train.id}'s ${front ? "front" : "rear"} face kept at ${k[o]},${k[o + 1]},${k[o + 2]}, fresh ${keptFace.x},${keptFace.y},${keptFace.z}`);
        }
      }
      for (const w of train.world) {
        if (w.x < k[MIN_X] || w.x > k[MAX_X] || w.z < k[MIN_Z] || w.z > k[MAX_Z]) throw new Error(`SIM_MEMO: train ${train.id}'s axle at ${w.x},${w.z} outside its kept box`);
      }
    }
    return k;
  }
  /** Each train's kept faces (`keepFaces`). */
  private readonly faces = new WeakMap<Train, Float64Array>();

  /** End face of a train: its front (car 0, train-front side) or rear (last car, train-rear side). */
  private endFace(train: Train, front: boolean, out: { x: number; y: number; z: number }): Pole {
    const c = front ? 0 : train.cars.length - 1;
    const car = train.cars[c];
    const f = train.world[2 * c];
    const r = train.world[2 * c + 1];
    const len = Math.hypot(f.x - r.x, f.z - r.z) || 1;
    const inset = CAR_SPECS[car.kind].bogieInset;
    const sign = front ? 1 : -1;
    const from = front ? f : r;
    out.x = from.x + (sign * (f.x - r.x) * inset) / len;
    out.z = from.z + (sign * (f.z - r.z) * inset) / len;
    out.y = from.y;
    // Pole on the train-front side of the car is its own front pole when facing forward.
    const trainFrontPole = car.facing === 1 ? car.frontPole : opposite(car.frontPole);
    return front ? trainFrontPole : opposite(trainFrontPole);
  }

  private resolveContacts(): void {
    const riding = this.rides.size > 0;
    const kept = SIM_MEMO.on;
    for (const a of this.byId.values()) {
      if (a.derailed || a.speed <= 0) continue;
      if (kept) {
        const k = this.facesOf(a);
        face.x = k[F_X];
        face.y = k[F_Y];
        face.z = k[F_Z];
      } else this.endFace(a, true, face);
      for (const b of this.byId.values()) {
        // (A train riding a turning deck is swept round past the roads' ends: nothing couples to it till it's there.)
        if (b === a || b.derailed || !this.byId.has(a.id) || (riding && this.riding(b))) continue;
        const reach = Math.max(4, a.speed * SIM_DT + 2);
        // (Further from b's box than its ends are reached (reach and a follower's gap) or its side is hit: neither, as
        // below. A millimetre over, so rounding never decides it.)
        const kb = kept ? this.facesOf(b) : null;
        if (kb && farFrom(kb, face.x, face.z, Math.max(reach + CONTACT_FOLLOW, SIDE_HIT_DISTANCE) + 1)) continue;
        // End to end (meeting, or touching as they part): not a blow to b's side.
        let ends = false;
        for (let side = 0; side < 2; side++) {
          const front = side === 1;
          if (kb) {
            const o = front ? F_X : R_X;
            otherFace.x = kb[o];
            otherFace.y = kb[o + 1];
            otherFace.z = kb[o + 2];
          } else this.endFace(b, front, otherFace);
          // An engine behind another train's engine holds back a little short of touching (it follows, it doesn't
          // couple), so it waits smoothly rather than stopping and starting.
          const follow = !front && hasEngine(a) && hasEngine(b) ? CONTACT_FOLLOW : 0;
          if (Math.hypot(face.x - otherFace.x, face.z - otherFace.z) > reach + follow || Math.abs(face.y - otherFace.y) > 20) continue;
          ends = true;
          const closing = a.speed + (front ? b.speed : -b.speed);
          if (closing <= 0) continue;
          if (front && hasEngine(a) && hasEngine(b)) {
            // One of them coming off a lift (on it, or just off it): both stop, and the one coming off keeps its right of
            // way while it waits. Neither turns back (§16 Q3): they stand till one is moved.
            const aOff = this.comingOffLift(a);
            if (aOff !== this.comingOffLift(b)) {
              const yields = aOff ? b : a;
              const keeps = aOff ? a : b;
              keeps.speed = 0;
              // (Waiting for the other to go, it keeps its right of way however long that takes.)
              if (this.offLift.has(keeps.id)) this.offLift.set(keeps.id, this.ticks);
              this.meet(yields, keeps);
              continue;
            }
            // Head on, engine against engine: each stops and waits for the other (coupled, their engines would only
            // push against each other). Nothing turns either back: they stand nose to nose till one is moved (§16 Q3).
            // Wagons met end to end are coupled on (below), so an engine backing into the wagons it left picks them up.
            this.meet(a, b);
            if (b.speed > 0) this.meet(b, a);
            continue;
          }
          // Two trains each with an engine stay two (each has its own lever, and route): the one behind keeps pace
          // with the one ahead.
          if (follow > 0) {
            a.speed = Math.min(a.speed, Math.max(0, b.speed));
            continue;
          }
          // Catching up with wagons (or an engine catching wagons) couples on, whichever way the cars' magnets face
          // (a toy that never refuses), however fast: they go on together at their shared pace.
          this.couple(a, b, front);
          return this.resolveContacts();
        }
        // Running into a train's side (where lines meet at a switch or crossing): it stops there, and waits.
        if (!ends && this.hitsSide(b)) this.meet(a, b, "side");
      }
    }
  }

  /**
   * The speed this train may run at to keep `FOLLOW_GAP` behind another train with an engine ahead of it on its track
   * while that one moves, and to stop `STOP_GAP` behind it once it stands (its back), or `NOSE_GAP` short of one met head on (its front: each taking half the room while the other moves): braking
   * as it does for anything (`ACCELERATION`), and behind a moving train no slower than it while it has room. Looks no
   * further than its stopping distance and the gap; Infinity when there's none. Wagons with no engine aren't looked for:
   * an engine runs onto them and couples (`resolveContacts`). With no room left, it's held by that train (`heldBy`).
   */
  private followCap(train: Train, v: number): number {
    const kept = SIM_MEMO.on;
    if (kept) {
      const k = this.facesOf(train);
      followFace.x = k[F_X];
      followFace.y = k[F_Y];
      followFace.z = k[F_Z];
    } else this.endFace(train, true, followFace);
    const look = FOLLOW_GAP + stopDistance(v) + 2 * v * SIM_DT + 8;
    let cap = Infinity;
    let least = Infinity;
    let by: Train | null = null;
    let nose = false;
    for (const b of this.byId.values()) {
      if (b === train || b.derailed || !hasEngine(b)) continue;
      // (Neither end within `look` of its box: passed over, as below. A millimetre over, so rounding never decides it.)
      const kb = kept ? this.facesOf(b) : null;
      if (kb && farFrom(kb, followFace.x, followFace.z, look + 1)) continue;
      for (let side = 0; side < 2; side++) {
        const front = side === 1;
        if (kb) {
          const o = front ? F_X : R_X;
          followOther.x = kb[o];
          followOther.y = kb[o + 1];
          followOther.z = kb[o + 2];
        } else this.endFace(b, front, followOther);
        if (Math.abs(followFace.y - followOther.y) > 20) continue;
        const d = Math.hypot(followFace.x - followOther.x, followFace.z - followOther.z);
        if (d > look) continue;
        // (Close by in a straight line: is it on this train's track ahead, not on a loop's other road beside it?)
        if (!this.aheadOnTrack(train, b.bogies[front ? 0 : b.bogies.length - 1], d + 2 * FOLLOW_LOOK_PAST)) continue;
        let room = Math.max(0, d - (front ? NOSE_GAP : b.speed > 0 ? FOLLOW_GAP : STOP_GAP));
        if (front && b.speed > 0) room /= 2;
        const u = front ? 0 : b.speed;
        const c = Math.min(room / SIM_DT, Math.sqrt(u * u + 2 * ACCELERATION * room));
        if (c < cap) cap = c;
        if (room < least) {
          least = room;
          by = b;
          nose = front;
        }
      }
    }
    if (by && least < 0.5) this.holdBy(train, by, nose ? "nose" : "follow");
    return cap;
  }

  /**
   * Is this cursor (another train's end axle) on this train's track ahead of its front axle, within `reach` (mm) of it,
   * the way the points lie? A walk over the few pieces in reach, done only for a train already close by.
   */
  private aheadOnTrack(train: Train, other: Cursor, reach: number): boolean {
    const c = crossAt;
    Object.assign(c, train.bogies[0]);
    // How far ahead of the front axle the start of the piece c is on.
    let dist = -c.s;
    for (let k = 0; k < MAX_BLOCK; k++) {
      const piece = this.layout.getPiece(c.pieceId);
      if (!piece) return false;
      const len = pathLength(getPieceDef(piece.type, piece.flipped).paths[c.pathIndex].geom);
      if (other.pieceId === c.pieceId && other.pathIndex === c.pathIndex) {
        // (Where along it, the way this train goes.)
        const at = other.reversed === c.reversed ? other.s : len - other.s;
        if (k > 0 || at > c.s) return true;
      }
      dist += len;
      if (dist > reach) return false;
      advanceCursor(this.layout, c, len - c.s + 0.01, null, crossAdv);
      if (crossAdv.status !== ADV_OK) return false;
      c.s = 0;
    }
    return false;
  }

  /** The racks on the layout (piece ids), found again when its pieces change. */
  private racksNow(): ReadonlySet<number> {
    if (this.racksVersion !== this.layout.piecesVersion) {
      this.racksVersion = this.layout.piecesVersion;
      this.racks.clear();
      for (const id of this.layout.pieceIds()) if (isRack(this.layout.getPiece(id)!.type)) this.racks.add(id);
    }
    return this.racks;
  }

  /** Is any of this train's axles on a rack? */
  private onRack(train: Train): boolean {
    const racks = this.racksNow();
    if (racks.size === 0) return false;
    for (const b of train.bogies) if (racks.has(b.pieceId)) return true;
    return false;
  }

  /**
   * The speed a train may run at to stop short of a rack ahead that it may not climb (`mayRack`): Infinity when it may,
   * or there's none within its stopping distance. On one already (put down there), it goes on. A walk over the few
   * pieces ahead, only while the layout has a rack.
   */
  private rackCap(train: Train, v: number): number {
    const racks = this.racksNow();
    if (racks.size === 0 || this.mayRack === null || this.mayRack(train)) return Infinity;
    const inset = CAR_SPECS[train.cars[0].kind].bogieInset;
    const look = stopDistance(v) + v * SIM_DT + CROSS_LOOK + inset + RACK_GAP;
    const c = crossAt;
    Object.assign(c, train.bogies[0]);
    let dist = -c.s;
    for (let k = 0; k < MAX_BLOCK; k++) {
      const piece = this.layout.getPiece(c.pieceId);
      if (!piece) break;
      if (racks.has(c.pieceId)) {
        if (k === 0) return Infinity;
        const room = dist - inset - RACK_GAP;
        if (room < 0.5) {
          this.rackStops.set(train.id, { tick: this.ticks, pieceId: c.pieceId });
          return 0;
        }
        return Math.sqrt(2 * ACCELERATION * (room - 0.5));
      }
      const len = pathLength(getPieceDef(piece.type, piece.flipped).paths[c.pathIndex].geom);
      dist += len;
      if (dist - inset - RACK_GAP > look) break;
      advanceCursor(this.layout, c, len - c.s + 0.01, null, crossAdv);
      if (crossAdv.status !== ADV_OK) break;
      c.s = 0;
    }
    return Infinity;
  }

  /** The rack a train stands short of, unable to climb it (no rack engine: `mayRack`), or −1. For its card. */
  rackHeld(trainId: number): number {
    const r = this.rackStops.get(trainId);
    if (!r) return -1;
    if (r.tick < this.ticks - 2) {
      this.rackStops.delete(trainId);
      return -1;
    }
    return r.pieceId;
  }

  /**
   * The speed a train may run at to stop short of the next piece where its path meets another's (a crossing, a
   * switch's other road: `overlaps`) that another train is on, or is coming onto (it said so this tick or last, in
   * `crossClaims`), by a path that meets its own: Infinity when there's none within its stopping distance. Else it
   * says it's coming onto each such piece it'll reach, so the first to come near one goes over and the other waits
   * (whichever lines they're on, or none). Only pieces where paths meet cost more than a lookup.
   */
  private crossCap(train: Train, v: number): number {
    const inset = CAR_SPECS[train.cars[0].kind].bogieInset;
    const look = stopDistance(v) + v * SIM_DT + CROSS_LOOK + inset + CROSS_GAP;
    const c = crossAt;
    Object.assign(c, train.bogies[0]);
    // How far ahead of the front axle the start of the piece c is on.
    let dist = -c.s;
    for (let k = 0; k < MAX_BLOCK; k++) {
      const piece = this.layout.getPiece(c.pieceId);
      if (!piece) break;
      const def = getPieceDef(piece.type, piece.flipped);
      // Facing points ahead (a choice of way from the end it comes in by) with another train on them, or just off them:
      // it stops short till they've been clear `POINTS_CLEAR_S`, so the player can throw them between the two (the user,
      // 2026-11-05: "this will let the player toggle the switch if they want the trains to go different directions").
      if (k > 0 && facingChoice(def, c)) {
        const by = this.onPoints(train, c.pieceId);
        if (by) {
          const room = dist - inset - CROSS_GAP;
          if (room < 0.5) this.holdBy(train, by, "follow");
          return room < 0.5 ? 0 : Math.sqrt(2 * ACCELERATION * (room - 0.5));
        }
      }
      const mask = overlaps(def)[c.pathIndex] ?? 0;
      if (mask !== 0) {
        // (On it already: it goes on over, saying so.)
        const by = k === 0 ? null : this.crossHeld(train, c.pieceId, mask);
        if (by) {
          const room = dist - inset - CROSS_GAP;
          // (Claims long stale are forgotten now and then.)
          if (this.crossClaims.size > 64) for (const [key, cl] of this.crossClaims) if (cl.tick < this.ticks - 1) this.crossClaims.delete(key);
          if (room < 0.5) this.holdBy(train, by, "cross");
          return room < 0.5 ? 0 : Math.sqrt(2 * ACCELERATION * (room - 0.5));
        }
        // (Held short of these points by routing: it isn't coming onto them yet, nor beyond.)
        if (k > 0 && this.waitsAt !== null && this.waitsAt(train) === c.pieceId) break;
        const key = c.pieceId * MAX_PATHS + c.pathIndex;
        const claim = this.crossClaims.get(key);
        if (claim) {
          claim.key = trainKey(train);
          claim.tick = this.ticks;
        } else this.crossClaims.set(key, { key: trainKey(train), tick: this.ticks });
      }
      const len = pathLength(def.paths[c.pathIndex].geom);
      dist += len;
      if (dist - inset - CROSS_GAP > look) break;
      // (Onto the next piece, a whisker in.)
      advanceCursor(this.layout, c, len - c.s + 0.01, null, crossAdv);
      if (crossAdv.status !== ADV_OK) break;
      // (Measured from the piece's start.)
      c.s = 0;
    }
    return Infinity;
  }

  /**
   * Another train with an engine on these points, or one that was (seen by a train coming up to them) less than
   * `POINTS_CLEAR_S` ago; else null. (Wagons with no engine on them aren't: an engine runs onto them and couples.)
   */
  private onPoints(train: Train, pieceId: number): Train | null {
    for (const t of this.byId.values()) {
      if (t === train || t.derailed || !hasEngine(t)) continue;
      for (const b of t.bogies)
        if (b.pieceId === pieceId) {
          this.pointsSeen.set(pieceId, { key: trainKey(t), tick: this.ticks });
          return t;
        }
    }
    const seen = this.pointsSeen.get(pieceId);
    if (!seen) return null;
    if (this.ticks - seen.tick >= POINTS_CLEAR_S * SIM_HZ) {
      this.pointsSeen.delete(pieceId);
      return null;
    }
    const t = this.trainByKey(seen.key);
    return t && t !== train && !t.derailed ? t : null;
  }

  /** Another train on, or coming onto, a piece by one of the paths in `mask` (a bit each), or null. */
  private crossHeld(train: Train, pieceId: number, mask: number): Train | null {
    for (const t of this.byId.values()) {
      if (t === train || t.derailed) continue;
      for (const b of t.bogies) if (b.pieceId === pieceId && (mask >> b.pathIndex) & 1) return t;
    }
    for (let m = mask, p = 0; m !== 0; m >>= 1, p++) {
      if ((m & 1) === 0) continue;
      const claim = this.crossClaims.get(pieceId * MAX_PATHS + p);
      if (!claim || claim.key === trainKey(train) || claim.tick < this.ticks - 1) continue;
      const t = this.trainByKey(claim.key);
      if (t && !t.derailed) return t;
    }
    return null;
  }

  /**
   * A train stopped against another (nose to nose, or against its side): it stands, and waits for it to go, however long
   * (routing spec §16 Q3: nothing turns it back short of the end of the track).
   */
  private meet(t: Train, by: Train, how: HeldHow = "nose"): void {
    t.speed = 0;
    this.holdBy(t, by, how);
  }

  /** Does the current `face` point strike the side of one of b's cars (not its end faces)? */
  private hitsSide(b: Train): boolean {
    for (let c = 0; c < b.cars.length; c++) {
      const f = b.world[2 * c];
      const r = b.world[2 * c + 1];
      const dx = f.x - r.x;
      const dz = f.z - r.z;
      const len2 = dx * dx + dz * dz || 1;
      const t = ((face.x - r.x) * dx + (face.z - r.z) * dz) / len2;
      if (t < 0 || t > 1) continue;
      const px = r.x + t * dx;
      const pz = r.z + t * dz;
      if (Math.hypot(face.x - px, face.z - pz) < SIDE_HIT_DISTANCE && Math.abs(face.y - f.y) < 20) return true;
    }
    return false;
  }

  /** a's front touched b (b's front if `bFront`, else its rear). b ends up ahead of a in one train. */
  private couple(a: Train, b: Train, bFront: boolean): void {
    if (bFront) this.flipTrain(b);
    const massOf = (t: Train) => t.cars.reduce((m, c) => m + CAR_SPECS[c.kind].mass, 0);
    const ma = massOf(a);
    const mb = massOf(b);
    const v = (a.speed * ma + b.speed * mb) / (ma + mb);
    b.cars = [...b.cars, ...a.cars];
    b.bogies = [...b.bogies, ...a.bogies];
    b.world = [...b.world, ...a.world];
    // (Its rear car is a's now, and its box round both.)
    this.keepFaces(b);
    for (const [k, m] of a.memory) if (!b.memory.has(k)) b.memory.set(k, m);
    b.speed = v;
    this.byId.delete(a.id);
    this.events.push({ kind: "coupled", trainId: b.id, absorbedTrainId: a.id });
  }
}

/** Why a deck (or a lift) won't go now: see `Sim.deckRefusal`. */
export type DeckRefusal = "partly" | "moving" | "turning" | "approaching";

/** A lift waits this long (ticks) with a train halted on it, or called, before it goes: a moment's pause. */
export const LIFT_DWELL = SIM_HZ;
/** How far (mm) short of a lift's platform end, or of a closed lift's end, a train's front face halts. */
const LIFT_FACE_GAP = 2;
/** How far (mm) past its braking distance a train looks for a lift's end, and counts as coming in to one. */
const LIFT_LOOK = 24;
/** A lift bridge rises (or comes down) over this many seconds, and stays up this long. */
export const BRIDGE_RISE_S = 2;
export const BRIDGE_UP_S = 5;





/** A signal's key: its piece and which of the piece's paths (roads) it guards (as many as it has connectors, at most). */
export const signalKey = (pieceId: number, road: number): number => pieceId * MAX_CONNECTORS + road;
/** A signal mark's key (`Layout.signals`): below −1, so it never meets a signal piece's (nor −1, "none"). */
export const markKey = (id: number): number => -1 - id;
const markOfKey = (key: number): number => -1 - key;

/** A signal as the sim reads it: an old signal piece's road, or a mark on a joint (`Sim.signals`). */
interface SignalAt {
  key: number;
  /** The piece trains come from (a signal piece itself, or a mark's approach piece). */
  pieceId: number;
  /** The end of it they leave by, crossing into the block (−1: a road that ends in the piece). */
  exit: number;
  /** A signal piece's road (−1 for a mark). */
  road: number;
  /** A mark's id (−1 for a signal piece). */
  markId: number;
  /** Its block: each piece, with the paths (a bit each) the block takes through it (`findBlock`). */
  block: Map<number, number>;
  /** Points or a crossing in its block: a path signal. */
  junction: boolean;
}

/** A train's answer at a signal (`bookedPast`): may it go on, and if not, the train it waits for (−1: none) and why. */
interface Booked {
  clear: boolean;
  by: number;
  why: "clear" | "held" | "turn" | "train" | "points";
}
const BOOKED: Booked = { clear: true, by: -1, why: "clear" };
const HELD: Booked = { clear: false, by: -1, why: "held" };
const TURN: Booked = { clear: false, by: -1, why: "turn" };
const POINTS: Booked = { clear: false, by: -1, why: "points" };

const pathStep: RouteStep = { pieceId: -1, pathIndex: 0, reversed: false };
const sightStep: RouteStep = { pieceId: -1, pathIndex: 0, reversed: false };
const signalPiece = (key: number): number => Math.floor(key / MAX_CONNECTORS);

/** The paths (a bit each) that end at a piece's connector. */
function pathsAt(def: PieceDef, connector: number): number {
  let bits = 0;
  def.paths.forEach((p, i) => {
    if (p.from === connector || p.to === connector) bits |= 1 << i;
  });
  return bits;
}

/** Does the cursor's path come onto its piece at an end with a choice of way (facing points; not a turntable's deck)? */
function facingChoice(def: PieceDef, c: Cursor): boolean {
  if (def.paths.length < 2 || def.gated) return false;
  const path = def.paths[c.pathIndex];
  if (!path) return false;
  const entry = c.reversed ? path.to : path.from;
  if (entry === null) return false;
  let n = 0;
  for (const p of def.paths) if ((p.from === entry && p.to !== null) || p.to === entry) n++;
  return n > 1;
}

