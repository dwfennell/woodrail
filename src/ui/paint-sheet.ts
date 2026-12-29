import { LIVERIES, ownColours, PAINT_COLOURS, paintState, stripeColours, type PaintState, type Stripe } from "../game/paint-shop";
import type { Progress } from "../game/progress";
import { townLevel } from "../game/towns";
import { msg, say, tr, type Msg, mid, trn } from "../i18n";

/** What each colour on the grid is called: its tooltip, and what a screen reader says (it read out "#2f6db5"). */
export const PAINT_COLOUR_NAMES: Readonly<Record<string, Msg>> = {
  "#f6f3ec": msg("White||a paint colour"), "#f0ebe0": msg("Cream||a paint colour"), "#f3d27a": msg("Pale yellow||a paint colour"), "#e6b52c": msg("Yellow||a paint colour"),
  "#e07a2e": msg("Orange||a paint colour"), "#c8442f": msg("Red||a paint colour"), "#b0303f": msg("Crimson||a paint colour"), "#7a2a3a": msg("Maroon||a paint colour"),
  "#e98aa8": msg("Pink||a paint colour"), "#6b3b7a": msg("Purple||a paint colour"), "#7fb7e0": msg("Sky blue||a paint colour"), "#2f6db5": msg("Blue||a paint colour"),
  "#1f5aa6": msg("Royal blue||a paint colour"), "#1f3f73": msg("Navy blue||a paint colour"), "#2a8c8c": msg("Teal||a paint colour"), "#3c8f4e": msg("Green||a paint colour"),
  "#2d6b3f": msg("Forest green||a paint colour"), "#1f4a2e": msg("Dark green||a paint colour"), "#a8c66c": msg("Lime green||a paint colour"), "#7a4a2a": msg("Brown||a paint colour"),
  "#d9a93a": msg("Gold||a paint colour"), "#8d8f93": msg("Grey||a paint colour"), "#4a4b4e": msg("Dark grey||a paint colour"), "#2a2b2e": msg("Black||a paint colour"),
};

/**
 * The paint shop's sheet (game/paint-shop.ts): an engine's name, a swatch per livery (as it came first), and Paint.
 * Built when it opens and after each tap; never per frame.
 */
export class PaintSheet {
  readonly root = document.createElement("div");
  private carId = -1;
  private chosen = "";
  /** Your own colours (Paint your trains learned): the body and trim picked, which the grid sets, and the wagons too? */
  private own = { body: PAINT_COLOURS[11], trim: PAINT_COLOURS[1], part: "body" as "body" | "trim", wagons: true };
  /** Just opened: its next draw slides up (a redraw at a tap doesn't). */
  private opening = false;
  /** When it opened: the tap that opened it isn't a tap on its backdrop (a phone's click follows the touch). */
  private openedAt = 0;

  constructor(
    private readonly on: {
      /** Paint engine `carId` in `id` ("": as it came). True if it was painted. */
      paint(carId: number, id: string): boolean;
      progress(): Progress;
      liveryOf(carId: number): string;
      nameOf(carId: number): string;
      /** Your own colours open (Paint your trains learned)? */
      ownOpen(): boolean;
      /** The wagons in engine `carId`'s train that can be painted. */
      wagonsOf(carId: number): number[];
      /** Pots of paint at the workshops. */
      pots(): number;
      /** Paint cars `carIds` in your own colours (a pot a car). True if it did. */
      paintOwn(carIds: number[], body: string, trim: string): boolean;
    },
  ) {
    this.root.className = "growth-sheet paint-sheet";
    this.root.hidden = true;
    this.root.addEventListener("click", (e) => {
      if (e.target === this.root && performance.now() - this.openedAt > 450) this.close();
    });
    document.body.append(this.root);
  }

  get open(): boolean {
    return !this.root.hidden;
  }

  show(carId: number): void {
    this.carId = carId;
    this.chosen = this.on.liveryOf(carId);
    const own = ownColours(this.chosen);
    if (own) Object.assign(this.own, own);
    this.openedAt = performance.now();
    this.opening = true;
    this.root.hidden = false;
    this.draw();
  }

  close(): void {
    this.root.hidden = true;
    this.carId = -1;
  }

  private draw(): void {
    const p = this.on.progress();
    const current = this.on.liveryOf(this.carId);
    const name = this.on.nameOf(this.carId) || tr("this engine");
    const panel = document.createElement("div");
    panel.className = "gs-panel paint-panel";
    const head = document.createElement("div");
    head.className = "gs-head";
    const h = document.createElement("h2");
    h.textContent = tr("🎨 Paint shop");
    const x = document.createElement("button");
    x.className = "close";
    x.type = "button";
    x.textContent = "✕";
    x.title = tr("Close");
    x.addEventListener("click", () => this.close());
    head.append(h, x);
    const sub = document.createElement("p");
    sub.className = "paint-sub";
    sub.textContent = tr("Paint {name} in your own colours. More colours as your towns grow.", { name });
    const grid = document.createElement("div");
    grid.className = "paint-swatches";
    const states = new Map<string, PaintState>();
    const swatch = (id: string, label: string, body: string, trim: string, note: string, state: PaintState, stripe?: Stripe) => {
      states.set(id, state);
      const b = document.createElement("button");
      b.type = "button";
      b.className = `paint-swatch ${state}${this.chosen === id ? " chosen" : ""}`;
      b.dataset.livery = id || "as-it-came";
      b.disabled = state === "locked";
      const dot = document.createElement("i");
      // (A stripe across the middle: a gold line, or the rainbow's bands.)
      const bands = stripe ? stripeColours(stripe) : [];
      const w = bands.length > 1 ? 4 : 3;
      const top = 50 - (bands.length * w) / 2;
      // not shown: a gradient
      const stripes = bands.map((c, i) => `linear-gradient(to bottom, transparent ${top + i * w}%, ${c} ${top + i * w}% ${top + (i + 1) * w}%, transparent ${top + (i + 1) * w}%)`);
      // not shown: a gradient
      dot.style.background = [...stripes, `linear-gradient(135deg, ${body} 0 62%, ${trim} 62% 100%)`].join(", ");
      const l = document.createElement("span");
      l.textContent = label;
      const n = document.createElement("small");
      n.textContent = note;
      b.append(dot, l, n);
      b.addEventListener("click", () => {
        this.chosen = id;
        this.draw();
      });
      grid.append(b);
    };
    if (this.on.ownOpen()) {
      const t = document.createElement("h3");
      t.className = "paint-title";
      t.textContent = tr("Ready-made");
      grid.before(t);
    }
    swatch("", tr("As it came"), "#2d6b3f", "#c8442f", current === "" ? "✓" : tr("Free||costs nothing"), current === "" ? "have" : "paint");
    for (const l of LIVERIES) {
      const s = paintState(p, l, current);
      const note = s === "have" ? "✓" : s === "locked" ? `🔒 ${say(townLevel(l.level).name)}` : `${l.price} 🪙`;
      swatch(l.id, say(l.label), l.body, l.trim, note, s, l.stripe);
    }
    const go = document.createElement("button");
    go.type = "button";
    go.className = "chip text primary paint-go";
    const chosen = this.chosen;
    const state = states.get(chosen) ?? "have";
    const livery = LIVERIES.find((l) => l.id === chosen);
    const price = livery?.price ?? 0;
    go.textContent = state === "have" ? tr("Painted ✓") : state === "saving" ? tr("Research first") : state === "short" ? tr("Needs {coins} 🪙", { coins: price }) : livery ? tr("Paint {colour} · {coins} 🪙", { colour: mid(say(livery.label)), coins: price }) : tr("Paint it as it came");
    go.disabled = state !== "paint";
    go.addEventListener("click", () => {
      if (this.on.paint(this.carId, chosen)) this.draw();
    });
    panel.append(head, sub, ...(this.on.ownOpen() ? this.ownBlock() : []), grid, go);
    // (Drawn afresh at each tap: scrolled where it was, and not sliding up again: the sheet's slide is for its opening.
    // Replayed, it moved the buttons under a quick second tap, which then took a colour instead of Trim.)
    const old = this.root.firstElementChild as HTMLElement | null;
    const scrolled = this.opening ? 0 : (old?.scrollTop ?? 0);
    if (!this.opening) panel.style.animation = "none";
    this.opening = false;
    this.root.replaceChildren(panel);
    panel.scrollTop = scrolled;
  }

  /**
   * Your own colours: a swatch of the engine as it'd look, Body and Trim to pick which the grid sets, a grid of
   * `PAINT_COLOURS`, "and its N wagons", and Paint (a pot of paint a car, from the workshop).
   */
  private ownBlock(): HTMLElement[] {
    const o = this.own;
    const t = document.createElement("h3");
    t.className = "paint-title";
    t.textContent = tr("Your own colours");
    const row = document.createElement("div");
    row.className = "paint-own-row";
    const look = document.createElement("i");
    look.className = "paint-own-look";
    // not shown: a gradient
    look.style.background = `linear-gradient(135deg, ${o.body} 0 62%, ${o.trim} 62% 100%)`;
    row.append(look);
    for (const part of ["body", "trim"] as const) {
      const b = document.createElement("button");
      b.type = "button";
      b.className = `chip text paint-part${o.part === part ? " on" : ""}`;
      b.dataset.part = part;
      b.setAttribute("aria-pressed", String(o.part === part));
      const dot = document.createElement("i");
      dot.style.background = o[part];
      b.append(dot, part === "body" ? tr("Body||the main colour of an engine") : tr("Trim||the second colour of an engine"));
      b.addEventListener("click", () => {
        o.part = part;
        this.draw();
      });
      row.append(b);
    }
    const grid = document.createElement("div");
    grid.className = "paint-colours";
    for (const c of PAINT_COLOURS) {
      const b = document.createElement("button");
      b.type = "button";
      b.className = `paint-colour${o[o.part] === c ? " chosen" : ""}`;
      b.dataset.colour = c;
      const colour = say(PAINT_COLOUR_NAMES[c]);
      b.title = colour;
      b.setAttribute("aria-label", o.part === "body" ? tr("Body: {colour}", { colour }) : tr("Trim: {colour}", { colour }));
      b.style.background = c;
      b.addEventListener("click", () => {
        o[o.part] = c;
        this.draw();
      });
      grid.append(b);
    }
    const wagons = this.on.wagonsOf(this.carId);
    const extra: HTMLElement[] = [];
    if (wagons.length > 0) {
      const w = document.createElement("button");
      w.type = "button";
      w.className = `chip text paint-wagons${o.wagons ? " on" : ""}`;
      w.setAttribute("aria-pressed", String(o.wagons));
      w.textContent = `${o.wagons ? "✓ " : ""}${trn(wagons.length, "And its wagon", "And its {n} wagons")}`;
      w.addEventListener("click", () => {
        o.wagons = !o.wagons;
        this.draw();
      });
      extra.push(w);
    }
    const cars = [this.carId, ...(o.wagons ? wagons : [])];
    const pots = this.on.pots();
    const go = document.createElement("button");
    go.type = "button";
    go.className = "chip text primary paint-own-go";
    go.textContent = pots < cars.length ? tr("Needs {coats} 🎨 paint at the workshop (has {pots})", { coats: cars.length, pots }) : trn(cars.length, "Paint it · {n} 🎨 paint", "Paint all {n} · {n} 🎨 paint");
    go.disabled = pots < cars.length;
    go.addEventListener("click", () => {
      if (this.on.paintOwn(cars, o.body, o.trim)) {
        this.chosen = this.on.liveryOf(this.carId);
        this.draw();
      }
    });
    const foot = document.createElement("div");
    foot.className = "paint-own-foot";
    foot.append(...extra, go);
    return [t, row, grid, foot];
  }
}
