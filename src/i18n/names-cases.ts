/**
 * What every item of the tray and every piece is called and said to do, and the short lines made of their names, for
 * english.test.ts (as english-cases.ts, which has the sentences). Tests only.
 */
import { PROP_TABS } from "../catalogue/shelves";
import { CARGO_KINDS, type CargoKind } from "../economy";
import { describe as describeGoods } from "../economy/goods";
import { dateText, MONTH_S } from "../game/calendar";
import { stopsWords, carsWords, carDetails } from "../game/lines-here";
import { describeThings } from "../game/rewards";
import { THING_RULES, type ThingId } from "../game/things";
import { carName, carWords, type StripCar } from "../game/train-strip";
import { carLoadWords, speedWord, trainSummary } from "../game/train-summary";
import { CAR_SPECS, type CarKind } from "../sim";
import { type KitTypeId, KITS, PIECE_TYPES } from "../track";
import { blueprintMake } from "../ui/blueprint-makes";
import { engineKeyStat, pieceInfo, placeCardInfo, recipeWords, trayInfo } from "../ui/piece-info";
import { shelfItem, TRAY_TABS, trayKey, type TrayItem } from "../ui/tray-catalogue";
import { ENGINES } from "../game/engines";
import { RECIPES, type DepotRole } from "../economy";
import { machineName } from "../game/yard-machine-words";

/** (A model's name comes from the catalogue.) */
const MODEL = "Model" as TrayItem["label"];

export function namesCases(): Record<string, string> {
  const out: Record<string, string> = {};
  const add = (k: string, v: string) => void (out[k] = v);
  for (const t of PIECE_TYPES) {
    const i = pieceInfo(t);
    add(`piece ${t}`, `${i.name} | ${i.detail}`);
  }
  for (const [n, tab] of TRAY_TABS.entries()) {
    const items: TrayItem[] = tab.groups.flatMap((g) => g.items);
    for (const [k, i] of items.entries()) {
      const c = placeCardInfo(i);
      // (Its key is saved, as a favourite: it must never change with the language.)
      add(`tab ${n} ${tab.id} ${k}`, [trayKey(i), trayInfo(i).name, trayInfo(i).detail, c.name, c.detail, ...c.facts].join(" | "));
    }
  }
  for (const t of PROP_TABS) for (const s of t.shelves) for (const a of s.assets) {
    const i = trayInfo(shelfItem(a, MODEL));
    add(`prop ${a}`, `${i.name} | ${i.detail}`);
  }
  for (const id of Object.keys(THING_RULES) as ThingId[]) add(`thing ${id}`, `${blueprintMake(id).label} | ${describeThings([[id, 1]])} | ${describeThings([[id, 3]])}`);
  for (const [k, e] of Object.entries(ENGINES)) add(`engine ${k}`, `${engineKeyStat(e!)} | ${speedWord(e!.speed)}`);
  for (const r of Object.keys(RECIPES) as DepotRole[]) add(`recipe ${r}`, recipeWords(r));
  for (const k of Object.keys(KITS) as KitTypeId[]) add(`kit ${k}`, machineName(k));
  const bag = (n: number) => Object.fromEntries(CARGO_KINDS.map((k) => [k, n]));
  add("no goods", describeGoods({}));
  add("one of each", describeGoods(bag(1)));
  add("three of each", describeGoods(bag(3)));
  for (let m = 0; m < 12; m++) add(`month ${m}`, dateText(m * MONTH_S));
  for (const n of [0, 1, 4]) add(`counts ${n}`, `${stopsWords(n)} | ${carsWords(n)}`);
  const wagon = (cargo: CargoKind | null, count: number) => ({ kind: "wagon", cargo, count }) as const;
  const E = { kind: "engine" } as const;
  for (const [k, cars] of Object.entries({ none: [E], empty: [E, wagon(null, 0)], some: [E, wagon("log", 3), { kind: "coach", count: 2 } as const], many: [E, ...(["log", "coal", "ore", "iron", "milk"] as const).map((c) => wagon(c, 2))] }))
    for (const to of ["", "Ashby 3"]) for (const topped of [0, 100]) {
      const s = trainSummary(cars, 1.2, "Red line", to, topped);
      add(`summary ${k} ${to} ${topped}`, `${s.about} | ${s.load}`);
    }
  for (const room of [3, 5]) {
    for (const c of [wagon(null, 0), wagon("planks", 2)]) for (const carries of [[], ["log", "planks"] as const]) add(`wagon ${room} ${c.cargo} ${carries.length}`, carLoadWords(c, room, carries));
    for (const to of [undefined, "Ashby 3"]) add(`coach ${room} ${to}`, carLoadWords({ kind: "coach", count: 2, to }, room));
  }
  for (const kind of Object.keys(CAR_SPECS) as CarKind[]) {
    add(`car ${kind}`, carName(kind));
    for (const count of [0, 2]) for (const room of [0, 3]) {
      const c = { id: 1, kind, cargo: count ? "log" : null, count, room } as unknown as StripCar;
      add(`car ${kind} ${count} ${room}`, [carWords(c), ...[[], ["log"], ["log", "coal"], ["log", "coal", "ore", "iron"]].flatMap((t) => carDetails([c], () => t as CargoKind[]).map((d) => `${d.name}: ${d.load}`))].join(" | "));
    }
  }
  return out;
}
