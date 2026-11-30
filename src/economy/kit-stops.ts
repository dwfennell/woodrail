import { kitOf, getPieceDef, pathLength, type KitStopWho, type Layout } from "../track";
import { ACCELERATION, ADV_OK, advanceCursor, createAdvance, SIM_DT, stopDistance, type Cursor, type Sim, type Train } from "../sim";
import { ticks } from "./constants";
import { driveOf } from "../sim/train-cars";

/** Coming up to the stop point. */
const COMING = 0;
/** Standing at it, dwelling. */
const HALTED = 1;
/** Dwelt (or ran past it): runs on, and doesn't stop again until it has left that kit. */
const DONE = 2;

/** The train's front this close to the stop point (mm) counts as there (so the last step to a stand is a creep). */
const AT_STOP = 0.05;
/**
 * How hard a train brakes for a stop (mm/s²): the speed limit coming up to the stop point is what it can still stop
 * from there, so it eases in rather than halting dead. (The sim's own easing is twice the top speed a second.)
 */
const BRAKING = 240;
/** How much a train's speed eases in one sim tick (mm/s): the sim's `ACCELERATION`. */
const EASE = ACCELERATION * SIM_DT;
/** Slowest it creeps the last little way (mm/s), so it doesn't take for ever over the last millimetre. */
const CREEP = 6;

/**
 * An engine service taken (a stop with a `cooldown`: water, coal, fuel) tops its engine up: for `seconds` of game time
 * after, that engine runs `bonus` times as fast (Game mode's engines: `topSpeed`, src/game/engines.ts). Only the
 * engines the stop is for are topped up (a water tower's steam engines, not a diesel double-heading them).
 */
export const TOPPED_UP = { seconds: 120, bonus: 1.1 } as const;

/** A train's visit to a kit with a stop (`KitDef.stop`). One per train at most. */
interface Visit {
  /** The kit piece. */
  pieceId: number;
  phase: number;
  /** Sim ticks it has stood at the stop point. */
  ticks: number;
  /** Which way along the kit's path the train came in (its front's cursor's `reversed` then). */
  reversed: boolean;
}

/**
 * Stops at kit pieces (src/track/kits.ts `stop`): a train they're for eases in and halts with its front at the stop
 * point, waits there for the kit's dwell (counted in sim ticks), then runs on; other trains run through. Read by the
 * economy's speed limit for trains (`Economy.capFor`, as `sim.speedCap`), as a depot's crane halts a train, and
 * ticked with the economy: so it works wherever the economy runs (Sandbox and Game mode alike).
 *
 * Cheap for trains that aren't at a kit: one piece lookup and one map lookup per powered train per tick.
 */
export class KitStops {
  private readonly visits = new Map<number, Visit>();
  /**
   * When each engine last took a service (a stop with a `cooldown`: water, coal, fuel), in sim ticks, by engine car id
   * (cars keep their ids when a train turns round or couples up). Only engines the service is for (`suits`). Not
   * saved: a topping up is lost with a reload, as a dwell is.
   */
  private readonly served = new Map<number, number>();
  /** Counts trains halting at stops (for whatever wants to see one halt: a kit's moving parts, see `Economy.halts`). */
  halts = 0;
  /** A train halted at a kit's stop, or set off from it (its dwell over, or it left or went): see `Economy.stationEvents`. */
  onStop: ((kind: "halted" | "left", pieceId: number, trainId: number) => void) | null = null;

  constructor(
    private readonly layout: Layout,
    private readonly sim: Sim,
    /**
     * Is this kit piece an economy depot too (Game mode's halts: a town's passenger stop)? Then the depot's service is
     * its stop (trains halt there for people to get on and off, and run through with no one to), not the kit's dwell.
     */
    private readonly hasDepot: (pieceId: number) => boolean = () => false,
  ) {
    // (A turn round ends its visit, as a train gone does: `tick`'s.)
    sim.onTurnedRound?.((id) => {
      const v = this.visits.get(id);
      if (!v) return;
      this.visits.delete(id);
      if (v.phase === HALTED) this.onStop?.("left", v.pieceId, id);
    });
  }

  /**
   * The speed limit (mm/s) kits put on a powered train this tick: a stop's (Infinity, or less coming in, 0 halted),
   * and a crawl's while any of its axles is on a kit that has one (a weighbridge).
   */
  cap(train: Train): number {
    const stop = this.stopCap(train);
    return stop === 0 ? 0 : Math.min(stop, this.crawlCap(train));
  }

  /**
   * A crawl's speed limit: the slowest crawl of the kits under the train's axles, and, coming up to a crawl kit, what
   * it can still ease down to that crawl from by its leading axle getting there (braking as the sim eases, at its
   * `ACCELERATION`), so it slows into the crawl rather than dropping to it at once (Infinity: none). Out the far end
   * it eases back up as the sim does any train under no limit.
   */
  private crawlCap(train: Train): number {
    let cap = Infinity;
    let last = -1;
    for (const b of train.bogies) {
      if (b.pieceId === last) continue;
      last = b.pieceId;
      const piece = this.layout.getPiece(b.pieceId);
      const crawl = piece ? kitOf(piece.type)?.crawl : undefined;
      if (crawl !== undefined && crawl < cap) cap = crawl;
    }
    // (Standing, it has nothing to ease down from: it's limited again the next tick, as it sets off.)
    const v = train.speed;
    return v === 0 ? cap : this.crawlAhead(train.bogies[0], v, cap);
  }

  private readonly look: Cursor = { pieceId: 0, pathIndex: 0, reversed: false, s: 0 };
  private readonly lookAdv = createAdvance();

  /**
   * The limit crawl kits ahead of the leading axle `lead` put on a train at speed `v` (no faster than `under`): the
   * speed from which it eases down to each one's crawl by the time it gets there. Looks only as far as it could need
   * to (its braking distance from `v`, and a tick's run), piece by piece: on most ticks no further than the end of
   * the piece it's on.
   */
  private crawlAhead(lead: Cursor, v: number, under: number): number {
    const reach = stopDistance(v) + v * SIM_DT;
    const c = this.look;
    c.pieceId = lead.pieceId;
    c.pathIndex = lead.pathIndex;
    c.reversed = lead.reversed;
    c.s = lead.s;
    let cap = under;
    let dist = 0;
    for (;;) {
      const piece = this.layout.getPiece(c.pieceId);
      if (!piece) return cap;
      const toEnd = pathLength(getPieceDef(piece.type, piece.flipped).paths[c.pathIndex].geom) - c.s;
      dist += toEnd;
      if (dist > reach) return cap;
      // Onto the next piece (just over its joint), as the train's own axle would go (switches as they're set).
      if (advanceCursor(this.layout, c, toEnd + 1e-6, null, this.lookAdv).status !== ADV_OK) return cap;
      dist += 1e-6;
      const next = this.layout.getPiece(c.pieceId);
      const crawl = next ? kitOf(next.type)?.crawl : undefined;
      // (As the sim moves it: a tick's run at the speed it's limited to, so it slows by no more than a tick's easing.)
      if (crawl !== undefined) cap = Math.min(cap, Math.sqrt(EASE * EASE + crawl * crawl + 2 * ACCELERATION * dist) - EASE);
    }
  }

  private stopCap(train: Train): number {
    const lead = train.bogies[0];
    const piece = this.layout.getPiece(lead.pieceId);
    const kitStop = piece ? kitOf(piece.type)?.stop : undefined;
    let stop = kitStop && this.stopsFor(kitStop.who, train) && !this.hasDepot(lead.pieceId) ? kitStop : undefined;
    // A road ending at a buffer (a terminus's) stops trains coming in along it, not those heading back out (turned
    // round at its buffer); on a kit of several roads, whichever road the train is on.
    if (stop && lead.reversed && getPieceDef(piece!.type, piece!.flipped).paths[lead.pathIndex].to === null) stop = undefined;
    let v = this.visits.get(train.id);
    if (v && v.pieceId !== lead.pieceId) {
      // Its front is off the kit it visited. Turned round while standing there (the lever reversed: a new front): the
      // stop's over.
      if (v.phase === HALTED) {
        v.phase = DONE;
        this.onStop?.("left", v.pieceId, train.id);
      }
      if (!this.on(train, v.pieceId)) {
        // Left it: it may stop there again next time.
        this.visits.delete(train.id);
        v = undefined;
      } else if (!stop) return Infinity;
      // (Still partly on it, and its front onto another kit's stop: a visit to that one.)
      else v = undefined;
    }
    if (!stop) return Infinity;
    if (!v) {
      // An engine that took this kind of service a little while ago runs through (keeps a busy line moving).
      v = { pieceId: lead.pieceId, phase: stop.cooldown && this.servedWithin(train, stop.who, stop.cooldown) ? DONE : COMING, ticks: 0, reversed: lead.reversed };
      this.visits.set(train.id, v);
    }
    if (v.phase === DONE) return Infinity;
    // Turned round on the kit (its lever reversed): it runs on, the other way.
    if (lead.reversed !== v.reversed) {
      if (v.phase === HALTED) this.onStop?.("left", v.pieceId, train.id);
      v.phase = DONE;
      return Infinity;
    }
    if (v.phase === HALTED) return 0;
    // How far the front has come onto the kit from the end it came in by: a cursor's `s` counts the way it travels
    // (from the path's `to` end when reversed), as the stop point `at` does.
    const ahead = stop.at - lead.s;
    if (ahead < -AT_STOP) {
      // Already past the stop point (put down beyond it): no stop this time.
      v.phase = DONE;
      return Infinity;
    }
    if (ahead <= AT_STOP) {
      v.phase = HALTED;
      v.ticks = 0;
      this.halts++;
      this.onStop?.("halted", v.pieceId, train.id);
      return 0;
    }
    return Math.min(Math.max(Math.sqrt(2 * BRAKING * ahead), CREEP), ahead / SIM_DT);
  }

  /** One sim tick: trains halted at a stop dwell (only while they stand there with their lever on). */
  tick(): void {
    for (const [trainId, v] of this.visits) {
      if (v.phase !== HALTED) continue;
      const train = this.sim.getTrain(trainId);
      const piece = this.layout.getPiece(v.pieceId);
      const stop = piece ? kitOf(piece.type)?.stop : undefined;
      if (!train || train.derailed || !stop) {
        this.visits.delete(trainId);
        this.onStop?.("left", v.pieceId, trainId);
        continue;
      }
      if (train.speed !== 0 || !this.driven(train)) continue;
      if (++v.ticks < ticks(stop.seconds)) continue;
      v.phase = DONE;
      this.onStop?.("left", v.pieceId, trainId);
      // A service taken: the engines it's for are topped up (`TOPPED_UP`), and run through services for a while.
      if (stop.cooldown) for (const car of train.cars) if (this.suits(stop.who, car.id, car.kind)) this.served.set(car.id, this.sim.ticks);
    }
  }

  /** Did any of this train's engines that a `who` service is for take one in the last `seconds` (game time)? */
  private servedWithin(train: Train, who: KitStopWho, seconds: number): boolean {
    for (const car of train.cars) {
      if (!this.suits(who, car.id, car.kind)) continue;
      const at = this.served.get(car.id);
      if (at !== undefined && this.sim.ticks - at < ticks(seconds)) return true;
    }
    return false;
  }

  /** When this engine last took a service (sim ticks), if it has (for tests, the engine card). */
  servedAt(engineCarId: number): number | undefined {
    return this.served.get(engineCarId);
  }

  /**
   * Seconds of game time this engine stays topped up (`TOPPED_UP`), 0 if it isn't. One map lookup: cheap enough for
   * the sim's top speed each tick.
   */
  toppedUpFor(engineCarId: number): number {
    const at = this.served.get(engineCarId);
    if (at === undefined) return 0;
    const left = ticks(TOPPED_UP.seconds) - (this.sim.ticks - at);
    return left > 0 ? left * SIM_DT : 0;
  }

  /** Is this train standing at a kit's stop (for the engine card, the debug report)? */
  dwelling(trainId: number): boolean {
    return this.dwellingAt(trainId) !== -1;
  }

  /** The kit piece this train is standing at for its stop, or −1. */
  dwellingAt(trainId: number): number {
    const v = this.visits.get(trainId);
    return v?.phase === HALTED ? v.pieceId : -1;
  }

  /** Is a train standing at this kit piece's stop now? */
  haltedAt(pieceId: number): boolean {
    for (const v of this.visits.values()) if (v.phase === HALTED && v.pieceId === pieceId) return true;
    return false;
  }

  /** Forget visits of trains that no longer exist (coupled into another, removed, lifted and turned round). */
  prune(): void {
    for (const id of this.visits.keys()) if (!this.sim.getTrain(id)) this.visits.delete(id);
    for (const id of this.served.keys()) if (!this.sim.findCar(id)) this.served.delete(id);
  }

  /** Is the stop for this train? */
  private stopsFor(who: KitStopWho, train: Train): boolean {
    if (who === "any") return true;
    if (who === "passengers") return train.cars.some((c) => c.kind === "passenger");
    return train.cars.some((c) => this.suits(who, c.id, c.kind));
  }

  /** Is an engine service for `who` (steam's water and coal, a diesel's fuel) for this car? */
  private suits(who: KitStopWho, carId: number, kind: string): boolean {
    if (kind !== "engine") return false;
    if (who === "diesel") return this.sim.lookOf(carId) === "diesel";
    return who === "steam" && STEAM.has(this.sim.lookOf(carId));
  }

  /** Is any of the train's axles on this piece? */
  private on(train: Train, pieceId: number): boolean {
    for (const b of train.bogies) if (b.pieceId === pieceId) return true;
    return false;
  }

  /** Is the train's lever on (its engines driving it one way or the other)? */
  private driven(train: Train): boolean {
    return driveOf(train) !== 0;
  }
}

/** Engine looks that are steam engines (for `who: "steam"`). */
const STEAM: ReadonlySet<string> = new Set(["classic", "tank", "express", "goods"]);
