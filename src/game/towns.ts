import { type Msg, msg } from "../i18n";
import type { CargoKind } from "../economy/cargo";
import { covers, minus, plus, times, total, type Bag } from "../economy/goods";
import { specialWants, type Specialised, type SpecialtyId } from "./specialty";
import { BANK_SHARE, smileShare } from "./places";

/**
 * Game mode's towns: what each wants, and how it grows. A table, so a new good or level is a row, not code. A level's
 * `wants` is what the town must receive (on top of earlier levels) to grow to the next; `houses` is how many buildings
 * it adds when it does.
 */
export interface TownLevel {
  readonly name: Msg;
  readonly wants: Bag;
  readonly houses: number;
}

export const TOWN_LEVELS: readonly TownLevel[] = [
  { name: msg("Hamlet"), wants: { planks: 4 }, houses: 2 },
  { name: msg("Village"), wants: { planks: 8 }, houses: 3 },
  // A town wants flour to become a city: the farm chain (Harvesters → Farming → Mills) is the mid-game.
  { name: msg("Town"), wants: { planks: 14, flour: 6 }, houses: 3 },
  // A city wants stone to grow on (quarries are researched at a school beside a city: its library wing).
  { name: msg("City"), wants: { planks: 22, flour: 12, stone: 10 }, houses: 4 },
];

/** The city's name with its stars, past the table (five at most). */
const STARRED: readonly Msg[] = [msg("City ★"), msg("City ★★"), msg("City ★★★"), msg("City ★★★★"), msg("City ★★★★★")];

/** Past the table, each level wants this much more than the one before: demand keeps rising. */
const GROWTH = 1.5;

/** Level `n` (0 = a hamlet), carrying on past the table. */
export function townLevel(n: number): TownLevel {
  if (n < TOWN_LEVELS.length) return TOWN_LEVELS[n];
  const last = TOWN_LEVELS[TOWN_LEVELS.length - 1];
  const beyond = n - TOWN_LEVELS.length + 1;
  // Phase C's goods: a city ★ wants iron and furniture to grow its second star (the foundry is learned at ★), and a
  // city ★★ tools too.
  const iron = beyond >= 1 ? { iron: Math.round(10 * GROWTH ** (beyond - 1)), furniture: Math.round(6 * GROWTH ** (beyond - 1)) } : {};
  const tools = beyond >= 2 ? { tools: Math.round(4 * GROWTH ** (beyond - 2)) } : {};
  return { name: STARRED[Math.min(beyond, STARRED.length) - 1], wants: { ...times(last.wants, GROWTH ** beyond), ...iron, ...tools }, houses: last.houses };
}

export interface TownStatus {
  /** 0 = hamlet. */
  level: number;
  name: Msg;
  /** What it wants to grow again, and how much of that it has had since it last grew. */
  wants: Bag;
  got: Bag;
  /** 0–1 toward the next level. */
  fill: number;
  /** What the city is known for, once it's picked (game/specialty.ts). */
  specialty?: SpecialtyId;
}

/**
 * What a town wants for level `n` with `smiles` (game/places.ts): each 😊 a twentieth less of every good, and `cut` a
 * share less again (the Cathedral's: game/grand.ts), rounded up, never less than one. `sp`: its specialty's good too.
 */
export function wantsWith(n: number, smiles = 0, cut = 0, sp?: Specialised): Bag {
  const own = specialWants(sp, n);
  const wants = own ? plus(townLevel(n).wants, { [own.kind]: own.n }) : townLevel(n).wants;
  if (smiles <= 0 && cut <= 0) return wants;
  // (A grand project's cut, the Cathedral's tenth, adds to the smiles': game/grand.ts.)
  const share = smileShare(smiles) - cut;
  const out: Bag = {};
  for (const k of Object.keys(wants) as (keyof Bag)[]) out[k] = Math.max(1, Math.ceil(wants[k]! * share - 1e-9));
  return out;
}

/**
 * Where a town stands, from everything it has received (and its smiles: what its places cut from each level's
 * wants). Pure: a save holds only what was received; smiles are read from the buildings standing.
 */
export function townStatus(received: Bag, smiles = 0, cut = 0, sp?: Specialised): TownStatus {
  let level = 0;
  let spent: Bag = {};
  for (;;) {
    const wants = wantsWith(level, smiles, cut, sp);
    const next = plus(spent, wants);
    if (!covers(received, next)) {
      const got: Bag = {};
      const over = minus(received, spent);
      for (const k of Object.keys(wants) as (keyof Bag)[]) got[k] = Math.min(over[k] ?? 0, wants[k]!);
      return { level, name: townLevel(level).name, wants, got, fill: total(got) / Math.max(1, total(wants)), ...(sp ? { specialty: sp.id } : {}) };
    }
    spent = next;
    level++;
  }
}

/** Buildings a town has gained by `level` (levels past the first each add theirs). */
export function housesBy(level: number): number {
  let n = 0;
  for (let k = 0; k < level; k++) n += townLevel(k).houses;
  return n;
}

/** Coins a town pays for one unit of each good it takes (the full price for what it wants now, half otherwise). */
export const PRICES: Bag = { planks: 4, log: 1, grain: 2, flour: 6, stone: 5, coal: 2, ore: 2, iron: 8, furniture: 12, tools: 14, milk: 5, bread: 12, fruit: 5, juice: 11, cheese: 13, icecream: 20, bricks: 12, autos: 24, fish: 7, oil: 7, water: 4, sugar: 4, jam: 14, chocolate: 18, flowers: 4, paint: 8, toys: 22, glass: 16, post: 8 };

/**
 * Everyday food (the dairy chain, the orchard, the juice works, the creamery, the ice cream factory, the harbours' fish,
 * and the goods chains' sugar, jam and chocolate): a town takes all a train brings, at any level, though no level asks
 * for it (`STAPLES`).
 */
export const FOODS: ReadonlySet<CargoKind> = new Set(["milk", "bread", "fruit", "juice", "cheese", "icecream", "fish", "sugar", "jam", "chocolate"]);

/**
 * Goods a town takes from trains though it doesn't need them to grow (spec 2026-11-27-towns-buy-what-they-need.md):
 * the ends of chains with no other use in a town, everyday food, new cars, oil and water, and toys, and the post. It
 * pays half the price for them (the post full: `FULL_PAY`). Everything else a town takes only while it needs it: for its
 * next level, its place under way, or its grand project's stage (`TownLife`'s `accepts`); the rest rides on, to a stop
 * that takes it (or a harbour, which buys anything). The town card's "Also buys" line and the News's first-of-a-good
 * milestone read this.
 */
export const STAPLES: ReadonlySet<CargoKind> = new Set([...FOODS, "autos", "oil", "water", "toys", "post"]);

/** Of the staples, what a town pays the full price for though it doesn't need it to grow: the post (src/game/post.ts). */
export const FULL_PAY: ReadonlySet<CargoKind> = new Set(["post"]);

/**
 * What a hamlet or a village pays for a plank it wants: more than a town does, so a new game's first coins come sooner
 * (QA P5: 48 coins at minute 15, short of Routes' 40 and a farm yard's 90).
 */
export const EARLY_PLANK_PRICE = 6;

/**
 * What a town (or a village) pays for flour: twice what a city does, so the mill's first flour pays its way sooner (QA:
 * coins sat at 0–57 from the mill's purchase, minute ~48, to ~75).
 */
export const EARLY_FLOUR_PRICE = 12;

/** Plots held from which each more costs a third more than the one before (`plotPrice`), and the first such price. */
export const DEAR_PLOTS = 13;
export const DEAR_PLOT_PRICE = 400;

/** What a town pays for one unit of `kind`, as it is now (a Market city: full price for food). */
export function payFor(kind: CargoKind, status: TownStatus): number {
  const price = kind === "planks" && status.level <= 1 ? EARLY_PLANK_PRICE : kind === "flour" && status.level <= 2 ? EARLY_FLOUR_PRICE : (PRICES[kind] ?? 0);
  return (status.wants[kind] ?? 0) > 0 || FULL_PAY.has(kind) || (status.specialty === "market" && FOODS.has(kind)) ? price : Math.ceil(price / 2);
}

/** Coins for a plot of the far shore, however much land the map has (spec 2026-12-24-far-shore.md). */
export const FAR_PLOT_PRICE = 600;

/**
 * Coins for the next plot of land: dearer the more land you have (a new game's land is four plots); with a bank, a
 * quarter less. From `DEAR_PLOTS` held on, a third dearer each (spec 2026-11-28-late-game-coin-sinks.md, E: land stays
 * a choice late, and a phone's map grows more slowly), to the nearest 10.
 */
export function plotPrice(plots: number, bank = false): number {
  const price = plots >= DEAR_PLOTS ? Math.round((DEAR_PLOT_PRICE * (4 / 3) ** (plots - DEAR_PLOTS)) / 10) * 10 : 60 + 30 * Math.max(0, plots - 4);
  // (A bank on the map: a quarter less, game/places.ts.)
  return bank ? Math.round(price * BANK_SHARE) : price;
}
