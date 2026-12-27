/**
 * Small words for the game's sentences: a list joined "a, b and c", a capital first letter. Before, the list was written
 * out in nine places (cards, toasts, research text, the town ledger, the map's place names).
 */

import { tr } from "../i18n";

/** "a", "a and b", "a, b and c" (`last`: the joining word, "or" for "a, b or c"). An empty list is "". */
export function listed(xs: readonly string[], last: "and" | "or" = "and"): string {
  if (xs.length <= 1) return xs[0] ?? "";
  const list = { list: xs.slice(0, -1).join(", "), last: xs[xs.length - 1] };
  return last === "or" ? tr("{list} or {last}", list) : tr("{list} and {last}", list);
}

/** The text with its first letter a capital. */
export function capital(s: string): string {
  return s.charAt(0).toUpperCase() + s.slice(1);
}
