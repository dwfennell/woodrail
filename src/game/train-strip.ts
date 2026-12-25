/**
 * A train as a strip of cars, for rows that show a train small: the line sheet's train rows and the depot card's
 * "Lines here" rows (one component for both, src/ui/train-strip.ts draws it). Pure: what each car is and what it holds,
 * read off the economy's own loads when a row is built (never per frame), with a key that changes only when a car or
 * its load does.
 */
import { goodsName, GOODS_ICON, type CargoKind } from "../economy/cargo";
import { WAGON_NAME } from "../economy/wagons";
import type { CarKind } from "../sim/cars";
import { RIDER_ICON } from "./train-summary";
import { msg, say, tr } from "../i18n";

/** One car of a train, small. */
export interface StripCar {
  id: number;
  kind: CarKind;
  /** A wagon's goods (null: empty, or a car that carries none). */
  cargo: CargoKind | null;
  /** A wagon's units, or a coach's riders. */
  count: number;
  /** What it holds at most: a wagon's room, a coach's seats; 0 for an engine and cars that carry nothing. */
  room: number;
}

/** What the strip reads a train's loads from (the economy, in the game; plain objects in tests). */
export interface StripSource {
  cargoOf(carId: number): { kind: CargoKind | null; count: number };
  ridersOf(carId: number): { count: number };
  /** A coach's seats (null: no coaches in this game). */
  seatsOf: ((carId: number) => number) | null;
  wagonCapacity: number;
}

/** Cars that carry nothing: an engine, the caboose, the track cleaner, the breakdown crane, the circus cage. */
const CARRIES_NOTHING: ReadonlySet<CarKind> = new Set<CarKind>(["engine", "caboose", "cleaner", "crane", "cage"]);

/** A train's cars, in order, as the strip shows them. */
export function stripCars(cars: readonly { id: number; kind: CarKind }[], src: StripSource): StripCar[] {
  return cars.map((c) => {
    if (c.kind === "passenger") return { id: c.id, kind: c.kind, cargo: null, count: src.ridersOf(c.id).count, room: src.seatsOf?.(c.id) ?? 0 };
    if (CARRIES_NOTHING.has(c.kind)) return { id: c.id, kind: c.kind, cargo: null, count: 0, room: 0 };
    const load = src.cargoOf(c.id);
    return { id: c.id, kind: c.kind, cargo: load.count > 0 ? load.kind : null, count: load.count > 0 ? load.count : 0, room: src.wagonCapacity };
  });
}

/** A key for a strip: the same while no car is added, taken off or loaded differently. */
export function stripKey(cars: readonly StripCar[]): string {
  let k = "";
  for (const c of cars) k += `${c.id}${c.kind[0]}${c.cargo ?? ""}${c.count}/${c.room},`;
  return k;
}

/** A car's name, short: "Engine", "Flatbed", "Coach", "Caboose". */
export function carName(kind: CarKind): string {
  if (kind === "engine") return tr("Engine");
  if (kind === "passenger") return tr("Coach");
  if (kind === "caboose") return tr("Caboose");
  if (kind === "cleaner") return tr("Track cleaner");
  if (kind === "crane") return tr("Breakdown crane");
  if (kind === "cage") return tr("Circus cage");
  return say(WAGON_NAME[kind] ?? msg("Wagon"));
}

/** Does this car carry anything (goods or riders)? */
export const carriesAny = (c: StripCar): boolean => c.room > 0;

/** A car's load on its badge, short: "🪵3", "🧑2"; "" when empty or it carries nothing. */
export function loadBadge(c: StripCar): string {
  if (c.count <= 0) return "";
  if (c.kind === "passenger") return `${RIDER_ICON}${c.count}`;
  return c.cargo ? `${GOODS_ICON[c.cargo]}${c.count}` : "";
}

/** A car and its load, in words: "Flatbed: 🪵 Logs 2 of 3", "Coach: 🧑 3 of 6 seats", "Hopper: empty", "Engine". */
export function carWords(c: StripCar): string {
  const name = carName(c.kind);
  if (!carriesAny(c)) return name;
  if (c.kind === "passenger") return `${name}: ${RIDER_ICON} ${tr("{n} of {room} seats", { n: c.count, room: c.room })}`;
  if (!c.cargo || c.count <= 0) return tr("{wagon}: empty", { wagon: name });
  return `${name}: ${GOODS_ICON[c.cargo]} ${tr("{goods} {n} of {room}", { goods: goodsName(c.cargo), n: c.count, room: c.room })}`;
}

/** How full a train is: units aboard and room, over the cars that carry anything. */
export function fullness(cars: readonly StripCar[]): { aboard: number; room: number } {
  let aboard = 0;
  let room = 0;
  for (const c of cars)
    if (carriesAny(c)) {
      aboard += c.count;
      room += c.room;
    }
  return { aboard, room };
}
