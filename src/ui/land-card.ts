import { msg, type Msg, say, tr } from "../i18n";
import type { LandFact } from "../game/map-sites";

/**
 * The land card (hud.ts's `landCard`), in one of two jobs:
 *
 * - Add land: the plot chosen (what's on it, each with why it's worth having), its price stamped against the coins you
 *   have, and Add this land painted green; before one's chosen, the next plot's price.
 * - Game mode's Raise or Lower tool (the tray's Landscaping shelf): a step's price from each level, then the square
 *   chosen, its level as pegs, a step's price, and (lowering) the steps and coins to flat; Raise it / Lower it pays.
 *
 * Built only when the view changes (`landCardKey`), never per frame.
 */

export type LandJob = "add" | "raise" | "lower";

/** A square chosen to raise or lower: its level, a step's price, and (lowering) the coins to make it flat. */
export interface LandSquare {
  height: number;
  price: number;
  total: number;
}

export interface LandView {
  job: LandJob;
  /** Coins in hand (Game mode; null in Sandbox, where land is free). */
  coins: number | null;
  /** A line under the rest: what to tap, or why not. */
  note: string | null;
  /** Add land: the plot chosen, or null. */
  plot: { facts: readonly LandFact[]; hidden: boolean } | null;
  /** Add land: the next plot's price (Game mode). */
  price: number | null;
  /** Raise or Lower: the square chosen, if it can be. */
  square: LandSquare | null;
  /** Raise or Lower: a step's price from level 1, 2 and 3 (down), or to them (up). */
  steps: readonly number[];
}

/** What the card's buttons do (each button's `data-act`). */
export type LandAct = "buy" | "shape" | "done";

/** Coins as the top bar writes them: 12k, not 12345. */
export function coinsText(n: number): string {
  return n >= 10000 ? `${Math.floor(n / 1000)}k` : String(n);
}

/** A key of what the card shows: the same key, nothing to build. */
export const landCardKey = (v: LandView): string => JSON.stringify(v);

const TITLES: Record<LandJob, Msg> = { add: msg("Add land"), raise: msg("Raise land"), lower: msg("Lower hills") };

const el = <K extends keyof HTMLElementTagNameMap>(tag: K, cls = "", text = ""): HTMLElementTagNameMap[K] => {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text) e.textContent = text;
  return e;
};

const act = (label: string, a: LandAct, cls: string, title: string, disabled = false): HTMLButtonElement => {
  const b = el("button", `chip text ${cls}`.trim(), label);
  b.type = "button";
  b.dataset.act = a;
  b.title = title;
  b.disabled = disabled;
  return b;
};

const capital = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

/** One maple row: an icon, the thing, and why it's worth having. */
function factRow(icon: string, text: string, why: string | null): HTMLElement {
  const li = el("li", "land-fact");
  li.append(el("span", "land-fact-icon", icon));
  const words = el("span", "land-fact-words");
  words.append(el("b", "", capital(text)));
  if (why) words.append(el("span", "land-fact-why", why));
  li.append(words);
  return li;
}

/** The price stamped in gold (unless `stamp` is false: shown already) beside the coins you have, or, short, how many more in red. */
function ledger(price: number | null, coins: number | null, next: boolean, stamp = true): HTMLElement | null {
  if (coins === null) return null;
  const row = el("div", "land-ledger");
  if (price !== null && stamp) row.append(el("span", "land-stamp land-price", next ? tr("Next plot {price}🪙", { price }) : `${price}🪙`));
  const short = price !== null && coins < price;
  row.append(el("span", `land-stamp ${short ? "land-short" : "land-have"}`, short ? tr("You have {coins}🪙: {short} more", { coins: coinsText(coins), short: price - coins }) : tr("You have {coins}🪙", { coins: coinsText(coins) })));
  return row;
}

/** Fill the card (its children replaced) from a view. */
export function renderLandCard(card: HTMLElement, v: LandView): void {
  card.replaceChildren();
  card.dataset.job = v.job;
  const head = el("div", "card-title land-title");
  if (v.job !== "add") head.append(el("span", "land-title-icon", v.job === "raise" ? "⬆️" : "⬇️"));
  head.append(say(TITLES[v.job]));
  card.append(head);

  const body = el("div", "land-body");
  const actions = el("div", "card-row land-actions");
  actions.append(act(tr("Done"), "done", "land-done", v.job === "add" ? tr("Stop adding land") : v.job === "raise" ? tr("Put the Raise tool away") : tr("Put the Lower tool away")));
  let owed: number | null = null;

  if (v.job === "add") {
    if (v.plot) {
      const list = el("ul", "land-text land-facts");
      list.setAttribute("aria-label", tr("On this plot"));
      for (const f of v.plot.facts) list.append(factRow(f.icon, f.text, f.why));
      if (v.plot.facts.length === 0) list.append(factRow("🌳", tr("open countryside"), tr("Room to build")));
      if (v.plot.hidden) list.append(factRow("❔", tr("something lies hidden here"), tr("Lay track to it to find out")));
      body.append(list);
    }
    const l = ledger(v.price, v.coins, !v.plot);
    if (l) body.append(l);
    if (v.plot) {
      owed = v.price;
      const short = v.coins !== null && v.price !== null && v.coins < v.price;
      actions.append(act(v.price !== null ? tr("Add this land · {price}🪙", { price: v.price }) : tr("Add this land"), "buy", "primary land-go", short ? tr("Not enough coins yet: towns pay for deliveries") : tr("Add the chosen plot to your land"), short));
    }
  } else {
    const up = v.job === "raise";
    body.append(v.square ? squareTile(v.square, up) : stepPrices(v.steps, up));
    const l = ledger(v.square?.price ?? null, v.coins, false, false);
    if (l) body.append(l);
    if (v.square) {
      owed = v.square.price;
      const short = v.coins !== null && v.coins < v.square.price;
      actions.append(
        act(
          up ? tr("Raise it · {price}🪙", { price: v.square.price }) : tr("Lower it · {price}🪙", { price: v.square.price }),
          "shape",
          "primary land-go",
          short ? tr("Not enough coins yet") : up ? tr("Raise this square a step (the coins are spent: not undoable)") : tr("Lower this square a step (the coins are spent: not undoable)"),
          short,
        ),
      );
    }
  }
  // Short of coins for what's chosen: where coins come from.
  const note = v.note ?? (v.coins !== null && owed !== null && v.coins < owed ? tr("Not enough coins yet: towns pay for deliveries.") : null);
  if (note) body.append(el("div", "land-note", note));
  card.append(body, actions);
}

/** "Flat → level 1", "Level 2 → 3", "Level 1 → flat". */
function stepWords(from: number, to: number): string {
  if (from === 0) return tr("Flat → level {to}", { to });
  return to === 0 ? tr("Level {from} → flat", { from }) : tr("Level {from} → {to}", { from, to });
}

/** A step's price from each level (down) or to it (up). */
function stepPrices(steps: readonly number[], up: boolean): HTMLElement {
  const row = el("div", "land-steps");
  row.setAttribute("aria-label", up ? tr("A step up costs") : tr("A step down costs"));
  steps.forEach((price, k) => {
    const s = el("span", "land-step");
    s.append(el("span", "land-step-level", up ? stepWords(k, k + 1) : stepWords(k + 1, k)), el("b", "", `${price}🪙`));
    row.append(s);
  });
  return row;
}

/** The square chosen: its level as pegs (the one a step adds or takes off ringed), a step's price, what's left. */
function squareTile(s: LandSquare, up: boolean): HTMLElement {
  const tile = el("div", "land-square");
  const pegs = el("span", "land-pegs");
  pegs.setAttribute("aria-hidden", "true");
  // (Up: the next level's hole ringed; down: the top peg.)
  const marked = up ? s.height + 1 : s.height;
  for (let k = 3; k >= 1; k--) pegs.append(el("i", k === marked ? (up ? "next" : "top") : k <= s.height ? "on" : ""));
  const words = el("span", "land-fact-words land-square-words");
  words.append(el("b", "", stepWords(s.height, up ? s.height + 1 : s.height - 1)));
  words.append(el("span", "land-fact-why", up || s.height === 1 ? tr("One step: {price}🪙", { price: s.price }) : tr("{n} steps to flat: {price}🪙 in all", { n: s.height, price: s.total })));
  tile.append(pegs, words);
  return tile;
}
