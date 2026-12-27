/**
 * Plan ahead (a trial, behind the train dispatcher's switch: docs/superpowers/specs/2026-12-22-plan-ahead-small-railways.md):
 * a small network's trains run from a plan in which every one of them keeps delivering for good (`plan-graph.ts`), made
 * before anything stalls, and timed so they lose the least to one another (`plan-timed.ts`). Where there's none, the
 * dispatcher runs the network as before.
 *
 * - **A network** is the track joined to a train; it's taken whole or not at all: 2 to `PLAN_TRAINS` trains, each routed
 *   with its lever on, no lifts, decks, via points or old signal pieces on it (the dispatcher's then).
 * - **The plan is a list of moves in order.** A move is granted once no train is on its track or granted it, and no move
 *   of another train earlier in the list, not granted yet, needs any of it: so moves that share no track go together,
 *   and a late train holds up only those that must come after it.
 * - **It rolls:** planned `HORIZON_S` ahead, again when half of it is used up or a train is late; what's granted stands,
 *   the rest of the list is dropped. Every prefix of a plan leaves the trains in a state they can all deliver from, so
 *   any time is a good time to plan again.
 * - **Signals** are obeyed, not only read: past one into a plain block a move is granted once no other train is in the
 *   block or granted into it, and none is granted into it till the train is past (`grant`). One held at red isn't in any
 *   plan; held, let go, turned, put down or taken up, the network is planned again (`signalsOf`).
 * - **One owner:** a grant is written as the dispatcher's own hold (`Hold`), so steering, points, cards and stall
 *   detection read it as they do any other; the dispatcher's search and rules never see these trains.
 */
import type { Layout } from "../track";
import { SIM_HZ, STAND_SHORT, stopDistance, type Sim, type Train } from "../sim";
import { connectorRef, getPieceDef, pathLength, pieceOfRef } from "../track";
import { ENGINE_SPEED, TURNBACK_TICKS } from "../sim/sim";
import { trainLength } from "../sim/train-cars";
import { next, waysFrom } from "./graph";
import { atEnd, elemsOf, type Elem } from "./oracle";
import { comesTo, planGraph, stopAfter, type PlaceMove, type PlanAheadTrain, type PlanGraph } from "./plan-graph";
import { idealTimes, timedPlan, type IdealTimes, type PlanStart, type PlanTimes, type TimedPlan } from "./plan-timed";
import { plainBlock, type DTrain, type RouteView } from "./stretch";
import type { Hold } from "./dispatcher";

const ENV = (globalThis as { process?: { env: Record<string, string | undefined> } }).process?.env ?? {};
/** Small networks run from a plan (`PLAN_AHEAD=0`: the dispatcher as before, to measure). */
export const PLAN_AHEAD = { on: ENV.PLAN_AHEAD !== "0" };
/** The most trains on a network it takes. */
export const PLAN_TRAINS = Number(ENV.PLAN_TRAINS ?? 4);
/** …and on one with a hand-run train (`PlanAhead.hand`). */
const HAND_TRAINS = 3;
/** The most pieces of track on one. */
const PLAN_PIECES = 400;
/** The most states its graph has (`planGraph`). */
const PLAN_STATES = 24_000;
/** How far ahead (s) a plan is timed, and with how much of it left the next is made. */
const HORIZON_S = 60;
const AGAIN_S = 30;
/** A move not granted this long (s) after the plan had it is late: planned again, at most every `LATE_EVERY_S`. */
const LATE_S = 3;
const LATE_EVERY_S = 5;
/** A train standing this long (s) short of its grant ends the plan. */
const SHORT_S = 10;
/** …and none of a network's trains moving or busy this long (s). */
const IDLE_S = 20;
/** While the next plan is made (a second or two, a slice a tick), the moves due within this (s) stand and go on. */
const FIXED_S = 4;
/** The timed search's weights (`TimedOptions`), set on the failing cases, the spare-end cases and the simple maps. */
const TIMED = { horizon: HORIZON_S, beam: 60, fair: 1, clear: 0.5, long: 0.05, due: 1 };
/** Slices a tick: of states of the graph's search (each `GRAPH_SLICE`), and nodes of the timed one's. */
const GRAPH_SLICE = 48;
const TIMED_SLICE = 32;
/** How often (ticks) the networks are looked at for a change nothing tells of (a route, pinned points). */
const CHECK = SIM_HZ;
/** Granted on this far (mm) before it would brake for the end of what it has. */
const ASK_LOOK = 200;
/** A hold that ends in a turn runs on this far (mm) past the line's end (dispatcher.ts's `TO_END`). */
const TO_END = 1000;
/** A train's last axle this near (mm) the line's end behind it, it stands at the end: the sim turns another close behind it. */
const END_NEAR = 90;
/** How far (mm) in from a train's end its last axle is, at most. */
const AXLE_IN = 20;
/** Room to spare (mm) for a train coming up behind one at its stop at a line's end. */
const EARLY_ROOM = 8;
/** A train running to the end of its line is reckoned to have turned there this much later (s): it brakes for the buffer. */
const TURN_SLACK_S = 1;
/** After a plan dropped, how long (ticks) before it's taken up again with nothing changed. */
const RETRY = 10 * SIM_HZ;
/** A graph found but the trains not to be found in it this long (ticks): searched afresh. */
const TAKE_MAX = 20 * SIM_HZ;
/**
 * With signals laid, its trains are granted nothing new for this long (ticks) while its first search is under way: the
 * dispatcher's first grants tied them up before the plan was there (fuzz seed 186 with signals: knotted 1 s in).
 */
const WAIT_MAX = 4 * SIM_HZ;
/**
 * …only where all its trains have just been set going (within this, ticks), as when a map's loaded. Not each time the
 * track changes, nor when a train's taken off or put on among others running: held then, those running lost more to it
 * than the plan won back (the reference maps, a jammed train put away for a minute).
 */
const WAIT_NEW = SIM_HZ;
/** …after a search that found none from where they stood: doubled each time, to `NONE_MAX`. */
const NONE = 60 * SIM_HZ;
const NONE_MAX = 960 * SIM_HZ;

export interface PlanAheadHost {
  readonly layout: Layout;
  readonly sim: Sim;
  route: RouteView;
  /** All the tracks (pieces, in order) of the depot whose track `piece` is, on this engine's railway. */
  tracks?(engine: number, piece: number): readonly number[];
  busy(train: Train, engine: number): boolean;
  drive(train: Train): number;
  /** The dispatcher's hold rows (it writes its trains' here). */
  readonly holds: Map<number, Hold>;
  setHold(h: Hold, end: number, path: number[]): void;
  /** How far (mm) the train's nose is from its hold's end. */
  gapTo(train: Train, h: Hold): number;
  granted(engine: number): void;
  /** The train (its engine) the router's points wait for this one names, or −1 (none). */
  pointsWaitBy?(engine: number): number;
  /** A hold's train has another id now (it turned): the signals, which ask by it, are to be worked out again. */
  renamed(): void;
  /** Handed to sections by the dispatcher (its `released`)? */
  released(engine: number): boolean;
  /** On a network left to sections (`DispatcherHost.leaves`): no plan is looked for there. */
  leaves?(engine: number): boolean;
}

/** One train on a planned network. */
interface Run {
  key: number;
  length: number;
  /** The track it's granted: from under its tail to where its grant ends. */
  lane: Elem[];
  /** Its front's index in `lane`. */
  at: number;
  /** Its place once it's run what it's granted. */
  place: number;
  /** Its grant ends in a turn (`place` is after it), given at this tick (−1: no turn). */
  turning: number;
  /** Turned, and not granted on since: it stays right where it turned (at the line's end, for one to turn behind). */
  still: boolean;
  /** …close up behind another train; `part`: the piece they may share (`PlaceMove.part`). */
  behind: boolean;
  part: number;
  /** The stop it's at (−1: none), and how long (s) it has been worked there. */
  atStop: number;
  stood: number;
  /** How long (s) it has stood waiting for its next grant; and short of the end of what it's granted (held by the sim's or the router's own guard). */
  stands: number;
  short: number;
  /** When it was last at a stop (tick). */
  served: number;
}

interface Planned {
  k: number;
  m: PlaceMove;
  /** When the plan has it start (s, sim time). */
  start: number;
  end: number;
  /** It stands whatever is planned now (`FIXED_S`). */
  fixed: boolean;
}

interface Network {
  sig: string;
  engines: number[];
  search: Generator<void, PlanGraph | null> | null;
  graph: PlanGraph | null;
  ideal: IdealTimes | null;
  /** The stands (whole s) `ideal` was worked out with. */
  idealOf: string;
  times: PlanTimes | null;
  /** Running from the plan (the graph found, and its trains found in it). */
  on: boolean;
  runs: Run[];
  list: Planned[];
  /** The plan being made, and when it's from (s). */
  making: Generator<void, TimedPlan | null> | null;
  from: number;
  planned: number;
  until: number;
  /** Not tried again before this tick with nothing changed. */
  retry: number;
  none: number;
  /** With signals on it: since when its trains wait for its first search (tick; −1: they don't, or that one's done with). */
  first: number;
  /** Its graph found and its trains not yet in it, since (tick; −1: not so). */
  since: number;
  dwell: number[][];
  /** Per train, per stop at a line's end: how far (mm) its tail was from the end as it stood there, not turned yet (`early`). */
  tails: number[][];
  /** How long (s) none of its trains has moved. */
  idle: number;
  /**
   * Its trains stand where no plan can move them ("": not so): where they stand (`fronts`). It's the dispatcher's, its
   * tools for a jam and its cards with it, till one of them has come to another piece. Taken up again and again, a jam was never said
   * nor cleared (own-03, loaded with the trains running).
   */
  knot: string;
}

const now = () => performance.now();

/** The train a piece is another's by (`of`: piece → train), or −1: none, or `k`'s own. */
function other(of: ReadonlyMap<number, number>, p: number, k: number): number {
  const o = of.get(p);
  return o === undefined || o === k ? -1 : o;
}

export class PlanAhead {
  private readonly nets = new Map<number, Network>();
  /** The trains it runs. */
  readonly has = new Set<number>();
  /**
   * The trains (engines) on small networks with a hand-run train among routed ones: no plan can have one, and sections,
   * which book the hand-run train's way too, run them better than the dispatcher does (`Dispatcher.handNets`).
   */
  hand: ReadonlySet<number> = new Set();
  /** Counted, for reports. */
  readonly stats = { taken: 0, plans: 0, graphMs: 0, graphMax: 0, graphStates: 0, planMs: 0, planMax: 0, grants: 0, dropped: new Map<string, number>(), none: 0, seconds: 0 };

  constructor(private readonly host: PlanAheadHost) {}

  /** Every tick: a slice of whatever is being worked out. Every look (`look`: ticks since the last), the trains too. */
  tick(look: number): boolean {
    let changed = false;
    if (look > 0) {
      const { layout, sim } = this.host;
      const count = sim.trainCount;
      if (layout.revision !== this.seenRev || layout.signalsVersion !== this.seenSignals || count !== this.seenTrains || sim.ticks >= this.check) {
        this.seenRev = layout.revision;
        this.seenSignals = layout.signalsVersion;
        this.seenTrains = count;
        this.check = sim.ticks + CHECK;
        changed = this.refresh();
      }
    }
    for (const n of this.nets.values()) {
      const was = n.on;
      if (!n.on) this.take(n, look);
      else {
        if (look > 0) {
          this.stats.seconds += look / SIM_HZ;
          this.run(n, look);
        }
        if (n.on && n.making) this.make(n);
      }
      if (n.on !== was) changed = true;
    }
    return changed;
  }
  private seenRev = -1;
  private seenSignals = -1;
  private seenTrains = -1;
  private check = 0;

  /** The networks as they are now: those changed let go of, new ones looked at. */
  private refresh(): boolean {
    this.hand = this.handRun();
    const nets = this.networks();
    let changed = false;
    for (const [id, n] of this.nets)
      if (nets.get(id)?.sig !== n.sig) {
        if (n.on) changed = true;
        this.forget(id, n, "changed");
      }
    for (const [id, w] of nets)
      if (!this.nets.has(id)) this.nets.set(id, { sig: w.sig, engines: w.engines, search: null, graph: null, ideal: null, idealOf: "", times: null, on: false, runs: [], list: [], making: null, from: 0, planned: -Infinity, until: 0, retry: 0, none: NONE, first: this.firstOf(w.engines), since: -1, dwell: w.engines.map(() => []), tails: w.engines.map(() => []), idle: 0, knot: "" });
    return changed;
  }

  /** When a network with signals on it begins to wait for its plan (now), or −1: a train of it was running already. */
  private firstOf(engines: readonly number[]): number {
    const { ticks } = this.host.sim;
    return engines.every((e) => ticks - (this.seen.get(e) ?? ticks) <= WAIT_NEW) ? ticks : -1;
  }
  /** When each routed train was first seen with its lever on (tick). */
  private readonly seen = new Map<number, number>();

  /** The small networks it could take: by their lowest piece, their trains and what a plan depends on. */
  private networks(): Map<number, { sig: string; engines: number[]; signals: boolean }> {
    const { layout, sim } = this.host;
    const out = new Map<number, { e: number; sig: string }[] | null>();
    for (const t of sim.trains()) {
      const engine = t.cars.find((c) => c.kind === "engine");
      if (engine && this.host.leaves?.(engine.id)) continue;
      const r = engine && engine.lever !== 0 && !t.derailed ? this.host.route(engine.id) : null;
      if (r && !this.seen.has(engine!.id)) this.seen.set(engine!.id, sim.ticks);
      const id = this.networkOf(t.bogies[0].pieceId);
      if (id < 0) continue;
      const have = out.get(id);
      if (have === null) continue;
      const stops = r ? this.stopsOf(engine!.id, r.stops) : [];
      if (!r || r.stops.length === 0 || (r.vias && r.vias.some((v) => v && v.length > 0)) || !stops.every((ps) => ps.every((p) => this.networkOf(p) === id))) {
        out.set(id, null);
        continue;
      }
      const row = { e: engine!.id, sig: `${engine!.id}:${stops.map((ps) => ps.join("/")).join(",")}:${trainLength(t)};` };
      if (have) have.push(row);
      else out.set(id, [row]);
    }
    const kept = new Map<number, { sig: string; engines: number[]; signals: boolean }>();
    for (const [id, w] of out) {
      if (!w || w.length < 2 || w.length > PLAN_TRAINS) continue;
      // (By engine: the sim's own order changes as a train turns.)
      w.sort((a, b) => a.e - b.e);
      const signals = this.signalsOf(id);
      kept.set(id, { signals: signals !== "", sig: `${layout.revision}.${signals}.${this.pinsOf(id)};${w.map((x) => x.sig).join("")}`, engines: w.map((x) => x.e) });
    }
    return kept;
  }

  /** The trains of each network of 2 to `PLAN_TRAINS`, one at least routed and one hand-run, all with their levers on. */
  private handRun(): Set<number> {
    const by = new Map<number, { all: number[]; routed: number; off: boolean }>();
    for (const t of this.host.sim.trains()) {
      const id = this.networkOf(t.bogies[0].pieceId);
      if (id < 0) continue;
      let w = by.get(id);
      if (!w) by.set(id, (w = { all: [], routed: 0, off: false }));
      const engine = t.cars.find((c) => c.kind === "engine");
      if (!engine || engine.lever === 0 || t.derailed) w.off = true;
      else {
        w.all.push(engine.id);
        if (this.host.route(engine.id)) w.routed++;
      }
    }
    const out = new Set<number>();
    for (const w of by.values()) if (!w.off && w.all.length <= HAND_TRAINS && w.routed > 0 && w.routed < w.all.length) for (const e of w.all) out.add(e);
    return out;
  }

  /** The pinned points on a network (a plan doesn't throw them), as a key. */
  private pinsOf(id: number): string {
    let out = "";
    for (const p of this.points.get(id) ?? []) if (this.host.layout.isPinned(p)) out += `${p}/${this.host.layout.switchState(p)},`;
    return out;
  }
  private readonly points = new Map<number, number[]>();

  /** The signals on a network, which way each faces and how it's set, as a key. */
  private signalsOf(id: number): string {
    const { layout } = this.host;
    if (layout.signalCount === 0) return "";
    let out = "";
    for (const s of layout.signals()) if (this.networkOf(pieceOfRef(s.at)) === id) out += `${s.at}${s.mode[0]},`;
    return out;
  }

  /** A route's stops, each the pieces that count as it (`PlanAheadHost.tracks`), one array a stop. */
  private stopsOf(engine: number, stops: readonly number[]): readonly (readonly number[])[] {
    const by = new Map<string, readonly number[]>();
    return stops.map((p) => {
      const ps = this.host.tracks?.(engine, p) ?? [p];
      const kk = ps.join();
      const have = by.get(kk);
      if (have) return have;
      by.set(kk, ps);
      return ps;
    });
  }

  /** The network a piece is on (its lowest piece), −1: too big, or with something a plan can't have on it. */
  private networkOf(p: number): number {
    const { layout } = this.host;
    const rev = layout.revision;
    if (rev !== this.compRev) {
      this.comp.clear();
      this.points.clear();
      this.compRev = rev;
    }
    const hit = this.comp.get(p);
    if (hit !== undefined) return hit;
    const seen = new Set<number>([p]);
    const todo = [p];
    let ok = true;
    let low = p;
    const points: number[] = [];
    while (todo.length > 0 && ok) {
      const q = todo.pop()!;
      const piece = layout.getPiece(q);
      if (!piece) continue;
      if (q < low) low = q;
      const def = getPieceDef(piece.type, piece.flipped);
      // (An old signal piece stops trains short of its end, where no place is.)
      if (def.gated || def.signal) ok = false;
      if (def.paths.length > 1) points.push(q);
      for (let c = 0; c < def.connectors.length; c++) {
        const nx = next(layout, q, c);
        if (nx && !seen.has(nx.pieceId)) (seen.add(nx.pieceId), todo.push(nx.pieceId));
      }
      if (seen.size > PLAN_PIECES) ok = false;
    }
    for (const q of seen) this.comp.set(q, ok ? low : -1);
    if (ok) this.points.set(low, points);
    return ok ? low : -1;
  }
  private readonly comp = new Map<number, number>();
  private compRev = -1;

  private forget(id: number, n: Network, why: string): void {
    if (n.on) this.stats.dropped.set(why, (this.stats.dropped.get(why) ?? 0) + 1);
    for (const e of n.engines) this.has.delete(e);
    this.nets.delete(id);
  }

  /** Not run from its plan any more (a train where the plan can't have it, no plan on): the dispatcher's, for a while. */
  private drop(n: Network, why: string): void {
    this.stats.dropped.set(why, (this.stats.dropped.get(why) ?? 0) + 1);
    for (const e of n.engines) this.has.delete(e);
    n.on = false;
    n.list = [];
    n.making = null;
    n.retry = this.host.sim.ticks + RETRY;
  }

  /** Is a plan being worked out for this train's network, or one found and about to be taken up? */
  awaited(engine: number): boolean {
    for (const n of this.nets.values()) if (!n.on && !n.knot && (n.search || n.graph) && n.engines.includes(engine)) return true;
    return false;
  }

  /** Granted nothing by the dispatcher just now, its network's first plan being about to be there (`WAIT_MAX`)? */
  waits(engine: number): boolean {
    for (const n of this.nets.values()) if (n.first >= 0 && !n.on && !n.knot && (n.search || n.graph) && this.host.sim.ticks - n.first < WAIT_MAX && n.engines.includes(engine)) return true;
    return false;
  }

  /** Where a network's trains are, by the pieces their fronts are on, and what they're bound for. */
  private fronts(n: Network): string {
    const { sim } = this.host;
    return n.engines
      .map((e) => {
        const t = sim.findCar(e)?.train;
        return `${e}:${t ? this.frontOf(t) : -1}:${this.host.route(e)?.next}`;
      })
      .join();
  }

  /** Search for a network's plan, and take it over once there is one. */
  private take(n: Network, look: number): void {
    const { sim, layout } = this.host;
    if (n.knot) {
      if (look === 0 || this.fronts(n) === n.knot) return;
      n.knot = "";
      n.since = -1;
    }
    if (sim.ticks < n.retry) return;
    if (!n.graph) {
      if (!n.search) {
        // (At a look, just after its trains were counted: between looks one may have been lifted off.)
        if (look === 0) return;
        const trains: PlanAheadTrain[] = [];
        for (const e of n.engines) {
          const t = sim.findCar(e)?.train;
          const r = this.host.route(e);
          const lane = t && r ? this.laneOf(e, t) : null;
          if (!t || !r || !lane) return;
          trains.push({ key: e, elems: lane, length: this.needs(t), stops: this.stopsOf(e, r.stops), next: 0 });
          const row = trains[trains.length - 1];
          row.next = this.boundFor(e, row.stops, lane, this.frontIn(lane, t));
        }
        n.times = { speed: ENGINE_SPEED, turn: TURNBACK_TICKS / SIM_HZ, dwell: (k, i) => n.dwell[k][i] ?? 3, early: (k, m) => this.early(n, k, m) };
        n.search = planGraph(layout, trains, PLAN_STATES, n.times, GRAPH_SLICE);
      }
      const t0 = now();
      const r = n.search.next();
      const ms = now() - t0;
      this.stats.graphMs += ms;
      this.stats.graphMax = Math.max(this.stats.graphMax, ms);
      if (!r.done) return;
      n.search = null;
      n.graph = r.value;
      if (!n.graph) {
        this.stats.none++;
        n.first = -1;
        n.retry = sim.ticks + n.none;
        n.none = Math.min(NONE_MAX, n.none * 2);
        return;
      }
      this.stats.graphStates = Math.max(this.stats.graphStates, n.graph.states);
      return;
    }
    if (look === 0) return;
    if (n.engines.some((e) => this.host.released(e))) return;
    // (Not found in it for a while (standing where it has no place, or none to go on from): looked for afresh.)
    if (n.since < 0) n.since = sim.ticks;
    else if (sim.ticks - n.since > TAKE_MAX) {
      n.graph = null;
      n.ideal = null;
      n.since = -1;
      return;
    }
    // (Each train where its hold as it is now ends: its place in the graph.)
    const g = n.graph;
    const runs: Run[] = [];
    for (let k = 0; k < n.engines.length; k++) {
      const e = n.engines[k];
      const t = sim.findCar(e)?.train;
      const lane = t ? this.laneOf(e, t) : null;
      if (!t || !lane || t.turnback >= 0) return;
      const at = this.frontIn(lane, t);
      if (at < 0) return;
      const es = this.trim(lane, g.trains[k].length);
      const next = this.boundFor(e, g.trains[k].stops, lane, at);
      const last = es[es.length - 1];
      let place: number;
      let turning = -1;
      let still = false;
      if (atEnd(layout, last)) {
        // (Granted to the end of the line: it turns there, whatever is decided now.)
        place = g.placeOf(k, [...es].reverse().map((x) => ({ p: x.p, en: x.ex, ex: x.en })), next, last.p);
        turning = sim.ticks;
      } else {
        place = g.placeOf(k, es, next);
        // (Turned at the end of the line, and standing there yet.)
        const tail = { p: es[0].p, en: es[0].ex, ex: es[0].en };
        if (t.speed === 0 && atEnd(layout, tail) && this.fromEnd(t, tail.p) <= END_NEAR) {
          const at2 = g.placeOf(k, es, next, tail.p);
          if (at2 >= 0) {
            place = at2;
            still = true;
          }
        }
      }
      if (place < 0) return;
      runs.push({ key: e, length: g.trains[k].length, lane, at, place, turning, still, behind: false, part: -1, atStop: -1, stood: 0, stands: 0, short: 0, served: sim.ticks });
    }
    if (g.safe(g.code(runs.map((r) => r.place))) < 0) return;
    n.runs = runs;
    n.since = -1;
    n.first = -1;
    n.on = true;
    n.planned = -Infinity;
    n.idle = 0;
    for (const r of runs) {
      this.has.add(r.key);
      this.write(r);
    }
    this.stats.taken++;
  }

  /** The stop (its index) a train is bound for once it's run its lane, from its front (at `at`) on. */
  private boundFor(engine: number, stops: readonly (readonly number[])[], lane: readonly Elem[], at: number): number {
    const route = this.host.route(engine)!;
    let i = route.next % stops.length;
    if (route.at) i = stopAfter(stops, i);
    for (let q = at + 1; q < lane.length; q++) if (stops[i].includes(lane[q].p)) i = stopAfter(stops, i);
    return i;
  }

  /**
   * Where a train's front is in its lane (−1: not there): the last such piece. (On a ring shorter than the track looked
   * at behind it, its front's piece comes a lap back too: taken for that one, it held the whole ring.)
   */
  private frontIn(lane: readonly Elem[], t: Train): number {
    const f = this.frontOf(t);
    for (let i = lane.length - 1; i >= 0; i--) if (lane[i].p * 8 + lane[i].en === f) return i;
    return -1;
  }

  /** The piece a train's front is on and the end it came onto it by (piece × 8 + end). */
  private frontOf(t: Train): number {
    const ahead = this.host.drive(t) >= 0;
    const b = ahead ? t.bogies[0] : t.bogies[t.bogies.length - 1];
    const piece = this.host.layout.getPiece(b.pieceId);
    if (!piece) return -1;
    const path = getPieceDef(piece.type, piece.flipped).paths[b.pathIndex];
    return b.pieceId * 8 + (b.reversed === ahead ? (path.to ?? -1) : path.from);
  }

  /** The pieces of `lane` a train `length` long is on with its front at the lane's end. */
  private trim(lane: readonly Elem[], length: number): Elem[] {
    let sum = 0;
    let i = lane.length;
    while (i > 0 && sum < length) sum += this.lenOf(lane[--i]);
    return lane.slice(i);
  }

  private lenOf(e: Elem): number {
    const piece = this.host.layout.getPiece(e.p)!;
    const def = getPieceDef(piece.type, piece.flipped);
    const path = def.paths.find((q) => (q.from === e.en && q.to === e.ex) || (q.from === e.ex && q.to === e.en)) ?? def.paths[0];
    return pathLength(path.geom);
  }

  /**
   * The track from under a train's tail to its hold's end as it is now; null: off its hold's way. Never on a buffer: a
   * train just turned at one, its tail over it still, has the pieces ahead it's as long as (as its place there).
   */
  private laneOf(engine: number, t: Train): Elem[] | null {
    const { layout } = this.host;
    const lane = this.heldLane(engine, t);
    if (!lane) return null;
    while (lane.length > 1 && layout.getPiece(lane[lane.length - 1].p)?.type.startsWith("buffer")) lane.pop();
    if (!atEnd(layout, { p: lane[0].p, en: lane[0].ex, ex: lane[0].en })) return lane;
    let sum = 0;
    for (const e of lane) sum += this.lenOf(e);
    while (sum < this.needs(t)) {
      const f = lane[lane.length - 1];
      const nx = next(layout, f.p, f.ex);
      const w = nx ? waysFrom(layout, nx.pieceId, nx.entry)[0] : undefined;
      if (!nx || !w || w.exit < 0) break;
      lane.push({ p: nx.pieceId, en: nx.entry, ex: w.exit });
      sum += this.lenOf(lane[lane.length - 1]);
    }
    return lane;
  }

  /** The track a train needs clear: held, it stands `STAND_SHORT` short of a joint, its tail that much further back. */
  private needs(t: Train): number {
    return trainLength(t) + STAND_SHORT + 1;
  }

  private heldLane(engine: number, t: Train): Elem[] | null {
    const { layout } = this.host;
    const lane = elemsOf(layout, t, 16);
    if (lane.length === 0) return null;
    const h = this.host.holds.get(engine);
    if (!h || h.end === h.t.at) return lane;
    let on = false;
    for (const node of h.path) {
      const ps = h.t.pos[node];
      const fp = ps[ps.length - 1];
      const f = lane[lane.length - 1];
      if (!on) {
        on = fp === f.p;
        continue;
      }
      if (fp === f.p) continue;
      // (On from its front piece to the next on the granted way.)
      let ex = f.ex;
      if (next(layout, f.p, ex)?.pieceId !== fp) ex = waysFrom(layout, f.p, f.en, () => false).find((w) => next(layout, f.p, w.exit)?.pieceId === fp)?.exit ?? -1;
      const nx = next(layout, f.p, ex);
      if (!nx || nx.pieceId !== fp) return null;
      f.ex = ex;
      const w = waysFrom(layout, fp, nx.entry)[0];
      if (!w) return null;
      lane.push({ p: fp, en: nx.entry, ex: w.exit });
    }
    return on ? lane : null;
  }

  /** Write a train's grant as its hold: its lane from its front on, node by node. */
  private write(r: Run): void {
    const { layout, sim, holds } = this.host;
    let lane = r.lane;
    // (Turning at a buffer: its front runs onto that piece too.)
    if (r.turning >= 0) {
      const f = lane[lane.length - 1];
      const nx = next(layout, f.p, f.ex);
      if (nx && layout.getPiece(nx.pieceId)?.type.startsWith("buffer")) lane = [...lane, { p: nx.pieceId, en: nx.entry, ex: -1 }];
    }
    const pos: Int32Array[] = [];
    const n = lane.length + (r.turning >= 0 ? 1 : 0);
    const frontEn = new Int32Array(n);
    const frontLen = new Float64Array(n);
    const frontRef = new Int32Array(n);
    const turned = new Uint8Array(n);
    let maxPiece = 0;
    for (let i = 0; i < lane.length; i++) {
      const e = lane[i];
      let sum = 0;
      let j = i + 1;
      while (j > 0 && sum < r.length) sum += this.lenOf(lane[--j]);
      pos.push(Int32Array.from(lane.slice(j, i + 1), (x) => x.p));
      frontEn[i] = e.en;
      frontLen[i] = this.lenOf(e);
      frontRef[i] = e.ex >= 0 ? connectorRef(e.p, e.ex) : -1;
      maxPiece = Math.max(maxPiece, e.p);
    }
    if (r.turning >= 0) {
      const back = pos[lane.length - 1].slice().reverse();
      const f = lane.find((x) => x.p === back[back.length - 1])!;
      pos.push(back);
      turned[n - 1] = 1;
      frontEn[n - 1] = f.ex;
      frontLen[n - 1] = this.lenOf(f);
      frontRef[n - 1] = f.en >= 0 ? connectorRef(f.p, f.en) : -1;
    }
    const ones = new Uint8Array(n).fill(1);
    const none = new Uint8Array(n);
    const idx = Float64Array.from({ length: n }, (_, i) => i);
    const t: DTrain = {
      key: r.key,
      length: r.length,
      fixed: false,
      pos,
      // (Its last goes on, by the plan: a hold with nowhere on at all says so on its card.)
      succ: pos.map((_, i) => Int32Array.of(Math.min(i + 1, n - 1))),
      prev: Int32Array.from({ length: n }, (_, i) => i - 1),
      rest: ones,
      wait: ones,
      plain: ones,
      seg: new Int32Array(n),
      dist: new Float64Array(n),
      order: idx,
      main: n,
      detour: none,
      half: none,
      closeOf: new Int32Array(n).fill(-1),
      tailCover: new Float64Array(n),
      tailEn: new Int32Array(n).fill(-1),
      frontEn,
      frontLen,
      maxPiece,
      frontRef,
      turned,
      blockAfter: pos.map(() => null),
      at: r.at,
      goal: n - 1,
      arrivals: [],
    };
    const old = holds.get(r.key);
    // (Where it waits, it's for the plan's order and by the plan's road, whatever other track is free: said so, as the
    // dispatcher's own such waits are (`Dispatcher.policyHold`). A wait that nothing would end is `IDLE_S`'s to find.)
    const h: Hold = { t, sig: "plan", end: r.at, path: [], rem: new Map(), points: old?.points ?? [], aim: -1, stood: old?.stood ?? -1, passed: 0, trainId: sim.findCar(r.key)?.train.id ?? -1, waitsOn: -1, decided: sim.ticks, short: -1, q9: r.behind, policy: "order" };
    holds.set(r.key, h);
    const path: number[] = [];
    for (let i = r.at; i < n; i++) path.push(i);
    // (Turned at a line's end and standing there: at a signal just ahead of it, it's held, not granted past.)
    if (r.still && layout.signalCount > 0) path.length = 1;
    this.host.setHold(h, path[path.length - 1], path);
    if (r.still) {
      const t1 = sim.findCar(r.key)?.train;
      const gap = t1 ? this.host.gapTo(t1, h) : 0;
      if (gap > 0 && gap < Infinity) for (const [p, mm] of h.rem) h.rem.set(p, mm - gap);
    }
  }

  /** One look at a network run from its plan. */
  private run(n: Network, ticks: number): void {
    const { sim, holds } = this.host;
    const g = n.graph!;
    const trains: Train[] = [];
    const busy: boolean[] = [];
    for (let k = 0; k < n.runs.length; k++) {
      const r = n.runs[k];
      const t = sim.findCar(r.key)?.train;
      if (!t || t.derailed || t.cars.find((c) => c.id === r.key)!.lever === 0) return this.drop(n, "gone");
      trains.push(t);
      // (Turned: from the place it's turned to.)
      if (r.turning >= 0 && t.lastTurn && t.lastTurn.tick >= r.turning && t.turnback < 0) {
        const f = this.frontOf(t);
        const es = g.places[k][r.place].elems;
        const at = es.findIndex((e) => e.p * 8 + e.en === f);
        if (at >= 0) {
          r.lane = es.map((e) => ({ ...e }));
          r.at = at;
          r.turning = -1;
          r.behind = false;
          r.still = true;
          this.write(r);
        }
      }
      // (Its front along its lane; off a buffer, as it turns: the lane's end.)
      const f = this.frontOf(t);
      let at = r.at;
      while (at < r.lane.length && r.lane[at].p * 8 + r.lane[at].en !== f) at++;
      if (at < r.lane.length) r.at = at;
      else if (r.turning < 0) return this.drop(n, "off its way");
      busy.push(this.host.busy(t, r.key));
      // (How long it stands at each stop, as it goes: what the next plans reckon with.)
      const route = this.host.route(r.key);
      if (!route || route.stops.length !== g.trains[k].stops.length) return this.drop(n, "route");
      const i = route.next % route.stops.length;
      if (r.atStop >= 0 && (!route.at || r.atStop !== i)) {
        this.dwelt(n, k, r.atStop, r.stood);
        r.atStop = -1;
      }
      if (route.at) {
        if (r.atStop < 0) r.stood = 0;
        r.atStop = i;
        r.served = sim.ticks;
        if (busy[k] && t.turnback < 0) r.stood += ticks / SIM_HZ;
        if (r.turning >= 0 && !r.behind && t.speed === 0 && t.turnback < 0) n.tails[k][i] = this.tailTo(r, t);
      }
      const h = holds.get(r.key);
      if (h) {
        if (h.trainId !== t.id) {
          h.trainId = t.id;
          this.host.renamed();
        }
        const stands = t.speed === 0 && !busy[k];
        const waits = stands && r.turning < 0 && this.host.gapTo(t, h) < 2;
        r.stands = waits ? r.stands + ticks / SIM_HZ : 0;
        // (Held short of its grant, or not turning where it should: the plan and the track disagree. Counted, and the
        // network the dispatcher's again.)
        // (Not while its points are kept for a train being worked just past them: that ends as that one goes (own-10).)
        r.short = stands && !waits && !this.behindWork(r.key) ? r.short + ticks / SIM_HZ : 0;
        if (r.short > SHORT_S) return this.drop(n, r.turning >= 0 ? "no turn" : `held short: ${sim.heldHow(t.id) ?? "other"}`);
        if (waits) {
          if (h.stood < 0) h.stood = sim.ticks;
        } else if (h.stood >= 0) {
          h.stood = -1;
          h.waitsOn = -1;
        }
        h.decided = sim.ticks;
      }
    }
    // (None of them moving, none busy: nothing left that would let another go.)
    n.idle = trains.some((x, k) => x.speed !== 0 || busy[k]) ? 0 : n.idle + ticks / SIM_HZ;
    if (n.idle > IDLE_S) {
      n.knot = this.fronts(n);
      return this.drop(n, "all stood");
    }
    const t = sim.ticks / SIM_HZ;
    if (!n.making) {
      let late = false;
      for (const x of n.list) if (t - x.start > LATE_S) late = true;
      if (n.until - t < AGAIN_S || (late && t - n.planned > LATE_EVERY_S)) this.plan(n, trains, busy);
    }
    this.grant(n, trains, busy);
  }

  /**
   * Does train `k`, coming up behind another that stands at its stop at the line's end, not turned there yet, stand on the
   * pieces its place there has (`PlaceMove.to`, worked out with that one's nose at the end)? By where its tail was seen.
   */
  private early(n: Network, k: number, m: PlaceMove): boolean {
    let far = -1;
    for (const x of n.tails[m.behind]) if (x !== undefined) far = Math.max(far, x);
    return far >= 0 && far - n.graph!.trains[m.behind].length + EARLY_ROOM <= n.graph!.places[k][m.to].slack;
  }

  /**
   * How far (mm) a train's last axle is from the line's end behind it, on the line's last piece `p` (0: on the buffer;
   * Infinity: not come back to it). One put down part way along it isn't at the end: none could turn behind it (fuzz seed
   * 136 in the game's economy: the sim turns one only within a train's length of the end, and it waited there for good).
   */
  private fromEnd(t: Train, p: number): number {
    const { layout } = this.host;
    const ahead = this.host.drive(t) >= 0;
    const b = ahead ? t.bogies[t.bogies.length - 1] : t.bogies[0];
    const piece = layout.getPiece(b.pieceId);
    if (!piece) return Infinity;
    if (piece.type.startsWith("buffer")) return 0;
    if (b.pieceId !== p) return Infinity;
    return ahead ? b.s : pathLength(getPieceDef(piece.type, piece.flipped).paths[b.pathIndex].geom) - b.s;
  }

  /** Does this train wait at points for one that's busy where it stands (at its stop)? */
  private behindWork(engine: number): boolean {
    const by = this.host.pointsWaitBy?.(engine) ?? -1;
    const t = by >= 0 ? this.host.sim.findCar(by)?.train : undefined;
    return !!t && this.host.busy(t, by);
  }

  /** How far (mm) a train's tail is from the end of its lane (Infinity: not on it). */
  private tailTo(r: Run, t: Train): number {
    const { layout } = this.host;
    const ahead = this.host.drive(t) >= 0;
    const b = ahead ? t.bogies[t.bogies.length - 1] : t.bogies[0];
    const piece = layout.getPiece(b.pieceId);
    const i = r.lane.findIndex((e) => e.p === b.pieceId);
    if (!piece || i < 0) return Infinity;
    const len = pathLength(getPieceDef(piece.type, piece.flipped).paths[b.pathIndex].geom);
    // (`s` runs along the way it drives, or against it.)
    let mm = (ahead ? len - b.s : b.s) + AXLE_IN;
    for (let q = i + 1; q < r.lane.length; q++) mm += this.lenOf(r.lane[q]);
    return mm;
  }

  private dwelt(n: Network, k: number, i: number, s: number): void {
    const was = n.dwell[k][i];
    n.dwell[k][i] = was === undefined ? s : was * 0.7 + s * 0.3;
  }

  /** Start on the next plan: on from where each train's grant ends, and the moves due soon (`FIXED_S`) after it. */
  private plan(n: Network, trains: readonly Train[], busy: readonly boolean[]): void {
    const g = n.graph!;
    const t = this.host.sim.ticks / SIM_HZ;
    const ready: number[] = [];
    const came: number[] = [];
    const nexts: number[] = [];
    n.runs.forEach((r, k) => {
      const route = this.host.route(r.key)!;
      const stops = g.trains[k].stops;
      let i = route.next % stops.length;
      let s = 0;
      if (route.at) {
        // (At its stop: the rest of its stand there.)
        if (busy[k]) s += Math.max(1, (n.dwell[k][i] ?? 3) - r.stood);
        i = stopAfter(stops, i);
      }
      // (Turning behind another train, it comes at most part-way onto that one's piece (`PlaceMove.part`): not to its stop
      // there, nor past it. Counted, the plan was dropped for "another stop" as it ran up: fuzz seed 146, signals.)
      const last = r.behind ? r.lane.findIndex((e) => e.p === r.part) : r.lane.length;
      for (let q = r.at + 1; q < last; q++) {
        if (stops[i].includes(r.lane[q].p)) {
          s += n.dwell[k][i] ?? 3;
          i = stopAfter(stops, i);
        }
      }
      const h = this.host.holds.get(r.key);
      // (What's left of its run: past a line's end its hold runs on `TO_END`; behind a train, only up to that one.)
      let mm = h && trains[k].turnback < 0 ? this.host.gapTo(trains[k], h) : 0;
      if (r.turning >= 0) mm -= TO_END;
      if (r.behind) mm -= Math.max(...n.runs.map((o, j) => (j !== k && g.places[j][o.place].end >= 0 ? o.length : 0)));
      came.push(Math.max(0, mm) / ENGINE_SPEED);
      s += Math.max(0, mm) / ENGINE_SPEED + (r.turning >= 0 ? (trains[k].turnback >= 0 ? trains[k].turnback / SIM_HZ : TURNBACK_TICKS / SIM_HZ) : 0);
      ready.push(s);
      nexts.push(i);
    });
    // (Bound for another stop than its place has it: its route was set on by hand, say.)
    if (n.runs.some((r, k) => g.places[k][r.place].next >= 0 && g.places[k][r.place].next !== nexts[k])) return this.drop(n, "another stop");
    // (The moves due soon, as the plan now has them: made as planned, or as late as the first of them is now. Those
    // before one in the list start before it too, so what's kept is a plan's beginning.)
    let first = Infinity;
    for (const x of n.list) first = Math.min(first, x.start);
    const behind = Math.max(0, t - first);
    const at = n.runs.map((r) => r.place);
    for (const x of n.list) {
      x.fixed = x.start + behind < t + FIXED_S;
      if (!x.fixed) continue;
      ready[x.k] = Math.max(ready[x.k], x.start + behind - t) + x.end - x.start;
      at[x.k] = x.m.to;
      came[x.k] = ready[x.k];
      if (comesTo(x.m, g.trains[x.k].stops[nexts[x.k]])) nexts[x.k] = stopAfter(g.trains[x.k].stops, nexts[x.k]);
    }
    n.list = n.list.filter((x) => x.fixed);
    // (How long each stands at its stops, and so what it would do alone: as last measured.)
    n.making = this.planner(n, { at, ready, came, next: nexts, stood: n.runs.map((r) => r.stands), unserved: n.runs.map((r) => (this.host.sim.ticks - r.served) / SIM_HZ) });
    n.from = t;
    n.planned = t;
    this.stats.plans++;
  }

  private *planner(n: Network, start: PlanStart): Generator<void, TimedPlan | null> {
    const g = n.graph!;
    const key = n.dwell.map((d) => d.map((x) => Math.round(x)).join()).join("|");
    if (!n.ideal || n.idealOf !== key) {
      n.ideal = yield* idealTimes(g, n.times!);
      n.idealOf = key;
    }
    return yield* timedPlan(g, n.ideal, n.times!, start, TIMED, TIMED_SLICE);
  }

  /** A slice of the plan being made; done, it goes on from the moves kept. */
  private make(n: Network): void {
    const g = n.graph!;
    const t0 = now();
    const r = n.making!.next();
    const ms = now() - t0;
    this.stats.planMs += ms;
    this.stats.planMax = Math.max(this.stats.planMax, ms);
    if (!r.done) return;
    n.making = null;
    const p = r.value;
    if (!p || p.moves.length === 0) return this.drop(n, "no moves");
    for (const m of p.moves) n.list.push({ k: m.k, m: g.places[m.k][m.from].moves[m.move], start: n.from + m.start, end: n.from + m.end, fixed: false });
    n.until = n.from + HORIZON_S;
  }

  /** Grant the moves whose turn has come. */
  private grant(n: Network, trains: readonly Train[], busy: readonly boolean[]): void {
    const { sim, holds } = this.host;
    // (Each train's track: under it, and granted it on from its front.)
    const on = new Map<number, number>();
    // (…and the plain blocks beyond signals it's granted past and has yet to pass: no other goes in till it has.)
    const guarded = new Map<number, number>();
    const { layout } = this.host;
    const mark = (k: number) => {
      const r = n.runs[k];
      for (const p of sim.piecesUnder(trains[k].id)) on.set(p, k);
      for (let q = r.at; q < r.lane.length; q++) on.set(r.lane[q].p, k);
      // (Turned at the line's end, it stays there: past none till it's granted on.)
      if (layout.signalCount === 0 || r.still) return;
      for (let q = r.at; q < r.lane.length - 1; q++) {
        const e = r.lane[q];
        const ref = e.ex >= 0 ? connectorRef(e.p, e.ex) : -1;
        const s = ref >= 0 ? layout.signalAt(ref) : undefined;
        if (s && s.mode === "auto") for (const p of plainBlock(layout, ref) ?? []) guarded.set(p, k);
      }
    };
    for (let k = 0; k < n.runs.length; k++) mark(k);
    const claimed = new Map<number, number>();
    const claimedClear = new Map<number, number>();
    const passed = new Set<number>();
    const left: Planned[] = [];
    for (const x of n.list) {
      const r = n.runs[x.k];
      let ok = !passed.has(x.k) && r.turning < 0 && !busy[x.k];
      const h = holds.get(r.key)!;
      if (ok && this.host.gapTo(trains[x.k], h) > stopDistance(trains[x.k].speed) + ASK_LOOK) ok = false;
      let by = -1;
      if (!passed.has(x.k)) {
        for (let i = 0; i < x.m.path.length; i++) {
          const p = x.m.path[i];
          const o = on.get(p);
          if (o !== undefined && o !== x.k && !(o === x.m.behind && p === x.m.part) && !(x.m.follow && !x.m.points[i] && this.leaving(n, o, trains[o], x.m.run[i]))) by = o;
          if (by < 0) by = other(claimed, p, x.k);
          if (by < 0) by = other(claimedClear, p, x.k);
          if (by < 0) by = other(guarded, p, x.k);
        }
        for (const p of x.m.clear) {
          // (Called on behind the one at the line's end: that one's in the block.)
          if (by < 0 && on.get(p) !== x.m.behind) by = other(on, p, x.k);
          if (by < 0) by = other(claimed, p, x.k);
        }
        // (Behind a train at the line's end: once it stands there turned, or will by the time this one comes up to it, as
        // the plan times it. Waited for till it had turned, two trains and one spare siding lost 3 s each time: fuzz seed
        // 94, 18/19 stops to off's 22/21.)
        if (by < 0 && x.m.behind >= 0 && !(n.graph!.places[x.m.behind][n.runs[x.m.behind].place].end === x.m.end && this.behindIn(n, x, trains[x.m.behind], busy[x.m.behind]) <= x.m.mm / ENGINE_SPEED)) by = x.m.behind;
      }
      if (ok && by < 0) {
        this.go(n, x);
        mark(x.k);
        continue;
      }
      if (by >= 0) h.waitsOn = n.runs[by].key;
      passed.add(x.k);
      left.push(x);
      for (const p of x.m.path) if (!claimed.has(p)) claimed.set(p, x.k);
      for (const p of x.m.clear) if (!claimedClear.has(p)) claimedClear.set(p, x.k);
    }
    n.list = left;
    // (One the plan has stand past its sight: it waits for the train moving first.)
    n.runs.forEach((r, k) => {
      const h = holds.get(r.key)!;
      if (h.waitsOn >= 0 || passed.has(k) || h.stood < 0) return;
      const o = left.find((x) => x.k !== k)?.k ?? n.runs.findIndex((_, j) => j !== k && trains[j].speed !== 0);
      if (o >= 0) h.waitsOn = n.runs[o].key;
    });
  }

  /**
   * Is train `o`, running, on its way off this piece, going the way `e` runs over it: it's behind its front on its granted
   * way, and not a piece it's to stand on? One going the same way may come on after it, the sim keeping it off its tail.
   */
  private leaving(n: Network, o: number, t: Train, e: Elem): boolean {
    const r = n.runs[o];
    if (t.speed <= 0 || r.behind || n.graph!.places[o][r.place].elems.some((x) => x.p === e.p)) return false;
    for (let i = r.at; i >= 0; i--) if (r.lane[i].p === e.p) return r.lane[i].en === e.en && r.lane[i].ex === e.ex;
    return false;
  }

  /** How long (s) till a train may come up behind `x.m.behind`, train `t`, and turn: that one turned, or at its stop there (`early`). */
  private behindIn(n: Network, x: Planned, t: Train, busy: boolean): number {
    const b = n.runs[x.m.behind];
    if (b.turning >= 0 && busy && t.turnback < 0 && t.speed === 0 && this.early(n, x.k, x.m)) return 0;
    return this.turnedIn(b, t, busy);
  }

  /** How long (s) till this train, granted to the end of its line, stands turned there (0: it does; Infinity: can't say). */
  private turnedIn(r: Run, t: Train, busy: boolean): number {
    if (r.turning < 0) return t.speed === 0 ? 0 : Infinity;
    if (t.turnback >= 0) return t.turnback / SIM_HZ;
    const h = this.host.holds.get(r.key);
    if (busy || r.behind || !h) return Infinity;
    return Math.max(0, this.host.gapTo(t, h) - TO_END) / ENGINE_SPEED + TURNBACK_TICKS / SIM_HZ + TURN_SLACK_S;
  }

  private go(n: Network, x: Planned): void {
    const r = n.runs[x.k];
    const { layout, sim } = this.host;
    // (What's behind it is let go of: its lane from its tail on.)
    const f = r.lane[r.lane.length - 1];
    if (x.m.run.length > 0) f.ex = this.exitTo(f, x.m.run[0].p);
    for (const e of x.m.run) r.lane.push({ ...e });
    r.place = x.m.to;
    r.still = false;
    if (x.m.turn) r.turning = sim.ticks;
    r.behind = x.m.behind >= 0;
    r.part = x.m.part;
    // (Close up behind a train: on toward the line's end, the sim's own guard stops it there.)
    if (r.behind)
      for (let i = 0; i < 40; i++) {
        const e = r.lane[r.lane.length - 1];
        if (atEnd(layout, e)) break;
        const nx = next(layout, e.p, e.ex)!;
        const w = waysFrom(layout, nx.pieceId, nx.entry)[0];
        if (!w) break;
        r.lane.push({ p: nx.pieceId, en: nx.entry, ex: w.exit });
      }
    // (Enough behind its front for its length.)
    let sum = 0;
    let i = r.at + 1;
    while (i > 0 && sum < r.length) sum += this.lenOf(r.lane[--i]);
    if (i > 0) {
      r.lane = r.lane.slice(i);
      r.at -= i;
    }
    this.write(r);
    this.stats.grants++;
    this.host.granted(r.key);
  }

  private exitTo(f: Elem, p: number): number {
    const { layout } = this.host;
    if (next(layout, f.p, f.ex)?.pieceId === p) return f.ex;
    return waysFrom(layout, f.p, f.en, () => false).find((w) => next(layout, f.p, w.exit)?.pieceId === p)?.exit ?? f.ex;
  }
}
