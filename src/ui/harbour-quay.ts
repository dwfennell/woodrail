import { goodsName } from "../economy/cargo";
import { mid, tr } from "../i18n";
import { CARGO, CARGO_KINDS, RECIPES, type CargoKind, type DepotState } from "../economy";
import type { Bag } from "../economy/goods";
import { glutShare } from "../game/harbours";
import { PRICES } from "../game/towns";

/**
 * A harbour card's goods (spec docs/superpowers/specs/2026-11-30-seaport-control.md §1): one row a good, in the standing
 * order's rows (main.ts `harbourOrder`), each with its price, import − / +, and last its Export switch. This module
 * holds what the rows need of the quay: which goods get a row, what a boat pays, the switch, and the counts in place.
 */

/**
 * The goods a harbour's card gives a row: those its boats sell (`forSale`), and those on its quay or kept (any good a
 * boat takes), in cargo order.
 */
export function harbourGoods(d: DepotState, forSale: readonly CargoKind[]): CargoKind[] {
  return CARGO_KINDS.filter((k) => forSale.includes(k) || (RECIPES.harbour.takes.includes(k) && (d.piles[CARGO[k].index] > 0 || (d.quayKeep & (1 << CARGO[k].index)) !== 0)));
}

/**
 * What the next boat pays for a load of `kind` now: half a town's price (a cargo ship, `ship`: all of it), less as the
 * harbour's market for it fills (`glut`, `boatPays`' rule), to the nearest coin.
 */
export function loadPays(kind: CargoKind, ship: boolean, glut: Bag | undefined): number {
  return Math.round((PRICES[kind] ?? 0) * glutShare(glut?.[kind] ?? 0) * (ship ? 1 : 0.5));
}

/**
 * The Export switch for one good (its row's last cell): the game's switch, its pill only (the column's head says
 * Export), on (green) while boats take the good; off, it's kept on the quay for trains and tugs. Its name says the good.
 */
export function exportToggle(kind: CargoKind, kept: boolean, toggle: (kind: CargoKind, keep: boolean) => void): HTMLButtonElement {
  const b = document.createElement("button");
  b.className = `chip toggle quay-export${kept ? "" : " active"}`;
  b.dataset.good = kind;
  b.setAttribute("role", "switch");
  b.setAttribute("aria-checked", String(!kept));
  b.setAttribute("aria-label", tr("Export {goods}", { goods: mid(goodsName(kind)) }));
  const pill = document.createElement("span");
  pill.className = "toggle-pill";
  b.append(pill);
  b.addEventListener("click", (e) => {
    e.stopPropagation();
    toggle(kind, !kept);
  });
  return b;
}

/** "6 on the quay" (none: ""), for a row's line under the good's name. */
export const onQuayText = (n: number): string => (n > 0 ? tr("{n} on the quay", { n }) : "");

/**
 * The rows' quay counts set to what's on the quay now, only those that changed (no DOM write when nothing did). The
 * counts change as cranes work, so they're set in place, not by making the rows again: a tap on a row being made
 * again would be lost.
 */
export function quayCounts(box: HTMLElement, on: (kind: CargoKind) => number): void {
  for (const e of box.querySelectorAll<HTMLElement>(".harbour-order-row .harbour-quay-n")) {
    const k = (e.closest(".harbour-order-row") as HTMLElement).dataset.good as CargoKind;
    const text = onQuayText(on(k));
    if (e.textContent !== text) e.textContent = text;
  }
}
