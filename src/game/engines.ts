import { ENGINE_SPEED, type CarLook, type Train } from "../sim";
import { TOPPED_UP } from "../economy/kit-stops";
import { powerOf } from "./power";
import { gradeOf, graded, trainInWorks } from "./overhauls";
import type { World } from "./world";
import { msg, type Msg, say, tr } from "../i18n";

/**
 * Game mode's engines: each kind pulls so many cars, at its own speed, and gets going (and stops) at its own pace. Two
 * engines on a train pull both their loads, at the slower one's speed. A train too heavy for its engines won't move.
 */
export interface EngineKind {
  readonly label: Msg;
  /** Cars it can pull (engines aside). */
  readonly pulls: number;
  /** Top speed, against the classic engine's. */
  readonly speed: number;
  /** How quickly it gets going and stops, against the classic engine's. */
  readonly quick: number;
  /** Runs on power: at its speed with a spark (src/game/power.ts), at `STEAM`'s without. */
  readonly electric?: boolean;
  /** Has a cog under it: climbs a rack (`isRack`), where other trains stop short. */
  readonly rack?: boolean;
}

export const ENGINES: Partial<Record<CarLook, EngineKind>> = {
  classic: { label: msg("engine"), pulls: 4, speed: 1, quick: 1 },
  tank: { label: msg("tank engine"), pulls: 3, speed: 1, quick: 2 },
  goods: { label: msg("goods engine"), pulls: 8, speed: 0.8, quick: 0.7 },
  diesel: { label: msg("diesel"), pulls: 6, speed: 1.2, quick: 1 },
  electric: { label: msg("electric engine"), pulls: 6, speed: 1.4, quick: 1.2, electric: true },
  express: { label: msg("express engine"), pulls: 4, speed: 1.5, quick: 1 },
  // The rack's (spec 2026-11-04-rail-types.md): weak and slow, but it climbs.
  rack: { label: msg("rack engine"), pulls: 2, speed: 0.7, quick: 1.5, rack: true },
  // The metro train's motor car (src/game/metro.ts): quick, electric, two cars of its own.
  metro: { label: msg("metro train"), pulls: 2, speed: 1.3, quick: 1.5, electric: true },
  // The Royal Train's engine (a grand project's reward): the best passenger engine there is, faster than the express and
  // a car more than it (user request 2026-11-29, option A: about 2.3 times their best fare train an hour, not a printer).
  royal: { label: msg("royal engine"), pulls: 5, speed: 1.6, quick: 1.2 },
  // The Flyer's (a Workshop city's grand project): the fastest there is, past a fully overhauled express (1.5 × 1.21), and
  // never overhauled itself. Its riders pay less than the Royal Train's (`FLYER_FARE`): the two earn about the same an hour.
  flyer: { label: msg("Flyer engine"), pulls: 6, speed: 2, quick: 1.5 },
};

/** An engine's kind with its overhaul's grade (game/overhauls.ts): faster, a car more, quicker. */
const engineOf = (world: World, carId: number): EngineKind => graded(ENGINES[world.sim.lookOf(carId)] ?? ENGINES.classic!, gradeOf(world, carId));

/** An electric engine without a spark of power runs as this (the classic engine's speed and pace): slower, never stopped. */
export const STEAM: EngineKind = { label: msg("electric engine"), pulls: 6, speed: 1, quick: 1, electric: true };

/**
 * Does this engine run on a spark (src/game/power.ts)? The electric engine. (The metro train is electric too, but draws
 * its own coal from a power station as it runs, src/game/metro.ts, and stands while none has any: `metroStands`.)
 */
const onSparks = (world: World, carId: number): boolean => world.sim.lookOf(carId) === "electric";

/** An engine as it runs now: an electric one without a spark at steam speed. */
function runningAs(world: World, carId: number): EngineKind {
  return onSparks(world, carId) && !powerOf(world).engineOn(world, carId) ? graded(STEAM, gradeOf(world, carId)) : engineOf(world, carId);
}

/** Does this train stand for want of power: a metro train while no power station has coal? */
function metroStands(world: World, train: Train): boolean {
  return train.cars.some((c) => c.kind === "engine" && world.sim.lookOf(c.id) === "metro") && !powered(world);
}

/** What a train's engines can pull, how many cars it has (engines aside), and its engines. */
export function load(world: World, train: Train): { pulls: number; cars: number; engines: EngineKind[] } {
  const engines = train.cars.filter((c) => c.kind === "engine").map((c) => engineOf(world, c.id));
  return { pulls: engines.reduce((n, e) => n + e.pulls, 0), cars: train.cars.length - engines.length, engines };
}

/** Is a power station working (it has coal)? (Its sparks: src/game/power.ts.) */
export function powered(world: World): boolean {
  for (const d of world.economy.allDepots()) if (d.role === "power" && world.economy.working(d)) return true;
  return false;
}

/** A train with a caboose at its tail runs this much faster (#13). One counts; more don't add to it. */
export const CABOOSE_BONUS = 1.1;

/** Better boilers (research, tech-tree R1): every engine runs this much faster. On top of a caboose's. */
export const BOILERS_BONUS = 1.1;

/**
 * Has the train a caboose at its tail: an end car (the end away from its engines, whichever way it's going: the cars
 * run front first and turn round with it), and an engine to pull it? A caboose mid-train doesn't count.
 */
export function cabooseAtTail(train: Train): boolean {
  const cars = train.cars;
  if (cars.length < 2 || !cars.some((c) => c.kind === "engine")) return false;
  return cars[0].kind === "caboose" || cars[cars.length - 1].kind === "caboose";
}

/**
 * An engine's own speed as it runs now, against the classic's: its kind's (`runningAs`), `TOPPED_UP`'s bonus while
 * an engine service has it topped up (water or coal for steam, fuel for a diesel: src/economy/kit-stops.ts).
 */
export function engineSpeed(world: World, carId: number): number {
  // (A world with no economy, as some of the sim's tests make: never topped up.)
  return runningAs(world, carId).speed * ((world.economy?.kitStops.toppedUpFor(carId) ?? 0) > 0 ? TOPPED_UP.bonus : 1);
}

/**
 * How long (seconds of game time) an engine service's topping up keeps this train faster: the least left of its
 * topped-up engines, while the boost raises its slowest engine's speed; 0 when it doesn't (none is topped up, or an
 * engine that isn't holds the train back). For the engine card.
 */
export function toppedUpLeft(world: World, cars: readonly { id: number; kind: string }[]): number {
  let plain = Infinity;
  let boosted = Infinity;
  let left = Infinity;
  for (const c of cars) {
    if (c.kind !== "engine") continue;
    const base = runningAs(world, c.id).speed;
    const t = world.economy?.kitStops.toppedUpFor(c.id) ?? 0;
    plain = Math.min(plain, base);
    boosted = Math.min(boosted, t > 0 ? base * TOPPED_UP.bonus : base);
    if (t > 0) left = Math.min(left, t);
  }
  return boosted > plain ? left : 0;
}

/**
 * A train's top speed (mm/s): its slowest engine's (an electric one without a spark of power at steam speed, a topped
 * up one faster: `engineSpeed`), a tenth faster with a caboose at its tail, and a tenth again with Better boilers
 * learned (`boilers`); 0 if it's too heavy for its engines.
 */
export function topSpeed(world: World, train: Train, boilers = false): number {
  const l = load(world, train);
  if (l.engines.length === 0) return ENGINE_SPEED;
  if (l.cars > l.pulls) return 0;
  if (metroStands(world, train)) return 0;
  // (An engine in the works for its overhaul: the train stands till it's out.)
  if (trainInWorks(world, train)) return 0;
  let speed = Infinity;
  for (const c of train.cars) if (c.kind === "engine") speed = Math.min(speed, engineSpeed(world, c.id));
  return ENGINE_SPEED * speed * (cabooseAtTail(train) ? CABOOSE_BONUS : 1) * (boilers ? BOILERS_BONUS : 1);
}

/**
 * Why a train can't move at all (its top speed is 0): too heavy for its engines, or a metro train with no power; or
 * null. (An electric engine without a spark never stops: it runs at steam speed.)
 */
export function cantMove(world: World, train: Train): "too-heavy" | "no-power" | null {
  const l = load(world, train);
  if (l.engines.length === 0) return null;
  if (l.cars > l.pulls) return "too-heavy";
  if (metroStands(world, train)) return "no-power";
  return null;
}

/** How quickly a train gets going: its slowest engine's (an electric one without a spark at steam's pace). */
export function quickness(world: World, train: Train): number {
  let q = Infinity;
  for (const c of train.cars) if (c.kind === "engine") q = Math.min(q, runningAs(world, c.id).quick);
  return q === Infinity ? 1 : q;
}

/** "Too heavy: a tank engine pulls 3 cars, and this train has 5", or null if it can go. */
export function tooHeavy(world: World, train: Train): string | null {
  const l = load(world, train);
  if (l.engines.length > 0 && l.cars <= l.pulls && metroStands(world, train)) return tr("No power: a metro train runs while a power station has coal");
  if (l.engines.length === 0 || l.cars <= l.pulls) return null;
  if (l.engines.length > 1) return tr("Too heavy: its engines pull {pulls} cars, and this train has {cars}. Add an engine or take a car off", { pulls: l.pulls, cars: l.cars });
  return tr("Too heavy: {engine} pulls {pulls} cars, and this train has {cars}. Add an engine or take a car off", { engine: anEngine(l.engines[0].label), pulls: l.pulls, cars: l.cars });
}

/** "a tank engine", "an express engine". */
export function anEngine(label: Msg): string {
  return /^[aeiou]/.test(label) ? tr("an {engine}", { engine: say(label) }) : tr("a {engine}", { engine: say(label) });
}

/** May this train climb a rack: has it a rack engine (anywhere in it, pulling or pushing)? */
export function canRack(world: World, train: Train): boolean {
  return train.cars.some((c) => c.kind === "engine" && !!ENGINES[world.sim.lookOf(c.id)]?.rack);
}

/** "Can't climb the rack: …", for a train standing short of one (`Sim.rackHeld`). */
export const RACK_WAIT = msg("Can't climb the rack: add a rack engine, or go round by the ramps");

/** Game mode's engines on the sim (Sandbox: none, every engine alike, and any train climbs a rack). */
export function attachEngines(world: World, boilers: () => boolean = () => false): void {
  world.sim.topSpeed = (train) => topSpeed(world, train, boilers());
  world.sim.quickness = (train) => quickness(world, train);
  world.sim.mayRack = (train) => canRack(world, train);
}

export function detachEngines(world: World): void {
  world.sim.topSpeed = null;
  world.sim.quickness = null;
  world.sim.mayRack = null;
}
