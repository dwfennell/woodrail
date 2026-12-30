import { type Msg, msg, say, tr } from "../i18n";
import {
  addPlotSecret,
  addStartSecret,
  placeSecret,
  planSecrets,
  planSummit,
  frameOf,
  frameToWorld,
  ringOf,
  type SecretPlan,
  addTrackPoints,
  adoptRegion,
  CELL,
  FEAT_BUILDING,
  FEAT_DEPOT,
  FEAT_FIELD,
  FEAT_NONE,
  FEAT_RUIN,
  FEAT_STATION,
  freeName,
  DEFAULT_HILLS,
  generateLandscape,
  hillsOf,
  hillsOfLand,
  waterOfLand,
  DEFAULT_WATER,
  type Hilliness,
  type Water,
  OLD_STARTER_TOWNS,
  generatePlot,
  PLOT_DEPTH,
  plotKey,
  plotSlotOf,
  farPlot,
  farPlots,
  seaPlot,
  START_REGION,
  SURF_GRASS,
  SURF_ROAD,
  type DepotKind,
  type Landscape,
  type MapSite,
  type PlotCoord,
  type Town,
} from "../landscape";
import { Economy, type DepotRole } from "../economy";
import { haltBaseName, nameHalt, townsInReach } from "./halt-names";
import { Sim } from "../sim";
import { isFarBridge, isSecretKit, kitOf, Layout, LOOKOUT_KIT, METRO_KIOSK, METRO_KIT, OBSERVATORY_KIT, RISER_HEIGHT, SECRET_KINDS, secretKitOf, type PieceTypeId } from "../track";

export { LOOKOUT_KIT, METRO_KIT, OBSERVATORY_KIT };
import { PropStore } from "../props/store";
import { isTownLot, SCHOOL_REACH } from "./town-lots";
import { addPlotExtras, addStartSites, starterKeepOff, type Extra } from "./map-sites";
import { addTownProps } from "../props/towns";

export const depotPieceType = (kind: DepotKind): PieceTypeId => (kind === "forest" ? "depot-forest" : "depot-sawmill");

export const DEPOT_NAMES: Record<Exclude<DepotRole, "town">, Msg> = {
  forest: msg("Forest yard"),
  sawmill: msg("Sawmill"),
  workshop: msg("Workshop"),
  farm: msg("Farm yard"),
  mill: msg("Mill"),
  quarry: msg("Quarry"),
  warehouse: msg("Warehouse"),
  mine: msg("Mine"),
  foundry: msg("Foundry"),
  carpenter: msg("Carpenter's yard"),
  smithy: msg("Smithy"),
  power: msg("Power station"),
  harbour: msg("Harbour"),
  // (Named after its town: see `depotName`.)
  school: msg("School"),
  dairy: msg("Dairy farm"),
  bakery: msg("Bakery"),
  orchard: msg("Orchard"),
  cocoagrove: msg("Cocoa orchard"),
  juicer: msg("Juice works"),
  creamery: msg("Creamery"),
  icecream: msg("Ice cream factory"),
  brickworks: msg("Brickworks"),
  carworks: msg("Car factory"),
  oilwell: msg("Oil well"),
  waterpump: msg("Water pump"),
  beetfield: msg("Sugar beet field"),
  jamworks: msg("Jam kitchen"),
  chocworks: msg("Chocolate factory"),
  flowerfield: msg("Flower field"),
  dyeworks: msg("Dye works"),
  glassworks: msg("Glassworks"),
  toyworks: msg("Toy workshop"),
  postoffice: msg("Post office"),
  // Water transport (kit pieces): a landing on a river bank, a ferry slip on the shore.
  landing: msg("River landing"),
  slip: msg("Ferry slip"),
  boatyard: msg("Boatyard"),
  shipyard: msg("Shipyard"),
  airport: msg("Airport"),
  mast: msg("Airship mast"),
  // Sandbox's cargo machines (kit pieces): their own names are their kits' (`KitDef.name`).
  "loader-log": msg("Log loader"),
  "loader-grain": msg("Grain loader"),
  "loader-coal": msg("Coal loader"),
  "loader-planks": msg("Crane"),
  unloader: msg("Unloader"),
};

/** Depot pieces and the work their economy depot does (the map's own, and industries the player places). */
export const INDUSTRY_ROLE: Partial<Record<PieceTypeId, DepotRole>> = {
  "depot-forest": "forest",
  "depot-sawmill": "sawmill",
  "depot-workshop": "workshop",
  "depot-farm": "farm",
  "depot-mill": "mill",
  "depot-quarry": "quarry",
  "depot-warehouse": "warehouse",
  "depot-mine": "mine",
  "depot-foundry": "foundry",
  "depot-carpenter": "carpenter",
  "depot-smithy": "smithy",
  "depot-power": "power",
  "depot-harbour": "harbour",
  "depot-school": "school",
  "depot-dairy": "dairy",
  "depot-bakery": "bakery",
  "depot-orchard": "orchard",
  "depot-cocoagrove": "cocoagrove",
  "depot-juicer": "juicer",
  "depot-creamery": "creamery",
  "depot-icecream": "icecream",
  "depot-brickworks": "brickworks",
  "depot-carworks": "carworks",
  "depot-oilwell": "oilwell",
  "depot-waterpump": "waterpump",
  "depot-beet": "beetfield",
  "depot-jam": "jamworks",
  "depot-chocolate": "chocworks",
  "depot-flowers": "flowerfield",
  "depot-dyeworks": "dyeworks",
  "depot-glassworks": "glassworks",
  "depot-toyworks": "toyworks",
  "depot-postoffice": "postoffice",
  "depot-airport": "airport",
  "depot-mast": "mast",
};

/** A depot's name for cards, stops and the map: its kind's ("Workshop"), a school by its town ("Larkfield school"). */
export function depotName(world: Pick<World, "landscape">, d: { role: DepotRole; townId: number }): string {
  if (d.role === "school") {
    const town = world.landscape.towns.find((t) => t.id === d.townId);
    return town ? tr("{town} school", { town: town.name }) : say(DEPOT_NAMES.school);
  }
  return d.role === "town" ? (world.landscape.towns.find((t) => t.id === d.townId)?.name ?? "") : say(DEPOT_NAMES[d.role]);
}

export { isTownLot, SCHOOL_REACH } from "./town-lots";

/**
 * The town a school at `pose` (its piece's origin) stands beside: the town of the nearest of its lots within
 * `SCHOOL_REACH` of the yard's middle (as `yardMiddle` puts it), and how many lots are that near; null if none. A
 * hundred-odd squares: cheap enough for every move of a held piece.
 */
export function schoolTown(land: Landscape, pose: { x: number; z: number; heading: number }): { town: Town; count: number } | null {
  const g = land.grid;
  const c = Math.cos(pose.heading);
  const s = Math.sin(pose.heading);
  const mx = pose.x + c * 108 - s * 72;
  const mz = pose.z + s * 108 + c * 72;
  const r = Math.ceil(SCHOOL_REACH / CELL);
  const col = g.colAt(mx);
  const row = g.rowAt(mz);
  let count = 0;
  let best = Infinity;
  let at: { x: number; z: number } | null = null;
  for (let dr = -r; dr <= r; dr++) {
    for (let dc = -r; dc <= r; dc++) {
      const i = g.index(col + dc, row + dr);
      if (i === -1 || !isTownLot(land, i)) continue;
      const x = g.centreX(col + dc);
      const z = g.centreZ(row + dr);
      const d = Math.hypot(x - mx, z - mz);
      if (d > SCHOOL_REACH) continue;
      count++;
      if (d < best) {
        best = d;
        at = { x, z };
      }
    }
  }
  if (!at) return null;
  let town: Town | null = null;
  let near = Infinity;
  for (const t of land.towns) {
    const d = Math.hypot(t.centre.x - at.x, t.centre.z - at.z);
    if (d < near) {
      near = d;
      town = t;
    }
  }
  return town ? { town, count } : null;
}

/**
 * Give every industry piece on the map an economy depot (one the player has just placed). A depot whose piece is
 * taken up stays, with its piles, until the piece comes back (undo); saving leaves it out. Returns true if any was
 * added.
 */
export function syncIndustries(world: World, halts = false): boolean {
  let added = false;
  for (const id of world.layout.pieceIds()) {
    const piece = world.layout.getPiece(id)!;
    const type = piece.type;
    if (halts && HALT_KITS.has(type)) {
      // A halt (Game mode): a passenger stop for the town nearest it, kept linked to the nearest as it moves; or to the
      // one the player chose on its card while that's still nearly as near (`haltChoices`).
      const town = stopTown(world.landscape, type, piece.pose);
      let d = world.economy.depotAtPiece(id);
      if (d) {
        if (d.picked && !haltChoices(world.landscape, type, piece.pose).some((t) => t.id === d!.townId)) d.picked = false;
        if (town && !d.picked && d.townId !== town.id) d.townId = town.id;
      } else if (town) {
        d = world.economy.addDepot("town", id, town.id);
        added = true;
      }
      // Its own name ("Rookhurst West"), given once and kept (a town's own station, upgraded to a big station's kit,
      // is its town's).
      if (d && !world.economy.stationPieces.has(id)) nameHalt(world.economy, d, haltBaseName(type, world.landscape.towns.find((t) => t.id === d!.townId) ?? null, piece.pose));
      continue;
    }
    // An industry's piece, or a kit piece that's a cargo stop (Sandbox's loaders and unloaders: in Game mode, `halts`,
    // they're no stop and no endless heap, but yard machines that speed the crane of a yard they're joined to:
    // src/economy/yard-machines.ts).
    // (Water transport's kits, a landing and a ferry slip, are Game mode's own depots: kept there too.)
    const kitRole = kitOf(type)?.depot;
    const role = INDUSTRY_ROLE[type] ?? (kitRole && (!halts || kitRole === "landing" || kitRole === "slip" || kitRole === "boatyard" || kitRole === "shipyard") ? kitRole : undefined);
    if (!role) continue;
    // A school belongs to the town it's beside (kept as it moves: it's renamed with it).
    const school = role === "school" ? (schoolTown(world.landscape, piece.pose)?.town.id ?? -1) : -1;
    const have = world.economy.depotAtPiece(id);
    if (have) {
      if (role === "school" && have.townId !== school) have.townId = school;
      continue;
    }
    const d = world.economy.addDepot(role, id, school);
    // A new school is set to Research first: trains leave it what its research lacks, even past its own town (on
    // sharing, a school behind its town got next to nothing, and players stalled at their first research: the
    // snapshots of 2026-12). Its card sets it back. (A saved school keeps its own setting: it's loaded, not added here.)
    if (role === "school") world.economy.setTakesAll(d.id, true);
    added = true;
  }
  return added;
}

/**
 * Game mode's halts: kit pieces that are passenger stops (`stop.who` "passengers", one road) and, placed within
 * `HALT_REACH` of a town, become another stop of that town's (an economy depot of role "town"): people wait there,
 * get on, and get off from other towns, exactly as at its station (see `Economy.isHalt`). Goods trains run through.
 */
export const HALT_KITS: ReadonlySet<PieceTypeId> = new Set<PieceTypeId>([
  "kit-country-halt",
  "kit-mountain-station",
  "kit-harbour-station",
  "kit-platform-furnished",
  // Big stations (a research): a stop on each road, or each road of the terminus, for the same town.
  "kit-two-platform-station",
  "kit-grand-terminus",
  // Grand Central (a grand project): a city's station upgraded to three through roads, a stop on each.
  "kit-grand-central-1",
  "kit-grand-central-2",
  "kit-grand-central-3",
  // The rack's lookout: a stop of the nearest town's, however far, on a hilltop (`LOOKOUT_KIT`).
  "kit-lookout",
  // The observatory (Tech tree 5): the lookout's kind of stop, for stargazers.
  "kit-observatory",
  // A metro stop: a stop of the town over it (`metroTown`), its riders a quarter of their own (passengers.ts).
  "kit-metro-stop",
  // A found secret's halt (src/game/secrets.ts): the lookout's kind of stop, for tourists.
  ...SECRET_KINDS.map(secretKitOf),
]);

/**
 * Stops where no one lives (riders only get off there, from any town): the lookout halt and the observatory, on
 * hilltops; and a found secret's halt (src/game/secrets.ts), where the secret is.
 */
export const isSightStop = (type: PieceTypeId): boolean => type === LOOKOUT_KIT || type === OBSERVATORY_KIT || isSecretKit(type);

/**
 * The lookout halt (Mountain railway): stands only on a hilltop `LOOKOUT_HEIGHT` up or more. No one lives there, so no
 * one waits there (`peopleArrive`); riders from any town get off there (`Economy.canAlight`), and pay
 * `LOOKOUT_FARE` times the fare for the view (`fareFor`).
 */
export const LOOKOUT_HEIGHT = 2 * RISER_HEIGHT;
export const LOOKOUT_LOW = msg("A lookout stands on a hilltop two levels up or more");
export const OBSERVATORY_LOW = msg("An observatory stands on a hilltop two levels up or more");

/** How far a halt may stand from a town's middle (mm): a plot's depth, about 23 squares. */
export const HALT_REACH = PLOT_DEPTH;

/** The town nearest a halt at `pose` (its piece's origin) within `HALT_REACH`, or null. A few towns: cheap. */
export function haltTown(land: Landscape, pose: { x: number; z: number; heading: number }, reach = HALT_REACH): Landscape["towns"][number] | null {
  // Measured from the platform's middle (108 along a 216 halt).
  const x = pose.x + 108 * Math.cos(pose.heading);
  const z = pose.z + 108 * Math.sin(pose.heading);
  let best: Landscape["towns"][number] | null = null;
  let bestD = reach;
  for (const t of land.towns) {
    const d = Math.hypot(t.centre.x - x, t.centre.z - z);
    if (d <= bestD) {
      bestD = d;
      best = t;
    }
  }
  return best;
}

/** A halt too far from every town: how far it may be, in squares (the land's, as the game names them elsewhere). */
const haltTooFar = (): string => tr("Build halts within {n} squares of a town", { n: Math.round(HALT_REACH / CELL) });

/** Game mode's rule for a halt's place (`Interaction.siteRule`): near a town, or why not. */
export function haltWhy(land: Landscape, type: PieceTypeId, pose: { x: number; z: number; heading: number }): string | null {
  // (A secret's halt is laid by the game, where its secret is.)
  if (isSecretKit(type)) return null;
  if (isSightStop(type)) return onHilltop(land, pose) ? null : say(type === LOOKOUT_KIT ? LOOKOUT_LOW : OBSERVATORY_LOW);
  if (type === METRO_KIT) return metroTown(land, pose) ? null : say(METRO_ENTRANCE);
  return HALT_KITS.has(type) && !haltTown(land, pose) ? haltTooFar() : null;
}

/**
 * The towns a halt at `pose` may be a stop of, nearest first, when there's a choice (two towns nearly as near: its card
 * offers the other); empty for a stop whose town isn't the player's to choose (a lookout's, an observatory's, a
 * secret's: riders from every town; a metro stop's: the town over it).
 */
export function haltChoices(land: Landscape, type: PieceTypeId, pose: { x: number; z: number; heading: number }): Landscape["towns"][number][] {
  if (!HALT_KITS.has(type) || isSightStop(type) || type === METRO_KIT) return [];
  return townsInReach(land, pose, HALT_REACH);
}

/** The town a halt is a stop of: the nearest within `HALT_REACH`; a lookout's, the nearest however far. */
export function stopTown(land: Landscape, type: PieceTypeId, pose: { x: number; z: number; heading: number }): Landscape["towns"][number] | null {
  if (type === METRO_KIT) return metroTown(land, pose);
  return haltTown(land, pose, isSightStop(type) ? Infinity : HALT_REACH);
}

/** Where a metro stop's entrance kiosk stands (plan), for a stop at `pose`. */
export function kioskAt(pose: { x: number; z: number; heading: number }): { x: number; z: number } {
  const c = Math.cos(pose.heading);
  const s = Math.sin(pose.heading);
  return { x: pose.x + c * METRO_KIOSK.t - s * METRO_KIOSK.l, z: pose.z + s * METRO_KIOSK.t + c * METRO_KIOSK.l };
}

/** A metro stop's entrance may stand on the grass this many squares from a town's (diagonals too). */
export const METRO_BESIDE = 2;

export const METRO_ENTRANCE = msg("A metro stop's entrance goes on a town's green or the grass beside it, off the road");

/**
 * The town a metro stop at `pose` is under: the one whose square its entrance kiosk stands on (a green: no house,
 * station or street), or whose edge it stands beside (on the grass next to one of its squares). Never on a road. Null
 * if there's none.
 */
export function metroTown(land: Landscape, pose: { x: number; z: number; heading: number }): Landscape["towns"][number] | null {
  const k = kioskAt(pose);
  const i = land.grid.cellAtWorld(k.x, k.z);
  if (i === -1) return null;
  const g = land.grid;
  const f = g.feature[i];
  if (f === FEAT_BUILDING || f === FEAT_STATION) return null;
  // (Off the road: road vehicles drive the streets.)
  if (g.surface[i] === SURF_ROAD || g.road[i] !== 0) return null;
  const mine = land.towns.find((t) => t.cells.includes(i));
  if (mine) return mine;
  // The grass right beside a town (its squares are houses and streets till it has greens): nothing on it, on the felt.
  if (f !== FEAT_NONE || g.surface[i] !== SURF_GRASS || g.height[i] !== 0) return null;
  // (Within two squares of one of its squares, the nearest first: a town's edge moves as it grows.)
  const col = g.colOf(i);
  const row = g.rowOf(i);
  for (let r = 1; r <= METRO_BESIDE; r++)
    for (let dc = -r; dc <= r; dc++)
      for (let dr = -r; dr <= r; dr++) {
        if (Math.max(Math.abs(dc), Math.abs(dr)) !== r) continue;
        const n = g.index(col + dc, row + dr);
        const t = n === -1 ? undefined : land.towns.find((x) => x.cells.includes(n));
        if (t) return t;
      }
  return null;
}

/** Is the ground under a halt's platform (its two ends and middle) a hilltop `LOOKOUT_HEIGHT` up or more? */
export function onHilltop(land: Landscape, pose: { x: number; z: number; heading: number }): boolean {
  const hills = hillsOf(land.grid);
  const cos = Math.cos(pose.heading);
  const sin = Math.sin(pose.heading);
  for (const t of [12, 108, 204]) if (hills.groundAt(pose.x + t * cos, pose.z + t * sin) < LOOKOUT_HEIGHT - 0.5) return false;
  return true;
}

export interface World {
  layout: Layout;
  sim: Sim;
  landscape: Landscape;
  /** Town id → its station piece id. */
  stations: Map<number, number>;
  /** Depot id → its depot piece id. */
  depots: Map<number, number>;
  /** Piles, production and cargo; one economy depot per landscape depot and per town station (see `addSites`). */
  economy: Economy;
  /** Placed catalogue models (decorative). */
  props: PropStore;
  /** Old industries' sites (`Landscape.sites`) still standing: site id → its stub piece's id (fixed, like a depot's). */
  ruins: Map<number, number>;
}

/** The ruins' stub of track: a plain 216 mm straight (step 2's Restore swaps it for the industry's piece in place). */
export const RUIN_STUB: PieceTypeId = "straight-216";

/**
 * The pieces that are the map's own and can't be moved or taken up: stations, depots and ruins' stubs; and, with the
 * layout, found secrets' halts and the Bridge to the Far Shore (laid by the game: src/game/secrets.ts, far-bridge.ts).
 */
export function fixedPieces(w: Pick<World, "stations" | "depots" | "ruins"> & { layout?: Layout }): Set<number> {
  const out = new Set([...w.stations.values(), ...w.depots.values(), ...w.ruins.values()]);
  if (w.layout) for (const id of w.layout.pieceIds()) {
    const type = w.layout.getPiece(id)!.type;
    if (isSecretKit(type) || isFarBridge(type)) out.add(id);
  }
  return out;
}

/**
 * The starter map's own lumber yard and sawmill (its first two depots, made with its start): the player may pick them
 * up and put them down elsewhere, as an industry they placed. They stay the map's own (not counted as the player's,
 * never put back in the box: `world.depots` keeps them); other maps' depots, and the plots' bought later, stay put.
 */
export const STARTER_DEPOTS = 2;
export function movableMapDepot(land: Landscape, depotId: number): boolean {
  return !!land.starter && depotId >= 0 && depotId < STARTER_DEPOTS && !!land.depots[depotId];
}

/**
 * A movable map depot (`movableMapDepot`) picked up for the first time: its squares on the map (`FEAT_DEPOT`) are given
 * up, so it's moved by a placed industry's rules (its yard where its piece is, `placedYard`) from now on, and it's
 * marked `moved` (saved). False if it was freed already, or isn't movable. Not undone: put back, it stands as a placed
 * industry would.
 */
export function freeMapDepot(land: Landscape, depotId: number): boolean {
  const depot = land.depots[depotId];
  if (!depot || depot.moved || !movableMapDepot(land, depotId)) return false;
  depot.moved = true;
  const g = land.grid;
  const slots = new Set<number>();
  g.forEachCell((i) => {
    if (g.feature[i] !== FEAT_DEPOT || g.owner[i] !== depotId) return;
    g.feature[i] = FEAT_NONE;
    g.owner[i] = -1;
    slots.add(plotSlotOf(i));
  });
  for (const s of slots) g.touch(s);
  return true;
}

/** Is this piece a map depot that has left its squares (`freeMapDepot`): placed by the rules of the player's own? */
export function movedMapDepotPiece(w: Pick<World, "depots" | "landscape">, pieceId: number): boolean {
  for (const [depotId, id] of w.depots) if (id === pieceId) return !!w.landscape.depots[depotId]?.moved;
  return false;
}

/**
 * The map's depots' records follow their pieces (one moved by the player: `movableMapDepot`): its piece pose, and its
 * centre the same way along it. A save finds the piece where its record says; roads, markers and goals read them.
 * Cheap: a look at each map depot.
 */
export function syncMapDepots(w: Pick<World, "depots" | "landscape" | "layout">): void {
  for (const [depotId, pieceId] of w.depots) {
    const d = w.landscape.depots[depotId];
    const p = w.layout.getPiece(pieceId);
    if (!d?.moved || !p) continue;
    const was = d.piece;
    if (was.x === p.pose.x && was.z === p.pose.z && was.heading === p.pose.heading) continue;
    // (The centre's offset from the piece's origin, in the piece's own frame, turned to its new heading.)
    const dx = d.centre.x - was.x;
    const dz = d.centre.z - was.z;
    const turn = p.pose.heading - was.heading;
    const c = Math.cos(turn);
    const s = Math.sin(turn);
    d.centre = { x: p.pose.x + dx * c - dz * s, z: p.pose.z + dx * s + dz * c };
    d.piece = { x: p.pose.x, z: p.pose.z, heading: p.pose.heading };
  }
}

/** Where a town station's goods crane stops wagons: near its socket end, by the plank pile. */
export const STATION_CRANE_AT = 30;

/**
 * Put the fixed pieces (stations and depots) of some towns and depots on the layout, with their economy depots: the
 * landscape's depots first, then one goods depot per town station.
 */
function addSites(world: Omit<World, "landscape">, towns: Landscape["towns"], depots: Landscape["depots"], ruins: readonly MapSite[] = []): void {
  for (const town of towns) world.stations.set(town.id, world.layout.addPiece("station", town.station));
  for (const depot of depots) world.depots.set(depot.id, world.layout.addPiece(depotPieceType(depot.kind), depot.piece));
  for (const site of ruins) if (!site.cleared) world.ruins.set(site.id, world.layout.addPiece(RUIN_STUB, site.piece));
  for (const d of depots) world.economy.addDepot(d.kind, world.depots.get(d.id)!);
  for (const t of towns) {
    world.economy.addDepot("town", world.stations.get(t.id)!, t.id, STATION_CRANE_AT);
    world.economy.stationPieces.add(world.stations.get(t.id)!);
  }
}

export const STARTER_SEED = 7;

/**
 * A fresh map: generated landscape with a station piece in every town and no player track. Without `extras`, the map
 * as it was before its old industries' sites (`addStartSites`), with all the start's towns (`OLD_STARTER_TOWNS`): for
 * QA's recordings made on such maps. `map`: what the land's to be like (the new-game screen's choices): its hills
 * (`landscape/hills.ts`; a step alone says just those), its water (`landscape/water.ts`) and whether it has the sea.
 */
export function createWorld(seed: number, starter = false, extras = true, sites = true, map: Hilliness | MapChoice = {}): World {
  const { hills, water, coast } = mapChoice(map);
  // (Without extras, a map as older builds made it: its start had all its towns too, `OLD_STARTER_TOWNS`.)
  const landscape = extras && sites ? startLand(seed, starter, coast, hills, water) : generateLandscape(seed, { starter, hills, water, coast, ...(extras ? {} : { starterTowns: OLD_STARTER_TOWNS }) });
  // (Sandbox: no old industries' sites, on the start or on land added later.)
  if (!sites) {
    landscape.sites = [];
    landscape.siteless = true;
  }
  const layout = new Layout();
  const sim = new Sim(layout);
  const world: World = { layout, sim, landscape, stations: new Map(), depots: new Map(), economy: new Economy(layout, sim), props: new PropStore(), ruins: new Map() };
  addSites(world, landscape.towns, landscape.depots, landscape.sites);
  addTownProps(landscape, world.props);
  return world;
}

/** A new map's land: the start region, and its old industries' sites (`addStartSites`). */
export function startLand(seed: number, starter = false, coast = true, hills: Hilliness = DEFAULT_HILLS, water: Water = DEFAULT_WATER): Landscape {
  const land = generateLandscape(seed, { starter, coast, hills, water });
  addStartSites(land);
  // The map's secrets: where they'll go (saved with it), and the start's one if it has one.
  land.secretPlan = planSecrets(seed, land.coast ?? null);
  // (And the summit's peak, the game arc's first wonder: on land for sale beside the start, in view from the start.)
  const top = summitPlan(seed, land.coast ?? null, hills, water, land.secretPlan);
  if (top) land.secretPlan.push(top);
  land.secrets = [];
  addStartSecret(land, land.secretPlan, { keepOff: starterKeepOff(land) });
  return land;
}

/**
 * The map a new player sees: the starter landscape (two towns close together with a clear run between their
 * stations) and nothing else — joining them is the first thing to do.
 */
export function buildStarterWorld(sites = true, map: Hilliness | MapChoice = {}): World {
  return createWorld(STARTER_SEED, true, true, sites, map);
}

/** What a new map's land is to be like (the new-game screen's choices); each missing one, the new map's default. */
export interface MapChoice {
  hills?: Hilliness;
  water?: Water;
  /** The sea along one side (default), or none. */
  coast?: boolean;
}

function mapChoice(map: Hilliness | MapChoice): Required<MapChoice> {
  const m = typeof map === "string" ? { hills: map } : map;
  return { hills: m.hills ?? DEFAULT_HILLS, water: m.water ?? DEFAULT_WATER, coast: m.coast ?? true };
}

/** Set once a game has been started (the next game is on a fresh map, not the starter). */
export const GAMES_KEY = "woodrail.game.started";

/** Has a game been started on this device before (the next is on a fresh map, not the starter)? */
function gameStarted(): boolean {
  try {
    return localStorage.getItem(GAMES_KEY) !== null;
  } catch {
    // storage unavailable: every game is someone's first
    return false;
  }
}

/**
 * The seed a new map would have (the new-game screen shows it, and the player may change it): a Game's first is the
 * starter map's, `STARTER_SEED`; after that, and in Sandbox, a fresh one, so no two maps are alike.
 */
export function newMapSeed(game: boolean, random: () => number = Math.random): number {
  return game && !gameStarted() ? STARTER_SEED : Math.floor(random() * 1_000_000);
}

/**
 * A new Game-mode map: a starter-style map (two towns with a clear run between them, a forest yard and a sawmill near
 * them) from `seed` (the new-game screen's), else `newMapSeed`'s: the starter map for the first game, a fresh seed after.
 */
export function freshGameWorld(random: () => number = Math.random, map: Hilliness | MapChoice = {}, seed = newMapSeed(true, random)): World {
  try {
    localStorage.setItem(GAMES_KEY, "1");
  } catch {
    // storage unavailable: every game is someone's first
  }
  return createWorld(seed, true, true, true, map);
}

/**
 * May the far shore's plots be bought? Once the map has one of them (the Bridge to the Far Shore gives the first:
 * game/far-bridge.ts); on a Sandbox map, which has no wonders, always.
 */
export const farOpen = (land: Landscape): boolean => !!land.siteless || farPlots(land.coast ?? null).some((p) => land.grid.hasPlot(p.px, p.pz));

/** Plots that can be added to the world: those sharing an edge with land it has (not the open sea, nor a far shore not reached: `farOpen`). */
export function plotsForSale(land: Landscape): PlotCoord[] {
  const g = land.grid;
  const coast = land.coast ?? null;
  const far = farOpen(land);
  const out = new Map<number, PlotCoord>();
  for (const p of g.plots) {
    for (const [dx, dz] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const q = { px: p.px + dx, pz: p.pz + dz };
      if (!g.hasPlot(q.px, q.pz) && (!seaPlot(coast, q.px, q.pz) || (far && farPlot(coast, q.px, q.pz)))) out.set(plotKey(q.px, q.pz), q);
    }
  }
  return [...out.values()];
}

/** Is the far shore seen: is there land on the coast to see it from? */
export function farSeen(land: Landscape): boolean {
  const c = land.coast;
  if (!c) return false;
  return land.grid.plots.some((p) => (c.side === "n" || c.side === "s" ? p.pz : p.px) === c.plot || farPlot(c, p.px, p.pz));
}

/**
 * Plots shown around the world but not in it: every plot within one of the world's land (so any gap inside its
 * bounding box is filled too, and the scenery beyond starts on a rectangle); and with land on the coast, on out past the
 * far shore, so all of it is seen over the water (docs/superpowers/specs/2026-12-24-far-shore.md).
 */
export function plotsAround(land: Landscape): PlotCoord[] {
  const g = land.grid;
  let px0 = Math.min(...g.plots.map((p) => p.px)) - 1;
  let pz0 = Math.min(...g.plots.map((p) => p.pz)) - 1;
  let px1 = Math.max(...g.plots.map((p) => p.px)) + 1;
  let pz1 = Math.max(...g.plots.map((p) => p.pz)) + 1;
  for (const p of farSeen(land) ? farPlots(land.coast!) : []) {
    px0 = Math.min(px0, p.px);
    pz0 = Math.min(pz0, p.pz);
    px1 = Math.max(px1, p.px);
    pz1 = Math.max(pz1, p.pz);
  }
  const out: PlotCoord[] = [];
  for (let pz = pz0; pz <= pz1; pz++) for (let px = px0; px <= px1; px++) if (!g.hasPlot(px, pz)) out.push({ px, pz });
  return out;
}

/** Land for sale, generated once per world and kept until it's bought: the plot, and whether it has its extras yet. */
const forSale = new WeakMap<Landscape, Map<number, { part: Landscape; extras: boolean }>>();

/** A plot's land as `generatePlot` makes it, then with the map's extras (`addPlotExtras`): towns and old sites. */
export function plotLand(seed: number, px: number, pz: number, coast: Landscape["coast"], hills?: Hilliness, water?: Water): Landscape {
  const part = generatePlot(seed, px, pz, coast ?? null, hills, water);
  const plan = planSecrets(seed, coast ?? null);
  const top = summitPlan(seed, coast ?? null, hills, water, plan);
  if (top) plan.push(top);
  if (!summitPlot(plan, px, pz)) addPlotExtras(part, px, pz);
  // (Its secret, if the plan puts one here: as a first choice, as an alternate only if the plot before it had no room.)
  addPlotSecret(part, plan, px, pz, (p) => p.px !== px || p.pz !== pz ? (ringOf(p.px, p.pz) > 0 && !!plotLand(seed, p.px, p.pz, coast, hills, water).secrets?.some((s) => s.kind === p.kind)) : false);
  return part;
}

/** `summitPlan`'s answers for new maps (no `skip`), by seed, coast, hills and water: worked out once a map. */
const summits = new Map<string, SecretPlan | null>();

/**
 * Where a map's summit goes (`planSummit`): the first plot beside the start (else further out) whose land, made as it will
 * be for sale (without the map's extras: `summitPlot`), has room for the peak. A few plots' land made at most, about
 * 15 ms each on a desktop; kept by its inputs for a new map's (`skip` unset), as plots' scenery asks it often.
 */
export function summitPlan(seed: number, coast: Landscape["coast"], hills: Hilliness | undefined, water: Water | undefined, plan: readonly SecretPlan[], skip?: (px: number, pz: number) => boolean): SecretPlan | null {
  const key = skip ? null : `${seed}:${JSON.stringify(coast ?? null)}:${hills ?? ""}:${water ?? ""}`;
  if (key !== null && summits.has(key)) return summits.get(key)!;
  const top = planSummit(seed, coast ?? null, plan, (px, pz) => !!placeSecret(generatePlot(seed, px, pz, coast ?? null, hills, water), { px0: px, pz0: pz, w: 1, h: 1 }, "summit", { px, pz }), skip);
  if (key !== null) summits.set(key, top);
  return top;
}

/**
 * Where the summit's site stands (its middle), when it's on the map's land or on land for sale already made (the
 * land around, in view): the camera may look that far past the land's edge (`Game.fitBounds`). Null otherwise.
 */
export function summitPoint(land: Landscape): { x: number; z: number } | null {
  const site = (land.secrets ?? []).find((s) => s.kind === "summit");
  if (site) return frameToWorld(frameOf(site.piece), 0, 0);
  const plan = land.secretPlan?.find((p) => p.kind === "summit" && !p.alt);
  // (Only once its land for sale is made: the land around is made a slice at a time, `Game.prepareAround`.)
  if (!plan || !hasLandForSale(land, plan.px, plan.pz)) return null;
  const far = landForSale(land, plan.px, plan.pz).secrets?.find((s) => s.kind === "summit");
  return far ? frameToWorld(frameOf(far.piece), 0, 0) : null;
}

/** Is this plot the summit's first choice (the game arc's peak, `planSummit`)? Its land gets none of the extras. */
export const summitPlot = (plan: readonly SecretPlan[], px: number, pz: number): boolean => plan.some((p) => p.kind === "summit" && !p.alt && p.px === px && p.pz === pz);

/** The land a plot would bring (generated on first ask, then kept). */
export function landForSale(land: Landscape, px: number, pz: number): Landscape {
  while (prepareLandForSale(land, px, pz));
  return forSale.get(land)!.get(plotKey(px, pz))!.part;
}

/**
 * Make a plot's land for sale a step at a time (for doing between frames): the plot, then its extras. True while
 * there's more to do.
 */
export function prepareLandForSale(land: Landscape, px: number, pz: number): boolean {
  let cache = forSale.get(land);
  if (!cache) forSale.set(land, (cache = new Map()));
  const key = plotKey(px, pz);
  const have = cache.get(key);
  if (!have) {
    cache.set(key, { part: generatePlot(land.seed, px, pz, land.coast ?? null, hillsOfLand(land), waterOfLand(land)), extras: false });
    return true;
  }
  if (!have.extras) {
    // (The summit's plot has none of the map's extras, its extra towns and old industries, so the peak has room.)
    if (!land.secretPlan || !summitPlot(land.secretPlan, px, pz)) addPlotExtras(have.part, px, pz, !land.siteless);
    // (Its secret, if the map's plan puts one here: `planSecrets`.)
    if (land.secretPlan) addPlotSecret(have.part, land.secretPlan, px, pz, (p) => secretPlaced(land, p));
    have.extras = true;
  }
  return false;
}

/**
 * Did a plot the secrets' plan names get its secret (`SecretPlan`): on land the map has, by the secrets placed there;
 * on land for sale, by its land as made (made now if it isn't yet). For an alternate's turn (`addPlotSecret`).
 */
function secretPlaced(land: Landscape, p: SecretPlan): boolean {
  const start = ringOf(p.px, p.pz) === 0;
  if (start || land.grid.hasPlot(p.px, p.pz)) return (land.secrets ?? []).some((s) => s.kind === p.kind && (start ? ringOf(s.plot.px, s.plot.pz) === 0 : s.plot.px === p.px && s.plot.pz === p.pz));
  return (landForSale(land, p.px, p.pz).secrets ?? []).some((s) => s.kind === p.kind);
}

/**
 * What a map's land for sale is made from (`prepareLandForSale`): its seed, coast, hills and water, whether it's
 * siteless, its secrets' plan, the plots it has and the secrets placed on them. Two landscapes with the same key make
 * the same land for sale (as the same map loaded again does).
 */
export function landForSaleKey(land: Landscape): string {
  const plots = land.grid.plots.map((p) => `${p.px},${p.pz}`).sort();
  const secrets = (land.secrets ?? []).map((s) => `${s.kind}@${s.plot.px},${s.plot.pz}`).sort();
  return JSON.stringify([land.seed, land.coast ?? null, hillsOfLand(land), waterOfLand(land), !!land.siteless, land.secretPlan ?? null, plots, secrets]);
}

/**
 * The same map set again (a load of what's shown, `landForSaleKey` the same): the land for sale already made for
 * `from` is kept for `to` too, not made again. True if it was.
 */
export function keepLandForSale(from: Landscape, to: Landscape): boolean {
  const made = forSale.get(from);
  if (!made || from === to || forSale.has(to) || landForSaleKey(from) !== landForSaleKey(to)) return false;
  forSale.set(to, made);
  return true;
}

/** Has this plot's land been made already, extras and all (see `landForSale`)? */
export function hasLandForSale(land: Landscape, px: number, pz: number): boolean {
  return forSale.get(land)?.get(plotKey(px, pz))?.extras ?? false;
}

/**
 * Buy a plot: its land joins the world, with station and depot pieces on its towns and depots. Returns the new plot's
 * slot and its towns' and depots' ids, or null if the plot can't be bought (already owned, or not beside the world's
 * land). `given`: not bought but the far shore's first plot, which comes with its bridge.
 */
export function unlockPlot(world: World, px: number, pz: number, given = false): { slots: number[]; towns: number[]; depots: number[]; sites: number[] } | null {
  const land = world.landscape;
  if (land.grid.hasPlot(px, pz) || (!given && !plotsForSale(land).some((p) => p.px === px && p.pz === pz))) return null;
  const part = landForSale(land, px, pz);
  forSale.get(land)!.delete(plotKey(px, pz));
  const townBase = land.towns.length;
  const depotBase = land.depots.length;
  land.sites ??= [];
  const siteBase = land.sites.length;
  const slots = adoptRegion(land, part);
  const towns = land.towns.slice(townBase);
  const depots = land.depots.slice(depotBase);
  const sites = land.sites.slice(siteBase);
  addSites(world, towns, depots, sites);
  addTownProps(land, world.props);
  return { slots, towns: towns.map((t) => t.id), depots: depots.map((d) => d.id), sites: sites.map((s) => s.id) };
}

/**
 * Clear an old industry's ruin away (its card's "Clear the ruin"): its stub taken up, its yard open ground again. Its
 * fields stay (they're any farm's). Returns the plot slots changed, or why it can't be cleared now.
 */
export function clearRuin(world: World, siteId: number): { slots: number[] } | { why: string } {
  const site = world.landscape.sites?.[siteId];
  if (!site || site.cleared) return { why: tr("It's gone already") };
  const stub = world.ruins.get(siteId);
  if (stub !== undefined && world.sim.pieceOccupied(stub)) return { why: tr("A train is on its track") };
  if (stub !== undefined) world.layout.removePiece(stub);
  world.ruins.delete(siteId);
  site.cleared = true;
  const g = world.landscape.grid;
  const slots = new Set<number>();
  g.forEachCell((i) => {
    if (g.feature[i] !== FEAT_RUIN || g.owner[i] !== siteId) return;
    g.feature[i] = FEAT_NONE;
    g.owner[i] = -1;
    slots.add(plotSlotOf(i));
  });
  for (const s of slots) g.touch(s);
  return { slots: [...slots] };
}

/**
 * The squares the player has something on, or near (a square round it): track, an industry's or a kit's yard (either
 * side of its piece), a placed model (not the map's own: its stations, depots and towns' houses). An older save's new
 * sites and towns keep off them (`addSitesToOldSave`).
 */
function playerSquares(world: World): Set<number> {
  const g = world.landscape.grid;
  const out = new Set<number>();
  const mark = (x: number, z: number, pad: number) => {
    const col = g.colAt(x);
    const row = g.rowAt(z);
    for (let dr = -pad; dr <= pad; dr++) for (let dc = -pad; dc <= pad; dc++) {
      const i = g.index(col + dc, row + dr);
      if (i !== -1) out.add(i);
    }
  };
  const buckets = new Map<number, number[]>();
  // (The map's own pieces, stations and depots, were there when the extras were made: they kept clear of them.)
  const own = fixedPieces(world);
  for (const id of world.layout.pieceIds()) {
    if (own.has(id)) continue;
    const p = world.layout.getPiece(id)!;
    addTrackPoints(buckets, p.type, p.flipped, p.pose);
    // A yard (an industry's, a kit's) reaches about 150 mm out from its track, on one side or the other.
    if (INDUSTRY_ROLE[p.type] || kitOf(p.type)) {
      const c = Math.cos(p.pose.heading);
      const s = Math.sin(p.pose.heading);
      for (let t = -36; t <= 252; t += 36) for (let l = -150; l <= 150; l += 36) mark(p.pose.x + c * t - s * l, p.pose.z + s * t + c * l, 0);
    }
  }
  for (const list of buckets.values()) for (let k = 0; k < list.length; k += 2) mark(list[k], list[k + 1], 1);
  // (A town's houses are the map's: one moved changed its squares, which the extras check anyway.)
  for (const p of world.props.all()) if (p.building === undefined) mark(p.x, p.z, 1);
  return out;
}

/**
 * An older save's land gains the map's sites and extra towns (saved before there were any: `Landscape.sites` missing),
 * on the plots it owns, as a new map would have them there: each plot's land made again from the seed as it was
 * generated (`generatePlot`, or the start's `generateLandscape`) and its extras added (`addPlotExtras`,
 * `addStartSites`), then each extra copied in only where it fits as it stands. An extra is skipped if any of its
 * squares (those it stands on, keeps clear or changes) isn't exactly as generated (height, surface, feature, road:
 * so not where the land was edited, a town grew or a house moved, a field was planted, a lane laid) or has anything of
 * the player's on it or beside it (`playerSquares`: track, an industry's or a kit's yard, a placed model). Kept from
 * then on (saved with the land). Returns what was added and skipped.
 */
export function addSitesToOldSave(world: World): { towns: number; sites: number; skipped: number } {
  const land = world.landscape;
  land.sites ??= [];
  const used = playerSquares(world);
  const result = { towns: 0, sites: 0, skipped: 0 };
  const g = land.grid;
  const starts = g.plots.filter((p) => p.px >= START_REGION.px0 && p.px < START_REGION.px0 + START_REGION.w && p.pz >= START_REGION.pz0 && p.pz < START_REGION.pz0 + START_REGION.h);
  if (starts.length > 0) {
    // (Made as it was then: such a save's start has all its towns, `OLD_STARTER_TOWNS`.)
    const part = generateLandscape(land.seed, { starter: land.starter, coast: !!land.coast, starterTowns: OLD_STARTER_TOWNS, hills: hillsOfLand(land), water: waterOfLand(land) });
    patch(part, addStartSites(part));
  }
  for (const p of g.plots) {
    if (starts.includes(p)) continue;
    const part = generatePlot(land.seed, p.px, p.pz, land.coast ?? null, hillsOfLand(land), waterOfLand(land));
    patch(part, addPlotExtras(part, p.px, p.pz));
  }
  addTownProps(land, world.props);
  return result;

  function patch(part: Landscape, extras: readonly Extra[]): void {
    const pg = part.grid;
    const to = (i: number) => g.index(pg.colOf(i), pg.rowOf(i));
    for (const extra of extras) {
      const fits = [...extra.before].every(([i, was]) => {
        const j = to(i);
        return j !== -1 && !used.has(j) && g.height[j] === was[0] && g.surface[j] === was[1] && g.feature[j] === was[2] && g.road[j] === was[3];
      });
      if (!fits) {
        result.skipped++;
        continue;
      }
      // Ids: the part's town, buildings, fields and site get the world's next ones.
      const townIds = new Map<number, number>();
      const buildingIds = new Map<number, number>();
      const fieldIds = new Map<number, number>();
      const siteIds = new Map<number, number>();
      if (extra.kind === "town") {
        const t = part.towns[extra.id];
        const id = land.towns.length;
        townIds.set(t.id, id);
        for (const b of t.buildings) buildingIds.set(b.id, land.nextBuildingId++);
        const town: Town = {
          ...t,
          id,
          name: freeName(new Set(land.towns.map((x) => x.name)), t.name, id),
          centre: { ...t.centre },
          station: { ...t.station },
          cells: t.cells.map(to),
          buildings: t.buildings.map((b) => ({ ...b, id: buildingIds.get(b.id)!, cells: b.cells.map(to) })),
        };
        land.towns.push(town);
        addSites(world, [town], []);
        result.towns++;
      } else {
        const site = part.sites![extra.id];
        for (const f of site.fields) {
          const field = part.fields[f];
          fieldIds.set(f, land.fields.length);
          land.fields.push({ ...field, id: land.fields.length, cells: field.cells.map(to) });
        }
        const copy: MapSite = { ...site, id: land.sites!.length, centre: { ...site.centre }, piece: { ...site.piece }, plot: { ...site.plot }, fields: site.fields.map((f) => fieldIds.get(f)!) };
        siteIds.set(site.id, copy.id);
        land.sites!.push(copy);
        addSites(world, [], [], [copy]);
        result.sites++;
      }
      const corridors = new Set(part.corridors);
      const have = new Set(land.corridors);
      const slots = new Set<number>();
      for (const i of extra.changed) {
        const j = to(i);
        g.height[j] = pg.height[i];
        g.surface[j] = pg.surface[i];
        g.feature[j] = pg.feature[i];
        g.road[j] = pg.road[i];
        const f = pg.feature[i];
        const o = pg.owner[i];
        const ids = f === FEAT_STATION ? townIds : f === FEAT_BUILDING ? buildingIds : f === FEAT_FIELD ? fieldIds : f === FEAT_RUIN ? siteIds : null;
        g.owner[j] = ids ? (ids.get(o) ?? -1) : -1;
        slots.add(plotSlotOf(j));
      }
      for (const i of extra.before.keys()) if (corridors.has(i) && !have.has(to(i))) land.corridors.push(to(i));
      for (const s of slots) g.touch(s);
    }
  }
}
