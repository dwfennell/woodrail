/**
 * Small questions about a train's cars, asked all over the game: which way its engines drive it, its length, the car
 * that names it, whether it has an engine. One copy each (before, the net drive alone was written out eleven times).
 */
import { CAR_SPECS, COUPLER_GAP } from "./cars";
import type { Train } from "./sim";

/** A train's net drive toward its front, from its engines' levers: + its front, − its back, 0 not at all. */
export function driveOf(t: Train): number {
  let net = 0;
  for (const car of t.cars) if (car.kind === "engine") net += car.lever * car.facing;
  return net;
}

/** A train's length (mm), buffer face to buffer face: its cars and the couplings between them. */
export function trainLength(t: Train): number {
  let len = 0;
  for (const c of t.cars) len += CAR_SPECS[c.kind].length;
  return len + COUPLER_GAP * Math.max(0, t.cars.length - 1);
}

/** A train's name for waits and cards: its first engine's car id (else its first car's; −1 with no cars). */
export function engineOf(t: Train): number {
  for (const c of t.cars) if (c.kind === "engine") return c.id;
  return t.cars[0]?.id ?? -1;
}

/** Has the train an engine? */
export function hasEngine(t: Train): boolean {
  for (const c of t.cars) if (c.kind === "engine") return true;
  return false;
}

/**
 * A train's stable key: its lowest engine car id (else, with no engine, its lowest car id). `Train.id` changes when a
 * train turns round, couples or splits; this doesn't: a turned train keeps its cars, a coupled one keeps the key of
 * the part with the lowest engine, and of a split the part with that engine keeps it. Car ids last across a save (v14),
 * so the key does too. Per-train state that must outlive those changes is kept by it (`Sim.held`, `crossClaims`,
 * `turnBlocked`, `endBehind`; the router's waits).
 */
export function trainKey(train: Train): number {
  let engine = -1;
  let any = -1;
  for (const c of train.cars) {
    if (c.kind === "engine" && (engine < 0 || c.id < engine)) engine = c.id;
    if (any < 0 || c.id < any) any = c.id;
  }
  return engine >= 0 ? engine : any;
}
