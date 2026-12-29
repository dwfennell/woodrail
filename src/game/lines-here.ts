/**
 * "Lines here" on a place's card (a station's, a warehouse's, an industry's): one row per line that calls there, its
 * trains as chips, each its engine's name and its cars drawn small with their loads (the shared train strip,
 * src/game/train-strip.ts and src/ui/train-strip.ts); a train's chip opens what each car holds under the row. The
 * user, 2026-12-06: a warehouse with nine line pills, four of them with a train, and no way to tell which.
 *
 * Pure: the controller (`LinesViewController.showPlaceRoutes`) reads the game into these inputs when the card's key
 * changes, never per frame.
 */
import { lineLabel } from "./line-name";
import { goodsName, GOODS_ICON, type CargoKind } from "../economy/cargo";
import { carName, carriesAny, type StripCar } from "./train-strip";
import { RIDER_ICON } from "./train-summary";
import { tr, trn, mid } from "../i18n";

/** At most this many cars drawn in a train's chip, its engine included; more end in "+n" (a chip fits a phone's row). */
export const STRIP_CARS = 7;

export interface HereTrainIn {
  readonly engine: number;
  readonly name: string;
  /** Its cars in order, engines included (`stripCars`). */
  readonly cars: readonly StripCar[];
}

export interface HereLineIn {
  readonly id: number;
  readonly name: string;
  readonly colour: string;
  readonly stops: readonly { readonly depotId: number }[];
  readonly trains: readonly HereTrainIn[];
}

export interface HereTrain {
  readonly engine: number;
  readonly name: string;
  readonly cars: readonly StripCar[];
  /** "Ada: 4 cars", for the chip's title. */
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

/** "1 stop", "3 stops". */
export const stopsWords = (n: number): string => trn(n, "{n} stop", "{n} stops");

/** "No cars", "1 car", "4 cars" (past the engines). */
export const carsWords = (n: number): string => (n === 0 ? tr("No cars") : trn(n, "{n} car", "{n} cars"));

export function hereTrain(t: HereTrainIn): HereTrain {
  const n = t.cars.filter((c) => c.kind !== "engine").length;
  return { engine: t.engine, name: t.name, cars: t.cars, label: `${t.name}: ${carsWords(n)}` };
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
    const row: HereRow = { id: l.id, name: lineLabel(l.name), colour: l.colour, stops: stopsWords(l.stops.length), trains: l.trains.map(hereTrain) };
    (row.trains.length > 0 ? withTrains : none).push(row);
  }
  return [...withTrains, ...none];
}

/** One line of a train's detail: "Goods van", "🧰 6/8"; "Hopper", "Empty · carries 🪨 stone". */
export interface CarDetail {
  readonly name: string;
  readonly load: string;
  /** It holds something. */
  readonly full: boolean;
}

/**
 * Each car past the engines and what it holds now: "Goods van" "🧰 6/8"; an empty wagon, what it's set to carry
 * (`takes`: "Empty · carries 🪨 stone", "Empty · carries 🌾 🪨 and 2 more"); a coach, "🧑 3/6"; a car that carries nothing, "".
 */
export function carDetails(cars: readonly StripCar[], takes: (car: StripCar) => readonly CargoKind[]): CarDetail[] {
  return cars
    .filter((c) => c.kind !== "engine")
    .map((c) => {
      const name = carName(c.kind);
      if (!carriesAny(c)) return { name, load: "", full: false };
      if (c.kind === "passenger") return { name, load: `${RIDER_ICON} ${c.count}/${c.room}`, full: c.count > 0 };
      if (c.cargo && c.count > 0) return { name, load: `${GOODS_ICON[c.cargo]} ${c.count}/${c.room}`, full: true };
      const t = takes(c);
      if (t.length === 0) return { name, load: tr("Empty"), full: false };
      if (t.length === 1) return { name, load: tr("Empty · carries {goods}", { goods: `${GOODS_ICON[t[0]]} ${mid(goodsName(t[0]))}` }), full: false };
      // (The user: "+4" was cryptic. "and 4 more" says it's more goods it can carry.)
      const goods = t.slice(0, 2).map((k) => GOODS_ICON[k]).join(" ");
      return { name, load: t.length > 2 ? tr("Empty · carries {goods} and {n} more", { goods, n: t.length - 2 }) : tr("Empty · carries {goods}", { goods }), full: false };
    });
}
