import { listed } from "../lib/words";
import { tr } from "../i18n";
import { CARGO, CARGO_KINDS, capAt, RECIPES, type CargoKind, type DepotState, type Economy } from "../economy";
import { CELL, isWater, shoreDistance, SURF_SEA, type Landscape } from "../landscape";
import type { Layout, Pose } from "../track";
import { berthFor, BOAT_HULL, SHIP_HULL, type Berth, type Hull } from "./berth";
import type { Bag } from "../economy/goods";
import type { Progress } from "./progress";
import { portPays } from "./specialty";
import { EARLY_FLOUR_PRICE, EARLY_PLANK_PRICE, PRICES } from "./towns";
import type { World } from "./world";
import { addTo, describe as describeGoods, total } from "../economy/goods";

/**
 * Harbours (Game mode, Phase D): a depot by the water whose quay boats call at by themselves. A boat comes in from the
 * edge of the land (up a river, or in from the sea) every few minutes, takes what's on the quay (so many loads a
 * visit) and pays for it, at half what a town pays, then sails away again. Nothing is steered: a boat follows the
 * water's own squares.
 */

/** Loads a boat takes a visit. */
export const BOAT_LOADS = 6;
/**
 * Fish a boat lands at a harbour each visit once Fishing boats is learned (tech tree 3): free, for trains to take to
 * towns (a staple: they buy it at half price, `payFor`). Only while the quay has room for them.
 */
export const FISH_CATCH = 3;
/**
 * Sacks of cocoa a boat lands each visit once Chocolate factory is learned (the goods chains, 2026-11-04): cocoa comes
 * from abroad, for a chocolate factory (towns don't buy it as it is). Landed as fish are, while the quay has room.
 */
export const COCOA_LANDED = 3;
/** What a boat lands each visit: "It lands 3 fish and 3 sacks of cocoa." (nothing: ""). */
function landsText(fishing: boolean, cocoa: boolean): string {
  const what = [...(fishing ? [tr("{n} fish", { n: FISH_CATCH })] : []), ...(cocoa ? [tr("{n} sacks of cocoa", { n: COCOA_LANDED })] : [])];
  return listed(what);
}

/** Seconds between one boat leaving and the next arriving. */
export const BOAT_EVERY = 150;
/** Loads a cargo ship takes a visit (once Cargo ships is learned: it calls instead of the rowing boat). */
export const SHIP_LOADS = 24;
/**
 * A lighthouse this near a harbour (mm, from the harbour's quay to the lighthouse) brings its boats twice as often
 * (Lighthouse, water spec §5): about five squares.
 */
export const LIGHTHOUSE_REACH = 380;
/** The lighthouse's model (a prop the player places, Game mode's Lighthouse). */
export const LIGHTHOUSE_ASSET = "bldg-lighthouse";
/** Seconds a boat takes to sail in (or out). */
export const BOAT_SAIL = 12;
/** Seconds a boat stays at the quay. */
export const BOAT_DOCKED = 30;
/** What a dock shed costs to build (Game mode, once Dock sheds is learned). */
export const SHED_PRICE = 30;
/** The first boat to a new harbour comes this soon. */
const FIRST_BOAT = 40;
/**
 * A cargo ship just launched at a shipyard calls this soon (seconds) at each harbour whose next boat is further off:
 * the player sees what it's for while the launch is fresh, not a full `BOAT_EVERY` later.
 */
export const SHIP_SOON = 30;
/** A launched cargo ship's speed on its way from the shipyard to its first harbour (mm a second), and the most it takes. */
const SHIP_SPEED = 110;
const SHIP_TRIP_MAX = 45;
/** How far out from a berth's approach (mm, across the quay) a launched ship comes in from: clear of tugs moored along the quay. */
const SHIP_OFFING = 200;

/** Is there water at a point? */
function wetAt(land: Landscape, p: { x: number; z: number }): boolean {
  const i = land.grid.cellAtWorld(p.x, p.z);
  return i !== -1 && isWater(land.grid.surface[i]);
}

/** Where a boat ties up: just past the yard's far side (depot coordinates t, l), on the water. */
export const QUAY = { t: 108, l: 138 };

/** A point in depot coordinates (t along the track, l across it) for a piece at `pose`. */
export function depotPoint(pose: Pose, t: number, l: number): { x: number; z: number } {
  const c = Math.cos(pose.heading);
  const s = Math.sin(pose.heading);
  return { x: pose.x + c * t - s * l, z: pose.z + s * t + c * l };
}

const DIRS = [
  [1, 0],
  [-1, 0],
  [0, 1],
  [0, -1],
] as const;

/**
 * The way a boat comes to a harbour at `pose`: world points from where it appears (past the edge of the land, or out
 * at sea) to the quay, or null if the water by the quay doesn't lead off the land or out to sea. Squares of water
 * only, the shortest way. `seaOnly`: only out to sea, not off the edge of the land (a way buying more land can't cut).
 */
export function waterWay(land: Landscape, pose: Pose, seaOnly = false): { x: number; z: number }[] | null {
  return wayFrom(land, depotPoint(pose, QUAY.t, QUAY.l), seaOnly);
}

/**
 * The way from beyond (past the edge of the land, or out at sea) over the water to the point `q` (on the water, or by
 * it): `waterWay`'s, for any point (a shipyard's launched ship sails it backwards, out to sea). Null if none.
 */
export function wayFrom(land: Landscape, q: { x: number; z: number }, seaOnly = false): { x: number; z: number }[] | null {
  const pts = seaPath(land, q, seaOnly);
  return pts ? smooth([...pts, q]) : null;
}

/**
 * The squares of water from out at sea (or past the land's edge) to those beside `to`: world points, the far start
 * first, `to` itself not among them; null if that water doesn't lead out.
 */
function seaPath(land: Landscape, to: { x: number; z: number }, seaOnly = false): { x: number; z: number }[] | null {
  const g = land.grid;
  // Start from the water squares beside the point.
  const starts: number[] = [];
  const col = g.colAt(to.x);
  const row = g.rowAt(to.z);
  for (let dr = -1; dr <= 1; dr++) {
    for (let dc = -1; dc <= 1; dc++) {
      const i = g.index(col + dc, row + dr);
      if (i !== -1 && isWater(g.surface[i])) starts.push(i);
    }
  }
  if (starts.length === 0) return null;
  const from = new Int32Array(g.cellCount).fill(-2);
  const queue: number[] = [];
  for (const i of starts) {
    from[i] = -1;
    queue.push(i);
  }
  /** Open sea (well out from the shore), or water at the edge of the land: a boat's way in. */
  const out = (i: number): { dc: number; dr: number } | null => {
    const c = g.colOf(i);
    const r = g.rowOf(i);
    if (g.surface[i] === SURF_SEA && shoreDistance(land.coast ?? null, c, r) <= -3) return { dc: 0, dr: 0 };
    if (!seaOnly) for (const [dc, dr] of DIRS) if (g.index(c + dc, r + dr) === -1) return { dc, dr };
    return null;
  };
  for (let k = 0; k < queue.length; k++) {
    const i = queue[k];
    const exit = out(i);
    if (exit) {
      const cells: number[] = [];
      for (let j = i; j !== -1; j = from[j]) cells.push(j);
      const pts = cells.map((j) => ({ x: g.centreX(g.colOf(j)), z: g.centreZ(g.rowOf(j)) }));
      // In from beyond: past the edge of the land, or further out to sea.
      const away = exit.dc !== 0 || exit.dr !== 0 ? exit : seaward(land, g.colOf(i), g.rowOf(i));
      pts.unshift({ x: pts[0].x + away.dc * CELL * 6, z: pts[0].z + away.dr * CELL * 6 });
      return pts;
    }
    const c = g.colOf(i);
    const r = g.rowOf(i);
    for (const [dc, dr] of DIRS) {
      const j = g.index(c + dc, r + dr);
      if (j === -1 || from[j] !== -2 || !isWater(g.surface[j])) continue;
      from[j] = i;
      queue.push(j);
    }
  }
  return null;
}

/**
 * The way over water from `from` to `to` (both on the water, or by it): world points, the shortest by squares of
 * water, corners rounded; null if no water joins them. (A cargo ship launched at a shipyard sails it to the harbour
 * it first calls at.)
 */
export function waterBetween(land: Landscape, from: { x: number; z: number }, to: { x: number; z: number }): { x: number; z: number }[] | null {
  const g = land.grid;
  const near = (p: { x: number; z: number }): number[] => {
    const out: number[] = [];
    const col = g.colAt(p.x);
    const row = g.rowAt(p.z);
    for (let dr = -1; dr <= 1; dr++)
      for (let dc = -1; dc <= 1; dc++) {
        const i = g.index(col + dc, row + dr);
        if (i !== -1 && isWater(g.surface[i])) out.push(i);
      }
    return out;
  };
  const starts = near(from);
  const ends = new Set(near(to));
  if (starts.length === 0 || ends.size === 0) return null;
  const prev = new Int32Array(g.cellCount).fill(-2);
  const queue: number[] = [];
  for (const i of starts) {
    prev[i] = -1;
    queue.push(i);
  }
  for (let k = 0; k < queue.length; k++) {
    const i = queue[k];
    if (ends.has(i)) {
      const cells: number[] = [];
      for (let j = i; j !== -1; j = prev[j]) cells.push(j);
      cells.reverse();
      return smooth([from, ...cells.map((j) => ({ x: g.centreX(g.colOf(j)), z: g.centreZ(g.rowOf(j)) })), to]);
    }
    const c = g.colOf(i);
    const r = g.rowOf(i);
    for (const [dc, dr] of DIRS) {
      const j = g.index(c + dc, r + dr);
      if (j === -1 || prev[j] !== -2 || !isWater(g.surface[j])) continue;
      prev[j] = i;
      queue.push(j);
    }
  }
  return null;
}

/**
 * A harbour boat's ways: in from the sea to its berth alongside the quay (`berthFor`: the last stretch along the quay,
 * so it ties up parallel to it), and out again (on ahead where there's room, else backing out the way it came; in the
 * order it sails); null if the water by the quay doesn't lead out. With no berth that fits its hull, the old way in to
 * the quay's point, and out the same way.
 */
export function harbourWays(land: Landscape, layout: Layout | null, pose: Pose, hull: Hull): { in: { x: number; z: number }[]; out: { x: number; z: number }[]; berth: Berth | null } | null {
  const b = berthFor(land, layout, pose, hull);
  if (!b) {
    const way = waterWay(land, pose);
    return way ? { in: way, out: [...way].reverse(), berth: null } : null;
  }
  const inPath = seaPath(land, b.approach);
  if (!inPath) return null;
  const way = [...smooth([...inPath, b.approach]), { x: b.x, z: b.z }];
  if (!b.depart) return { in: way, out: [...way].reverse(), berth: b };
  const outPath = seaPath(land, b.depart);
  if (!outPath) return { in: way, out: [...way].reverse(), berth: b };
  return { in: way, out: [{ x: b.x, z: b.z }, ...smooth([b.depart, ...outPath.reverse()])], berth: b };
}

/**
 * Which way the open sea is from a square of it (a step in squares): straight out from the mainland, or by the far shore,
 * the way with the most water ahead (straight out from the mainland's side of the strait leads to its beach).
 */
function seaward(land: Landscape, col: number, row: number): { dc: number; dr: number } {
  const c = land.coast;
  const out = c?.side === "n" ? { dc: 0, dr: -1 } : c?.side === "e" ? { dc: 1, dr: 0 } : c?.side === "w" ? { dc: -1, dr: 0 } : { dc: 0, dr: 1 };
  if (!c) return out;
  const clear = (d: { dc: number; dr: number }) => shoreDistance(c, col + d.dc * 6, row + d.dr * 6);
  if (clear(out) <= -2) return out;
  return DIRS.map(([dc, dr]) => ({ dc, dr })).reduce((best, d) => (clear(d) < clear(best) ? d : best), out);
}

/** Rounded corners (`passes` passes of corner cutting, one by default), keeping the ends. Boats' ways use two. */
export function smooth(pts: { x: number; z: number }[], passes = 1): { x: number; z: number }[] {
  let out = pts;
  for (let pass = 0; pass < passes && out.length >= 3; pass++) {
    const next = [out[0]];
    for (let k = 0; k < out.length - 1; k++) {
      const a = out[k];
      const b = out[k + 1];
      next.push({ x: a.x * 0.75 + b.x * 0.25, z: a.z * 0.75 + b.z * 0.25 }, { x: a.x * 0.25 + b.x * 0.75, z: a.z * 0.25 + b.z * 0.75 });
    }
    next.push(out[out.length - 1]);
    out = next;
  }
  return out;
}

/** Why a harbour can't stand here, beyond its site rule (the boats' way in), or null. */
export function harbourWhy(land: Landscape, pose: Pose): string | null {
  return waterWay(land, pose) ? null : tr("Boats can't reach this water: it must lead off your land or out to sea");
}

/** Units bought at a time (a tap on + or −), and the most a rowing boat brings a visit. */
export const BUY_LOT = 3;
export const BUY_MAX = BOAT_LOADS;

/** Does a cargo ship call at the harbours now (Cargo ships learned, one built)? It carries more both ways. */
export function shipCalls(p: Pick<Progress, "learned">, economy: Pick<Economy, "shipsBuilt">): boolean {
  return p.learned.has("cargo-ships") && economy.shipsBuilt > 0;
}

/** The most a harbour's standing order can be: what its boat carries (a rowing boat's 6, a cargo ship's 24). */
export const importCap = (ship: boolean): number => (ship ? SHIP_LOADS : BUY_MAX);

/** The most any town pays for a good (a hamlet's planks, a village's flour: `payFor`). */
function topPay(kind: CargoKind): number {
  return kind === "planks" ? Math.max(PRICES.planks ?? 0, EARLY_PLANK_PRICE) : kind === "flour" ? Math.max(PRICES.flour ?? 0, EARLY_FLOUR_PRICE) : (PRICES[kind] ?? 0);
}

/** By good: what a unit of it is worth made into something (`chainFloor`), worked out once. */
let floors: Partial<Record<CargoKind, number>> | null = null;

/**
 * What a unit of `kind` is worth as an industry's input: for each recipe that uses it, what its goods fetch at the most
 * a town pays, less its other inputs bought at twice their price, a unit's share. An import never costs less (see
 * `buyPrice`), so no chain fed from the boats makes coins: before, coal bought at 4 made glass at 16 (2026-11-30, the
 * standing orders' check).
 */
export function chainFloor(kind: CargoKind): number {
  if (!floors) {
    floors = {};
    for (const r of Object.values(RECIPES)) {
      const c = r.cycle;
      if (!c) continue;
      let worth = 0;
      for (const [k, n] of Object.entries(c.makes) as [CargoKind, number][]) worth += n * topPay(k);
      if (worth <= 0) continue;
      for (const [k, n] of Object.entries(c.uses) as [CargoKind, number][]) {
        if (!n) continue;
        let others = 0;
        for (const [j, m] of Object.entries(c.uses) as [CargoKind, number][]) if (j !== k) others += (m ?? 0) * 2 * (PRICES[j] ?? 0);
        const each = (worth - others) / n;
        if (each > (floors[k] ?? 0)) floors[k] = each;
      }
    }
  }
  return floors[kind] ?? 0;
}

/**
 * What a boat charges for a unit: twice a town's price, and never less than what it's worth made into something
 * (`chainFloor`: coal 16, as glass; grain 12, as a village's flour), so buying can't be turned into coins. Goods with
 * no town price aren't sold.
 */
export function buyPrice(kind: CargoKind): number {
  const base = 2 * (PRICES[kind] ?? 0);
  return base > 0 ? Math.max(base, Math.ceil(chainFloor(kind))) : 0;
}

/**
 * Goods a boat will sell you: only what you already make (what your industries on the map give), so buying fills a
 * gap rather than replacing a supply chain. In cargo order.
 */
export function goodsForSale(world: World): CargoKind[] {
  const made = new Set<CargoKind>();
  for (const d of world.economy.allDepots()) {
    if (d.role === "warehouse" || d.role === "harbour" || d.role === "town") continue;
    for (const k of RECIPES[d.role].gives) made.add(k);
  }
  return CARGO_KINDS.filter((k) => made.has(k) && buyPrice(k) > 0);
}

/**
 * A harbour's market fills (user's pick, 2026-11-29, the feature audit's biggest coin source): each load of a good sold
 * at a harbour pays a twelfth less there than the one before, down to a tenth of its price, and the market forgets over
 * `GLUT_FORGET` seconds of game time. The glut is counted in loads a good, a harbour (`Economy.gluts`, saved), and stops
 * growing where the price reaches its floor, so a quiet spell always brings the price back.
 */
export const GLUT_STEP = 1 / 12;
export const GLUT_FLOOR = 0.1;
/** The most a glut counts (loads): where the price reaches its floor. */
export const GLUT_MAX = (1 - GLUT_FLOOR) / GLUT_STEP;
/** Game seconds for a full glut to be forgotten (the price back to full). */
export const GLUT_FORGET = 120;

/** What a load of a good pays at a glut of `glut` loads: its share of the price. */
export const glutShare = (glut: number): number => Math.max(GLUT_FLOOR, 1 - GLUT_STEP * glut);

/**
 * What a boat pays for goods: half a town's price (a cargo ship, `ship`: a town's full price), each load less as the
 * harbour's market for it fills (`glut`: its loads of each good lately, moved on by what's sold; none given: no glut).
 */
export function boatPays(goods: Bag, ship = false, glut?: Bag): number {
  let n = 0;
  for (const k of CARGO_KINDS) {
    const loads = goods[k] ?? 0;
    if (loads <= 0) continue;
    const price = PRICES[k] ?? 0;
    if (!glut) {
      n += loads * price;
      continue;
    }
    let g = glut[k] ?? 0;
    for (let i = 0; i < loads; i++) {
      n += price * glutShare(g);
      g = Math.min(GLUT_MAX, g + 1);
    }
    glut[k] = g;
  }
  return ship ? Math.round(n) : Math.round(n / 2);
}

/** `seconds` of game time: every harbour's gluts forgotten a little (a full one in `GLUT_FORGET`). */
export function forgetGluts(gluts: Map<number, Bag>, seconds: number): void {
  const less = (GLUT_MAX / GLUT_FORGET) * seconds;
  for (const [id, bag] of gluts) {
    let any = false;
    for (const k of Object.keys(bag) as CargoKind[]) {
      const g = Math.max(0, (bag[k] ?? 0) - less);
      if (g > 0) {
        bag[k] = g;
        any = true;
      } else delete bag[k];
    }
    if (!any) gluts.delete(id);
  }
}

/** Is there a lighthouse near this harbour's quay (its boats come twice as often)? A look through the props. */
export function lighthouseNear(world: World, pose: Pose): boolean {
  const q = depotPoint(pose, QUAY.t, QUAY.l);
  for (const p of world.props.all()) if (p.asset === LIGHTHOUSE_ASSET && Math.hypot(p.x - q.x, p.z - q.z) <= LIGHTHOUSE_REACH) return true;
  return false;
}

/**
 * What a lighthouse standing at (x, z) does, for its card: the harbours whose boats it brings twice as often, by name,
 * or where to stand it if it's near none (a lighthouse placed out of reach did nothing, and nothing said so). `nameOf`:
 * a place's name (route-stops' `placeName`: not imported here, which would make a loop of imports through the world).
 */
export function lighthouseWords(world: Pick<World, "economy" | "layout">, x: number, z: number, nameOf: (depotId: number) => string): string {
  const names: string[] = [];
  for (const d of world.economy.allDepots()) {
    if (d.role !== "harbour") continue;
    const piece = world.layout.getPiece(d.pieceId);
    if (!piece) continue;
    const q = depotPoint(piece.pose, QUAY.t, QUAY.l);
    if (Math.hypot(x - q.x, z - q.z) <= LIGHTHOUSE_REACH) names.push(nameOf(d.id));
  }
  if (names.length === 0) return tr("No harbour near: stand it within {n} squares of a harbour's quay and its boats come twice as often", { n: Math.round(LIGHTHOUSE_REACH / CELL) });
  return tr("Boats come twice as often to {harbours}", { harbours: listed(names) });
}

/**
 * Take up to `loads` from a harbour's quay, the biggest piles first (the dearest of equals); what was taken. Goods
 * `landed` there (bought, for trains to take away) aren't taken, nor goods the harbour keeps (`quayKeep`, its card's
 * Keep: spec 2026-11-30-seaport-control.md).
 */
export function loadBoat(d: DepotState, loads = BOAT_LOADS, landed?: Int32Array): Bag {
  const taken: Bag = {};
  let left = loads;
  const spare = (k: CargoKind) => (d.quayKeep & (1 << CARGO[k].index) ? 0 : d.piles[CARGO[k].index] - (landed?.[CARGO[k].index] ?? 0));
  while (left > 0) {
    let best: CargoKind | null = null;
    for (const k of CARGO_KINDS) {
      const n = spare(k);
      if (n <= 0) continue;
      if (!best || n > spare(best) || (n === spare(best) && (PRICES[k] ?? 0) > (PRICES[best] ?? 0))) best = k;
    }
    if (!best) break;
    d.piles[CARGO[best].index]--;
    taken[best] = (taken[best] ?? 0) + 1;
    left--;
  }
  return taken;
}

export type HarbourEvent =
  /** A boat sailing in or out (`ship`: a cargo ship, once Cargo ships is learned); `way` in the order it sails. */
  | {
      kind: "arrive" | "leave";
      depotId: number;
      way: readonly { x: number; z: number }[];
      ship?: boolean;
      /** Seconds it sails (default `BOAT_SAIL`), and seconds before it sets out (a launch: once its slide is done). */
      seconds?: number;
      after?: number;
    }
  | { kind: "sold"; depotId: number; goods: Bag; coins: number; ship?: boolean }
  /**
   * A boat unloaded goods you ordered, paid for as they came off. `short`: some went back, for want of coins or of
   * room on the quay (null: all came).
   */
  | { kind: "bought"; depotId: number; goods: Bag; coins: number; short: "coins" | "room" | null; quiet?: boolean }
  /** A boat landed its catch of fish on the quay (Fishing boats): `n` crates. */
  | { kind: "caught"; depotId: number; n: number; good?: "cocoa" }
  /** The harbour went (taken up, or moved) while its boat was in: the boat's gone at once. */
  | { kind: "gone"; depotId: number };

interface Boat {
  phase: "away" | "in" | "docked" | "out";
  /** Seconds left in this phase. */
  left: number;
  /** The way it came in, to its berth alongside the quay. */
  way: { x: number; z: number }[] | null;
  /** The way it goes out (in the order it sails: on ahead, or back the way it came). */
  out?: { x: number; z: number }[] | null;
  /** Where its harbour stood (the piece and its pose) when the boat set out: a moved harbour sends it away. */
  at: string;
  /** A cargo ship was launched while this boat was in: the next comes `SHIP_SOON` after it's gone. */
  soon?: boolean;
}

/**
 * The boats of every harbour on the map. Call `update` once a second of play; it moves each harbour's boat on and says
 * what happened (for the view and the player). Boats aren't saved: after a load, each harbour's next boat comes soon.
 */
export class HarbourTrade {
  private readonly boats = new Map<number, Boat>();
  /**
   * What each harbour's last boat brought of its standing order, its cost, and why any went back (for its card; not
   * saved, as the boats aren't).
   */
  private readonly lastBought = new Map<number, { goods: Bag; coins: number; short: "coins" | "room" | null }>();
  /** The way in for each harbour's piece, and the land's revision and pose it was found for. */
  private readonly ways = new Map<number, { key: string; ways: { in: { x: number; z: number }[]; out: { x: number; z: number }[] } | null }>();
  /** Cargo ships built when last looked (−1: not yet looked, since a load: a loaded map's ships aren't news). */
  private shipsSeen = -1;
  /**
   * What each harbour's last boat took and paid, for its card (a sale was only the coins' count going up, and the
   * card said nothing of it). Not saved, as the boats aren't.
   */
  private readonly lastSale = new Map<number, { goods: Bag; coins: number }>();

  update(world: World, p: Progress, seconds = 1): HarbourEvent[] {
    const events: HarbourEvent[] = [];
    // A cargo ship just launched (Cargo ships learned): it calls soon at every harbour, not a full wait away.
    const built = world.economy.shipsBuilt;
    if (this.shipsSeen !== -1 && built > this.shipsSeen && p.learned.has("cargo-ships")) {
      for (const b of this.boats.values()) {
        if (b.phase === "away") b.left = Math.min(b.left, SHIP_SOON);
        else b.soon = true;
      }
    }
    this.shipsSeen = built;
    // (The harbours' markets forget what they've bought, a little each second.)
    if (world.economy.gluts.size > 0) forgetGluts(world.economy.gluts, seconds);
    const seen = new Set<number>();
    for (const d of world.economy.allDepots()) {
      if (d.role !== "harbour") continue;
      const piece = world.layout.getPiece(d.pieceId);
      if (!piece) continue;
      seen.add(d.id);
      const at = `${d.pieceId},${piece.pose.x},${piece.pose.z},${piece.pose.heading}`;
      let boat = this.boats.get(d.id);
      if (boat && boat.at !== at) {
        if (boat.phase !== "away") events.push({ kind: "gone", depotId: d.id });
        boat = undefined;
      }
      if (!boat) this.boats.set(d.id, (boat = { phase: "away", left: FIRST_BOAT, way: null, at }));
      // (Cargo ships, once learned: 24 loads at a town's full price. A lighthouse near: the wait between boats halved.)
      // (Once one's been built at a shipyard: src/game/yards.ts.)
      const ship = shipCalls(p, world.economy);
      const every = this.everyFor(world, piece.pose, p);
      boat.left -= seconds;
      if (boat.left > 0) continue;
      switch (boat.phase) {
        case "away": {
          const ways = this.waysFor(world.landscape, world.layout, d.pieceId, piece.pose, ship);
          const way = ways?.in ?? null;
          if (!way) {
            boat.left = every;
            break;
          }
          boat.way = way;
          boat.out = ways?.out ?? null;
          boat.phase = "in";
          boat.left = BOAT_SAIL;
          events.push({ kind: "arrive", depotId: d.id, way, ...(ship ? { ship } : {}) });
          break;
        }
        case "in": {
          boat.phase = "docked";
          boat.left = BOAT_DOCKED;
          const goods = loadBoat(d, ship ? SHIP_LOADS : BOAT_LOADS, world.economy.landed.get(d.id));
          // (Each load less as the harbour's market for it fills: `boatPays`' glut.)
          let glut = world.economy.gluts.get(d.id);
          if (!glut) world.economy.gluts.set(d.id, (glut = {}));
          // (More with a Port city on the map: game/specialty.ts.)
          const coins = Math.round(boatPays(goods, ship, glut) * portPays(world));
          let n = 0;
          for (const v of Object.values(goods)) n += v ?? 0;
          if (n > 0) {
            p.coins += coins;
            p.counts.set("exported", (p.counts.get("exported") ?? 0) + n);
            if (ship) world.economy.shipLoads += n;
            events.push({ kind: "sold", depotId: d.id, goods, coins, ...(ship ? { ship } : {}) });
            this.lastSale.set(d.id, { goods, coins });
          } else this.lastSale.delete(d.id);
          // Then what you ordered comes off onto the quay (after loading, so the boat doesn't take it back).
          const bought = this.unload(world, d, p, importCap(ship));
          if (bought) events.push(bought);
          // And, once Fishing boats is learned, its catch: landed, so the next boat won't take it back.
          const caught = p.learned.has("fishing") ? Math.min(FISH_CATCH, capAt(d) - d.piles[CARGO.fish.index]) : 0;
          if (caught > 0) {
            world.economy.land(d, "fish", caught);
            events.push({ kind: "caught", depotId: d.id, n: caught });
          }
          // And, once Chocolate factory is learned, sacks of cocoa from abroad, landed the same way.
          const cocoa = p.learned.has("chocolate") ? Math.min(COCOA_LANDED, capAt(d) - d.piles[CARGO.cocoa.index]) : 0;
          if (cocoa > 0) {
            world.economy.land(d, "cocoa", cocoa);
            events.push({ kind: "caught", depotId: d.id, n: cocoa, good: "cocoa" });
          }
          break;
        }
        case "docked":
          boat.phase = "out";
          boat.left = BOAT_SAIL;
          events.push({ kind: "leave", depotId: d.id, way: boat.out ?? [...(boat.way ?? [])].reverse(), ...(ship ? { ship } : {}) });
          break;
        case "out":
          boat.phase = "away";
          boat.left = boat.soon ? Math.min(every, SHIP_SOON) : every;
          boat.soon = false;
          boat.way = null;
          break;
      }
    }
    // (A harbour taken up: its order goes with it. Not one only moved, or undone away for a moment: `liveDepot`.)
    for (const id of [...world.economy.imports.keys()]) if (!seen.has(id) && !world.economy.liveDepot(id)) world.economy.imports.delete(id);
    for (const id of [...this.lastBought.keys()]) if (!seen.has(id)) this.lastBought.delete(id);
    for (const id of [...this.lastSale.keys()]) if (!seen.has(id)) this.lastSale.delete(id);
    for (const [id, boat] of [...this.boats]) {
      if (seen.has(id)) continue;
      if (boat.phase !== "away") events.push({ kind: "gone", depotId: id });
      this.boats.delete(id);
    }
    return events;
  }

  /**
   * `BUY_LOT` more of `kind` on this harbour's standing order (every boat brings it, till it's changed); false if the
   * order is already as much as a boat carries (`cap`: `importCap`).
   */
  order(economy: Pick<Economy, "imports">, depotId: number, kind: CargoKind, cap = BUY_MAX): boolean {
    const o = economy.imports.get(depotId) ?? {};
    if (total(o) + BUY_LOT > cap) return false;
    addTo(o, kind, BUY_LOT);
    economy.imports.set(depotId, o);
    return true;
  }

  /** `BUY_LOT` less of `kind` on this harbour's standing order (none left: off it). */
  less(economy: Pick<Economy, "imports">, depotId: number, kind: CargoKind): void {
    const o = economy.imports.get(depotId);
    if (!o?.[kind]) return;
    const n = (o[kind] ?? 0) - BUY_LOT;
    if (n > 0) o[kind] = n;
    else delete o[kind];
    if (total(o) === 0) economy.imports.delete(depotId);
  }

  /** Is this harbour's order as much as a boat carries (no more can go on it)? */
  full(economy: Pick<Economy, "imports">, depotId: number, cap = BUY_MAX): boolean {
    return total(this.ordered(economy, depotId)) + BUY_LOT > cap;
  }

  /** This harbour's standing order (empty: none). */
  ordered(economy: Pick<Economy, "imports">, depotId: number): Bag {
    return economy.imports.get(depotId) ?? {};
  }

  /** Stop this harbour's standing order. */
  cancel(economy: Pick<Economy, "imports">, depotId: number): void {
    economy.imports.delete(depotId);
  }

  /** What this harbour's last boat brought of its order, what it cost, and why any went back; null if none yet. */
  lastDelivery(depotId: number): { goods: Bag; coins: number; short: "coins" | "room" | null } | null {
    return this.lastBought.get(depotId) ?? null;
  }

  /**
   * A boat in: the standing order goes onto the quay, paid for unit by unit while the coins last and there's room, for
   * trains to take away (it's landed: the next boat won't take it back). The order stays for the next boat. More than a
   * boat carries (a cargo ship's order, a rowing boat calling again): what it carries, the order's goods in turn.
   */
  private unload(world: World, d: DepotState, p: Progress, cap: number): HarbourEvent | null {
    const o = world.economy.imports.get(d.id);
    if (!o || total(o) === 0) return null;
    const goods: Bag = {};
    let coins = 0;
    let short: "coins" | "room" | null = null;
    let room = cap;
    for (const k of CARGO_KINDS) {
      for (let n = o[k] ?? 0; n > 0 && room > 0; n--) {
        const price = buyPrice(k);
        if (d.piles[CARGO[k].index] >= capAt(d)) {
          short ??= "room";
          break;
        }
        if (p.coins < price) {
          short ??= "coins";
          break;
        }
        p.coins -= price;
        coins += price;
        room--;
        world.economy.land(d, k, 1);
        addTo(goods, k, 1);
      }
    }
    const n = total(goods);
    if (n > 0) p.counts.set("imported", (p.counts.get("imported") ?? 0) + n);
    // (Said in a toast only the first time in a row it all went back: a standing order would say it every boat.)
    const was = this.lastBought.get(d.id);
    const again = n === 0 && !!was && total(was.goods) === 0 && was.short === short;
    this.lastBought.set(d.id, { goods, coins, short });
    return { kind: "bought", depotId: d.id, goods, coins, short, ...(again ? { quiet: true } : {}) };
  }

  /**
   * A cargo ship just launched at a shipyard, from `from` (where its slide leaves it, on the water) after `after`
   * seconds: it sails straight to the nearest harbour that water joins and whose boat is away, and that's the harbour's
   * visit (its arrive event, to show; null if none takes it: no harbour, all busy, or Cargo ships not learned). Every
   * other harbour's next ship comes soon (`SHIP_SOON`), as `update` would do.
   */
  welcome(world: World, p: Progress, from: { x: number; z: number }, after = 0): HarbourEvent | null {
    if (!shipCalls(p, world.economy)) return null;
    let best: { d: DepotState; way: { x: number; z: number }[]; out: { x: number; z: number }[]; length: number; at: string } | null = null;
    for (const d of world.economy.allDepots()) {
      if (d.role !== "harbour") continue;
      const piece = world.layout.getPiece(d.pieceId);
      if (!piece) continue;
      const at = `${d.pieceId},${piece.pose.x},${piece.pose.z},${piece.pose.heading}`;
      const boat = this.boats.get(d.id);
      if (boat && (boat.phase !== "away" || boat.at !== at)) continue;
      // Its berth alongside the quay (`berthFor`), and the harbour's way out from it: a harbour ships can't reach
      // from the sea isn't one to sail to. It comes over the water to the berth's approach, then in along the quay.
      const ways = harbourWays(world.landscape, world.layout, piece.pose, SHIP_HULL);
      if (!ways) continue;
      const b = ways.berth;
      // (To the berth's approach from seaward, out across the quay: not along the quay's face, where a tug may lie
      // moored past the approach, `harbourMoor`; then in to the berth along the quay, as the harbour's own ships do.)
      const off = b ? { x: b.approach.x - Math.sin(piece.pose.heading) * SHIP_OFFING, z: b.approach.z + Math.cos(piece.pose.heading) * SHIP_OFFING } : null;
      const offOk = !!off && wetAt(world.landscape, off);
      const to = b ? (offOk ? off! : b.approach) : depotPoint(piece.pose, QUAY.t, QUAY.l);
      const there = waterBetween(world.landscape, from, to);
      if (!there) continue;
      const way = b ? [...there, ...(offOk ? [b.approach] : []), { x: b.x, z: b.z }] : there;
      let length = 0;
      for (let k = 1; k < way.length; k++) length += Math.hypot(way[k].x - way[k - 1].x, way[k].z - way[k - 1].z);
      if (!best || length < best.length) best = { d, way, out: ways.out, length, at };
    }
    // The others: soon, not a full wait (and `update` mustn't do it again).
    for (const b of this.boats.values()) {
      if (b.phase === "away") b.left = Math.min(b.left, SHIP_SOON);
      else b.soon = true;
    }
    this.shipsSeen = world.economy.shipsBuilt;
    if (!best) return null;
    const seconds = Math.min(SHIP_TRIP_MAX, Math.max(BOAT_SAIL, Math.round(best.length / SHIP_SPEED)));
    // It ties up at its berth when it gets there, and leaves by the harbour's own way out to sea.
    this.boats.set(best.d.id, { phase: "in", left: after + seconds, way: best.way, out: best.out, at: best.at });
    return { kind: "arrive", depotId: best.d.id, way: best.way, ship: true, seconds, after };
  }

  /** Where this harbour's boat is (away, coming in, tied up, leaving) and the seconds left at that; null if none yet. */
  boatAt(depotId: number): { phase: Boat["phase"]; left: number } | null {
    const b = this.boats.get(depotId);
    return b ? { phase: b.phase, left: Math.max(0, Math.ceil(b.left)) } : null;
  }

  /** What a harbour's card says about its boats. */
  /** Seconds between boats at a harbour: `BOAT_EVERY`, halved with a lighthouse near (once Lighthouse is learned). */
  everyFor(world: World, pose: Pose, p: Progress): number {
    return p.learned.has("lighthouse") && lighthouseNear(world, pose) ? BOAT_EVERY / 2 : BOAT_EVERY;
  }

  /**
   * `ship`: cargo ships call (learned, and one built). `shipHint`: Cargo ships is learned but none is built yet (the
   * card says where one comes from).
   */
  describe(depotId: number, fishing = false, cocoa = false, ship = false, lighthouse = false, shipHint = false): string {
    const b = this.boatAt(depotId);
    const lands = landsText(fishing, cocoa);
    const n = ship ? SHIP_LOADS : BOAT_LOADS;
    const each = [
      ship
        ? lands
          ? tr("Your cargo ship takes {n} loads a visit, paying a town's full price, and lands {goods}.", { n, goods: lands })
          : tr("Your cargo ship takes {n} loads a visit, paying a town's full price.", { n })
        : lands
          ? tr("A boat takes {n} loads a visit, paying half a town's price, and lands {goods}.", { n, goods: lands })
          : tr("A boat takes {n} loads a visit, paying half a town's price.", { n }),
      lighthouse ? tr("The lighthouse brings them twice as often.") : "",
      !ship && shipHint ? tr("Build a cargo ship at a shipyard and it calls instead: {n} loads at a town's full price.", { n: SHIP_LOADS }) : "",
    ];
    const said = (...sentences: string[]) => sentences.filter(Boolean).join(" ");
    // What the last one took and paid (the payoff, said where the goods were).
    const last = this.lastSale.get(depotId);
    const sale = last && { goods: describeGoods(last.goods), coins: last.coins };
    if (!b || b.phase === "away") {
      const s = b?.left ?? FIRST_BOAT;
      const time = `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
      return said(ship ? tr("Next cargo ship in {time}.", { time }) : tr("Next boat in {time}.", { time }), sale ? tr("The last one took {goods} for {coins} coins.", sale) : "", ...each);
    }
    if (b.phase === "in") return said(ship ? tr("A cargo ship is coming in.") : tr("A boat is coming in."), ...each);
    // It's taken its loads: what's put on the quay now waits for the next.
    const every = lighthouse ? BOAT_EVERY / 2 : BOAT_EVERY;
    const next = Math.max(1, Math.round((b.left + (b.phase === "docked" ? BOAT_SAIL : 0) + (this.boats.get(depotId)?.soon ? Math.min(every, SHIP_SOON) : every)) / 60));
    const wait = tr("Goods put on the quay now wait for the next boat, in about {n} min.", { n: next });
    if (b.phase === "docked") {
      if (sale) return said(ship ? tr("A cargo ship is tied up at the quay: it took {goods} for {coins} coins.", sale) : tr("A boat is tied up at the quay: it took {goods} for {coins} coins.", sale), wait);
      return said(ship ? tr("A cargo ship is tied up at the quay.") : tr("A boat is tied up at the quay."), wait);
    }
    if (sale) return said(ship ? tr("The cargo ship is sailing away: it took {goods} for {coins} coins.", sale) : tr("The boat is sailing away: it took {goods} for {coins} coins.", sale), wait);
    return said(ship ? tr("The cargo ship is sailing away.") : tr("The boat is sailing away."), wait);
  }

  /** Start again (a new world was loaded): every harbour's next boat comes soon. */
  reset(): void {
    this.boats.clear();
    this.lastBought.clear();
    this.ways.clear();
    this.shipsSeen = -1;
    this.lastSale.clear();
  }

  /** A harbour's boat's ways in and out (`harbourWays`), kept till the land, the track or the harbour moves. */
  private waysFor(land: Landscape, layout: Layout, pieceId: number, pose: Pose, ship: boolean): { in: { x: number; z: number }[]; out: { x: number; z: number }[] } | null {
    const key = `${land.grid.revision},${layout.settledRevision},${pose.x},${pose.z},${pose.heading},${ship}`;
    const had = this.ways.get(pieceId);
    if (had && had.key === key) return had.ways;
    const ways = harbourWays(land, layout, pose, ship ? SHIP_HULL : BOAT_HULL);
    this.ways.set(pieceId, { key, ways });
    return ways;
  }
}
