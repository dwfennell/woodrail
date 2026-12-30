import { type Msg, msg, say, tr } from "../i18n";
import type { CargoKind } from "../economy/cargo";
import type { Bag } from "../economy/goods";
import type { Town } from "../landscape";
import { isEngineThing, ruleOf, type ThingId } from "./things";
import type { World } from "./world";

/**
 * What a city is known for (the user, 2026-12-24; spec docs/superpowers/specs/2026-12-24-city-specialties.md). A City ★
 * picks one specialty on its card, for good. From then on:
 * - each star it grows asks for one of its own goods besides the usual ones (`specialWants`), in turn, so chains no
 *   city needed have a use;
 * - it does something for the railway (its `perk`), the same however many cities share it;
 * - it can host its own grand project (`Grand.city`, game/grand.ts).
 * A city that hasn't picked grows as ever. Picking never takes a level away: what it adds is asked from the level the
 * city was at (`from`), and the levels under it want what they did. `Economy.specialties` holds the picks, saved.
 */

export type SpecialtyId = "market" | "workshop" | "resort" | "university" | "port";

/** A town's pick: what, and its level then. */
export interface Specialised {
  readonly id: SpecialtyId;
  readonly from: number;
}

export interface Specialty {
  readonly id: SpecialtyId;
  /** "Market": a "Market city". */
  readonly name: Msg;
  /** "Market city", as a title; and "a Market city", in a sentence. */
  readonly city: Msg;
  readonly aCity: Msg;
  readonly icon: string;
  /** Its goods, asked for a star each, in turn (the easiest first). */
  readonly goods: readonly CargoKind[];
  /** What it does, in a line, and in a few words. */
  readonly perk: Msg;
  readonly short: Msg;
}

export const SPECIALTIES: readonly Specialty[] = [
  { id: "market", name: msg("Market"), city: msg("Market city"), aCity: msg("a Market city"), icon: "🥖", goods: ["bread", "cheese", "jam"], perk: msg("It pays full price for every food (other towns pay half)"), short: msg("Full price for all food") },
  { id: "workshop", name: msg("Workshop"), city: msg("Workshop city"), aCity: msg("a Workshop city"), icon: "🔧", goods: ["tools", "paint", "glass"], perk: msg("Engines and wagons cost you a third less to make"), short: msg("Cheaper engines and wagons") },
  { id: "resort", name: msg("Resort"), city: msg("Resort city"), aCity: msg("a Resort city"), icon: "🍦", goods: ["juice", "icecream", "chocolate"], perk: msg("Twice as many riders come to its stations"), short: msg("Twice the riders") },
  { id: "university", name: msg("University"), city: msg("University city"), aCity: msg("a University city"), icon: "🎓", goods: ["furniture", "glass", "paint"], perk: msg("Your schools study half as fast again"), short: msg("Faster research") },
  { id: "port", name: msg("Port"), city: msg("Port city"), aCity: msg("a Port city"), icon: "⚓", goods: ["fish", "oil", "autos"], perk: msg("Boats pay half as much again for what they take from your harbours"), short: msg("Boats pay more") },
];

const BY_ID = new Map<string, Specialty>(SPECIALTIES.map((s) => [s.id, s]));
export const specialtyOf = (id: string | undefined): Specialty | undefined => (id === undefined ? undefined : BY_ID.get(id));
/** "a Market city", in a sentence. */
export const aCityOf = (id: string | undefined): string => {
  const s = specialtyOf(id);
  return s ? say(s.aCity) : "";
};

/** The town level a city picks at: City ★ (as grand projects: `GRAND_LEVEL`). */
export const SPECIALTY_LEVEL = 4;

/** A star's want of its specialty's good: 6 at the first, half again each star (as furniture's: `townLevel`). */
const FIRST_WANT = 6;
const WANT_GROWTH = 1.5;

/** What level `n` of a town with this pick wants besides the usual (null: nothing). */
export function specialWants(sp: Specialised | undefined, n: number): { kind: CargoKind; n: number } | null {
  const s = specialtyOf(sp?.id);
  if (!s || n < sp!.from) return null;
  return { kind: s.goods[(n - sp!.from) % s.goods.length], n: Math.round(FIRST_WANT * WANT_GROWTH ** Math.max(0, n - SPECIALTY_LEVEL)) };
}

type Picks = { economy: Pick<World["economy"], "specialties"> };

/** Is any city on the map this one? (Its perk for the whole railway: once, however many are.) */
export function anyCity(world: Picks, id: SpecialtyId): boolean {
  for (const s of world.economy.specialties.values()) if (s.id === id) return true;
  return false;
}

// ---- perks ---------------------------------------------------------------------------------------------------

/** A Workshop city's: engines and wagons cost this share. */
export const WORKSHOP_COST = 2 / 3;
/** A Resort's: this much more often, over plain, people come to its stations (added to the base, as `grandRiders`). */
export const RESORT_RIDERS = 1;
/** A University city's: study goes this many times as fast. */
export const UNIVERSITY_STUDY = 1.5;
/** A Port's: boats pay this many times as much. */
export const PORT_PAYS = 1.5;

export const specialtyRiders = (world: Picks, townId: number): number => (world.economy.specialties.get(townId)?.id === "resort" ? RESORT_RIDERS : 0);
export const portPays = (world: Picks): number => (anyCity(world, "port") ? PORT_PAYS : 1);

/** What thing `id` costs to make on this map (`world`; none given: anywhere): its rule's, an engine or a wagon less with a Workshop city. */
export function priceOf(world: Picks | undefined, id: ThingId): { cost: Bag; coins: number } {
  const rule = ruleOf(id);
  const cost: Bag = rule?.cost ?? {};
  const coins = rule?.coins ?? 0;
  if (!(id.startsWith("car:") || isEngineThing(id)) || !world || !anyCity(world, "workshop")) return { cost, coins };
  const less: Bag = {};
  for (const k of Object.keys(cost) as CargoKind[]) less[k] = Math.max(1, Math.round(cost[k]! * WORKSHOP_COST));
  return { cost: less, coins: Math.round(coins * WORKSHOP_COST) };
}

// ---- picking -------------------------------------------------------------------------------------------------

/** Does a harbour stand nearer this town than any other (a Port's)? */
export function hasHarbour(world: Pick<World, "economy" | "layout" | "landscape">, town: Town): boolean {
  for (const d of world.economy.allDepots()) {
    const at = d.role === "harbour" ? world.layout.getPiece(d.pieceId)?.pose : undefined;
    if (!at) continue;
    const far = (t: Town) => Math.hypot(t.centre.x - at.x, t.centre.z - at.z);
    if (world.landscape.towns.every((t) => t.id === town.id || far(t) >= far(town))) return true;
  }
  return false;
}

/** Why `town` at `level` can't be this now (null: it can). */
export function specialtyWhy(world: Pick<World, "economy" | "layout" | "landscape">, town: Town, level: number, id: SpecialtyId): string | null {
  if (level < SPECIALTY_LEVEL) return tr("When it's a City ★");
  if (world.economy.specialties.has(town.id)) return tr("It's picked already");
  if (id === "port" && !hasHarbour(world, town)) return tr("Needs a harbour by this city");
  return null;
}

/** Make `town` this kind of city, for good. False if it can't be. (Its wants change: `TownLife.rewardsChanged`.) */
export function specialise(world: Pick<World, "economy" | "layout" | "landscape">, town: Town, level: number, id: SpecialtyId): boolean {
  if (specialtyWhy(world, town, level, id) !== null) return false;
  world.economy.specialties.set(town.id, { id, from: level });
  return true;
}
