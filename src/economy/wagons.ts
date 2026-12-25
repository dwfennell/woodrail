/**
 * Which wagon carries which goods, in the player's words: for the goods lines on industry, depot and town cards
 * ("🪨 Stone 3/12 · 🚃 Hopper"), a train standing at a place it can't load ("Needs a hopper for stone"), and the
 * tray's wagons ("Carries 🌾 grain, 🪨 stone…"). Read off `CARRIES`, the game's own rule (`canCarry`), so they never
 * disagree with what the cranes do. Pure, and asked when a card is drawn, never per frame.
 */
import type { CarKind } from "../sim";
import { CARRIES, GOODS_ICON, goodsName, type CargoKind } from "./cargo";
import { listed } from "../lib/words";
import { mid, type Msg, msg, say, tr } from "../i18n";

/** A wagon, drawn in the game's icon font (src/icons/u1F683-coach): one glyph for every kind, its name says which. */
export const WAGON_ICON = "🚃";

/**
 * Each wagon's name, short, as the Trains tray names it ("Flatbed wagon" → "Flatbed", "Milk tank wagon" → "Milk
 * tank"; "Tank wagon" keeps its "wagon": a tank alone could be anything).
 */
export const WAGON_NAME: Partial<Record<CarKind, Msg>> = {
  timber: msg("Flatbed"),
  hopper: msg("Hopper"),
  van: msg("Goods van"),
  tanker: msg("Milk tank"),
  reefer: msg("Cold van"),
  carrier: msg("Car carrier"),
  oiltank: msg("Tank wagon"),
  mailvan: msg("Mail van"),
  sortvan: msg("Sorting van"),
};

/** The wagons that carry `kind`, in the tray's order (most goods ride in one; cheese, fish, chocolate in two). */
export function wagonsFor(kind: CargoKind): CarKind[] {
  return (Object.entries(CARRIES) as [CarKind, readonly CargoKind[]][]).filter(([car, list]) => list.includes(kind) && WAGON_NAME[car]).map(([car]) => car);
}

/** Names joined for a line: "Hopper", "Goods van or Cold van", "A, B or C". */
function either(names: readonly string[]): string {
  return listed(names, "or");
}

/** The wagon (or wagons) that carry `kind`, by name: "Hopper", "Goods van or Cold van"; "" if nothing carries it. */
export function wagonWords(kind: CargoKind): string {
  return either(wagonsFor(kind).map((c) => say(WAGON_NAME[c]!)));
}

/** A goods line's wagon tag: "🚃 Hopper" ("" if nothing carries it: a good no train takes). */
export function wagonTag(kind: CargoKind): string {
  const w = wagonWords(kind);
  return w ? `${WAGON_ICON} ${w}` : "";
}

/** The wagon that carries `kind`, inside a sentence: "a hopper", "a goods van or cold van"; "" if nothing carries it. */
export function aWagonFor(kind: CargoKind): string {
  const wagon = either(wagonsFor(kind).map((c) => mid(say(WAGON_NAME[c]!))));
  // ("A"/"an" by the name's first letter: none starts with a vowel today, but a new wagon might.)
  return wagon && (/^[aeiou]/.test(wagon) ? tr("an {wagon}", { wagon }) : tr("a {wagon}", { wagon }));
}

/**
 * What a train that can't take `kind` needs, plainly: "Needs a hopper for stone", "Needs a goods van or cold van for
 * cheese".
 */
export function needsWagonText(kind: CargoKind): string {
  const goods = mid(goodsName(kind));
  const wagon = aWagonFor(kind);
  return wagon ? tr("Needs {wagon} for {goods}", { wagon, goods }) : tr("Nothing carries {goods}", { goods });
}

/** Everything a wagon carries, with its icons: "🌾 grain, 🪨 stone, ⚫ coal, ⛏️ ore" (the tray's card says it all). */
export function carriesLine(car: CarKind): string {
  return (CARRIES[car] ?? []).map((k) => `${GOODS_ICON[k]} ${mid(goodsName(k))}`).join(", ");
}
