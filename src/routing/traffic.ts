import type { Layout } from "../track";
import type { Sim, Train } from "../sim";
import { Sections, type SectionsHost } from "../economy/sections";
import { Stalls, type Stuck } from "../economy/stalls";
import type { BlockWait } from "../economy/sections";
import { Router, type RouterHost } from "./router";
import type { Dispatcher, DispatcherHost, Hold } from "./dispatcher";
import { dispatcherModule, loadDispatcher } from "./dispatcher-load";
import { StepIn } from "./step-in";
import { holdsOf, type HoldTable } from "./holds";
import type { RouteView } from "./stretch";
import type { TrainIntent } from "./intent";
import type { RouteWait } from "./router";
import { bookingsOf } from "./bookings";

/**
 * What differs between the worlds that run the routing stack (the game's `Economy`, the routing harness): where
 * trains are going, their lines, and what else holds a train (review 2026-12-10 C1). Everything else is `Traffic`'s.
 */
export interface TrafficHost {
  readonly layout: Layout;
  readonly sim: Sim;
  /** The routed engines' routes, in the order they're steered (the router's `routed`). */
  readonly routes: RouterHost["routed"];
  /** A train's net drive toward its front. */
  drive(train: Train): number;
  /** Sections' own view of the lines (the rest of `SectionsHost` is wired here). */
  readonly sections: Pick<SectionsHost, "lineOf" | "live" | "target" | "stopPieces" | "skipStops" | "lap" | "sameDepot">;
  /** Where a routed engine is heading (`skip` 0), or after that (1): the router's goal and then, stalls' goal. */
  goal(engine: number, skip: number): number;
  /** Whose ways a train keeps (its line's, or its own). */
  owner(engine: number): number;
  /** A depot's tracks all full, for the router (the game's). */
  readonly fullAt?: RouterHost["fullAt"];
  /** The line an engine runs, for stalls and the dispatcher (−1: none). */
  lineOf(engine: number): number;
  /** Is it a routed train, for stalls? */
  routed(engine: number): boolean;
  /** The dispatcher's view of a train's stops. */
  readonly route: RouteView;
  /** Busy where it stands (it asks the dispatcher for nothing). */
  busy(train: Train, engine: number): boolean;
  /**
   * Other caps on a train before routing's reach (the game's depots, kits' stops and held trains): 0 holds it, and
   * routing isn't asked. None: no other cap.
   */
  extraCap?(train: Train): number;
  /** More of the dispatcher's host (the game's: what overrules it, and a points wait's train). */
  dispatcherExtras?(traffic: Traffic): Partial<DispatcherHost>;
}

/**
 * The routing stack on one sim, wired once for every world that runs it (review 2026-12-10 C1: the game and the
 * harness wired it by hand, apart, and drifted): sections, the router, stalls and the dispatcher where it's on, the
 * sim's hooks into them, and their tick.
 */
export class Traffic {
  readonly sections: Sections;
  readonly router: Router;
  readonly stalls: Stalls;
  /** The dispatcher (routing/dispatcher.ts), behind a setting, off by default: `useDispatcher`. */
  dispatcher: Dispatcher | null = null;
  /** The dispatcher only where a train is stuck (routing/step-in.ts, `useStepIn`), and the networks that are its so. */
  stepIn: StepIn | null = null;
  /** Every hold on a train, and why (routing redesign step 7, routing/holds.ts): sections', the router's and the dispatcher's rows. */
  readonly holds: HoldTable<Hold>;
  /** Time the router's tick (`routerMs`), for the harness's report. */
  timeRouter = false;
  routerMs = 0;

  constructor(private readonly host: TrafficHost) {
    const { layout, sim } = host;
    this.holds = holdsOf<Hold>(sim);
    // (The dispatcher's rows name the train each waits on so: `HoldTable.waitOn` reads them.)
    // (Rows only the dispatcher writes: its code has loaded where there's one to read.)
    this.holds.dispatchedOn = (h) => dispatcherModule()!.waitsOnOf(h);
    // (The host's other caps (cranes, depots, kit stops: 0 holds a train, and routing isn't asked), and routing's one
    // reach (routing redesign §3.5): the sim brakes it to stand short of the nearer of that and a signal's.)
    const extra = host.extraCap;
    sim.speedCap = extra ? (train) => extra.call(host, train) : null;
    sim.reach = (train) => this.reach(train);
    // (Points and crossings it has booked are its own: `crossCap` stands it short of them only for a train on them.)
    const books = bookingsOf(layout, sim);
    // (Sections' bookings: not a train the dispatcher holds, whatever sections last booked for it.)
    // (Nor a train's own way (`Sections.ownWay`, §3.10): booked so others see it, it still stands short of their claims.)
    sim.holdsAhead = (train, pieceId, path) => books.holdsAhead(train.id, pieceId, path) && !this.dispatcher?.holds(train) && !this.sections.ownWayOf(train.id);
    // (A train the router holds short of points claims nothing there: routing spec §13 step 7.)
    sim.waitsAt = (train) => this.router.waitsAt(train);
    sim.standsWithin = (train) => this.sections.standsWithin(train);
    sim.turnsNose = (train) => this.sections.turnsNose(train) || !!this.dispatcher?.q9Turns(train);
    this.sections = new Sections(layout, sim, {
      ...host.sections,
      dispatchedWay: (engine) => this.dispatcher?.grantedWay(engine)?.pieces,
      dispatchedWaitsOn: (engine) => this.dispatcher?.waitsOnFor(engine) ?? -1,
      dispatchedStood: (engine) => this.dispatcher?.stoodFor(engine) ?? -1,
      strictAside: (engine) => this.dispatches(engine),
      drive: (train) => host.drive(train),
      restsAt: (pieceId) => this.router.defaultOf(pieceId),
      keep: (engine) => this.router.ways.of(host.owner(engine)),
      mayThrow: (pieceId, engine) => this.router.mayThrow(pieceId, engine),
      routedOn: (pieceId, exit) => this.router.routedOn(pieceId, exit),
      clearOfRouted: (pieceId, exit, trainId) => this.router.clearOfRouted(pieceId, exit, trainId),
    });
    this.router = new Router({
      layout,
      sim,
      routed: host.routes,
      // (Where it's heading: at a stop, the one after, as sections have it, or a via point on the way there. Not the stop
      // it's at: leaving a stop right before points, it would ask for nothing and run over them as they lie, set for the
      // train ahead.)
      goal: (engine) => host.goal(engine, 0),
      then: (engine) => host.goal(engine, 1),
      lapRule: (engine) => this.sections.lapRule(engine),
      owner: (engine) => host.owner(engine),
      drive: (train) => host.drive(train),
      // (A train the dispatcher handed to sections (`HANDOFF`): sections' steering.)
      granted: (engine) => this.steerHint(engine),
      keepGranted: (engine) => !!this.dispatcher && !this.dispatcher.released(engine) && dispatcherModule()!.ROUTE_KEEP.on,
      awaitingGrant: (engine) => (this.dispatcher && !this.dispatcher.released(engine) ? this.dispatcher.awaiting(engine) : this.sections.awaitingGrant(engine)),
      noWayOn: (engine) => !!this.dispatcher && !this.dispatcher.released(engine) && this.dispatcher.noWayOn(engine),
      grantedWay: (engine) => (this.dispatcher && dispatcherModule()!.OWNER.on ? this.dispatcher.grantedWay(engine) : null),
      soon: this.sections.steerSoon,
      // (None held by it (`HAND_NET`: a network sections run): hand-run trains go as with it off.)
      routedInto: () => (this.dispatcher && this.holds.dispatched.size > 0 ? this.dispatcher.routedPieces() : null),
      waitsOn: (train) => this.waitOn(train),
      bookedWay: (engine) => this.sections.steerHint(engine),
      ...(host.fullAt ? { fullAt: host.fullAt } : {}),
    });
    // (Path signals read the router's locks: signals spec §3.1.)
    const router = this.router;
    sim.pathLocks = { locks: (t, points, choice) => router.pathLocks(t, points, choice), way: (t, id, entry) => router.pathWay(t, id, entry), version: () => router.locksVersion };
    // (And sections' leave: a signal shows clear for a line's train only once its move past it is granted (§R 4.4).)
    sim.signalOwner = this.sections.signalOwner();
    this.stalls = new Stalls(sim, this.sections, {
      lineOf: (engine) => host.lineOf(engine),
      intentOf: (engine) => this.intentOf(engine),
    });
  }

  /**
   * Where a train's hold ends, as how far (mm) ahead of its nose (routing redesign §3.5, the one cap; Infinity: no end
   * in sight): sections' (the dispatcher's for a train it holds; trains it doesn't hold, hand-run or parked, keep
   * sections': it never grants them anything), and the router's (short of points it waits for, §3.3). The sim makes it
   * the cap with a signal's (`Sim.signalReach`, `reachCap`); the host's other caps come first (`extraCap`).
   */
  reach(train: Train): number {
    const held = this.dispatcher?.holds(train) ? this.dispatcher.reach(train) : this.sections.reach(train);
    return Math.min(held, this.router.reach(train));
  }

  /** A train's intent (routing/intent.ts): who runs it, where it's going, why it waits. A view: fields read when asked. */
  intentOf(engine: number): TrainIntent {
    return new Intent(this, this.host, engine);
  }

  /** Is the dispatcher on where this engine's train is (sections hold no routed train there then)? */
  dispatches(engine: number): boolean {
    return this.dispatcher !== null && !this.stepIn?.leaves(engine);
  }

  /**
   * The train (its id) a train stands behind, by the sim's word (`Sim.heldBy`: short of a crossing or switch another is
   * on, close behind it, nose to nose) or, for a lineless train, short of a line's (the hold table's `clear`); null: none.
   */
  behindOf(trainId: number): number | null {
    return this.holds.behind(this.host.sim, trainId);
  }

  /** The train (its id) a train waits on: the hold table's one answer (`HoldTable.waitOn`, routing redesign step 8). */
  waitOn(train: Train): number | null {
    const d = this.dispatcher;
    return this.holds.waitOn(this.host.sim, train, (t) => !!d && d.holds(t), this.sections.enabled);
  }

  /** Where a routed train is steered: the dispatcher's grant for a train it holds, else sections'. */
  steerHint(engine: number): { follow: (pieceId: number, path: number) => boolean; aim: number } | undefined {
    return this.dispatcher && !this.dispatcher.released(engine) ? this.dispatcher.steerHint(engine) : this.sections.steerHint(engine);
  }

  /**
   * The dispatcher (dispatcher spec §8 step 2) on or off. On, it grants track to routed trains in place of sections'
   * holds, steering hints and signal gate; off, as before. On so, on every network from the start: the bars, the tests
   * and the scripts. The game's switch is `useStepIn`.
   */
  useDispatcher(on: boolean): void {
    // (Always on, where it had some networks: those left to sections taken too, at its next look.)
    this.stepIn = null;
    this.wantAll = on;
    if (!on || dispatcherModule()) return this.setDispatcher(on);
    // (Its code isn't here yet (dispatcher-load.ts; tests have it from their setup): on once it is, if that's still asked.)
    loadDispatcher().then(
      () => {
        if (this.wantAll && !this.stepIn) this.setDispatcher(true);
      },
      (e: unknown) => console.warn("Woodrail: the train dispatcher couldn't be loaded", e),
    );
  }

  /** `useDispatcher`'s last word: what a load that ends later turns on. */
  private wantAll = false;

  /** The dispatcher on only where a train is stuck, network by network (routing/step-in.ts); off: as `useDispatcher`. */
  useStepIn(on: boolean): void {
    this.wantAll = false;
    if (on === !!this.stepIn) return;
    this.setDispatcher(false);
    this.stepIn = on ? new StepIn(this.host.layout, this.host.sim) : null;
    // (Its code fetched now, ahead of the first stuck train: `tick` takes a network only once it's here.)
    if (on) void loadDispatcher().catch(() => {});
  }

  private setDispatcher(on: boolean): void {
    if (on === !!this.dispatcher) return;
    const { host } = this;
    const sim = host.sim;
    if (on) {
      const { Dispatcher, OWNER } = dispatcherModule()!;
      const d = new Dispatcher({
        layout: host.layout,
        sim,
        route: host.route,
        busy: (train, engine) => host.busy(train, engine),
        drive: (train) => host.drive(train),
        keep: (engine) => this.router.ways.of(host.owner(engine)),
        handBooked: () => this.sections.handBooked(),
        handWaits: () => this.sections.handWaits(),
        // (A grant steers it at once, as a sections grant does: the router sets the points ahead.)
        granted: (engine) => this.sections.steerSoon.add(engine),
        lineOf: (engine) => host.lineOf(engine),
        ...(this.stepIn ? { leaves: (engine: number) => !!this.stepIn?.leaves(engine) } : {}),
        swapping: (engine) => this.sections.swapping(engine),
        couldSwap: (engine) => this.sections.couldSwap(engine),
        couldStepAside: (engine) => this.sections.couldStepAside(engine),
        sectionsMayPass: (ref, id) => this.sections.mayPass(ref, id),
        sectionsPassVersion: () => this.sections.passVersion(),
        sectionsCallOn: (ref, id) => this.sections.callOnAt(ref, id),
        asideNow: (engine) => this.sections.asideNow(engine),
        swapFailed: (engine) => this.sections.swapFailed(engine),
        ...host.dispatcherExtras?.(this),
      });
      this.dispatcher = d;
      // (The signals are its holds (routing redesign §3.6, §4.4): its leave past them, and what they show at rest. Who
      // goes on past is its holds' and the blocks' (the dispatcher's block rule, `buildTrain`): the owner deciding that
      // alone (`OWNER` off) ran trains deep into single track, 22-30 jams against 0-3 on three maps.)
      sim.signalOwner = d.signalOwner(OWNER.on);
    } else {
      this.dispatcher?.dispose();
      this.dispatcher = null;
      sim.signalOwner = this.sections.signalOwner();
    }
  }

  /** One tick, after the sim's and the routes': the points ahead of routed trains, the dispatcher's grants, stalls. */
  tick(): void {
    if (this.timeRouter) {
      const t0 = performance.now();
      this.router.tick();
      this.routerMs += performance.now() - t0;
    } else this.router.tick();
    // (The dispatcher, where it's on: grants on events.)
    if (this.stepIn?.giveBack() && !this.stepIn.any) this.setDispatcher(false);
    this.dispatcher?.tick();
    // Trains stuck for good, for their cards (every CHECK_TICKS, with two trains or more).
    this.stalls.tick();
    // (One stuck: its network is the dispatcher's from the next tick.)
    // (Not before its code is here: asked for again then (a fetch that failed while offline), and taken at a later tick.)
    if (this.stepIn && this.stalls.count > 0 && !dispatcherModule()) void loadDispatcher().catch(() => {});
    else if (this.stepIn && this.stalls.count > 0 && this.stepIn.take(this.stalls.engines())) {
      this.setDispatcher(true);
      this.stalls.handed();
    }
  }
}

/** `Traffic.intentOf`'s view: each field asked of its source when read (`TrainIntent`). */
class Intent implements TrainIntent {
  constructor(
    private readonly traffic: Traffic,
    private readonly host: TrafficHost,
    readonly engine: number,
  ) {}

  get controller(): TrainIntent["controller"] {
    const d = this.traffic.dispatcher;
    const t = d ? this.host.sim.findCar(this.engine)?.train : undefined;
    if (t && d!.holds(t)) return "dispatcher";
    return this.host.routed(this.engine) ? "sections" : "hand";
  }

  get aim(): number {
    return this.host.goal(this.engine, 0);
  }

  get stuck(): Stuck | null {
    return this.traffic.stalls.stuckOf(this.engine);
  }

  // (The waits, from the hold table (routing/holds.ts): the dispatcher's, the router's and sections' rows.)
  get held(): { by: number; single: boolean } | null {
    const h = this.traffic.dispatcher ? this.traffic.holds.dispatched.get(this.engine) : undefined;
    const by = h ? dispatcherModule()!.waitsOnOf(h) : -1;
    return by >= 0 ? { by, single: dispatcherModule()!.singleWaitOf(h!) === by } : null;
  }

  get noWay(): boolean {
    const h = this.traffic.dispatcher ? this.traffic.holds.dispatched.get(this.engine) : undefined;
    return !!h && dispatcherModule()!.noWayOf(h);
  }

  get points(): RouteWait | null {
    return this.traffic.holds.points.get(this.engine)?.wait ?? null;
  }

  get block(): BlockWait | null {
    const w = this.traffic.sections.enabled ? (this.traffic.holds.block.get(this.engine) ?? null) : null;
    // (Let in since it was held: no longer held for room, though it hasn't asked again yet.)
    return w?.kind === "room" && this.traffic.sections.admittedNow(this.engine) ? null : w;
  }

  get aside(): number {
    // (Sections' word, left as it was when the dispatcher took the train: only while it's theirs, or handed back to them.)
    const d = this.traffic.dispatcher;
    if (d && !d.released(this.engine)) return -1;
    return this.traffic.sections.lettingBy(this.engine);
  }

  get waitsOn(): number | null {
    const t = this.host.sim.findCar(this.engine)?.train;
    return t ? this.traffic.waitOn(t) : null;
  }
}
