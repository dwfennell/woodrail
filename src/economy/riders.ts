/**
 * Passengers: the people riding coaches (`Riders`, by car id), who gets off and on at a stop (`alightWho`, `boardWho`),
 * the places people at a stop want (`placeKey`, each stop's reach and the dealing of places to newcomers), and what
 * kind of rider stop a depot is (a lookout, a metro stop, its quarter). Split out of `Economy` (economy.ts), which keeps
 * the public calls and hands them on; its service still moves the riders (`ridersStep`) and pays their fares.
 */
import { isSecretKit, LOOKOUT_KIT, METRO_KIT, OBSERVATORY_KIT, type Layout } from "../track";
import type { Sim, Train } from "../sim";
import type { DepotState, Route, RouteStopDef } from "./economy";

/** Most riders waiting in an airport's lounge for a plane (Game mode: src/game/airports.ts). Full, coaches keep them. */
export const AIRPORT_LOUNGE = 12;
/** Seats on the airship at a mooring mast (Game mode: src/game/airship.ts): riders board till it's full. */
export const AIRSHIP_SEATS = 8;

/** How many riders can wait at an airport or a mast (0: anything else). */
export function loungeCap(d: Pick<DepotState, "role">): number {
  return d.role === "airport" ? AIRPORT_LOUNGE : d.role === "mast" ? AIRSHIP_SEATS : 0;
}

/**
 * People riding a coach: how many, and the station (depot id) they got on at. Riders who got on with a place to go
 * (spec 2026-11-15-passenger-destinations.md) have `to` and `froms`, one each per rider: the place they want (a place
 * key, `ANYWHERE` for anywhere) and the stop they got on at (`from` is then the first's). Without them, all `count`
 * got on at `from` and want anywhere (an old save, a test's `setRiders`).
 */
export interface Riders {
  count: number;
  from: number;
  /** They've been over a bridge or along a hilltop on this ride (an observation car's riders pay more: `markScenic`). */
  scenic?: boolean;
  to?: number[];
  froms?: number[];
}

/** A rider who wants anywhere: on at any coach going to a town, off at the first other town (as before destinations). */
export const ANYWHERE = -1;

/** Is this a stop where riders get on and off: a town's station or halt, or an airport? */
export function riderStop(d: Pick<DepotState, "role">): boolean {
  return d.role === "town" || d.role === "airport" || d.role === "mast";
}

/** The "town" a rider stop is for: its town's id, or for an airport its own (no town's: −2 less its depot id). */
function stopTown(d: Pick<DepotState, "role" | "townId" | "id">): number {
  return d.role === "airport" || d.role === "mast" ? -2 - d.id : d.townId;
}

/** What the passengers need of the economy. */
export interface PassengerHost {
  readonly layout: Layout;
  readonly sim: Sim;
  /** The depots by id (the economy's own list). */
  readonly depots: readonly DepotState[];
  /** Engine car id → its train's route (the economy's own map). */
  readonly routes: ReadonlyMap<number, Route>;
  liveDepot(id: number): DepotState | undefined;
  routeOfCar(carId: number): Route | null;
  routeOfTrain(train: Train): Route | null;
  isHalt(d: DepotState): boolean;
  /** Does a routed train drop riders at depot `d` now (`StopPlan.dropsAt`, no kind)? */
  dropsRiders(route: Route, d: DepotState): boolean;
  /** What a line's later stops are, from stop `i`, for riders (`StopPlan.laterOf`): a town among them, and their places. */
  laterOf(stops: readonly RouteStopDef[], i: number): { readonly town: boolean; readonly places: readonly number[] };
  /** A coach's riders changed (`Economy.loadsVersion`). */
  loaded(): void;
}

const NO_RIDERS: Riders = { count: 0, from: -1 };
const NO_PLACES: readonly number[] = [];

export class Passengers {
  constructor(private readonly host: PassengerHost) {}

  /** Coach car id → the people riding it. (Not private: the economy's service moves them, and `prune` forgets them.) */
  readonly riders = new Map<number, Riders>();

  ridersOf(carId: number): Readonly<Riders> {
    return this.riders.get(carId) ?? NO_RIDERS;
  }

  /** Put people straight onto a coach (saves, tests): `count` who got on at depot `from`. */
  setRiders(carId: number, count: number, from: number): void {
    this.host.loaded();
    if (count <= 0) this.riders.delete(carId);
    else {
      // (Riders getting off or on keep the view the coach has had: not saved, a load starts the ride's view afresh.)
      const scenic = this.riders.get(carId)?.scenic;
      this.riders.set(carId, scenic ? { count, from, scenic } : { count, from });
    }
  }

  /** The people on this coach have had a view (over a bridge, along a hilltop): see `Riders.scenic`. */
  markScenic(carId: number): void {
    const r = this.riders.get(carId);
    if (r && !r.scenic) r.scenic = true;
  }

  /**
   * Seats in a car (Game mode sets it: coaches by their look). Null, or 0 seats: it carries no one, and trains don't
   * stop at stations for it (Sandbox).
   */
  seatsOf: ((carId: number) => number) | null = null;

  /**
   * Would someone on this coach get off here (see `alightWho`)?
   */
  canAlight(d: DepotState, carId: number): boolean {
    return this.alightWho(d, carId) >= 0;
  }

  /**
   * Which rider on this coach gets off here (an index into its riders), or −1: one whose place this stop is, or one who
   * wants anywhere at a town's stop other than the one they got on in (a lookout: from any town but a lookout), with
   * room in an airport's or a mast's lounge, and the train's route dropping riders here.
   */
  alightWho(d: DepotState, carId: number): number {
    const r = this.riders.get(carId);
    if (!r || !riderStop(d)) return -1;
    if ((d.role === "airport" || d.role === "mast") && d.flyers >= loungeCap(d)) return -1;
    const route = this.host.routeOfCar(carId);
    if (route && !this.host.dropsRiders(route, d)) return -1;
    const here = this.placeKey(d);
    const lookout = this.isLookout(d);
    for (let i = 0; i < r.count; i++) {
      const to = r.to ? r.to[i] : ANYWHERE;
      if (to === here) return i;
      // (Someone whose place the train doesn't go to now, its line edited or its route taken off, wants anywhere: off
      // at the next other town, not carried round for ever.)
      if (to !== ANYWHERE && route && this.routeGoesTo(route, to)) continue;
      const from = r.froms ? r.froms[i] : r.from;
      // (A lookout takes riders from any town, its own too, for the view; none got on at a lookout. Else, a town's
      // halts are its stops too: no one gets off in the town they got on in. An airport is a "town" of its own.)
      if (lookout ? !this.isLookout(this.host.depots[from]) : this.quarterOf(from) !== this.quarterOf(d.id)) return i;
    }
    return -1;
  }

  /** Does a route stop at a place (`placeKey`) to set riders down there? */
  private routeGoesTo(route: Route, key: number): boolean {
    for (const s of route.stops) {
      if (s.action === "pick") continue;
      const d = this.host.liveDepot(s.depotId);
      if (d && riderStop(d) && this.placeKey(d) === key) return true;
    }
    return false;
  }

  /** Would someone waiting here get on this coach (see `boardWho`)? */
  canBoard(d: DepotState, carId: number): boolean {
    return this.boardWho(d, carId) >= 0;
  }

  /**
   * Which of the people waiting here gets on this coach (an index into `d.wants`), or −1. A free seat, and: on a
   * routed train, someone whose place is one of the places the line's later stops drop riders at (or who wants
   * anywhere, with a town later on); on a hand-run train, only someone who wants anywhere (no one knows where it goes).
   */
  boardWho(d: DepotState, carId: number): number {
    if (!riderStop(d) || d.waiting <= 0 || !this.seatsOf) return -1;
    const r = this.riders.get(carId);
    if ((r?.count ?? 0) >= this.seatsOf(carId)) return -1;
    this.dealPlaces(d);
    const route = this.host.routeOfCar(carId);
    if (!route) {
      const w = d.wants.indexOf(ANYWHERE);
      return w < d.waiting ? w : -1;
    }
    const n = route.stops.length;
    let pick = false;
    for (let k = 0; k < n; k++) {
      const i = (route.next + k) % n;
      const s = route.stops[i];
      if (s.depotId !== d.id) break;
      if (s.action === "drop") continue;
      const later = this.host.laterOf(route.stops, i);
      if (s.action === "pick") pick = true;
      if (!later.town && s.action !== "pick") continue;
      for (let w = 0; w < d.waiting; w++) {
        const want = d.wants[w];
        if (want === ANYWHERE ? later.town : later.places.includes(want)) return w;
      }
    }
    // (Told to pick up here with no town later on: as before, anyone who wants anywhere.)
    if (pick) {
      const w = d.wants.indexOf(ANYWHERE);
      if (w >= 0 && w < d.waiting) return w;
    }
    return -1;
  }

  /**
   * A rider stop's place: what people say they're going to (spec 2026-11-15-passenger-destinations.md). A town's
   * station and halts are its town (its id); a metro stop is its own quarter, a lookout, an observatory, a found
   * secret's halt, an airport and a mast each a place of their own (−2 − the depot's id).
   */
  placeKey(d: DepotState): number {
    return this.isLookout(d) ? -2 - d.id : this.quarterOf(d.id);
  }

  /**
   * How strongly a place draws people (Game mode sets it: src/game/passengers.ts `placePull`); null: all alike.
   */
  pullOf: ((key: number) => number) | null = null;

  /** Each rider stop's reach: the places a coach on a line can take its people to (see `refreshReach`), by depot id. */
  private readonly reach = new Map<number, number[]>();
  /** How many newcomers each rider stop has dealt each place since its reach last changed, by depot id then place. */
  private readonly dealt = new Map<number, Map<number, number>>();

  /** The places people at this stop may want (empty: nothing in reach, they want anywhere). */
  placesFrom(d: DepotState): readonly number[] {
    return this.reach.get(d.id) ?? NO_PLACES;
  }

  /**
   * Work out each rider stop's reach: the places of the later stops, round the line, of every routed train with a seat
   * whose stop here picks riders up. A stop whose reach changed starts dealing afresh, and its people who want a place
   * no longer in reach (or anywhere, now there's somewhere) are dealt again. Called about once a second (Game mode's
   * `peopleArrive`): a few routes × stops, allocating only when a reach changes.
   */
  refreshReach(): void {
    const next = this.reachScratch;
    for (const list of next.values()) list.length = 0;
    if (this.seatsOf)
      for (const [engine, route] of this.host.routes) {
        const found = this.host.sim.findCar(engine);
        if (!found || this.host.routeOfTrain(found.train) !== route) continue;
        let seats = false;
        for (const c of found.train.cars) if (c.kind === "passenger" && this.seatsOf(c.id) > 0) seats = true;
        if (!seats) continue;
        const stops = route.stops;
        for (let i = 0; i < stops.length; i++) {
          const s = stops[i];
          const d = this.host.liveDepot(s.depotId);
          if (!d || !riderStop(d) || s.action === "drop") continue;
          const here = this.placeKey(d);
          let list = next.get(d.id);
          if (!list) next.set(d.id, (list = []));
          for (const key of this.host.laterOf(stops, i).places) if (key !== here && !list.includes(key)) list.push(key);
        }
      }
    for (const d of this.host.depots) {
      if (!riderStop(d)) continue;
      const now = next.get(d.id) ?? NO_PLACES;
      const was = this.reach.get(d.id) ?? NO_PLACES;
      if (now.length === was.length && now.every((k) => was.includes(k))) continue;
      if (now.length === 0) this.reach.delete(d.id);
      else this.reach.set(d.id, [...now]);
      this.dealt.delete(d.id);
      // Those who wanted somewhere no train goes now, or anywhere while there's somewhere, are dealt a place again.
      const reach = this.placesFrom(d);
      for (let w = 0; w < d.wants.length; w++) {
        const want = d.wants[w];
        if (reach.length === 0 ? want !== ANYWHERE : !reach.includes(want)) d.wants[w] = this.deal(d);
      }
      this.host.loaded();
    }
    for (const d of this.host.depots) if (riderStop(d)) this.dealPlaces(d);
  }
  private readonly reachScratch = new Map<number, number[]>();

  /** Keep `d.wants` in step with `d.waiting`: newcomers dealt a place (`deal`), leavers' places dropped from the end. */
  dealPlaces(d: DepotState): void {
    if (d.wants.length > d.waiting) d.wants.length = Math.max(0, d.waiting);
    while (d.wants.length < d.waiting) d.wants.push(this.deal(d));
  }

  /**
   * The place for this stop's next newcomer: of its reach, the one furthest behind its share by pull (a weighted round,
   * no dice: the same on every replay); `ANYWHERE` with nothing in reach.
   */
  private deal(d: DepotState): number {
    const reach = this.placesFrom(d);
    if (reach.length === 0) return ANYWHERE;
    let dealt = this.dealt.get(d.id);
    if (!dealt) this.dealt.set(d.id, (dealt = new Map()));
    let best = reach[0];
    let score = Infinity;
    for (const key of reach) {
      const pull = Math.max(0.01, this.pullOf?.(key) ?? 1);
      const s = ((dealt.get(key) ?? 0) + 1) / pull;
      if (s < score) {
        score = s;
        best = key;
      }
    }
    dealt.set(best, (dealt.get(best) ?? 0) + 1);
    return best;
  }

  /** A rider's place (`placeKey`) as a depot for the history: a town's station, a place's own depot; −1 anywhere. */
  placeDepot(place: number): number {
    if (place === ANYWHERE) return -1;
    if (place <= -2) return this.host.depots[-2 - place] ? -2 - place : -1;
    for (const d of this.host.depots) if (d && d.role === "town" && d.townId === place && !this.host.isHalt(d)) return d.id;
    return -1;
  }

  /** How many riders on this coach got on at `from`. */
  ridersFrom(carId: number, from: number): number {
    const r = this.riders.get(carId);
    if (!r) return 0;
    if (!r.froms) return r.from === from ? r.count : 0;
    let n = 0;
    for (const f of r.froms) if (f === from) n++;
    return n;
  }

  /** The places this coach's riders want, each with how many (for its card). */
  ridersByPlace(carId: number): Map<number, number> {
    const out = new Map<number, number>();
    const r = this.riders.get(carId);
    if (!r) return out;
    for (let i = 0; i < r.count; i++) {
      const key = r.to ? r.to[i] : ANYWHERE;
      out.set(key, (out.get(key) ?? 0) + 1);
    }
    return out;
  }

  /** Put riders with places onto a coach (saves, tests): one each per rider, the stop they got on at and their place. */
  setTrips(carId: number, froms: readonly number[], to: readonly number[]): void {
    this.host.loaded();
    const n = Math.min(froms.length, to.length);
    if (n <= 0) {
      this.riders.delete(carId);
      return;
    }
    const scenic = this.riders.get(carId)?.scenic;
    this.riders.set(carId, { count: n, from: froms[0], ...(scenic ? { scenic } : {}), to: to.slice(0, n), froms: froms.slice(0, n) });
  }

  /** One rider off this coach: the `i`th. */
  takeRider(carId: number, i: number): void {
    const r = this.riders.get(carId);
    if (!r) return;
    if (!r.to || !r.froms) return this.setRiders(carId, r.count - 1, r.from);
    r.to.splice(i, 1);
    r.froms.splice(i, 1);
    this.setTrips(carId, r.froms, r.to);
  }

  /** One rider onto this coach, from stop `from`, for `place`. */
  addRider(carId: number, from: number, place: number): void {
    const r = this.riders.get(carId);
    // (Riders who want anywhere, all from one stop: a count, as before places, with no lists.)
    if (place === ANYWHERE && (!r || (!r.to && r.from === from))) return this.setRiders(carId, (r?.count ?? 0) + 1, from);
    const to = r ? (r.to ?? new Array<number>(r.count).fill(ANYWHERE)) : [];
    const froms = r ? (r.froms ?? new Array<number>(r.count).fill(r.from)) : [];
    to.push(place);
    froms.push(from);
    this.setTrips(carId, froms, to);
  }

  /**
   * Is this a lookout halt's stop (`LOOKOUT_KIT`), or an observatory's (`OBSERVATORY_KIT`): a destination for riders
   * from anywhere, where no one lives?
   */
  isLookout(d: DepotState | undefined): boolean {
    if (!d || d.role !== "town") return false;
    const type = this.host.layout.getPiece(d.pieceId)?.type;
    // (And a found secret's halt: the lookout's kind of stop, for tourists. src/game/secrets.ts.)
    return type === LOOKOUT_KIT || type === OBSERVATORY_KIT || (!!type && isSecretKit(type));
  }

  /** Is this a metro stop's depot (`METRO_KIT`): a quarter of its town of its own? */
  isMetro(d: DepotState | undefined): boolean {
    return !!d && d.role === "town" && this.host.layout.getPiece(d.pieceId)?.type === METRO_KIT;
  }

  /**
   * The part of a town a passenger stop serves, by its depot id: its town's id for its station and halts; a metro stop
   * its own quarter (−2 − its id). Riders get off only in another quarter: across a city by metro pays a fare.
   */
  private quarterOf(depotId: number): number {
    const d = this.host.depots[depotId];
    if (!d) return -1;
    // (An airport's riders are no town's: its own, as `stopTown`.)
    return this.isMetro(d) ? -2 - d.id : stopTown(d);
  }

  /** Forget the riders of coaches no longer on the map. */
  prune(): void {
    for (const id of this.riders.keys()) if (!this.host.sim.findCar(id)) this.riders.delete(id);
  }
}
