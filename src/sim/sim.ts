import { type SignalMode, getPieceDef, pairLeverState, pathLength, type Layout } from "../track";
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
import { ACCELERATION, ENGINE_SPEED, stopDistance } from "./brakes";
import { driveOf, hasEngine, trainKey } from "./train-cars";
import { trainChooser } from "./occupancy";
import { walkTrack } from "./track-walk";
import { SIM_DT, SIM_HZ } from "./clock";
import { Decks, type DeckRefusal } from "./decks";
import { Bridges } from "./bridges";
import { Lifts } from "./lifts";
import { crossAdv, crossAt, lookAdv, MAX_BLOCK, STAND_SHORT } from "./look";
import { Signals } from "./signals";
import { TrackAhead } from "./track-ahead";

/**
 * `findCar` remembers where it last found each car and looks there first; and each train's end faces, and a box round
 * it, are kept as its axles' world places are worked out (`keepFaces`), for the contact checks (`resolveContacts`,
 * `followCap`: every pair of trains a tick) to read, and to pass over a pair too far apart to touch. `on` off: it
 * searches every train, and works every face out afresh, for comparisons. `verify` (or `MEMO_VERIFY=1` in the
 * environment, for the long fuzz): each remembered answer is worked out afresh too, and a difference throws
 * (src/economy/sections-memo.test.ts).
 */
export const SIM_MEMO = { on: true, verify: ((globalThis as { process?: { env: Record<string, string | undefined> } }).process?.env ?? {}).MEMO_VERIFY === "1", hits: { car: 0, faces: 0 } };

export { SIM_DT, SIM_HZ } from "./clock";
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
export { ROAD_MARGIN, STAND_SHORT } from "./look";
/**
 * The one cap (routing redesign §3.5, step 7): how fast a train may run to stand `STAND_SHORT` short of where what it
 * holds ends, `reach` mm ahead of its nose (its hold's end: a slot's end, a booking's last piece, points it waits for, a
 * signal it holds no way past), braking as it does for anything. Infinity: nothing ahead ends its hold; 0: it's there.
 */
export function reachCap(reach: number): number {
  if (reach === Infinity) return Infinity;
  const d = reach - STAND_SHORT;
  return d > 0 ? Math.sqrt(2 * ACCELERATION * d) : 0;
}
export { POINTS_CLEAR_S } from "./track-ahead";
/** A train with a rack engine runs this much slower on a rack (its cog clacking round). */
export const RACK_SLOW = 0.5;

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

export { trainKey } from "./train-cars";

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
  /** The trains by id. (Not private: the sim's parts, decks.ts, bridges.ts and lifts.ts, read it.) */
  readonly byId = new Map<number, Train>();
  /** (Not private: the lifts say what they refuse.) */
  events: SimEvent[] = [];
  /**
   * Optional speed limit for a powered train this tick (mm/s), set by the economy so trains crawl through depots and
   * halt with a wagon under the crane. Infinity for no limit; 0 holds the train where it is. Not routing's: its holds
   * end where `reach` says.
   */
  speedCap: ((train: Train) => number) | null = null;
  /**
   * Optional: how far (mm) ahead of its nose what a powered train holds ends (routing redesign §3.5: sections' slot or
   * booking, the dispatcher's grant, the router's points): Infinity for no end in sight. With the signals' (`signalReach`)
   * it makes the one cap (`reachCap`).
   */
  reach: ((train: Train) => number) | null = null;
  /**
   * Optional: does this train hold this piece's path booked ahead (routing's booking table)? Then the piece is its own
   * (routing redesign §3.5, step 7): `crossCap` doesn't stand it short of it for another train coming onto it, or just
   * off points there, only for one on it by a path that meets its own (the net).
   */
  holdsAhead: ((train: Train, pieceId: number, path: number) => boolean) | null = null;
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
    for (const car of train.cars) {
      if (car.kind === "engine" && !this.names.has(car.id)) this.nameEngine(car.id);
      this.boxed.delete(car.id);
    }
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

  /**
   * Engines taken off the map into the toy box, by car id, the last one last. Each keeps its id, and so its look, name
   * and livery here and its overhauls (`Economy.overhauls`): the next engine of its kind out of the box is it again
   * (`outOfBox`, game/engine-box.ts). Out of the box as it's put down (`addTrain`). Saved.
   */
  readonly boxed = new Set<number>();

  /** A train's cars taken off the map for good: its engines go in the box (`boxed`). */
  box(cars: readonly { id?: number; kind: CarKind }[]): void {
    for (const c of cars) if (c.kind === "engine" && c.id !== undefined) this.boxed.add(c.id);
  }

  /** An engine in the box as it was saved. */
  boxSaved(carId: number, look: CarLook, name: string, livery: string): void {
    this.boxed.add(carId);
    this.setLook(carId, look);
    const clean = cleanEngineName(name);
    if (clean) this.names.set(carId, clean);
    this.setLivery(carId, livery);
  }

  /** Give a new engine a name no other engine on the track, or in the box, has. */
  private nameEngine(carId: number): void {
    const taken = new Set<string>();
    for (const t of this.byId.values()) for (const c of t.cars) if (c.kind === "engine" && c.id !== carId && this.names.has(c.id)) taken.add(this.names.get(c.id)!);
    for (const id of this.boxed) if (id !== carId && this.names.has(id)) taken.add(this.names.get(id)!);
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
    if (this.decks.rides.size > 0 && this.decks.riding(t)) return false;
    t.speed = 0;
    t.turnback = TURNBACK_TICKS;
    // (A new wait of its own: not the one it had behind another train.)
    this.endBehind.delete(trainKey(t));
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
    if (this.decks.rides.size > 0 && this.decks.riding(t)) return null;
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
    if (this.decks.rides.size > 0 && this.decks.riding(t)) return { kind: "riding" };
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
    if (this.decks.rides.size > 0 && this.decks.riding(t)) return "moving";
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
    if (this.decks.rides.size > 0 && this.decks.riding(t)) return "moving";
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
    this.signals.list = null;
    this.lifts.trackChanged();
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
      // (Last axle to first: the cars' lengths and the gaps between, less the first's and last's overhangs.)
      let span = (train.cars.length - 1) * COUPLER_GAP - CAR_SPECS[train.cars[0].kind].bogieInset - CAR_SPECS[train.cars[train.cars.length - 1].kind].bogieInset;
      for (const car of train.cars) span += CAR_SPECS[car.kind].length;
      // (Piece to piece along the train's own way: over points it straddles, the road its axles took (its switch
      // memory), not the one they lie for now. As the points lie, a train put down across points, or turned on a
      // headshunt shorter than itself, was said to be over the first piece of the other road too.)
      walkTrack(L, last, Math.max(0, span), (pieceId) => void pieces.add(pieceId), trainChooser(train.memory));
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
    if (def?.gated) return this.decks.turnDeck(pieceId, def, (was + 1) % routes, false);
    this.layout.setSwitchState(pieceId, (was + 1) % Math.max(2, routes));
    // A signal held or let go shows it at once (even paused).
    this.updateSignals();
    return true;
  }

  /** Turn a deck straight to road `road` (see `Decks.turnDeckTo`). */
  turnDeckTo(pieceId: number, road: number): boolean {
    return this.decks.turnDeckTo(pieceId, road);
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

  /** Why a deck (a turntable's, a lift's) can't turn now, or null if it can (see `Decks.deckRefusal`). */
  deckRefusal(pieceId: number): DeckRefusal | null {
    return this.decks.deckRefusal(pieceId);
  }

  /** Ticks run so far (for how long ago something happened). */
  ticks = 0;

  /** The decks (turntables, transfer tables, lifts' platforms) and the trains riding them: decks.ts. */
  private readonly decks: Decks = new Decks(this);

  /** The deck the train with this car stands still wholly on, or -1 (see `Decks.deckUnder`). */
  deckUnder(carId: number): number {
    return this.decks.deckUnder(carId);
  }

  /** Is a train standing on this deck (one it would carry round if it turned)? */
  deckCarries(pieceId: number): boolean {
    return this.decks.deckCarries(pieceId);
  }

  /** Is this train standing: not moving, nor riding a turning deck? (What a wagon card's Empty needs.) */
  standing(train: Train): boolean {
    return train.speed <= 0 && !(this.decks.rides.size > 0 && this.decks.riding(train));
  }

  // ---- lifts (a train lift: `PieceDef.lift`) ------------------------------------------------------------------

  /** Goes up on every tick a deck or lift is carrying (or moving empty), so its moving parts are redrawn only then. */
  get ridesVersion(): number {
    return this.decks.version;
  }

  /** Carry the trains standing wholly on a deck to road `to` over `seconds` (see `Decks.carry`): their ids, or null. */
  carry(pieceId: number, to: number, seconds: number): number[] | null {
    return this.decks.carry(pieceId, to, seconds);
  }

  /** The lift bridges, raised for boats: bridges.ts. */
  private readonly bridges: Bridges = new Bridges(this, this.decks);

  /** Raise a lift bridge for a boat (see `Bridges.raise`): false if it can't now. */
  raiseBridge(pieceId: number): boolean {
    return this.bridges.raise(pieceId);
  }

  /** Is this lift bridge up (or moving): a boat may pass under it while `bridgeOpen`. */
  bridgeRaised(pieceId: number): boolean {
    return this.bridges.isRaised(pieceId);
  }

  /** Is this lift bridge all the way up now (a boat under it passes)? */
  bridgeOpen(pieceId: number): boolean {
    return this.bridges.open(pieceId);
  }

  /** A train held at a raised lift bridge, for its engine's card. */
  bridgeWait(trainId: number): boolean {
    return this.bridges.wait(trainId);
  }

  /** The lifts: lifts.ts. */
  private readonly lifts: Lifts = new Lifts(this, this.decks, this.bridges);

  /** Where a lift's platform stands, 0 to 1 (a lift bridge's span: how high); its switch state for any other piece. */
  liftPosition(pieceId: number): number {
    return this.lifts.position(pieceId);
  }

  /** The lifts riding now, for their sound (see `Lifts.riding`: the list is reused). */
  ridingLifts(): readonly number[] {
    return this.lifts.riding();
  }

  /** May this lift be taken up, moved, turned or flipped now? True for any other piece (see `Lifts.free`). */
  liftFree(pieceId: number): boolean {
    return this.lifts.free(pieceId);
  }

  /** The lifts that mustn't be taken up or moved now (`liftFree`): none, at once, on a layout without a lift. */
  heldLifts(): number[] {
    return this.lifts.held();
  }

  /** A train at a lift, for its engine's card: being carried, waiting at it (held at its far end, or on it), or null. */
  liftState(trainId: number): "riding" | "waiting" | null {
    return this.lifts.state(trainId);
  }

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
    if (!b || b.derailed || b.speed > 0 || this.lifts.onLift(b) || (this.decks.rides.size > 0 && this.decks.riding(b))) return;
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

  /** (Not private: the lifts call it.) */
  holdBy(train: Train, by: Train, how: HeldHow): void {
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

  /**
   * Is a train coming in to this piece within its braking distance (and a margin)? (See `Lifts.approaching`. Not
   * private: the decks and bridges ask it.)
   */
  approaching(pieceId: number): boolean {
    return this.lifts.approaching(pieceId);
  }

  tick(): void {
    this.ticks++;
    if (this.decks.rides.size > 0) this.decks.updateRides();
    if (this.bridges.raised.size > 0) this.bridges.update();
    // (Each lift's dwell and ride, and who's on a lift now, for `Lifts.comingOff`.)
    this.lifts.tick();
    this.decks.updateTurning();
    this.signals.updateSignals();
    if (this.signals.list !== null && this.signals.list.length > 0) this.signals.showSignals();
    for (const train of this.byId.values()) {
      if (train.derailed) continue;
      // Riding a turning deck: held where it stands till the deck's there.
      if (this.decks.rides.size > 0 && this.decks.riding(train)) continue;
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

  // ---- signals (signals.ts) ---------------------------------------------------------------------------

  /** The signals: their blocks, aspects and each train's answer at them (signals.ts). */
  private readonly signals: Signals = new Signals(this);
  /** What's on the track ahead that a train stands short of: points, crossings, racks (track-ahead.ts). */
  private readonly ahead: TrackAhead = new TrackAhead(this);

  /** Is this signal at clear (see `Signals.signalClear`)? */
  signalClear(pieceId: number, road = 0): boolean {
    return this.signals.signalClear(pieceId, road);
  }

  /** A signal piece's aspects as one number, a bit for each road at red (see `Signals.redSignals`). */
  redSignals(pieceId: number): number {
    return this.signals.redSignals(pieceId);
  }

  /** Hold one of a signal piece's signals at red by hand, or let it go (see `Signals.toggleSignal`). */
  toggleSignal(pieceId: number, road = 0): void {
    this.signals.toggleSignal(pieceId, road);
  }

  /** Is this train standing at a red signal, waiting for it to clear (for the engine card)? */
  atRedSignal(trainId: number): boolean {
    return this.signals.atRedSignal(trainId);
  }

  /** Held at red by hand (see `Signals.signalHeld`). */
  signalHeld(pieceId: number, road = 0): boolean {
    return this.signals.signalHeld(pieceId, road);
  }

  /** Is this mark (a `Layout` signal id) at clear (see `Signals.markClear`)? */
  markClear(id: number): boolean {
    return this.signals.markClear(id);
  }

  /** Why a mark shows what it shows, for its card (see `Signals.markWhy`). */
  markWhy(id: number): { clear: boolean; why: "held" | "forced" | "train" | "turn" | "points" | "clear"; by: number; room: number } {
    return this.signals.markWhy(id);
  }

  /** Set how a mark works (its card: Auto, Always red, Always green). Shown at once (even paused). */
  setMarkMode(id: number, mode: SignalMode): void {
    this.signals.setMarkMode(id, mode);
  }

  /** Hold a mark at red by hand, or let it go. Shown at once (even paused). */
  toggleMark(id: number): void {
    this.signals.toggleMark(id);
  }

  /** The signals as the sim reads them, for the harness and reports (see `Signals.signalList`). */
  signalList(): readonly { key: number; pieceId: number; exit: number; clear: boolean; junction: boolean; forced: boolean }[] {
    return this.signals.signalList();
  }

  /** The pieces of a signal's block (by key, as `signalList`). */
  signalBlock(key: number): number[] {
    return this.signals.signalBlock(key);
  }

  /** The red signal a train is held by or braking for, by key (`signalList`), or −1. */
  redSignalKeyAhead(trainId: number): number {
    return this.signals.redSignalKeyAhead(trainId);
  }

  /** How long (s) a train has stood at a red signal: 0 if it isn't standing at one (signals spec §6). */
  redWaitSeconds(trainId: number): number {
    return this.signals.redWaitSeconds(trainId);
  }

  /** Is the red signal a train stands at, or brakes for, held at red by hand? */
  redHeldByHand(trainId: number): boolean {
    return this.signals.redHeldByHand(trainId);
  }

  /** Are there any signals (marks or old signal pieces)? */
  get hasSignals(): boolean {
    return this.signals.hasSignals;
  }

  /** A signal guarding this joint end, and has this train leave and its way free past it (see `Signals.pathSignalAt`)? */
  pathSignalAt(train: Train, ref: number): { free: boolean; owned: boolean } | null {
    return this.signals.pathSignalAt(train, ref);
  }

  /** Each signal's aspect, worked out again if what it depends on changed (see `Signals.updateSignals`). */
  updateSignals(force = false): void {
    this.signals.updateSignals(force);
  }

  /** The plain track (mm) behind a joint end, back to points (see `Signals.standRoom`). */
  standRoom(ref: number): number {
    return this.signals.standRoom(ref);
  }

  /** Where a train's hold ends at the next signal ahead showing red for it (see `Signals.signalReach`). */
  signalReach(train: Train): number {
    return this.signals.signalReach(train);
  }

  /** Was this train called on past this signal lately? */
  calledOn(key: number, trainId: number): boolean {
    return this.signals.calledOn(key, trainId);
  }

  /** Why the red signal a train is held by or braking for is red, for the engine card (see `Signals.redCause`). */
  redCause(trainId: number): { by: number; gated: boolean } {
    return this.signals.redCause(trainId);
  }

  /** The red signal (its piece) a train is held by or braking for, or −1 (for the engine card and reports). */
  redSignalAhead(trainId: number): number {
    return this.signals.redSignalAhead(trainId);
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
    if (target !== 0 && this.mayRack !== null && this.ahead.onRack(train)) target *= RACK_SLOW;
    // (The one cap (routing redesign §3.5): to stand short of where its hold ends, routing's or a signal's; then the
    // economy's cranes and depots, the lifts and bridges.)
    // (A crane or depot holding it (0): routing's hold isn't asked, as when it was one cap with the economy's.)
    let cap = Infinity;
    if (net !== 0) {
      const extra = this.speedCap ? this.speedCap(train) : Infinity;
      const held = extra === 0 || !this.reach ? Infinity : this.reach(train);
      cap = Math.min(extra, reachCap(Math.min(held, this.signalReach(train))), this.lifts.any() ? this.lifts.cap(train, true) : Infinity, this.bridges.cap(train));
    }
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
    if (v > 0 && this.byId.size > 1) v = Math.min(v, this.ahead.crossCap(train, v));
    // Coming to a rack it has no rack engine for: it stops short and waits (Game mode).
    if (v > 0 && this.mayRack !== null) v = Math.min(v, this.ahead.rackCap(train, v));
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
        // (A new wait of its own: not one it had behind another train, given up since.)
        this.endBehind.delete(trainKey(train));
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
    this.lifts.forget(train.id);
    this.signals.forget(train.id);
    this.ahead.forget(train.id);
    this.covers.delete(train.id);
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

  /** (Not private: the sim's parts call it.) */
  refreshWorld(train: Train): void {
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
    const riding = this.decks.rides.size > 0;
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
        if (b === a || b.derailed || !this.byId.has(a.id) || (riding && this.decks.riding(b))) continue;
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
            const aOff = this.lifts.comingOff(a);
            if (aOff !== this.lifts.comingOff(b)) {
              const yields = aOff ? b : a;
              const keeps = aOff ? a : b;
              keeps.speed = 0;
              // (Waiting for the other to go, it keeps its right of way however long that takes.)
              this.lifts.keepRightOfWay(keeps.id);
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

  /** The rack a train stands short of, unable to climb it (no rack engine: `mayRack`), or −1. For its card. */
  rackHeld(trainId: number): number {
    return this.ahead.rackHeld(trainId);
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

export type { DeckRefusal } from "./decks";

export { LIFT_DWELL } from "./lifts";
export { BRIDGE_RISE_S, BRIDGE_UP_S } from "./bridges";
export { markKey, signalKey } from "./signals";


