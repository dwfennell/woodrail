/**
 * "Lines here" on a place's card (a station's, a warehouse's, an industry's): one row per line that calls there, its
 * trains as chips, each with its cars as a strip of icons; a train's chip opens what each car holds under the row. The
 * user, 2026-12-06: a warehouse with nine line pills, four of them with a train, and no way to tell which.
 *
 * Pure: the controller (`LinesViewController.showPlaceRoutes`) reads the game into these inputs when the card's key
 * changes, never per frame.
 */
import { CARGO, GOODS_ICON, type CargoKind } from "../economy/cargo";
import { WAGON_ICON, WAGON_NAME } from "../economy/wagons";
import type { CarKind } from "../sim";
import { RIDER_ICON } from "./train-summary";

/** An engine, in the game's icon font. */
export const ENGINE_ICON = "🚂";

/** At most this many cars past the engine are drawn in a train's chip; more say "+n" (two chips fit a phone's row). */
export const STRIP_CARS = 6;

/** A car of a train calling here: its kind, and the goods it's set to carry (switched on on its card). */
export interface HereCarIn {
  readonly id: number;
  readonly kind: CarKind;
  /** What it's set to carry; [] for an engine, a coach, or a car that carries nothing. */
  readonly takes: readonly CargoKind[];
  /** The goods on it now (a wagon; null or left out: empty). */
  readonly cargo?: CargoKind | null;
  /** Riders on it now (a coach). */
  readonly riders?: number;
}

export interface HereTrainIn {
  readonly engine: number;
  readonly name: string;
  readonly cars: readonly HereCarIn[];
}

export interface HereLineIn {
  readonly id: number;
  readonly name: string;
  readonly colour: string;
  readonly stops: readonly { readonly depotId: number }[];
  readonly trains: readonly HereTrainIn[];
}

/** One car in a train chip's strip: its icon, its name for the chip's title, and whether it holds anything. */
export interface StripCar {
  readonly icon: string;
  readonly name: string;
  readonly loaded: boolean;
}

export interface HereTrain {
  readonly engine: number;
  readonly name: string;
  /** The cars past the engines, at most `STRIP_CARS`. */
  readonly strip: readonly StripCar[];
  /** Cars past those drawn (0: all drawn). */
  readonly more: number;
  /** "Ada: 4 cars" for the chip's title and label. */
  readonly label: string;
}

export interface HereRow {
  readonly id: number;
  readonly name: string;
  readonly colour: string;
  /** Its stops: "3 stops". */
  readonly stops: string;
  readonly trains: readonly HereTrain[];
}

/** A car's name, as the tray names it: "Goods van", "Hopper", "Coach", "Engine". */
export function carName(kind: CarKind): string {
  if (kind === "engine") return "Engine";
  if (kind === "passenger") return "Coach";
  if (kind === "caboose") return "Caboose";
  if (kind === "cleaner") return "Cleaning wagon";
  if (kind === "crane") return "Breakdown crane";
  if (kind === "cage") return "Circus wagon";
  return WAGON_NAME[kind] ?? "Wagon";
}

/**
 * A car's icon in the strip: a wagon with goods on, those goods ("🧰"); empty, the one good it's set to carry, if
 * one; a coach, a rider; an engine, 🚂; any other (an empty wagon set to several goods, or none), the wagon.
 */
export function stripIcon(car: HereCarIn): string {
  if (car.kind === "engine") return ENGINE_ICON;
  if (car.kind === "passenger") return RIDER_ICON;
  if (car.cargo) return GOODS_ICON[car.cargo];
  if (car.takes.length === 1) return GOODS_ICON[car.takes[0]];
  return WAGON_ICON;
}

/** The car holds something: goods, or riders. */
export const carLoaded = (car: HereCarIn): boolean => !!car.cargo || (car.riders ?? 0) > 0;

/** "1 stop", "3 stops". */
export const stopsWords = (n: number): string => (n === 1 ? "1 stop" : `${n} stops`);

/** "No cars", "1 car", "4 cars" (past the engines). */
export const carsWords = (n: number): string => (n === 0 ? "No cars" : n === 1 ? "1 car" : `${n} cars`);

export function hereTrain(t: HereTrainIn): HereTrain {
  const cars = t.cars.filter((c) => c.kind !== "engine");
  const strip = cars.slice(0, STRIP_CARS).map((c) => ({ icon: stripIcon(c), name: carName(c.kind), loaded: carLoaded(c) }));
  return { engine: t.engine, name: t.name, strip, more: cars.length - strip.length, label: `${t.name}: ${carsWords(cars.length)}` };
}

/**
 * The rows: the lines calling at `depotId`, those with trains first (in the lines' own order), then those with none.
 * A line calling there twice is one row; its stops are all of them ("4 stops").
 */
export function linesHere(depotId: number, lines: Iterable<HereLineIn>): HereRow[] {
  const withTrains: HereRow[] = [];
  const none: HereRow[] = [];
  for (const l of lines) {
    if (!l.stops.some((s) => s.depotId === depotId)) continue;
    const row: HereRow = { id: l.id, name: l.name, colour: l.colour, stops: stopsWords(l.stops.length), trains: l.trains.map(hereTrain) };
    (row.trains.length > 0 ? withTrains : none).push(row);
  }
  return [...withTrains, ...none];
}

/** A car's load, as its train's detail says it. */
export interface CarLoadIn {
  readonly kind: CarKind;
  /** A wagon's goods (null: empty). */
  readonly cargo?: CargoKind | null;
  /** A wagon's goods, or a coach's riders. */
  readonly count?: number;
  /** A wagon's room, or a coach's seats. */
  readonly room: number;
  /** What it's set to carry. */
  readonly takes: readonly CargoKind[];
}

/** One line of a train's detail: "Goods van", "🧰 6/8"; "Hopper", "Empty · 🪨 stone". */
export interface CarDetail {
  readonly name: string;
  readonly load: string;
  /** It holds something. */
  readonly full: boolean;
}

/**
 * Each car past the engines and what it holds now: "Goods van" "🧰 6/8"; an empty wagon, what it waits for
 * ("Empty · 🪨 stone", "Empty · 🌾 🪨 +2"); a coach, "🧑 3/6"; a car that carries nothing, "".
 */
export function carDetails(cars: readonly CarLoadIn[]): CarDetail[] {
  return cars
    .filter((c) => c.kind !== "engine")
    .map((c) => {
      const name = carName(c.kind);
      if (c.kind === "passenger") return { name, load: `${RIDER_ICON} ${c.count ?? 0}/${c.room}`, full: (c.count ?? 0) > 0 };
      if (c.cargo && (c.count ?? 0) > 0) return { name, load: `${GOODS_ICON[c.cargo]} ${c.count}/${c.room}`, full: true };
      if (c.takes.length === 0) return { name, load: "", full: false };
      if (c.takes.length === 1) return { name, load: `Empty · ${GOODS_ICON[c.takes[0]]} ${CARGO[c.takes[0]].label.toLowerCase()}`, full: false };
      const shown = c.takes.slice(0, 2).map((k) => GOODS_ICON[k]);
      return { name, load: `Empty · ${shown.join(" ")}${c.takes.length > 2 ? ` +${c.takes.length - 2}` : ""}`, full: false };
    });
}
