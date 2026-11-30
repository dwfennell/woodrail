import type { CarKind, CarLook } from "../sim";
import type { PieceTypeId } from "../track";
import { ruleOf, type ThingId } from "../game/things";
import { pieceIcon, trainIcon } from "./icons";
import { TRAIN_ITEMS, trayKey } from "./tray-catalogue";

/** One thing a blueprint makes, as the Research picker's ticket shows it (`Station["makes"]`). */
export interface BlueprintMake {
  label: string;
  icon: string;
  picture?: string;
}

/** A car's tray picture's key: its tray card's on its own, in its own look (undefined if the tray has none). */
export function carPictureKey(kind: CarKind): string | undefined {
  const item = TRAIN_ITEMS.find((t) => t.kind === "train" && t.cars.length === 1 && t.cars[0] === kind && !t.looks?.length);
  return item && trayKey(item);
}

/** A look's tray card (the Metro train's: an engine and its cars, all in that look), if the tray has one. */
const lookItem = (look: CarLook) => TRAIN_ITEMS.find((t) => t.kind === "train" && t.looks?.[0] === look);

/**
 * A thing a blueprint unlocks, for its ticket: pieces (kits and industries among them) and props as their tray
 * pictures (a thing's id is its tray key), a car as its tray card's picture, a look (the Metro train) as its train's;
 * their drawings stand in till those are drawn. Every kind of `ThingId` is handled here: a look read as a car once
 * threw in the car's drawing, and the board, building the ticket before the web, showed nothing at all (2026-11-30).
 */
export function blueprintMake(id: ThingId): BlueprintMake {
  const label = ruleOf(id)?.label ?? id;
  if (id.startsWith("piece:")) return { label, icon: pieceIcon(id.slice(6) as PieceTypeId), picture: id };
  if (id.startsWith("prop:")) return { label, icon: `<span class="bp-pending"></span>`, picture: id };
  if (id.startsWith("look:")) {
    const item = lookItem(id.slice(5) as CarLook);
    const cars = item?.kind === "train" ? item.cars : (["engine"] as CarKind[]);
    return { label, icon: trainIcon(cars), ...(item ? { picture: trayKey(item) } : {}) };
  }
  const kind = id.slice(4) as CarKind;
  const picture = carPictureKey(kind);
  return { label, icon: trainIcon([kind]), ...(picture ? { picture } : {}) };
}
