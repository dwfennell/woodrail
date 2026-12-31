import { msg, type Msg, say, tr } from "../i18n";
import { CARGO, type CargoKind, type DepotState, type YardBuild, type YardOrder } from "../economy";
import { isWater, SURF_SEA, type Landscape } from "../landscape";
import type { Pose } from "../track";
import { MAX_BARGES, MAX_BOATS, type Fleet, landingMoorL, landingWhy } from "./boats";
import { depotPoint, wayFrom } from "./harbours";
import type { World } from "./world";
import { addTo } from "../economy/goods";

/**
 * Yards (the user, 2026-11-05: "boats should come from yards, built from goods delivered by train, not bought
 * outright"). A boatyard on a river bank builds tugs and barges; a shipyard by the sea builds cargo ships and train
 * ferries. The player picks what a yard builds on its card; trains bring the goods (the yard's depot takes them, as a
 * workshop takes planks), and once a second they go into the hull, which stands half built on the yard's ways (a keel
 * and ribs, then planked) and slides down into the water when it's done. Orders are the economy's (saved with the map).
 */

/** What each build costs, in goods brought by train. */
export const YARD_COSTS: Record<YardBuild, Partial<Record<CargoKind, number>>> = {
  // (A tug comes with its first barge: 16 planks for the tug, 8 for the barge. No iron: barges open in the first hours, long
  // before a foundry; tech tree audit 2026-12-04.)
  tug: { planks: 24 },
  barge: { planks: 8 },
  ship: { iron: 30, planks: 20, tools: 6 },
  ferry: { iron: 20, planks: 16, tools: 4 },
};

/** What each yard builds. */
export const YARD_BUILDS: Record<"boatyard" | "shipyard", readonly YardBuild[]> = { boatyard: ["tug", "barge"], shipyard: ["ship", "ferry"] };

/** Names on the cards. */
export const BUILD_LABEL: Record<YardBuild, Msg> = { tug: msg("Tug and a barge"), barge: msg("Barge"), ship: msg("Cargo ship"), ferry: msg("Train ferry") };

/** One of them, inside a sentence. */
export const A_BUILD: Record<YardBuild, Msg> = { tug: msg("a tug and a barge"), barge: msg("a barge"), ship: msg("a cargo ship"), ferry: msg("a train ferry") };

/** Seconds a finished hull takes to slide down the ways into the water (drawn: `YardsView`). */
export const LAUNCH_SECONDS = 3;
/**
 * Seconds a launched cargo ship takes to sail from the ways out to sea and away (drawn: `YardsView`, ambient motion):
 * off to call at the harbours (src/game/harbours.ts), so the player sees where it went rather than its popping out.
 */
export const SAIL_OFF_SECONDS = 12;

export const isYard = (d: DepotState | undefined): d is DepotState => d?.role === "boatyard" || d?.role === "shipyard";

/** How much of an order is done (0 to 1), by goods. */
export function progressOf(order: YardOrder): number {
  let need = 0;
  let got = 0;
  for (const [k, n] of Object.entries(YARD_COSTS[order.build])) {
    need += n ?? 0;
    got += Math.min(n ?? 0, order.got[k as CargoKind] ?? 0);
  }
  return need > 0 ? got / need : 1;
}

/** What an order still needs, by good. */
export function stillNeeds(order: YardOrder): Partial<Record<CargoKind, number>> {
  const out: Partial<Record<CargoKind, number>> = {};
  for (const [k, n] of Object.entries(YARD_COSTS[order.build])) {
    const left = (n ?? 0) - (order.got[k as CargoKind] ?? 0);
    if (left > 0) out[k as CargoKind] = left;
  }
  return out;
}

export type YardEvent = { kind: "launched"; depotId: number; build: YardBuild; boatId?: number };

/**
 * The blueprint each build needs besides its yard's (Game mode): a cargo ship does nothing till Cargo ships is learned
 * (no harbour calls it), and a ferry has no slip to sail from till Train ferry is.
 */
export const BUILD_TECH: Partial<Record<YardBuild, { tech: string; label: Msg }>> = { ship: { tech: "cargo-ships", label: msg("Cargo ships") }, ferry: { tech: "ferry", label: msg("Train ferry") } };

/**
 * Why a yard can't take this order now (or null). `learned`: Game mode's blueprints, for a build that needs one of
 * its own (`BUILD_TECH`); none given (Sandbox), every build is open.
 */
export function whyNotOrder(world: Pick<World, "economy">, yard: DepotState, build: YardBuild, learned?: ReadonlySet<string>): string | null {
  if (!isYard(yard) || !YARD_BUILDS[yard.role as "boatyard" | "shipyard"].includes(build)) return tr("This yard doesn't build that");
  const needs = BUILD_TECH[build];
  if (learned && needs && !learned.has(needs.tech)) return tr("Needs {research}: learn it at a school first", { research: say(needs.label) });
  if (world.economy.yardOrders.has(yard.id)) return tr("The yard is building already");
  // (Tugs on the slips count: two yards each ordering the twelfth built two, and the second launched nothing.)
  if (build === "tug" && world.economy.boats.size + tugsBuilding(world) >= MAX_BOATS) return tr("{n} boats is the most", { n: MAX_BOATS });
  if (build === "barge" && bargeRoom(world) <= 0) return tr("A barge needs a tug: build a tug and a barge first");
  return null;
}

/** Tugs ordered at the yards and not launched yet. */
function tugsBuilding(world: Pick<World, "economy">): number {
  let n = 0;
  for (const o of world.economy.yardOrders.values()) if (o.build === "tug") n++;
  return n;
}

/** Places left for a barge behind the tugs, the barges on the slips counted (two yards each built the last one a tug could take). */
function bargeRoom(world: Pick<World, "economy">): number {
  let n = 0;
  for (const b of world.economy.boats.values()) n += Math.max(0, MAX_BARGES - b.barges);
  for (const o of world.economy.yardOrders.values()) if (o.build === "barge") n--;
  return n;
}

/**
 * Why a finished hull stays on the slip (or null: it's launched): the most boats afloat already (an older save's two
 * orders), or a barge whose tug was scrapped while it was built. (Before, its goods were spent, "Launched" was said, and
 * there was no boat.)
 */
export function whyWaits(world: Pick<World, "economy">, yardId: number, o: YardOrder): string | null {
  if (progressOf(o) < 1) return null;
  if (o.build === "tug" && world.economy.boats.size >= MAX_BOATS) return tr("{n} boats is the most", { n: MAX_BOATS });
  if (o.build === "barge" && !bargeTaker(world, yardId)) return tr("Finished: it waits for a tug with room for a barge");
  return null;
}

/** The tug a new barge goes to: the one with the fewest barges that calls at this yard (or any, failing that). */
function bargeTaker(world: Pick<World, "economy">, yardId: number) {
  const boats = [...world.economy.boats.values()].filter((b) => b.barges < MAX_BARGES);
  const here = boats.filter((b) => b.home === yardId || b.stops.some((s) => s.depotId === yardId));
  const pool = here.length > 0 ? here : boats;
  return pool.sort((a, b) => a.barges - b.barges)[0] ?? null;
}

/** Start building at a yard (what it builds, from the card); false if it can't. `learned`: as `whyNotOrder`'s. */
export function order(world: Pick<World, "economy">, yard: DepotState, build: YardBuild, learned?: ReadonlySet<string>): boolean {
  if (whyNotOrder(world, yard, build, learned)) return false;
  world.economy.yardOrders.set(yard.id, { build, got: {} });
  return true;
}

/** Stop building (what went in stays in the hull's goods, lost: the card says so before). */
export function cancel(world: Pick<World, "economy">, yardId: number): void {
  world.economy.yardOrders.delete(yardId);
}

/**
 * Once a second of play: goods the yards' piles hold go into their orders; an order with all it needs is launched: a
 * tug and barge comes to life at its boatyard, a barge joins a tug, a ship or ferry is counted (cargo ships then call
 * at harbours, ferries sail from slips).
 */
export function tickYards(world: World, fleet: Fleet): YardEvent[] {
  const events: YardEvent[] = [];
  const { economy } = world;
  for (const [id, o] of [...economy.yardOrders]) {
    const d = economy.liveDepot(id);
    if (!isYard(d) || !YARD_BUILDS[d.role as "boatyard" | "shipyard"].includes(o.build)) {
      economy.yardOrders.delete(id);
      continue;
    }
    const need = YARD_COSTS[o.build];
    for (const [k, n] of Object.entries(need)) {
      const kind = k as CargoKind;
      const take = Math.min((n ?? 0) - (o.got[kind] ?? 0), d.piles[CARGO[kind].index]);
      if (take <= 0) continue;
      d.piles[CARGO[kind].index] -= take;
      addTo(o.got, kind, take);
    }
    if (progressOf(o) < 1) continue;
    if (whyWaits(world, id, o)) continue;
    economy.yardOrders.delete(id);
    economy.acceptsChanged();
    if (o.build === "tug") {
      const b = fleet.launch(id);
      events.push({ kind: "launched", depotId: id, build: o.build, ...(b ? { boatId: b.id } : {}) });
    } else if (o.build === "barge") {
      const b = bargeTaker(world, id);
      if (b) b.barges++;
      events.push({ kind: "launched", depotId: id, build: o.build, ...(b ? { boatId: b.id } : {}) });
    } else {
      if (o.build === "ship") economy.shipsBuilt++;
      else economy.ferriesBuilt++;
      events.push({ kind: "launched", depotId: id, build: o.build });
    }
  }
  return events;
}

/** Where a yard's hull lies being built (world), facing along its line, and which way it slides out (toward the water). */
export function berthOf(world: Pick<World, "economy" | "layout" | "landscape">, depotId: number): { x: number; z: number; heading: number; out: { x: number; z: number } } | null {
  const d = world.economy.depot(depotId);
  const piece = d && world.layout.getPiece(d.pieceId);
  if (!isYard(d) || !piece) return null;
  // (The model's berth, YARD_BERTH in water.ts, in the piece's frame: the model stands 40 across from the line.)
  const at = d.role === "boatyard" ? { t: 108 + 30, l: 40 + 52 } : { t: 108, l: 40 + 66 };
  const p = depotPoint(piece.pose, at.t, at.l);
  // Out to the water: across the line, as far as a boat ties up there.
  const moor = d.role === "boatyard" ? landingMoorL(world.landscape, piece.pose) + 20 : 40 + 66 + 70;
  const q = depotPoint(piece.pose, at.t, moor);
  return { ...p, heading: piece.pose.heading, out: q };
}

/**
 * The way a ship launched at yard `depotId` sails off: from where the launch leaves it (`berthOf`'s `out`) over the
 * water out to sea and beyond (the harbours' boats' own way, backwards). Failing that (no open water found), straight
 * on out from the ways. Null if the yard's gone.
 */
export function sailOffWay(world: Pick<World, "economy" | "layout" | "landscape">, depotId: number): { x: number; z: number }[] | null {
  const at = berthOf(world, depotId);
  if (!at) return null;
  const way = wayFrom(world.landscape, at.out, true);
  if (way && way.length >= 2) return way.reverse();
  const dx = at.out.x - at.x;
  const dz = at.out.z - at.z;
  const n = Math.hypot(dx, dz) || 1;
  const far = 1200;
  return [at.out, { x: at.out.x + (dx / n) * far, z: at.out.z + (dz / n) * far }];
}

/** Why a shipyard can't stand here (its ways must reach the sea), or null. */
export function shipyardWhy(land: Landscape, pose: Pose): string | null {
  const g = land.grid;
  let sea = 0;
  for (const t of [40, 108, 176])
    for (const l of [100, 130, 160]) {
      const p = depotPoint(pose, t, l);
      const cell = g.cellAtWorld(p.x, p.z);
      if (cell !== -1 && g.surface[cell] === SURF_SEA) {
        sea++;
        break;
      }
    }
  return sea >= 2 ? null : tr("A shipyard goes on the shore, its ways down into the sea");
}

/** Why a boatyard can't stand here (its ways must reach the water, as a landing's jetty does), or null. */
export function boatyardWhy(land: Landscape, pose: Pose): string | null {
  return landingWhy(land, pose) ? tr("A boatyard goes on a bank, its ways down into the water") : null;
}

/** (For tests: is there water at a point.) */
export function wetAt(land: Landscape, x: number, z: number): boolean {
  const i = land.grid.cellAtWorld(x, z);
  return i !== -1 && isWater(land.grid.surface[i]);
}
