import type { LandFact } from "../game/map-sites";

/**
 * The Add land card's contents (hud.ts's `landCard`): in Game mode a groove of two tabs, Add land and Lower hills, of
 * equal standing; Lower hills shown locked (what unlocks it, and Show in Research) until Landscaping is learned.
 *
 * Add land: the plot chosen (what's on it, each with why it's worth having), its price stamped against the coins you
 * have, and Add this land painted green. Lower hills: the square chosen, its level as pegs, a step's price and the
 * steps and coins to flat. Built only when the view changes (`landCardKey`), never per frame.
 */

export type LandTab = "add" | "lower";

/** A hill square chosen to lower: its level, a step's price, and the steps and coins to make it flat. */
export interface LandSquare {
  height: number;
  price: number;
  total: number;
}

export interface LandView {
  tab: LandTab;
  /** The tabs (Game mode); without them, the card is Add land alone, with its title. */
  tabs: boolean;
  /** Lower hills not learned yet: how to unlock it, and whether Research can show it. */
  locked: { how: string; jump: string | null } | null;
  /** Coins in hand (Game mode; null in Sandbox, where land is free). */
  coins: number | null;
  /** A line under the rest: what to tap, or why not. */
  note: string | null;
  /** Add land: the plot chosen, or null. */
  plot: { facts: readonly LandFact[]; hidden: boolean } | null;
  /** Add land: the next plot's price (Game mode). */
  price: number | null;
  /** Lower hills: the square chosen, if it can be lowered. */
  square: LandSquare | null;
  /** Lower hills: a step's price from level 1, 2 and 3. */
  steps: readonly number[];
}

/** What the card's buttons do (each button's `data-act`). */
export type LandAct = "tab-add" | "tab-lower" | "buy" | "lower" | "research" | "done";

/** Coins as the top bar writes them: 12k, not 12345. */
export function coinsText(n: number): string {
  return n >= 10000 ? `${Math.floor(n / 1000)}k` : String(n);
}

/** A key of what the card shows: the same key, nothing to build. */
export const landCardKey = (v: LandView): string => JSON.stringify(v);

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

/** The price stamped in gold beside the coins you have, or, short, how many more in red. */
function ledger(price: number | null, coins: number | null, label: string): HTMLElement | null {
  if (coins === null) return null;
  const row = el("div", "land-ledger");
  if (price !== null) {
    const p = el("span", "land-stamp land-price", `${label}${price}🪙`);
    row.append(p);
  }
  const short = price !== null && coins < price;
  row.append(el("span", `land-stamp ${short ? "land-short" : "land-have"}`, short ? `You have ${coinsText(coins)}🪙: ${price - coins} more` : `You have ${coinsText(coins)}🪙`));
  return row;
}

/** Fill the card (its children replaced) from a view. */
export function renderLandCard(card: HTMLElement, v: LandView): void {
  card.replaceChildren();
  card.dataset.tab = v.tab;
  if (v.tabs) {
    const groove = el("div", "land-tabs");
    groove.setAttribute("role", "tablist");
    groove.setAttribute("aria-label", "Land");
    const tab = (t: LandTab, label: string, title: string) => {
      const b = el("button", `land-tab${v.tab === t ? " on" : ""}`);
      b.type = "button";
      b.dataset.act = t === "add" ? "tab-add" : "tab-lower";
      b.setAttribute("role", "tab");
      b.setAttribute("aria-selected", String(v.tab === t));
      b.title = title;
      b.append(el("span", "land-tab-icon", t === "add" ? "➕" : "⛰️"), label);
      if (t === "lower" && v.locked) {
        const lock = el("span", "land-tab-lock", "🔒");
        lock.title = "Locked";
        b.append(lock);
      }
      return b;
    };
    groove.append(tab("add", "Add land", "Choose a plot to add"), tab("lower", "Lower hills", v.locked ? "Lower hills: locked (Landscaping)" : "Lower a hill a step, for coins"));
    card.append(groove);
  } else card.append(el("div", "card-title", "Add land"));

  const body = el("div", "land-body");
  const actions = el("div", "card-row land-actions");
  const done = act("Done", "done", "land-done", "Stop adding land");
  actions.append(done);

  if (v.tab === "add") {
    if (v.plot) {
      const list = el("ul", "land-text land-facts");
      list.setAttribute("aria-label", "On this plot");
      for (const f of v.plot.facts) list.append(factRow(f.icon, f.text, f.why));
      if (v.plot.facts.length === 0) list.append(factRow("🌳", "open countryside", "Room to build"));
      if (v.plot.hidden) list.append(factRow("❔", "something lies hidden here", "Lay track to it to find out"));
      body.append(list);
    }
    const l = ledger(v.price, v.coins, v.plot ? "" : "Next plot ");
    if (l) body.append(l);
    if (v.plot) {
      const short = v.coins !== null && v.price !== null && v.coins < v.price;
      actions.append(act(v.price !== null ? `Add this land · ${v.price}🪙` : "Add this land", "buy", "primary land-go", short ? "Not enough coins yet: towns pay for deliveries" : "Add the chosen plot to your land", short));
    }
  } else if (v.locked) {
    const lock = el("div", "land-locked");
    lock.append(el("div", "land-locked-name", "🔒 Landscaping"));
    lock.append(el("div", "land-locked-what", "Lower a hill a step at a time, for coins: room for track and towns."));
    lock.append(el("div", "land-locked-how", v.locked.how));
    body.append(lock, stepPrices(v.steps, 0));
    if (v.locked.jump) {
      const go = act("📘 Show in Research", "research", "primary land-go", "Open Research on what unlocks Landscaping");
      go.dataset.jump = v.locked.jump;
      actions.append(go);
    }
  } else {
    if (v.square) body.append(squareTile(v.square));
    else body.append(stepPrices(v.steps, 0));
    const l = ledger(null, v.coins, "");
    if (l) body.append(l);
    if (v.square) {
      const short = v.coins !== null && v.coins < v.square.price;
      actions.append(act(`Lower it · ${v.square.price}🪙`, "lower", "primary land-go", short ? "Not enough coins yet" : "Lower this square a step (the coins are spent: not undoable)", short));
    }
  }
  // Short of coins for what's chosen: where coins come from.
  const owed = v.tab === "add" ? (v.plot ? v.price : null) : v.locked ? null : (v.square?.price ?? null);
  const note = v.note ?? (v.coins !== null && owed !== null && v.coins < owed ? "Not enough coins yet: towns pay for deliveries." : null);
  if (note) body.append(el("div", "land-note", note));
  card.append(body, actions);
}

/** A step's price from each level, the chosen level (if any) marked. */
function stepPrices(steps: readonly number[], height: number): HTMLElement {
  const row = el("div", "land-steps");
  row.setAttribute("aria-label", "A step down costs");
  steps.forEach((price, k) => {
    const s = el("span", `land-step${height === k + 1 ? " on" : ""}`);
    s.append(el("span", "land-step-level", k === 0 ? "Level 1 → flat" : `Level ${k + 1} → ${k}`), el("b", "", `${price}🪙`));
    row.append(s);
  });
  return row;
}

/** The square chosen: its level as pegs (the top one the step taken off), a step's price, and what's left to flat. */
function squareTile(s: LandSquare): HTMLElement {
  const tile = el("div", "land-square");
  const pegs = el("span", "land-pegs");
  pegs.setAttribute("aria-hidden", "true");
  for (let k = 3; k >= 1; k--) pegs.append(el("i", k > s.height ? "" : k === s.height ? "top" : "on"));
  const words = el("span", "land-fact-words land-square-words");
  words.append(el("b", "", s.height === 1 ? "Level 1 → flat" : `Level ${s.height} → ${s.height - 1}`));
  words.append(el("span", "land-fact-why", s.height === 1 ? `One step: ${s.price}🪙` : `${s.height} steps to flat: ${s.total}🪙 in all`));
  tile.append(pegs, words);
  return tile;
}
