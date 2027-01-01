import { tr } from "../i18n";
import type { DepotState } from "../economy";
import type { CarKind } from "../sim";
import { ROYAL_SHED_ROAD } from "../track/kits";
import { MONTH_S } from "./calendar";
import { idsFromBox } from "./engine-box";
import { joinLine } from "./lines";
import type { Progress } from "./progress";
import type { World } from "./world";

/**
 * The Royal Train (a grand project's reward, src/game/grand.ts) and its shed (user requests, 2026-11-29). Finishing the
 * map's first Royal Train gives its set (an engine and two saloons, as before) and the Royal shed, a gift kit: laid,
 * the train stands in it, coupled. Its card's To the shed parks it there: off the track and its line (its cars back in
 * the toy box, nothing running), its name and line kept; the shed's card's Bring out puts it back on the shed's road,
 * coupled, on its line again. It's stored whenever the shed is on the map and no royal train is (the toy box's count is
 * the train's). Kept in `Economy.royalShed` (its name and line while stored), saved with the world.
 *
 * And a royal visit: the Royal Train calling at a City's station gives the town a 😊 for a month (once a year a town),
 * counted on game time once a second (`Economy.royalVisits`, saved).
 */

/** The Royal shed's kit. */
export const ROYAL_SHED = "kit-royal-shed";
/** The Royal Train as it comes: an engine and two saloons, all in the royal look. */
export const ROYAL_SET: readonly CarKind[] = ["engine", "passenger", "passenger"];
/** A royal visit's smile lasts this long, and a town has one at most once a year (game seconds). */
export const VISIT_SECONDS = MONTH_S;
export const VISIT_YEAR = 12 * MONTH_S;
/** A royal visit is to a City or bigger (0 a hamlet … 3 a City). */
export const VISIT_LEVEL = 3;

/** The Royal shed's piece on the map, or −1. */
export function shedPiece(world: Pick<World, "layout">): number {
  for (const id of world.layout.pieceIds()) if (world.layout.getPiece(id)!.type === ROYAL_SHED) return id;
  return -1;
}

/** The Royal Train on the map (a train whose engine is in the royal look): its engine's car id, or −1. */
export function royalEngine(world: Pick<World, "sim">): number {
  for (const t of world.sim.trains()) for (const c of t.cars) if (c.kind === "engine" && world.sim.lookOf(c.id) === "royal") return c.id;
  return -1;
}

/** Is the Royal Train in its shed (the shed laid, the train not on the map, its set in the toy box)? */
export function inShed(world: Pick<World, "layout" | "sim" | "economy">, p: Progress): boolean {
  return !!world.economy.royalShed && shedPiece(world) !== -1 && royalEngine(world) === -1 && p.available(world as World, "look:royal") > 0;
}

/**
 * The map's first Royal Train is finished: its set into the toy box (as before) and the Royal shed with it. Once a map:
 * `Economy.royalShed` set says it's been given (an old save with the Royal Train finished gets it on load, `grantOld`).
 */
export function grantRoyal(world: Pick<World, "economy">, p: Progress, set: readonly [string, number][]): void {
  for (const [thing, n] of set) p.add(thing as Parameters<Progress["add"]>[0], n);
  if (world.economy.royalShed) return;
  p.add("piece:kit-royal-shed", 1);
  world.economy.royalShed = { name: "", line: -1 };
}

/**
 * An old save whose Royal Train was finished before the shed: the shed given once (its train is wherever it is: in the
 * toy box or on the map). Returns whether it was given now.
 */
export function grantOld(world: Pick<World, "economy">, p: Progress, finished: boolean): boolean {
  if (!finished || world.economy.royalShed) return false;
  p.add("piece:kit-royal-shed", 1);
  world.economy.royalShed = { name: "", line: -1 };
  return true;
}

/** Why the Royal Train can't go to its shed now ("" if it can): no shed laid, or it's running. */
export function toShedWhy(world: Pick<World, "layout" | "sim">, engine: number): string {
  if (shedPiece(world) === -1) return tr("Lay the Royal shed first: it's in the tray, Industries tab, Stations");
  const t = world.sim.findCar(engine)?.train;
  if (!t || !t.cars.some((c) => c.kind === "engine" && world.sim.lookOf(c.id) === "royal")) return tr("Only the Royal Train goes in the Royal shed");
  if (t.cars.some((c) => c.kind === "engine" && c.lever !== 0)) return tr("Stop it first");
  return "";
}

/**
 * To the shed: the Royal Train off the track and its line, its cars back in the toy box (`prune`: its cargo and route
 * go too), its name and line kept for when it comes out. Returns whether it went.
 */
export function toShed(world: Pick<World, "layout" | "sim" | "economy">, engine: number): boolean {
  if (toShedWhy(world, engine) !== "") return false;
  const t = world.sim.findCar(engine)!.train;
  const e = world.economy;
  e.royalShed = { name: world.sim.nameOf(engine), line: e.lineIdOf.get(engine) ?? -1 };
  world.sim.removeTrain(t.id);
  world.sim.box(t.cars);
  e.prune();
  return true;
}

/**
 * Bring out: the Royal Train on the shed's road, coupled (an engine and two saloons, the royal look), its name back and
 * on its line again if it still runs. Its engine's car id, or −1 (not in the shed, or no room on the road).
 */
export function bringOut(world: World, p: Progress): number {
  if (!inShed(world, p)) return -1;
  const shed = shedPiece(world);
  // (The engine at the road's open end, the saloons behind it toward the buffers: it drives out forwards.)
  const ids = idsFromBox(world, ROYAL_SET, ["royal"]);
  const boxed = world.sim.boxed.has(ids[0]);
  const placed = world.sim.addTrain(ROYAL_SET, { pieceId: shed, pathIndex: 0, reversed: true, s: ROYAL_SHED_ROAD - 20 }, ids);
  if (placed.kind !== "placed") return -1;
  const train = world.sim.getTrain(placed.trainId)!;
  for (const c of train.cars) world.sim.setLook(c.id, "royal");
  const engine = train.cars.find((c) => c.kind === "engine")!.id;
  const kept = world.economy.royalShed;
  // (From the box it has its name; an older save's has it only here.)
  if (kept?.name && !boxed) world.sim.setName(engine, kept.name);
  if (kept && kept.line >= 0 && world.economy.lines.has(kept.line)) joinLine(world.economy, engine, kept.line);
  return engine;
}

/** A royal visit's smile in town `townId` now (0 or 1): `smilesOf` adds it, within the town's `smileCap`. */
export const visitSmile = (world: Pick<World, "economy">, townId: number): number => ((world.economy?.royalVisits.get(townId)?.left ?? 0) > 0 ? 1 : 0);

/**
 * `seconds` of game time: the Royal Train calling at a City's station (its crane serving it there, `at`) begins a
 * visit there, if the town's had none this year; visits and years count down. Returns the
 * towns a visit began in, and those whose visit ended (its smile gone).
 */
export function visitTick(world: Pick<World, "economy">, seconds: number, at: DepotState | null, level: (townId: number) => number): { began: number[]; ended: number[] } {
  const began: number[] = [];
  const ended: number[] = [];
  for (const [townId, v] of world.economy.royalVisits) {
    if (v.left > 0 && (v.left = Math.max(0, v.left - seconds)) === 0) ended.push(townId);
    if (v.year > 0) v.year = Math.max(0, v.year - seconds);
  }
  if (at && at.role === "town" && at.townId >= 0 && level(at.townId) >= VISIT_LEVEL && (world.economy.royalVisits.get(at.townId)?.year ?? 0) <= 0) {
    world.economy.royalVisits.set(at.townId, { left: VISIT_SECONDS, year: VISIT_YEAR });
    began.push(at.townId);
  }
  return { began, ended };
}

/** Where the Royal Train is being served now: the town's stop its crane works it at, or null. */
export function royalAt(world: Pick<World, "sim" | "economy">): DepotState | null {
  const engine = royalEngine(world);
  if (engine === -1) return null;
  const t = world.sim.findCar(engine)?.train;
  return t ? (world.economy.servingDepot(t.id) ?? null) : null;
}
