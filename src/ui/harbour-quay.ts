import { CARGO, CARGO_KINDS, RECIPES, type CargoKind, type DepotState } from "../economy";
import { GOODS_ICON } from "../economy/cargo";
import type { Bag } from "../economy/goods";
import { glutShare } from "../game/harbours";
import { PRICES } from "../game/towns";

/**
 * A harbour card's quay rows (spec docs/superpowers/specs/2026-11-30-seaport-control.md §1): one row a good on the quay
 * (or kept, or on order: `also`), each with what's there, what a boat pays a load now, and its Export / Keep toggle.
 * Goods with nothing there and not kept get no row, so the card stays short.
 */
export interface QuayRowsView {
  /** The goods a row is shown for, in cargo order. */
  goods: CargoKind[];
  /** Units of each on the quay. */
  on: (kind: CargoKind) => number;
  /** Is it kept (its boats leave it)? */
  kept: (kind: CargoKind) => boolean;
  /** What a boat pays a load of it now (its market's glut counted), in coins. */
  pays: (kind: CargoKind) => number;
  /** The toggle tapped: keep it (true) or export it again (false). */
  toggle: (kind: CargoKind, keep: boolean) => void;
}

/** The goods a harbour's card shows a quay row for: what's on its quay, what it keeps, and `also` (on order). */
export function quayGoods(d: DepotState, also: readonly CargoKind[] = []): CargoKind[] {
  return CARGO_KINDS.filter((k) => RECIPES.harbour.takes.includes(k) && (d.piles[CARGO[k].index] > 0 || (d.quayKeep & (1 << CARGO[k].index)) !== 0 || also.includes(k)));
}

/**
 * What the next boat pays for a load of `kind` now: half a town's price (a cargo ship, `ship`: all of it), less as the
 * harbour's market for it fills (`glut`, `boatPays`' rule), to the nearest coin.
 */
export function loadPays(kind: CargoKind, ship: boolean, glut: Bag | undefined): number {
  return Math.round((PRICES[kind] ?? 0) * glutShare(glut?.[kind] ?? 0) * (ship ? 1 : 0.5));
}

/**
 * A key for what the rows are made of (the goods, kept or not, the price): made again only when it changes. The counts
 * on the quay change as cranes work, so they're set in place (`quayCounts`), not by making the rows again (a tap on a
 * row being made again would be lost).
 */
export function quayKey(v: Pick<QuayRowsView, "goods" | "kept" | "pays">): string {
  return v.goods.map((k) => `${k}:${v.kept(k) ? 1 : 0}:${v.pays(k)}`).join();
}

/** What's on the quay of each good, as its row says it ("4\uE000 planks"). */
const countText = (k: CargoKind, n: number) => `${n}${GOODS_ICON[k]} ${CARGO[k].label.toLowerCase()}`;

/** The rows' counts set to what's on the quay now (only those that changed: no DOM write when nothing did). */
export function quayCounts(box: HTMLElement, on: (kind: CargoKind) => number): void {
  for (const e of box.querySelectorAll<HTMLElement>(".quay-row .quay-good")) {
    const k = (e.parentElement as HTMLElement).dataset.good as CargoKind;
    const text = countText(k, on(k));
    if (e.textContent !== text) e.textContent = text;
  }
}

/**
 * The Export switch for one good (its row's last cell): on (the game's switch, green) while boats take it; off, it's
 * kept on the quay for trains and tugs. Its name says the good, as a switch's label alone ("Export") would not.
 */
export function exportToggle(kind: CargoKind, kept: boolean, toggle: (kind: CargoKind, keep: boolean) => void): HTMLButtonElement {
  const b = document.createElement("button");
  b.className = `chip text toggle quay-export${kept ? "" : " active"}`;
  b.dataset.good = kind;
  b.setAttribute("role", "switch");
  b.setAttribute("aria-checked", String(!kept));
  b.setAttribute("aria-label", `Export ${CARGO[kind].label.toLowerCase()}`);
  const label = document.createElement("span");
  label.className = "toggle-label";
  label.textContent = "Export";
  const pill = document.createElement("span");
  pill.className = "toggle-pill";
  b.append(label, pill);
  b.addEventListener("click", (e) => {
    e.stopPropagation();
    toggle(kind, !kept);
  });
  return b;
}

/** The rows, under a heading line ("On the quay"). Empty goods: null (no rows to show). */
export function quayRows(v: QuayRowsView): HTMLElement | null {
  if (v.goods.length === 0) return null;
  const box = document.createElement("div");
  box.className = "harbour-quay";
  const head = document.createElement("div");
  head.className = "harbour-quay-line";
  head.textContent = v.goods.some((k) => v.kept(k)) ? "On the quay: boats take only what's set to Export; the rest waits for trains and tugs" : "On the quay: boats take it all (switch Export off to keep a good for trains and tugs)";
  box.append(head);
  for (const k of v.goods) {
    const row = document.createElement("div");
    row.className = "quay-row";
    row.dataset.good = k;
    const what = document.createElement("span");
    what.className = "quay-good";
    what.textContent = countText(k, v.on(k));
    const pays = document.createElement("span");
    pays.className = "quay-pays";
    pays.innerHTML = `${v.pays(k)}<i class="coin-dot" aria-label="coins a load"></i>`;
    row.append(what, pays, exportToggle(k, v.kept(k), v.toggle));
    box.append(row);
  }
  return box;
}
