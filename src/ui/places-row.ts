import { GOODS_ICON, goodsName, type CargoKind } from "../economy/cargo";
import { kindsOf, type Bag } from "../economy/goods";
import type { PlaceRowView, PlaceTile } from "../game/place-row";
import { FAIR_FARE, type FairTile } from "../game/fairs";
import { tr } from "../i18n";
import { el } from "./dom";

/** What the rows' buttons do. */
export interface PlaceActions {
  build(id: string): void;
  stop(): void;
  treat(id: string): void;
  /** Hold a fair (game/fairs.ts). */
  fair(): void;
}

/** "10 🪵 6 🪨" (each good as count and icon, its name in the title). */
function goodsSpan(goods: Bag, got?: Bag): HTMLElement {
  const s = el("span", "place-goods");
  for (const k of kindsOf(goods)) {
    const g = el("span", "place-good", `${got ? `${Math.min(got[k] ?? 0, goods[k]!)}/` : ""}${goods[k]} ${GOODS_ICON[k as CargoKind]}`);
    g.title = goodsName(k as CargoKind);
    if (got && (got[k] ?? 0) >= goods[k]!) g.classList.add("done");
    s.append(g);
  }
  return s;
}

/** "+ 6 🪵": a price's goods, its plus kept with them when the button's words wrap. */
function plusGoods(goods: Bag): HTMLElement {
  const s = goodsSpan(goods);
  s.prepend("+");
  return s;
}

function tile(t: PlaceTile, onTap: (() => void) | null): HTMLElement {
  const box = el("div", `place-tile ${t.state}`);
  box.dataset.place = t.id;
  // (A row, as a grand project's: its picture, its name over what it does, and its button or note at the right.)
  const words = el("span", "place-words");
  words.append(el("b", "place-name", t.name), el("span", "place-blurb", t.blurb));
  box.append(el("span", "place-icon", t.icon), words);
  if (onTap) {
    const b = el("button", "place-btn");
    b.type = "button";
    b.dataset.place = t.id;
    b.append(document.createTextNode(t.note));
    // (Its goods on the button: "Build · 120 🪙 + 10 🪵 6 🪨".)
    if (kindsOf(t.goods).length > 0) b.append(" ", plusGoods(t.goods));
    b.addEventListener("click", (e) => {
      e.stopPropagation();
      onTap();
    });
    box.append(b);
  } else {
    const n = el("span", "place-note", t.note);
    if (t.state === "short" && kindsOf(t.goods).length > 0) n.append(" ", plusGoods(t.goods));
    box.append(n);
  }
  return box;
}

/**
 * Draw a town card's Places and Treats rows (`placeRow`, game/place-row.ts) at the end of `box` (the card's extra
 * part, after the ledger). Called only when the rows' key changes.
 */
export function drawPlaceRows(box: HTMLElement, v: PlaceRowView, on: PlaceActions): void {
  const sec = el("div", "places-sec");
  sec.dataset.section = "places";
  const head = el("div", "places-head");
  head.append(el("span", "places-title", tr("Places||a town's buildings, on its card")));
  const smiles = el("span", "places-smiles", "😊".repeat(v.smiles) + "◯".repeat(Math.max(0, v.cap - v.smiles)));
  smiles.title = tr("{n} of {cap} 😊: each one, 5% fewer goods to grow", { n: v.smiles, cap: v.cap });
  head.append(smiles);
  sec.append(head, el("p", "places-sub", v.needsHall ? tr("Build a town hall to plan this town's places.") : v.smileLine));
  // The place under way: its goods coming in, and a way to stop.
  if (v.plan) {
    const plan = el("div", "place-plan");
    plan.append(el("b", "place-plan-name", `${v.plan.icon} ${v.plan.stuck ? tr("{place}: waiting for room to build", { place: v.plan.name }) : tr("{place}: goods coming by train", { place: v.plan.name })}`), goodsSpan(v.plan.goods, v.plan.got));
    const stop = el("button", "place-stop", tr("Stop (coins back)"));
    stop.type = "button";
    stop.addEventListener("click", (e) => {
      e.stopPropagation();
      on.stop();
    });
    plan.append(stop);
    sec.append(plan);
  }
  const grid = el("div", "place-grid");
  for (const t of v.tiles) grid.append(tile(t, t.state === "build" ? () => on.build(t.id) : null));
  if (v.tiles.length > 0) sec.append(grid);
  box.append(sec);

  if (v.fair) box.append(fairRow(v.fair, on));
  if (!v.treats) return;
  const treats = el("div", "places-sec treats");
  treats.dataset.section = "treats";
  const th = el("div", "places-head");
  th.append(el("span", "places-title", tr("Treats")), el("span", "places-note", tr("just for fun")));
  treats.append(th, el("p", "places-sub", tr("Treats don't pay. They make a town look loved.")));
  const tg = el("div", "place-grid");
  for (const t of v.treats) tg.append(tile(t, t.state === "build" ? () => on.treat(t.id) : null));
  treats.append(tg);
  box.append(treats);
}

/** The town's fair: Hold a fair for its coins, or how it stands (on now, or the months till another). */
function fairRow(f: FairTile, on: PlaceActions): HTMLElement {
  const sec = el("div", "places-sec fair");
  sec.dataset.section = "fair";
  const head = el("div", "places-head");
  head.append(el("span", "places-title", tr("Fair")), el("span", "places-note", tr("once a year")));
  sec.append(head, el("p", "places-sub", tr("A month of bunting and stalls: riders here pay {times}×, and the town keeps a 😊 for the year.", { times: FAIR_FARE })));
  const t: PlaceTile = { id: "fair", name: tr("Town fair"), icon: "🎠", blurb: f.state === "on" ? tr("Stalls by the station, riders paying double") : tr("Bunting, a stall and an ice cream kiosk"), state: f.state === "hold" ? "build" : f.state === "short" ? "short" : f.state === "saving" ? "saving" : "built", coins: f.coins, goods: {}, note: f.note };
  const grid = el("div", "place-grid");
  grid.append(tile(t, f.state === "hold" ? () => on.fair() : null));
  sec.append(grid);
  return sec;
}
