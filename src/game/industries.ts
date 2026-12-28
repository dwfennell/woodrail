import { msg, type Msg, say, tr } from "../i18n";
import { landingWhy } from "./boats";
import { slipWhy } from "./ferry";
import { boatyardWhy, shipyardWhy } from "./yards";
import type { DepotRole, DepotState } from "../economy";
import { CELL, FEAT_FIELD, FEAT_TREE, farPlot, isWater, PLOT_CELLS, type Landscape } from "../landscape";
import { harbourWhy } from "./harbours";
import type { PieceTypeId, Pose } from "../track";
import { PROP_TABS } from "../catalogue/shelves";
import type { PropStore } from "../props/store";
import { INDUSTRY_ROLE, schoolTown, type World } from "./world";
import { isTownLot, SCHOOL_REACH } from "./town-lots";

/** Does a town have a school on the map already, other than the piece `ignore` (one being moved)? */
export function schoolOf(world: World, townId: number, ignore: (pieceId: number) => boolean = () => false): boolean {
  for (const d of world.economy.allDepots()) if (d.role === "school" && d.townId === townId && !ignore(d.pieceId)) return true;
  return false;
}

/**
 * What an industry must stand near, as data: which squares count, how far from its yard they may be, and how many it
 * needs to work at its recipe's speed. A new resource-bound industry is a row here.
 */
export interface SiteRule {
  /** What counts, for messages ("trees", "farm fields"). */
  readonly what: Msg;
  /** Does square `i` count? */
  readonly counts: (land: Landscape, i: number) => boolean;
  /** Squares whose centre is within this distance (mm) of the yard's middle count. */
  readonly reach: number;
  /** This many works at the recipe's speed; half as many is the least it can be placed with (unless `least` says). */
  readonly need: number;
  /** The least it can be placed with, if not half its need. */
  readonly least?: number;
  /** Measured from this far across the yard (depot coordinate l; the yard's middle, 72, if not given). */
  readonly l?: number;
  /**
   * Squares a whole one of what it counts covers, when the player sees those, not squares: a farm field is a 2 × 2
   * paddock. Its words then count fields (`amountText`): QA, "it needs four but I only have those two", read off
   * "Needs farm fields nearby: 2 of 4", which counted squares, beside two whole fields.
   */
  readonly per?: number;
  /** Squares with a tree planted from Nature › Trees count too (a prop, not the map's own tree: `plantedCells`). */
  readonly planted?: boolean;
}

/** Nature › Trees' props that a harvester can fell (all but the cactus). */
export const PLANTED_TREES: ReadonlySet<string> = new Set(
  PROP_TABS.flatMap((t) => t.shelves)
    .filter((sh) => sh.label === "Trees")
    .flatMap((sh) => sh.assets)
    .filter((a) => a !== "scene-cactus"),
);

const plantedOf = new WeakMap<PropStore, { key: string; cells: ReadonlySet<number> }>();
/**
 * The squares with a planted tree on them (Sandbox's Nature › Trees: props, which the map's trees, `FEAT_TREE`, are
 * not), for a harvester's count (QA 2026-11-04: trees planted beside one didn't count). Kept per store until a prop or
 * the land changes.
 */
export function plantedCells(land: Landscape, props: PropStore): ReadonlySet<number> {
  const key = `${props.version}#${land.grid.revision}`;
  const known = plantedOf.get(props);
  if (known?.key === key) return known.cells;
  const cells = new Set<number>();
  for (const p of props.all()) {
    if (!PLANTED_TREES.has(p.asset)) continue;
    const i = land.grid.cellAtWorld(p.x, p.z);
    if (i !== -1) cells.add(i);
  }
  plantedOf.set(props, { key, cells });
  return cells;
}

/**
 * How much of its resource `squares` is, as the player counts it: squares for most ("12"), whole fields for a farm, to
 * the half ("1½" of 6 squares; "½" of 2 or 3).
 */
export function amountText(rule: SiteRule, squares: number): string {
  if (!rule.per) return String(squares);
  const halves = Math.floor((squares * 2) / rule.per);
  const whole = Math.floor(halves / 2);
  const half = halves % 2 === 1 ? "½" : "";
  return whole === 0 && half ? half : `${whole}${half}`;
}

/** The least of its resource an industry can be placed with: half its need, or its rule's own `least`. */
export const leastOf = (rule: SiteRule): number => rule.least ?? Math.ceil(rule.need / 2);

export const SITE_RULES: Partial<Record<DepotRole, SiteRule>> = {
  forest: { what: msg("trees"), counts: (land, i) => land.grid.feature[i] === FEAT_TREE, reach: 250, need: 10, planted: true },
  farm: { what: msg("farm fields"), counts: (land, i) => land.grid.feature[i] === FEAT_FIELD, reach: 250, need: 8, per: 4 },
  // Stone is cut from the hills: raised squares nearby.
  quarry: { what: msg("hillside"), counts: (land, i) => land.grid.height[i] > 0, reach: 250, need: 12 },
  // Coal and ore are dug out of the hills too.
  mine: { what: msg("hillside"), counts: (land, i) => land.grid.height[i] > 0, reach: 250, need: 12 },
  // A harbour's quay is on the water, past the yard's far side. Of the 9 squares in reach of the quay (track on the
  // squares' grid), 3 are the yard's own row, which stands on land: 6 is all the water a harbour can have, square on to
  // a straight shore (off the grid, 7 at most), 5 on a bend of the coast. It wanted 8, which none ever had: every
  // harbour, old or new, showed 0.75 at best (QA: "Water nearby: 5 of 8"); an old harbour now has 5 of 5. (A harbour
  // has no recipe of its own, so its rate is only what its card says. The least it's placed with stays 4.)
  harbour: { what: msg("water"), counts: (land, i) => isWater(land.grid.surface[i]), reach: 110, need: 5, least: 4, l: 150 },
  // A water pump draws from a river or lake just past its yard's far side (as a harbour's quay, a little less of it).
  // One square of water within 150 mm is enough to stand by (QA 2026-11-05: the generator's rivers are a square wide
  // and wind; with two squares within 110 it fitted only 13% of the places by the water it could stand, and none was
  // found by hand near the start). It pumps at its count of 4, so a trickle pumps slowly.
  waterpump: { what: msg("water"), counts: (land, i) => isWater(land.grid.surface[i]), reach: 150, need: 4, least: 1, l: 150 },
  // Cocoa grows only on the far shore's warm ground (spec 2026-12-24-far-shore.md): any dry land there.
  cocoagrove: { what: msg("warm ground"), counts: (land, i) => !isWater(land.grid.surface[i]) && onFarShore(land, i), reach: 250, need: 12 },
  // A school stands beside a town: one of its lots near the yard (see `schoolTown`, which also says which town).
  school: { what: msg("a town"), counts: isTownLot, reach: SCHOOL_REACH, need: 1 },
};

/** Is square `i` on the far shore (landscape/coast.ts)? */
function onFarShore(land: Landscape, i: number): boolean {
  const at = land.grid.plots[Math.floor(i / PLOT_CELLS)];
  return farPlot(land.coast ?? null, at.px, at.pz);
}

/** A cocoa orchard put anywhere but the far shore. */
export const COCOA_FAR_ONLY = msg("Cocoa grows only on the far shore");

/** A farm yard placed with no field square in its reach. */
export const FARM_NO_FIELD = msg("Needs a farm field nearby");
/** ...with part of one in reach, not enough. */
export const FARM_FIELD_FAR = msg("Move it closer to a farm field");

/** Not beside any town's lots. */
export const SCHOOL_TOO_FAR = msg("Needs to be beside a town");

/** The fastest an industry works, however much is around it (against its recipe). */
const MAX_RATE = 1.5;

/** The middle of a depot's yard (depot coordinates t 108, l 72: see `DEPOT_LAYOUT`) for a piece at `pose`. */
export function yardMiddle(pose: Pose, l = 72): { x: number; z: number } {
  const c = Math.cos(pose.heading);
  const s = Math.sin(pose.heading);
  return { x: pose.x + c * 108 - s * l, z: pose.z + s * 108 + c * l };
}

/** How many of its resource an industry of `role` at `pose` has around it, and how many it needs; null if it needs none. */
export function resourceAt(land: Landscape, role: DepotRole, pose: Pose, planted?: ReadonlySet<number>): { count: number; need: number; rule: SiteRule } | null {
  const rule = SITE_RULES[role];
  if (!rule) return null;
  const g = land.grid;
  const m = yardMiddle(pose, rule.l);
  const r = Math.ceil(rule.reach / CELL);
  const col = g.colAt(m.x);
  const row = g.rowAt(m.z);
  let count = 0;
  for (let dr = -r; dr <= r; dr++) {
    for (let dc = -r; dc <= r; dc++) {
      const i = g.index(col + dc, row + dr);
      if (i === -1 || Math.hypot(g.centreX(col + dc) - m.x, g.centreZ(row + dr) - m.z) > rule.reach) continue;
      if (rule.counts(land, i) || (rule.planted && planted?.has(i))) count++;
    }
  }
  return { count, need: rule.need, rule };
}

/** How fast it works with `count` of the `need` it wants (0 to 1.5 times its recipe). */
export function rateFor(count: number, need: number): number {
  return Math.min(MAX_RATE, count / need);
}

/**
 * Why a piece can't stand here for want of its resource ("Needs trees nearby: 3 of 5"), or null. A school must be
 * beside a town, and one a town: `hasSchool` says whether a town has one already (not counting the one being moved).
 */
export function siteWhy(land: Landscape, type: PieceTypeId, pose: Pose, hasSchool: (townId: number) => boolean = () => false, planted?: ReadonlySet<number>): string | null {
  // Water transport's kits: a landing's jetty over the water, a ferry slip's end at the sea.
  if (type === "kit-landing") return landingWhy(land, pose);
  if (type === "kit-ferry-slip") return slipWhy(land, pose);
  if (type === "kit-boatyard") return boatyardWhy(land, pose);
  if (type === "kit-shipyard") return shipyardWhy(land, pose);
  const role = INDUSTRY_ROLE[type];
  if (role === "school") {
    const at = schoolTown(land, pose);
    if (!at) return say(SCHOOL_TOO_FAR);
    return hasSchool(at.town.id) ? tr("{town} has a school", { town: at.town.name }) : null;
  }
  const r = role && resourceAt(land, role, pose, planted);
  if (!r) return null;
  const least = leastOf(r.rule);
  if (r.count < least) {
    // (A farm's in fields: "Needs farm fields nearby: ½ of 1" is no help beside a whole one just out of reach.)
    if (r.rule.per) return say(r.count === 0 ? FARM_NO_FIELD : FARM_FIELD_FAR);
    // (A harbour's quay and a water pump draw from just past the yard's far side: which way it faces matters. QA
    // 2026-11-05: "Needs water nearby: 0 of 2" a square from a river, the yard facing away from it.)
    if (role === "cocoagrove") return say(COCOA_FAR_ONLY);
    if (role === "harbour" || role === "waterpump") return tr("Needs water past its yard: {n} of {least}. Turn it to face the water", { n: r.count, least });
    return tr("Needs {what} nearby: {n} of {least}", { what: say(r.rule.what), n: r.count, least });
  }
  // A harbour's boats must be able to get to it.
  return role === "harbour" ? harbourWhy(land, pose) : null;
}

/**
 * Set every placed industry's rate from what is around it now (the map's own depots keep their recipe's speed), times
 * `boost` for its kind (upgrades). Cheap:
 * a few hundred squares per industry; call when industries or the land change. Returns true if any rate changed.
 */
export function updateRates(world: World, boost: (role: DepotRole, d: DepotState) => number = () => 1): boolean {
  const own = new Set(world.depots.values());
  const planted = plantedCells(world.landscape, world.props);
  let changed = false;
  for (const d of world.economy.allDepots()) {
    const piece = world.layout.getPiece(d.pieceId);
    if (!piece) continue;
    // Upgrades (Game mode's Harvesters II and the like) speed up every industry of their kind, the map's own too.
    // (A school makes nothing: its town is a place to stand, not a speed.)
    const r = own.has(d.pieceId) || d.role === "school" ? null : resourceAt(world.landscape, d.role, piece.pose, planted);
    const rate = (r ? rateFor(r.count, r.need) : 1) * boost(d.role, d);
    if (rate !== d.rate) {
      d.rate = rate;
      changed = true;
    }
  }
  return changed;
}
