import { connectedPairs, frameOf, frameToWorld, PLOT_DEPTH, PLOT_WIDTH, START_REGION, SURF_RIVER, type Landscape, type LandscapeGrid } from "../landscape";
import { stagesDone, wonderOf, wonderSite } from "./wonders";
import { acrossRiver, type AcrossRiver } from "./across-river";
import { connectorRef, getPieceDef, isBridge, type PieceTypeId } from "../track";
import { BLUEPRINTS } from "./blueprints";
import { workshops, workshopStock } from "./crafting";
import { THING_RULES, type ThingId } from "./things";
import { depotSpot } from "./depot-footprint";
import { schoolOf, siteWhy } from "./industries";
import { statusOf } from "./town-life";
import { INDUSTRY_ROLE, schoolTown, type World, fixedPieces, plotsForSale } from "./world";
import { shelfOf } from "../ui/tray-catalogue";
import type { DepotRole } from "../economy/economy";
import { nearestRuin } from "./restore";
import { restoredType } from "./map-sites";
import type { SiteRole } from "../landscape";
import type { Car } from "../sim";
import { listed } from "../lib/words";
import { msg, type Msg, say, tr } from "../i18n";

/** How far along a goal is: done or not, with an optional count toward a target ("2 / 3 towns"). */
export interface GoalProgress {
  done: boolean;
  count?: number;
  target?: number;
  unit?: string;
  /** A nudge for how things stand now, in place of the goal's own. */
  hint?: string;
}

/** Where to look for a goal ("Show me"): places to frame and point at, and the tray tab that has what it needs. */
export interface GoalGuide {
  /** Places to frame, on the ground (mm). Empty: leave the camera be. */
  points: { x: number; z: number }[];
  /** Towns whose signs to flash. */
  towns: number[];
  /** Places to mark with a pulse (depots, trains): the towns' signs flash instead. */
  marks: { x: number; z: number }[];
  /** The tray tab to open, and a shelf in it. */
  tab?: "track" | "trains" | "industries";
  shelf?: string;
  /** Light up the Draw chip a moment too (the Track tab open): the line can be drawn rather than laid piece by piece. */
  draw?: boolean;
  /**
   * A piece the goal asks for, and the way round it fits at the guided spot: taken from the tray after "Show me", it
   * comes out turned that way (held so, a depot takes the straight's place that way round), not as the view would
   * turn it (QA: the workshop's spot was refused, its building over the river, in the starting view).
   */
  held?: { type: PieceTypeId; heading: number };
  /** A depot whose card to open (the workshop's, to choose what to make). */
  card?: number;
  /** An old industry's ruin whose card to open (its Restore there to tap): a site id. */
  ruin?: number;
}

/** What a goal may ask beyond the world: the player's progress (blueprints learned). */
export interface GoalContext {
  learned: ReadonlySet<string>;
  /** The toy box (all owned, on the map or not), and the workshop's orders waiting: for "Make a switch". */
  owned?: ReadonlyMap<ThingId, number>;
  orders?: readonly ThingId[];
}

const NO_CONTEXT: GoalContext = { learned: new Set() };

export interface Goal {
  readonly id: string;
  readonly title: string;
  /** A nudge toward how to do it. */
  readonly hint: string;
  /** Reads only the world's state, so it holds after a reload as well as in play. */
  check(world: World, ctx?: GoalContext): GoalProgress;
  /** Where to look and what to reach for, from the world as it is now. */
  guide(world: World): GoalGuide;
  /** Blueprints to learn before it shows or counts (till then it's passed over). */
  readonly needs?: readonly string[];
  /** The blueprint it's after, if any (to research at a school). */
  readonly blueprint?: string;
  /** The tray item it asks to place: ringed on the tray while it's the goal and none is on the map (see `trayRing`). */
  readonly ring?: PieceTypeId;
  /** Coins paid when it's ticked off (`payGoal`), said on its toast; most goals pay none. */
  readonly coins?: number;
  /**
   * Whether the map can have it at all (the new-game screen's water and sea): a goal it can't (a ship abroad with no
   * sea) is never shown nor counted. Missing: every map.
   */
  readonly onMap?: (land: Landscape) => boolean;
}

/** A goal as it's written in the table: its words said when they're read (`GOALS`). */
type GoalRow = Omit<Goal, "title" | "hint"> & { readonly title: Msg; readonly hint: Msg };

/** Coins "Buy some land" pays back when it's ticked off (the first plot costs 60: `plotPrice`). */
export const BUY_LAND_COINS = 40;

/** A goal just ticked off pays its coins into `progress`; returns them (0 for most goals). */
export function payGoal(progress: { coins: number }, goal: Goal): number {
  const n = goal.coins ?? 0;
  progress.coins += n;
  return n;
}

/** A ticked goal as its toast names it: "Buy some land (+40 🪙)", or just its title. */
export function goalTickTitle(goal: Goal): string {
  return goal.coins ? `${goal.title} (+${goal.coins} 🪙)` : goal.title;
}

/** Above this speed (mm/s) a train counts as running. */
const RUNNING = 5;

/** The trains running now (not stopped, not derailed). */
export const running = (w: World) => {
  const out: number[] = [];
  for (const t of w.sim.trains()) if (!t.derailed && t.speed > RUNNING) out.push(t.id);
  return out;
};

/** Does any train on the map pass the test? */
const anyTrain = (w: World, test: (cars: readonly Car[]) => boolean) => {
  for (const t of w.sim.trains()) if (test(t.cars)) return true;
  return false;
};

/** The towns of the largest network of track joining two or more towns (empty when no two are joined). */
export function largestNetwork(w: World): number[] {
  // Every pair within a network is listed, so a town's partners plus itself are its whole network.
  const partners = new Map<number, number[]>();
  for (const [a, b] of connectedPairs(w.layout, w.stations)) {
    partners.set(a, [...(partners.get(a) ?? []), b]);
    partners.set(b, [...(partners.get(b) ?? []), a]);
  }
  let best: number[] = [];
  for (const [town, others] of partners) if (others.length + 1 > best.length) best = [town, ...others];
  return best;
}

const towns = (w: World, target: number): GoalProgress => {
  const n = largestNetwork(w).length;
  return { done: n >= target, count: Math.min(n, target), target, unit: tr("towns||counted under a goal: 2 / 3 towns") };
};

type Point = { x: number; z: number };
const dist = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.z - b.z);
const townAt = (w: World, id: number): Point => w.landscape.towns.find((t) => t.id === id)!.centre;
const piecePoint = (w: World, id: number): Point => w.layout.getPiece(id)!.pose;

/** Where the trains are (each one's first bogie's piece). */
const trainPoints = (w: World) => {
  const out: Point[] = [];
  for (const t of w.sim.trains()) if (t.bogies[0]) out.push(piecePoint(w, t.bogies[0].pieceId));
  return out;
};

/** The player's own track (not stations or depots). */
const trackPoints = (w: World): Point[] => {
  const fixed = fixedPieces(w);
  return [...w.layout.pieceIds()].filter((id) => !fixed.has(id)).map((id) => piecePoint(w, id));
};

/** The closest pair of `from` and `to` (null when either is empty). */
function closest<A, B>(from: readonly A[], to: readonly B[], at: (x: A | B) => Point): [A, B] | null {
  let best: [A, B] | null = null;
  let d = Infinity;
  for (const a of from)
    for (const b of to) {
      const e = dist(at(a), at(b));
      if (e < d && (a as unknown) !== b) [best, d] = [[a, b], e];
    }
  return best;
}

/**
 * The next town to join, and the town on the railway nearest it. With no two towns joined yet: a starter map's first
 * two towns (they have a clear run between them), or else the two towns closest together.
 */
function nextTowns(w: World): number[] {
  const all = w.landscape.towns.map((t) => t.id);
  const joined = largestNetwork(w);
  if (joined.length === 0 && w.landscape.starter && all.length >= 2) return all.slice(0, 2);
  const left = all.filter((id) => !joined.includes(id));
  const pair = joined.length > 0 ? closest(joined, left, (id) => townAt(w, id)) : closest(all, all, (id) => townAt(w, id));
  return pair ?? [];
}

const guideTowns = (w: World, ids: number[]): GoalGuide => ({ points: ids.map((id) => townAt(w, id)), towns: ids, marks: [] });

/** The schools on the map. */
const schools = (w: World) => w.economy.allDepots().filter((d) => d.role === "school");

/**
 * Where research goes on: the school (and the sawmill, for its planks); with none on the map yet, a straight of the
 * line beside the town that's grown most (its station first), where the school fits and would take that town's name;
 * else beside the next town grown most. The town is named over its station, so the spot and the school's name agree
 * (QA: the spot near one town's station was beside another, whose name the school took).
 */
export function guideSchool(w: World): GoalGuide {
  const school = schools(w)[0];
  if (school) {
    const at = piecePoint(w, school.pieceId);
    return { points: [at, ...guideDepot(w, "sawmill").points.slice(0, 1)], towns: [], marks: [at] };
  }
  const guide: GoalGuide = { ...guideTrains(w), tab: "industries", shelf: shelfOfPiece("depot-school") };
  const towns = [...w.landscape.towns].sort((a, b) => statusOf(w, b.id).fill - statusOf(w, a.id).fill);
  for (const town of towns) {
    const station = w.stations.get(town.id);
    if (station === undefined) continue;
    const fits = (pose: { x: number; z: number; heading: number }) => schoolTown(w.landscape, pose)?.town.id === town.id && !siteWhy(w.landscape, "depot-school", pose, (id) => schoolOf(w, id));
    const spot = depotSpot(w, "depot-school", [piecePoint(w, station)], fits);
    if (spot) return { ...guide, points: [{ x: spot.x, z: spot.z }], towns: [town.id], marks: [{ x: spot.x, z: spot.z }], held: { type: "depot-school", heading: spot.heading } };
  }
  const town = towns.find((t) => w.stations.has(t.id));
  if (!town) return guide;
  return { ...guide, ...guideTowns(w, [town.id]), tab: "industries", shelf: shelfOfPiece("depot-school") };
}

/**
 * The tray item to ring for this goal (the current one), or null: the piece it asks to place while none is on the map
 * (QA: during "Place a school by a town" the Workshop was ringed, as it was whenever none was placed).
 */
export function trayRing(goal: Goal | null | undefined, w: World): PieceTypeId | null {
  const type = goal?.ring;
  if (!type) return null;
  const role = type === "depot-school" ? "school" : type === "depot-workshop" ? "workshop" : null;
  return role && w.economy.allDepots().some((d) => d.role === role) ? null : type;
}

/** The Industries tab's shelf a piece is on ("Town & power" for the school), for Show me to open. */
export const shelfOfPiece = (type: PieceTypeId): string | undefined => shelfOf(`piece:${type}`);

/** The Industries tab's shelf of the industry that does `role` (the jam kitchen's: "Farms & food"). */
export function shelfOfRole(role: DepotRole): string | undefined {
  const type = (Object.keys(INDUSTRY_ROLE) as PieceTypeId[]).find((t) => INDUSTRY_ROLE[t] === role);
  return type ? shelfOfPiece(type) : undefined;
}

/** Look at what's on the board: the trains (or failing that the track, or the first towns) and reach for a tab. */
export function guideTrains(w: World, tab?: GoalGuide["tab"], shelf?: string): GoalGuide {
  const trains = trainPoints(w);
  const points = trains.length > 0 ? trains : trackPoints(w);
  if (points.length === 0) return { ...guideTowns(w, nextTowns(w)), tab, shelf };
  return { points, towns: [], marks: trains, tab, shelf };
}

/** A depot of this kind nearest the railway (or the trains), framed with the nearest town on the railway. */
function guideDepot(w: World, kind: "forest" | "sawmill"): GoalGuide {
  const depots = w.landscape.depots.filter((d) => d.kind === kind).map((d) => piecePoint(w, w.depots.get(d.id)!));
  const joined = largestNetwork(w);
  const towns = joined.length > 0 ? joined : nextTowns(w);
  const pair = closest(depots, towns.map((id) => townAt(w, id)), (p) => p);
  if (!pair) return guideTowns(w, towns);
  const town = towns.find((id) => townAt(w, id) === pair[1])!;
  return { points: [pair[0], pair[1]], towns: [town], marks: [pair[0]] };
}

/**
 * Where an industry of this kind (a farm, a quarry, a mine, a harbour) is to be had: the standing ruin of that kind on
 * the player's land nearest their line (restorable or locked: its card says which), framed with the nearest bit of
 * the line and its card opened; with none, a straight of the line where a new one fits and meets its site rule
 * (`depotSpot`, nearest the map's stations and depots, as the workshop's), the Industries tab open.
 */
export function guideIndustry(w: World, role: SiteRole): GoalGuide {
  const line = lineOf(w);
  const ruin = nearestRuin(w.landscape, role, line);
  if (ruin) {
    const near = closest(line, [ruin.centre], (p) => p);
    return { points: near ? [ruin.centre, near[0]] : [ruin.centre], towns: [], marks: [ruin.centre], ruin: ruin.id };
  }
  const type = restoredType(role);
  const guide: GoalGuide = { ...guideTrains(w), tab: "industries", shelf: shelfOfPiece(type) };
  const near = [...w.depots.values(), ...w.stations.values()].map((id) => piecePoint(w, id));
  const spot = depotSpot(w, type, near, (pose) => !siteWhy(w.landscape, type, pose));
  return spot ? { ...guide, points: [{ x: spot.x, z: spot.z }], towns: [], marks: [{ x: spot.x, z: spot.z }], held: { type, heading: spot.heading } } : guide;
}

/** River squares' centres by grid, rebuilt when the grid changes (a plot added or a square edited). */
const riverCache = new WeakMap<LandscapeGrid, { revision: number; points: Point[] }>();

function riverPoints(grid: LandscapeGrid): Point[] {
  const hit = riverCache.get(grid);
  if (hit && hit.revision === grid.revision) return hit.points;
  const points: Point[] = [];
  grid.forEachCell((i, col, row) => {
    if (grid.surface[i] === SURF_RIVER) points.push({ x: grid.centreX(col), z: grid.centreZ(row) });
  });
  riverCache.set(grid, { revision: grid.revision, points });
  return points;
}

/** Most anchors compared with the river squares on one tap (the track is thinned to this many points). */
const MAX_ANCHORS = 80;

/** The player's line, for what's across the river from it: their track and the towns on their railway (or the next towns to join). */
function lineOf(w: World): Point[] {
  const track = trackPoints(w);
  const joined = largestNetwork(w);
  const ids = joined.length > 0 ? joined : track.length > 0 ? [] : nextTowns(w);
  return [...track, ...ids.map((id) => w.landscape.towns.find((t) => t.id === id)!.station)];
}

/** `acrossRiver` from the line, by world, kept while the track (pieces and where they lie) and the land are the same. */
const acrossCache = new WeakMap<World, { key: string; hit: AcrossRiver | null }>();

function bridgeTarget(w: World): AcrossRiver | null {
  const land = w.landscape;
  const key = `${w.layout.revision}|${land.grid.revision}|${land.towns.length}|${land.depots.length}`;
  const cached = acrossCache.get(w);
  if (cached?.key === key) return cached.hit;
  const hit = riverPoints(land.grid).length === 0 ? null : acrossRiver(land, lineOf(w), land.depots.map((d) => d.centre));
  acrossCache.set(w, { key, hit });
  return hit;
}

/** The bridge goal's hint when there's a river but nothing across it to reach. */
export const NOTHING_ACROSS_HINT = msg("Nothing's across the river yet. Research bridges, make one and lay it over the water.");
/** The same, with bridges learned already: nothing to say about learning them. */
export const NOTHING_ACROSS_KNOWN = msg("Nothing's across the river yet. Make a bridge at your workshop and lay it over the water.");
/** The bridge goal's hint with bridges learned. */
export const BRIDGE_KNOWN_HINT = msg("Make a bridge at your workshop, then take your track over a river.");

/**
 * Where a bridge is wanted: where the shortest way from the line to the nearest thing across the river (a town off the
 * railway, a depot, ground for an industry: `acrossRiver`) crosses it, framed with both banks (and the thing, when
 * it's near). With nothing across: the river square nearest the player's line (their track and the towns on their
 * railway, or else the next towns to join), framed with that bit of the line. With no river on the map: the line as
 * it is. The Track tab opens on its Bridges shelf.
 */
function guideBridge(w: World): GoalGuide {
  const tab = "track";
  const shelf = "Bridges";
  const river = riverPoints(w.landscape.grid);
  if (river.length === 0) return guideTrains(w, tab, shelf);
  const ahead = bridgeTarget(w);
  if (ahead) {
    const points = [ahead.river, ahead.near, ahead.far];
    if (dist(ahead.at, ahead.river) <= SHOW_ACROSS) points.push(ahead.at);
    return { points, towns: ahead.town === undefined ? [] : [ahead.town], marks: [ahead.river], tab, shelf };
  }
  const joined = largestNetwork(w);
  const track = trackPoints(w);
  const step = Math.max(1, Math.ceil(track.length / MAX_ANCHORS));
  const anchors: Point[] = [...track.filter((_, i) => i % step === 0), ...(joined.length > 0 ? joined : nextTowns(w)).map((id) => townAt(w, id))];
  if (anchors.length === 0) anchors.push(...w.landscape.towns.map((t) => t.centre));
  const pair = closest(anchors, river, (p) => p);
  if (!pair) return guideTrains(w, tab, shelf);
  return { points: [pair[1], pair[0]], towns: [], marks: [pair[1]], tab, shelf };
}

/** What's across the river is framed with the crossing when it's this near it (mm); further, just the crossing. */
const SHOW_ACROSS = 1500;

const deliveredTotal = (w: World) => {
  let n = 0;
  for (const v of w.economy.delivered.values()) n += v;
  return n;
};

const hasPiece = (w: World, test: (type: PieceTypeId, flipped: boolean) => boolean) =>
  [...w.layout.pieceIds()].some((id) => {
    const p = w.layout.getPiece(id)!;
    return test(p.type, p.flipped);
  });

/**
 * A piece passing `test` laid: "joined" if one is joined at every end (into the line: a switch at all three, a bridge
 * at both), "loose" if one is on the map but not so joined, else "none". Laid on their own, a switch and a bridge
 * taught nothing, and players broke their line rebuilding round them (snapshots 2026-12).
 */
const pieceJoined = (w: World, test: (type: PieceTypeId, flipped: boolean) => boolean): "joined" | "loose" | "none" => {
  let found: "loose" | "none" = "none";
  for (const id of w.layout.pieceIds()) {
    const p = w.layout.getPiece(id)!;
    if (!test(p.type, p.flipped)) continue;
    const ends = getPieceDef(p.type, p.flipped).connectors.length;
    let joined = true;
    for (let i = 0; i < ends && joined; i++) joined = w.layout.joinedConnector(connectorRef(id, i)) !== -1;
    if (joined) return "joined";
    found = "loose";
  }
  return found;
};

export const SAWMILL_JOIN_HINT = msg("Logs go to the sawmill: lay track from your line to its yard.");
export const SWITCH_JOIN_HINT = msg("Join your switch into the line at all three ends: track on from each.");
export const BRIDGE_JOIN_HINT = msg("Join your bridge into the line at both ends.");

const stationPieces = (w: World) => new Set(w.stations.values());

/** The Game mode's goals, worked through in order. */
/** "Run two trains at once" with one train on the map. */
/** "Make a switch": choose it first; the workshop keeps planks only for an order (`orderPlanks`). */
export const MAKE_SWITCH_HINT = msg("Tap your workshop and choose Switch. Trains then bring its planks.");
export const SWITCH_ORDERED_HINT = msg("Ordered: trains bring the workshop its planks.");

/** "Give a train a route": where it's done (the engine card). */
export const ROUTE_HINT = msg("Tap a train, then Plan a route, and tap two places on the track.");

export const TWO_TRAINS_HINT = msg("Put a second engine on the track, then lay a passing loop.");

/**
 * What to say of the second engine when "Run two trains at once" opens: where it is (one free in the toy box), or to
 * make one (fewer than two owned); nothing if both are on the map already.
 */
export function secondEngineTip(free: number, owned: number): string {
  if (free > 0) return tr("Engine in the Trains tab");
  if (owned < 2) return tr("Make an engine at the workshop");
  return "";
}

/** Does an industry of this kind stand on the map (restored from a ruin or built new)? */
const hasIndustry = (w: World, role: SiteRole) => w.economy.allDepots().some((d) => d.role === role);

/**
 * "Open a farm" (a quarry, a mine, a harbour): shown once its blueprint is learned, done when one stands on the map.
 * Show me is `guideIndustry`: the nearest old one on the player's land (its card opened), else a spot for a new one.
 */
function openIndustry(role: SiteRole, blueprint: string, title: Msg, hint: Msg): GoalRow {
  return { id: `open-${role}`, title, hint, needs: [blueprint], check: (w) => ({ done: hasIndustry(w, role) }), guide: (w) => guideIndustry(w, role) };
}

/** Plots bought: those outside the start's 2 × 2 (`START_REGION`), so an old save's land counts as it loads. */
export function plotsBought(w: World): number {
  const r = START_REGION;
  return w.landscape.grid.plots.filter((p) => p.px < r.px0 || p.px >= r.px0 + r.w || p.pz < r.pz0 || p.pz >= r.pz0 + r.h).length;
}

/** "Buy some land": the plot for sale nearest the line (or the towns), framed. */
function guideLand(w: World): GoalGuide {
  const centre = (p: { px: number; pz: number }): Point => ({ x: (p.px + 0.5) * PLOT_WIDTH, z: (p.pz + 0.5) * PLOT_DEPTH });
  const plots = plotsForSale(w.landscape).map(centre);
  const near = trackPoints(w);
  const pair = closest(plots, near.length > 0 ? near : w.landscape.towns.map((t) => t.centre), (p) => p);
  return pair ? { points: [pair[0], pair[1]], towns: [], marks: [] } : { points: [], towns: [], marks: [] };
}

/** "Buy some land"'s hint: where to tap (the Add land button, in the ☰ menu on a phone). */
export const BUY_LAND_HINT = msg("Tap Add land (in the ☰ menu on a phone), tap a plot marked +, then Add this land.");

/** The "Open a …" goals' ids (the balance harness passes over them: its industries come by its own rules). */
export const OPEN_INDUSTRY_GOALS: readonly string[] = ["open-farm", "open-quarry", "open-mine", "open-harbour"];

const ROWS: readonly GoalRow[] = [
  {
    id: "join-two",
    title: msg("Join two towns"),
    hint: msg("Lay track from one town's station to another's."),
    check: (w) => towns(w, 2),
    guide: (w) => guideTowns(w, nextTowns(w)),
  },
  {
    id: "place-train",
    // (Trains are made up from their parts: an engine first, its wagons coupled on after.)
    title: msg("Put an engine on the track"),
    hint: msg("Drag an engine from the Trains tab onto your rails."),
    check: (w) => ({ done: anyTrain(w, (cars) => cars.some((c) => c.kind === "engine")) }),
    guide: (w) => guideTrains(w, "trains", "Engines"),
  },
  {
    id: "get-moving",
    title: msg("Get a train moving"),
    hint: msg("Tap the engine, then tap Go."),
    check: (w) => ({ done: running(w).length > 0 }),
    guide: (w) => guideTrains(w),
  },
  {
    id: "station-stop",
    title: msg("Run a train into a station"),
    hint: msg("Drive a train onto a town's station."),
    check: (w) => {
      const stations = stationPieces(w);
      return { done: running(w).some((id) => w.sim.getTrain(id)?.bogies.some((b) => stations.has(b.pieceId))) };
    },
    guide: (w) => {
      const trains = trainPoints(w);
      const stations = [...w.stations.keys()];
      const pair = closest(trains, stations, (x) => (typeof x === "number" ? townAt(w, x) : x));
      if (!pair) return guideTrains(w, "trains", "Engines");
      return { points: [pair[0], townAt(w, pair[1])], towns: [pair[1]], marks: [pair[0]] };
    },
  },
  {
    id: "timber-train",
    title: msg("Make up a flatbed train"),
    hint: msg("Drag a flatbed wagon onto your engine to couple it."),
    check: (w) => ({
      done: anyTrain(w, (cars) => cars.some((c) => c.kind === "engine") && cars.some((c) => c.kind === "timber")),
    }),
    guide: (w) => guideTrains(w, "trains", "Wagons"),
  },
  {
    id: "load-logs",
    title: msg("Load logs at the forest"),
    hint: msg("Lay track to the forest yard and stop a flatbed wagon under its crane."),
    check: (w) => ({ done: anyTrain(w, (cars) => cars.some((c) => w.economy.cargoOf(c.id).kind === "log")) }),
    guide: (w) => guideDepot(w, "forest"),
  },
  {
    id: "deliver-planks",
    title: msg("Deliver planks to a town"),
    // The first goal whose line has to turn a corner (QA: a player on a tablet laid only straights toward the town
    // and left): the hint says so, and Show me opens the Curve shelf and lights up Draw.
    hint: msg("Take logs to the sawmill, then carry its planks to a town's station. To turn a corner, lay a Curve, or tap ✎ Draw and draw the line."),
    check: (w) => {
      if (deliveredTotal(w) > 0) return { done: true };
      // Logs aboard and no sawmill on that train's track: say where they go (players left the sawmill off the line and
      // stopped there: snapshots 2026-12).
      const mills = w.economy.allDepots().filter((d) => d.role === "sawmill");
      for (const t of w.sim.trains()) {
        if (mills.length === 0 || !t.cars.some((c) => w.economy.cargoOf(c.id).kind === "log")) continue;
        if (!mills.some((m) => w.economy.onSameTrack(m.pieceId, t.bogies[0].pieceId))) return { done: false, hint: say(SAWMILL_JOIN_HINT) };
      }
      return { done: false };
    },
    guide: (w) => ({ ...guideDepot(w, "sawmill"), tab: "track", shelf: "Curve", draw: true }),
  },
  {
    id: "grow-town",
    title: msg("Grow a town into a village"),
    hint: msg("A town's sign shows what it wants. Fill its bar and it grows."),
    check: (w) => {
      const best = Math.max(0, ...w.landscape.towns.map((t) => statusOf(w, t.id).level));
      return { done: best >= 1 };
    },
    guide: (w) => {
      // The town nearest to growing.
      const fills = w.landscape.towns.map((t) => ({ id: t.id, fill: statusOf(w, t.id).fill }));
      const best = fills.sort((a, b) => b.fill - a.fill)[0];
      return best ? { ...guideTowns(w, [best.id]), marks: [] } : guideDepot(w, "sawmill");
    },
  },
  {
    id: "place-school",
    title: msg("Place a school by a town"),
    hint: msg("Your village's present: drop it from the Industries tab on a straight beside a town."),
    ring: "depot-school",
    check: (w) => ({ done: schools(w).length > 0 }),
    guide: guideSchool,
  },
  {
    id: "learn-switches",
    blueprint: "switches",
    ring: "depot-school",
    title: msg("Research switches"),
    hint: msg("Pick Switches. Trains bring the school the 3 planks it needs."),
    check: (w, ctx = NO_CONTEXT) => ({ done: ctx.learned.has("switches"), ...(ctx.learned.has("switches") || schools(w).length > 0 ? {} : { hint: tr("Place your school beside a town (Industries tab).") }) }),
    guide: guideSchool,
  },
  {
    id: "place-workshop",
    title: msg("Place your workshop"),
    hint: msg("Drop it from the Industries tab onto a straight on your line."),
    ring: "depot-workshop",
    // (Only the workshop itself: switches are researched at the school, so knowing them says nothing of a workshop.)
    check: (w) => ({ done: workshops(w).length > 0 }),
    guide: (w) => {
      const guide: GoalGuide = { ...guideTrains(w), tab: "industries", shelf: shelfOfPiece("depot-workshop") };
      // A straight of the line where the workshop fits, yard and all: nearest the map's stations and depots.
      const near = [...w.depots.values(), ...w.stations.values()].map((id) => piecePoint(w, id));
      const spot = depotSpot(w, "depot-workshop", near);
      if (spot) return { ...guide, points: [{ x: spot.x, z: spot.z }], towns: [], marks: [{ x: spot.x, z: spot.z }], held: { type: "depot-workshop", heading: spot.heading } };
      // No straight where it fits yet: still a marker, on the line where it's nearest the stations and depots (with
      // no line yet, the towns' stations are ringed).
      const line = closest(trackPoints(w), near, (p) => p);
      return line ? { ...guide, points: [line[0], line[1]], towns: [], marks: [line[0]] } : guide;
    },
  },
  {
    // The workshop keeps planks only for an order waiting (`orderPlanks`), so the order comes first and trains then
    // bring its planks (QA P4: "Bring planks to the workshop" stalled, towns taking every plank with nothing ordered).
    id: "make-switch",
    title: msg("Make a switch"),
    hint: MAKE_SWITCH_HINT,
    check: (w, ctx = NO_CONTEXT) => {
      if ((ctx.owned?.get("piece:switch") ?? 0) > 0 || hasPiece(w, (type, flipped) => getPieceDef(type, flipped).isSwitch)) return { done: true };
      if (!ctx.orders?.includes("piece:switch")) return { done: false };
      // Ordered: its planks on their way.
      const need = THING_RULES["piece:switch"]!.cost.planks ?? 0;
      const have = Math.min(need, workshopStock(w).planks ?? 0);
      return { done: false, count: have, target: need, unit: tr("planks||counted under a goal: 2 / 3 planks"), hint: say(SWITCH_ORDERED_HINT) };
    },
    // The workshop, its card open to choose from (QA P4: it pointed at the sawmill's planks, as if they came first).
    guide: (w) => {
      const shop = workshops(w)[0];
      if (!shop) return guideDepot(w, "sawmill");
      const at = piecePoint(w, shop.pieceId);
      return { points: [at], towns: [], marks: [at], card: shop.id };
    },
  },
  {
    id: "lay-switch",
    title: msg("Lay a switch"),
    hint: msg("Lay your switch from the Switch shelf on the Track tab, joined into your line at all three ends."),
    check: (w) => {
      const laid = pieceJoined(w, (type, flipped) => getPieceDef(type, flipped).isSwitch);
      return laid === "loose" ? { done: false, hint: say(SWITCH_JOIN_HINT) } : { done: laid === "joined" };
    },
    guide: (w) => guideTrains(w, "track", "Switch"),
  },
  // Once Farming is learned: the old farm by the start to restore (Show me opens its card), or a farm yard of one's own.
  openIndustry("farm", "farming", msg("Open a farm"), msg("Restore an old farm, or build a farm yard by some fields.")),
  {
    id: "build-bridge",
    blueprint: "bridges",
    title: msg("Build a bridge"),
    hint: msg("Research bridges, make one at your workshop, then take your track over a river."),
    check: (w, ctx = NO_CONTEXT) => {
      const laid = pieceJoined(w, (type) => isBridge(type));
      if (laid === "joined") return { done: true };
      if (laid === "loose") return { done: false, hint: say(BRIDGE_JOIN_HINT) };
      // (Bridges learned already: the hints skip the learning.)
      const known = ctx.learned.has("bridges");
      if (riverPoints(w.landscape.grid).length > 0 && !bridgeTarget(w)) return { done: false, hint: say(known ? NOTHING_ACROSS_KNOWN : NOTHING_ACROSS_HINT) };
      return known ? { done: false, hint: say(BRIDGE_KNOWN_HINT) } : { done: false };
    },
    guide: guideBridge,
  },
  {
    id: "join-three",
    title: msg("Connect three towns"),
    hint: msg("Grow your railway until three towns are on it."),
    check: (w) => towns(w, 3),
    guide: (w) => guideTowns(w, nextTowns(w)),
  },
  {
    // After three towns are joined (on the starter map, every town of the start's land): the way to more is more
    // land, its towns and old sites, and by now towns have paid for planks. Pays back part of the first plot. An open
    // goal, so land bought earlier ticks it at once. (A player who doesn't buy land has it as the current goal on, so
    // the yard's spare follows the waiting research to the industries rather than an "Open a …" goal: `shopSpare`.)
    id: "buy-land",
    title: msg("Buy some land"),
    hint: BUY_LAND_HINT,
    coins: BUY_LAND_COINS,
    check: (w) => ({ done: plotsBought(w) > 0 }),
    guide: guideLand,
  },
  {
    id: "deliver-ten",
    title: msg("Deliver 10 bundles of planks"),
    hint: msg("Keep the timber running: forest, sawmill, town."),
    check: (w) => {
      const n = deliveredTotal(w);
      return { done: n >= 10, count: Math.min(n, 10), target: 10, unit: tr("bundles||of planks, counted under a goal: 4 / 10 bundles") };
    },
    guide: (w) => guideDepot(w, "sawmill"),
  },
  {
    id: "two-trains",
    title: msg("Run two trains at once"),
    hint: msg("Lay a passing loop so they can pass."),
    // Two trains on one line need a passing loop to pass: this goal waits till the player can build one (Switches).
    // Signals aren't needed for that (signals spec §7, the user's decision 5).
    needs: ["switches"],
    check: (w) => {
      const n = running(w).length;
      // One train on the map: the second engine first (QA: what to do wasn't said).
      const p: GoalProgress = { done: n >= 2, count: Math.min(n, 2), target: 2, unit: tr("trains||counted under a goal: 1 / 2 trains") };
      return n < 2 && w.sim.trainCount < 2 ? { ...p, hint: say(TWO_TRAINS_HINT) } : p;
    },
    guide: (w) => guideTrains(w, "trains", "Engines"),
  },
  {
    // Once Train routes is learned (audit F4: nothing led a player to routes; they're only on the engine card). An
    // open goal: a line made before it shows ticks it at once. Show me points at the trains.
    id: "give-route",
    title: msg("Give a train a route"),
    hint: ROUTE_HINT,
    needs: ["routes"],
    blueprint: "routes",
    check: (w) => ({ done: [...w.economy.lineIdOf].some(([engine, id]) => (w.economy.lines.get(id)?.stops.length ?? 0) >= 2 && !!w.sim.findCar(engine)) }),
    guide: (w) => guideTrains(w),
  },
  // The other old industries, each once its blueprint is learned (well after Farming: Quarries after Mills, Mines and
  // Harbours after Quarries), so after the passing loop. Open goals: ticked off as soon as one stands.
  openIndustry("quarry", "quarries", msg("Open a quarry"), msg("Restore an old quarry, or build one by a hillside.")),
  openIndustry("mine", "mines", msg("Open a mine"), msg("Restore an old mine, or build one by a hillside.")),
  // (A harbour's quay wants open water: the sea. A map made without it has no harbours to open.)
  { ...openIndustry("harbour", "harbours", msg("Open a harbour"), msg("Restore an old harbour, or build one by the sea.")), onMap: (land) => !!land.coast },
  // ("Float goods down the river" was a goal here till 2026-11-28: the user found barges "just not really needed", so it's
  // the River trader sticker now, and comes back as a goal once something needs barges (the game arc's sand pits:
  // docs/superpowers/specs/2026-11-28-game-arc.md, "Water with a job"). A save holding its id loads without it.)
  // The game arc's first wonder (docs/superpowers/specs/2026-11-28-game-arc.md; src/game/wonders.ts): its hotel built on
  // the peak, every stage. Shown once its rows are learned (the rack, tunnels); open goal, done as soon as it's met.
  {
    id: "build-summit",
    title: msg("Build the Summit Railway"),
    hint: msg("With a City and the rack learned, lay track up the peak to its halt, then build its hotel a stage at a time from its card."),
    needs: ["rack", "tunnels"],
    check: (w) => {
      const site = wonderSite(w, "summit");
      const n = wonderOf("summit").stages.length;
      return { done: !!site && stagesDone(site) >= n, count: site ? stagesDone(site) : 0, target: n, unit: tr("stages||of a building, counted under a goal: 1 / 4 stages") };
    },
    guide: (w) => {
      const site = wonderSite(w, "summit");
      const plan = w.landscape.secretPlan?.find((p) => p.kind === "summit" && !p.alt);
      const at = site ? frameToWorld(frameOf(site.piece), 0, 0) : plan ? { x: (plan.px + 0.5) * PLOT_WIDTH, z: (plan.pz + 0.5) * PLOT_DEPTH } : null;
      return at ? { points: [at], towns: [], marks: [at] } : { points: [], towns: [], marks: [] };
    },
  },
  // Once Cargo ships is learned: a ship takes goods off a harbour's quay, at a town's full price.
  {
    id: "ship-abroad",
    title: msg("Send a ship abroad"),
    hint: msg("Build a cargo ship at a shipyard, and leave goods on a harbour's quay: it takes them, at a town's full price."),
    needs: ["cargo-ships"],
    blueprint: "cargo-ships",
    // (Ships sail the sea: none on a map made without one.)
    onMap: (land) => !!land.coast,
    check: (w) => ({ done: w.economy.shipLoads > 0 }),
    guide: (w) => guideIndustry(w, "harbour"),
  },
  // (No "Connect every town" since 2026-11-04, the owner's call: joining more towns is the stickers' Connected 5, 8 and
  // 12 towns and Every town (`TOWN_TIERS`). A save holding its id loads without it: `GoalTracker` drops unknown ids.)
];

/** The goals, their titles and hints in the player's language wherever they're read. */
export const GOALS: readonly Goal[] = ROWS.map((row) => ({
  ...row,
  get title() {
    return say(row.title);
  },
  get hint() {
    return say(row.hint);
  },
}));

/** The first of the open goals (a bridge, three towns, ten deliveries...): from here on, done as soon as they're met. */
const FIRST_OPEN_GOAL = "build-bridge";

/**
 * Goals done. A tutorial goal met early (a switch laid before any train runs) waits, met, until its turn; the open
 * goals after the tutorial count as soon as they're met. One is ticked off a check, so a busy moment doesn't tick off
 * several at once. A goal once met stays met (some only hold for a moment, like a train moving).
 */
export class GoalTracker {
  private readonly done: Set<string>;
  /** Met, not yet ticked off (its turn hasn't come). */
  private readonly met = new Set<string>();

  constructor(done: Iterable<string> = []) {
    const known = new Set(GOALS.map((g) => g.id));
    this.done = new Set([...done].filter((id) => known.has(id)));
  }

  /**
   * Check every goal not yet done; returns the one ticked off now, or none. The tutorial's goals wait their turn (the
   * current one is ticked off when met); the open goals after it (from `FIRST_OPEN_GOAL`) are ticked off as soon as
   * they're met, whatever the current goal. One a check either way.
   */
  update(world: World, ctx: GoalContext = NO_CONTEXT): Goal[] {
    this.learned = ctx.learned;
    this.land = world.landscape;
    for (const g of GOALS) if (!this.done.has(g.id) && !this.met.has(g.id) && this.open(g) && g.check(world, ctx).done) this.met.add(g.id);
    const now = this.current();
    const open = GOALS.findIndex((g) => g.id === FIRST_OPEN_GOAL);
    const next = GOALS.find((g, i) => this.met.has(g.id) && (g === now || i >= open));
    if (!next) return [];
    this.met.delete(next.id);
    this.done.add(next.id);
    return [next];
  }

  /** Is this goal met, waiting for its turn? */
  waiting(id: string): boolean {
    return this.met.has(id);
  }

  isDone(id: string): boolean {
    return this.done.has(id);
  }

  get doneCount(): number {
    return this.done.size;
  }

  /** The first goal not yet done (null when all are). */
  current(): Goal | null {
    return this.left()[0] ?? null;
  }

  /**
   * Still in the tutorial: a goal before the open ones (`FIRST_OPEN_GOAL`) not done yet. Situation tips wait till
   * it's over (src/game/situation-tips.ts).
   */
  inTutorial(): boolean {
    const open = GOALS.findIndex((g) => g.id === FIRST_OPEN_GOAL);
    return GOALS.slice(0, open).some((g) => !this.done.has(g.id) && this.fits(g));
  }

  /** The goal after the current one. */
  next(): Goal | null {
    return this.left()[1] ?? null;
  }

  /** Blueprints learned, as of the last check (a goal that needs some waits for them). */
  private learned: ReadonlySet<string> = NO_CONTEXT.learned;

  /** The map, as of the last check (a goal it can't have is passed over: `Goal.onMap`). */
  private land: Landscape | null = null;

  /** Can the map have this goal at all (`Goal.onMap`)? Till the first check, as any map. */
  private fits(g: Goal): boolean {
    return !g.onMap || !this.land || g.onMap(this.land);
  }

  /** Can this goal show and count yet (the map can have it, its blueprints learned)? */
  private open(g: Goal): boolean {
    return this.fits(g) && (!g.needs || g.needs.every((id) => this.learned.has(id)));
  }

  /** The goals not done that can show now, in order (one waiting for its blueprints is hidden, and not counted). */
  private left(): Goal[] {
    return GOALS.filter((g) => !this.done.has(g.id) && this.open(g));
  }

  /** The goals counted now: those done and those open ("3 / 16" while one waits for its blueprints). */
  get total(): number {
    return GOALS.filter((g) => this.done.has(g.id) || this.open(g)).length;
  }

  /** The goals still to come that wait for blueprints (hidden, but counted on the panel: "16 / 17", not "16 / 16"). */
  get lockedCount(): number {
    return GOALS.filter((g) => !this.done.has(g.id) && this.fits(g) && !this.open(g)).length;
  }

  /** A goal still to come that waits for blueprints, in a few words: "Research Signals to unlock a goal" (or null). */
  lockedHint(): string | null {
    const g = GOALS.find((x) => !this.done.has(x.id) && this.fits(x) && !this.open(x));
    if (!g) return null;
    const names = g.needs!.filter((id) => !this.learned.has(id)).map((id) => say((BLUEPRINTS.find((b) => b.id === id)?.label ?? id) as Msg));
    return tr("Research {blueprints} to unlock a goal", { blueprints: listed(names) });
  }

  /**
   * The goals learning blueprint `tech` opens (all their blueprints now in `learned`), not yet done: for the "Learned"
   * news to name (QA: "Run two trains at once" opened unseen behind the current goal).
   */
  openedBy(tech: string, learned: ReadonlySet<string>): Goal[] {
    return GOALS.filter((g) => !this.done.has(g.id) && this.fits(g) && !!g.needs?.includes(tech) && g.needs.every((id) => learned.has(id)));
  }

  /** The goals to save: those done, and those met and waiting (they're ticked off after a reload). */
  ids(): string[] {
    return [...this.done, ...this.met];
  }
}
