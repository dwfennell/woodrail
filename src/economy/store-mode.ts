/**
 * A warehouse's (a store's) own setting per good: what it lets trains leave there and take away (`StoreMode`,
 * `storeLetsIn`, `storeLetsOut`), the goods on its own list (`storeListed`), and its stock levels (`stockLevel`). A leaf: economy.ts re-exports it.
 */
import { CARGO, type CargoKind } from "./cargo";
import type { DepotState } from "./economy";

/**
 * What a warehouse lets trains do with a good (its card: a row per good, and one for any other): take it in and give it
 * out ("both", the default), only take it in ("in"), only give it out ("out"), or neither ("off"). It applies to every
 * train, beside a route stop's own Only drop / Only pick up: the stricter wins (`StopPlan.dropsAt` and `picksAt` say what
 * the route wants; the depot's mode is checked as the crane works: `takesNow`, `loadKind`).
 */
export type StoreMode = "both" | "in" | "out" | "off";

/** The store modes, in the order the card shows them. */
export const STORE_MODES: readonly StoreMode[] = ["both", "in", "out", "off"];

/** A depot's mode for this good: its own row's, or (not listed) its "Any other goods". */
export function storeModeOf(d: DepotState, kind: CargoKind): StoreMode {
  return d.modes[CARGO[kind].index] ?? d.others;
}

/** Does this depot's store mode let trains leave `kind` here? */
export function storeLetsIn(d: DepotState, kind: CargoKind): boolean {
  const m = storeModeOf(d, kind);
  return m === "both" || m === "in";
}

/** Does this depot's store mode let trains take `kind` away? */
export function storeLetsOut(d: DepotState, kind: CargoKind): boolean {
  const m = storeModeOf(d, kind);
  return m === "both" || m === "out";
}

/** A good on a warehouse's own list (its card shows a row for it even while it holds none). */
export function storeListed(d: DepotState, kind: CargoKind): boolean {
  return d.modes[CARGO[kind].index] !== null;
}

/** The stock level a store keeps of `kind` (`DepotState.stock`; 0: none). */
export function stockLevel(d: DepotState, kind: CargoKind): number {
  return d.stock[CARGO[kind].index];
}
