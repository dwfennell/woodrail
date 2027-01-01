import { msg, say, tr } from "../i18n";
import type { CarLook, Train } from "../sim";
import type { Progress } from "./progress";
import { coinsShort } from "./research";
import type { World } from "./world";

/**
 * Engine overhauls (spec docs/superpowers/specs/2026-11-28-late-game-coin-sinks.md, B): with Engine shed learned, an
 * engine's card offers Overhaul. Bought for coins, the engine stands in the works for `OVERHAUL_SECONDS` of game time,
 * and comes back a grade better: Tuned (10% faster), Rebuilt (pulls one car more), Showroom (10% faster again, and quicker
 * to start and stop). Each overhaul done on the map adds 5% to the next one's price, so the work grows with the fleet.
 * Special engines (earned, never bought: `SPECIAL_ENGINES`) are already the best and aren't overhauled.
 *
 * The map is the record: `Economy.overhauls` holds each overhauled engine's grade and the seconds it has left in the
 * works, by its car's id, saved with the world. Counted down once a second of play, never per frame.
 */

/** The grades, their names and what each costs before the map's overhauls add to it. */
export const GRADES = [
  { name: msg("Tuned"), gives: msg("10% faster") },
  { name: msg("Rebuilt"), gives: msg("pulls one car more") },
  { name: msg("Showroom"), gives: msg("10% faster again, quicker to start and stop") },
] as const;
export const OVERHAUL_COINS: readonly number[] = [1200, 3500, 8000];
/** Each overhaul done on the map adds this share to the next one's price. */
export const OVERHAUL_RISE = 0.05;
/** Game seconds an engine stands in the works. */
export const OVERHAUL_SECONDS = 30;
/** What the grades give: speed by Tuned and again by Showroom, a car more by Rebuilt, and Showroom's quicker pace. */
export const TUNED_SPEED = 1.1;
export const SHOWROOM_QUICK = 1.25;

/**
 * Engines never overhauled: earned, never bought (the Royal Train's, the Flyer's). A set others may add to.
 */
export const SPECIAL_ENGINES = new Set<CarLook>(["royal", "flyer"]);
export const isSpecialEngine = (look: CarLook): boolean => SPECIAL_ENGINES.has(look);

/** An engine's grade (0: never overhauled; one in the works counts its new grade only once it's out). */
export function gradeOf(world: Pick<World, "economy">, carId: number): number {
  // (A world with no economy, as some of the sim's tests make: no grades.)
  const r = world.economy?.overhauls.get(carId);
  return r ? (r.left > 0 ? r.grade - 1 : r.grade) : 0;
}

/** Is this engine in the works now? */
export const inWorks = (world: Pick<World, "economy">, carId: number): boolean => (world.economy?.overhauls.get(carId)?.left ?? 0) > 0;

/** Does this train stand because an engine of it is in the works? */
export function trainInWorks(world: Pick<World, "economy">, train: Train): boolean {
  if (!world.economy || world.economy.overhauls.size === 0) return false;
  for (const c of train.cars) if (c.kind === "engine" && inWorks(world, c.id)) return true;
  return false;
}

/**
 * How many overhauls the player's engines have had (every grade, those in the works too), on the map or in the box: an
 * engine put away keeps its own, so putting it away makes the next one no cheaper.
 */
export function overhaulsDone(world: Pick<World, "economy" | "sim">): number {
  let n = 0;
  for (const [carId, r] of world.economy.overhauls) if (world.sim.boxed.has(carId) || world.sim.findCar(carId)) n += r.grade;
  return n;
}

/** What the next overhaul of an engine at `grade` costs (−1: it's at Showroom already). */
export function overhaulCoins(world: Pick<World, "economy" | "sim">, grade: number): number {
  if (grade >= OVERHAUL_COINS.length) return -1;
  return Math.round((OVERHAUL_COINS[grade] * (1 + OVERHAUL_RISE) ** overhaulsDone(world)) / 10) * 10;
}

/** An engine kind's numbers with its grade: `speed`, `pulls` and `quick` as the sim reads them (src/game/engines.ts). */
export function graded<T extends { speed: number; pulls: number; quick: number }>(kind: T, grade: number): T {
  if (grade <= 0) return kind;
  return { ...kind, speed: kind.speed * (grade >= 1 ? TUNED_SPEED : 1) * (grade >= 3 ? TUNED_SPEED : 1), pulls: kind.pulls + (grade >= 2 ? 1 : 0), quick: kind.quick * (grade >= 3 ? SHOWROOM_QUICK : 1) };
}

export type OverhaulState =
  /** Not learned (no Engine shed). */
  | "closed"
  /** A special engine: never overhauled. */
  | "special"
  /** At Showroom: the best there is. */
  | "best"
  /** In the works now. */
  | "works"
  /** Moving: stop it first. */
  | "moving"
  /** Research is waiting for coins: it comes first. */
  | "saving"
  /** Not enough coins. */
  | "short"
  | "ready";

export interface OverhaulView {
  state: OverhaulState;
  /** The grade it is now (0–3), and its name ("" at 0). */
  grade: number;
  gradeName: string;
  coins: number;
  /** What the card's button or note says. */
  label: string;
}

/** The engine card's Overhaul for `carId`, as it stands now (`moving`: its lever's on). */
export function overhaulView(world: Pick<World, "economy" | "sim">, p: Progress, carId: number, moving: boolean): OverhaulView {
  const grade = gradeOf(world, carId);
  const gradeName = grade > 0 ? say(GRADES[grade - 1].name) : "";
  const coins = overhaulCoins(world, grade);
  const view = (state: OverhaulState, label: string): OverhaulView => ({ state, grade, gradeName, coins, label });
  if (!p.learned.has("engine-shed")) return view("closed", "");
  if (isSpecialEngine(world.sim.lookOf(carId))) return view("special", "");
  if (inWorks(world, carId)) return view("works", tr("🔧 In the works"));
  if (coins < 0) return view("best", `✨ ${gradeName}`);
  const next = say(GRADES[grade].name);
  if (moving) return view("moving", tr("Overhaul: stop it first"));
  if (coinsShort(p) > 0) return view("saving", tr("Overhaul: research first"));
  if (p.coins < coins) return view("short", tr("{overhaul}: needs {coins} 🪙", { overhaul: next, coins }));
  return view("ready", `🔧 ${next} · ${coins} 🪙`);
}

/** Tap Overhaul: its coins paid, and the engine into the works for its next grade. Returns whether it went. */
export function startOverhaul(world: Pick<World, "economy" | "sim">, p: Progress, carId: number, moving: boolean): boolean {
  const v = overhaulView(world, p, carId, moving);
  if (v.state !== "ready") return false;
  p.coins -= v.coins;
  world.economy.overhauls.set(carId, { grade: v.grade + 1, left: OVERHAUL_SECONDS });
  return true;
}

/** `seconds` of game time: engines in the works come out (their car ids returned, for the toast). Cheap: a few records. */
export function overhaulTick(world: Pick<World, "economy">, seconds: number): number[] {
  const out: number[] = [];
  for (const [carId, r] of world.economy.overhauls) {
    if (r.left <= 0) continue;
    r.left = Math.max(0, r.left - seconds);
    if (r.left === 0) out.push(carId);
  }
  return out;
}

/** Is any engine in the works (the second's tick has work)? */
export function anyInWorks(world: Pick<World, "economy">): boolean {
  for (const r of world.economy.overhauls.values()) if (r.left > 0) return true;
  return false;
}
