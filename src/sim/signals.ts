/**
 * Signals, block working (signals spec; routing redesign §3.6, §4.4): the signals on the layout (old signal pieces'
 * roads and the player's marks on joints) and their blocks, each one's aspect, and each train's answer at the next one
 * ahead of it (`signalReach`: where its hold ends at a red). Split out of `Sim` (sim.ts), which makes it once, keeps the
 * public calls as one-line delegates, and asks it each tick (`updateSignals`, `showSignals`) and for each move
 * (`signalReach`).
 */
import { type SignalMode, connectorRef, doubleTrack, junction, routeFrom, type RouteStep, getPieceDef, indexOfRef, MAX_CONNECTORS, pathExitConnector, pathLength, pathsAt, pieceOfRef, type Layout } from "../track";
import { CAR_SPECS } from "./cars";
import { SIM_HZ } from "./clock";
import { ADV_OK, advanceCursor, type Cursor } from "./cursor";
import { lookAdv, MAX_BLOCK, ROAD_MARGIN, STAND_SHORT } from "./look";
import type { HeldHow, Sim, Train } from "./sim";
import { trainLength } from "./train-cars";

/** How long (ticks) a call-on past a signal is remembered for the invariants (`Sim.calledOn`). */
const CALL_ON_KEEP = 10 * SIM_HZ;
/** How far ahead (mm) a train looks for a signal at red, and in what steps: well past its stopping distance. */
const SIGNAL_LOOK = 300;
const SIGNAL_STEP = 12;

/** What the signals need of the sim: its track and trains, and the hooks routing sets on it (`Sim.pathLocks`, ...). */
export interface SignalHost {
  readonly layout: Layout;
  readonly byId: ReadonlyMap<number, Train>;
  readonly ticks: number;
  readonly pathLocks: Sim["pathLocks"];
  readonly signalOwner: Sim["signalOwner"];
  readonly standsWithin: ((train: Train) => number) | null;
  readonly waitsAt: ((train: Train) => number) | null;
  /** (Goes up whenever a signal's aspect changes: the view's.) */
  signalsVersion: number;
  findCar(carId: number): { train: Train; index: number } | undefined;
  holdBy(train: Train, by: Train, how: HeldHow): void;
}

export class Signals {
  constructor(private readonly sim: SignalHost) {}

  /**
   * The signals on the layout, found again after the track or the marks change (see `trackChanged`): old signal pieces
   * (each road's, keyed by `signalKey`) and the player's marks on joints (`Layout.signals`, keyed by `markKey`), read as
   * one list (signals spec §9: a piece is a mark at its far joint, with its stop point where it is on the piece).
   */
  list: SignalAt[] | null = null;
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
   * Call-ons (the user's yes, 2026-11-14): a signal passed at red by a line-mate let into the line end behind the train
   * standing there, to turn behind it (`signalOwner.callOn`): by `${signal key}:${train id}`, the tick. For the invariants
   * (`calledOn`).
   */
  private readonly callOns = new Map<string, number>();
  /** Each signal's aspect as of this tick, by key (`signalKey`): true at clear (its block's free), false at red. */
  private readonly aspects = new Map<number, boolean>();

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
    const p = this.sim.layout.getPiece(pieceId);
    const def = p && getPieceDef(p.type, p.flipped);
    if (!def?.signal) return 0;
    let red = 0;
    for (let road = 0; road < def.paths.length; road++) if (!this.signalClear(pieceId, road)) red += 1 << road;
    return red;
  }

  /** Hold one of a signal piece's signals at red by hand, or let it go (each road's hold is a bit of its state). */
  toggleSignal(pieceId: number, road = 0): void {
    this.sim.layout.setSwitchState(pieceId, this.sim.layout.switchState(pieceId) ^ (1 << road));
    // Shown at once (even paused).
    this.updateSignals(true);
  }

  /** Is this train standing at a red signal, waiting for it to clear (for the engine card)? */
  atRedSignal(trainId: number): boolean {
    const t = this.sim.byId.get(trainId);
    return !!t && !t.derailed && t.speed < 1 && this.signalReach(t) === 0;
  }

  /** Held at red by hand (a tap; saved with the switch states: a bit for each road), whatever the line ahead. */
  signalHeld(pieceId: number, road = 0): boolean {
    return ((this.sim.layout.switchState(pieceId) >> road) & 1) === 1;
  }

  /** The layout's signals and track as the aspects were last worked out at (`updateSignals`). */
  private aspectsAt = { signals: -1, revision: -1 };

  /**
   * Is this mark (a `Layout` signal id) at clear? Worked out first if signals or track changed since the aspects were
   * (a signal just put down, moved or turned, even paused, with no tick to come: it shows what its block holds at once).
   */
  markClear(id: number): boolean {
    if (this.aspectsAt.signals !== this.sim.layout.signalsVersion || this.aspectsAt.revision !== this.sim.layout.revision) this.updateSignals();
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
    const m = this.sim.layout.getSignal(id);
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
    if (!this.sim.layout.getSignal(id)) return;
    this.sim.layout.setSignalMode(id, mode);
    this.updateSignals(true);
  }

  /** Hold a mark at red by hand, or let it go (a tap on it: held, back to Auto). Shown at once (even paused). */
  toggleMark(id: number): void {
    const m = this.sim.layout.getSignal(id);
    if (!m) return;
    this.sim.layout.setSignalHeld(id, !m.held);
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
    return this.list!.map((g) => ({ key: g.key, pieceId: g.pieceId, exit: g.exit, clear: this.aspects.get(g.key) ?? true, junction: g.junction, forced: this.isForced(g) }));
  }

  /** The pieces of a signal's block (by key, as `signalList`), in the order they were found (the harness's checks). */
  signalBlock(key: number): number[] {
    this.findSignals();
    return [...(this.signalByKey.get(key)?.block.keys() ?? [])];
  }

  /** The red signal a train is held by or braking for, by key (`signalList`), or −1. */
  redSignalKeyAhead(trainId: number): number {
    const t = this.sim.byId.get(trainId);
    return t ? (this.redAhead(t)?.key ?? -1) : -1;
  }

  /** Since when (tick) each train (by id) has stood at a red signal, as `signalReach` stops it there. */
  private readonly redSince = new Map<number, number>();

  /** How long (s) a train has stood at a red signal: 0 if it isn't standing at one (signals spec §6). */
  redWaitSeconds(trainId: number): number {
    const t = this.sim.byId.get(trainId);
    const since = this.redSince.get(trainId);
    if (!t || since === undefined || !this.atRedSignal(trainId)) return 0;
    return (this.sim.ticks - since) / SIM_HZ;
  }

  /** Is the red signal a train stands at, or brakes for, held at red by hand (a tap, or its card)? */
  redHeldByHand(trainId: number): boolean {
    const key = this.redSignalKeyAhead(trainId);
    if (key === -1) return false;
    const g = this.list?.find((x) => x.key === key);
    return !!g && this.isHeld(g);
  }

  /** Are there any signals (marks or old signal pieces)? (None: the router's walks ask nothing of them.) */
  get hasSignals(): boolean {
    if (this.sim.layout.signalCount > 0) return true;
    this.findSignals();
    return this.legacySignals > 0;
  }

  /**
   * Signals' aspects, each tick (routing redesign §3.6, §4.4): each shows what the nearest train coming to it last tick
   * was answered (`bookedPast`, noted by `comingTo`); with none coming, its rest (`restClear`).
   */
  /** (Not private: `Sim.tick` calls it.) */
  showSignals(): void {
    const seen = this.comingNear;
    this.comingNear = this.comingSeen;
    this.comingNear.clear();
    this.comingDist.clear();
    this.comingSeen = seen;
    for (const g of this.list!) {
      const near = seen.get(g.key);
      const clear = !this.isHeld(g) && (near ? near.clear : (this.restClear.get(g.key) ?? true));
      if (this.aspects.get(g.key) !== clear) {
        this.aspects.set(g.key, clear);
        this.sim.signalsVersion++;
      }
    }
  }

  /**
   * Is there a signal guarding this joint end (a connector ref, the way out of a piece), and has this train leave and
   * its way free past it (`bookedPast`, the router's locks aside: they're what the router asks for)? For the router
   * (signals spec §3.3): within its set distance of one it asks for the locks beyond it; at one that holds it, it asks
   * for nothing beyond. `owned`: red only as the signal's owner holds the train there (`Sim.signalOwner`, sections),
   * neither held by hand nor its way past taken. null: no signal there.
   */
  pathSignalAt(train: Train, ref: number): { free: boolean; owned: boolean } | null {
    if (this.sim.layout.signalCount === 0 && this.legacySignals === 0) return null;
    this.findSignals();
    const g = this.signalByExit.get(ref);
    if (!g) return null;
    const b = this.bookedPast(train, g, false, -1);
    return { free: b.clear, owned: b === TURN };
  }

  /** The list of signals and their blocks, found again if the track or the marks changed since. */
  private findSignals(): void {
    if (this.list !== null && this.marksVersion === this.sim.layout.signalsVersion) return;
    this.marksVersion = this.sim.layout.signalsVersion;
    const list: SignalAt[] = [];
    let legacy = 0;
    for (const id of this.sim.layout.pieceIds()) {
      const p = this.sim.layout.getPiece(id)!;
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
    for (const m of this.sim.layout.signals()) {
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
    this.list = list;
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
      const next = this.sim.layout.joinedConnector(ref);
      // (A mark facing back at this joint: the block ends at it. Not at its own joint: there a mark facing back is its
      // set partner, guarding the other way, and the block starts past it.)
      if (next === -1 || seen.has(next) || (marks && ref !== start && this.marksAt.has(next))) continue;
      seen.add(next);
      const id = pieceOfRef(next);
      if (id === g.pieceId && g.markId === -1) continue;
      const p = this.sim.layout.getPiece(id);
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
    return g.markId === -1 ? this.signalHeld(g.pieceId, g.road) : !!this.sim.layout.getSignal(g.markId)?.held;
  }

  /**
   * Set Always green on its card (a mark's `forced`): never red for a train on its block or way. Safe all the same:
   * trains keep their distance as on track with no signals (`followCap`: easing up behind one ahead, stopping short of
   * it or of one met head on; `crossCap`: waiting at points or a crossing another is on), and the router's grants and
   * locks still hold a train where they would (`gatedFor`, `pathLocks`).
   */
  private isForced(g: SignalAt): boolean {
    return g.markId !== -1 && !!this.sim.layout.getSignal(g.markId)?.forced;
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
  /** (Not private: `Sim` and the sim's parts call it.) */
  updateSignals(force = false): void {
    this.findSignals();
    const list = this.list!;
    if (list.length === 0) return;
    // Pieces with a train on them: which of their paths (a bit each); and a stamp of all of it.
    let stamp = (this.sim.layout.switchesVersion * 31 + this.sim.byId.size) | 0;
    for (const t of this.sim.byId.values()) {
      if (t.derailed) continue;
      for (const b of t.bogies) stamp = (Math.imul(stamp, 0x01000193) ^ (b.pieceId * 16 + b.pathIndex)) | 0;
    }
    stamp = (Math.imul(stamp, 0x01000193) ^ (this.sim.pathLocks ? this.sim.pathLocks.version() : 0)) | 0;
    stamp = (Math.imul(stamp, 0x01000193) ^ (this.sim.signalOwner ? this.sim.signalOwner.version() : 0)) | 0;
    // (Signals placed, moved or turned, and track laid or taken up, change blocks: worked out again then too, though no
    // train moved. Before, a signal put down beside a standing train showed clear, the default, till a train moved.)
    stamp = (Math.imul(stamp, 0x01000193) ^ this.sim.layout.signalsVersion) | 0;
    stamp = (Math.imul(stamp, 0x01000193) ^ this.sim.layout.revision) | 0;
    this.aspectsAt = { signals: this.sim.layout.signalsVersion, revision: this.sim.layout.revision };
    if (!force && stamp === this.signalStamp) return;
    this.signalStamp = stamp;
    this.bookCache.clear();
    const occupied = this.onPieces;
    occupied.clear();
    for (const t of this.sim.byId.values()) {
      if (t.derailed) continue;
      for (const b of t.bogies) {
        const o = occupied.get(b.pieceId);
        if (!o) occupied.set(b.pieceId, { paths: 1 << b.pathIndex, trainId: t.id });
        else o.paths |= 1 << b.pathIndex;
      }
    }
    for (const g of list) {
      if (!this.sim.layout.getPiece(g.pieceId) || this.sim.layout.isLifted(g.pieceId)) continue;
      // (At rest, no train coming: green while no train is on its block (Always green: whatever's there), unless the
      // owner says (the dispatcher's holds). A train coming shows its own answer: `showSignals`. Worked out here, on a
      // change, not every tick.)
      const held = this.isHeld(g);
      const by = held ? -1 : this.blockOccupant(g, -1);
      this.blockBy.set(g.key, by);
      const owned = this.sim.signalOwner?.aspect && g.exit >= 0 && !held ? this.sim.signalOwner.aspect(connectorRef(g.pieceId, g.exit)) : null;
      const rest = owned ?? (!held && (by === -1 || this.isForced(g)));
      this.restClear.set(g.key, rest);
      if (!this.comingSeen.has(g.key) && this.aspects.get(g.key) !== rest) {
        this.aspects.set(g.key, rest);
        this.sim.signalsVersion++;
      }
    }
  }

  /** The first train (its id) on a signal's block other than `self`, or −1. On double track only the block's road counts. */
  private blockOccupant(g: SignalAt, self: number): number {
    for (const [id, ways] of g.block) {
      const o = this.onPieces.get(id);
      if (!o || o.trainId === self) continue;
      const p = this.sim.layout.getPiece(id);
      if (!p) continue;
      const def = getPieceDef(p.type, p.flipped);
      if (!doubleTrack(def) || (o.paths & ways) !== 0) return o.trainId;
    }
    return -1;
  }

  /** Is any of this train's bogies on points or a crossing? */
  private straddlesPoints(train: Train): boolean {
    for (const b of train.bogies) {
      const p = this.sim.layout.getPiece(b.pieceId);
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
    if (this.standRoomAt !== this.sim.layout.revision) {
      this.standRooms.clear();
      this.standRoomAt = this.sim.layout.revision;
    }
    const hit = this.standRooms.get(ref);
    if (hit !== undefined) return hit;
    let room = 0;
    let id = pieceOfRef(ref);
    let exit = indexOfRef(ref);
    for (let k = 0; k < 4 * MAX_BLOCK; k++) {
      const p = this.sim.layout.getPiece(id);
      if (!p) break;
      const def = getPieceDef(p.type, p.flipped);
      if (junction(def)) break;
      const path = def.paths.find((x) => x.to === exit || x.from === exit);
      if (!path) break;
      room += pathLength(path.geom);
      const back = path.to === exit ? path.from : path.to;
      if (back === null || back === undefined) break;
      const joined = this.sim.layout.joinedConnector(connectorRef(id, back));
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
    if (dist >= 0 && this.sim.standsWithin) {
      const within = this.sim.standsWithin(train);
      if (within !== Infinity && (this.straddlesPoints(train) || (g.markId !== -1 && g.exit >= 0 && !this.waitPoint(connectorRef(g.pieceId, g.exit), trainLength(train))))) stand = Math.max(0, within - dist);
    }
    const cacheKey = `${train.id}:${g.key}:${locks ? 1 : 0}${stand === Infinity ? "" : `:${Math.round(stand)}`}`;
    const hit = this.bookCache.get(cacheKey);
    if (hit) return hit;
    let r: Booked;
    const owns = this.sim.signalOwner && g.exit >= 0 ? this.sim.signalOwner.clearFor(connectorRef(g.pieceId, g.exit), train.id) : null;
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
      const next = this.sim.layout.joinedConnector(ref);
      if (next === -1 || this.marksAt.has(next) || !routeFrom(this.sim.layout, at, exit, sightStep)) return false;
      const p = this.sim.layout.getPiece(sightStep.pieceId);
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
    const own = g.junction ? this.sim.layout.getPiece(at) : undefined;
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
      const next = this.sim.layout.joinedConnector(ref);
      // (A mark facing back: its block ends there. Not at its own joint: a mark facing back there is its set partner.)
      if (next === -1 || (marks && n > 0 && this.marksAt.has(next))) break;
      if (!routeFrom(this.sim.layout, at, exit, pathStep)) break;
      const id = pathStep.pieceId;
      const p = this.sim.layout.getPiece(id)!;
      const def = getPieceDef(p.type, p.flipped);
      // (Past the clear point (plain track as long as it past the last points): it goes on to the next signal, where
      // it may be held, over the plain track there; not onto more points, the router's to ask for.)
      if (plain >= length && def.paths.length > 1) break;
      // (Points with a choice: a routed train's way is the router's, not as they lie.)
      if (this.sim.pathLocks && def.isSwitch && !def.gated) {
        const way = this.sim.pathLocks.way(train, id, indexOfRef(next));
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
    if (r.clear && locks && this.sim.pathLocks && points.length > 0) {
      const by = this.sim.pathLocks.locks(train, points, choice);
      if (by !== -2) r = { clear: false, by: by >= 0 ? (this.sim.findCar(by)?.train.id ?? -1) : -1, why: "points" };
    }
    return r;
  }

  /**
   * Where a train's hold ends at the next signal ahead showing red for it (it holds no way past: routing redesign §3.6),
   * as a reach (`Sim.reach`): its stop point, just short of the post, `STAND_SHORT` on from the nose's stand there less
   * half a mm, so `reachCap` brakes it to the stop point as it does at the end of the line. Infinity when there's none
   * within sight; 0 standing at it.
   */
  /** (Not private: `Sim.move` and the lifts ask.) */
  signalReach(train: Train): number {
    const red = this.redAhead(train);
    if (red === null || red.dist >= 0.5) this.redSince.delete(train.id);
    if (red === null) return Infinity;
    if (red.dist >= 0.5) return red.dist - 0.5 + STAND_SHORT;
    if (!this.redSince.has(train.id)) this.redSince.set(train.id, this.sim.ticks);
    // (Standing at it for a train on its block or way, or holding its points: held by that train, for wait chains.)
    const by = red.by >= 0 ? this.sim.byId.get(red.by) : undefined;
    if (by && by !== train) this.sim.holdBy(train, by, "signal");
    return 0;
  }

  /** Was this train called on past this signal lately (`callOns`)? */
  calledOn(key: number, trainId: number): boolean {
    const at = this.callOns.get(`${key}:${trainId}`);
    return at !== undefined && this.sim.ticks - at <= CALL_ON_KEEP;
  }

  /**
   * Why the red signal a train is held by or braking for is red (for the engine card): the train on its way past, or
   * holding its points (a train id), or none (held by hand, waiting for its turn, or no red ahead). Each train is
   * answered for itself (routing redesign §4.4), so it's never red for it for another train's turn: `gated` is false.
   */
  redCause(trainId: number): { by: number; gated: boolean } {
    const t = this.sim.byId.get(trainId);
    const red = t ? this.redAhead(t) : null;
    return { by: red && red.by !== trainId ? red.by : -1, gated: false };
  }

  /** The red signal (its piece) a train is held by or braking for, or −1 (for the engine card and reports). */
  redSignalAhead(trainId: number): number {
    const t = this.sim.byId.get(trainId);
    const red = t ? this.redAhead(t) : null;
    return red === null ? -1 : red.key < 0 ? pieceOfRef(this.sim.layout.getSignal(markOfKey(red.key))?.at ?? -1) : signalPiece(red.key);
  }

  /**
   * Is this signal red for this train, its stop point `dist` ahead? Its own answer (`bookedPast`), noted as the train
   * coming to it, for its aspect (`comingTo`).
   */
  private redFor(train: Train, g: SignalAt, dist: number): { by: number } | null {
    // (Called on: let past it at red into the line end behind a line-mate standing there, to turn behind it.)
    if (g.markId !== -1 && g.exit >= 0 && this.sim.signalOwner?.callOn?.(connectorRef(g.pieceId, g.exit), train.id)) {
      if (this.callOns.size > 64) for (const [k, at] of this.callOns) if (this.sim.ticks - at > CALL_ON_KEEP) this.callOns.delete(k);
      this.callOns.set(`${g.key}:${train.id}`, this.sim.ticks);
      return null;
    }
    const r = this.bookedPast(train, g, true, Math.max(0, dist));
    // (Standing at it, held there by the router short of points beyond (its wait, §3.3): shown red, its way through the
    // points not yet its. Shown only: the router holds it already, and a red it acted on too cost throughput (rowan's
    // pairs held each other on sections' waits, 2026-12-09 jams: −209 stops over 24 maps).)
    const routed = r.clear && dist < 1 && this.sim.waitsAt !== null && this.sim.waitsAt(train) !== -1;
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
    let p = this.sim.layout.getPiece(at);
    if (!p) return false;
    let def = getPieceDef(p.type, p.flipped);
    let d = pathLength(def.paths[b.pathIndex].geom) - b.s;
    let path = b.pathIndex;
    let reversed = b.reversed;
    for (let n = 0; n < MAX_BLOCK; n++) {
      if (this.approaches.has(at)) return true;
      if (d > SIGNAL_LOOK + SIGNAL_STEP) return false;
      const exit = pathExitConnector(def, path, reversed);
      if (exit === -1 || !routeFrom(this.sim.layout, at, exit, sightStep)) return false;
      at = sightStep.pieceId;
      path = sightStep.pathIndex;
      reversed = sightStep.reversed;
      p = this.sim.layout.getPiece(at)!;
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
    if (!this.sim.signalOwner || g.exit < 0) return true;
    return this.sim.signalOwner.clearFor(connectorRef(g.pieceId, g.exit), train.id) !== false;
  }

  /** A train is passing this signal (moving, past its stop point, short of its joint): shown clear while it does. */
  private passing(key: number): void {
    this.comingTo(key, BOOKED, -Infinity);
  }

  /** The red signal a train is running toward (by key), how far its stop point is ahead of the front axle, and who holds it; or null. */
  private redAhead(train: Train): { key: number; dist: number; by: number } | null {
    if (!this.list || this.list.length === 0) return null;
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
        advanceCursor(this.sim.layout, c, SIGNAL_STEP, null, lookAdv);
        walked += lookAdv.moved;
      }
      const p = this.sim.layout.getPiece(c.pieceId);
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

  /** A train turned round (`Sim.turnAround`): its red wait ends, and the answers kept (`bookCache`) are worked out again. */
  forget(trainId: number): void {
    this.redSince.delete(trainId);
    this.bookCache.clear();
  }
}

/** A signal's key: its piece and which of the piece's paths (roads) it guards (as many as it has connectors, at most). */
export const signalKey = (pieceId: number, road: number): number => pieceId * MAX_CONNECTORS + road;
/** A signal mark's key (`Layout.signals`): below −1, so it never meets a signal piece's (nor −1, "none"). */
export const markKey = (id: number): number => -1 - id;
const markOfKey = (key: number): number => -1 - key;

/** A signal as the sim reads it: an old signal piece's road, or a mark on a joint (`Signals.list`). */
export interface SignalAt {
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
