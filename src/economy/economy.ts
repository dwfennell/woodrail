import { connectorRef, DOUBLE_TRACK_SPACING, getPieceDef, indexOfRef, isKit, isSecretKit, LOOKOUT_KIT, METRO_KIT, MAX_CONNECTORS, OBSERVATORY_KIT, pathExitConnector, pathLength, pieceOfRef, pointsWayFrom, type Layout } from "../track";
import { ACCELERATION, ADV_OK, brakeTo, CAR_SPECS, COUPLER_GAP, flipCursor, SIM_DT, SIM_HZ, trainKey, walkTrack, type Cursor, type Sim, type Train } from "../sim";
import { HaulLog } from "./history";
import { LineTally } from "./line-tally";

/** A game month in sim ticks (calendar.ts's `MONTH_S`, 120 s): the span the Lines list counts a line's loads over. */
export const LINE_TALLY_TICKS = 120 * SIM_HZ;
import { CARGO, CARGO_KINDS, CARGO_SLOTS, canCarry, POSTAL, type CargoKind } from "./cargo";
import { ticks, CRANE_RUN, CRANE_TICKS, CRAWL_SPEED, PILE_CAP, WAGON_CAPACITY } from "./constants";
import { Spacing } from "./spacing";
import type { Bag } from "./goods";
import { KitStops } from "./kit-stops";
import type { BoatState, YardOrder } from "./boats";
import { Sections, type BlockWait } from "./sections";
import { Stalls } from "./stalls";
import { Breakdown } from "./breakdown";
import { next as nextPiece, SEARCH, waysFrom } from "../routing/graph";
import { Router } from "../routing/router";
import { Dispatcher, OWNER } from "../routing/dispatcher";
import { BLOCK_RULE } from "../routing/stretch";
import { aimOf, lapAims, passVias, ranOnto, resetVias, skipVias, viaDone } from "../routing/via";
import { RoadVehicles } from "../roads/vehicles";
import { driveOf, trainLength } from "../sim/train-cars";
import { plan, ROUTE_COSTS } from "../routing/plan";
import { stubRule } from "../routing/stubs";
import { addTo } from "./goods";
import { hasYardCrane, yardMachinesOn, type YardBoosts, type YardIn } from "./yard-machines";

/** The dispatcher plans a train into the depot track it's sent to (`trackFor`), not the depot's own piece; `YARD_TRACKS=0` off, to measure. */
export const TRACKS_IN_DISPATCH = { on: ((globalThis as { process?: { env: Record<string, string | undefined> } }).process?.env ?? {}).YARD_TRACKS !== "0" };
const NONE = 0;
const CRAWLING = 1;
const HALTED = 2;
/** A train's nose this close to its pull-up spot (mm) counts as there. */
const AT_CRANE = 0.5;
/** A train running in to its pull-up spot that has stood still this long is held up short of it (served where it stands). */
const STUCK_TICKS = ticks(1);
/** A rider gets on or off a coach in this time. */
const RIDER_TICKS = ticks(0.3);

/** One train's visit to a depot. Allocated once per train and reused. */
interface Service {
  readonly trainId: number;
  phase: number;
  depotId: number;
  /**
   * The depot (or the depot's road: `addRoad`) whose crane serves it: the same id as `depotId`, but a road of a depot
   * with several tracks is its own object (its own piece and crane), so two trains are worked at once. Null: none.
   */
  depot: DepotState | null;
  /** The car the crane is working on while halted (−1: choosing the next, or only coaches at work). */
  carId: number;
  /** Ticks into the current crane move. */
  ticks: number;
  /** Ticks it has stood still while running in (held up short of its pull-up spot). */
  still: number;
  /** Has it stood for the crane this visit (pulled up, or stood where it was)? Then it doesn't move again for it. */
  stood?: boolean;
  /**
   * Halted short of its pull-up spot (a train ahead, a buffer) with nothing moved for it yet: once the way is clear it
   * pulls up (`depotCap`); if it stays held, it's served where it stands.
   */
  waitUp?: boolean;
  /** Has anything been moved for it this visit (a unit, a rider, the crane's run to it)? */
  served?: boolean;
  /** The crane's run along the train to `carId`: ticks left (−1: not begun), of `runOf`, from and to (along the depot). */
  run: number;
  runOf: number;
  /** Ticks the crane's current move takes (`moveTicks`: quicker for a good a yard machine there suits). */
  moveOf: number;
  runFrom: number;
  runTo: number;
  /** Ticks toward the next rider getting off or on (every coach at once). */
  riderTicks: number;
  /**
   * How much further on than the depot's far end its nose pulls up, so its tail clears points behind (`pullUpExtra`):
   * worked out once a visit, as its nose first runs onto the depot (−1: not yet).
   */
  extra: number;
  /**
   * Standing for the crane with some of it on points or a crossing: no spot there clears them (the depot too short for
   * it, a signal or points just past its far end). Found as it halts; it doesn't move till it goes. Said on its card.
   */
  onPoints?: boolean;
  /** Cars already served (or sent on) during this visit. */
  readonly done: Set<number>;
  /** Has it halted at the depot this visit (a "halted" station event said so, and a "left" one is owed)? */
  halted?: boolean;
  /**
   * At a depot of several tracks (one crane for them all): the tick it last had the crane, or halted for it. The crane
   * goes to the train waiting longest (`craneTurn`), so it serves each track's train in turn.
   */
  turnAt?: number;
}

export type DepotRole = "forest" | "sawmill" | "town" | "workshop" | "farm" | "mill" | "quarry" | "warehouse" | "mine" | "foundry" | "carpenter" | "smithy" | "power" | "harbour" | "school" | "dairy" | "bakery" | "orchard" | "juicer" | "creamery" | "icecream" | "brickworks" | "carworks" | "oilwell" | "waterpump" | "beetfield" | "jamworks" | "chocworks" | "flowerfield" | "dyeworks" | "glassworks" | "toyworks" | "postoffice" | "landing" | "slip" | "boatyard" | "shipyard" | "airport" | "mast" | KitDepotRole;

/** Most riders waiting in an airport's lounge for a plane (Game mode: src/game/airports.ts). Full, coaches keep them. */
export const AIRPORT_LOUNGE = 12;
/** Seats on the airship at a mooring mast (Game mode: src/game/airship.ts): riders board till it's full. */
export const AIRSHIP_SEATS = 8;

/** How many riders can wait at an airport or a mast (0: anything else). */
export function loungeCap(d: Pick<DepotState, "role">): number {
  return d.role === "airport" ? AIRPORT_LOUNGE : d.role === "mast" ? AIRSHIP_SEATS : 0;
}

/**
 * Sandbox's cargo machines (kit pieces with a `depot`: src/track/kits.ts): a loader with an endless heap of one good,
 * and an unloader whose goods vanish into it. Sandbox has no industries to feed, so one of each makes a goods line.
 */
export type KitDepotRole = "loader-log" | "loader-grain" | "loader-coal" | "loader-planks" | "unloader";

/** The kit depot roles (for saves, and to tell them from industries'). */
export const KIT_DEPOT_ROLES: readonly KitDepotRole[] = ["loader-log", "loader-grain", "loader-coal", "loader-planks", "unloader"];

/**
 * What a kind of depot does: the goods trains bring it (unloaded onto its piles), the goods it gives them, and what it
 * makes by itself, a cycle at a time. One row per kind of industry: a new one is a row here (and a model).
 */
export interface Recipe {
  readonly takes: readonly CargoKind[];
  /**
   * Goods it takes only while the mode says some are owed (`Economy.owes`), and only as many: a workshop's stone, for
   * a harbour's price. It keeps a pile of each. None owed (or no mode to say: Sandbox), trains keep them.
   */
  readonly owed?: readonly CargoKind[];
  readonly gives: readonly CargoKind[];
  /**
   * One cycle every `seconds` (at rate 1): uses `uses` from its piles, adds `makes` to them. Runs while it has what it
   * uses and room for at least one good it makes; a good is made only up to its pile's cap (a mine full of ore still
   * brings up coal). `eats`: uses one of whatever it has of `takes` (a town using up its goods).
   */
  readonly cycle?: { readonly uses: Bag; readonly makes: Bag; readonly seconds: number; readonly eats?: boolean };
  /** Most units each pile holds (default `PILE_CAP`). */
  readonly cap?: number;
  /** Serves only routed trains, at their stops (it takes and gives the same goods: a train must say which). */
  readonly routedOnly?: boolean;
  /** Its piles of what it gives never run down (a Sandbox loader's endless heap): kept full. */
  readonly endless?: boolean;
  /** What it takes vanishes into it (a Sandbox unloader): its piles stay empty, so it always has room. */
  readonly sink?: boolean;
}

/**
 * Most planks (and iron) a workshop's yard holds: enough for the dearest blueprint or building (30 planks), so one
 * workshop can pay for any of them. (At 12, a blueprint of 14 planks or more could never be paid, and the planks kept
 * for it starved the towns.)
 */
export const WORKSHOP_CAP = 30;

/**
 * The share of a train's load of a good (as it left the last depot it loaded that good at) a school may take on that
 * pass while a town on its way wants the good too, and so the most a town leaves on the train for a school. QA (P4):
 * while research ran, the school took every plank; with a research short of a whole trainload or more (Bridges, 10),
 * towns got none for minutes and coins froze. Three fifths (6 of a 9-plank load): the research still fills, a pass at a
 * time, and towns earn. (Half made Cities come before minute 60 on two seeds of the balance run; spec §5.)
 */
export const SCHOOL_SHARE = 0.6;

/** Ticks between looks at the towns' mail (a second's worth). */
const MAIL_LOOK = Math.round(1 / SIM_DT);
/**
 * Seconds of running a sorting van takes per sack of mail on it (Game mode's Sorting van): its whole load turns to post
 * once it has run that long for each sack. Slower than a post office (10 s a sack, `RECIPES.postoffice`), and only while
 * its train is moving, so the van saves the stop but not the time.
 */
export const SORT_SECONDS = 15;

export const RECIPES: Record<DepotRole, Recipe> = {
  forest: { takes: [], gives: ["log"], cycle: { uses: {}, makes: { log: 1 }, seconds: 15 } },
  sawmill: { takes: ["log"], gives: ["planks"], cycle: { uses: { log: 1 }, makes: { planks: 1 }, seconds: 8 } },
  // A town also posts mail (Game mode, once Post office is learned: `Economy.mailEvery`) and takes the sorted post.
  town: { takes: ["planks", "flour", "stone", "iron", "furniture", "tools", "milk", "bread", "fruit", "juice", "cheese", "icecream", "bricks", "autos", "fish", "oil", "water", "sugar", "jam", "chocolate", "flowers", "paint", "toys", "glass", "post"], gives: ["mail"], cycle: { uses: {}, makes: {}, seconds: 30, eats: true } },
  // Takes goods in to make things from (Game mode's crafting draws on its pile; it makes nothing by itself).
  // Stone only while a harbour's price still needs some at the workshop (`owed`, `Economy.owes`): it isn't a building
  // good, so it isn't kept for its own sake, and doesn't take the towns' stone.
  // (And paint for your own colours on trains, once Paint your trains is learned: `owed`, game/crafting.ts's `shopOwes`.)
  workshop: { takes: ["planks", "iron"], owed: ["stone", "paint"], gives: [], cap: WORKSHOP_CAP },
  // The farm chain (Game mode): a farm yard by the fields fills hoppers with grain; a mill grinds it into flour.
  farm: { takes: [], gives: ["grain"], cycle: { uses: {}, makes: { grain: 1 }, seconds: 12 } },
  mill: { takes: ["grain"], gives: ["flour"], cycle: { uses: { grain: 1 }, makes: { flour: 1 }, seconds: 8 } },
  // The dairy chain (tech-tree I3, I4): a dairy farm's cows give milk; a bakery bakes bread of flour and milk, the
  // first recipe of two goods brought from two chains. An orchard's trees give fruit. Towns take all three.
  dairy: { takes: [], gives: ["milk"], cycle: { uses: {}, makes: { milk: 1 }, seconds: 12 } },
  bakery: { takes: ["flour", "milk"], gives: ["bread"], cycle: { uses: { flour: 1, milk: 1 }, makes: { bread: 1 }, seconds: 10 } },
  orchard: { takes: [], gives: ["fruit"], cycle: { uses: {}, makes: { fruit: 1 }, seconds: 14 } },
  // The next nodes (tech-tree spec, 2026-11-02): a juice works presses an orchard's fruit into juice.
  juicer: { takes: ["fruit"], gives: ["juice"], cycle: { uses: { fruit: 1 }, makes: { juice: 1 }, seconds: 10 } },
  // A creamery makes cheese of a dairy's milk.
  creamery: { takes: ["milk"], gives: ["cheese"], cycle: { uses: { milk: 1 }, makes: { cheese: 1 }, seconds: 12 } },
  // An ice cream factory: milk and fruit, from two chains, make ice cream (carried only in cold vans).
  icecream: { takes: ["milk", "fruit"], gives: ["icecream"], cycle: { uses: { milk: 1, fruit: 1 }, makes: { icecream: 1 }, seconds: 12 } },
  // A post office sorts the towns' mail into post for towns (the post: mail vans carry both). One every 10 s: two
  // big cities' mail, so one office isn't worth 80 coins a minute (docs/balance-2026-11-05.md).
  postoffice: { takes: ["mail"], gives: ["post"], cycle: { uses: { mail: 1 }, makes: { post: 1 }, seconds: 10 } },
  // Stone cut from a hillside (Game mode's quarries).
  quarry: { takes: [], gives: ["stone"], cycle: { uses: {}, makes: { stone: 1 }, seconds: 14 } },
  // Mining and iron (Phase C): a mine in the hills brings up coal and ore; a foundry makes iron of them.
  // Coal 2 a cycle (it feeds foundries, brickworks, glassworks and power stations), ore 1: a foundry's iron is still
  // ore-bound as before, and there's coal to spare.
  mine: { takes: [], gives: ["coal", "ore"], cycle: { uses: {}, makes: { coal: 2, ore: 1 }, seconds: 18 } },
  foundry: { takes: ["coal", "ore"], gives: ["iron"], cycle: { uses: { coal: 1, ore: 1 }, makes: { iron: 1 }, seconds: 10 } },
  // A brickworks fires bricks of a quarry's stone and a mine's coal (the next nodes, 2026-11-02).
  brickworks: { takes: ["stone", "coal"], gives: ["bricks"], cycle: { uses: { stone: 1, coal: 1 }, makes: { bricks: 1 }, seconds: 12 } },
  // A car factory builds cars of a foundry's iron and a sawmill's planks (tech tree 3): they leave on a car carrier.
  carworks: { takes: ["iron", "planks"], gives: ["autos"], cycle: { uses: { iron: 1, planks: 1 }, makes: { autos: 1 }, seconds: 14 } },
  // Tank wagons' wells: an oil well pumps oil, a water pump water from the river or lake beside it.
  oilwell: { takes: [], gives: ["oil"], cycle: { uses: {}, makes: { oil: 1 }, seconds: 14 } },
  waterpump: { takes: [], gives: ["water"], cycle: { uses: {}, makes: { water: 1 }, seconds: 10 } },
  // The goods chains (2026-11-04), each ending (A + B) -> C as the bakery does: a sugar beet field's sugar and an
  // orchard's fruit make jam; cocoa (landed at harbours) and a dairy's milk make chocolate; a flower field's flowers
  // make paint at a dye works, and a toy workshop makes toys of paint and planks.
  beetfield: { takes: [], gives: ["sugar"], cycle: { uses: {}, makes: { sugar: 1 }, seconds: 12 } },
  jamworks: { takes: ["fruit", "sugar"], gives: ["jam"], cycle: { uses: { fruit: 1, sugar: 1 }, makes: { jam: 1 }, seconds: 12 } },
  chocworks: { takes: ["cocoa", "milk"], gives: ["chocolate"], cycle: { uses: { cocoa: 1, milk: 1 }, makes: { chocolate: 1 }, seconds: 14 } },
  flowerfield: { takes: [], gives: ["flowers"], cycle: { uses: {}, makes: { flowers: 1 }, seconds: 12 } },
  dyeworks: { takes: ["flowers"], gives: ["paint"], cycle: { uses: { flowers: 1 }, makes: { paint: 1 }, seconds: 10 } },
  // A glassworks (grand projects, src/game/grand.ts): coal fires its furnace; its sand is dug from the pit beside it
  // (a beach, a riverbank or plain ground: any map has some), so coal is all a train brings.
  glassworks: { takes: ["coal"], gives: ["glass"], cycle: { uses: { coal: 1 }, makes: { glass: 1 }, seconds: 12 } },
  toyworks: { takes: ["planks", "paint"], gives: ["toys"], cycle: { uses: { planks: 1, paint: 1 }, makes: { toys: 1 }, seconds: 14 } },
  // Made goods: a carpenter's yard makes furniture of planks, a smithy tools of iron.
  carpenter: { takes: ["planks"], gives: ["furniture"], cycle: { uses: { planks: 3 }, makes: { furniture: 1 }, seconds: 12 } },
  smithy: { takes: ["iron"], gives: ["tools"], cycle: { uses: { iron: 2 }, makes: { tools: 1 }, seconds: 14 } },
  // A power station burns coal; while it has some, electric engines run.
  power: { takes: ["coal"], gives: [], cycle: { uses: { coal: 1 }, makes: {}, seconds: 60 } },
  // A harbour (Game mode) takes any good onto its quay for the boats that call by themselves (`src/game/harbours.ts`).
  harbour: { takes: CARGO_KINDS.filter((k) => !POSTAL.has(k)), gives: [] },
  // An airport (Game mode): a passenger stop, no goods. Riders brought there wait in its lounge for a plane; planes
  // leave visitors there for a train to take on (`src/game/airports.ts`).
  airport: { takes: [], gives: [] },
  // A mooring mast (Game mode): riders brought there board the airship for a tour (`src/game/airship.ts`).
  mast: { takes: [], gives: [] },
  // A school (Game mode's research): goods go into the research, not onto piles. What it takes is the mode's say
  // (`accepts`: only what the research still lacks); each unit is handed to `intoSink` as it lands.
  school: { takes: CARGO_KINDS.filter((k) => k !== "log" && !POSTAL.has(k)), gives: [], cap: WORKSHOP_CAP, sink: true },
  // Keeps goods for later: everything, more of it. Routed trains drop or pick up there as their stops say.
  // (Not the post: mail goes to a post office, the post to towns.)
  warehouse: { takes: CARGO_KINDS.filter((k) => !POSTAL.has(k)), gives: CARGO_KINDS.filter((k) => !POSTAL.has(k)), cap: 24, routedOnly: true },
  // A river landing (Game mode's River barges, src/game/boats.ts): a warehouse with a jetty. Routed trains drop or pick
  // up there as their stops say, and so do the barges the player routes on the river.
  landing: { takes: CARGO_KINDS.filter((k) => !POSTAL.has(k)), gives: CARGO_KINDS.filter((k) => !POSTAL.has(k)), cap: 24, routedOnly: true },
  // A ferry slip (Game mode's Train ferry, src/game/ferry.ts): a train routed there rides the ferry abroad and back.
  // Nothing is craned on or off: the ferry sells its load abroad and brings goods back in its wagons.
  slip: { takes: [], gives: [] },
  // Yards (src/game/yards.ts): trains bring a boatyard planks and iron for tugs and barges, a shipyard iron, planks and
  // tools for cargo ships and ferries; the yard's order uses them up.
  boatyard: { takes: ["planks", "iron"], gives: [], cap: 24 },
  shipyard: { takes: ["planks", "iron", "tools"], gives: [], cap: 40 },
  // Sandbox's cargo machines: an endless heap of one good, and somewhere goods vanish.
  "loader-log": { takes: [], gives: ["log"], endless: true },
  "loader-grain": { takes: [], gives: ["grain"], endless: true },
  "loader-coal": { takes: [], gives: ["coal"], endless: true },
  "loader-planks": { takes: [], gives: ["planks"], endless: true },
  unloader: { takes: [...CARGO_KINDS], gives: [], sink: true },
};

/** A store: keeps goods for routed trains, its Takes set on its card (a warehouse, a river landing). */
export const isStore = (role: DepotRole): boolean => role === "warehouse" || role === "landing";

/** The piles a kind of depot keeps: what it takes and what it gives. */
/** Most units a pile of this kind of depot holds. */
export function capOf(role: DepotRole): number {
  return RECIPES[role].cap ?? PILE_CAP;
}

/** What a harbour's dock shed adds to each of its piles (Game mode; up to `MAX_SHEDS`). */
export const SHED_CAP = 12;
export const MAX_SHEDS = 3;

/** How much each pile of this depot holds: its kind's, and its dock sheds' (a harbour's). */
/** How many of a cycle's `n` of `kind` fit on this depot's pile: all, the rest up to the cap, or none. */
export function roomFor(d: DepotState, kind: CargoKind, n: number): number {
  return Math.max(0, Math.min(n, capAt(d) - d.piles[CARGO[kind].index]));
}

export function capAt(d: DepotState): number {
  return capOf(d.role) * (d.stack ?? 1) + d.sheds * SHED_CAP;
}

/** Lift and load (Game mode): a warehouse's piles stack this many times as high, and its crane lifts `LIFT_LOADS` a move. */
export const LIFT_STACK = 3;
export const LIFT_LOADS = 2;

export function pilesOf(role: DepotRole): CargoKind[] {
  const r = RECIPES[role];
  return CARGO_KINDS.filter((k) => r.takes.includes(k) || r.gives.includes(k) || !!r.owed?.includes(k));
}

/**
 * What a warehouse lets trains do with a good (its card: a row per good, and one for any other): take it in and give it
 * out ("both", the default), only take it in ("in"), only give it out ("out"), or neither ("off"). It applies to every
 * train, beside a route stop's own Only drop / Only pick up: the stricter wins (`Economy.dropsAt` and `picksAt` say what
 * the route wants; the depot's mode is checked as the crane works: `takesNow`, `loadKind`).
 */
export type StoreMode = "both" | "in" | "out" | "off";

/** The store modes, in the order the card shows them. */
export const STORE_MODES: readonly StoreMode[] = ["both", "in", "out", "off"];

/** A depot's mode for this good: its own row's, or (not listed) its "Any other goods". */
export function storeModeOf(d: DepotState, kind: CargoKind): StoreMode {
  return d.modes[CARGO[kind].index] ?? d.others;
}

/** Does this depot's store mode let trains leave `kind` here? */
export function storeLetsIn(d: DepotState, kind: CargoKind): boolean {
  const m = storeModeOf(d, kind);
  return m === "both" || m === "in";
}

/** Does this depot's store mode let trains take `kind` away? */
export function storeLetsOut(d: DepotState, kind: CargoKind): boolean {
  const m = storeModeOf(d, kind);
  return m === "both" || m === "out";
}

/**
 * An industry that gives more than one good (the mine: coal and ore): its card lets the player say which of them trains
 * load there ("both": Gives, the default; "off": Doesn't give), in its depot's `modes`. What it takes stays automatic.
 */
export function givesChoice(role: DepotRole): boolean {
  const r = RECIPES[role];
  return r.gives.length > 1 && !r.routedOnly && !r.endless;
}

/** A good on a warehouse's own list (its card shows a row for it even while it holds none). */
export function storeListed(d: DepotState, kind: CargoKind): boolean {
  return d.modes[CARGO[kind].index] !== null;
}

/**
 * What a train does at a stop on its route: only drop goods off, only pick goods up, or ("auto", a line's default)
 * what the line's stops call for: it drops what this stop takes and picks up what a later stop takes (the intent
 * rules: `Economy.dropsAt`, `picksAt`). "both" (older routes) is "auto", as the engine card shows it.
 */
export type StopAction = "auto" | "both" | "drop" | "pick";

/**
 * Why a wagon keeps its goods at a depot it's beside (`Economy.keepWhy`): it has nothing the depot takes ("nothing"),
 * the depot doesn't want it now ("unwanted": a town that has all it needs, a school whose research doesn't lack it),
 * its yard is full ("full"), it's set to share with towns and has its part ("shares"), the train's route has no stop
 * there ("not-stop") or drops it there on another visit ("route"), a town leaves it for the workshop's waiting order
 * ("order"), or a town or the workshop leaves it for a school set to Research first ("school").
 */
/** Why the stop a train would carry a good to has no room for it (`Economy.notLoadingAt`'s "no-room"): its pile is full, it has room only for what the train has on board, or it doesn't need any now. */
export type TakerRoom = "full" | "aboard" | "unneeded" | "stocked";

/**
 * Why a routed train won't pick up a good at a stop (`Economy.notLoadingAt`), or ("buffer") that it picks it up for a
 * warehouse to keep: the stops that use it have no room (`taker`, `takerRoom`), and `store` keeps the extra.
 */
export interface NotLoading {
  depot: DepotState;
  kind: CargoKind;
  why: "no-room" | "no-wagon" | "none" | "buffer";
  taker?: DepotState;
  takerRoom?: TakerRoom;
  store?: DepotState;
}

export type KeepWhy = "nothing" | "unwanted" | "full" | "shares" | "not-stop" | "route" | "order" | "school";

/** A stop on a route: the depot, what the train does there, and (lines) whether it waits there to fill. */
export interface RouteStopDef {
  depotId: number;
  action: StopAction;
  waitFill?: boolean;
  /**
   * Via points: pieces (track, a station's or a halt's) its trains pass on the way from this stop to the next, in order,
   * without stopping there (the routing spec §3.5).
   */
  via?: number[];
}

/**
 * A line: a route with a colour and a name, run by a train (Phase 2: several). Its `stops` are the very array its
 * trains' routes hold, so an edit to the line is the trains' route at once. Kept by the economy (`lines`, and which
 * engine runs which: `lineIdOf`); made and edited through src/game/lines.ts.
 */
export interface Line {
  readonly id: number;
  colour: string;
  name: string;
  readonly stops: RouteStopDef[];
  /**
   * Made for one errand, not by the player's planning (a telegraph's call home): forgotten once no train runs it.
   * Every other line stays without trains (in the Lines list, to put trains on later) till the player deletes it.
   */
  transient?: boolean;
}

/** What the economy's intent rules read of a car's line (see `lineOfCar`). */
export interface LineView {
  stops: { depot: number; intent: "auto" | "drop" | "pick"; waitFill: boolean }[];
}

/**
 * A train's route: the depots it stops at, in order, and what it does at each. A routed train is served only at the
 * stop it's heading for, `next` (stops in a row at one depot are one visit), and the switches ahead of it are set
 * toward it (see `steer`); passing that stop moves `next` on.
 */
export interface Route {
  stops: RouteStopDef[];
  /** The stop it's heading for (an index into `stops`). */
  next: number;
  /** It's at its next stop now (it moves on to the one after when it leaves). */
  at?: boolean;
  /** Via points passed on the way into stop `viaFor` (see routing/via.ts). */
  viaFor?: number;
  viaDone?: number;
}

const NO_ROADS: readonly DepotState[] = [];
/** Every good a harbour's quay may give (what boats land there), as a cargo bitmask. */
const ALL_GOODS_MASK = CARGO_KINDS.reduce((m, k) => (POSTAL.has(k) ? m : m | (1 << CARGO[k].index)), 0);

/** The stock level a store keeps of `kind` (`DepotState.stock`; 0: none). */
export function stockLevel(d: DepotState, kind: CargoKind): number {
  return d.stock[CARGO[kind].index];
}

/** The step a store's Keep stocked − and + move its level by. */
export const STOCK_STEP = 2;
const NO_ENGINES: number[] = [];

/** Has this train a sorting van (Sorting van: its mail is post by the next stop)? */
const sortsMail = (train: Train): boolean => train.cars.some((c) => c.kind === "sortvan");

/** A depot's further tracks: see `Economy.setTracks`. */
export interface DepotTracks {
  readonly roads: readonly DepotState[];
  readonly ends: readonly number[];
  readonly ladder: readonly number[];
}

export interface DepotState {
  readonly id: number;
  readonly pieceId: number;
  readonly role: DepotRole;
  /**
   * The town a station depot belongs to (−1 for goods depots); a halt's, the town nearest it (set again when it moves:
   * `syncHalts`).
   */
  townId: number;
  /** Load and unload trains by itself. */
  auto: boolean;
  /** Trains wait under the crane until each wagon is full. */
  waitFull: boolean;
  /**
   * A workshop that takes all the planks a train brings, up to its yard's cap, though a town further on wants them
   * ("Takes all planks"); false (the default), it shares: `shopKeeps` says how many it keeps. A school the same way:
   * set to Research first: trains keep what its research lacks for it past towns and workshops (`keptForSchool`), and
   * it takes all of it; or (the default) its share of a load while a town ahead wants it, nothing kept for it.
   */
  takesAll: boolean;
  /** Units on each pile, by cargo index. */
  readonly piles: Int32Array;
  /** Ticks into the current production (forest, sawmill) or use (town) cycle. */
  timer: number;
  /** How fast it makes things, against its recipe (an industry near fewer of its resource is slower; 0 stops it). */
  rate: number;
  /** Its piles stack this many times as high (a warehouse with Lift and load: `LIFT_STACK`); 1 or unset otherwise. */
  stack?: number;
  /** Where wagons stop for the crane: distance (mm) from the depot path's `from` end. */
  readonly craneAt: number;
  /**
   * Game mode's power (src/game/power.ts): 0, or this yard was asked to be powered, the nth ask (sparks go to yards in
   * the order asked).
   */
  powerAsk: number;
  /** People waiting at a town's station for a coach (Game mode's passengers); an airport's: visitors off its planes. */
  waiting: number;
  /**
   * The place each of them wants (a place key: `Economy.placeKey`; `ANYWHERE`), the first `waiting` of them; kept in
   * step with `waiting` by `Economy.dealPlaces` (newcomers dealt a place, the leavers' dropped from the end).
   */
  readonly wants: number[];
  /** Riders in an airport's lounge, waiting for a plane (at most `AIRPORT_LOUNGE`); 0 for anything else. */
  flyers: number;
  /** Dock sheds beside a harbour's quay (Game mode): each holds more of every good (see `capAt`). */
  sheds: number;
  /**
   * A warehouse's goods the player has listed, and what it lets trains do with each (`StoreMode`), by cargo index; null:
   * not listed (it follows `others`). Set with `Economy.setStoreMode`; every other depot keeps them all null.
   */
  readonly modes: (StoreMode | null)[];
  /** What it does with goods not listed ("Any other goods"): "both" by default; "off" keeps only the listed goods. */
  others: StoreMode;
  /**
   * A workshop's keep amounts, set on its card, by cargo index: how many of each good its yard takes while set to share
   * and a town (or a sharing school) the train goes on to wants it (`shopKeeps` is passed the depot and reads them);
   * null: the game's own amount (planks: a few for the next thing to make, `yardKeeps`; others: all). Set with
   * `Economy.setKeep`; every other depot keeps them all null.
   */
  readonly keeps: (number | null)[];
  /**
   * A halt's own name (Game mode's extra stops: "Rookhurst West", src/game/halt-names.ts), given as it's first a stop
   * and saved, so it's the same after a reload; unset for anything else (a town's station is its town's name).
   */
  name?: string;
  /**
   * A halt whose town the player chose on its card (one of the towns nearly as near: `haltChoices`): kept while that
   * town is still one of them, not set back to the nearest. Saved.
   */
  picked?: boolean;
  /**
   * A store's stock levels (Keep stocked, set on its card), by cargo index: how many of each good it asks routed trains
   * to bring and keep there (0: none, as before). Below it, it's a place that wants the good; anything over it is free for
   * any train to carry on (spec 2026-11-30-stock-levels.md). Set with `Economy.setStock`; every other depot keeps 0s.
   */
  readonly stock: Int32Array;
  /**
   * A harbour's goods marked Keep on its card, as a cargo bitmask (spec 2026-11-30-seaport-control.md): its visiting
   * boats don't take them (`loadBoat`), so they stay on the quay for trains and tugs. 0, everything exported (every other
   * depot keeps 0). Set with `Economy.setQuayKeep`.
   */
  quayKeep: number;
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

export interface CarCargo {
  kind: CargoKind | null;
  count: number;
}

/** A crane move in progress (filled in by `Economy.craneMove`; allocate one per caller and reuse it). */
export interface CraneMove {
  kind: CargoKind;
  /** From the wagon to a pile (true), or the other way. */
  toPile: boolean;
  carId: number;
  /** 0–1 through the move; −1 while the crane runs along the train to the car (`run`), nothing in its hook yet. */
  phase: number;
  /** 0–1 through the crane's run to the car (−1: not running; it's moving a unit). */
  run: number;
}

/** Something the crane did this tick (for sounds and small effects). */
export interface EconomyEvent {
  readonly kind: "loaded" | "unloaded";
  readonly depotId: number;
  readonly cargo: CargoKind;
}

/**
 * What happens at a stop, for the station's little touches (people turning to the train, stepping on and off, the
 * guard's flag, `StationTouches`): a train halted at a depot or a kit's stop, someone got on or off a coach there, the
 * train set off (its work there done, or it went). `pieceId` is the stop's piece; `carId` the coach (−1: none).
 */
export interface StationEvent {
  readonly kind: "halted" | "on" | "off" | "left";
  readonly pieceId: number;
  readonly trainId: number;
  readonly carId: number;
}

/** Most station events kept undrained (nothing drains them in tests or headless runs: the oldest go). */
const STATION_LOG_MAX = 64;

export type CargoSlot = { readonly kind: "pile"; readonly depotId: number; readonly cargo: CargoKind } | { readonly kind: "car"; readonly carId: number };

/**
 * What a line's later stops take, seen from one of its stops: the line's other stops, round the line from it, leaving
 * out every stop at its own depot (a line doesn't pick up at A what only A takes). Cargo bitmasks by cargo index.
 * Only stops that may drop (not "pick") at automatic depots still on the map count. See `Economy.laterOf`.
 */
interface Later {
  /** Goods some later stop takes, a warehouse counting (it keeps whatever it's given). */
  takes: number;
  /** Goods some later stop other than a warehouse takes: somewhere they're used. */
  uses: number;
  /**
   * Goods the line's other stops give (an industry's by its recipe, a harbour's quay any): a store's line that brings
   * them in itself gets only its stock over its level (`Economy.picksAt`), so it fills before it passes them on.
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

/** `Later` for each stop of one stop list, and what it was worked out from (see `Economy.laterOf`). */
interface LaterCache {
  stamp: number;
  wants: number;
  accepts: Economy["accepts"];
  pieces: number;
  readonly at: Later[];
}

const EMPTY: CarCargo = { kind: null, count: 0 };
const NO_RIDERS: Riders = { count: 0, from: -1 };
const NO_PLACES: readonly number[] = [];

/**
 * The player is shown a signal red while the train standing at it is held there by the router or by sections
 * (`Sim.shownRed`; display only, the sim's aspect as it was): on (SHOWN_RED=0: off). Else, the dispatcher off, it
 * showed clear (its block free) with the train standing at it: greenHeld (18 breaks on eight reference maps).
 */
export const SHOWN_RED = ((globalThis as { process?: { env: Record<string, string | undefined> } }).process?.env ?? {}).SHOWN_RED !== "0";
/**
 * A signal shows red while the train standing at it is held there by the router or by sections, the dispatcher off
 * (`heldGateAt`): off (HELD_RED=1: on). Else it showed clear (its block free) with the train standing at it: greenHeld
 * (18 breaks on eight reference maps; 3 with it on). Off: the red is the sim's too, not only what the player sees, and
 * it holds trains: 3 seeds' means with it on, own-12 57 -> 10 stops, own-03 69 -> 25, complex-3 552 -> 516, rowan-1
 * 455 -> 420, rowan-2 547 -> 501. Wanted: the aspect shown, not the one the sim drives by.
 */
export const HELD_RED = ((globalThis as { process?: { env: Record<string, string | undefined> } }).process?.env ?? {}).HELD_RED === "1";
/** How near (mm, nose to the joint, past the front axle's inset) a held train stands to a signal to be at it. */
const HELD_RED_NEAR = 80;

/**
 * A routed train pulls up at a stop its line ends at on through track even with nothing to do there, and turns
 * (`endsHere`): on (LINE_END_STOP=0: off). Else, run through, it went on round the loops beyond (the user's two-train
 * map: Conker's line, 5 stops in 10 minutes for 30 with the dispatcher on).
 */
export const LINE_END_STOP = ((globalThis as { process?: { env: Record<string, string | undefined> } }).process?.env ?? {}).LINE_END_STOP !== "0";

/**
 * `needsService(d, car)` asked again within one `depotCap` (by `depotUnder` once a bogie and once a depot, then by
 * `depotCap` itself: a train over a yard asked it four times a car a tick) is kept for that call, and forgotten as the
 * call changes anything (a visit ended, the crane let go). So is `picksUpAt` (a stop's pick-up rule and the room ahead,
 * the same for each car of the train, asked once a car). And which engines are each line's (`lineEngines`), by the changes
 * to `lineIdOf` and `routes`. `on` off: asked afresh each time (for comparisons). `verify`:
 * each kept answer is asked afresh too, and a difference throws (src/economy/sections-memo.test.ts).
 */
export const ECONOMY_MEMO = { on: true, verify: false, hits: { service: 0, picks: 0, lines: 0 } };

/** A Map that counts its changes (`changes`: bumped by every set, delete and clear), for what's kept by its contents. */
class CountedMap<K, V> extends Map<K, V> {
  changes = 0;
  override set(key: K, value: V): this {
    this.changes++;
    return super.set(key, value);
  }
  override delete(key: K): boolean {
    this.changes++;
    return super.delete(key);
  }
  override clear(): void {
    this.changes++;
    super.clear();
  }
}

/**
 * Depots, their piles and the cargo riding on wagons. Pure and deterministic: everything advances in whole sim
 * ticks from `tick()`, called once after every `Sim.tick()`.
 */
export class Economy {
  private readonly depots: DepotState[] = [];
  private readonly byPiece = new Map<number, DepotState>();
  private readonly cargo = new Map<number, CarCargo>();
  /** Coach car id → the people riding it. */
  private readonly riders = new Map<number, Riders>();
  /** Engine car id → its train's route (see `Route`). Trains with none are served at any depot they pass. */
  private readonly routes = new CountedMap<number, Route>();
  /** Lines by id (see `Line`), and the line each engine runs. */
  readonly lines = new Map<number, Line>();
  /** The player's boats, by id (Game mode's River barges: src/game/boats.ts). */
  readonly boats = new Map<number, BoatState>();
  /** Loads boats have dropped at a dock other than where they picked them up (the goal "Float goods down the river"). */
  boatDelivered = 0;
  /** Cars whose trains are held still where they stand, whatever else says (a train on the ferry abroad). */
  readonly held = new Set<number>();
  /** What each yard is building (by its depot id), saved with the map: src/game/yards.ts. */
  readonly yardOrders = new Map<number, YardOrder>();
  /** Cargo ships and train ferries built at shipyards (they call at harbours, sail from slips). */
  shipsBuilt = 0;
  ferriesBuilt = 0;
  /** Loads cargo ships have taken from harbours (the goal "Send a ship abroad"). */
  shipLoads = 0;
  /** Engine car id → its line's id (counted: `lineEngines`'s index is kept by its `changes`). */
  readonly lineIdOf: Map<number, number> = new CountedMap<number, number>();
  /** Town id → plank bundles delivered there (by train or by hand). */
  readonly delivered = new Map<number, number>();
  /** Town id → everything delivered there, by kind (planks are counted in `delivered` too). */
  readonly deliveredGoods = new Map<number, Bag>();
  /**
   * Town id → what was delivered there while it was joined by road to another town (roads spec D2), by kind: a part
   * of it counts again toward the town's growth (`roadBonus`, town-life.ts). Only ever goes up, so a road taken up
   * later never takes a level away.
   */
  readonly roadGot = new Map<number, Bag>();
  /** Is this town joined by road to another now (Game mode's towns: `TownLife`; null: never)? Asked per delivery. */
  joinedByRoad: ((townId: number) => boolean) | null = null;
  /**
   * Station depot id → goods in its yard for its delivery van (roads spec D5), those riding the van counted too until
   * they're handed over. Saved (`vanYard`).
   */
  readonly vanYard = new Map<number, Bag>();
  /**
   * Does this unit, landing at a town's station, go on the van yard (for a town off the line) rather than to the town
   * (Game mode: `TownLife`, with `DeliveryVans`; null: never)? Asked per unit as the crane lands it.
   */
  toVan: ((d: DepotState, kind: CargoKind) => boolean) | null = null;
  /** A unit went on a station's van yard (the van loads up and goes). */
  onVanYard: ((d: DepotState) => void) | null = null;
  /**
   * Town id → the place under way there (Game mode's civic and leisure places, game/places.ts): its id and the goods it
   * has had so far, by kind. Saved (`placePlans`).
   */
  readonly placePlans = new Map<number, { id: string; got: Bag }>();
  /** Each overhauled engine's grade and its seconds left in the works, by its car's id (game/overhauls.ts). Saved. */
  readonly overhauls = new Map<number, { grade: number; left: number }>();
  /**
   * The Royal shed (game/royal.ts): given with the map's first Royal Train (null: not yet), the train's name and line
   * kept while it's stored there. Saved.
   */
  royalShed: { name: string; line: number } | null = null;
  /** Each town's royal visit: its smile's seconds left, and the seconds till another (game/royal.ts). Saved. */
  readonly royalVisits = new Map<number, { left: number; year: number }>();
  /**
   * Each town's last fair (game/fairs.ts): seconds of it and of its year left, and its props by the station. A town with
   * one has held a fair. Saved (`fairs`).
   */
  readonly fairs = new Map<number, { left: number; year: number; props: number[] }>();
  /**
   * How many more of `kind` town `townId`'s place under way wants (Game mode: `TownLife`; null: none). Such a unit,
   * landing at the town's station, goes into the place (unpaid, not toward growth) before anything else.
   */
  placeWants: ((townId: number, kind: CargoKind) => number) | null = null;
  /** A unit went into a town's place under way. */
  onPlaceGoods: ((d: DepotState) => void) | null = null;
  /**
   * Grand projects started on this map (Game mode, game/grand.ts), by project id: the city it's in, its stages done,
   * the goods its stage under way has had, its site's prop. Saved (`grandPlans`).
   */
  readonly grandPlans = new Map<string, { id: string; townId: number; stage: number; got: Bag; prop: number; riders?: number; big?: boolean }>();
  /** Town id → what the Great Exhibition gave it toward its growth when it opened (game/grand.ts). Saved. */
  readonly grandGift = new Map<number, Bag>();
  /**
   * A unit of `kind` lands at town station `d`: does its city's grand project under way take it for its stage (Game
   * mode: `GrandWorks`, which counts it in; null: never)? Taken, it goes into the project (unpaid, not toward growth),
   * after the town's place under way has had what it wants.
   */
  grandTake: ((d: DepotState, kind: CargoKind) => boolean) | null = null;
  /**
   * A unit of `kind` lands at halt `d`: does a wonder's stage under way there take it (Game mode, game/wonders.ts: the
   * summit's halt)? Taken, it goes into the stage (unpaid), before anything a town might have of it: a wonder's halt is
   * no town's.
   */
  wonderTake: ((d: DepotState, kind: CargoKind) => boolean) | null = null;
  /** Is this halt a wonder's (game/wonders.ts: the summit's)? It takes goods, its stage's, as no other halt does. */
  wonderStop: ((d: DepotState) => boolean) | null = null;
  private readonly services = new Map<number, Service>();
  /** Each stop list's `Later`s (see `laterOf`), and the counters they're keyed on. */
  private readonly laterCache = new WeakMap<readonly RouteStopDef[], LaterCache>();
  /** Bumped when a route is set (a line edited) or a depot's Automatic changes. */
  private stopsStamp = 0;
  /** Bumped when a routed train's next stop changes (a route set, a stop left or skipped): departure boards redraw then. */
  private nextStamp = 0;
  /** Changes whenever a routed train's next stop may have: what a departure board shows (never read per frame). */
  get nextVersion(): number {
    return this.nextStamp + this.stopsStamp;
  }
  /** Bumped when goods reach a town (what it still wants may change). */
  private wantsStamp = 0;
  private events: EconomyEvent[] = [];
  /** Each train's and boat's delivery history (src/economy/history.ts): fed by the crane's moves and riders' steps. */
  readonly history = new HaulLog();
  /** The other half of the event double buffer (no new array each drain). */
  private drained: EconomyEvent[] = [];
  /** Station events since the last drain (see `StationEvent`), and the other half of their double buffer. */
  private stationLog: StationEvent[] = [];
  private stationDrained: StationEvent[] = [];
  /** Trains stopping at kit pieces' stops (a platform's dwell: see `KitStops`). */
  readonly kitStops: KitStops;
  /**
   * Road vehicles (roads spec §3: vans and buses), ticked here with the trains' work so a headless run moves them too.
   * Nothing at all while they're all parked.
   */
  readonly roadVehicles = new RoadVehicles();

  constructor(
    readonly layout: Layout,
    readonly sim: Sim,
  ) {
    // A kit with a depot on it (Game mode's halts) stops trains as the depot does, for its work: not for its dwell too.
    this.kitStops = new KitStops(layout, sim, (pieceId) => this.byPiece.has(pieceId));
    // (A train that turns round keeps its id: its visit to a stop and its school run's pass end there, as when a turn
    // gave it a new id.)
    sim.onTurnedRound?.((id) => this.turnedRound(id));
    // (The history's game time: the ticks run, till the game puts its session clock in.)
    this.history.clock = () => this.ticksRun * SIM_DT;
    this.kitStops.onStop = (kind, pieceId, trainId) => this.stationNote(kind, pieceId, trainId, -1);
    sim.speedCap = (train) => this.capFor(train);
    // (A train the router holds short of points claims nothing there: routing spec §13 step 7.)
    sim.waitsAt = (train) => this.router.waitsAt(train);
    sim.standsWithin = (train) => this.sections.standsWithin(train);
    sim.turnsNose = (train) => this.sections.turnsNose(train) || !!this.dispatcher?.q9Turns(train);
    this.sections = new Sections(layout, sim, {
      dispatchedWay: (engine) => this.dispatcher?.grantedWay(engine)?.pieces,
      lineOf: (engine) => {
        const id = this.lineIdOf.get(engine);
        return id !== undefined && this.lines.has(id) && this.routes.has(engine) ? id : -1;
      },
      live: (lineId) => this.lineEngines(lineId),
      target: (engine) => this.headingFor(engine),
      lap: (engine) => this.lapOf(engine),
      stopPieces: (lineId) => {
        const line = this.lines.get(lineId);
        const out: number[] = [];
        for (const st of line?.stops ?? []) {
          const d = this.depots[st.depotId];
          if (d && this.onMap(d) && out[out.length - 1] !== d.pieceId) out.push(d.pieceId);
        }
        if (out.length > 1 && out[0] === out[out.length - 1]) out.pop();
        return out;
      },
      drive: (train) => this.drive(train),
      skipStops: (engine, pieces) => {
        const r = this.routes.get(engine);
        if (!r || r.stops.length === 0 || r.at) return;
        // (Aimed at via points on those pieces: they're passed, this time.)
        if (skipVias(r, r.stops.length, (k) => r.stops[k].via, pieces)) return;
        // (On to the first stop not on those pieces; all of them on it: as it was.)
        let i = r.next % r.stops.length;
        for (let k = 0; k < r.stops.length; k++) {
          const d = this.depots[r.stops[i].depotId];
          if (!d || !pieces.has(d.pieceId)) {
            if (r.next !== i) this.nextStamp++;
            r.next = i;
            return;
          }
          i = (i + 1) % r.stops.length;
        }
      },
      restsAt: (pieceId) => this.router.defaultOf(pieceId),
      sameDepot: (a, b) => this.sameDepot(a, b),
      keep: (engine) => this.router.ways.of(this.ownerOf(engine)),
    });
    this.router = new Router({
      layout,
      sim,
      routed: this.routes,
      // (Where it's heading: at a stop, the one after, as sections have it, or a via point on the way there. Not the stop
      // it's at: leaving a stop right before points, it would ask for nothing and run over them as they lie, set for the
      // train ahead.)
      goal: (engine) => this.goalOf(engine, 0),
      then: (engine) => this.goalOf(engine, 1),
      lapRule: (engine) => this.sections.lapRule(engine),
      owner: (engine) => this.ownerOf(engine),
      drive: (train) => this.drive(train),
      // (A train the dispatcher handed to sections (`HANDOFF`): sections' steering.)
      granted: (engine) => (this.dispatcher && !this.dispatcher.released(engine) ? this.dispatcher.steerHint(engine) : this.sections.steerHint(engine)),
      awaitingGrant: (engine) => (this.dispatcher && !this.dispatcher.released(engine) ? this.dispatcher.awaiting(engine) : this.sections.awaitingGrant(engine)),
      grantedWay: (engine) => (this.dispatcher && OWNER.on ? this.dispatcher.grantedWay(engine) : null),
      soon: this.sections.steerSoon,
      fullAt: (engine) => this.fullAt(engine),
    });
    // (Path signals read the router's locks: signals spec §3.1.)
    const router = this.router;
    sim.pathLocks = { locks: (t, points, choice) => router.pathLocks(t, points, choice), way: (t, id, entry) => router.pathWay(t, id, entry), version: () => router.locksVersion };
    // (And sections' waiting points: a mark shows clear for a line's train only once its move past it is granted.)
    const sections = this.sections;
    sim.signalGate = {
      at: (ref) => {
        // (The train held standing at it first: a path signal is red only for the train named, and sections' gate can
        // name one further back in the slot while the one at the signal is held for another (own-12, 162 s).)
        const h = HELD_RED ? this.heldGateAt(ref) : -1;
        return h !== -1 ? h : sections.gateAt(ref);
      },
      // (Worked out first: the sim reads the gate only once its version changes.)
      version: () => {
        if (HELD_RED && this.heldGateTick !== this.sim.ticks) this.refreshHeldGate();
        return sections.gateVersion() * 65536 + (HELD_RED ? this.heldGateVer : 0);
      },
      callOn: (ref, trainId) => sections.callOnAt(ref, trainId),
    };
    // (Shown red, display only: the train held standing at a signal: `SHOWN_RED`.)
    sim.shownRed = SHOWN_RED
      ? {
          at: (ref) => this.heldGateAt(ref),
          version: () => {
            if (this.heldGateTick !== this.sim.ticks) this.refreshHeldGate();
            return this.heldGateVer;
          },
        }
      : null;
    this.stalls = new Stalls(sim, this.sections, {
      lineOf: (engine) => this.lineIdOf.get(engine) ?? -1,
      routeWait: (engine) => this.dispatcher?.waitingOn(engine) ?? this.router.waitingOn(engine),
      dispatched: (engine) => {
        const t = this.dispatcher ? this.sim.findCar(engine)?.train : undefined;
        return !!t && this.dispatcher!.holds(t);
      },
      // (A train with no stops goes anywhere: it gives way first.)
      routed: (engine) => (this.routes.get(engine)?.stops.length ?? 0) > 0,
      goal: (engine) => this.goalOf(engine, 0),
      otherRoad: (id, by) => {
        const t = sim.getTrain(id);
        return !!t && this.router.giveWayRoad(t, sim.piecesUnder(by));
      },
    });
    this.breakdown = new Breakdown(layout, sim, {
      onLine: (engine) => this.lineIdOf.has(engine),
      locked: (pieceId) => this.router.locked(pieceId),
      thrown: (pieceId) => this.router.onSwitch?.(pieceId),
      removed: () => this.prune(),
    });
  }

  /**
   * Where a routed train is aimed on its way into stop `i`: its next via point not passed, else the stop's piece (`skip`:
   * aims on, see `aimOf`); −1 while there's none on the map.
   */
  private aim(r: Route, i: number, skip = 0, engine = -1): number {
    const d = this.depots[r.stops[i].depotId];
    const stop = d && this.onMap(d) ? (skip === 0 && engine !== -1 && this.tracks.has(d.id) ? this.trackFor(engine, d) : d.pieceId) : -1;
    if (!r.stops.some((s) => s.via && s.via.length > 0)) return skip === 0 ? stop : -1;
    return aimOf(r, r.stops.length, i, (k) => r.stops[k].via, (p) => !!this.layout.getPiece(p), stop, skip);
  }

  /**
   * Where a routed engine is heading (the router's goal, sections' target): its next stop's piece, or standing at it
   * (`at`) the stop after (a different depot), or a via point on the way there (`skip`: aims on, see `aimOf`). −1: none.
   */
  private goalOf(engine: number, skip: number): number {
    const r = this.routes.get(engine);
    if (!r || r.stops.length === 0) return -1;
    let i = r.next % r.stops.length;
    // (At its stop: the stop after, a different depot; past any it has run onto already, between its front and this
    // one: it comes to them as soon as it's off this one. Aimed at one behind its front, the router would ask for
    // nothing, or for the way back round to it, and it would run over the points ahead as they lie.)
    if (r.at) {
      const here = r.stops[i].depotId;
      const hereD = this.depots[here];
      const hereAt = hereD ? this.trackAt(engine, hereD) : -1;
      const train = this.sim.findCar(engine)?.train;
      for (let k = 0; k < r.stops.length; k++) {
        const id = r.stops[i].depotId;
        if (id !== here) {
          const d = this.depots[id];
          if (!train || !d || !this.onMap(d) || !ranOnto(train.bogies, this.drive(train), hereAt, d.pieceId)) break;
        }
        i = (i + 1) % r.stops.length;
      }
    }
    if (skip === 0) this.full.delete(engine);
    return this.aim(r, i, skip, engine);
  }

  /**
   * Which of depot `d`'s tracks routed engine `engine` is sent to (it has several): the one its train is on already;
   * else the one it was given, while no other train is on it; else the first free one, in order (the depot's own track,
   * then track 2, then 3): no train on it and none given it. All taken: the first, and it's marked to wait short of the
   * ladder (`fullAt`). Of the tracks on the train's own railway (`networkOf`), where any are. Every train of a line
   * comes to the same answer in the same state.
   */
  private trackFor(engine: number, d: DepotState): number {
    const found = this.sim.findCar(engine);
    if (!found) return d.pieceId;
    const mine = this.sim.piecesUnder(found.train.id);
    // (Only the tracks on its own railway: a second track joined to another line than the yard's own, as the user's
    // 2026-11-22 warehouse, is that line's trains' track, never one a train of the yard's own line is sent to.)
    const net = this.networkOf(found.train.bogies[0].pieceId);
    const all = this.reachableTracks(d);
    const ours = all.filter((p) => this.networkOf(p) === net);
    const tracks = ours.length > 0 ? ours : all;
    const on = tracks.find((p) => mine.has(p));
    if (on !== undefined) {
      this.trackOf.set(engine, { depotId: d.id, pieceId: on });
      return on;
    }
    const taken = (p: number) => {
      if (this.sim.pieceOccupied(p)) return true;
      for (const [e, t] of this.trackOf) {
        if (e === engine || t.pieceId !== p) continue;
        // (Given to a train still heading there: its route's next stop is this depot. Not one on another railway, which
        // can never come: the user's 2026-11-26 map, Sprocket aimed from its own loop at Warehouse 2 on the main line
        // held its one track for good, and Teal line 2 waited at its points for it, the main line jammed behind.)
        const r = this.routes.get(e);
        const other = r && r.stops.length > 0 && r.stops[r.next % r.stops.length].depotId === t.depotId ? this.sim.findCar(e) : undefined;
        if (other && this.networkOf(other.train.bogies[0].pieceId) === this.networkOf(p)) return true;
      }
      return false;
    };
    const had = this.trackOf.get(engine);
    if (had && had.depotId === d.id && tracks.includes(had.pieceId) && !taken(had.pieceId)) return had.pieceId;
    const free = tracks.find((p) => !taken(p));
    if (free !== undefined) {
      this.trackOf.set(engine, { depotId: d.id, pieceId: free });
      return free;
    }
    this.trackOf.delete(engine);
    this.full.set(engine, d.id);
    return tracks[0];
  }

  /**
   * A routed train whose next stop's tracks are all taken: where it waits (the router stands it short of the first of
   * these points on its way: the stop's ladder), and for whom (an engine standing on one of the tracks; −1 if none is).
   */
  fullAt(engine: number): { ladder: ReadonlySet<number>; by: number } | null {
    const id = this.full.get(engine);
    if (id === undefined) return null;
    const t = this.tracks.get(id);
    const d = this.depots[id];
    if (!t || !d) return null;
    const tracks = new Set([d.pieceId, ...t.roads.map((r) => r.pieceId)]);
    let by = -1;
    for (const tr of this.sim.trains()) {
      if (!tr.bogies.some((b) => tracks.has(b.pieceId))) continue;
      by = tr.cars.find((c) => c.kind === "engine")?.id ?? -1;
      if (by !== -1) break;
    }
    if (by === -1) for (const [e, g] of this.trackOf) if (g.depotId === id && e !== engine) by = e;
    return { ladder: this.joinsOf(d).points, by };
  }

  /**
   * Depot `d`'s tracks a train can reach: its own, then each further track joined to a line (laid beside it by the
   * card, joined by the player's points: until then it's no track of the industry to routes). Joined to the same
   * track as the yard's own, or to another line altogether (the user, 2026-11-22: a warehouse's second track on a line
   * of its own, "I should be able to stop at the warehouse on the second track"): its trains are sent there (`trackFor`
   * gives each train the tracks on its own railway: `networkOf`) and the map draws their way into it.
   */
  reachableTracks(d: DepotState): number[] {
    return [d.pieceId, ...this.roadsOf(d.id).map((r) => r.pieceId).filter((p) => this.joinedTrack(d, p))];
  }

  /** Depot `d`'s further tracks no train can reach yet (joined to no line). */
  unjoinedTracks(d: DepotState): number[] {
    return this.roadsOf(d.id).map((r) => r.pieceId).filter((p) => !this.joinedTrack(d, p));
  }

  /**
   * Is further track `road` of depot `d` joined to a line: to the yard's own track, or to any track but the depot's own
   * tracks and the open-ended straights laid with them? Kept per layout revision and tracks version (the router asks
   * as it aims, each tick).
   */
  private joinedTrack(d: DepotState, road: number): boolean {
    if (this.joinsOf(d).reach.has(road)) return true;
    const key = `${this.layout.revision}|${this.tracksVersion}`;
    let had = this.joinedOf.get(d.id);
    if (!had || had.key !== key) this.joinedOf.set(d.id, (had = { key, of: new Map() }));
    let joined = had.of.get(road);
    if (joined === undefined) {
      const net = this.networkOf(road);
      const t = this.tracks.get(d.id);
      const mine = new Set<number>([d.pieceId, ...(t?.roads ?? []).map((r) => r.pieceId), ...(t?.ends ?? [])]);
      joined = false;
      for (const p of this.layout.pieceIds())
        if (!mine.has(p) && this.networkOf(p) === net) {
          joined = true;
          break;
        }
      had.of.set(road, joined);
    }
    return joined;
  }
  private readonly joinedOf = new Map<number, { key: string; of: Map<number, boolean> }>();

  /** Per depot of several tracks, at a layout revision: the pieces joined to its track, and the points into its tracks. */
  private joins = new Map<number, { rev: number; reach: ReadonlySet<number>; points: ReadonlySet<number> }>();
  /**
   * What's joined to depot `d`'s own track (all the track a train there could run on), and the points a train comes
   * to first on its way into any of its tracks: walking out from each track's ends past plain track to the first
   * points (and an older save's ladder). Worked out once a change of the track (a walk of the line), not per tick.
   */
  private joinsOf(d: DepotState): { reach: ReadonlySet<number>; points: ReadonlySet<number> } {
    const rev = this.layout.revision;
    const had = this.joins.get(d.id);
    if (had && had.rev === rev) return had;
    const L = this.layout;
    const reach = new Set<number>([d.pieceId]);
    const todo = [d.pieceId];
    while (todo.length > 0) {
      const id = todo.pop()!;
      const p = L.getPiece(id);
      if (!p) continue;
      const n = getPieceDef(p.type, p.flipped).connectors.length;
      for (let i = 0; i < n; i++) {
        const o = L.joinedConnector(connectorRef(id, i));
        if (o === -1) continue;
        const q = pieceOfRef(o);
        if (!reach.has(q)) {
          reach.add(q);
          todo.push(q);
        }
      }
    }
    const t = this.tracks.get(d.id);
    const points = new Set<number>(t?.ladder ?? []);
    const tracks = [d.pieceId, ...(t?.roads ?? []).map((r) => r.pieceId)];
    const mine = new Set(tracks);
    for (const start of tracks) {
      const p = L.getPiece(start);
      if (!p) continue;
      for (const end of [0, 1]) {
        let ref = connectorRef(start, end);
        for (let guard = 0; guard < 24; guard++) {
          const o = L.joinedConnector(ref);
          if (o === -1) break;
          const q = pieceOfRef(o);
          const qp = L.getPiece(q);
          if (!qp || mine.has(q)) break;
          const def = getPieceDef(qp.type, qp.flipped);
          if (def.isSwitch || def.connectors.length !== 2) {
            points.add(q);
            break;
          }
          ref = connectorRef(q, indexOfRef(o) === 0 ? 1 : 0);
        }
      }
    }
    const out = { rev, reach, points };
    this.joins.set(d.id, out);
    return out;
  }

  /** Are pieces `a` and `b` tracks of the same depot (a depot of several tracks: any two of them)? */
  sameDepot(a: number, b: number): boolean {
    const da = this.byPiece.get(a);
    return !!da && da.id === this.byPiece.get(b)?.id;
  }

  /** Its aims round one lap from the one it has now (`lapAims`: sections' `circling`). */
  private lapOf(engine: number): number[] {
    const r = this.routes.get(engine);
    if (!r || r.stops.length === 0) return [];
    let i = r.next % r.stops.length;
    if (r.at) {
      const here = r.stops[i].depotId;
      for (let k = 0; k < r.stops.length && r.stops[i].depotId === here; k++) i = (i + 1) % r.stops.length;
    }
    const onMap = (p: number) => !!this.layout.getPiece(p);
    const stop = (k: number) => {
      const d = this.depots[r.stops[k].depotId];
      return d && this.onMap(d) ? d.pieceId : -1;
    };
    return lapAims(r.stops.length, i, viaDone(r, i), (k) => r.stops[k].via, onMap, stop);
  }

  /** Where a routed engine is aimed now, for the map: its next stop's piece (at it, that stop), or a via point on the way; −1: none. */
  aimOf(engine: number): number {
    const r = this.routes.get(engine);
    if (!r || r.stops.length === 0) return -1;
    // (Standing at a stop: that stop, for the map's ribbon, which draws the legs on from it.)
    if (r.at) {
      const d = this.depots[r.stops[r.next % r.stops.length].depotId];
      return d && this.onMap(d) ? this.trackAt(engine, d) : -1;
    }
    return this.goalOf(engine, 0);
  }

  /** Which of depot `d`'s tracks engine `engine`'s train stands on (a depot of several), else the depot's own piece. */
  private trackAt(engine: number, d: DepotState): number {
    if (!this.tracks.has(d.id)) return d.pieceId;
    const found = this.sim.findCar(engine);
    if (!found) return d.pieceId;
    for (const b of found.train.bogies) if (this.byPiece.get(b.pieceId)?.id === d.id) return b.pieceId;
    return d.pieceId;
  }

  /** Whose kept ways (stickiness) a routed engine's plan keeps: its line's, else its own (as a negative number). */
  ownerOf(engine: number): number {
    return this.lineIdOf.get(engine) ?? -(engine + 1);
  }

  /**
   * Trains of a line that wait for each other (see sections.ts): a train in a slot (a passing loop's road, a line end)
   * goes on into the single track ahead only holding it and a slot at its far end.
   */
  readonly sections: Sections;
  /** Which way routed trains go, and the points set for them (and lever taps on points): see routing/router.ts. */
  readonly router: Router;
  /** Trains stuck for good (a ring of waits, or a line's held train in the way), for their cards: see stalls.ts. */
  readonly stalls: Stalls;
  /** Breakdown cranes at work (Game mode's Breakdown crane: src/economy/breakdown.ts). */
  readonly breakdown: Breakdown;

  /**
   * Where a routed engine is going: its next stop's piece, or (standing at it) the next different depot's; −1: no
   * route, or that stop isn't on the map.
   */
  routeTarget(engine: number): number {
    return this.headingFor(engine);
  }


  /**
   * Checks run after every tick (the train invariants, src/sim/invariants.ts: dev builds, QA, the play-throughs).
   * Null in a production build: nothing is checked.
   */
  checker: { check(): void } | null = null;

  /** Why a routed engine is held by sections (null: it isn't). */
  sectionWait(engine: number): BlockWait | null {
    return this.sections.waitOf(engine);
  }

  /** Register a depot on a piece. `craneAt` defaults to the middle of the piece's track. */
  addDepot(role: DepotRole, pieceId: number, townId = -1, craneAt?: number): DepotState {
    const p = this.layout.getPiece(pieceId);
    const len = p ? pathLength(getPieceDef(p.type, p.flipped).paths[0].geom) : 216;
    const d: DepotState = { id: this.depots.length, pieceId, role, townId, auto: true, waitFull: false, takesAll: false, piles: new Int32Array(CARGO_SLOTS), timer: 0, rate: 1, powerAsk: 0, craneAt: craneAt ?? len / 2, waiting: 0, wants: [], flyers: 0, sheds: 0, modes: Array.from({ length: CARGO_SLOTS }, () => null), others: "both", keeps: Array.from({ length: CARGO_SLOTS }, () => null), stock: new Int32Array(CARGO_SLOTS), quayKeep: 0 };
    if (role === "warehouse" && this.liftLoad) d.stack = LIFT_STACK;
    // An endless heap is full from the start.
    if (RECIPES[role].endless) for (const k of RECIPES[role].gives) d.piles[CARGO[k].index] = capAt(d);
    this.depots.push(d);
    this.byPiece.set(pieceId, d);
    return d;
  }

  depot(id: number): DepotState | undefined {
    return this.depots[id];
  }

  /** The depot with this id if it's on the map (`onMap`): undefined for an unknown id or one whose piece was taken up. */
  liveDepot(id: number): DepotState | undefined {
    const d = this.depots[id];
    return d && this.onMap(d) ? d : undefined;
  }

  /**
   * A depot's further tracks (depot tracks, docs/superpowers/specs/2026-11-04-depot-tracks.md): `roads` are the pieces
   * its crane stands over on each further track (its own is track 1), `ends` the rest of those tracks (kept as they are
   * when another is added), `ladder` the crossovers, straights and buffers joining them to the line. Each road is the
   * depot to everything else (same id, piles, settings and modes: it reads them through to the depot), so a route's
   * stop at the depot is called at on any track; only its piece and crane point are its own. One crane serves them all,
   * a train at a time (`craneTurn`). Roads aren't among `allDepots` (they make nothing and aren't counted).
   */
  setTracks(depot: DepotState, roads: readonly number[], ends: readonly number[], ladder: readonly number[]): void {
    const states = roads.map((pieceId) => {
      const known = this.byPiece.get(pieceId);
      if (known && known.id === depot.id) return known;
      const p = this.layout.getPiece(pieceId);
      const len = p ? pathLength(getPieceDef(p.type, p.flipped).paths[0].geom) : 216;
      const road = Object.create(depot, { pieceId: { value: pieceId, enumerable: true }, craneAt: { value: Math.min(depot.craneAt, len), enumerable: true } }) as DepotState;
      this.byPiece.set(pieceId, road);
      return road;
    });
    if (states.length === 0 && ends.length === 0 && ladder.length === 0) this.tracks.delete(depot.id);
    else this.tracks.set(depot.id, { roads: states, ends: [...ends], ladder: [...ladder] });
    this.tracksVersion++;
  }

  /** A depot's further tracks as laid (`setTracks`), on the map or not; undefined: it has one track. */
  tracksOf(depotId: number): DepotTracks | undefined {
    return this.tracks.get(depotId);
  }

  /**
   * A depot's further tracks on the map now, beside its yard (its roads, in order: track 2, track 3). One left behind
   * when the yard was moved isn't one of its tracks (the user's 2026-11-26 map: Warehouse 2 moved onto the main line,
   * its second and third tracks lying loose where it was, so its card said "It has 3 tracks already" and offered no
   * second track beside it where it stands now); moved back beside it, it is again.
   */
  roadsOf(depotId: number): readonly DepotState[] {
    const t = this.tracks.get(depotId);
    if (!t) return NO_ROADS;
    // (Kept per layout revision, pieces, joints and tracks version: asked many times a tick.)
    const L = this.layout;
    const had = this.roadsKept.get(depotId);
    if (had && had.rev === L.revision && had.pieces === L.piecesVersion && had.joints === L.jointsVersion && had.tracks === this.tracksVersion) return had.roads;
    const yard = this.depots[depotId];
    const roads = t.roads.filter((r) => this.onMap(r) && (!yard || besideYard(L, yard.pieceId, r.pieceId)));
    this.roadsKept.set(depotId, { rev: L.revision, pieces: L.piecesVersion, joints: L.jointsVersion, tracks: this.tracksVersion, roads });
    return roads;
  }
  private readonly roadsKept = new Map<number, { rev: number; pieces: number; joints: number; tracks: number; roads: readonly DepotState[] }>();

  /** How many tracks a depot has now: its own, and its roads on the map. */
  trackCount(depotId: number): number {
    return 1 + this.roadsOf(depotId).length;
  }

  /** Changes when any depot's tracks are set (for views drawn from them). */
  tracksVersion = 0;
  private readonly tracks = new Map<number, DepotTracks>();
  /** Depot id → the train whose wagon its one crane is moving a unit for now (a depot of several tracks). */
  private readonly craneBy = new Map<number, number>();
  /** Depot id → where its crane stands now, along its track (mm; its home, `craneAt`, till it first runs). Not saved. */
  private readonly craneAtNow = new Map<number, number>();
  /** Routed engine → the track (a piece of a depot's) it's sent to at its next stop, a depot of several tracks. */
  private readonly trackOf = new Map<number, { depotId: number; pieceId: number }>();
  /** Routed engines whose next stop's tracks are all taken: they wait short of its ladder (`fullAt`). */
  private readonly full = new Map<number, number>();

  depotAtPiece(pieceId: number): DepotState | undefined {
    return this.byPiece.get(pieceId);
  }

  /**
   * The depots on the map: those whose piece is on the layout. A depot whose piece is taken up (its placement undone,
   * the piece removed) is kept, piles and all, under its id and piece, and is back here when the piece is (redo); while
   * it's gone it makes nothing, no train is served or steered there, and nothing counts it (QA: an undone Harvester
   * stayed listed). Worked out again only when pieces come or go.
   */
  allDepots(): readonly DepotState[] {
    if (this.liveVersion !== this.layout.piecesVersion || this.liveOf !== this.depots.length) {
      this.liveVersion = this.layout.piecesVersion;
      this.liveOf = this.depots.length;
      this.live = this.depots.filter((d) => this.layout.getPiece(d.pieceId));
    }
    return this.live;
  }
  private live: DepotState[] = [];
  private liveVersion = -1;
  private liveOf = -1;

  /**
   * Does this car's train keep its `kind` on board for a school set to Research first (`takesAll` on a school), at a
   * town or a workshop? While the research lacks some (`sinkWants`), a train keeps as many as it lacks (a routed one at
   * most one wagon's worth: `schoolHold`, issue #20), and a town or workshop takes the rest. A routed train keeps them while its line comes to such a school that takes them before
   * anywhere else but a town or workshop that does (`Later.school`); an unrouted one while it comes to one, the points
   * as they lie (`reachOf`: one on joined track it never comes to kept a workshop's planks on the train for good). Only
   * by the school's own visible setting: a school left sharing (its default) holds nothing back (the 2026-11-01 report).
   * A workshop still gets what it keeps for its waiting tray order (`reserved`). Cheap: lookups and the train's cars,
   * only at a town or workshop and only while the research lacks this good.
   */
  private keptForSchool(carId: number, kind: CargoKind, route: Route | null): boolean {
    const want = this.sinkWants?.(kind) ?? 0;
    if (want <= 0) return false;
    const found = this.sim.findCar(carId);
    if (!found) return false;
    if (route) {
      if (!(this.laterOf(route.stops, route.next % route.stops.length).school & (1 << CARGO[kind].index))) return false;
    } else {
      const all = this.allDepots();
      if (this.schoolsOf !== all) {
        this.schoolsOf = all;
        this.schools = all.filter((d) => d.role === "school");
      }
      const first = (d: DepotState) => d.takesAll && d.auto && (!this.accepts || this.accepts(d, kind));
      if (!this.schools.some(first)) return false;
      const reach = this.reachOf(found.train);
      if (!this.schools.some((d) => first(d) && reach.has(d.pieceId))) return false;
    }
    // A hand-run train keeps all the research lacks; a routed one at most one wagon's worth (`schoolHold`). (Issue #20:
    // capping hand-run trains too failed 6 of the 9 balance seeds, not 3, and the goals play-through: holding all
    // carried planks past the first town to the towns beyond the school while the line was still hand-run.)
    if (!route) return this.onBoard(found.train, kind) <= want;
    return this.schoolHold(found.train, kind, want, carId).keeps;
  }

  /**
   * What a train on a route holds of `kind` for a school set to Research first, at most `want` (what the research
   * lacks) and at most `schoolHoldCap`, so the other wagons stay free to drop at towns and the workshop and to load other goods (issue
   * #20: planks held for the school filled both timber wagons, so at the forest they took no logs and a city starved).
   * Its cars of `kind` front to back: the first is held (trimmed to the limit as it drops the rest), later ones only
   * while they fit whole in what's left. `keeps`: `carId` is one held. `held`: how many are held. Cheap: the train's cars.
   */
  private schoolHold(train: Train, kind: CargoKind, want: number, carId: number): { keeps: boolean; held: number } {
    const limit = Math.min(want, this.schoolHoldCap);
    let room = limit;
    let held = 0;
    let first = true;
    let keeps = false;
    for (const car of train.cars) {
      const c = this.cargo.get(car.id);
      if (c?.kind !== kind || c.count <= 0) continue;
      const fits = first ? limit > 0 : c.count <= room;
      if (car.id === carId) keeps = fits && c.count <= room;
      if (fits) {
        const h = Math.min(c.count, room);
        held += h;
        room -= h;
      }
      first = false;
    }
    return { keeps, held };
  }

  /**
   * The most a train on a route holds for a school set to Research first: one wagon's worth (`wagonCapacity`: more with heavy
   * wagons). (Issue #20's balance runs also tried a third of the train's capacity for the good: the same on the nine
   * seeds, and harder to say.)
   */
  get schoolHoldCap(): number {
    return this.wagonCapacity;
  }

  /**
   * How many of `kind` a train holds for a school set to Research first, for its engine card: a routed one's
   * `schoolHold`, a hand-run one's all the research lacks. 0: none.
   */
  heldForSchool(trainId: number, kind: CargoKind): number {
    const train = this.sim.getTrain(trainId);
    const want = this.sinkWants?.(kind) ?? 0;
    if (!train || want <= 0) return 0;
    if (!this.routeOfTrain(train)) return Math.min(want, this.onBoard(train, kind));
    return this.schoolHold(train, kind, want, -1).held;
  }
  private schools: DepotState[] = [];
  private schoolsOf: readonly DepotState[] | null = null;

  /**
   * The pieces a hand-run train comes to from where it is, the way it's driven: the points as they lie (facing ones as
   * set, trailing ones whichever way), turning back at the end of a line (a buffer, or track that just stops) as trains
   * do, until it would go round the same way again. Kept per train till its front is on another piece, it's driven the
   * other way, or pieces, joints or points change.
   */
  private reachOf(train: Train): ReadonlySet<number> {
    const l = this.layout;
    const forward = this.drive(train) >= 0;
    const b = forward ? train.bogies[0] : train.bogies[train.bogies.length - 1];
    const key = `${b.pieceId}:${b.pathIndex}:${b.reversed !== !forward}:${l.piecesVersion}:${l.jointsVersion}:${l.switchesVersion}`;
    const kept = this.reaches.get(train.id);
    if (kept && kept.key === key) return kept.pieces;
    const pieces = new Set<number>([b.pieceId]);
    const piece = l.getPiece(b.pieceId);
    if (piece) {
      const path = getPieceDef(piece.type, piece.flipped).paths[b.pathIndex];
      // Leaving the piece: by `to` heading along its path, by `from` heading back (flipped when driven backward).
      const back = b.reversed === forward;
      let at = b.pieceId;
      let entry = back ? (path.to ?? -1) : path.from;
      let exit = back ? path.from : (path.to ?? -1);
      const seen = new Set<number>();
      for (let k = 0; k < SEARCH; k++) {
        const n = nextPiece(l, at, exit);
        if (!n) {
          // The end of the line: it turns back, out the way it came onto this piece.
          const turn = ~(at * MAX_CONNECTORS + exit + 1);
          if (entry < 0 || seen.has(turn)) break;
          seen.add(turn);
          [entry, exit] = [exit, entry];
          continue;
        }
        const state = n.pieceId * MAX_CONNECTORS + n.entry;
        if (seen.has(state)) break;
        seen.add(state);
        pieces.add(n.pieceId);
        const ways = waysFrom(l, n.pieceId, n.entry);
        if (ways.length === 0) break;
        const w = ways[ways.length > 1 ? pointsWayFrom(l, n.pieceId, n.entry, ways.length) : 0] ?? ways[0];
        at = n.pieceId;
        entry = n.entry;
        exit = w.exit;
      }
    }
    this.reaches.set(train.id, { key, pieces });
    return pieces;
  }
  private readonly reaches = new Map<number, { key: string; pieces: Set<number> }>();

  /** How many of `kind` a train has on board. */
  private onBoard(train: Train, kind: CargoKind): number {
    let on = 0;
    for (const car of train.cars) {
      const c = this.cargo.get(car.id);
      if (c?.kind === kind) on += c.count;
    }
    return on;
  }

  /**
   * Per train, by cargo index: how many it had on board as it last loaded that good (its pass's load), and how many of
   * them schools have taken since. Not saved: after a load it starts from what's on board.
   */
  private readonly passes = new Map<number, { loaded: Int32Array; school: Int32Array }>();

  private passOf(train: Train, kind: CargoKind): { loaded: Int32Array; school: Int32Array } {
    let p = this.passes.get(train.id);
    if (!p) {
      p = { loaded: new Int32Array(CARGO_SLOTS).fill(-1), school: new Int32Array(CARGO_SLOTS) };
      this.passes.set(train.id, p);
    }
    const i = CARGO[kind].index;
    if (p.loaded[i] < 0) p.loaded[i] = this.onBoard(train, kind);
    return p;
  }

  /** What's left of a school's share (`SCHOOL_SHARE`) of this train's `kind` on this pass. */
  private schoolShareLeft(train: Train, kind: CargoKind): number {
    const p = this.passOf(train, kind);
    const i = CARGO[kind].index;
    return Math.max(0, Math.ceil(p.loaded[i] * SCHOOL_SHARE) - p.school[i]);
  }

  /**
   * Does a town this car's train goes on to want `kind`? A routed train: a later stop of its line is a town taking it;
   * an unrouted one: an automatic town on its track (joined to it) takes it. Asked at a school, while its research
   * lacks the good, and at a workshop whose yard holds what it keeps (`shopKeeps`). `schools`: a school left sharing
   * whose research lacks it counts as a town (the workshop shares with it too).
   */
  private townWantsAhead(carId: number, kind: CargoKind, route: Route | null, schools = false): boolean {
    const found = this.sim.findCar(carId);
    if (!found) return false;
    if (route) {
      const later = this.laterOf(route.stops, route.next % route.stops.length);
      return !!((schools ? later.sharers : later.towns) & (1 << CARGO[kind].index));
    }
    const net = this.networkOf(found.train.bogies[0].pieceId);
    return this.allDepots().some((d) => (d.role === "town" || (schools && d.role === "school" && !d.takesAll)) && d.auto && this.networkOf(d.pieceId) === net && (!this.accepts || this.accepts(d, kind)));
  }

  /** Are these two pieces on one network of track joined to one another? */
  onSameTrack(a: number, b: number): boolean {
    return this.networkOf(a) === this.networkOf(b);
  }

  /**
   * Which track network (pieces joined to one another) a piece is on: a number shared by every piece of it. Worked out
   * again only when joints are made or parted, or pieces come or go.
   */
  private networkOf(pieceId: number): number {
    const l = this.layout;
    if (this.netJoints !== l.jointsVersion || this.netPieces !== l.piecesVersion) {
      this.netJoints = l.jointsVersion;
      this.netPieces = l.piecesVersion;
      const up = new Map<number, number>();
      const root = (id: number): number => {
        if (!up.has(id)) up.set(id, id);
        let r = id;
        while (up.get(r) !== r) r = up.get(r)!;
        // Point the way there straight at the root, so a long line stays quick.
        let c = id;
        while (c !== r) {
          const u = up.get(c)!;
          up.set(c, r);
          c = u;
        }
        return r;
      };
      for (const id of l.pieceIds()) up.set(id, id);
      for (const j of l.joints()) {
        const a = root(pieceOfRef(j.a));
        const b = root(pieceOfRef(j.b));
        if (a !== b) up.set(a, b);
      }
      this.nets.clear();
      for (const id of l.pieceIds()) this.nets.set(id, root(id));
    }
    return this.nets.get(pieceId) ?? -1;
  }
  private readonly nets = new Map<number, number>();
  private netJoints = -1;
  private netPieces = -1;

  /** Is this depot on the map (its piece on the layout), not one whose piece was taken up? */
  onMap(d: DepotState): boolean {
    return this.layout.getPiece(d.pieceId) !== undefined;
  }

  cargoOf(carId: number): Readonly<CarCargo> {
    return this.cargo.get(carId) ?? EMPTY;
  }

  /** Put cargo straight onto a car (saves, tests). */
  /** Bumped whenever a wagon's goods or a coach's riders change: what shows loads redraws only then. */
  loadsVersion = 0;

  setCargo(carId: number, kind: CargoKind | null, count: number): void {
    this.loadsVersion++;
    if (count <= 0 || kind === null) {
      this.cargo.delete(carId);
      this.landedFrom.delete(carId);
      this.stockFrom.delete(carId);
    } else this.cargo.set(carId, { kind, count: Math.min(count, this.wagonCapacity) });
  }

  /**
   * Why Empty (tip a wagon's goods out, thrown away) would be refused now: "moving" (its train isn't standing),
   * "empty" (no goods on it: a coach's riders aren't goods, and stay), "none" (no such car, or off the rails), or null.
   */
  dumpRefusal(carId: number): "moving" | "empty" | "none" | null {
    const found = this.sim.findCar(carId);
    if (!found || found.train.derailed) return "none";
    if (this.cargoOf(carId).count <= 0) return "empty";
    return this.sim.standing(found.train) ? null : "moving";
  }

  /**
   * Empty: tip a standing wagon's goods out, thrown away (onto no pile, so no town or school is credited). What it
   * held, or null (nothing done: see `dumpRefusal`). What's held for a school is worked out from what's on board
   * (`heldForSchool`), so nothing else is kept to clear but the pass's count of that good, which starts afresh at the
   * next load once none is left on board.
   */
  dump(carId: number): { kind: CargoKind; count: number } | null {
    if (this.dumpRefusal(carId) !== null) return null;
    const train = this.sim.findCar(carId)!.train;
    const c = this.cargoOf(carId);
    const out = { kind: c.kind!, count: c.count };
    this.setCargo(carId, null, 0);
    // Beside a depot, the wagon's done there this visit (as Continue and Leave now do for a whole train): tipped out by
    // hand at a yard that gives the goods, the crane doesn't load it again as the train sets off (e2e:train-summary:
    // logs deleted in the forest yard, Go, and the crane put logs back on). Its next visit there works it as ever.
    const d = this.depotUnder(train);
    if (d) {
      const s = this.service(train.id);
      if (s.depot !== d) {
        this.endVisit(s);
        s.depotId = d.id;
        s.depot = d;
      }
      s.done.add(carId);
      if (s.phase === HALTED && s.carId === carId) {
        this.letCraneGo(s);
        s.phase = CRAWLING;
        s.ticks = 0;
      }
    }
    const p = this.passes.get(train.id);
    const i = CARGO[out.kind].index;
    if (p && p.loaded[i] >= 0) {
      if (this.onBoard(train, out.kind) === 0) {
        p.loaded[i] = -1;
        p.school[i] = 0;
      } else p.loaded[i] = Math.max(0, p.loaded[i] - out.count);
    }
    return out;
  }

  /** A depot on the map that takes `kind` from trains (for Empty's hint: "The Mill takes 🌾"), or null. */
  takerOf(kind: CargoKind): DepotState | null {
    for (const d of this.depots) {
      if (!d.auto || !this.onMap(d) || RECIPES[d.role].routedOnly) continue;
      if (this.takesNow(d, kind) && (!this.accepts || this.accepts(d, kind))) return d;
    }
    return null;
  }

  ridersOf(carId: number): Readonly<Riders> {
    return this.riders.get(carId) ?? NO_RIDERS;
  }

  /** Put people straight onto a coach (saves, tests): `count` who got on at depot `from`. */
  setRiders(carId: number, count: number, from: number): void {
    this.loadsVersion++;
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

  /** Someone got off a coach at station `to`, having got on at `from` (Game mode pays their fare). */
  onAlight: ((from: DepotState, to: DepotState, carId: number) => number | void) | null = null;

  /**
   * Would someone on this coach get off here (see `alightWho`)?
   */
  private canAlight(d: DepotState, carId: number): boolean {
    return this.alightWho(d, carId) >= 0;
  }

  /**
   * Which rider on this coach gets off here (an index into its riders), or −1: one whose place this stop is, or one who
   * wants anywhere at a town's stop other than the one they got on in (a lookout: from any town but a lookout), with
   * room in an airport's or a mast's lounge, and the train's route dropping riders here.
   */
  private alightWho(d: DepotState, carId: number): number {
    const r = this.riders.get(carId);
    if (!r || !riderStop(d)) return -1;
    if ((d.role === "airport" || d.role === "mast") && d.flyers >= loungeCap(d)) return -1;
    const route = this.routeOfCar(carId);
    if (route && !this.dropsAt(route, d, null)) return -1;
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
      if (lookout ? !this.isLookout(this.depots[from]) : this.quarterOf(from) !== this.quarterOf(d.id)) return i;
    }
    return -1;
  }

  /** Does a route stop at a place (`placeKey`) to set riders down there? */
  private routeGoesTo(route: Route, key: number): boolean {
    for (const s of route.stops) {
      if (s.action === "pick") continue;
      const d = this.liveDepot(s.depotId);
      if (d && riderStop(d) && this.placeKey(d) === key) return true;
    }
    return false;
  }

  /** Would someone waiting here get on this coach (see `boardWho`)? */
  private canBoard(d: DepotState, carId: number): boolean {
    return this.boardWho(d, carId) >= 0;
  }

  /**
   * Which of the people waiting here gets on this coach (an index into `d.wants`), or −1. A free seat, and: on a
   * routed train, someone whose place is one of the places the line's later stops drop riders at (or who wants
   * anywhere, with a town later on); on a hand-run train, only someone who wants anywhere (no one knows where it goes).
   */
  private boardWho(d: DepotState, carId: number): number {
    if (!riderStop(d) || d.waiting <= 0 || !this.seatsOf) return -1;
    const r = this.riders.get(carId);
    if ((r?.count ?? 0) >= this.seatsOf(carId)) return -1;
    this.dealPlaces(d);
    const route = this.routeOfCar(carId);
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
      const later = this.laterOf(route.stops, i);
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
      for (const [engine, route] of this.routes) {
        const found = this.sim.findCar(engine);
        if (!found || this.routeOfTrain(found.train) !== route) continue;
        let seats = false;
        for (const c of found.train.cars) if (c.kind === "passenger" && this.seatsOf(c.id) > 0) seats = true;
        if (!seats) continue;
        const stops = route.stops;
        for (let i = 0; i < stops.length; i++) {
          const s = stops[i];
          const d = this.liveDepot(s.depotId);
          if (!d || !riderStop(d) || s.action === "drop") continue;
          const here = this.placeKey(d);
          let list = next.get(d.id);
          if (!list) next.set(d.id, (list = []));
          for (const key of this.laterOf(stops, i).places) if (key !== here && !list.includes(key)) list.push(key);
        }
      }
    for (const d of this.depots) {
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
      this.loadsVersion++;
    }
    for (const d of this.depots) if (riderStop(d)) this.dealPlaces(d);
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

  /** The places this coach's riders want, each with how many (for its card). */
  /**
   * Where a unit of `kind` picked up at `d` by `train` is meant to go (the history's pickups): on a line, the first
   * stop after this one round the line that drops it and takes it in (a sorting van's mail: where post is taken);
   * hand-run, or no stop takes it: −1. Asked once a pickup line of a visit, not every unit.
   */
  meantFor(train: Train, d: DepotState, kind: CargoKind): number {
    const route = this.routeOfTrain(train);
    const n = route?.stops.length ?? 0;
    if (!route || n < 2 || !Number.isInteger(route.next)) return -1;
    let i = -1;
    for (let k = 0; k < n; k++) {
      const j = (route.next + k) % n;
      if (route.stops[j].depotId === d.id) {
        i = j;
        break;
      }
    }
    if (i < 0) return -1;
    const want: CargoKind = kind === "mail" && sortsMail(train) ? "post" : kind;
    for (let k = 1; k < n; k++) {
      const s = route.stops[(i + k) % n];
      if (s.action === "pick" || s.depotId === d.id) continue;
      const t = this.liveDepot(s.depotId);
      if (t && t.auto && RECIPES[t.role].takes.includes(want) && storeLetsIn(t, want)) return t.id;
    }
    return -1;
  }

  /** A rider's place (`placeKey`) as a depot for the history: a town's station, a place's own depot; −1 anywhere. */
  placeDepot(place: number): number {
    if (place === ANYWHERE) return -1;
    if (place <= -2) return this.depots[-2 - place] ? -2 - place : -1;
    for (const d of this.depots) if (d && d.role === "town" && d.townId === place && !this.isHalt(d)) return d.id;
    return -1;
  }

  /** How many riders on this coach got on at `from`. */
  private ridersFrom(carId: number, from: number): number {
    const r = this.riders.get(carId);
    if (!r) return 0;
    if (!r.froms) return r.from === from ? r.count : 0;
    let n = 0;
    for (const f of r.froms) if (f === from) n++;
    return n;
  }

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
    this.loadsVersion++;
    const n = Math.min(froms.length, to.length);
    if (n <= 0) {
      this.riders.delete(carId);
      return;
    }
    const scenic = this.riders.get(carId)?.scenic;
    this.riders.set(carId, { count: n, from: froms[0], ...(scenic ? { scenic } : {}), to: to.slice(0, n), froms: froms.slice(0, n) });
  }

  /** One rider off this coach: the `i`th. */
  private takeRider(carId: number, i: number): void {
    const r = this.riders.get(carId);
    if (!r) return;
    if (!r.to || !r.froms) return this.setRiders(carId, r.count - 1, r.from);
    r.to.splice(i, 1);
    r.froms.splice(i, 1);
    this.setTrips(carId, r.froms, r.to);
  }

  /** One rider onto this coach, from stop `from`, for `place`. */
  private addRider(carId: number, from: number, place: number): void {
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
    const type = this.layout.getPiece(d.pieceId)?.type;
    // (And a found secret's halt: the lookout's kind of stop, for tourists. src/game/secrets.ts.)
    return type === LOOKOUT_KIT || type === OBSERVATORY_KIT || (!!type && isSecretKit(type));
  }

  /** Is this a metro stop's depot (`METRO_KIT`): a quarter of its town of its own? */
  isMetro(d: DepotState | undefined): boolean {
    return !!d && d.role === "town" && this.layout.getPiece(d.pieceId)?.type === METRO_KIT;
  }

  /**
   * The part of a town a passenger stop serves, by its depot id: its town's id for its station and halts; a metro stop
   * its own quarter (−2 − its id). Riders get off only in another quarter: across a city by metro pays a fare.
   */
  private quarterOf(depotId: number): number {
    const d = this.depots[depotId];
    if (!d) return -1;
    // (An airport's riders are no town's: its own, as `stopTown`.)
    return this.isMetro(d) ? -2 - d.id : stopTown(d);
  }



  /**
   * Is this a halt: a town's passenger stop on a kit piece (Game mode's halts and small stations, `HALT_KITS`), not
   * its station? People get on and off there as at the station, but it takes no goods.
   */
  /** A halt for people only (goods trains run through): every halt but a wonder's (`wonderStop`), which takes goods. */
  private peopleOnly(d: DepotState): boolean {
    return this.isHalt(d) && !this.wonderStop?.(d);
  }

  isHalt(d: DepotState): boolean {
    if (d.role !== "town" || this.stationPieces.has(d.pieceId)) return false;
    const p = this.layout.getPiece(d.pieceId);
    return !!p && isKit(p.type);
  }

  /**
   * The pieces that are towns' own stations (the map's: `World.stations`): never a halt, even upgraded to a big
   * station's kit (src/game/station-upgrade.ts). Filled as the stations' depots are added.
   */
  readonly stationPieces = new Set<number>();

  setAuto(depotId: number, on: boolean): void {
    const d = this.depots[depotId];
    if (d && d.auto !== on) {
      d.auto = on;
      this.stopsStamp++;
    }
  }

  /**
   * A warehouse's mode for one good (listing it on its card), or with `kind` null for any other good; or an industry's
   * Gives / Doesn't give for one of its goods (`givesChoice`). What routed lines plan there may change: `wantsStamp` (so `laterOf` and `plansVersion`).
   */
  setStoreMode(depotId: number, kind: CargoKind | null, mode: StoreMode): void {
    const d = this.depots[depotId];
    if (!d) return;
    // An industry giving several goods: only Gives / Doesn't give, of each good it gives (`givesChoice`).
    if (!isStore(d.role) && !(givesChoice(d.role) && kind !== null && RECIPES[d.role].gives.includes(kind) && (mode === "both" || mode === "off"))) return;
    if (kind === null) d.others = mode;
    else d.modes[CARGO[kind].index] = mode;
    this.wantsStamp++;
  }

  /** Take a good off a warehouse's list: it follows "Any other goods" again (and keeps none stocked). */
  unlistStore(depotId: number, kind: CargoKind): void {
    const d = this.depots[depotId];
    if (!d || d.modes[CARGO[kind].index] === null) return;
    d.modes[CARGO[kind].index] = null;
    if (d.stock[CARGO[kind].index] > 0) {
      d.stock[CARGO[kind].index] = 0;
      this.stopsStamp++;
    }
    this.wantsStamp++;
  }

  /**
   * A store's stock level for `kind` (Keep stocked on its card; 0: none), up to what its pile holds (`capAt`). Setting
   * one lists the good (its row stays on the card while it holds none). Lines plan again (`Later.stocks`, `plansVersion`).
   */
  setStock(depotId: number, kind: CargoKind, n: number): void {
    const d = this.depots[depotId];
    if (!d || !isStore(d.role) || !RECIPES[d.role].takes.includes(kind)) return;
    const i = CARGO[kind].index;
    const level = Math.max(0, Math.min(capAt(d), Math.round(n)));
    if (level > 0 && d.modes[i] === null) d.modes[i] = d.others === "off" ? "both" : d.others;
    if (d.stock[i] === level) return;
    d.stock[i] = level;
    this.stopsStamp++;
    this.wantsStamp++;
  }

  /**
   * Keep `kind` on a harbour's quay (`keep`: its boats leave it, for trains and tugs) or export it again (spec
   * 2026-11-30-seaport-control.md). Harbours only; a good no boat takes (the post) can't be kept.
   */
  setQuayKeep(depotId: number, kind: CargoKind, keep: boolean): void {
    const d = this.depots[depotId];
    if (d?.role !== "harbour" || !RECIPES.harbour.takes.includes(kind)) return;
    const bit = 1 << CARGO[kind].index;
    d.quayKeep = keep ? d.quayKeep | bit : d.quayKeep & ~bit;
  }

  /** Is `kind` kept on this harbour's quay (its boats leave it)? */
  quayKeeps(d: DepotState, kind: CargoKind): boolean {
    return (d.quayKeep & (1 << CARGO[kind].index)) !== 0;
  }

  /**
   * Take up to `n` landed units of `kind` off a depot's landed count (a tug carried them away, as a car's `loadOne`
   * does); how many were landed there to take.
   */
  takeLanded(d: DepotState, kind: CargoKind, n = 1): number {
    const l = this.landed.get(d.id);
    const i = CARGO[kind].index;
    if (!l || l[i] <= 0) return 0;
    const took = Math.min(n, l[i]);
    l[i] -= took;
    return took;
  }

  /** How many more of `kind` store `d` asks for to reach its stock level (0: at or over it, none set, or it doesn't let it in). */
  stockShort(d: DepotState, kind: CargoKind): number {
    const level = d.stock[CARGO[kind].index];
    if (level <= 0 || !d.auto || !storeLetsIn(d, kind)) return 0;
    return Math.max(0, Math.min(level, capAt(d)) - d.piles[CARGO[kind].index]);
  }

  /** How many of `kind` store `d` holds over its stock level (all of it with none set): free for any train to carry on. */
  private stockOver(d: DepotState, kind: CargoKind): number {
    return d.piles[CARGO[kind].index] - d.stock[CARGO[kind].index];
  }

  /**
   * Does this car leave its `kind` at store `d`, the stop its train is heading for, to bring it up to its stock level:
   * an Automatic stop (an Only drop stop drops anyway), the store short of its level, and the goods not loaded here (a
   * car that took them here for a later stop doesn't hand them back: `stockFrom`)?
   */
  private stocksAt(route: Route, d: DepotState, kind: CargoKind, carId: number): boolean {
    if (!RECIPES[d.role].routedOnly || this.stockFrom.get(carId) === d.id || this.stockShort(d, kind) <= 0) return false;
    const n = route.stops.length;
    const s = route.stops[Number.isInteger(route.next) ? route.next % n : 0];
    return !!s && s.depotId === d.id && (s.action === "auto" || s.action === "both");
  }

  /**
   * Did this car load its `kind` at store `d` for a later store short of its stock level (`Later.stocks`)? Then it isn't
   * left back at `d` as goods no later stop uses: it carries them on.
   */
  private forStoreAhead(route: Route, d: DepotState, kind: CargoKind, carId: number): boolean {
    if (this.stockFrom.get(carId) !== d.id) return false;
    const n = route.stops.length;
    return !!(this.laterOf(route.stops, Number.isInteger(route.next) ? route.next % n : 0).stocks & (1 << CARGO[kind].index));
  }

  /** Cars carrying goods loaded at a store, by car id: the store (they're not left back there for its stock level). */
  readonly stockFrom = new Map<number, number>();

  setWaitFull(depotId: number, on: boolean): void {
    const d = this.depots[depotId];
    if (d) d.waitFull = on;
  }

  /**
   * A workshop takes all the planks trains bring, or a school is set to Research first (true), or it shares them with
   * towns further on (`takesAll`).
   */
  setTakesAll(depotId: number, on: boolean): void {
    const d = this.depots[depotId];
    if (!d || d.takesAll === on) return;
    d.takesAll = on;
    // (A school's Research first changes what routed lines keep for it: `Later.school`.)
    if (d.role === "school") this.stopsStamp++;
  }

  /** Set how many of `kind` a workshop's yard keeps while it shares (null: the game's own amount; see `DepotState.keeps`). */
  setKeep(depotId: number, kind: CargoKind, n: number | null): void {
    const d = this.depots[depotId];
    if (!d || d.role !== "workshop") return;
    d.keeps[CARGO[kind].index] = n === null ? null : Math.max(0, Math.min(capAt(d), Math.round(n)));
  }

  /** Can a pile hold this cargo (it is the depot's input or output) and is there room? */
  pileAccepts(d: DepotState, kind: CargoKind): boolean {
    const r = RECIPES[d.role];
    // A sink the mode has a say in (a school) takes by hand only what it would take from a train: nothing is lost in it.
    if (r.sink && this.intoSink && this.accepts && !this.accepts(d, kind)) return false;
    return (this.takesNow(d, kind) || r.gives.includes(kind)) && d.piles[CARGO[kind].index] < capAt(d);
  }

  /** Can this car take one more unit of `kind`? */
  carAccepts(carId: number, kind: CargoKind): boolean {
    const found = this.sim.findCar(carId);
    if (!found || !canCarry(found.train.cars[found.index].kind, kind) || !this.carTakes(carId, kind)) return false;
    const c = this.cargoOf(carId);
    return c.count < this.wagonCapacity && (c.kind === null || c.kind === kind);
  }

  /**
   * Where a unit tapped (not dragged) goes: from a depot's pile onto a wagon standing beside it (one already part
   * filled with it first, then the nearest the crane), or from a wagon onto the pile of a depot it stands at. Null
   * when there's nowhere it can go.
   */
  tapTarget(from: CargoSlot): CargoSlot | null {
    if (from.kind === "pile") {
      const d = this.depots[from.depotId];
      if (!d || d.piles[CARGO[from.cargo].index] <= 0) return null;
      const kind = from.cargo;
      let best: { carId: number; score: number } | null = null;
      for (const train of this.sim.trains()) {
        if (train.derailed) continue;
        for (let c = 0; c < train.cars.length; c++) {
          const car = train.cars[c];
          const front = train.bogies[2 * c];
          const rear = train.bogies[2 * c + 1];
          if (front.pieceId !== d.pieceId && rear.pieceId !== d.pieceId) continue;
          if (!this.carAccepts(car.id, kind)) continue;
          // Top up a part-filled wagon before starting another; then the one nearest the crane.
          const started = this.cargoOf(car.id).count > 0 ? 0 : 1000;
          const len = this.depotLength(d);
          const at = front.pieceId === d.pieceId && rear.pieceId === d.pieceId ? (along(front, len) + along(rear, len)) / 2 : front.pieceId === d.pieceId ? along(front, len) : along(rear, len);
          const score = started + Math.abs(at - d.craneAt);
          if (!best || score < best.score) best = { carId: car.id, score };
        }
      }
      return best ? { kind: "car", carId: best.carId } : null;
    }
    const c = this.cargoOf(from.carId);
    const found = this.sim.findCar(from.carId);
    if (c.kind === null || c.count <= 0 || !found) return null;
    const kind = c.kind;
    const train = found.train;
    // A depot under this wagon, else under the rest of its train.
    const under = [train.bogies[2 * found.index], train.bogies[2 * found.index + 1], ...train.bogies];
    for (const b of under) {
      const d = this.byPiece.get(b.pieceId);
      if (d && this.pileAccepts(d, kind)) return { kind: "pile", depotId: d.id, cargo: kind };
    }
    return null;
  }

  /** Move one unit by hand between a pile and a wagon (or two of either). False, changing nothing, if not allowed. */
  moveCargo(from: CargoSlot, to: CargoSlot): boolean {
    let kind: CargoKind;
    if (from.kind === "pile") {
      const d = this.depots[from.depotId];
      if (!d || d.piles[CARGO[from.cargo].index] <= 0) return false;
      kind = from.cargo;
    } else {
      const c = this.cargoOf(from.carId);
      if (c.kind === null || c.count <= 0) return false;
      kind = c.kind;
    }
    if (to.kind === "pile") {
      const d = this.depots[to.depotId];
      if (!d || to.cargo !== kind || !this.pileAccepts(d, kind)) return false;
    } else if (!this.carAccepts(to.carId, kind)) return false;
    if (from.kind === "car" && to.kind === "car" && from.carId === to.carId) return false;

    this.take(from, kind);
    this.put(to, kind);
    return true;
  }

  private take(slot: CargoSlot, kind: CargoKind): void {
    if (slot.kind === "pile") {
      const d = this.depots[slot.depotId];
      if (!RECIPES[d.role].endless) d.piles[CARGO[kind].index]--;
      // (A warehouse's last of a good gone: lines' plans change, `plansVersion`.)
      if (RECIPES[d.role].routedOnly && d.piles[CARGO[kind].index] === 0) this.storeStamp++;
    } else this.setCargo(slot.carId, kind, this.cargoOf(slot.carId).count - 1);
  }

  private put(slot: CargoSlot, kind: CargoKind): void {
    if (slot.kind === "pile") {
      const d = this.depots[slot.depotId];
      // Goods for a wonder's stage under way at its halt (game/wonders.ts): into the stage, as a grand project's are.
      if (d.role === "town" && this.wonderTake?.(d, kind)) {
        this.wantsStamp++;
        return;
      }
      // Goods for the town's place under way (game/places.ts): into the place, not onto the pile or toward growth.
      if (d.role === "town" && this.placeWants && this.placeWants(d.townId, kind) > 0) {
        const plan = this.placePlans.get(d.townId);
        if (plan) {
          addTo(plan.got, kind, 1);
          this.wantsStamp++;
          this.onPlaceGoods?.(d);
          return;
        }
      }
      // Goods for the city's grand project under way (game/grand.ts): into its stage, as a place's are.
      if (d.role === "town" && this.grandTake?.(d, kind)) {
        this.wantsStamp++;
        return;
      }
      // Goods for a station's delivery van (roads spec D5): onto its yard, for a town off the line (not this one).
      if (d.role === "town" && this.toVan?.(d, kind)) {
        const yard = this.vanYard.get(d.id) ?? {};
        addTo(yard, kind, 1);
        this.vanYard.set(d.id, yard);
        this.wantsStamp++;
        this.onVanYard?.(d);
        return;
      }
      if (RECIPES[d.role].sink) {
        if (this.intoSink) {
          this.intoSink(d, kind);
          // What it takes next may have changed (a school's research needs one fewer).
          this.wantsStamp++;
        }
        return;
      }
      // (A warehouse's first of a good: lines' plans change, `plansVersion`.)
      if (RECIPES[d.role].routedOnly && d.piles[CARGO[kind].index] === 0) this.storeStamp++;
      d.piles[CARGO[kind].index] = Math.min(capAt(d), d.piles[CARGO[kind].index] + 1);
      // Less is owed now: what routed lines plan to bring here may have changed.
      if (RECIPES[d.role].owed?.includes(kind)) this.wantsStamp++;
      if (d.role === "town") this.receive(d.townId, kind);
    } else this.setCargo(slot.carId, kind, this.cargoOf(slot.carId).count + 1);
  }

  /**
   * A unit of `kind` reaches town `townId` (by train at its station, or by van): counted toward its growth, and (joined
   * by road to another town) toward its road's bonus.
   */
  receive(townId: number, kind: CargoKind): void {
    if (kind === "planks") this.delivered.set(townId, (this.delivered.get(townId) ?? 0) + 1);
    this.wantsStamp++;
    const got = this.deliveredGoods.get(townId) ?? {};
    addTo(got, kind, 1);
    this.deliveredGoods.set(townId, got);
    if (this.joinedByRoad?.(townId)) {
      const road = this.roadGot.get(townId) ?? {};
      addTo(road, kind, 1);
      this.roadGot.set(townId, road);
    }
  }

  /** Unload one unit from a car onto a depot's input pile (crane work). */
  protected unloadOne(d: DepotState, carId: number): void {
    const kind = this.cargoOf(carId).kind!;
    if (d.role === "school") {
      const found = this.sim.findCar(carId);
      if (found) this.passOf(found.train, kind).school[CARGO[kind].index]++;
    }
    this.take({ kind: "car", carId }, kind);
    this.put({ kind: "pile", depotId: d.id, cargo: kind }, kind);
  }

  /** Load one unit from a depot's output pile onto a car (crane work). */
  protected loadOne(d: DepotState, carId: number): void {
    const kind = this.loadKind(d, carId)!;
    const landed = this.landed.get(d.id);
    if (landed && landed[CARGO[kind].index] > 0) {
      landed[CARGO[kind].index]--;
      // The car carries landed goods away: it doesn't hand them back here.
      this.landedFrom.set(carId, d.id);
    }
    // (Loaded at a store, it isn't left back there for the store's stock level; loaded anywhere else, it may be.)
    if (RECIPES[d.role].routedOnly) this.stockFrom.set(carId, d.id);
    else this.stockFrom.delete(carId);
    this.take({ kind: "pile", depotId: d.id, cargo: kind }, kind);
    this.put({ kind: "car", carId }, kind);
    // A new pass for this good: its load is what's on board now, and no school has had any of it.
    const found = this.sim.findCar(carId);
    if (found) {
      const p = this.passOf(found.train, kind);
      p.loaded[CARGO[kind].index] = this.onBoard(found.train, kind);
      p.school[CARGO[kind].index] = 0;
    }
  }

  /**
   * Is this depot making (or using) something now: it has what its cycle uses and room for at least one of the goods
   * it makes? (A mine whose ore is full goes on bringing up coal; `roomFor` says how much of each it makes.) A
   * sawmill's saw spins while true.
   */
  working(d: DepotState): boolean {
    const cycle = RECIPES[d.role].cycle;
    if (!cycle || d.rate <= 0) return false;
    if (cycle.eats) return RECIPES[d.role].takes.some((k) => d.piles[CARGO[k].index] > 0);
    for (const k in cycle.uses) if (d.piles[CARGO[k as CargoKind].index] < cycle.uses[k as CargoKind]!) return false;
    let made = false;
    for (const k in cycle.makes) {
      made = true;
      if (roomFor(d, k as CargoKind, cycle.makes[k as CargoKind]!) > 0) return true;
    }
    // (A cycle that makes nothing, as a power station's, runs on its inputs alone.)
    return !made;
  }

  /** `needsService`, kept from a `depotUnder` call through the `depotCap` that made it (`ECONOMY_MEMO`). */
  private serviceNeeded(d: DepotState, carId: number): boolean {
    if (!ECONOMY_MEMO.on || !this.serviceScope) return this.needsService(d, carId);
    let m = this.serviceNeeds.get(d.id);
    if (!m) this.serviceNeeds.set(d.id, (m = new Map()));
    if (m.size === 0) this.serviceNeedsIn.push(m);
    const hit = m.get(carId);
    if (hit !== undefined) {
      if (ECONOMY_MEMO.verify) {
        ECONOMY_MEMO.hits.service++;
        if (this.needsService(d, carId) !== hit) throw new Error(`ECONOMY_MEMO: needsService(${d.id}, ${carId}) kept ${hit}, fresh ${!hit}`);
      }
      return hit;
    }
    const v = this.needsService(d, carId);
    m.set(carId, v);
    this.serviceNeedsUsed = true;
    return v;
  }

  /** Forget what `serviceNeeded` and `picksUpAt` kept (the end of a `depotCap` call, or anything in it changed). */
  private forgetServiceNeeds(): void {
    if (!this.serviceNeedsUsed) return;
    this.serviceNeedsUsed = false;
    for (const m of this.serviceNeedsIn) m.clear();
    this.serviceNeedsIn.length = 0;
    this.picksKept.clear();
    this.picksRoute = null;
  }
  /**
   * The train whose `depotCap` (or `depotUnder`) is being worked out, while it is: `serviceNeeded` and `picksUpAt`
   * keep their answers for it till the call ends or changes anything.
   */
  private serviceScope: Train | null = null;
  /** `picksUpAt` for the scope's train, by depot id × 64 + the good's index, for one route (`picksRoute`). */
  private readonly picksKept = new Map<number, boolean>();
  /** The route `picksKept` is for (another one asked: forgotten). */
  private picksRoute: Route | null = null;
  /** By depot id, by car id: `serviceNeeded`'s answers this `depotCap` call. */
  private readonly serviceNeeds = new Map<number, Map<number, boolean>>();
  /** Those of `serviceNeeds` with anything in them. */
  private readonly serviceNeedsIn: Map<number, boolean>[] = [];
  private serviceNeedsUsed = false;

  /**
   * A line's engines on the track, not derailed, routed, in the order `lineIdOf` has them (Sections' `live`). Which
   * engines are the line's is kept by `lineIdOf`'s and `routes`' changes (`ECONOMY_MEMO`), not gone through every engine
   * on every line for each ask (Sections asks for each line of a network, for each line of it, every tick).
   */
  private lineEngines(lineId: number): number[] {
    const live: number[] = [];
    if (!ECONOMY_MEMO.on) {
      for (const [engine, id] of this.lineIdOf) {
        if (id !== lineId || !this.routes.has(engine)) continue;
        const found = this.sim.findCar(engine);
        if (found && !found.train.derailed) live.push(engine);
      }
      return live;
    }
    const lines = this.lineIdOf as CountedMap<number, number>;
    if (this.linesKept.lines !== lines.changes || this.linesKept.routes !== this.routes.changes) {
      this.linesKept.lines = lines.changes;
      this.linesKept.routes = this.routes.changes;
      this.linesKept.of.clear();
      for (const [engine, id] of lines) {
        if (!this.routes.has(engine)) continue;
        let on = this.linesKept.of.get(id);
        if (!on) this.linesKept.of.set(id, (on = []));
        on.push(engine);
      }
    } else if (ECONOMY_MEMO.verify) ECONOMY_MEMO.hits.lines++;
    for (const engine of this.linesKept.of.get(lineId) ?? []) {
      const found = this.sim.findCar(engine);
      if (found && !found.train.derailed) live.push(engine);
    }
    if (ECONOMY_MEMO.verify) {
      const fresh: number[] = [];
      for (const [engine, id] of this.lineIdOf) if (id === lineId && this.routes.has(engine) && this.sim.findCar(engine) && !this.sim.findCar(engine)!.train.derailed) fresh.push(engine);
      if (fresh.join() !== live.join()) throw new Error(`ECONOMY_MEMO: line ${lineId}'s engines kept ${live}, fresh ${fresh}`);
    }
    return live;
  }
  /** `lineEngines`'s index: each line's routed engines, as of `lineIdOf`'s and `routes`' changes. */
  private readonly linesKept = { lines: -1, routes: -1, of: new Map<number, number[]>() };

  /** Would the crane do anything for this car at this depot? */
  needsService(d: DepotState, carId: number): boolean {
    const found = this.sim.findCar(carId);
    if (!found) return false;
    if (found.train.cars[found.index].kind === "passenger") return this.canAlight(d, carId) || this.canBoard(d, carId);
    if (!canCarry(found.train.cars[found.index].kind)) return false;
    return this.canUnload(d, carId) || this.loadKind(d, carId) !== null || this.waitsForLoad(d, carId);
  }

  /** Does this depot take `kind` now: its recipe's goods, or one it takes only while some is owed (`owes`)? */
  private takesNow(d: DepotState, kind: CargoKind): boolean {
    const r = RECIPES[d.role];
    return (r.takes.includes(kind) || (!!r.owed?.includes(kind) && !!this.owes && this.owes(kind) > 0)) && storeLetsIn(d, kind);
  }

  private canUnload(d: DepotState, carId: number): boolean {
    return this.keepWhy(d, carId) === null;
  }

  /**
   * Why this car keeps its goods at this depot (null: it drops them here). Each stop takes goods in the order the train
   * comes to it, by its own setting: a town what it wants, a workshop what it keeps or (Takes all) up to its cap, a
   * school what its research lacks (Shares with towns: its share of the load while a town ahead wants it). Nothing is
   * held back for a stop further on but by a setting the player can see: a school set to Research first
   * (`keptForSchool`), and a workshop's waiting tray order (`reserved`). A constant per reason, so
   * asking every tick costs nothing more than the answer did.
   */
  private keepWhy(d: DepotState, carId: number): KeepWhy | null {
    const c = this.cargoOf(carId);
    if (c.kind === null || c.count <= 0 || !this.takesNow(d, c.kind)) return "nothing";
    // A halt is for people only: goods trains run through (but a wonder's, which takes its stage's goods).
    if (this.peopleOnly(d)) return "nothing";
    // Goods landed here for trains to take away aren't taken back (from any car, nor a car that took them here).
    if ((this.landed.get(d.id)?.[CARGO[c.kind].index] ?? 0) > 0 || this.landedFrom.get(carId) === d.id) return "nothing";
    // A routed train drops goods only at the stop it's heading for, as it says (or as its line calls for).
    const route = this.routeOfCar(carId);
    if (route && !route.stops.some((s) => s.depotId === d.id)) return "not-stop";
    if (this.accepts) {
      if (!this.accepts(d, c.kind)) return "unwanted";
      // What a town still wants it takes in even with its platform's pile full (it's counted, not stacked).
      if (d.role !== "town" && d.piles[CARGO[c.kind].index] >= capAt(d)) return "full";
    } else if (d.piles[CARGO[c.kind].index] >= capAt(d)) return "full";
    // What a school set to Research first lacks rides on past a town or a workshop for it (a workshop's tray order first).
    if ((d.role === "town" || (d.role === "workshop" && !this.reserved?.(c.kind))) && this.keptForSchool(carId, c.kind, route)) return "school";
    // A workshop's yard takes no more than it keeps (its tray order's, or a few) while a town the train goes on to wants
    // them too, or a school left sharing whose research lacks them (Dustin's playthrough, 2026-11-04: a sharing school
    // after the workshop got none) (QA P5: with research idle, the yard filled 1 → 16 with no order and the next town starved). Not one set
    // to take all (`takesAll`), nor at a stop set to Only drop (QA N3: it still shared): it fills its yard.
    if (d.role === "workshop" && !d.takesAll && this.shopKeeps && d.piles[CARGO[c.kind].index] >= (this.shopKeeps(c.kind, d) ?? Infinity) && !(route && this.onlyDropsAt(route, d.id)) && this.townWantsAhead(carId, c.kind, route, true)) return "shares";
    // A school set to share (its default) takes only its share of a pass's load while a town the train goes on to wants
    // the good too; set to take all (`takesAll`), or at an Only drop stop, all its research lacks.
    if (d.role === "school" && !d.takesAll && !(route && this.onlyDropsAt(route, d.id)) && this.townWantsAhead(carId, c.kind, route)) {
      const found = this.sim.findCar(carId);
      if (found && this.schoolShareLeft(found.train, c.kind) <= 0) return "shares";
    }
    if (route) {
      if ((this.dropsAt(route, d, c.kind) && !this.forStoreAhead(route, d, c.kind, carId)) || this.buffersAt(route, d, c.kind, carId) || this.stocksAt(route, d, c.kind, carId)) return null;
      return d.role === "town" && this.reserved?.(c.kind) ? "order" : "route";
    }
    // Goods kept for a workshop: an unrouted train carries them on past the towns.
    if (d.role === "town" && this.reserved?.(c.kind)) return "order";
    return RECIPES[d.role].routedOnly ? "nothing" : null;
  }

  /**
   * Why a train beside a depot (its crane on) passes it keeping goods the depot takes, and which good: for its engine
   * card (src/game/kept-text.ts). Null: it drops something there, or it carries nothing the depot takes, or its route
   * drops them there on a later visit. A warehouse has its own words (`storeItSkips`). Cheap: a lookup per bogie and
   * the train's cars, asked while its card is open and once a second for the workshop's toast.
   */
  keptAt(trainId: number): { depot: DepotState; kind: CargoKind; why: Exclude<KeepWhy, "nothing" | "route"> } | null {
    const train = this.sim.getTrain(trainId);
    if (!train) return null;
    let asked: DepotState | undefined;
    for (const b of train.bogies) {
      const d = this.byPiece.get(b.pieceId);
      if (!d || d === asked || !d.auto || RECIPES[d.role].routedOnly) continue;
      asked = d;
      let kept: { kind: CargoKind; why: Exclude<KeepWhy, "nothing" | "route"> } | null = null;
      for (const car of train.cars) {
        if (!canCarry(car.kind)) continue;
        const why = this.keepWhy(d, car.id);
        if (why === null) return null;
        if (why !== "nothing" && why !== "route" && !kept) kept = { kind: this.cargoOf(car.id).kind!, why };
      }
      if (kept) return { depot: d, ...kept };
    }
    return null;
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
    const route = train && this.routeOfTrain(train);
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
    const d = stop && this.liveDepot(stop.depotId);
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
      const carriers = train.cars.filter((c) => canCarry(c.kind, kind) && this.carTakes(c.id, kind));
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
        const room = (t: DepotState): TakerRoom => (this.roomAt(t, kind) <= 0 ? "full" : RECIPES[t.role].routedOnly && stockLevel(t, kind) > 0 && this.stockShort(t, kind) <= 0 ? "stocked" : this.onBoard(train, kind) > 0 ? "aboard" : "unneeded");
        const store = this.bufferAfter(stops, i, kind);
        // A warehouse on the way keeps the extra: it loads for it, and says so. Full too: it's the warehouse that's full.
        if (store && this.roomAhead(stops, i, kind, train)) return { depot: d, kind, why: "buffer", store, ...(user ? { taker: user, takerRoom: room(user) } : {}) };
        const taker = store ?? user;
        return { depot: d, kind, why: "no-room", ...(taker ? { taker, takerRoom: room(taker) } : {}) };
      }
      if (!r.endless && d.piles[CARGO[kind].index] <= 0 && !this.working(d)) return { depot: d, kind, why: "none" };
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
    if (train.cars.some((c) => this.cargoOf(c.id).count > 0)) return true;
    const lineId = this.lineOfTrain(train);
    if (lineId !== -1 && this.lineLoadsLately(lineId) > 0) return true;
    for (let j = 0; j < stops.length; j++) {
      const s = stops[j];
      const d = this.liveDepot(s.depotId);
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
      const d = this.liveDepot(s.depotId);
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

  /** Give this engine's train a route (null or no stops: none; it's served wherever it goes). */
  setRoute(engineCarId: number, route: Route | null): void {
    this.stopsStamp++;
    if (!route || route.stops.length === 0) this.routes.delete(engineCarId);
    else this.routes.set(engineCarId, route);
  }

  /**
   * The line the train with this car runs, as the intent rules read it: its stops, what to do at each, and whether to
   * wait there to fill. Null if it runs none (or its route has no stops left on the map).
   */
  lineOfCar(carId: number): LineView | null {
    const route = this.routeOfCar(carId);
    if (!route) return null;
    return { stops: route.stops.map((s) => ({ depot: s.depotId, intent: s.action === "both" ? "auto" : s.action, waitFill: !!s.waitFill })) };
  }

  /**
   * The stops on this engine's line whose depot isn't on the map now (its piece taken up: undo brings it back). They
   * stay on the line, and the train runs on past them (`advanceRoutes`); the card says which (never a silent "?").
   */
  lostStops(engineCarId: number): RouteStopDef[] {
    const r = this.routes.get(engineCarId);
    if (!r) return [];
    return r.stops.filter((s) => !this.liveDepot(s.depotId));
  }

  /**
   * The piece this routed engine is heading for: its next stop (standing at it, the stop after, a different depot), or a
   * via point on the way there. −1: none, or not on the map. What sections and the router both steer for.
   */
  private headingFor(engine: number): number {
    return this.goalOf(engine, 0);
  }

  /** This engine's route, if it has one. */
  routeOf(engineCarId: number): Route | undefined {
    return this.routes.get(engineCarId);
  }

  /** The route of the train this car is in: its first engine's (with stops still on the map), or null. */
  routeOfCar(carId: number): Route | null {
    if (this.routes.size === 0) return null;
    const found = this.sim.findCar(carId);
    return found ? this.routeOfTrain(found.train) : null;
  }

  routeOfTrain(train: Train): Route | null {
    if (this.routes.size === 0) return null;
    for (const car of train.cars) {
      const r = this.routes.get(car.id);
      if (r && r.stops.some((s) => this.depots[s.depotId] && this.layout.getPiece(this.depots[s.depotId].pieceId))) return r;
    }
    return null;
  }

  /**
   * May a train (with this route, or none) pick up `kind` at this depot? A routed train only at the stop it's heading
   * for, as it says (`picksAt`); an unrouted one anywhere but a warehouse.
   */
  private picksUpAt(d: DepotState, route: Route | null, kind: CargoKind, train: Train | null = null): boolean {
    if (!route) return !RECIPES[d.role].routedOnly;
    // (Asked once a car, the same for every car of the train: kept for the `depotCap` call, `ECONOMY_MEMO`.)
    if (!ECONOMY_MEMO.on || !train || train !== this.serviceScope) return this.picksAt(route, d, kind, train);
    if (route !== this.picksRoute) {
      this.picksKept.clear();
      this.picksRoute = route;
    }
    const key = d.id * 64 + CARGO[kind].index;
    const hit = this.picksKept.get(key);
    if (hit !== undefined) {
      if (ECONOMY_MEMO.verify) {
        ECONOMY_MEMO.hits.picks++;
        if (this.picksAt(route, d, kind, train) !== hit) throw new Error(`ECONOMY_MEMO: picksAt(${d.id}, ${kind}) kept ${hit}, fresh ${!hit}`);
      }
      return hit;
    }
    const v = this.picksAt(route, d, kind, train);
    this.picksKept.set(key, v);
    this.serviceNeedsUsed = true;
    return v;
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
  private dropsAt(route: Route, d: DepotState, kind: CargoKind | null): boolean {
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
  private picksAt(route: Route, d: DepotState, kind: CargoKind | null, train: Train | null = null, sorts = !!train && sortsMail(train)): boolean {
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
        const over = this.stockOver(d, kind) > 0;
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
  private roomAhead(stops: readonly RouteStopDef[], i: number, kind: CargoKind, train: Train, buffers = true, users = true, stores = false): boolean {
    const need = this.onBoard(train, kind);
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
  private roomCount(stops: readonly RouteStopDef[], i: number, kind: CargoKind, limit: number, users = true, stores = false): number {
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
      const here = RECIPES[d.role].routedOnly && d.stock[CARGO[kind].index] > 0 ? this.stockShort(d, kind) : this.roomAt(d, kind);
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
  private bufferAt(stops: readonly RouteStopDef[], i: number, j: number, kind: CargoKind): DepotState | null {
    const s = stops[j];
    if (s.depotId === stops[i].depotId || s.action === "pick" || s.action === "drop") return null;
    const d = this.liveDepot(s.depotId);
    if (!d || d.role !== "warehouse" || !d.auto || !this.takesNow(d, kind)) return null;
    const index = CARGO[kind].index;
    if ((this.landed.get(d.id)?.[index] ?? 0) > 0 || (this.accepts && !this.accepts(d, kind))) return null;
    return this.laterOf(stops, j).uses & (1 << index) && this.usedAfter(stops, j, kind, stops[i].depotId) ? d : null;
  }

  /**
   * Does this train leave some of its `kind` at warehouse `d`, the stop it's at, as a buffer: an Automatic stop there
   * that would pass the good on to a later stop that uses it, while the train has more on board than the stops after
   * it have room for? It leaves only the extra: the users first.
   */
  private buffersAt(route: Route, d: DepotState, kind: CargoKind, carId: number): boolean {
    if (d.role !== "warehouse") return false;
    const n = route.stops.length;
    const i = Number.isInteger(route.next) ? route.next % n : 0;
    const s = route.stops[i];
    if (!s || s.depotId !== d.id || (s.action !== "auto" && s.action !== "both")) return false;
    const found = this.sim.findCar(carId);
    if (!found) return false;
    const aboard = this.onBoard(found.train, kind);
    // (A later store short of its stock level counts: what it took here for that store isn't left back.)
    return this.roomCount(route.stops, i, kind, aboard, true, true) < aboard;
  }

  /**
   * Stop `j`'s depot, if `roomAhead` counts it as a taker of `kind` picked up at stop `i` (`fromStore`: stop `i` is a
   * warehouse's or a landing's): it takes it now, from this train, and keeps it (a warehouse that would pass it on to a
   * later stop that uses it doesn't: the train carries it on there).
   */
  private roomTaker(stops: readonly RouteStopDef[], i: number, j: number, kind: CargoKind, fromStore: boolean | undefined, toStores = false): DepotState | null {
    const s = stops[j];
    if (s.depotId === stops[i].depotId || s.action === "pick") return null;
    const d = this.liveDepot(s.depotId);
    if (!d || !d.auto || !this.takesNow(d, kind)) return null;
    const index = CARGO[kind].index;
    // (Store to store: only a store short of its stock level takes the extra. Goods aren't otherwise handed between them.)
    if (fromStore && RECIPES[d.role].routedOnly) return toStores && this.stockShort(d, kind) > 0 ? d : null;
    if (this.peopleOnly(d) || (this.landed.get(d.id)?.[index] ?? 0) > 0) return null;
    if (this.accepts && !this.accepts(d, kind)) return null;
    // (A store short of its stock level wants the good, as a stop that uses it does: it counts what it's short of.)
    if (RECIPES[d.role].routedOnly && d.stock[index] > 0 && this.stockShort(d, kind) > 0) return d;
    if ((RECIPES[d.role].routedOnly || d.role === "harbour") && s.action !== "drop" && this.laterOf(stops, j).uses & (1 << index) && this.usedAfter(stops, j, kind, stops[i].depotId)) return null;
    return d;
  }

  /** How much more of `kind` depot `d` has room for now (`capAt` less its pile; a good it takes only while owed, no more than is owed). */
  private roomAt(d: DepotState, kind: CargoKind): number {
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
      const d = this.liveDepot(s.depotId);
      if (!d || !d.auto || RECIPES[d.role].routedOnly) continue;
      if (this.takesNow(d, kind) && (!this.accepts || this.accepts(d, kind))) return true;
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
      const d = this.liveDepot(s.depotId);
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
      let rawGives = mask(this.givesAt(d));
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

  /**
   * Changes whenever a line's plan (`routePlan`) may: a route set, a depot's Automatic, what's wanted, pieces, a
   * warehouse's first or last of a good.
   */
  get plansVersion(): string {
    return `${this.stopsStamp}.${this.wantsStamp}.${this.storeStamp}.${this.layout.pieceCount}`;
  }
  /** Bumped when a warehouse gets its first of a good, or its last goes (see `plansVersion`). */
  private storeStamp = 0;

  /** Which depots `roomAhead` has counted this call (by depot id: its stamp), so one twice on a line counts once. */
  private roomMark = new Int32Array(0);
  private roomStamp = 0;

  /** Is the stop a routed train is heading for (this visit) at this depot set to Only drop? */
  private onlyDropsAt(route: Route, depotId: number): boolean {
    const n = route.stops.length;
    for (let k = 0; k < n; k++) {
      const s = route.stops[(route.next + k) % n];
      if (s.depotId !== depotId) return false;
      if (s.action === "drop") return true;
    }
    return false;
  }

  /** Does a routed train wait to fill at this depot: is the stop it's heading for (this visit) "Wait here till full"? */
  private waitFillAt(route: Route, depotId: number): boolean {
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
  private laterOf(stops: readonly RouteStopDef[], i: number): Later {
    let c = this.laterCache.get(stops);
    if (!c || c.stamp !== this.stopsStamp || c.wants !== this.wantsStamp || c.accepts !== this.accepts || c.pieces !== this.layout.pieceCount || c.at.length !== stops.length) {
      c = { stamp: this.stopsStamp, wants: this.wantsStamp, accepts: this.accepts, pieces: this.layout.pieceCount, at: this.laterStops(stops) };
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
      const d = this.liveDepot(s.depotId);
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
      if (on && RECIPES[d.role].owed) for (const k of RECIPES[d.role].owed!) if (this.takesNow(d, k)) mask |= 1 << CARGO[k].index;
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
          const key = this.placeKey(this.depots[stops[j].depotId]);
          if (!later.places.includes(key)) later.places.push(key);
        }
        if (role === "town") later.towns |= takes[j];
        if (role === "town" || (role === "school" && !this.depots[stops[j].depotId].takesAll)) later.sharers |= takes[j];
      }
      at.push(later);
    }
    return at;
  }

  /** What the crane would load onto this car here: goods the depot gives, the car carries and has room for, or null. */
  private loadKind(d: DepotState, carId: number): CargoKind | null {
    const c = this.cargoOf(carId);
    if (c.count >= this.wagonCapacity) return null;
    const found = this.sim.findCar(carId);
    if (!found) return null;
    const route = this.routeOfTrain(found.train);
    if (!route && RECIPES[d.role].routedOnly) return null;
    const car = found.train.cars[found.index].kind;
    let best: CargoKind | null = null;
    let fewest = Infinity;
    for (const k of this.givesAt(d)) {
      if ((c.kind !== null && c.kind !== k) || !canCarry(car, k) || d.piles[CARGO[k].index] <= 0 || !storeLetsOut(d, k) || !this.carTakes(carId, k) || !this.picksUpAt(d, route, k, found.train)) continue;
      if (c.kind !== null) return k;
      // An empty wagon takes the good its train carries least of (of those it is switched on for): a train of hoppers at a mine takes coal and ore both.
      let n = 0;
      for (const other of found.train.cars) if (this.cargo.get(other.id)?.kind === k) n++;
      if (n < fewest) {
        best = k;
        fewest = n;
      }
    }
    return best;
  }

  /**
   * With "wait for a full load", a wagon that could take more of the depot's goods waits for them, but only while
   * more are coming: goods on the pile, or the depot making them. (A sawmill out of logs isn't, so a train never waits
   * there for planks that would need the logs on its own later wagons.) Not while another wagon still has goods to
   * unload here: that goes first (the wagon waits its turn again once the crane is done with the others). Nor where
   * its train may not pick up those goods (a routed train's Drop stop, a depot that isn't the stop it's heading for,
   * or goods no later stop on its line takes).
   *
   * Which wait: a routed train's is its stop's ("Wait here till full", `waitFill`); an unrouted train's the depot's
   * (`waitFull`).
   */
  private waitsForLoad(d: DepotState, carId: number): boolean {
    const c = this.cargoOf(carId);
    if (c.count >= this.wagonCapacity) return false;
    const found = this.sim.findCar(carId);
    if (!found) return false;
    const route = this.routeOfTrain(found.train);
    if (!(route ? this.waitFillAt(route, d.id) : d.waitFull) || this.canUnload(d, carId)) return false;
    const done = this.services.get(found.train.id)?.done;
    if (found.train.cars.some((o) => o.id !== carId && !done?.has(o.id) && this.canUnload(d, o.id))) return false;
    const car = found.train.cars[found.index].kind;
    const kind = RECIPES[d.role].gives.find((k) => (c.kind === null || c.kind === k) && canCarry(car, k) && storeLetsOut(d, k) && this.carTakes(carId, k) && this.picksUpAt(d, route, k, found.train));
    if (kind === undefined) return false;
    return d.piles[CARGO[kind].index] > 0 || this.working(d);
  }

  /**
   * The car being worked at a depot right now (the crane's, or with only riders getting off and on, a coach of theirs),
   * or −1.
   */
  servicedCar(depotId: number, pieceId = -1): number {
    for (const s of this.services.values()) {
      if (s.phase !== HALTED || s.depotId !== depotId || (pieceId !== -1 && s.depot?.pieceId !== pieceId)) continue;
      if (s.carId !== -1) return s.carId;
      const t = this.sim.getTrain(s.trainId);
      for (const car of t?.cars ?? []) if (car.kind === "passenger" && !s.done.has(car.id)) return car.id;
    }
    return -1;
  }

  /**
   * Where along depot `depotId`'s piece (mm) its crane stands now (where its last run took it; its home, `craneAt`, till
   * it first runs). The view draws it going home once nothing's being worked (`DepotView`, `STOW_S`).
   */
  cranePosition(depotId: number): number {
    return this.craneAtNow.get(depotId) ?? this.depots[depotId]?.craneAt ?? 0;
  }

  /** Progress (0–1) of the crane's current move at a depot, or −1 when idle. */
  cranePhase(depotId: number, pieceId = -1): number {
    for (const s of this.services.values()) if (s.phase === HALTED && s.depotId === depotId && (pieceId === -1 || s.depot?.pieceId === pieceId)) return s.ticks / (s.moveOf || this.craneTicks);
    return -1;
  }

  /**
   * The depots whose crane may be moving now (`craneMove` can say yes only for these: a train halted there with a car
   * being worked), into `out` (cleared first). One look at the services, for a caller asking about every depot each
   * tick: a late map's 61 depots each looked through every service, paused too.
   */
  craneDepots(out: Set<number>): Set<number> {
    out.clear();
    for (const s of this.services.values()) if (s.phase === HALTED && s.carId !== -1) out.add(s.depotId);
    return out;
  }

  /**
   * What the crane at a depot is carrying right now: the cargo, which way (from the wagon to a pile, or the other
   * way), the car, and progress 0–1, written into `out`; or, running along a standing train to its next wagon, that
   * wagon and the run's progress (`run`; `phase` −1), with what it will move there. False when the crane is idle or
   * waiting.
   */
  craneMove(depotId: number, out: CraneMove, pieceId?: number): boolean {
    // (A depot of several tracks: its one crane, at whichever track it's working; `pieceId`: only at that track.)
    for (const s of this.services.values()) {
      if (s.phase !== HALTED || s.depotId !== depotId || s.carId === -1 || (pieceId !== undefined && s.depot?.pieceId !== pieceId)) continue;
      // (Moving a unit, or running along the train to the wagon.)
      const running = s.ticks === 0 && s.run > 0;
      if (s.ticks === 0 && !running) continue;
      const d = s.depot;
      if (!d) continue;
      out.carId = s.carId;
      out.phase = running ? -1 : s.ticks / (s.moveOf || this.craneTicks);
      out.run = running ? 1 - s.run / s.runOf : -1;
      if (this.canUnload(d, s.carId)) {
        out.kind = this.cargoOf(s.carId).kind!;
        out.toPile = true;
        return true;
      }
      const load = this.loadKind(d, s.carId);
      if (load !== null) {
        out.kind = load;
        out.toPile = false;
        return true;
      }
    }
    return false;
  }

  /**
   * Counts trains halting, at a depot's crane or a kit's stop: it changes when one halts (a train standing still
   * changes nothing the frame loop sees otherwise; a kit's moving parts start then).
   */
  get halts(): number {
    return this.depotHalts + this.kitStops.halts;
  }
  private depotHalts = 0;

  /** Is a train standing at this piece now: at its depot's crane (working on it), or at its kit's stop? */
  standingAt(pieceId: number): boolean {
    if (this.kitStops.haltedAt(pieceId)) return true;
    const d = this.byPiece.get(pieceId);
    // (Game mode's yard machines have no depot of their own: one moves while its yard's crane works its goods.)
    return d ? this.cranePhase(d.id, pieceId) >= 0 : this.machineWorking(pieceId);
  }

  /** The depot whose crane is working this train now (it's crawling to, or halted at, the crane), if any. */
  servingDepot(trainId: number): DepotState | undefined {
    const s = this.services.get(trainId);
    return s && s.phase !== NONE && s.depotId !== -1 ? (this.depots[s.depotId] ?? undefined) : undefined;
  }

  /**
   * A warehouse (a `routedOnly` depot, its crane on) this train is beside but can't trade with, or null: a train with
   * wagons and no route, or one whose route has no stop there. The engine card and a once-per-warehouse toast say why
   * (warehouse-text.ts). Cheap: a lookup per bogie, asked once a second and while the card is open.
   */
  storeItSkips(trainId: number): DepotState | null {
    const train = this.sim.getTrain(trainId);
    if (!train || !train.cars.some((c) => canCarry(c.kind))) return null;
    for (const b of train.bogies) {
      const d = this.byPiece.get(b.pieceId);
      if (!d || !d.auto || !RECIPES[d.role].routedOnly) continue;
      const route = this.routeOfTrain(train);
      return route && route.stops.some((s) => s.depotId === d.id) ? null : d;
    }
    return null;
  }

  /**
   * The depot where this train stands waiting for a full load (its stop's "Wait here till full", `waitFill`, or, hand
   * run, the depot's `waitFull`): a wagon not yet done this visit waits for goods there (`waitsForLoad`). Null if it
   * isn't. For its engine card's Leave now. Cheap: its service and its cars, asked while the card is open.
   */
  waitingToFill(trainId: number): DepotState | null {
    const s = this.services.get(trainId);
    if (!s || s.phase !== HALTED) return null;
    const d = this.depots[s.depotId];
    const train = this.sim.getTrain(trainId);
    if (!d || !train || !d.auto) return null;
    const route = this.routeOfTrain(train);
    if (!(route ? this.waitFillAt(route, d.id) : d.waitFull)) return null;
    for (const car of train.cars) if (!s.done.has(car.id) && canCarry(car.kind) && this.waitsForLoad(d, car.id)) return d;
    return null;
  }

  /**
   * The depot where this train stands at a stop, halted under its crane (being loaded or unloaded, waiting its turn for
   * the crane, or waiting to fill): where its engine card's Leave now goes on at once. Null if it isn't (on its way in,
   * crawling to the crane, lever off, or gone on). Cheap: its service, asked while the card is open.
   */
  atStop(trainId: number): DepotState | null {
    const s = this.services.get(trainId);
    if (!s || s.phase !== HALTED) return null;
    const d = this.depots[s.depotId];
    return d && d.auto ? d : null;
  }

  /**
   * Leave now (its engine's card): a train standing at a stop (`atStop`: being worked, or waiting to fill) goes on now
   * with what it has. Only this visit is let off: at its next stop that stop's own settings apply again, waiting to fill
   * included. The crane drops what it was about to move (a unit moves whole, so nothing is lost) and turns to the next
   * train. Nothing is saved or undone: a train reloaded mid-visit is worked again, as it would have been. False if it
   * wasn't at a stop.
   */
  leaveNow(trainId: number): boolean {
    const train = this.sim.getTrain(trainId);
    if (!train || !this.atStop(trainId)) return false;
    const s = this.service(trainId);
    this.letCraneGo(s);
    s.phase = NONE;
    s.ticks = 0;
    for (const car of train.cars) s.done.add(car.id);
    return true;
  }

  /**
   * Nothing more for this train at the depot it's beside, this visit (Continue, on its engine's card): the crane lets
   * it go, and it runs on. False if it's beside none.
   */
  skipVisit(trainId: number): boolean {
    const train = this.sim.getTrain(trainId);
    const d = train && this.depotUnder(train);
    if (!train || !d) return false;
    const s = this.service(trainId);
    if (s.depot !== d) this.endVisit(s);
    s.depotId = d.id;
    s.depot = d;
    s.phase = NONE;
    for (const car of train.cars) s.done.add(car.id);
    return true;
  }

  /**
   * What the crane is doing for this train at this depot, as far as its cars still need: unloading (goods it takes,
   * riders getting off) and/or loading (goods it may pick up, riders getting on). With nothing left to do (a moment
   * as it finishes), what the depot does that this train may have done: a Drop stop only unloads.
   */
  workFor(trainId: number, d: DepotState): { load: boolean; unload: boolean } | null {
    const train = this.sim.getTrain(trainId);
    if (!train) return null;
    const left = this.workLeft(train, d);
    if (left.load || left.unload) return left;
    // A routed train: what its stop's intent lets it do here (an "auto" stop: goods the depot gives that a later stop
    // takes, goods it takes that the train would drop here).
    const route = this.routeOfTrain(train);
    const r = RECIPES[d.role];
    return {
      // (A town gives only mail: loading there only for a train with a mail van.)
      load: route ? r.gives.some((k) => storeLetsOut(d, k) && this.picksAt(route, d, k, null, sortsMail(train))) : r.gives.length > 0 && !r.routedOnly && (d.role !== "town" || train.cars.some((c) => canCarry(c.kind, "mail"))),
      unload: route ? r.takes.some((k) => storeLetsIn(d, k) && this.dropsAt(route, d, k)) || !!r.owed?.some((k) => this.takesNow(d, k) && this.dropsAt(route, d, k)) : r.takes.length > 0,
    };
  }

  /** Has the crane anything left to do for this train at this depot (this visit)? */
  hasWorkAt(trainId: number, d: DepotState): boolean {
    const train = this.sim.getTrain(trainId);
    if (!train) return false;
    const left = this.workLeft(train, d);
    return left.load || left.unload;
  }

  /** What the crane has left to do for this train's cars at this depot (this visit). */
  private workLeft(train: Train, d: DepotState): { load: boolean; unload: boolean } {
    const done = this.services.get(train.id)?.done;
    let load = false;
    let unload = false;
    for (const car of train.cars) {
      if (done?.has(car.id)) continue;
      if (car.kind === "passenger") {
        unload ||= this.canAlight(d, car.id);
        load ||= this.canBoard(d, car.id);
      } else if (canCarry(car.kind)) {
        unload ||= this.canUnload(d, car.id);
        load ||= this.loadKind(d, car.id) !== null || this.waitsForLoad(d, car.id);
      }
    }
    return { load, unload };
  }

  private service(trainId: number): Service {
    let s = this.services.get(trainId);
    if (!s) this.services.set(trainId, (s = { trainId, phase: NONE, depotId: -1, depot: null, carId: -1, ticks: 0, still: 0, done: new Set(), run: -1, runOf: 0, moveOf: 0, runFrom: 0, runTo: 0, riderTicks: 0, extra: -1 }));
    return s;
  }

  /**
   * The automatic depot under this train's axles, if any. A train beside two (industries end to end) is served where
   * a wagon has work: the one whose crane is working on it, else the first where a wagon standing on it has work
   * there (so a school just before a station isn't passed by for the station ahead, where the engine is), else the
   * first where any of its wagons has work (it's coming up to the crane), else the first.
   */
  private depotUnder(train: Train): DepotState | undefined {
    // (Asked by itself, not from `depotCap`: what it keeps is for this call alone.)
    if (this.serviceScope !== train) {
      this.serviceScope = train;
      try {
        return this.depotUnder(train);
      } finally {
        this.serviceScope = null;
        this.forgetServiceNeeds();
      }
    }
    const s = this.services.get(train.id);
    let first: DepotState | undefined;
    let here: DepotState | undefined;
    let work: DepotState | undefined;
    /** The depot last asked whether any wagon has work there (bogies on one depot come together: asked once). */
    let asked: DepotState | undefined;
    const undone = (d: DepotState, carId: number) => !(s && s.depot === d && s.done.has(carId)) && this.serviceNeeded(d, carId);
    for (let k = 0; k < train.bogies.length; k++) {
      const d = this.byPiece.get(train.bogies[k].pieceId);
      if (!d || !d.auto) continue;
      if (s && s.phase === HALTED && s.depot === d) return d;
      first ??= d;
      if (!here && undone(d, train.cars[k >> 1].id)) here = d;
      if (!work && d !== asked) {
        asked = d;
        if (train.cars.some((c) => undone(d, c.id))) work = d;
      }
    }
    return here ?? work ?? first;
  }

  /**
   * The sim's speed limit for a powered train: a depot's (see `depotCap`), and a kit's stop's (a platform: see
   * `KitStops`), whichever is lower.
   */
  private capFor(train: Train): number {
    // Held where it stands (a train gone abroad on the ferry: src/game/ferry.ts): by any of its cars, so it stays held
    // through turning round.
    if (this.held.size > 0 && train.cars.some((c) => this.held.has(c.id))) return 0;
    const depot = this.depotCap(train);
    if (depot === 0) return 0;
    const kit = this.kitStops.cap(train);
    if (kit === 0) return 0;
    // (With the dispatcher on (§8 step 2), its holds in place of sections'.)
    // (Trains it doesn't hold (hand-run, parked) keep sections' cap: it never grants them anything.)
    const held = this.dispatcher?.holds(train) ? this.dispatcher.cap(train) : this.sections.cap(train);
    return Math.min(depot, kit, held, this.router.speedCap(train));
  }

  /**
   * The dispatcher (routing/dispatcher.ts, dispatcher spec §8 step 2): behind a setting, off by default. On, it grants
   * track to routed trains in place of sections' holds, steering hints and signal gate; off, as before.
   */
  dispatcher: Dispatcher | null = null;

  useDispatcher(on: boolean): void {
    if (on === !!this.dispatcher) return;
    const sim = this.sim;
    if (on) {
      const d = new Dispatcher({
        layout: this.layout,
        sim,
        giveWayAhead: (t, into) => this.router.giveWayRoad(t, new Set(into.keys()), into),
        route: (e) => {
          const route = this.routeOf(e);
          if (!route || route.stops.length === 0) return null;
          // (A depot of several tracks: its next stop is the track it's sent to (`trackFor`, as the router and sections
          // steer for), or stands on; as its own piece, own-10's Logs one was planned onto the sawmill's track a Planks
          // train stood on, with its second track free, and the four trains knotted in 10 s.)
          const n = route.stops.length;
          const i = route.next % n;
          // (Not a stop on another railway than the train's: no way leads there (`skipApart`), and planned round by it
          // the train was held for good on the mill's track, the user's 2026-11-26 map with the dispatcher on. Its next
          // is the next stop kept.)
          const t = this.sim.findCar(e)?.train;
          const net = t ? this.networkOf(t.bogies[0].pieceId) : -1;
          const kept = (k: number) => net === -1 || this.stopOnRailway(route.stops[k].depotId, net);
          const stops: number[] = [];
          let next = -1;
          for (let j = 0; j < n && next === -1; j++) if (kept((i + j) % n)) next = (i + j) % n;
          if (next === -1) return null;
          let at = 0;
          for (let k = 0; k < n; k++) {
            if (!kept(k)) continue;
            if (k === next) at = stops.length;
            const d = this.depots[route.stops[k].depotId];
            if (!d || !this.onMap(d)) return null;
            // (A further stop of several tracks: one of them on the train's railway, where its own isn't (the user's
            // 2026-11-26 map: Warehouse 1's own track on the main line, its second on the green line Pink line 3 and
            // Teal line 3 run on; planned round by its own, they stood for good).
            const own = k !== i && this.tracks.has(d.id) && net !== -1 && this.networkOf(d.pieceId) !== net ? this.reachableTracks(d).find((p) => this.networkOf(p) === net) : undefined;
            stops.push(own !== undefined ? own : k !== i || !TRACKS_IN_DISPATCH.on || !this.tracks.has(d.id) ? d.pieceId : route.at ? this.trackAt(e, d) : this.trackFor(e, d));
          }
          // (All kept, as nearly always: as before, its own next.)
          return { stops, next: stops.length === n ? route.next : at, at: !!route.at && next === i };
        },
        // (Busy: the depot or a kit's stop holds it (working, its dwell), or it's turning back: it asks for nothing.)
        busy: (train) => train.turnback >= 0 || this.depotCap(train) === 0 || this.kitStops.cap(train) === 0,
        drive: (train) => this.drive(train),
        // (A grant steers it at once, as a sections grant does: the router sets the points ahead.)
        granted: (engine) => this.sections.steerSoon.add(engine),
        overruled: (train) => (this.router.speedCap(train) < 1 ? "points" : this.sim.heldHow(train.id)),
        lineOf: (engine) => this.lineIdOf.get(engine) ?? -1,
        swapping: (engine) => this.sections.swapping(engine),
          couldSwap: (engine) => this.sections.couldSwap(engine),
          couldStepAside: (engine) => this.sections.couldStepAside(engine),
          sectionsGate: (ref) => this.sections.gateAt(ref),
          sectionsGateVersion: () => this.sections.gateVersion(),
          asideNow: (engine) => this.sections.asideNow(engine),
          swapFailed: (engine) => this.sections.swapFailed(engine),
        pointsWaitBy: (engine) => {
          const w = this.router.waitOf(engine);
          return w && w.kind === "points" && typeof w.by === "number" ? w.by : -1;
        },
      });
      this.dispatcher = d;
      // (A move past a plain signal still needs its whole block free: without it, trains ran deep into single track and
      // met head on further than a decision looks (eight maps: 22-30 jams against main's 6-7).)
      BLOCK_RULE.on = true;
      this.gateBefore = sim.signalGate;
      sim.signalGate = { at: (ref) => d.gateAt(ref), version: () => d.gateVersion() };
      // (The signals are its holds (routing redesign §3.6).)
      // (What its signals show (routing redesign §3.6). Who goes on past them is still the gate's and the blocks': the
      // owner deciding that too (`clearFor`) ran trains deep into single track, 22-30 jams against 0-3 on three maps.)
      // (§13.5 step 2: the path signals too, for the trains it holds: green iff its hold runs past.)
      sim.signalOwner = { clearFor: (ref, id) => (OWNER.on ? d.clearFor(ref, id) : null), aspect: (ref) => d.aspect(ref), version: () => d.ownerVersion() };
    } else {
      this.dispatcher?.dispose();
      this.dispatcher = null;
      BLOCK_RULE.on = false;
      sim.signalGate = this.gateBefore;
      sim.signalOwner = null;
    }
  }
  private gateBefore: Sim["signalGate"] = null;

  /** Signals (`Signal.at`) a train stands at held by the router or sections (`HELD_RED`): the train's id. */
  private heldGate = new Map<number, number>();
  private heldGateNext = new Map<number, number>();
  private heldGateTick = -1;
  private heldGateVer = 0;
  /**
   * The train standing at the signal at `ref` (its nose at the mark's stop point, facing it), held there by the router
   * (short of points set or locked for another train) or by sections (a line's wait), or −1. With the dispatcher off the
   * sim showed such a signal clear, its block free, while the train stood at it: greenHeld (eight reference maps).
   * Worked out once a tick, from the waits; a map lookup a signal after.
   */
  private heldGateAt(ref: number): number {
    if (this.heldGateTick !== this.sim.ticks) this.refreshHeldGate();
    return this.heldGate.get(ref) ?? -1;
  }
  private refreshHeldGate(): void {
    this.heldGateTick = this.sim.ticks;
    const now = this.heldGateNext;
    now.clear();
    // (With the dispatcher on, its own aspects say it: `Sim.signalOwner`.)
    if (this.layout.signalCount > 0 && !this.dispatcher && (this.routes.size > 0 || this.sections.enabled))
      for (const t of this.sim.trains()) {
        if (t.speed !== 0 || t.derailed || t.bogies.length === 0) continue;
        const net = this.drive(t);
        if (net === 0) continue;
        let held = false;
        for (const c of t.cars) if (c.kind === "engine" && (this.router.waitOf(c.id) || this.sections.waitOf(c.id))) held = true;
        if (!held) continue;
        const forward = net > 0;
        const b = forward ? t.bogies[0] : t.bogies[t.bogies.length - 1];
        const p = this.layout.getPiece(b.pieceId);
        if (!p) continue;
        const def = getPieceDef(p.type, p.flipped);
        const exit = pathExitConnector(def, b.pathIndex, forward ? b.reversed : !b.reversed);
        if (exit === -1) continue;
        const ref = connectorRef(b.pieceId, exit);
        const mark = this.layout.signalAt(ref);
        if (!mark || mark.held || mark.forced) continue;
        const len = pathLength(def.paths[b.pathIndex].geom);
        const toJoint = forward ? len - b.s : b.s;
        const inset = CAR_SPECS[(forward ? t.cars[0] : t.cars[t.cars.length - 1]).kind].bogieInset;
        if (toJoint > HELD_RED_NEAR + inset) continue;
        now.set(mark.at, t.id);
      }
    let same = now.size === this.heldGate.size;
    if (same) for (const [k, v] of now) if (this.heldGate.get(k) !== v) same = false;
    if (same) return;
    this.heldGateNext = this.heldGate;
    this.heldGate = now;
    this.heldGateVer++;
  }

  /**
   * The speed limit a depot puts on a powered train: on an automatic depot where one of its cars has work, it pulls up
   * once, braking to stand with its nose just short of the depot's far end (`pullUpRoom`), and stands there (0) while
   * the crane runs along it and works each wagon where it stands (`work`). A train with nothing to do there runs through
   * at full speed. Held up short of the spot (a train ahead, a buffer), it's served where it stands, or, held by a train
   * ahead with nothing moved for it yet, pulls up once that's gone. Once it has stood, it doesn't move for the crane
   * again this visit. (Spec: docs/superpowers/specs/2026-11-16-load-in-place.md.)
   */
  private depotCap(train: Train): number {
    // (What `serviceNeeded` and `picksUpAt` keep is for this call: `ECONOMY_MEMO`.)
    this.serviceScope = train;
    try {
      return this.depotCapIn(train);
    } finally {
      this.serviceScope = null;
      this.forgetServiceNeeds();
    }
  }

  private depotCapIn(train: Train): number {
    const d = this.depotUnder(train);
    const s = this.service(train.id);
    if (!d) {
      if (s.phase !== NONE || s.done.size > 0) this.endVisit(s);
      return Infinity;
    }
    if (s.depot !== d) {
      this.endVisit(s);
      this.forgetServiceNeeds();
      s.depotId = d.id;
      s.depot = d;
      s.phase = CRAWLING;
      // A visit begun standing (set going on the depot, a game loaded mid-load, the next depot of two end to end):
      // served where it stands.
      s.stood = train.speed === 0;
    }
    // Reversing the lever sends the train on: nothing more for it here this visit (and it isn't being worked).
    if (this.drive(train) < 0) {
      for (const car of train.cars) s.done.add(car.id);
      s.phase = NONE;
      return Infinity;
    }
    if (s.phase === HALTED) {
      if (!s.waitUp || s.served) return 0;
      // Held short by a train ahead, nothing moved for it yet: it pulls up once it can (moving, it's running in again).
      s.still = train.speed === 0 ? s.still + 1 : 0;
      if (train.speed > 0) {
        s.phase = CRAWLING;
        s.waitUp = false;
        this.letCraneGo(s);
        this.forgetServiceNeeds();
      } else return this.pullUpCap(train, d);
    }
    // Nothing for the crane in this train (this visit): it won't stop, so it needn't slow (nor is it being worked:
    // `servingDepot`).
    // (A routed train's stop where it would neither drop nor pick up anything is run through: "skip if nothing to do",
    // decided afresh each tick as it comes up to the stop, so a pile that fills meanwhile is seen.)
    if (!train.cars.some((car) => !s.done.has(car.id) && this.serviceNeeded(d, car.id))) {
      // But a routed train's "Wait here till full" stop never is: it pulls up (goods may yet come), while a wagon could
      // take some. (Pulled up, with none coming (the depot idle), it goes on.)
      // (Nor is a stop its line ends at on through track (`turnAtLineEnds`, `LINE_END_STOP`): it pulls up to turn there,
      // work or none, else it ran on round the loops beyond, the long way to its next stop or never there.)
      if (s.stood || !(this.waitsHere(train, d) || (LINE_END_STOP && this.endsHere(train)))) {
        // Its work here done after a halt: it sets off (the guard's flag).
        if (s.halted) this.departed(s);
        s.phase = NONE;
        // Its work here done (or none): it waits a moment longer if another train of its line left here just now.
        return this.spacingCap(train, d);
      }
    }
    if (s.stood) {
      // Its work here done, it set off. Work found again as it goes (its route's next stop the same depot, or a depot
      // end to end with it; a pile that filled): it stops again where it is (from faster than a crawl, slowing to one
      // first, as it crept before). (Leaving that for its next visit lost a third of the goods moved: the sweep.)
      if (train.speed > CRAWL_SPEED && s.phase === NONE) return CRAWL_SPEED;
      return this.halt(s, train, d);
    }
    s.phase = CRAWLING;
    s.still = train.speed === 0 ? s.still + 1 : 0;
    if (s.extra < 0) s.extra = train.bogies[0].pieceId === d.pieceId ? this.pullUpExtra(train, d) : 0;
    const room = this.pullUpRoom(train, d);
    // (There, or up against the line's end just past it: `endPast`.)
    if (room <= AT_CRANE || train.turnback >= 0) {
      s.stood = true;
      return this.halt(s, train, d);
    }
    // Held up short of the spot: served where it stands, or pulls up once a train ahead has gone.
    if (s.still > STUCK_TICKS) {
      s.waitUp = true;
      s.still = 0;
      return this.halt(s, train, d);
    }
    return this.pullUpCap(train, d, room);
  }

  /**
   * How far (mm) this train's nose still has to go to its pull-up spot at depot `d`: `STOP_SHORT` short of the end of
   * the depot it's heading for, or that and its visit's `extra` on (its tail clear of points behind). Negative (or 0)
   * once there, or with its nose past the spot already (it's served where it stands).
   */
  private pullUpRoom(train: Train, d: DepotState): number {
    const front = train.bogies[0];
    const extra = this.services.get(train.id)?.extra ?? 0;
    const inset = CAR_SPECS[train.cars[0].kind].bogieInset;
    const len = this.depotLength(d);
    if (front.pieceId === d.pieceId) return (front.reversed ? along(front, len) : len - along(front, len)) - inset - STOP_SHORT + Math.max(0, extra);
    if (extra <= 0) return -1;
    // Its nose over the far joint, pulling up a little further on: how far past the joint its front axle is.
    const k = leadOn(train, d.pieceId);
    if (k < 0) return -1;
    const b = train.bogies[k];
    const end: Cursor = { pieceId: d.pieceId, pathIndex: b.pathIndex, reversed: b.reversed, s: len };
    let past = -1;
    walkTrack(this.layout, end, extra + inset + 1, (pieceId, _path, reversed, from) => {
      if (pieceId === d.pieceId || pieceId !== front.pieceId || reversed !== front.reversed) return;
      past = from + front.s;
      return false;
    });
    return past < 0 ? -1 : extra - STOP_SHORT - inset - past;
  }

  /**
   * A train longer than depot `d` standing with its nose by the far end has its tail back on the track it came in on.
   * If points or a crossing are there, it pulls up further on, just far enough for its tail to clear them, but only
   * over plain track (no points, crossing, signal or end of the line under its nose): how much further (mm), or 0.
   * Asked once a visit. (Spec: docs/superpowers/specs/2026-11-16-load-in-place.md, "Too long for the depot".)
   */
  private pullUpExtra(train: Train, d: DepotState): number {
    // The line's end just past the depot (a terminus): it pulls up to it, so it turns back while it's worked, as it did
    // creeping under the crane (stopping short, it ran on to the end after, waited and came back: 5 s a round trip).
    const end = this.endPast(train, d);
    let length = 0;
    for (const car of train.cars) length += CAR_SPECS[car.kind].length + COUPLER_GAP;
    // (Its front axle a little into it, so it runs up against the end (as the sim stops a train: by its front axle)
    // and its wait to turn back begins as it stops. Only while its last car still stands wholly in the yard: a short
    // train pulled up to an end well past the depot would leave it, and be worked nowhere.)
    const pull = end + CAR_SPECS[train.cars[0].kind].bogieInset + 2;
    if (end >= 0 && pull - (length - COUPLER_GAP) + CAR_SPECS[train.cars[train.cars.length - 1].kind].length <= 0) return pull + STOP_SHORT;
    const front = train.bogies[0];
    const len = this.depotLength(d);
    const behind = length - COUPLER_GAP - (len - STOP_SHORT);
    if (behind <= 0) return 0;
    const layout = this.layout;
    const meets = (pieceId: number) => {
      const p = layout.getPiece(pieceId);
      const def = p && getPieceDef(p.type, p.flipped);
      return !def || def.paths.length > 1 || !!def.signal;
    };
    // Back from the depot's near end along the way it came: where the first points or crossing begins.
    let q = -1;
    walkTrack(layout, { pieceId: d.pieceId, pathIndex: front.pathIndex, reversed: !front.reversed, s: len }, behind, (pieceId, _path, _rev, from) => {
      if (pieceId === d.pieceId || !meets(pieceId)) return;
      q = from;
      return false;
    });
    if (q < 0) return 0;
    const need = behind - q + 4;
    // On from the far end: plain track for its nose, no signal at a joint it would stand over.
    const over = need - STOP_SHORT;
    if (over <= 0) return need;
    const def = getPieceDef(layout.getPiece(d.pieceId)!.type, layout.getPiece(d.pieceId)!.flipped);
    const exit = pathExitConnector(def, front.pathIndex, front.reversed);
    if (exit === -1 || layout.signalAt(connectorRef(d.pieceId, exit))) return 0;
    let clear = true;
    const ended = walkTrack(layout, { pieceId: d.pieceId, pathIndex: front.pathIndex, reversed: front.reversed, s: len }, over + 2, (pieceId, path, reversed, _from, to) => {
      if (pieceId === d.pieceId) return;
      if (meets(pieceId)) return (clear = false);
      const p = layout.getPiece(pieceId)!;
      const out = pathExitConnector(getPieceDef(p.type, p.flipped), path, reversed);
      if (to < over + 2 && (out === -1 || layout.signalAt(connectorRef(pieceId, out)))) return (clear = false);
    });
    return clear && ended === ADV_OK ? need : 0;
  }

  /**
   * How far past depot `d`'s far end (in this train's way) the line ends (a buffer, or track that just stops), over plain
   * track (no points, crossing or signal), within `END_REACH`; −1 if it doesn't.
   */
  private endPast(train: Train, d: DepotState): number {
    const layout = this.layout;
    const front = train.bogies[0];
    const len = this.depotLength(d);
    const piece = layout.getPiece(d.pieceId);
    if (!piece) return -1;
    const exit = pathExitConnector(getPieceDef(piece.type, piece.flipped), front.pathIndex, front.reversed);
    if (exit === -1) return 0;
    if (layout.signalAt(connectorRef(d.pieceId, exit))) return -1;
    let plain = true;
    let far = 0;
    const ended = walkTrack(layout, { pieceId: d.pieceId, pathIndex: front.pathIndex, reversed: front.reversed, s: len }, END_REACH, (pieceId, path, reversed, _from, to) => {
      if (pieceId === d.pieceId) return;
      const p = layout.getPiece(pieceId)!;
      const def = getPieceDef(p.type, p.flipped);
      if (def.paths.length > 1 || def.signal) return (plain = false);
      far = to;
      const out = pathExitConnector(def, path, reversed);
      if (out !== -1 && layout.signalAt(connectorRef(pieceId, out))) return (plain = false);
    });
    return plain && ended !== ADV_OK ? far : -1;
  }

  /** The speed a train may run in at to stop at its pull-up spot (as at a red signal), landing on it exactly. */
  private pullUpCap(train: Train, d: DepotState, room = this.pullUpRoom(train, d)): number {
    if (room <= AT_CRANE) return 0;
    return Math.max(brakeTo(room), Math.min(CRAWL_SPEED, room / SIM_DT));
  }

  /**
   * Where along depot `d`'s piece (mm from its path's start) car `c` of this train stands, its middle: from its bogies
   * when it's on the piece, else counted along the train from a bogie that is (cars off the depot, a long train). For
   * the crane's run to it, and so the nearest wagon is worked first.
   */
  private carAlong(train: Train, c: number, d: DepotState): number {
    const len = this.depotLength(d);
    const front = train.bogies[2 * c];
    const rear = train.bogies[2 * c + 1];
    if (front.pieceId === d.pieceId && rear.pieceId === d.pieceId) return (along(front, len) + along(rear, len)) / 2;
    const k = leadOn(train, d.pieceId);
    if (k < 0) return d.craneAt;
    // Distances from the train's nose, along it.
    let nose = 0;
    let atK = 0;
    let atC = 0;
    for (let i = 0; i < train.cars.length; i++) {
      const spec = CAR_SPECS[train.cars[i].kind];
      if (i === k >> 1) atK = nose + ((k & 1) === 0 ? spec.bogieInset : spec.length - spec.bogieInset);
      if (i === c) atC = nose + spec.length / 2;
      nose += spec.length + COUPLER_GAP;
    }
    const b = train.bogies[k];
    return along(b, len) - (b.reversed ? -1 : 1) * (atC - atK);
  }

  /**
   * Is any of this train (its cars' bodies, end to end) over points or a crossing (a piece where ways meet)? A walk over
   * the pieces under it; asked once as it halts.
   */
  private overPoints(train: Train): boolean {
    const layout = this.layout;
    const meets = (pieceId: number) => {
      const p = layout.getPiece(pieceId);
      return !!p && getPieceDef(p.type, p.flipped).paths.length > 1;
    };
    for (const b of train.bogies) if (meets(b.pieceId)) return true;
    // The overhang past each end axle.
    const first = train.bogies[0];
    const last = train.bogies[train.bogies.length - 1];
    const lp = layout.getPiece(last.pieceId);
    const ends: [Cursor, number][] = [[first, CAR_SPECS[train.cars[0].kind].bogieInset]];
    if (lp) {
      const len = pathLength(getPieceDef(lp.type, lp.flipped).paths[last.pathIndex].geom);
      ends.push([{ pieceId: last.pieceId, pathIndex: last.pathIndex, reversed: !last.reversed, s: len - last.s }, CAR_SPECS[train.cars[train.cars.length - 1].kind].bogieInset]);
    }
    for (const [c, over] of ends) {
      let hit = false;
      walkTrack(layout, c, over, (pieceId) => {
        if (pieceId !== c.pieceId && meets(pieceId)) hit = true;
        return !hit;
      });
      if (hit) return true;
    }
    return false;
  }

  /**
   * The depot where this train stands for the crane with some of it on points or a crossing (no spot there clears
   * them: the depot is too short for it), or null. Its card says so.
   */
  standsOnPoints(trainId: number): DepotState | null {
    const s = this.services.get(trainId);
    return s && s.phase === HALTED && s.onPoints && s.depot ? s.depot : null;
  }

  /** Is a train standing for the crane at this depot with some of it on points or a crossing (`standsOnPoints`)? */
  pointsAt(depotId: number): boolean {
    for (const s of this.services.values()) if (s.phase === HALTED && s.onPoints && s.depotId === depotId) return true;
    return false;
  }

  /** The next wagon for the crane at this standing train: the nearest the crane with work (not done this visit), or −1. */
  private nextCar(s: Service, train: Train, d: DepotState): number {
    const at = this.craneAtNow.get(d.id) ?? d.craneAt;
    let best = -1;
    let bestGap = Infinity;
    for (let c = 0; c < train.cars.length; c++) {
      const car = train.cars[c];
      if (car.kind === "passenger" || s.done.has(car.id) || !this.needsService(d, car.id)) continue;
      const gap = Math.abs(this.carAlong(train, c, d) - at);
      if (gap < bestGap) {
        bestGap = gap;
        best = car.id;
      }
    }
    return best;
  }

  /**
   * Is depot `d` a routed train's "Wait here till full" stop (the one it's heading for), with a wagon (not yet done
   * this visit) that has room for a good it would pick up here?
   */
  private waitsHere(train: Train, d: DepotState): boolean {
    const route = this.routeOfTrain(train);
    if (!route || !this.waitFillAt(route, d.id)) return false;
    const done = this.services.get(train.id)?.done;
    for (const car of train.cars) {
      if (done?.has(car.id) || !canCarry(car.kind)) continue;
      const c = this.cargoOf(car.id);
      if (c.count >= this.wagonCapacity) continue;
      for (const k of RECIPES[d.role].gives) if ((c.kind === null || c.kind === k) && canCarry(car.kind, k) && storeLetsOut(d, k) && this.carTakes(car.id, k) && this.picksAt(route, d, k, null, sortsMail(train))) return true;
    }
    return false;
  }

  /**
   * Auto-spacing: is this routed train, at the stop it's heading for with nothing (more) to do there, held a moment so
   * its line's trains spread out (see spacing.ts)? Its speed limit if so, else Infinity. Stopped there (its work done)
   * it stays where it is (0); running in with nothing to do it brakes as for a signal, to stop by the stop's far end,
   * but only where it can stop cleanly in that room (else it runs through, and is spaced at a stop where it stops).
   * Its line's trains are counted live: those on the track and not derailed. Its lever set (the player sends it on)
   * lets it go.
   */
  private spacingCap(train: Train, d: DepotState): number {
    let cap = 0;
    let clean = true;
    if (train.speed > CRAWL_SPEED + 1e-6) {
      const front = train.bogies[0];
      if (front.pieceId !== d.pieceId) return Infinity;
      const len = this.depotLength(d);
      const room = (front.reversed ? along(front, len) : len - along(front, len)) - STOP_SHORT;
      cap = room > 0 ? Math.sqrt(2 * ACCELERATION * room) : 0;
      clean = train.speed <= cap + 1e-6;
    }
    for (const car of train.cars) {
      const lineId = this.lineIdOf.get(car.id);
      const r = lineId === undefined ? undefined : this.routes.get(car.id);
      const line = lineId === undefined ? undefined : this.lines.get(lineId);
      if (!r || !line) continue;
      const index = r.next % r.stops.length;
      if (r.stops[index].depotId !== d.id) return Infinity;
      // (Braking for a hold already begun, it carries on: only a new hold needs room to stop in.)
      if (!clean && !this.spacing.holding(car.id)) return Infinity;
      const live: number[] = [];
      for (const [engine, id] of this.lineIdOf) {
        if (id !== line.id) continue;
        const found = this.sim.findCar(engine);
        if (found && !found.train.derailed) live.push(engine);
      }
      return this.spacing.holds(line.id, stopsKey(line), car.id, index, live, this.ticksRun, train.leverTick ?? 0) ? cap : Infinity;
    }
    return Infinity;
  }

  /** Stop the train for the crane: it works each wagon where it stands (`work` picks them). */
  private halt(s: Service, train: Train, d: DepotState): number {
    if (s.phase !== HALTED) {
      this.depotHalts++;
      s.carId = -1;
      s.ticks = 0;
      s.run = -1;
      s.onPoints = this.overPoints(train);
    }
    s.turnAt ??= this.ticksRun;
    if (!s.halted) {
      s.halted = true;
      this.stationNote("halted", d.pieceId, s.trainId, this.nextCar(s, train, d));
    }
    s.phase = HALTED;
    return 0;
  }

  /** Net drive of a train's engines toward its front (sign only matters). */
  drive(train: Train): number {
    return driveOf(train);
  }

  private depotLength(d: DepotState): number {
    const p = this.layout.getPiece(d.pieceId);
    return p ? pathLength(getPieceDef(p.type, p.flipped).paths[0].geom) : 216;
  }

  private endVisit(s: Service): void {
    if (s.halted) this.departed(s);
    else {
      // (Its history's visit there ends too, halted or not: a call next lap is a new visit.)
      const t = this.sim.getTrain(s.trainId);
      if (t) this.history.left(trainKey(t));
    }
    if (s.depotId !== -1 && this.craneBy.get(s.depotId) === s.trainId) this.craneBy.delete(s.depotId);
    s.phase = NONE;
    s.depotId = -1;
    s.depot = null;
    s.turnAt = undefined;
    s.carId = -1;
    s.ticks = 0;
    s.still = 0;
    s.stood = false;
    s.waitUp = false;
    s.served = false;
    s.run = -1;
    s.riderTicks = 0;
    s.extra = -1;
    s.done.clear();
  }

  /** A train turned round (`Sim.onTurnedRound`): its stop's visit and its pass end, as for a train gone. */
  private turnedRound(trainId: number): void {
    this.passes.delete(trainId);
    const s = this.services.get(trainId);
    if (s) {
      if (s.phase === HALTED && s.halted) this.departed(s);
      this.services.delete(trainId);
    }
  }

  /** Crane work for every halted train: one unit per move, unloading before loading. */
  private work(): void {
    for (const s of this.services.values()) {
      if (s.phase !== HALTED) continue;
      const train = this.sim.getTrain(s.trainId);
      const d = s.depot;
      if (!train) {
        // Gone (coupled into another train, or removed): forget its visit.
        if (s.halted) this.departed(s);
        this.services.delete(s.trainId);
        continue;
      }
      if (train.derailed || !d || !d.auto || !this.onMap(d)) {
        this.endVisit(s);
        continue;
      }
      // Lever off: the train stays put and the crane stops; it carries on when the train is set going again (where it
      // stands: it has stood).
      if (this.drive(train) === 0) {
        s.phase = CRAWLING;
        s.ticks = 0;
        s.run = -1;
        this.letCraneGo(s);
        continue;
      }
      // Held short of its pull-up spot with nothing moved for it yet: served here only once it has stood a while (a
      // train ahead gone, it pulls up instead: `depotCap`).
      if (s.waitUp && !s.served && s.still <= STUCK_TICKS) continue;
      // People get off every coach, then on, by themselves (no crane), all at once.
      const riders = this.ridersStep(s, train, d);
      // (A wagon taken off this train, uncoupled into one of its own too, is let go: crash report 2026-12-08.)
      if (s.carId !== -1 && (s.done.has(s.carId) || !train.cars.some((c) => c.id === s.carId))) {
        s.carId = -1;
        s.ticks = 0;
      }
      if (s.carId === -1) {
        s.carId = this.nextCar(s, train, d);
        s.ticks = 0;
        s.run = -1;
        if (s.carId === -1) {
          // Nothing for the crane: done here once the coaches are (`depotCap` sends it on).
          if (!riders) s.phase = CRAWLING;
          this.letCraneGo(s);
          continue;
        }
      }
      if (!this.canUnload(d, s.carId) && this.loadKind(d, s.carId) === null) {
        // A wagon passed over while the pile was full can drop its goods once the depot has used some: back to it
        // before waiting for a load (feedback #26: a last log stayed aboard while the mill had room).
        for (const car of train.cars) if (car.id !== s.carId && s.done.has(car.id) && this.canUnload(d, car.id)) s.done.delete(car.id);
        if (this.waitsForLoad(d, s.carId)) continue;
        s.done.add(s.carId);
        // Unloading done: the wagons that stood aside for it can wait for their load now.
        for (const car of train.cars) if (car.id !== s.carId && s.done.has(car.id) && this.waitsForLoad(d, car.id)) s.done.delete(car.id);
        // The crane turns to the next wagon (next tick), the train standing.
        s.carId = -1;
        s.ticks = 0;
        this.letCraneGo(s);
        continue;
      }
      if (s.ticks === 0) {
        // A train ahead on the same track still being served goes first, so it can leave and this one move up. While
        // it only waits for a load, this one may unload (that may be what it waits for), not load.
        const ahead = this.queuedBehind(s, train, d);
        if (ahead === BEHIND || (ahead === UNLOAD_ONLY && !this.canUnload(d, s.carId))) {
          // (Held short, nothing moved for it yet: it waits to pull up.)
          if (s.waitUp && !s.served) s.still = 0;
          continue;
        }
        // (One crane for a depot's several tracks: it moves a unit for one train at a time, each in turn.)
        if (this.tracks.has(d.id) && !this.craneTurn(s)) continue;
        // The crane runs along the train to the wagon first.
        if (s.run < 0) {
          const index = train.cars.findIndex((c) => c.id === s.carId);
          s.runFrom = this.craneAtNow.get(d.id) ?? d.craneAt;
          // (Along the yard's own piece at most: a wagon standing beyond it is reached for from its end.)
          s.runTo = Math.min(this.depotLength(d), Math.max(0, this.carAlong(train, index, d)));
          // (A yard machine for the wagon's good there speeds the crane's run too.)
          s.runOf = Math.round((Math.abs(s.runTo - s.runFrom) / CRANE_RUN / this.boostFor(d, s.carId)) * SIM_HZ);
          s.run = s.runOf;
        }
        if (s.run > 0) {
          s.run--;
          s.served = true;
          this.craneAtNow.set(d.id, s.runTo + ((s.runFrom - s.runTo) * s.run) / s.runOf);
          continue;
        }
        this.craneAtNow.set(d.id, s.runTo);
      }
      s.served = true;
      // (How long this move takes, read once as it starts: a yard machine's good is quicker.)
      if (s.ticks === 0) s.moveOf = this.moveTicks(d, s.carId);
      if (++s.ticks < s.moveOf) continue;
      s.ticks = 0;
      if (this.craneBy.get(d.id) === s.trainId) {
        this.craneBy.delete(d.id);
        s.turnAt = this.ticksRun;
      }
      // A grab crane lifts more than one load a move (while there's more to move).
      const loads = this.craneLoads * (this.liftLoad && d.role === "warehouse" ? LIFT_LOADS : 1);
      for (let n = 0; n < loads; n++) {
        if (this.canUnload(d, s.carId)) {
          const kind = this.cargoOf(s.carId).kind!;
          this.events.push({ kind: "unloaded", depotId: d.id, cargo: kind });
          const lineId = this.lineOfTrain(train);
          if (lineId !== -1) this.lineLoads.add(lineId, this.ticksRun);
          this.unloadOne(d, s.carId);
          this.history.dropped(trainKey(train), s.carId, d.id, kind, this.cargoOf(s.carId).count === 0, d.role === "town" ? d.townId : -1);
        } else if (this.loadKind(d, s.carId) !== null) {
          const kind = this.loadKind(d, s.carId)!;
          this.events.push({ kind: "loaded", depotId: d.id, cargo: kind });
          const empty = this.cargoOf(s.carId).count === 0;
          this.loadOne(d, s.carId);
          const key = trainKey(train);
          this.history.picked(key, s.carId, d.id, kind, this.history.pickPlace(key, d.id, kind) ?? this.meantFor(train, d, kind), empty);
        } else break;
        this.loadsMoved++;
      }
    }
  }

  /**
   * Riders off and on a standing train's coaches, every coach at once: each coach with someone to get off (first) or
   * on moves one every `RIDER_TICKS`. A coach with nobody left to move is done this visit. True while any coach is
   * still at it.
   */
  private ridersStep(s: Service, train: Train, d: DepotState): boolean {
    let busy = false;
    for (const car of train.cars) {
      if (car.kind !== "passenger" || s.done.has(car.id)) continue;
      if (this.alightWho(d, car.id) >= 0 || this.boardWho(d, car.id) >= 0) busy = true;
      else s.done.add(car.id);
    }
    if (!busy) {
      s.riderTicks = 0;
      return false;
    }
    s.served = true;
    if (++s.riderTicks < RIDER_TICKS) return true;
    s.riderTicks = 0;
    for (const car of train.cars) {
      if (car.kind !== "passenger" || s.done.has(car.id)) continue;
      const off = this.alightWho(d, car.id);
      const on = off < 0 ? this.boardWho(d, car.id) : -1;
      if (off >= 0) {
        const r = this.riders.get(car.id);
        const from = this.depots[r!.froms ? r!.froms[off] : r!.from];
        // (Paid while still aboard: the fare reads what the coach's riders have had, `Riders.scenic`.)
        // (At an airport they wait in its lounge for a plane.)
        if (d.role === "airport" || d.role === "mast") d.flyers++;
        const fare = from ? this.onAlight?.(from, d, car.id) : 0;
        const fromId = r!.froms ? r!.froms[off] : r!.from;
        this.takeRider(car.id, off);
        this.history.alighted(trainKey(train), car.id, d.id, fromId, typeof fare === "number" ? fare : 0, this.ridersFrom(car.id, fromId));
        this.stationNote("off", d.pieceId, s.trainId, car.id);
      } else if (on >= 0) {
        const place = d.wants[on];
        d.wants.splice(on, 1);
        d.waiting--;
        this.addRider(car.id, d.id, place);
        this.history.boarded(trainKey(train), car.id, d.id, this.placeDepot(place));
        this.stationNote("on", d.pieceId, s.trainId, car.id);
      }
    }
    return true;
  }

  /** One sim tick of production, use and crane work (and trains' dwells at kits' stops). */
  tick(): void {
    this.ticksRun++;
    this.work();
    this.kitStops.tick();
    if (this.routes.size > 0) this.advanceRoutes();
    if (this.routes.size > 0) this.skipApart();
    if (this.routes.size > 0) this.skipShort();
    if (this.routes.size > 0) this.turnAtLineEnds();
    // (Trains taken off their line, stopping once clear of points.)
    if (this.stopsClear.size > 0) for (const engine of [...this.stopsClear.keys()]) this.stopIfClear(engine);
    // Switches ahead of routed trains (routing/router.ts; nothing with none).
    this.router.tick();
    // (The dispatcher, where it's on: grants on events.)
    this.dispatcher?.tick();
    // Trains stuck for good, for their cards (every CHECK_TICKS, with two trains or more).
    this.stalls.tick();
    // Breakdown cranes driving out and lifting trains (a look every half second with none at work).
    this.breakdown.tick();
    // (The invariants, where they're on: they only read.)
    this.checker?.check();
    this.roadVehicles.tick(SIM_DT);
    // (Only depots on the map: one whose piece was taken up makes nothing till it's back.)
    for (const d of this.allDepots()) {
      if (!this.working(d)) {
        d.timer = 0;
        continue;
      }
      d.timer++;
      const cycle = RECIPES[d.role].cycle!;
      if (d.timer < cycleTicks(cycle.seconds, d.rate)) continue;
      d.timer = 0;
      if (cycle.eats) {
        for (const k of RECIPES[d.role].takes) if (d.piles[CARGO[k].index] > 0) d.piles[CARGO[k].index]--;
        continue;
      }
      for (const k in cycle.uses) d.piles[CARGO[k as CargoKind].index] -= cycle.uses[k as CargoKind]!;
      // Only what fits is made: a full pile's share of the cycle isn't (a mine full of ore makes coal), and a pile
      // with room for less than the cycle makes is topped up to its cap.
      for (const k in cycle.makes) {
        const n = roomFor(d, k as CargoKind, cycle.makes[k as CargoKind]!);
        if (n === 0) continue;
        d.piles[CARGO[k as CargoKind].index] += n;
        this.made[CARGO[k as CargoKind].index] += n;
      }
    }
    // Towns post mail (Game mode's Post office), looked at once a second.
    if (this.mailEvery && this.ticksRun % MAIL_LOOK === 0) this.postMail(this.mailEvery);
    // Sorting vans sort their mail on the move (Sorting van), looked at once a second.
    if (this.ticksRun % MAIL_LOOK === 0 && this.cargo.size > 0) this.sortOnTheMove();
  }

  /**
   * Seconds between a town's sacks of mail (Game mode: once Post office is learned, quicker the bigger the town); 0:
   * it posts none. Asked once a second per town. Null: towns post none (Sandbox).
   */
  mailEvery: ((d: DepotState) => number) | null = null;
  /** Each town depot's mail so far toward its next sack (0–1). Not saved: a fraction of a sack at most is lost. */
  private readonly mailDue = new Map<number, number>();

  /** Each sorting van's running so far toward its load being sorted (s). Not saved: a load's sorting starts again. */
  private readonly sortRun = new Map<number, number>();

  /**
   * A second of sorting: each sorting van with mail on board, its train moving, runs a second more; once it has run
   * `SORT_SECONDS` for each sack, the whole load is post. A van with no mail forgets its count. Cheap: one pass over the
   * trains' cars, once a second, only while some wagon has goods.
   */
  private sortOnTheMove(): void {
    for (const train of this.sim.trains()) {
      for (const car of train.cars) {
        if (car.kind !== "sortvan") continue;
        const c = this.cargo.get(car.id);
        if (!c || c.kind !== "mail") {
          this.sortRun.delete(car.id);
          continue;
        }
        if (train.derailed || Math.abs(train.speed) < 1) continue;
        const run = (this.sortRun.get(car.id) ?? 0) + MAIL_LOOK * SIM_DT;
        if (run + 1e-6 < SORT_SECONDS * c.count) {
          this.sortRun.set(car.id, run);
          continue;
        }
        this.sortRun.delete(car.id);
        this.cargo.set(car.id, { kind: "post", count: c.count });
        this.made[CARGO.post.index] += c.count;
        this.loadsVersion++;
        this.wantsStamp++;
      }
    }
  }

  /** How far a sorting van's mail is sorted (0 to 1; 0 with no mail on board). */
  sortedShare(carId: number): number {
    const c = this.cargo.get(carId);
    if (!c || c.kind !== "mail") return 0;
    return Math.min(1, (this.sortRun.get(carId) ?? 0) / (SORT_SECONDS * c.count));
  }

  /** A second's mail: each town on the map adds 1/`every` of a sack, and a whole one lands on its pile (while there's room). */
  private postMail(every: (d: DepotState) => number): void {
    const i = CARGO.mail.index;
    for (const d of this.allDepots()) {
      if (d.role !== "town") continue;
      const s = every(d);
      if (s <= 0) continue;
      let due = (this.mailDue.get(d.id) ?? 0) + (MAIL_LOOK * SIM_DT) / s;
      if (due >= 1) {
        due -= 1;
        if (d.piles[i] < capAt(d)) {
          d.piles[i]++;
          this.made[i]++;
        } else due = 0;
      }
      this.mailDue.set(d.id, due);
    }
  }

  /**
   * A mode's say in what a depot takes from trains, beyond its recipe (Game mode: a town takes only what it still
   * wants for its next level, so the rest rides on to the next town). Null: everything its recipe takes.
   */
  accepts: ((d: DepotState, kind: CargoKind) => boolean) | null = null;

  /**
   * A unit landed at a sink depot (Game mode: goods into a school's research, `src/game/research.ts`). Null: it just
   * vanishes (Sandbox's unloader).
   */
  intoSink: ((d: DepotState, kind: CargoKind) => void) | null = null;

  /**
   * How many more of `kind` a sink depot takes (Game mode: what the current research still lacks). A train keeps that
   * many on board past towns and workshops for a school set to Research first (`keptForSchool`). Null: none kept.
   */
  sinkWants: ((kind: CargoKind) => number) | null = null;

  /**
   * What `accepts` says changed without goods reaching a town or a sink (Game mode: a research picked): routed trains'
   * plans are worked out again.
   */
  acceptsChanged(): void {
    this.wantsStamp++;
  }

  /**
   * Goods a mode keeps for a workshop (Game mode: planks, while the workshop holds fewer than its waiting tray order
   * needs: `orderPlanks` in crafting.ts): towns don't take them from unrouted trains, which carry them on to the
   * workshop.
   */
  reserved: ((kind: CargoKind) => boolean) | null = null;

  /**
   * How many of `kind` a workshop's yard takes from a train while a town the train goes on to wants it (Game mode:
   * planks, its waiting tray order's or `WORKSHOP_SPARE`: `yardKeeps` in crafting.ts); beyond that they ride on to the
   * town. Null (or null for a kind): as many as the yard has room for. With no town ahead wanting them, or at a
   * workshop set to take all (`takesAll`), the yard fills. `d`: the workshop, whose card may set its own amounts
   * (`DepotState.keeps`).
   */
  shopKeeps: ((kind: CargoKind, d: DepotState) => number | null) | null = null;

  /**
   * How many more of `kind` (one a recipe takes only while `owed`: a workshop's stone) the workshops take: what's
   * needed there less what they hold (Game mode: `shopOwes` in crafting.ts). Called as trains unload (not each frame),
   * so keep it cheap. When it goes from none to some for any other reason than goods landing here (a blueprint
   * learned, an order, a price paid), call `acceptsChanged` so routed lines plan again. Null: none owed (Sandbox).
   */
  owes: ((kind: CargoKind) => number) | null = null;

  /**
   * Goods landed at a depot for trains to take away (Game mode: what a boat brought to a harbour), by depot id and
   * cargo index. A depot gives these as well as its recipe's goods.
   */
  readonly landed = new Map<number, Int32Array>();
  /** Each harbour's market: loads of each good it's bought lately (game/harbours.ts, `boatPays`). Saved. */
  readonly gluts = new Map<number, Bag>();
  /**
   * Each harbour's standing order: goods its every boat brings, paid as they come off (game/harbours.ts,
   * `HarbourTrade.order`). Kept till the player changes it. Saved.
   */
  readonly imports = new Map<number, Bag>();
  /** Cars carrying goods landed at a depot, by car id: the depot they came from (they're not unloaded back there). */
  readonly landedFrom = new Map<number, number>();

  /** Land `n` of `kind` on a depot's pile for trains to take away. */
  land(d: DepotState, kind: CargoKind, n: number): void {
    let l = this.landed.get(d.id);
    if (!l) this.landed.set(d.id, (l = new Int32Array(CARGO_SLOTS)));
    l[CARGO[kind].index] += n;
    d.piles[CARGO[kind].index] += n;
  }

  /** The goods a depot gives trains: its recipe's, and any landed there. */
  private givesAt(d: DepotState): readonly CargoKind[] {
    const l = this.landed.get(d.id);
    if (!l) return RECIPES[d.role].gives;
    return [...RECIPES[d.role].gives, ...CARGO_KINDS.filter((k) => l[CARGO[k].index] > 0 && !RECIPES[d.role].gives.includes(k))];
  }

  /** Ticks a crane takes to move a load (Game mode's quicker cranes make it shorter). */
  craneTicks = CRANE_TICKS;
  /** Units a wagon holds (Game mode's heavy wagons, from the smithy: more). */
  wagonCapacity = WAGON_CAPACITY;
  /** Loads a crane moves at once (grab cranes: two). */
  craneLoads = 1;

  /**
   * Game mode's yard machines (src/economy/yard-machines.ts): a cargo machine joined to a yard's track speeds its
   * crane for the goods it suits. Off (Sandbox): its machines are depots of their own, and nothing is sped.
   */
  yardMachines = false;

  /** Ticks the crane at depot `d` takes to move a load to or from car `carId`: `craneTicks`, over a yard machine's factor. */
  private moveTicks(d: DepotState, carId: number): number {
    const by = this.boostFor(d, carId);
    return by > 1 ? Math.max(1, Math.round(this.craneTicks / by)) : this.craneTicks;
  }

  /** How many times as fast depot `d`'s crane works car `carId`, for the good it's moving: a yard machine's factor, or 1. */
  private boostFor(d: DepotState, carId: number): number {
    if (!this.yardMachines) return 1;
    const f = this.yardBoost(d.id);
    if (!f) return 1;
    const kind = this.canUnload(d, carId) ? this.cargoOf(carId).kind : this.loadKind(d, carId);
    return kind ? f[CARGO[kind].index] : 1;
  }

  /** A depot's yard-machine factor by cargo index (Game mode), or null: none sped there. */
  yardBoost(depotId: number): Float32Array | null {
    return this.yardBoosts().byDepot.get(depotId) ?? null;
  }

  /**
   * Every yard's machines (Game mode; empty in Sandbox), worked out again only when the layout or a depot's tracks
   * change (`yardMachinesOn`: a few pieces' walk a yard), never per tick.
   */
  yardBoosts(): YardBoosts {
    const L = this.layout;
    // (Its inputs compared as numbers: asked per frame for each machine's look, `standingAt`, it allocates nothing.)
    const k = this.boostsKey;
    const on = this.yardMachines ? 1 : 0;
    if (this.boosts && k[0] === on && k[1] === L.revision && k[2] === this.tracksVersion && k[3] === this.depots.length) return this.boosts;
    k[0] = on;
    k[1] = L.revision;
    k[2] = this.tracksVersion;
    k[3] = this.depots.length;
    const yards: YardIn[] = [];
    if (this.yardMachines)
      for (const d of this.allDepots()) {
        if (!hasYardCrane(d.role) || this.isHalt(d)) continue;
        const r = RECIPES[d.role];
        const any = isStore(d.role) || d.role === "harbour";
        const handles = new Set<CargoKind>([...r.takes, ...r.gives, ...(r.owed ?? [])]);
        yards.push({ depotId: d.id, role: d.role, tracks: [d.pieceId, ...this.roadsOf(d.id).map((x) => x.pieceId)], goods: (k) => any || handles.has(k) });
      }
    this.boosts = yardMachinesOn(L, yards);
    return this.boosts;
  }
  private boosts: YardBoosts | null = null;
  private readonly boostsKey = [-1, -1, -1, -1];

  /** Is a yard machine's yard's crane moving a good the machine suits there now (its look moves then: `standingAt`)? */
  private machineWorking(pieceId: number): boolean {
    if (!this.yardMachines) return false;
    const yards = this.yardBoosts().yardsOf.get(pieceId);
    if (!yards) return false;
    for (const y of yards) {
      if (y.goods.length === 0) continue;
      for (const s of this.services.values()) {
        if (s.phase !== HALTED || s.depotId !== y.depotId || s.carId === -1 || !s.depot) continue;
        const kind = this.canUnload(s.depot, s.carId) ? this.cargoOf(s.carId).kind : this.loadKind(s.depot, s.carId);
        if (kind && y.goods.includes(kind)) return true;
      }
    }
    return false;
  }

  /**
   * Lift and load (Game mode): every warehouse, and any built later, stacks its goods `LIFT_STACK` high and lifts
   * `LIFT_LOADS` times as many a crane move: two wagons' worth while the one crane works. Not saved: set again as the
   * game's research is (`applyCranes`).
   */
  setWarehouseLift(on: boolean): void {
    if (on === this.liftLoad) return;
    this.liftLoad = on;
    for (const d of this.depots) if (d.role === "warehouse") d.stack = on ? LIFT_STACK : 1;
  }
  private liftLoad = false;
  /** Units of each good made at industries, by cargo index, since this economy began (counters for Game mode). */
  readonly made = new Int32Array(CARGO_SLOTS);
  /** Loads the cranes have moved, since this economy began. */
  loadsMoved = 0;

  /**
   * Is this engine's train held at its stop for spacing (see spacing.ts)? Its line, and how long it has waited and has
   * at most left (s; null while it waits behind another train of the line), for its card.
   */
  spacingWait(engineCarId: number): { line: Line; waited: number; left: number | null } | null {
    const w = this.spacing.waitOf(engineCarId, this.ticksRun);
    const line = w && this.lines.get(w.lineId);
    return w && line ? { line, waited: w.waited, left: w.left } : null;
  }

  /** Ticks run (sim time: a pause stops it), for spacing the trains on a line (`spacing`). */
  private ticksRun = 0;

  /** The line a train runs (its engine's, the first engine on one), or −1. */
  private lineOfTrain(train: Train): number {
    for (const car of train.cars) {
      const id = this.lineIdOf.get(car.id);
      if (id !== undefined) return id;
    }
    return -1;
  }
  /** Auto-spacing of the trains on a line (see spacing.ts). */
  readonly spacing = new Spacing();
  /** Goods unloaded from each line's trains over the last game month (the Lines list's "loads a month"). */
  readonly lineLoads = new LineTally(LINE_TALLY_TICKS);
  /** Loads unloaded from line `lineId`'s trains in the last game month. */
  lineLoadsLately(lineId: number): number {
    return this.lineLoads.count(lineId, this.ticksRun);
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
  private stopIfClear(engine: number): void {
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
        const d = reached && !on ? this.depotAtPiece(p) : undefined;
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
      const stop = this.liveDepot(r.stops[(r.next + leg + (r.at ? 1 : 0)) % r.stops.length].depotId);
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
  private skipShort(): void {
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
      const net = this.drive(t);
      const key = `${r.next}:${this.layout.revision}:${t.lastTurn?.tick ?? -1}:${Math.sign(net)}`;
      const was = this.shortLooked.get(engine);
      if (was === key) continue;
      this.shortLooked.set(engine, key);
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
        const d = this.liveDepot(depotId);
        return !d || from.pieceId === d.pieceId || plan(this.layout, from, d.pieceId, ROUTE_COSTS, undefined, undefined, rule) !== null;
      };
      const stop = r.stops[r.next % r.stops.length];
      if (reach(stop.depotId)) continue;
      // (Not for want of length: no track there at all, say. Left to the rest.)
      const d = this.liveDepot(stop.depotId)!;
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
      const at = turn ? (this.depotAtPiece(turn.pieceId)?.id ?? -1) : -1;
      if (i === r.next % r.stops.length) {
        // None of its stops it can reach from here: it stands, its levers off, and its card says why (never round as the
        // points lie, for good). Looked at again once the player sets it going or the track changes.
        for (const car of t.cars) if (car.kind === "engine") this.sim.setLever(car.id, 0);
        this.shortSkips.set(engine, { depotId: stop.depotId, next: i, at, stood: true });
        continue;
      }
      r.next = i;
      this.nextStamp++;
      resetVias(r);
      this.shortSkips.set(engine, { depotId: stop.depotId, next: i, at });
      this.shortLooked.set(engine, `${r.next}:${this.layout.revision}:${t.lastTurn?.tick ?? -1}:${Math.sign(net)}`);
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
  private endsHere(train: Train): boolean {
    if (this.turnLooked.size === 0) return false;
    let was: string | undefined;
    let r: Route | undefined;
    for (const car of train.cars) {
      was = this.turnLooked.get(car.id);
      if (was !== undefined) {
        r = this.routes.get(car.id);
        break;
      }
    }
    if (was === undefined || !was.endsWith(":turn") || !r?.at) return false;
    const net = this.drive(train);
    return was === `${r.next}:${this.layout.revision}:${train.lastTurn?.tick ?? -1}:${Math.sign(net)}:turn`;
  }
  private turnAtLineEnds(): void {
    for (const [engine, r] of this.routes) {
      if (!r.at || r.stops.length < 2) {
        this.turnLooked.delete(engine);
        continue;
      }
      const t = this.sim.findCar(engine)?.train;
      if (!t || t.derailed || t.turnback >= 0) continue;
      const net = this.drive(t);
      if (net === 0) continue;
      const key = `${r.next}:${this.layout.revision}:${t.lastTurn?.tick ?? -1}:${Math.sign(net)}`;
      const was = this.turnLooked.get(engine);
      if (was === undefined || (was !== key && was !== `${key}:turn`)) {
        this.turnLooked.set(engine, key);
        const stop = r.stops[r.next % r.stops.length];
        let j = r.next % r.stops.length;
        for (let k = 1; k < r.stops.length; k++) {
          j = (r.next + k) % r.stops.length;
          if (r.stops[j].depotId !== stop.depotId) break;
        }
        const d = this.liveDepot(r.stops[j].depotId);
        if (!d || r.stops[j].depotId === stop.depotId) continue;
        const ahead = this.frontOn(t, net);
        if (ahead && (ahead.pieceId === d.pieceId || plan(this.layout, ahead, d.pieceId, ROUTE_COSTS))) continue;
        const behind = this.frontOn(t, -net);
        if (!behind || (behind.pieceId !== d.pieceId && !plan(this.layout, behind, d.pieceId, ROUTE_COSTS))) continue;
        this.turnLooked.set(engine, `${key}:turn`);
      } else if (was !== `${key}:turn`) continue;
      // (Standing, its work here done: it turns back, as at a buffer, and its card says the line ends here.)
      if (t.speed >= 1 || this.depotCap(t) === 0 || this.kitStops.cap(t) === 0) continue;
      const here = this.liveDepot(r.stops[r.next % r.stops.length].depotId);
      if (here && this.sim.turnBackHere(t.id, here.pieceId)) this.turnLooked.set(engine, `${key}:turned`);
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
  private skipApart(): void {
    const joints = this.layout.jointsVersion;
    const pieces = this.layout.piecesVersion;
    for (const [engine, r] of this.routes) {
      if (r.at || r.stops.length < 2) continue;
      const t = this.sim.findCar(engine)?.train;
      if (!t || t.derailed) continue;
      const net = this.networkOf(t.bogies[0].pieceId);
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
      this.nextStamp++;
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
  private stopOnRailway(depotId: number, net: number): boolean {
    const d = this.liveDepot(depotId);
    if (!d) return true;
    // (Kept per joints, pieces and tracks version: asked a tick by the dispatcher's routes.)
    const k = this.railsKey;
    if (k[0] !== this.layout.jointsVersion || k[1] !== this.layout.piecesVersion || k[2] !== this.tracksVersion) {
      k[0] = this.layout.jointsVersion;
      k[1] = this.layout.piecesVersion;
      k[2] = this.tracksVersion;
      this.rails.clear();
    }
    let nets = this.rails.get(depotId);
    if (!nets) this.rails.set(depotId, (nets = new Set(this.reachableTracks(d).map((p) => this.networkOf(p)))));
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
    if (t && this.stopOnRailway(s.depotId, this.networkOf(t.bogies[0].pieceId))) {
      this.apartSkips.delete(engine);
      return null;
    }
    return s;
  }

  /**
   * Which railway (track joined to one another, whatever the switches) a piece is on: a number every piece of it shares,
   * −1 for none. Two stops with no railway in common can't be on one line's way.
   */
  railwayOf(pieceId: number): number {
    return this.networkOf(pieceId);
  }

  private readonly turnLooked = new Map<number, string>();
  private readonly shortLooked = new Map<number, string>();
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

  /** A routed train that has been at its next stop and left it heads for the one after. */
  private advanceRoutes(): void {
    for (const [engine, r] of this.routes) {
      const found = this.sim.findCar(engine);
      if (!found) continue;
      const stop = r.stops[r.next % r.stops.length];
      const d = this.liveDepot(stop.depotId);
      if (!d) {
        // Its stop was taken up: on to the next.
        r.next = (r.next + 1) % r.stops.length;
        this.nextStamp++;
        r.at = false;
        continue;
      }
      const on = found.train.bogies.some((b) => b.pieceId === d.pieceId || this.byPiece.get(b.pieceId)?.id === d.id);
      // (Via points on the way: passed when its leading axle comes to them.)
      if (!on && !r.at) {
        const net = this.drive(found.train);
        const t = found.train;
        if (net !== 0) passVias(r, r.stops.length, (k) => r.stops[k].via, (p) => !!this.layout.getPiece(p), (net > 0 ? t.bogies[0] : t.bogies[t.bogies.length - 1]).pieceId);
      }
      const lineId = this.lineIdOf.get(engine);
      const line = lineId === undefined ? undefined : this.lines.get(lineId);
      if (on) {
        // Come to it (for spacing: the first here goes first).
        if (!r.at && line) this.spacing.arrived(line.id, stopsKey(line), engine, r.next % r.stops.length, this.ticksRun);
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
        this.nextStamp++;
        if (line) this.spacing.departed(line.id, stopsKey(line), engine, r.next % r.stops.length, this.ticksRun);
        for (let k = 0; k < r.stops.length; k++) {
          r.next = (r.next + 1) % r.stops.length;
          if (r.stops[r.next].depotId !== stop.depotId) break;
        }
        resetVias(r);
      }
    }
  }

  /**
   * May this halted train's wagon have the crane of its depot of several tracks now? Yes if the crane is its already,
   * or free and no other train there that wants it has waited longer (`turnAt`; ties by train id): so the one crane
   * serves each track's train in turn, a unit at a time. Taken, it's this train's till the unit is moved.
   */
  private craneTurn(s: Service): boolean {
    const by = this.craneBy.get(s.depotId);
    if (by === s.trainId) return true;
    if (by !== undefined && this.services.get(by)?.phase === HALTED && this.services.get(by)?.depotId === s.depotId) return false;
    const mine = s.turnAt ?? this.ticksRun;
    for (const o of this.services.values()) {
      if (o === s || o.phase !== HALTED || o.depotId !== s.depotId || !o.depot) continue;
      const at = o.turnAt ?? this.ticksRun;
      if (at > mine || (at === mine && o.trainId > s.trainId)) continue;
      const t = this.sim.getTrain(o.trainId);
      if (!t || this.drive(t) === 0) continue;
      // (Not one queued behind a train on its own track: it isn't asking for the crane yet.)
      const queued = this.queuedBehind(o, t, o.depot);
      if (queued === BEHIND) continue;
      if (this.canUnload(o.depot, o.carId) || (queued === FREE && this.loadKind(o.depot, o.carId) !== null)) return false;
    }
    this.craneBy.set(s.depotId, s.trainId);
    return true;
  }

  /**
   * Is this halted train queued behind another on the same track of the depot (the user's two trains nose to tail at
   * a mill)? The front one (furthest on in its direction of travel) is served first, so it can fill and leave and the
   * one behind move up: `BEHIND` while a train ahead still has its visit going (halted for the crane or crawling up to
   * its next wagon, its lever on); `UNLOAD_ONLY` while the only ones ahead are just waiting for a load (the goods this
   * one brings may be what makes it); else `FREE`. Trains on other tracks of a depot aren't ahead (`craneTurn` shares
   * the crane among those). Cheap: a pass over the services, no allocation, asked only as a crane move would start.
   */
  private queuedBehind(s: Service, train: Train, d: DepotState): number {
    if (this.services.size < 2) return FREE;
    const len = this.depotLength(d);
    const k = leadOn(train, d.pieceId);
    if (k < 0) return FREE;
    const dir = train.bogies[k].reversed ? -1 : 1;
    const mine = along(train.bogies[k], len);
    let out = FREE;
    for (const o of this.services.values()) {
      if (o === s || o.depot !== d || o.phase === NONE) continue;
      const t = this.sim.getTrain(o.trainId);
      if (!t || t.derailed || this.drive(t) <= 0) continue;
      const j = leadOn(t, d.pieceId);
      if (j < 0 || (t.bogies[j].reversed ? -1 : 1) !== dir || (along(t.bogies[j], len) - mine) * dir <= 0) continue;
      // Ahead of this one. Just waiting for goods to come (nothing for the crane to move for it now)?
      if (o.phase === HALTED && !this.canUnload(d, o.carId) && this.loadKind(d, o.carId) === null && this.waitsForLoad(d, o.carId)) out = UNLOAD_ONLY;
      else return BEHIND;
    }
    return out;
  }

  /** This train's wagon no longer has its depot's crane (it moves on to its next wagon, or stops). */
  private letCraneGo(s: Service): void {
    if (s.depotId !== -1 && this.craneBy.get(s.depotId) === s.trainId) {
      this.craneBy.delete(s.depotId);
      s.turnAt = this.ticksRun;
    }
  }

  /** A train halted at a depot sets off: its "left" station event (once a halt). */
  private departed(s: Service): void {
    s.halted = false;
    const t = this.sim.getTrain(s.trainId);
    if (t) this.history.left(trainKey(t));
    const d = s.depot;
    if (d) this.stationNote("left", d.pieceId, s.trainId, -1);
  }

  private stationNote(kind: StationEvent["kind"], pieceId: number, trainId: number, carId: number): void {
    if (this.stationLog.length >= STATION_LOG_MAX) this.stationLog.length = 0;
    this.stationLog.push({ kind, pieceId, trainId, carId });
  }

  /** Station events since the last drain (see `StationEvent`). The returned array is reused: read it before the next. */
  drainStationEvents(): readonly StationEvent[] {
    const e = this.stationLog;
    this.stationLog = this.stationDrained;
    this.stationLog.length = 0;
    this.stationDrained = e;
    return e;
  }

  /** Events since the last drain. The returned array is reused: read it before the next drain. */
  drainEvents(): readonly EconomyEvent[] {
    const e = this.events;
    this.events = this.drained;
    this.events.length = 0;
    this.drained = e;
    return e;
  }

  /**
   * Goods a wagon is switched off for (its card: on/off per good it can carry), a cargo bitmask by car id; none (the
   * default): it takes every good it can carry. Saved per car. Among the goods it's on for, an empty wagon still takes
   * the one its train carries least of (`loadKind`).
   */
  private readonly carOff = new Map<number, number>();
  /** Bumped when a wagon's goods are switched (its card is drawn again). */
  carGoodsVersion = 0;

  /** Does this wagon take `kind` (not switched off on its card)? */
  carTakes(carId: number, kind: CargoKind): boolean {
    return !((this.carOff.get(carId) ?? 0) & (1 << CARGO[kind].index));
  }

  /** Switch a good on or off for a wagon. What it has on board stays (it's dropped as usual). */
  setCarTakes(carId: number, kind: CargoKind, on: boolean): void {
    const was = this.carOff.get(carId) ?? 0;
    const off = on ? was & ~(1 << CARGO[kind].index) : was | (1 << CARGO[kind].index);
    if (off === was) return;
    if (off === 0) this.carOff.delete(carId);
    else this.carOff.set(carId, off);
    this.carGoodsVersion++;
  }

  /** The goods a wagon is switched off for (for its save). */
  carOffKinds(carId: number): CargoKind[] {
    const off = this.carOff.get(carId) ?? 0;
    return off === 0 ? [] : CARGO_KINDS.filter((k) => off & (1 << CARGO[k].index));
  }

  /** Forget cargo and destinations on cars, and visits of trains, that no longer exist. */
  prune(): void {
    for (const id of this.carOff.keys()) if (!this.sim.findCar(id)) this.carOff.delete(id);
    for (const id of this.cargo.keys()) if (!this.sim.findCar(id)) this.cargo.delete(id);
    for (const id of this.riders.keys()) if (!this.sim.findCar(id)) this.riders.delete(id);
    for (const id of this.routes.keys()) if (!this.sim.findCar(id)) this.routes.delete(id);
    // (A train's history goes with its engine; a car's or a boat's "came aboard" with it.)
    const h = this.history;
    for (const id of h.trains.keys()) if (!this.sim.findCar(id)) h.trains.delete(id);
    for (const id of h.carSince.keys()) if (!this.sim.findCar(id)) h.carSince.delete(id);
    for (const id of h.riderSince.keys()) if (!this.sim.findCar(id)) h.riderSince.delete(id);
    for (const id of h.boats.keys()) if (!this.boats.has(id)) h.boats.delete(id);
    for (const id of h.boatSince.keys()) if (!this.boats.has(id)) h.boatSince.delete(id);
    // An engine gone: off its line. A line no train runs stays (lines are the player's, with or without trains), but
    // for a transient one (a call home), which is forgotten.
    for (const id of this.lineIdOf.keys()) if (!this.routes.has(id)) this.lineIdOf.delete(id);
    const run = new Set(this.lineIdOf.values());
    for (const [id, line] of this.lines) if (line.transient && !run.has(id)) this.lines.delete(id);
    this.spacing.prune(run, new Set(this.lineIdOf.keys()));
    this.lineLoads.prune(new Set(this.lines.keys()));
    this.sections.prune(new Set(this.lineIdOf.keys()));
    this.stalls.prune();
    for (const id of this.services.keys()) if (!this.sim.getTrain(id)) this.services.delete(id);
    this.kitStops.prune();
    // (Points laid take the way they lie as their default; points taken up lose theirs.)
    this.router.laid();
  }
}


/** Ticks in one cycle of `seconds` at `rate` (whole ticks, so production stays in step with the sim). */
function cycleTicks(seconds: number, rate: number): number {
  return Math.max(1, Math.round(ticks(seconds) / rate));
}

/** A cursor's distance from its path's `from` end. */
/** A train braking to wait at its stop (auto-spacing) stops this far (mm) short of the stop's far end. */
const STOP_SHORT = 6;
/** A line's end this near past a depot's far end: a train pulls up to it there (`endPast`). */
const END_REACH = 300;

/** `queuedBehind`'s answers. */
const FREE = 0;
const BEHIND = 1;
const UNLOAD_ONLY = 2;

/** The first (leading) bogie of a train on this piece, or −1. */
function leadOn(train: Train, pieceId: number): number {
  for (let k = 0; k < train.bogies.length; k++) if (train.bogies[k].pieceId === pieceId) return k;
  return -1;
}

function along(c: Cursor, len: number): number {
  return c.reversed ? len - c.s : c.s;
}

/** A line's stops as a key (spacing starts afresh when they change). */
const stopsKey = (line: Line): string => line.stops.map((s) => s.depotId).join(",");

/** Is this a stop where riders get on and off: a town's station or halt, or an airport? */
export function riderStop(d: Pick<DepotState, "role">): boolean {
  return d.role === "town" || d.role === "airport" || d.role === "mast";
}

/** The "town" a rider stop is for: its town's id, or for an airport its own (no town's: −2 less its depot id). */
function stopTown(d: Pick<DepotState, "role" | "townId" | "id">): number {
  return d.role === "airport" || d.role === "mast" ? -2 - d.id : d.townId;
}

/** How far beside a yard (mm, across it) its further tracks may lie: its third track's place and a track's width more. */
const ROAD_ACROSS = 3 * DOUBLE_TRACK_SPACING;
/** How far along a yard (mm) a further track's middle may lie from the yard's: a yard's length. */
const ROAD_ALONG = 216;
/** How far from the yard's way a further track may turn (sin of the angle: 20°). */
const ROAD_TURN = Math.sin((20 * Math.PI) / 180);

/** Does piece `road` lie beside yard piece `yard`, as a further track of it (`Economy.roadsOf`)? Either way along it. */
function besideYard(layout: Layout, yard: number, road: number): boolean {
  const a = layout.getPiece(yard);
  const b = layout.getPiece(road);
  if (!a || !b) return false;
  const dx = b.pose.x - a.pose.x;
  const dz = b.pose.z - a.pose.z;
  const c = Math.cos(a.pose.heading);
  const s = Math.sin(a.pose.heading);
  return Math.abs(dx * c + dz * s) <= ROAD_ALONG && Math.abs(-dx * s + dz * c) <= ROAD_ACROSS && Math.abs(Math.sin(b.pose.heading - a.pose.heading)) <= ROAD_TURN;
}
