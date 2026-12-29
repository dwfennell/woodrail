import { languageCode, mid, say, tr } from "../i18n";
import type { PieceTypeId } from "../track";
import { TRACK_ITEMS } from "../ui/tray-catalogue";

/**
 * A piece's name as the tray shows it, in lower case and for many ("long pieces", "curves", "switches"): "Out of …". In
 * another language, whose plurals aren't made by adding an "s", its label as it is ("Weiche").
 */
export function pieceName(type: PieceTypeId): string {
  const item = TRACK_ITEMS.find((i) => i.kind === "piece" && i.type === type && !i.auto);
  if (languageCode() !== "en") return item ? mid(say(item.label)) : tr("track");
  // (Lower case but for a letter that's a name of its own: "Y switches", "45° crossings".)
  const name = (item?.label ?? type).replace(/^([A-Z])(?=[a-z])/, (c) => c.toLowerCase()).replace(/ ([A-Z])(?=[a-z])/g, (_, c: string) => " " + c.toLowerCase());
  // "Out of switches", "Out of Y switches", "Out of crossings", "Out of curves"; a straight by its size: "long pieces".
  if (/switch$/.test(name)) return name + "es";
  if (/(curve|crossing|three-way|slip|bridge|ramp|buffer|turnback|riser|loop|wye|crossover|signal)$/.test(name)) return name + "s";
  return name + " pieces";
}

/** One piece's name as the tray shows it, with "a" or "an", in lower case: "a switch", "an S-curve"; "track" if it isn't on the tray. */
export function aPiece(type: PieceTypeId): string {
  if (type.startsWith("straight-")) return tr("a straight");
  const item = TRACK_ITEMS.find((i) => i.kind === "piece" && i.type === type && !i.auto);
  if (!item) return tr("track");
  if (languageCode() !== "en") return mid(say(item.label));
  const name = item.label.replace(/^([A-Z])(?=[a-z])/, (c) => c.toLowerCase()).replace(/ ([A-Z])(?=[a-z])/g, (_, c: string) => " " + c.toLowerCase());
  return `${/^[aeiou]/i.test(name) ? "an" : "a"} ${name}`;
}
