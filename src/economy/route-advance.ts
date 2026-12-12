/**
 * Routed trains along their lines' stops: each comes to its next stop and, having left it, heads for the one after
 * (`advanceRoutes`, passing its via points); a stop on another railway than the train's is passed over (`skipApart`),
 * and so is one only a line end too short for it leads to (`skipShort`); a train turns at its line's end on through
 * track (`turnAtLineEnds`, `endsHere`). And the trains called home by the Telegraph (`homeCalls`), taken off their line
 * to stop clear of points (`stopsClear`), and the places two trains nose to nose run between (`headOnTrack`).
 * Split out of `Economy` (economy.ts), which owns one, keeps the public calls and hands them on, and runs its steps in
 * its own tick, in the same order as before.
 */
import { getPieceDef, MAX_CONNECTORS, pathExitConnector, type Layout } from "../track";
import { flipCursor, type Cursor, type Sim, type Train } from "../sim";
import { next as nextPiece, waysFrom } from "../routing/graph";
import { passVias, resetVias } from "../routing/via";
import { driveOf, trainLength } from "../sim/train-cars";
import { plan, ROUTE_COSTS } from "../routing/plan";
import { stubRule } from "../routing/stubs";
import type { Spacing } from "./spacing";
import type { DepotState, Line, Route } from "./economy";

/** What the route steps read of the economy: made once, in its constructor (the maps passed by reference). */
export interface RouteAdvanceHost {
  readonly layout: Layout;
  readonly sim: Sim;
  /** The routes, engine → its route. */
  readonly routes: ReadonlyMap<number, Route>;
  readonly lines: ReadonlyMap<number, Line>;
  readonly lineIdOf: ReadonlyMap<number, number>;
  /** The depots by piece (a depot's further tracks too). */
  readonly byPiece: ReadonlyMap<number, DepotState>;
  readonly spacing: Spacing;
  liveDepot(id: number): DepotState | undefined;
  depotAtPiece(pieceId: number): DepotState | undefined;
  /** Which railway a piece is on (`Economy.networkOf`). */
  networkOf(pieceId: number): number;
  reachableTracks(d: DepotState): number[];
  tracksVersion(): number;
  /** Ticks run (sim time). */
  ticksRun(): number;
  /** A route's next stop moved (`Economy.nextVersion`). */
  nextMoved(): void;
  /** The depot's cap on a train (`Economy.depotCap`; 0: working there). */
  depotCap(train: Train): number;
  /** A kit's stop's cap on a train (0: its dwell). */
  kitCap(train: Train): number;
}

const NO_ENGINES: number[] = [];

/**
 * As of what a routed engine was last looked at, once a visit, by `skipShort` and `turnAtLineEnds` (its next stop, the
 * layout's revision, its last turn's tick, the way it's driven), and what `turnAtLineEnds` found (`state`). Kept in
 * place, compared field by field (a string key made a string a train a tick).
 */
type Looked = { next: number; revision: number; turn: number; sign: number; state: number };
/** Looked at (`Looked.state`): nothing found. */
const LOOKED = 0;
/** Looked at: its line ends here on through track, and it turns here once its work is done. */
const TURNS = 1;
/** Looked at, and it turned here. */
const TURNED = 2;
/** Are these the same number (NaN as NaN, as a string key had it)? */
function sameNumber(a: number, b: number): boolean {
  return a === b || (Number.isNaN(a) && Number.isNaN(b));
}
/** Was `was` looked at as of these? */
function lookedAt(was: Looked, next: number, revision: number, turn: number, sign: number): boolean {
  return sameNumber(was.next, next) && sameNumber(was.revision, revision) && sameNumber(was.turn, turn) && sameNumber(was.sign, sign);
}
/** `was` (or a new one), now as of these. */
function looked(was: Looked | undefined, next: number, revision: number, turn: number, sign: number, state: number): Looked {
  const l = was ?? { next, revision, turn, sign, state };
  l.next = next;
  l.revision = revision;
  l.turn = turn;
  l.sign = sign;
  l.state = state;
  return l;
}

/** A line's stops as a key (spacing starts afresh when they change). */
export const stopsKey = (line: Line): string => line.stops.map((s) => s.depotId).join(",");

export class RouteAdvance {
  private readonly layout: Layout;
  private readonly sim: Sim;
  private readonly routes: ReadonlyMap<number, Route>;
  private readonly lines: ReadonlyMap<number, Line>;
  private readonly lineIdOf: ReadonlyMap<number, number>;
  private readonly byPiece: ReadonlyMap<number, DepotState>;
  private readonly spacing: Spacing;

  constructor(private readonly host: RouteAdvanceHost) {
    this.layout = host.layout;
    this.sim = host.sim;
    this.routes = host.routes;
    this.lines = host.lines;
    this.lineIdOf = host.lineIdOf;
    this.byPiece = host.byPiece;
    this.spacing = host.spacing;
  }

  /**
   * Trains called home by a signal box's Telegraph (game/telegraph.ts): engine → its home depot. Each stops there, its
   * levers off, as it comes to it (`advanceRoutes`), and is forgotten. Not saved: after a load it runs on as routed.
   */
  readonly homeCalls = new Map<number, number>();
  /**
   * Trains just taken off their line by the player (`takeOffLine`): engine → its lever then. Each stops (its levers off)
   * as soon as no car of it is on points, and is forgotten; or forgotten if the player moves its lever first. Not saved
   * (a train is over points a second or two): after a load it runs on, hand-run.
   */
  readonly stopsClear = new Map<number, number>();

  /** Stop this train (all its engines' levers off) once it's clear of points: at once if it is now. */
  stopClearOfPoints(engine: number): void {
    const found = this.sim.findCar(engine);
    if (!found) return;
    this.stopsClear.set(engine, found.train.cars[found.index].lever);
    this.stopIfClear(engine);
  }

  /** A train waiting to stop clear of points (`stopsClear`): stopped now if it's off them. */
  stopIfClear(engine: number): void {
    const found = this.sim.findCar(engine);
    const lever = this.stopsClear.get(engine);
    if (!found || found.train.derailed || lever === undefined || found.train.cars[found.index].lever !== lever) {
      this.stopsClear.delete(engine);
      return;
    }
    for (const id of this.sim.piecesUnder(found.train.id)) {
      const p = this.layout.getPiece(id);
      const def = p && getPieceDef(p.type, p.flipped);
      if (def?.isSwitch && !def.gated && !def.signal) return;
    }
    for (const car of found.train.cars) if (car.kind === "engine") this.sim.setLever(car.id, 0);
    this.stopsClear.delete(engine);
  }

  /** Engines come home since the last look (`drainCameHome`). */
  private cameHome: number[] = [];

  /** The engines that came home since the last call, for a toast. */
  drainCameHome(): number[] {
    if (this.cameHome.length === 0) return NO_ENGINES;
    const out = this.cameHome;
    this.cameHome = [];
    return out;
  }

  /**
   * Two trains nose to nose (engines `a` and `b`): the places at the two ends of the track they share, for the card
   * ("from X to Y"): the first stop past `a` on `b`'s way on, and past `b` on `a`'s (−1: none on it). Each way: its plan
   * from its front through its next stop and on to the stop after (`wayOnFrom`). Null: either not routed or not moving.
   */
  headOnTrack(a: number, b: number): { from: number; to: number } | null {
    const ta = this.sim.findCar(a)?.train;
    const tb = this.sim.findCar(b)?.train;
    const wa = ta ? this.wayOnFrom(ta) : null;
    const wb = tb ? this.wayOnFrom(tb) : null;
    if (!ta || !tb || !wa || !wb) return null;
    const past = (way: readonly number[], t: Train): number => {
      let reached = false;
      for (const p of way) {
        const on = t.bogies.some((x) => x.pieceId === p);
        if (on) reached = true;
        const d = reached && !on ? this.host.depotAtPiece(p) : undefined;
        if (d) return d.id;
      }
      return -1;
    };
    return { from: past(wb, ta), to: past(wa, tb) };
  }

  /** A routed train's way on from its front, the way it drives: its plan's pieces through its next stop and on to the one after. */
  private wayOnFrom(t: Train): number[] | null {
    const engine = t.cars.find((c) => c.kind === "engine")?.id;
    const r = engine === undefined ? undefined : this.routes.get(engine);
    const d = driveOf(t);
    if (!r || r.stops.length === 0 || d === 0) return null;
    const lead = d > 0 ? t.bogies[0] : t.bogies[t.bogies.length - 1];
    const piece = this.layout.getPiece(lead.pieceId);
    if (!piece) return null;
    const exit = pathExitConnector(getPieceDef(piece.type, piece.flipped), lead.pathIndex, d > 0 ? lead.reversed : !lead.reversed);
    let at = exit < 0 ? null : nextPiece(this.layout, lead.pieceId, exit);
    const out: number[] = [];
    for (let leg = 0; at && leg < 2; leg++) {
      const stop = this.host.liveDepot(r.stops[(r.next + leg + (r.at ? 1 : 0)) % r.stops.length].depotId);
      if (!stop) break;
      const way = at.pieceId === stop.pieceId ? { steps: [] } : plan(this.layout, { pieceId: at.pieceId, entry: at.entry, lead: true }, stop.pieceId);
      if (!way) break;
      let last: { pieceId: number; exit: number } | null = null;
      for (const step of way.steps) {
        out.push(step.pieceId);
        if (step.reverse) return out;
        last = step;
      }
      const into = last ? nextPiece(this.layout, last.pieceId, last.exit) : at;
      if (!into) break;
      out.push(into.pieceId);
      const ways = waysFrom(this.layout, into.pieceId, into.entry, () => false);
      at = ways.length === 1 && ways[0].exit >= 0 ? nextPiece(this.layout, into.pieceId, ways[0].exit) : null;
    }
    return out;
  }

  /**
   * A routed train whose next stop it can't reach from where it is, for a line end too short for it on the only way
   * there (stubs.ts: turned in it, its tail over the points at its mouth, it can only come out by the road it went in
   * by), goes on to the next of its stops it can reach, and its card says why (`shortSkipOf`). Else it ran round for
   * good: the long goals play-through, 2026-11-16, a goods train of eight cars into the mine's line end on one road,
   * its next stop up the other. Looked at only when its next stop, its track, its last turn or its way changes, and
   * only for a train some line end is too short for: a plan search or two then.
   */
  skipShort(): void {
    for (const [engine, r] of this.routes) {
      if (r.at || r.stops.length < 2) continue;
      const t = this.sim.findCar(engine)?.train;
      if (!t) continue;
      // (First, as it's the cheap test: most trains fit every line end, and for them there's nothing to do.)
      const rule = stubRule(this.layout, trainLength(t));
      if (!rule) {
        if (this.shortLooked.delete(engine) && this.shortSkips.get(engine)?.stood) this.shortSkips.delete(engine);
        continue;
      }
      const net = driveOf(t);
      const was = this.shortLooked.get(engine);
      if (was && lookedAt(was, r.next, this.layout.revision, t.lastTurn?.tick ?? -1, Math.sign(net))) continue;
      this.shortLooked.set(engine, looked(was, r.next, this.layout.revision, t.lastTurn?.tick ?? -1, Math.sign(net), LOOKED));
      if (net === 0) continue;
      // (Set going again after standing for none of its stops: looked at afresh.)
      if (this.shortSkips.get(engine)?.stood) this.shortSkips.delete(engine);
      const from = this.frontOn(t, net);
      if (!from) {
        // (Its front at the very end of the track, as it turns: looked at again next tick.)
        this.shortLooked.delete(engine);
        continue;
      }
      const reach = (depotId: number) => {
        const d = this.host.liveDepot(depotId);
        return !d || from.pieceId === d.pieceId || plan(this.layout, from, d.pieceId, ROUTE_COSTS, undefined, undefined, rule) !== null;
      };
      const stop = r.stops[r.next % r.stops.length];
      if (reach(stop.depotId)) continue;
      // (Not for want of length: no track there at all, say. Left to the rest.)
      const d = this.host.liveDepot(stop.depotId)!;
      const plain = plan(this.layout, from, d.pieceId);
      if (!plain) continue;
      let i = r.next % r.stops.length;
      for (let k = 1; k < r.stops.length; k++) {
        const j = (r.next + k) % r.stops.length;
        if (r.stops[j].depotId === stop.depotId || !reach(r.stops[j].depotId)) continue;
        i = j;
        break;
      }
      // (Where it can't turn: the line end the way there turns at, too short for it.)
      const turn = plain.steps.find((x) => x.reverse && rule.turns.has(x.pieceId * MAX_CONNECTORS + x.entry));
      const at = turn ? (this.host.depotAtPiece(turn.pieceId)?.id ?? -1) : -1;
      if (i === r.next % r.stops.length) {
        // None of its stops it can reach from here: it stands, its levers off, and its card says why (never round as the
        // points lie, for good). Looked at again once the player sets it going or the track changes.
        for (const car of t.cars) if (car.kind === "engine") this.sim.setLever(car.id, 0);
        this.shortSkips.set(engine, { depotId: stop.depotId, next: i, at, stood: true });
        continue;
      }
      r.next = i;
      this.host.nextMoved();
      resetVias(r);
      this.shortSkips.set(engine, { depotId: stop.depotId, next: i, at });
      this.shortLooked.set(engine, looked(this.shortLooked.get(engine), r.next, this.layout.revision, t.lastTurn?.tick ?? -1, Math.sign(net), LOOKED));
    }
  }
  /**
   * A routed train standing at its stop, its work there done, whose next stop it can't reach going on but can turned
   * round (its line's end on through track: a workshop or station with track beyond it that never leads back), turns
   * round there, as at a buffer (the user's rule: trains turn at line ends). Else it stood there for good with the
   * dispatcher on, or ran round the loops beyond for good with it off (the user's two-train map, 2026-11-22). Looked at
   * once a visit (its next stop, the track, its last turn, which way it's driven): a plan search or two then.
   */
  /**
   * Has `turnAtLineEnds` found this routed train's stop, the one it's at, its line's end on through track (it turns
   * there)? A map lookup; what it decided for the train as it stands now (its next stop, the track, its last turn, the
   * way it's driven).
   */
  endsHere(train: Train): boolean {
    if (this.turnLooked.size === 0) return false;
    let was: Looked | undefined;
    let r: Route | undefined;
    for (const car of train.cars) {
      was = this.turnLooked.get(car.id);
      if (was !== undefined) {
        r = this.routes.get(car.id);
        break;
      }
    }
    if (was === undefined || was.state !== TURNS || !r?.at) return false;
    const net = driveOf(train);
    return lookedAt(was, r.next, this.layout.revision, train.lastTurn?.tick ?? -1, Math.sign(net));
  }
  turnAtLineEnds(): void {
    for (const [engine, r] of this.routes) {
      if (!r.at || r.stops.length < 2) {
        this.turnLooked.delete(engine);
        continue;
      }
      const t = this.sim.findCar(engine)?.train;
      if (!t || t.derailed || t.turnback >= 0) continue;
      const net = driveOf(t);
      if (net === 0) continue;
      const was = this.turnLooked.get(engine);
      let key = was;
      if (key === undefined || !lookedAt(key, r.next, this.layout.revision, t.lastTurn?.tick ?? -1, Math.sign(net)) || key.state === TURNED) {
        key = looked(was, r.next, this.layout.revision, t.lastTurn?.tick ?? -1, Math.sign(net), LOOKED);
        this.turnLooked.set(engine, key);
        const stop = r.stops[r.next % r.stops.length];
        let j = r.next % r.stops.length;
        for (let k = 1; k < r.stops.length; k++) {
          j = (r.next + k) % r.stops.length;
          if (r.stops[j].depotId !== stop.depotId) break;
        }
        const d = this.host.liveDepot(r.stops[j].depotId);
        if (!d || r.stops[j].depotId === stop.depotId) continue;
        const ahead = this.frontOn(t, net);
        if (ahead && (ahead.pieceId === d.pieceId || plan(this.layout, ahead, d.pieceId, ROUTE_COSTS))) continue;
        const behind = this.frontOn(t, -net);
        if (!behind || (behind.pieceId !== d.pieceId && !plan(this.layout, behind, d.pieceId, ROUTE_COSTS))) continue;
        key.state = TURNS;
      } else if (key.state !== TURNS) continue;
      // (Standing, its work here done: it turns back, as at a buffer, and its card says the line ends here.)
      if (t.speed >= 1 || this.host.depotCap(t) === 0 || this.host.kitCap(t) === 0) continue;
      const here = this.host.liveDepot(r.stops[r.next % r.stops.length].depotId);
      if (here && this.sim.turnBackHere(t.id, here.pieceId)) {
        key.state = TURNED;
        this.turnLooked.set(engine, key);
      }
    }
  }
  /**
   * A routed train whose next stop is on another railway than its own (no track of the stop's, its yard's or a further
   * one, joined to the track the train is on: the user's 2026-11-26 map, Warehouse 2 moved onto the main line beside
   * Orange line 2's loop, never joined to it) goes on to the next of its stops on its railway, and its card says why
   * (`apartSkipOf`): no search could find a way there, whatever the switches. Else it ran round its loop for good past
   * its own farm, dairy, bakery and mill, the whole line dead for the one stop, and the card named the wrong stop. None
   * of its stops on its railway: it runs on as it was, the card saying so. A map lookup a routed train a tick (`networkOf`
   * is kept per joints and pieces version), nothing allocated; the stops looked at only when its next stop, its railway
   * or the track changes.
   */
  skipApart(): void {
    const joints = this.layout.jointsVersion;
    const pieces = this.layout.piecesVersion;
    for (const [engine, r] of this.routes) {
      if (r.at || r.stops.length < 2) continue;
      const t = this.sim.findCar(engine)?.train;
      if (!t || t.derailed) continue;
      const net = this.host.networkOf(t.bogies[0].pieceId);
      const was = this.apartLooked.get(engine);
      if (was && was.next === r.next && was.joints === joints && was.pieces === pieces && was.net === net) continue;
      const look = { next: r.next, joints, pieces, net };
      this.apartLooked.set(engine, look);
      const stop = r.stops[r.next % r.stops.length];
      if (this.stopOnRailway(stop.depotId, net)) continue;
      let i = -1;
      for (let k = 1; k < r.stops.length; k++) {
        const j = (r.next + k) % r.stops.length;
        if (r.stops[j].depotId !== stop.depotId && this.stopOnRailway(r.stops[j].depotId, net)) {
          i = j;
          break;
        }
      }
      if (i === -1) {
        // (None of its stops on its railway: nothing to go on to. Said, as it runs.)
        this.apartSkips.set(engine, { depotId: stop.depotId, next: r.next % r.stops.length, none: true });
        continue;
      }
      r.next = i;
      this.host.nextMoved();
      resetVias(r);
      this.apartSkips.set(engine, { depotId: stop.depotId, next: i });
      look.next = r.next;
    }
  }
  private readonly apartLooked = new Map<number, { next: number; joints: number; pieces: number; net: number }>();
  private readonly apartSkips = new Map<number, { depotId: number; next: number; none?: true }>();

  /**
   * Is stop `depotId` on railway `net` (`railwayOf`): any of its tracks a train can reach (`reachableTracks`). A depot
   * off the map (picked up, in the hand) counts as on it: nothing is said or skipped for it.
   */
  stopOnRailway(depotId: number, net: number): boolean {
    const d = this.host.liveDepot(depotId);
    if (!d) return true;
    // (Kept per joints, pieces and tracks version: asked a tick by the dispatcher's routes.)
    const k = this.railsKey;
    if (k[0] !== this.layout.jointsVersion || k[1] !== this.layout.piecesVersion || k[2] !== this.host.tracksVersion()) {
      k[0] = this.layout.jointsVersion;
      k[1] = this.layout.piecesVersion;
      k[2] = this.host.tracksVersion();
      this.rails.clear();
    }
    let nets = this.rails.get(depotId);
    if (!nets) this.rails.set(depotId, (nets = new Set(this.host.reachableTracks(d).map((p) => this.host.networkOf(p)))));
    return nets.has(net);
  }
  private readonly railsKey = [-1, -1, -1];
  private readonly rails = new Map<number, Set<number>>();

  /**
   * The stop a routed train passes over as it's on another railway (`skipApart`), while it heads for the stop after
   * (`none`: none of its stops is on its railway). For its card. Null: none.
   */
  apartSkipOf(engine: number): { depotId: number; none?: true } | null {
    const s = this.apartSkips.get(engine);
    if (!s) return null;
    const r = this.routes.get(engine);
    if (!r || r.stops.length === 0 || r.next % r.stops.length !== s.next || r.stops.every((st) => st.depotId !== s.depotId)) {
      this.apartSkips.delete(engine);
      return null;
    }
    // (Joined since: it goes there next lap.)
    const t = this.sim.findCar(engine)?.train;
    if (t && this.stopOnRailway(s.depotId, this.host.networkOf(t.bogies[0].pieceId))) {
      this.apartSkips.delete(engine);
      return null;
    }
    return s;
  }

  /** What `turnAtLineEnds` last found for each routed engine, and as of what (`Looked`). */
  private readonly turnLooked = new Map<number, Looked>();
  /** As of what `skipShort` last looked at each routed engine (`Looked`). */
  private readonly shortLooked = new Map<number, Looked>();
  private readonly shortSkips = new Map<number, { depotId: number; next: number; at: number; stood?: true }>();

  /**
   * The stop a routed train passed over for a line end too short for it (`skipShort`), while it heads for the stop after
   * (or stands, none of its stops in reach): that stop's depot, and the depot at the line end (−1: none there). For its
   * card. Null: none.
   */
  shortSkipOf(engine: number): { depotId: number; at: number; stood?: true } | null {
    const s = this.shortSkips.get(engine);
    if (!s) return null;
    const r = this.routes.get(engine);
    if (!r || r.next % r.stops.length !== s.next) {
      this.shortSkips.delete(engine);
      return null;
    }
    return s;
  }

  /** Where a train going `net`'s way plans from: the piece after its front's, come onto as it would. Null: none (the end). */
  private frontOn(t: Train, net: number): { pieceId: number; entry: number; lead: boolean } | null {
    const b = net > 0 ? t.bogies[0] : t.bogies[t.bogies.length - 1];
    const c: Cursor = { ...b };
    if (net < 0) flipCursor(this.layout, c);
    const piece = this.layout.getPiece(c.pieceId);
    if (!piece) return null;
    const path = getPieceDef(piece.type, piece.flipped).paths[c.pathIndex];
    const n = nextPiece(this.layout, c.pieceId, c.reversed ? path.from : (path.to ?? -1));
    return n ? { pieceId: n.pieceId, entry: n.entry, lead: true } : null;
  }

  /** The route `viasOfRoute` reads, for `passVias` in `advanceRoutes`. */
  private viaRoute: Route | null = null;
  private readonly viasOfRoute = (k: number): readonly number[] | undefined => this.viaRoute!.stops[k].via;
  private readonly pieceOnMap = (pieceId: number): boolean => !!this.layout.getPiece(pieceId);

  /** A routed train that has been at its next stop and left it heads for the one after. */
  advanceRoutes(): void {
    for (const [engine, r] of this.routes) {
      const found = this.sim.findCar(engine);
      if (!found) continue;
      const stop = r.stops[r.next % r.stops.length];
      const d = this.host.liveDepot(stop.depotId);
      if (!d) {
        // Its stop was taken up: on to the next.
        r.next = (r.next + 1) % r.stops.length;
        this.host.nextMoved();
        r.at = false;
        continue;
      }
      let on = false;
      for (const b of found.train.bogies) {
        if (b.pieceId === d.pieceId || this.byPiece.get(b.pieceId)?.id === d.id) {
          on = true;
          break;
        }
      }
      // (Via points on the way: passed when its leading axle comes to them.)
      if (!on && !r.at) {
        const net = driveOf(found.train);
        const t = found.train;
        if (net !== 0) {
          // (The route's vias and the layout's pieces asked through two functions made once, not two a train a tick.)
          this.viaRoute = r;
          passVias(r, r.stops.length, this.viasOfRoute, this.pieceOnMap, (net > 0 ? t.bogies[0] : t.bogies[t.bogies.length - 1]).pieceId);
          this.viaRoute = null;
        }
      }
      const lineId = this.lineIdOf.get(engine);
      const line = lineId === undefined ? undefined : this.lines.get(lineId);
      if (on) {
        // Come to it (for spacing: the first here goes first).
        if (!r.at && line) this.spacing.arrived(line.id, stopsKey(line), engine, r.next % r.stops.length, this.host.ticksRun());
        // Called home (the Telegraph) and home now: it stops here, its levers off, till the player sends it on.
        if (!r.at && this.homeCalls.get(engine) === stop.depotId) {
          this.homeCalls.delete(engine);
          for (const car of found.train.cars) if (car.kind === "engine") this.sim.setLever(car.id, 0);
          this.cameHome.push(engine);
        }
        r.at = true;
      } else if (r.at) {
        // Left it: on past it, and past any stops after it at the same depot (they were the same visit).
        r.at = false;
        this.host.nextMoved();
        if (line) this.spacing.departed(line.id, stopsKey(line), engine, r.next % r.stops.length, this.host.ticksRun());
        for (let k = 0; k < r.stops.length; k++) {
          r.next = (r.next + 1) % r.stops.length;
          if (r.stops[r.next].depotId !== stop.depotId) break;
        }
        resetVias(r);
      }
    }
  }
}
