/**
 * The intent rules for routed trains: what a train on a line drops (`dropsAt`) and picks up (`picksAt`) at a stop, by
 * what its later stops take (`Later`, `laterOf`, kept per stop list), the room those stops have for a good
 * (`roomAhead`, `roomCount`, warehouses as buffers: `bufferRoom`, `bufferAt`, `buffersAt`), a stop's Only drop and
 * "Wait here till full" (`onlyDropsAt`, `waitFillAt`), a line's plan stop by stop for its card (`routePlan`), and why
 * a train won't load a good at a stop of its line, for its engine card (`notLoadingAt`).
 * Split out of `Economy` (economy.ts), which owns one and asks it; it changes nothing but its own caches.
 */
import { CARGO, CARGO_KINDS, canCarry, POSTAL, type CargoKind } from "./cargo";
import type { Sim, Train } from "../sim";
import { capAt, RECIPES } from "./production";
import { riderStop } from "./riders";
import { stockLevel, storeLetsIn, storeLetsOut, storeListed } from "./store-mode";
import type { CarCargo, DepotState, NotLoading, Route, RouteStopDef, TakerRoom } from "./economy";

/** What the intent rules read of the economy: made once, in its constructor (the depots passed by reference). */
export interface StopPlanHost {
  readonly sim: Sim;
  /** The depots by id (holes for those taken up). */
  readonly depots: readonly DepotState[];
  /** Goods landed on each depot by boats, by cargo index. */
  readonly landed: ReadonlyMap<number, Int32Array>;
  /** The layout's `piecesVersion` (pieces added or taken up). */
  piecesVersion(): number;
  /** The mode's rules, as set on the economy now (`Economy.accepts`, `reserved`, `owes`). */
  accepts(): ((d: DepotState, kind: CargoKind) => boolean) | null;
  reserved(): ((kind: CargoKind) => boolean) | null;
  owes(): ((kind: CargoKind) => number) | null;
  /** The counters `laterOf` is kept by: a route set or a depot's Automatic changed; what's wanted changed. */
  stopsStamp(): number;
  wantsStamp(): number;
  liveDepot(id: number): DepotState | undefined;
  takesNow(d: DepotState, kind: CargoKind): boolean;
  stockOver(d: DepotState, kind: CargoKind): number;
  stockShort(d: DepotState, kind: CargoKind): number;
  peopleOnly(d: DepotState): boolean;
  givesAt(d: DepotState): readonly CargoKind[];
  onBoard(train: Train, kind: CargoKind): number;
  /** A riders' stop's place (`Economy.placeKey`). */
  placeKey(d: DepotState): number;
  routeOfTrain(train: Train): Route | null;
  carTakes(carId: number, kind: CargoKind): boolean;
  /** Is this depot making goods now (`Economy.working`)? */
  working(d: DepotState): boolean;
  cargoOf(carId: number): CarCargo;
  /** The line a train runs, or −1; and the loads its trains set down lately (`Economy.lineLoadsLately`). */
  lineOfTrain(train: Train): number;
  lineLoadsLately(lineId: number): number;
}

/**
 * What a line's later stops take, seen from one of its stops: the line's other stops, round the line from it, leaving
 * out every stop at its own depot (a line doesn't pick up at A what only A takes). Cargo bitmasks by cargo index.
 * Only stops that may drop (not "pick") at automatic depots still on the map count. See `StopPlan.laterOf`.
 */
export interface Later {
  /** Goods some later stop takes, a warehouse counting (it keeps whatever it's given). */
  takes: number;
  /** Goods some later stop other than a warehouse takes: somewhere they're used. */
  uses: number;
  /**
   * Goods the line's other stops give (an industry's by its recipe, a harbour's quay any): a store's line that brings
   * them in itself gets only its stock over its level (`StopPlan.picksAt`), so it fills before it passes them on.
   */
  feeds: number;
  /** Goods a later store has a stock level for (`DepotState.stock`): a store with more than its own may pass the extra on. */
  stocks: number;
  /** Goods a later workshop takes (it has the first claim on them while they're `reserved`). */
  shop: number;
  /**
   * Goods a later school set to Research first (`takesAll`) takes (what its research still lacks) before any later stop
   * but a town's or a workshop's does: a town or a workshop leaves them on the train for it (`keptForSchool`).
   */
  school: number;
  /** A later stop is a town's station (riders have somewhere to get off). */
  town: boolean;
  /** The places (`Economy.placeKey`) of the later stops riders get off at, each once. */
  places: number[];
  /** Goods some later town takes (it wants them): a school takes only its share of them (`SCHOOL_SHARE`). */
  towns: number;
  /**
   * Goods some later town takes, or a later school left sharing (not `takesAll`) whose research lacks them: a workshop
   * set to share keeps only its part of them (`shopKeeps`) and leaves the rest on the train.
   */
  sharers: number;
}

/** `Later` for each stop of one stop list, and what it was worked out from (see `StopPlan.laterOf`). */
interface LaterCache {
  stamp: number;
  wants: number;
  accepts: ReturnType<StopPlanHost["accepts"]>;
  pieces: number;
  readonly at: Later[];
}

/** Every good a harbour's quay may give (what boats land there), as a cargo bitmask. */
const ALL_GOODS_MASK = CARGO_KINDS.reduce((m, k) => (POSTAL.has(k) ? m : m | (1 << CARGO[k].index)), 0);

/** Has this train a sorting van (Sorting van: its mail is post by the next stop)? */
export const sortsMail = (train: Train): boolean => train.cars.some((c) => c.kind === "sortvan");

export class StopPlan {
  private readonly sim: Sim;
  private readonly depots: readonly DepotState[];
  private readonly landed: ReadonlyMap<number, Int32Array>;
  /** Each stop list's `Later`s (see `laterOf`), and the counters they're keyed on. */
  private readonly laterCache = new WeakMap<readonly RouteStopDef[], LaterCache>();

  constructor(private readonly host: StopPlanHost) {
    this.sim = host.sim;
    this.depots = host.depots;
    this.landed = host.landed;
  }

  /** The mode's rules, as the economy has them now. */
  private get accepts(): ((d: DepotState, kind: CargoKind) => boolean) | null {
    return this.host.accepts();
  }
  private get reserved(): ((kind: CargoKind) => boolean) | null {
    return this.host.reserved();
  }
  private get owes(): ((kind: CargoKind) => number) | null {
    return this.host.owes();
  }

  /**
   * The intent rules: does a routed train drop `kind` (null: riders getting off) at depot `d` now? Only at the stop
   * it's heading for, with any stops right after it at the same depot (one visit), so goods for a later stop aren't
   * dropped at another on the way. "drop" drops everything; "pick" nothing. "auto" (and "both", which the engine card
   * shows as Automatic; see `Later`):
   * - at a warehouse (`routedOnly`) or a harbour (they take everything), only goods no later stop other than a
   *   warehouse uses (the rest ride on to where they're wanted: planks for a later town aren't sold at the quay);
   * - elsewhere, whatever the depot takes (`canUnload` has checked), but not, at a town, goods a later workshop takes
   *   while they're `reserved` (the workshop's first claim);
   * - riders get off at any town's station.
   */
  dropsAt(route: Route, d: DepotState, kind: CargoKind | null): boolean {
    const n = route.stops.length;
    for (let k = 0; k < n; k++) {
      const i = (route.next + k) % n;
      const s = route.stops[i];
      if (s.depotId !== d.id) return false;
      if (s.action === "drop") return true;
      if (s.action === "pick") continue;
      if (kind === null) return true;
      const bit = 1 << CARGO[kind].index;
      const later = this.laterOf(route.stops, i);
      if (RECIPES[d.role].routedOnly || d.role === "harbour") {
        if (!(later.uses & bit)) return true;
      } else if (!(d.role === "town" && later.shop & bit && this.reserved?.(kind))) return true;
    }
    return false;
  }

  /**
   * The intent rules: does a routed train pick up `kind` (null: riders getting on) at depot `d` now? As `dropsAt`,
   * only on its visit to the stop it's heading for. "pick" picks up everything (but at a warehouse, not where it
   * drops too: it would take back what it left); "drop" nothing. "auto" (and "both"): only what a later stop takes (at
   * a warehouse, what a later stop other than a warehouse uses, so two warehouses don't hand goods back and forth; a
   * harbour's landed goods by the normal rule); riders only with a town's station later on. Given the train, an "auto"
   * stop picks up a good only while those later stops have room for more of it than the train has on board
   * (`roomAhead`): grain isn't carried round for a mill that's full (it waits at the farm for the next lap).
   */
  picksAt(route: Route, d: DepotState, kind: CargoKind | null, train: Train | null = null, sorts = !!train && sortsMail(train)): boolean {
    const routedOnly = RECIPES[d.role].routedOnly;
    // (A train with a sorting van takes mail where a later stop takes post: it's post by the time it gets there.)
    if (kind === "mail" && sorts) kind = "post";
    const n = route.stops.length;
    let pick = false;
    let drop = false;
    for (let k = 0; k < n; k++) {
      const i = (route.next + k) % n;
      const s = route.stops[i];
      if (s.depotId !== d.id) break;
      if (s.action === "pick") pick = true;
      if (s.action === "drop") drop = true;
      if (s.action === "pick" || s.action === "drop") continue;
      const later = this.laterOf(route.stops, i);
      if (kind !== null && routedOnly) {
        // A store gives a good to later stops that use it, and its stock over its level to a later store short of its
        // own. A line that brings the good here itself gets only what's over the level: the store
        // fills first, as a stop that uses it would (spec 2026-11-30-stock-levels.md).
        const bit = 1 << CARGO[kind].index;
        const over = this.host.stockOver(d, kind) > 0;
        const users = !!(later.uses & bit) && (over || !(later.feeds & bit));
        const stores = over && !!(later.stocks & bit);
        if ((users || stores) && (!train || this.roomAhead(route.stops, i, kind, train, true, users, stores))) return true;
        continue;
      }
      if (kind === null ? later.town : later.takes & (1 << CARGO[kind].index) && (!train || this.roomAhead(route.stops, i, kind, train))) return true;
    }
    return pick && !(routedOnly && drop);
  }

  /**
   * Have the stops after stop `i` of a line (round it, as `laterOf` counts them) room now for more of `kind` than this
   * train has on board? Each depot that would take it from the train there is counted once, at the moment of loading:
   * a town (or a school) the mode says still wants it counts as room (it takes what it wants even with its platform's
   * pile full); any other depot its pile's room (`capAt` less the pile), and for a good it takes only while owed, no
   * more than is owed (`owes`). A halt, or a depot with that good landed on it, counts none; from a warehouse, only
   * depots that use it count (as `picksAt` has it). A warehouse or a harbour counts only where the train would drop it
   * there (`dropsAt`: no stop after it uses it but this one, which gave it): grain isn't loaded for a harbour's quay
   * while the mill on the way back is full (QA, the goals play-through: the hoppers rode round with it).
   * Other trains on the line aren't counted. Cheap: one pass over the stops, run only as a crane would load (at a
   * stop, a unit at a time), with `laterOf` cached (a second pass only past a warehouse or a harbour).
   */
  roomAhead(stops: readonly RouteStopDef[], i: number, kind: CargoKind, train: Train, buffers = true, users = true, stores = false): boolean {
    const need = this.host.onBoard(train, kind);
    const room = this.roomCount(stops, i, kind, need, users, stores);
    if (room > need) return true;
    // (The stops that use it full: a warehouse on the way that would pass it on keeps what they can't take, up to its
    // cap. The users first, so a warehouse never fills while they have room. The user, 2026-11-27: "shouldn't we fill
    // the bakery and then start filling the warehouse?")
    return buffers && room + this.bufferRoom(stops, i, kind, need - room) > need;
  }

  /**
   * The room the stops after stop `i` (round the line) that take `kind` from this train and keep it have for it, as
   * `roomAhead` counts them, each depot once; Infinity for a town or a school the mode says still wants it. Stops
   * counting once past `limit`.
   */
  roomCount(stops: readonly RouteStopDef[], i: number, kind: CargoKind, limit: number, users = true, stores = false): number {
    const n = stops.length;
    const fromStore = RECIPES[this.depots[stops[i].depotId]?.role ?? "town"].routedOnly;
    if (this.roomMark.length < this.depots.length) this.roomMark = new Int32Array(this.depots.length + 8);
    const mark = ++this.roomStamp;
    let room = 0;
    for (let k = 1; k < n; k++) {
      const j = (i + k) % n;
      const d = this.roomTaker(stops, i, j, kind, fromStore, stores);
      if (!d || this.roomMark[d.id] === mark) continue;
      // (From a store: users only when it gives to them, stores only when it gives them its stock over its level.)
      if (fromStore && (RECIPES[d.role].routedOnly ? !stores : !users)) continue;
      this.roomMark[d.id] = mark;
      if (this.accepts && (d.role === "town" || d.role === "school")) return Infinity;
      // (A store with a stock level asks for what it's short of it: `stockShort`.)
      const here = RECIPES[d.role].routedOnly && d.stock[CARGO[kind].index] > 0 ? this.host.stockShort(d, kind) : this.roomAt(d, kind);
      if (here > 0) room += here;
      if (room > limit) return room;
    }
    return room;
  }

  /**
   * The room the buffers after stop `i` have for `kind`: warehouses later on the line that take it but would pass it
   * on to a later stop that uses it (`bufferAt`), each once; stops counting once past `limit`. None from a warehouse
   * (goods aren't handed from warehouse to warehouse).
   */
  private bufferRoom(stops: readonly RouteStopDef[], i: number, kind: CargoKind, limit: number): number {
    if (RECIPES[this.depots[stops[i].depotId]?.role ?? "town"].routedOnly) return 0;
    const n = stops.length;
    // (`roomCount`'s mark, just set: a warehouse it counted isn't counted twice.)
    const mark = this.roomStamp;
    let room = 0;
    for (let k = 1; k < n; k++) {
      const d = this.bufferAt(stops, i, (i + k) % n, kind);
      if (!d || this.roomMark[d.id] === mark) continue;
      this.roomMark[d.id] = mark;
      const here = this.roomAt(d, kind);
      if (here > 0) room += here;
      if (room > limit) return room;
    }
    return room;
  }

  /**
   * Stop `j`'s depot, if it's a buffer for `kind` picked up at stop `i`: a warehouse at an Automatic stop that takes
   * it now but would pass it on to a later stop that uses it (so `roomTaker` doesn't count it). It keeps what those
   * stops have no room for (`buffersAt`), and gives it back to a train for them when they have (`picksAt`).
   */
  bufferAt(stops: readonly RouteStopDef[], i: number, j: number, kind: CargoKind): DepotState | null {
    const s = stops[j];
    if (s.depotId === stops[i].depotId || s.action === "pick" || s.action === "drop") return null;
    const d = this.host.liveDepot(s.depotId);
    if (!d || d.role !== "warehouse" || !d.auto || !this.host.takesNow(d, kind)) return null;
    const index = CARGO[kind].index;
    if ((this.landed.get(d.id)?.[index] ?? 0) > 0 || (this.accepts && !this.accepts(d, kind))) return null;
    return this.laterOf(stops, j).uses & (1 << index) && this.usedAfter(stops, j, kind, stops[i].depotId) ? d : null;
  }

  /**
   * Does this train leave some of its `kind` at warehouse `d`, the stop it's at, as a buffer: an Automatic stop there
   * that would pass the good on to a later stop that uses it, while the train has more on board than the stops after
   * it have room for? It leaves only the extra: the users first.
   */
  buffersAt(route: Route, d: DepotState, kind: CargoKind, carId: number): boolean {
    if (d.role !== "warehouse") return false;
    const n = route.stops.length;
    const i = Number.isInteger(route.next) ? route.next % n : 0;
    const s = route.stops[i];
    if (!s || s.depotId !== d.id || (s.action !== "auto" && s.action !== "both")) return false;
    const found = this.sim.findCar(carId);
    if (!found) return false;
    const aboard = this.host.onBoard(found.train, kind);
    // (A later store short of its stock level counts: what it took here for that store isn't left back.)
    return this.roomCount(route.stops, i, kind, aboard, true, true) < aboard;
  }

  /**
   * Stop `j`'s depot, if `roomAhead` counts it as a taker of `kind` picked up at stop `i` (`fromStore`: stop `i` is a
   * warehouse's or a landing's): it takes it now, from this train, and keeps it (a warehouse that would pass it on to a
   * later stop that uses it doesn't: the train carries it on there).
   */
  roomTaker(stops: readonly RouteStopDef[], i: number, j: number, kind: CargoKind, fromStore: boolean | undefined, toStores = false): DepotState | null {
    const s = stops[j];
    if (s.depotId === stops[i].depotId || s.action === "pick") return null;
    const d = this.host.liveDepot(s.depotId);
    if (!d || !d.auto || !this.host.takesNow(d, kind)) return null;
    const index = CARGO[kind].index;
    // (Store to store: only a store short of its stock level takes the extra. Goods aren't otherwise handed between them.)
    if (fromStore && RECIPES[d.role].routedOnly) return toStores && this.host.stockShort(d, kind) > 0 ? d : null;
    if (this.host.peopleOnly(d) || (this.landed.get(d.id)?.[index] ?? 0) > 0) return null;
    if (this.accepts && !this.accepts(d, kind)) return null;
    // (A store short of its stock level wants the good, as a stop that uses it does: it counts what it's short of.)
    if (RECIPES[d.role].routedOnly && d.stock[index] > 0 && this.host.stockShort(d, kind) > 0) return d;
    if ((RECIPES[d.role].routedOnly || d.role === "harbour") && s.action !== "drop" && this.laterOf(stops, j).uses & (1 << index) && this.usedAfter(stops, j, kind, stops[i].depotId)) return null;
    return d;
  }

  /** How much more of `kind` depot `d` has room for now (`capAt` less its pile; a good it takes only while owed, no more than is owed). */
  roomAt(d: DepotState, kind: CargoKind): number {
    const here = capAt(d) - d.piles[CARGO[kind].index];
    return !RECIPES[d.role].takes.includes(kind) && this.owes ? Math.min(here, this.owes(kind)) : here;
  }

  /**
   * Does a stop after stop `j` (round the line, as `Later.uses` counts them) use `kind`, other than at `j`'s depot, at
   * warehouses, and at depot `but` (where the train got it: it isn't taken back there)?
   */
  private usedAfter(stops: readonly RouteStopDef[], j: number, kind: CargoKind, but: number): boolean {
    const n = stops.length;
    for (let k = 1; k < n; k++) {
      const s = stops[(j + k) % n];
      if (s.depotId === stops[j].depotId || s.depotId === but || s.action === "pick") continue;
      const d = this.host.liveDepot(s.depotId);
      if (!d || !d.auto || RECIPES[d.role].routedOnly) continue;
      if (this.host.takesNow(d, kind) && (!this.accepts || this.accepts(d, kind))) return true;
    }
    return false;
  }
  /**
   * A line's plan, stop by stop: the goods a train on it picks up and drops there, as the intent rules have it
   * (`picksAt`, `dropsAt`; what each depot takes and gives, the stop's Only drop or Only pick up, what later stops take
   * or use, warehouses keeping what no later stop uses). Drops list only goods picked up somewhere on the line. Not
   * counted: room (`roomAhead`: an Automatic stop picks up only while a later stop has room) and the workshop's claim
   * on planks at a town; nor riders. For the route card (built when `plansVersion` changes, never per frame).
   * `notDrops` / `notPicks`: goods the stop would drop or pick up but for a warehouse's own setting (`StoreMode`: the
   * stricter rule wins), for the card to say so: drops of goods picked up on the line; picks of goods it holds or lists.
   */
  routePlan(stops: readonly RouteStopDef[]): { picks: CargoKind[]; drops: CargoKind[]; notPicks: CargoKind[]; notDrops: CargoKind[]; passes: CargoKind[] }[] {
    const n = stops.length;
    const picks: number[] = [];
    // (Goods a town's recipe takes that the mode says it doesn't need now: they ride on past it, said on the line sheet.)
    const passes: number[] = [];
    const drops: number[] = [];
    const notPicks: number[] = [];
    const notDrops: number[] = [];
    const mask = (ks: readonly CargoKind[]) => ks.reduce((m, k) => m | (1 << CARGO[k].index), 0);
    for (let i = 0; i < n; i++) {
      const s = stops[i];
      const d = this.host.liveDepot(s.depotId);
      if (!d || !d.auto) {
        picks.push(0);
        drops.push(0);
        notPicks.push(0);
        notDrops.push(0);
        passes.push(0);
        continue;
      }
      const r = RECIPES[d.role];
      // What it takes and gives by its recipe and the mode (`raw`), and what its own store setting lets in and out.
      let rawTakes = 0;
      let refused = 0;
      for (const k of r.takes) {
        if (!this.accepts || this.accepts(d, k)) rawTakes |= 1 << CARGO[k].index;
        else if (d.role === "town") refused |= 1 << CARGO[k].index;
      }
      passes.push(s.action === "pick" ? 0 : refused);
      for (const k of r.owed ?? []) if (this.owes && this.owes(k) > 0) rawTakes |= 1 << CARGO[k].index;
      let rawGives = mask(this.host.givesAt(d));
      let lets = 0;
      let letsOut = 0;
      for (const k of CARGO_KINDS) {
        if (storeLetsIn(d, k)) lets |= 1 << CARGO[k].index;
        if (storeLetsOut(d, k)) letsOut |= 1 << CARGO[k].index;
      }
      // (A warehouse gives every good: only what it holds now; and, to say it's held back, what it lists.)
      let listed = 0;
      if (r.routedOnly) {
        rawGives &= mask(CARGO_KINDS.filter((k) => d.piles[CARGO[k].index] > 0));
        listed = mask(CARGO_KINDS.filter((k) => storeListed(d, k)));
      }
      const later = this.laterOf(stops, i);
      const keeps = r.routedOnly || d.role === "harbour";
      let pick: number;
      let drop: number;
      if (s.action === "drop") {
        pick = 0;
        drop = rawTakes;
      } else if (s.action === "pick") {
        // (Only pick up takes everything there.)
        pick = rawGives | listed;
        drop = 0;
      } else if (r.routedOnly) {
        // (A store: to later users, but only what's over its level on a line that brings the good itself; its extra to a
        // later store with a level; and it keeps what no later stop uses, and what it's set to keep stocked. Room isn't
        // counted, as elsewhere on the plan.)
        let level = 0;
        let over = 0;
        for (let c = 0; c < d.stock.length; c++) {
          if (d.stock[c] > 0) level |= 1 << c;
          if (d.piles[c] > d.stock[c]) over |= 1 << c;
        }
        pick = (rawGives | listed) & ((later.uses & (over | ~later.feeds)) | (later.stocks & over));
        drop = rawTakes & (~later.uses | level);
      } else {
        pick = (rawGives | listed) & later.takes;
        drop = keeps ? rawTakes & ~later.uses : rawTakes;
      }
      picks.push(pick & rawGives & letsOut);
      drops.push(drop & lets);
      notPicks.push(pick & ~letsOut);
      notDrops.push(drop & ~lets);
    }
    const carried = picks.reduce((m, p) => m | p, 0);
    const kinds = (m: number) => CARGO_KINDS.filter((k) => m & (1 << CARGO[k].index));
    return stops.map((_, i) => ({ picks: kinds(picks[i]), drops: kinds(drops[i] & carried), notPicks: kinds(notPicks[i]), notDrops: kinds(notDrops[i] & carried), passes: kinds(passes[i] & carried) }));
  }

  /** Which depots `roomAhead` has counted this call (by depot id: its stamp), so one twice on a line counts once. */
  private roomMark = new Int32Array(0);
  private roomStamp = 0;

  /** Is the stop a routed train is heading for (this visit) at this depot set to Only drop? */
  onlyDropsAt(route: Route, depotId: number): boolean {
    const n = route.stops.length;
    for (let k = 0; k < n; k++) {
      const s = route.stops[(route.next + k) % n];
      if (s.depotId !== depotId) return false;
      if (s.action === "drop") return true;
    }
    return false;
  }

  /** Does a routed train wait to fill at this depot: is the stop it's heading for (this visit) "Wait here till full"? */
  waitFillAt(route: Route, depotId: number): boolean {
    const n = route.stops.length;
    for (let k = 0; k < n; k++) {
      const s = route.stops[(route.next + k) % n];
      if (s.depotId !== depotId) return false;
      if (s.waitFill) return true;
    }
    return false;
  }

  /**
   * What a stop list's later stops take, from stop `i` (see `Later`). Worked out for the whole list at once and kept
   * until a route is set (a line edited), a depot's Automatic changes, a town is given goods (what it wants may
   * change), the mode's `accepts` changes, or pieces are added or taken up: otherwise a lookup.
   */
  laterOf(stops: readonly RouteStopDef[], i: number): Later {
    let c = this.laterCache.get(stops);
    if (!c || c.stamp !== this.host.stopsStamp() || c.wants !== this.host.wantsStamp() || c.accepts !== this.accepts || c.pieces !== this.host.piecesVersion() || c.at.length !== stops.length) {
      c = { stamp: this.host.stopsStamp(), wants: this.host.wantsStamp(), accepts: this.accepts, pieces: this.host.piecesVersion(), at: this.laterStops(stops) };
      this.laterCache.set(stops, c);
    }
    return c.at[i];
  }

  /** `Later` for every stop of a list: what each stop takes (stops × goods), then each stop's others (stops²). */
  private laterStops(stops: readonly RouteStopDef[]): Later[] {
    const n = stops.length;
    const takes: number[] = [];
    const town: boolean[] = [];
    // (What each stop gives, and what each store asks to keep stocked: `Later.feeds`, `Later.stocks`.)
    const gives: number[] = [];
    const stocked: number[] = [];
    for (const s of stops) {
      const d = this.host.liveDepot(s.depotId);
      let give = 0;
      let level = 0;
      if (d && d.auto && s.action !== "drop" && !RECIPES[d.role].routedOnly) {
        if (d.role === "harbour") give = ALL_GOODS_MASK;
        else for (const k of RECIPES[d.role].gives) give |= 1 << CARGO[k].index;
      }
      if (d && d.auto && s.action !== "pick" && RECIPES[d.role].routedOnly) for (let c = 0; c < d.stock.length; c++) if (d.stock[c] > 0) level |= 1 << c;
      gives.push(give);
      stocked.push(level);
      let mask = 0;
      const on = !!d && d.auto && s.action !== "pick";
      if (on) for (const k of RECIPES[d.role].takes) if ((!this.accepts || this.accepts(d, k)) && storeLetsIn(d, k)) mask |= 1 << CARGO[k].index;
      if (on && RECIPES[d.role].owed) for (const k of RECIPES[d.role].owed!) if (this.host.takesNow(d, k)) mask |= 1 << CARGO[k].index;
      takes.push(mask);
      town.push(on && riderStop(d));
    }
    const at: Later[] = [];
    for (let i = 0; i < n; i++) {
      const later: Later = { takes: 0, uses: 0, feeds: 0, stocks: 0, shop: 0, school: 0, town: false, places: [], towns: 0, sharers: 0 };
      /** Goods some later stop other than a town's or a workshop's takes, so far round the line. */
      let taken = 0;
      for (let k = 1; k < n; k++) {
        const j = (i + k) % n;
        if (stops[j].depotId === stops[i].depotId) continue;
        const role = this.depots[stops[j].depotId]?.role;
        later.takes |= takes[j];
        later.feeds |= gives[j];
        later.stocks |= stocked[j];
        if (role && !RECIPES[role].routedOnly) later.uses |= takes[j];
        if (role === "workshop") later.shop |= takes[j];
        if (role === "school" && this.depots[stops[j].depotId].takesAll) later.school |= takes[j] & ~taken;
        if (role && role !== "town" && role !== "workshop") taken |= takes[j];
        later.town ||= town[j];
        if (town[j]) {
          const key = this.host.placeKey(this.depots[stops[j].depotId]);
          if (!later.places.includes(key)) later.places.push(key);
        }
        if (role === "town") later.towns |= takes[j];
        if (role === "town" || (role === "school" && !this.depots[stops[j].depotId].takesAll)) later.sharers |= takes[j];
      }
      at.push(later);
    }
    return at;
  }

  /**
   * Why a routed train won't pick up a good at a stop of its line, the first such from the one it's heading for (or
   * standing at) on round, from the same rules that
   * decide it (`picksAt`, `roomAhead`, `carTakes`), or null: it will, or there's nothing it could want there. For its
   * engine card ("Not loading planks at the sawmill: the workshop doesn't need any yet"; the user, 2026-11-06: a train
   * passed its sawmill empty with nothing said). Each good the stop's place gives, in its order; the first with a reason:
   * - "no-room": a later stop takes it, but none has room for more than the train has on board now (`roomAhead`):
   *   `taker` is the later stop with no room for it (`takerAfter`), `takerRoom` why: it's "full", it has room only for
   *   what the train has on board ("aboard"), it doesn't need any yet ("unneeded"), or (a store) it has its stock level ("stocked");
   * - "no-wagon": a later stop takes it, but no wagon of the train carries it, and its wagons move nothing else on the
   *   line (`movesGoods`: a line carrying other goods isn't for this one);
   * - "none": it would load it, but the place has none (and isn't making any).
   * Not said: goods no later stop takes (the line isn't for them), a stop set to Only drop, wagons already full, and at
   * a store (a warehouse) goods it holds none of.
   * Cheap: a route walk per good, asked while its card is open.
   */
  notLoadingAt(trainId: number): NotLoading | null {
    const train = this.sim.getTrain(trainId);
    const route = train && this.host.routeOfTrain(train);
    if (!train || !route || route.stops.length === 0) return null;
    const n = route.stops.length;
    const first = Number.isInteger(route.next) ? route.next % n : 0;
    // From the stop it's heading for on round the line: the first stop where it won't load a good it could (heading for
    // the workshop past a sawmill it skipped, it's the sawmill it says).
    for (let k = 0; k < n; k++) {
      const not = this.notLoadingAtStop(train, route.stops, (first + k) % n);
      // (Loading for a warehouse to keep is said only at the stop it's heading for or standing at: it isn't a problem.)
      if (not && (not.why !== "buffer" || k === 0)) return not;
    }
    return null;
  }

  /** `notLoadingAt` for stop `i` of a train's route. */
  private notLoadingAtStop(train: Train, stops: readonly RouteStopDef[], i: number): NotLoading | null {
    const stop = stops[i];
    const d = stop && this.host.liveDepot(stop.depotId);
    if (!d || !d.auto || stop.action === "drop") return null;
    const r = RECIPES[d.role];
    const later = this.laterOf(stops, i);
    for (const kind of r.gives) {
      const bit = 1 << CARGO[kind].index;
      if (!storeLetsOut(d, kind) || !((r.routedOnly ? later.uses : later.takes) & bit)) continue;
      // (A store, a warehouse or a landing, gives only what it holds: no wagon for a good it has none of is nothing to
      // say. The user, 2026-11-22: a flour line's vans at a warehouse of flour told "Not loading planks…: they go on a
      // flatbed wagon", for the workshop further on, though the warehouse had no planks.)
      if (r.routedOnly && d.piles[CARGO[kind].index] <= 0) continue;
      const carriers = train.cars.filter((c) => canCarry(c.kind, kind) && this.host.carTakes(c.id, kind));
      if (carriers.length === 0) {
        // (No wagon could take it: said only where none carries it at all, not where its wagons are set to Off for it,
        // and only to a goods train: an engine alone, or coaches, aren't for goods.)
        // (And only to a train whose wagons move nothing on its line: one that carries goods from stop to stop has had
        // its goods chosen by its wagons, and a good it has no wagon for isn't this line's. The user, 2026-11-23: a line
        // carrying furniture and tools was told "Not loading planks at the warehouse 1: they go on a flatbed", for the
        // workshop further on, though planks were never meant to go on it.)
        if (!train.cars.some((c) => canCarry(c.kind, kind)) && train.cars.some((c) => canCarry(c.kind)) && !this.movesGoods(train, stops)) return { depot: d, kind, why: "no-wagon" };
        continue;
      }
      if (stop.action !== "pick" && !this.roomAhead(stops, i, kind, train, false)) {
        // (The stop `roomAhead` found no room at, and whether it's full: not merely the first later stop that takes
        // the good. The user's 2026-11-27 map: "Not loading flour at the mill: the warehouse 2 is full" with Warehouse 2
        // empty; it passes flour on to the bakery further on, which was the full one.)
        const user = this.takerAfter(stops, i, kind);
        // (A store at its stock level has all it asks for: "stocked", not full.)
        const room = (t: DepotState): TakerRoom => (this.roomAt(t, kind) <= 0 ? "full" : RECIPES[t.role].routedOnly && stockLevel(t, kind) > 0 && this.host.stockShort(t, kind) <= 0 ? "stocked" : this.host.onBoard(train, kind) > 0 ? "aboard" : "unneeded");
        const store = this.bufferAfter(stops, i, kind);
        // A warehouse on the way keeps the extra: it loads for it, and says so. Full too: it's the warehouse that's full.
        if (store && this.roomAhead(stops, i, kind, train)) return { depot: d, kind, why: "buffer", store, ...(user ? { taker: user, takerRoom: room(user) } : {}) };
        const taker = store ?? user;
        return { depot: d, kind, why: "no-room", ...(taker ? { taker, takerRoom: room(taker) } : {}) };
      }
      if (!r.endless && d.piles[CARGO[kind].index] <= 0 && !this.host.working(d)) return { depot: d, kind, why: "none" };
    }
    return null;
  }

  /**
   * Do this train's wagons move some good along its line: goods on board, loads its line set down lately, or a good a
   * stop may pick up (a store: one it holds) that a wagon carries and a later stop takes? Then the line is for those goods, and a good it has no wagon for isn't missed
   * (`notLoadingAtStop`'s "no-wagon"). Asked only when there's a no-wagon to say: stops × goods × cars.
   */
  private movesGoods(train: Train, stops: readonly RouteStopDef[]): boolean {
    // (Goods on board, or loads its line set down lately: a warehouse run dry for now is still on a line for its goods.)
    if (train.cars.some((c) => this.host.cargoOf(c.id).count > 0)) return true;
    const lineId = this.host.lineOfTrain(train);
    if (lineId !== -1 && this.host.lineLoadsLately(lineId) > 0) return true;
    for (let j = 0; j < stops.length; j++) {
      const s = stops[j];
      const d = this.host.liveDepot(s.depotId);
      if (!d || !d.auto || s.action === "drop") continue;
      const r = RECIPES[d.role];
      const later = this.laterOf(stops, j);
      for (const kind of r.gives) {
        const bit = 1 << CARGO[kind].index;
        if (!storeLetsOut(d, kind) || !((r.routedOnly ? later.uses : later.takes) & bit)) continue;
        if (r.routedOnly && d.piles[CARGO[kind].index] <= 0) continue;
        if (train.cars.some((c) => canCarry(c.kind, kind))) return true;
      }
    }
    return false;
  }

  /**
   * The stop after stop `i` (round the line) to name for "no room" for `kind`, or undefined: of the stops `roomAhead`
   * counts, the first that's full, else the first; with none counted, the first place (not a warehouse) that takes it
   * at all, as its kind of place does (a workshop owed no planks now: it "doesn't need any yet"). Never a warehouse
   * that passes the good on to a later stop: the train doesn't leave it there.
   */
  private takerAfter(stops: readonly RouteStopDef[], i: number, kind: CargoKind): DepotState | undefined {
    const fromStore = RECIPES[this.depots[stops[i].depotId]?.role ?? "town"].routedOnly;
    let first: DepotState | undefined;
    for (let k = 1; k < stops.length; k++) {
      const d = this.roomTaker(stops, i, (i + k) % stops.length, kind, fromStore);
      if (!d) continue;
      if (this.roomAt(d, kind) <= 0) return d;
      first ??= d;
    }
    if (first) return first;
    for (let k = 1; k < stops.length; k++) {
      const s = stops[(i + k) % stops.length];
      const d = this.host.liveDepot(s.depotId);
      if (!d || s.depotId === stops[i].depotId || s.action === "pick") continue;
      const r = RECIPES[d.role];
      if (!r.routedOnly && (r.takes.includes(kind) || r.owed?.includes(kind))) return d;
    }
    return undefined;
  }

  /** The buffer after stop `i` (`bufferAt`) to name for `kind`: the first with room, else the first; undefined: none. */
  private bufferAfter(stops: readonly RouteStopDef[], i: number, kind: CargoKind): DepotState | undefined {
    if (RECIPES[this.depots[stops[i].depotId]?.role ?? "town"].routedOnly) return undefined;
    let first: DepotState | undefined;
    for (let k = 1; k < stops.length; k++) {
      const d = this.bufferAt(stops, i, (i + k) % stops.length, kind);
      if (!d) continue;
      if (this.roomAt(d, kind) > 0) return d;
      first ??= d;
    }
    return first;
  }
}
