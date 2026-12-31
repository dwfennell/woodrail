/**
 * The line sheet (routes UX, option B, 2026-11-06; one diagram, lines UI redesign 2026-11-16): one line, run by trains
 * or by none, at the bottom of the screen (docked at the right on a desktop). The line drawn down a painted spine: each
 * stop's number, name and the goods it drops and picks up, and its trains riding the spine before the stop each is
 * heading for (a waiting or stuck one says why, where it is); then free trains to add. A stop tapped opens in place: what moves
 * there in sentences, two ticks (Drop, Pick up; untick both and the train passes by), Wait to fill, ↑ ↓ and ✕. Its
 * height is capped (`.line-sheet` max-height) so the map stays above it to tap places on. Rebuilt only when its model
 * changes (`show` compares a key); nothing per frame.
 */

import { tr } from "../i18n";
import type { LineSummary } from "../game/line-details";
import { carWords, type StripCar } from "../game/train-strip";
import { carStrip, fillStrip, trainChip } from "./train-strip";

/** A stop as the sheet shows it. */
export interface SheetStop {
  name: string;
  /** A place's own number ("Forest yard 2": "2"), in a lighter weight. */
  placeNum?: string;
  drop: boolean;
  pick: boolean;
  waitFill: boolean;
  /** Goods dropped and picked up here, short: "🪵 logs". */
  drops: string[];
  picks: string[];
  /** Goods the line carries that this town doesn't need now, short: "🧱 bricks" (they ride on past it). */
  passes?: string[];
  /** Open: what moves here, in sentences ("Drops 🪵 logs from Forest yard 2"). */
  sentences: string[];
  /** The stop the line's trains (the first) head for next. */
  next: boolean;
  /** Its place was taken up. */
  lost: boolean;
  /** Can it pass by (untick both): three stops or more, and on the map. */
  canPass: boolean;
  /** A warehouse's word on what this stop's ticks do there. */
  note?: string;
  /** Places it passes on the way to the next stop (via points), by name ("" plain track). */
  vias: { name: string; stop: boolean }[];
  /** What's waiting there for the line to pick up: "🪵 12 · 🧑 4", or "". */
  waiting?: string;
}

export interface SheetTrain {
  engine: number;
  name: string;
  status: string;
  /** The stop it's heading for (an index into the stops), or −1: none (not drawn on the spine). */
  heading: number;
  /** Standing at that stop (drawn after it, not before). */
  here: boolean;
  /** How it's doing: a waiting or stuck train is a gold tile, its whole status said. */
  health: "moving" | "waiting" | "stuck";
  /** Where it is on the line: "To Sawmill 2", "At Sawmill 2" ("" none). */
  where?: string;
  /** The stop `where` names. */
  stopName?: string;
  /** Its cars and what each holds, as a strip. */
  cars?: StripCar[];
}

export interface SheetFree {
  engine: number;
  name: string;
  /** "near Sawmill 2" */
  where: string;
}

export type SheetHealth = "none" | "moving" | "waiting" | "stuck";

export interface SheetModel {
  /** −1: a new line, no stop yet. */
  id: number;
  name: string;
  colour: string;
  /** Ink for text on the line's colour (dark on light colours). */
  ink: string;
  /** What the sheet shows first: its stops, or its trains (scrolled to Add a train, where a line has none). */
  focus: "stops" | "trains";
  /** The train row opened (Show, Take off line), or −1. */
  trainOpen: number;
  stops: SheetStop[];
  /** The open stop, or −1; a via `{k, i}` open instead. */
  open: number;
  openVia: { k: number; i: number } | null;
  trains: SheetTrain[];
  free: SheetFree[];
  health: SheetHealth;
  healthWords: string;
  /** The line at a glance, at the top: trains, stops, a round trip, carried and earned, and its health and why (null: a new line). */
  summary?: LineSummary | null;
  /** "Carries 🪵 logs and planks · 18 loads a month", or "". */
  carries: string;
  /** Under the stops: what a tap on the map does now. */
  hint: string;
  warnings: string[];
  /** Plain words under the stops, not a warning ("Changes the line for all 2 of its trains"). */
  notes: string[];
  /** "+ Pass by…" asked: the next track tapped is passed by. */
  viaAsked: boolean;
  /** A + between stops tapped: the next place tapped goes in here (an index into the stops), or −1. */
  insertAt: number;
  /** A place just put in by a tap: where it went, said, with Move to end (put in between by the game) and Undo. */
  added: { k: number; text: string; toEnd: boolean } | null;
  menu: boolean;
  palette: boolean;
  renaming: boolean;
  /** Delete asked once (a second tap deletes). */
  deleteAsked: boolean;
  palettes: readonly { colour: string; name: string }[];
  nameMax: number;
  /** Planning a train's route that has no line yet: the train's name ("" for a new line with no train). */
  forTrain: string;
}

export interface SheetHandlers {
  done(): void;
  /** A train's row tapped: its Show and Take off line (tapped again: closed). */
  openTrain(engine: number): void;
  open(k: number): void;
  openVia(k: number, i: number): void;
  ticks(k: number, drop: boolean, pick: boolean): void;
  wait(k: number): void;
  move(k: number, to: number): void;
  remove(k: number): void;
  viaStop(k: number, i: number): void;
  viaRemove(k: number, i: number): void;
  askVia(): void;
  /** The + after stop `k` tapped: the next place tapped goes in after it (tapped again: not). */
  insert(k: number): void;
  addedToEnd(): void;
  addedUndo(): void;
  rename(name: string): void;
  startRename(): void;
  recolour(colour: string): void;
  togglePalette(): void;
  toggleMenu(): void;
  copy(): void;
  reverse(): void;
  remove_line(): void;
  showTrain(engine: number): void;
  /** The train's own card (all its actions): the sheet closes for it. */
  trainCard?(engine: number): void;
  takeOff(engine: number): void;
  addTrain(engine: number): void;
  show(): void;
  /** Open the Routes "Learn more" explainer sheet. */
  learnMore?(): void;
}

const el = <K extends keyof HTMLElementTagNameMap>(tag: K, cls = "", text?: string): HTMLElementTagNameMap[K] => {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text !== undefined) e.textContent = text;
  return e;
};

export class LineSheet {
  readonly root = el("div", "card line-sheet");
  private shownKey = "";
  /** A stop's handle held: the sheet holds still till it's let go. */
  private dragging = false;
  /** A finger (or the mouse) down on the sheet: it isn't built again under it (its tap's click would be lost). */
  private pressing = false;
  /** The model that came while pressing, shown once the press is over (after its click). */
  private pending: SheetModel | null = null;

  constructor(
    parent: HTMLElement,
    private readonly h: SheetHandlers,
  ) {
    this.root.hidden = true;
    this.root.setAttribute("role", "dialog");
    this.root.setAttribute("aria-label", tr("Line"));
    // (Taps on the sheet are the sheet's, not the map's below it.)
    this.root.addEventListener("pointerdown", (e) => {
      e.stopPropagation();
      this.pressing = true;
    });
    const up = () => {
      if (!this.pressing) return;
      // (After the click that ends the press: a rebuild then can't take it.)
      window.setTimeout(() => {
        this.pressing = false;
        const m = this.pending;
        this.pending = null;
        if (m && !this.root.hidden) this.show(m);
      }, 60);
    };
    window.addEventListener("pointerup", up, true);
    window.addEventListener("pointercancel", up, true);
    // (A click on the sheet ends its press first: what the click does shows at once, built for it.)
    this.root.addEventListener(
      "click",
      () => {
        this.pressing = false;
        this.pending = null;
      },
      true,
    );
    parent.appendChild(this.root);
  }

  get open(): boolean {
    return !this.root.hidden;
  }

  close(): void {
    this.root.hidden = true;
    this.shownKey = "";
  }

  /** Show this model (rebuilt only when it changed, and not while a stop is dragged or a name typed). */
  show(m: SheetModel): void {
    const key = JSON.stringify(m);
    this.root.hidden = false;
    if (key === this.shownKey || this.dragging) return;
    if (this.pressing) {
      this.pending = m;
      return;
    }
    // Only the trains' doings changed (they run on): those words updated in place, not the sheet built again, so a tap
    // on a button isn't lost to a rebuild under the finger.
    if (this.shownKey !== "" && this.shape(key) === this.shape(this.shownKey)) {
      this.shownKey = key;
      for (const t of m.trains) {
        this.placeTrain(t);
        const chip = this.root.querySelector<HTMLElement>(`.ls-chip-train[data-engine="${t.engine}"]`);
        if (!chip) continue;
        for (const h of ["moving", "waiting", "stuck"] as const) chip.classList.toggle(h, t.health === h);
        const strip = chip.querySelector<HTMLElement>(".train-strip");
        if (strip && t.cars) fillStrip(strip, t.cars, { max: 7 });
        const says = chip.querySelector<HTMLElement>(".tc-status");
        if (says && says.textContent !== this.chipSays(t)) says.textContent = this.chipSays(t);
      }
      const pill = this.root.querySelector<HTMLElement>(".ls-pill");
      if (pill && !pill.classList.contains(m.health)) {
        pill.className = `ls-pill ${m.health}`;
        pill.lastChild!.textContent = m.healthWords;
      }
      for (const f of m.free) {
        const where = this.root.querySelector<HTMLElement>(`.ls-add-train[data-engine="${f.engine}"] span`);
        if (where && where.textContent !== ` · ${f.where}`) where.textContent = ` · ${f.where}`;
      }
      const carries = this.root.querySelector<HTMLElement>(".ls-carries");
      if (carries && carries.textContent !== m.carries) carries.textContent = m.carries;
      if (m.summary) this.sayHealth(m.summary);
      for (const t of m.summary?.tiles ?? []) {
        const v = this.root.querySelector<HTMLElement>(`.ls-tile[data-key="${t.key}"] .ls-tile-v`);
        const l = v?.nextElementSibling as HTMLElement | null;
        if (v && v.textContent !== t.value) v.textContent = t.value;
        if (l && l.textContent !== t.label) l.textContent = t.label;
      }
      m.stops.forEach((st, k) => {
        const w = this.root.querySelector<HTMLElement>(`.ls-stop[data-stop="${k}"] .ls-waiting`);
        if (w && w.textContent !== (st.waiting ?? "")) w.textContent = st.waiting ?? "";
      });
      return;
    }
    if (this.root.contains(document.activeElement) && (document.activeElement as HTMLElement).tagName === "INPUT") return;
    const scroll = this.root.querySelector(".ls-body")?.scrollTop ?? 0;
    const sameLine = this.shownKey !== "" && (JSON.parse(this.shownKey) as SheetModel).id === m.id;
    this.shownKey = key;
    this.root.innerHTML = "";
    this.root.style.setProperty("--line", m.colour);
    this.root.style.setProperty("--line-ink", m.ink);
    this.root.append(this.head(m));
    if (m.palette) this.root.append(this.palette(m));
    if (m.menu) this.root.append(this.menu(m));
    const body = el("div", "ls-body");
    const foot = el("div", "ls-foot");
    this.diagram(m, body, foot);
    this.root.append(body);
    // (What a tap on the map does now, and + Pass by…: under the list, never scrolled away.)
    if (this.addedRow) this.root.append(this.addedRow);
    this.addedRow = null;
    if (foot.childElementCount > 0) this.root.append(foot);
    if (sameLine) body.scrollTop = scroll;
    // (Opened on its trains, a line no train runs: Add a train in view.)
    else if (m.focus === "trains") requestAnimationFrame(() => body.querySelector(".ls-add")?.scrollIntoView({ block: "nearest" }));
    // The open stop (else one just put in by a tap) scrolled into the sheet's view.
    const target = body.querySelector<HTMLElement>(".ls-stop.open, .ls-via.open, .ls-stop.added, .ls-train.open");
    // (Its top: an open stop can be taller than the sheet, and its name says which it is.)
    // (Where the sheet is short, on a phone on its side: then its ticks, the stop's controls, in view too.)
    if (target)
      requestAnimationFrame(() => {
        if (!target.isConnected) return;
        target.scrollIntoView({ block: target.offsetHeight > body.clientHeight ? "start" : "nearest" });
        const ticks = target.querySelector(".ls-ticks");
        if (ticks && ticks.getBoundingClientRect().bottom > body.getBoundingClientRect().bottom) ticks.scrollIntoView({ block: "nearest" });
      });
  }

  /** A model's key without what changes as trains run (statuses, where free trains are, loads): its shape. */
  private shape(key: string): string {
    const m = JSON.parse(key) as SheetModel;
    // (Where each train is and how it's doing change as it runs: moved and said in place, not built again.)
    // (And what's waiting at each stop, a summary's figures and why: said in place too; a stop's waiting shown or not, its shape.)
    return JSON.stringify({
      ...m,
      trains: m.trains.map((t) => `${t.engine}${t.cars?.map((c) => c.kind).join("") ?? ""}`),
      free: m.free.map((f) => f.engine),
      carries: !!m.carries,
      health: m.health,
      healthWords: "",
      stops: m.stops.map((st) => ({ ...st, waiting: !!st.waiting })),
      summary: m.summary && { empty: m.summary.empty, tiles: m.summary.tiles.map((t) => t.key), why: !!m.summary.why },
    });
  }

  private button(text: string, cls: string, tip: string, fn: () => void): HTMLButtonElement {
    const b = el("button", `chip text ${cls}`, text);
    b.title = tip;
    b.addEventListener("click", (e) => {
      e.stopPropagation();
      fn();
    });
    return b;
  }

  private head(m: SheetModel): HTMLElement {
    const head = el("div", "ls-head");
    const swatch = el("button", "ls-swatch");
    swatch.setAttribute("aria-label", tr("Change the line's colour"));
    swatch.title = tr("Change its colour");
    swatch.addEventListener("click", (e) => (e.stopPropagation(), this.h.togglePalette()));
    head.append(swatch);
    if (m.renaming) {
      const input = el("input", "ls-name-input");
      input.value = m.name;
      input.maxLength = m.nameMax;
      input.setAttribute("aria-label", tr("Line name"));
      input.enterKeyHint = "done";
      const commit = () => this.h.rename(input.value);
      input.addEventListener("keydown", (e) => {
        e.stopPropagation();
        if (e.key === "Enter") input.blur();
        if (e.key === "Escape") {
          input.value = m.name;
          input.blur();
        }
      });
      input.addEventListener("blur", commit);
      head.append(input);
      requestAnimationFrame(() => (input.focus(), input.select()));
    } else {
      const name = el("button", "ls-name");
      name.append(el("span", "ls-name-text", m.id === -1 ? (m.forTrain ? tr("New route · {train}", { train: m.forTrain }) : tr("New line")) : m.name));
      if (m.id !== -1) name.append(el("span", "ls-name-edit", "✎"));
      name.title = tr("Rename the line");
      name.setAttribute("aria-label", m.id === -1 ? tr("New line") : tr("{name}: rename", { name: m.name }));
      name.disabled = m.id === -1;
      name.addEventListener("click", (e) => (e.stopPropagation(), this.h.startRename()));
      // (The name and, under it, how its trains are doing: the name has the row's width, two lines if it must. A long
      // name was cut to "Thi…" at 360 px beside the stamp, harden 2026-11-16.)
      const title = el("div", "ls-title");
      title.append(name);
      if (m.id !== -1 && m.trains.length > 0 && !m.summary) {
        const pill = el("span", `ls-pill ${m.health}`);
        pill.append(el("i"), m.healthWords);
        title.append(pill);
      }
      head.append(title);
    }
    if (m.id !== -1) {
      const more = this.button("⋯", "ls-more", tr("More: copy, reverse or delete the line"), () => this.h.toggleMenu());
      more.setAttribute("aria-label", tr("More"));
      more.setAttribute("aria-expanded", String(m.menu));
      head.append(more);
    }
    // not shown: classes
    head.append(this.button(tr("Done"), "primary route-plan on ls-done", tr("Done with this line"), () => this.h.done()));
    return head;
  }

  private palette(m: SheetModel): HTMLElement {
    const row = el("div", "ls-palette");
    for (const c of m.palettes) {
      const b = el("button", "ls-colour");
      b.style.background = c.colour;
      b.title = c.name;
      b.setAttribute("aria-label", c.name);
      b.setAttribute("aria-pressed", String(c.colour === m.colour));
      b.addEventListener("click", (e) => (e.stopPropagation(), this.h.recolour(c.colour)));
      row.append(b);
    }
    return row;
  }

  private menu(m: SheetModel): HTMLElement {
    const row = el("div", "ls-menu");
    row.append(this.button(tr("Copy"), "ls-copy", tr("A new line with the same stops (no train on it yet)"), () => this.h.copy()));
    if (m.stops.length > 1) row.append(this.button(tr("Reverse"), "ls-reverse", tr("Run its stops the other way round"), () => this.h.reverse()));
    row.append(this.button(tr("Show"), "ls-show", tr("Show the whole line on the map"), () => this.h.show()));
    const del = this.button(m.deleteAsked ? tr("Delete?") : tr("Delete"), `ls-delete${m.deleteAsked ? " danger" : ""}`, tr("Delete the line: its trains go anywhere again"), () => this.h.remove_line());
    row.append(del);
    if (m.deleteAsked) row.append(el("div", "ls-note warn", tr("Tap again to delete {line}", { line: m.name })));
    return row;
  }

  private diagram(m: SheetModel, body: HTMLElement, foot: HTMLElement): void {
    if (m.summary) body.append(this.summary(m, m.summary));
    if (m.summary?.empty && m.id !== -1) body.append(this.emptyLine(m));
    if (m.stops.length > 0 && m.summary) body.append(el("div", "ls-h", tr("Stops")));
    const list = el("ol", `ls-stops${m.stops.length > 0 ? " pegs" : ""}`);
    list.setAttribute("aria-label", tr("Stops, in order, and the trains between them"));
    m.stops.forEach((st, k) => {
      const rows = [this.stopRow(m, st, k), ...st.vias.map((v, i) => this.viaRow(m, v, k, i))];
      list.append(...rows);
      // (A + on the line after each stop's rows: a place tapped next goes in there. On the last row, so it sits on the
      // line between this stop and the next. A line of one stop has the end's +: without it there was nothing to tap to
      // add a second, bug 2026-11-30.)
      rows.at(-1)!.append(this.insertPeg(m, k));
    });
    body.append(list);
    // Its trains on the spine, each before the stop it's heading for (after it, standing there).
    for (const t of m.trains) this.placeTrain(t, m, list);
    if (m.id !== -1 && !m.summary?.empty) this.addTrains(m, body);
    if (m.stops.length > 1) this.dragRows(list, m);
    const hint = el("div", "ls-hint route-plan-hint", m.hint);
    if (m.stops.length === 0) {
      hint.classList.add("empty");
      body.append(hint);
    } else {
      const via = this.button(m.viaAsked ? tr("Tap the track…") : tr("+ Pass by…"), `ls-add-via${m.viaAsked ? " on" : ""}`, tr("Go by a place or some track without stopping: then tap it on the map"), () => this.h.askVia());
      via.setAttribute("aria-pressed", String(m.viaAsked));
      foot.append(hint, via);
    }
    for (const n of m.notes) body.append(el("div", "ls-note", n));
    for (const w of m.warnings) body.append(el("div", "ls-note warn", w));
    if (this.h.learnMore) {
      const more = el("button", "learn-more ls-learn", tr("Learn more about routes"));
      more.addEventListener("click", (e) => {
        e.stopPropagation();
        this.h.learnMore?.();
      });
      body.append(more);
    }
    if (m.added) {
      const added = el("div", "ls-added");
      added.setAttribute("role", "status");
      added.append(el("span", "ls-added-text", m.added.text));
      if (m.added.toEnd) added.append(this.button(tr("Move to end"), "ls-added-end", tr("Put it at the end of the line instead"), () => this.h.addedToEnd()));
      added.append(this.button(tr("Undo"), "ls-added-undo", tr("Take it off again"), () => this.h.addedUndo()));
      this.addedRow = added;
    }
  }

  /**
   * The line at a glance (line details, 2026-12-06): its figures stamped in a row (trains, stops, a round trip, loads
   * and coins a month), then its health in a stamp with why beside it when it isn't running well, and the goods it
   * carries. Its figures are said again in place as the trains run.
   */
  private summary(m: SheetModel, s: LineSummary): HTMLElement {
    const box = el("section", "ls-summary");
    box.setAttribute("aria-label", tr("This line at a glance"));
    const tiles = el("div", "ls-tiles");
    for (const t of s.tiles) {
      const tile = el("div", "ls-tile");
      tile.dataset.key = t.key;
      tile.append(el("b", "ls-tile-v", t.value), el("span", "ls-tile-l", t.label));
      tiles.append(tile);
    }
    box.append(tiles);
    // (Its trains at a glance, each a chip: its name, its cars and their loads, where it is. Tapped: its row on the line
    // opened and brought into view, which may be far down a long line's stops.)
    if (m.trains.length > 0) {
      const row = el("div", "ls-trains");
      for (const t of m.trains) {
        const b = el("button", `ls-chip-train ${t.health}`);
        b.dataset.engine = String(t.engine);
        b.title = tr("{name}: its row on the line", { name: t.name });
        b.setAttribute("aria-pressed", String(m.trainOpen === t.engine));
        b.append(trainChip(t.name, t.cars ?? [], { max: 7, status: this.chipSays(t) }));
        b.addEventListener("click", (e) => (e.stopPropagation(), this.h.openTrain(t.engine)));
        row.append(b);
      }
      box.append(row);
    }
    const health = el("div", "ls-health");
    health.setAttribute("role", "status");
    const pill = el("span", `ls-pill ${s.health}`);
    pill.append(el("i"), s.words);
    health.append(pill);
    if (s.why) health.append(el("span", "ls-why", s.why));
    box.append(health);
    if (m.carries && !s.empty) box.append(el("div", "ls-carries", m.carries));
    return box;
  }

  /** A train's chip, under its name: where it is ("To Sawmill 2"), else how it's doing. */
  private chipSays(t: SheetTrain): string {
    return t.where || (t.health === "moving" ? tr("Running||a train on its line") : t.health === "waiting" ? tr("Waiting") : tr("Stuck"));
  }

  /** The summary's health and why, said again in place. */
  private sayHealth(s: LineSummary): void {
    const pill = this.root.querySelector<HTMLElement>(".ls-health .ls-pill");
    if (pill && !pill.classList.contains(s.health)) pill.className = `ls-pill ${s.health}`;
    if (pill && pill.lastChild && pill.lastChild.textContent !== s.words) pill.lastChild.textContent = s.words;
    const why = this.root.querySelector<HTMLElement>(".ls-health .ls-why");
    if (why && why.textContent !== s.why) why.textContent = s.why;
  }

  /** A line no train runs: said plainly first, Add a train under it, and Delete the line close by (two taps). */
  private emptyLine(m: SheetModel): HTMLElement {
    const box = el("section", "ls-empty");
    box.setAttribute("aria-label", tr("No train runs this line"));
    box.append(el("div", "ls-empty-say", m.stops.length > 1 ? tr("Add a train and it carries goods between these stops.") : tr("Add stops, then a train to run them.")));
    this.addTrains(m, box);
    const del = this.button(m.deleteAsked ? tr("Delete?") : tr("Delete line"), `ls-empty-delete${m.deleteAsked ? " danger" : ""}`, tr("Delete this line (Undo brings it back)"), () => this.h.remove_line());
    box.append(del);
    if (m.deleteAsked) box.append(el("div", "ls-note warn", tr("Tap again to delete {line}", { line: m.name })));
    return box;
  }

  /** The row saying where a place just tapped went (shown above the foot), or null. */
  private addedRow: HTMLElement | null = null;

  /** The + on the line after stop `k`: a peg to tap, then a place on the map goes in there. */
  private insertPeg(m: SheetModel, k: number): HTMLElement {
    const on = m.insertAt === k + 1;
    const last = k === m.stops.length - 1;
    const b = el("button", `ls-insert${on ? " on" : ""}${last ? " last" : ""}`);
    b.dataset.after = String(k);
    b.setAttribute("aria-pressed", String(on));
    const here = last ? tr("Add a stop at the end, after {place}", { place: m.stops[k].name }) : tr("Add a stop between {place} and {next}", { place: m.stops[k].name, next: m.stops[k + 1].name });
    b.setAttribute("aria-label", here);
    b.title = on ? tr("Now tap a place on the map (tap + again: not here)") : here;
    const peg = el("span", "ls-insert-peg", "+");
    peg.setAttribute("aria-hidden", "true");
    b.append(peg);
    b.addEventListener("click", (e) => (e.stopPropagation(), this.h.insert(k)));
    return b;
  }

  private stopRow(m: SheetModel, st: SheetStop, k: number): HTMLElement {
    const open = m.open === k;
    const li = el("li", `ls-stop${open ? " open" : ""}${st.lost ? " lost" : ""}${st.next ? " next" : ""}${m.added?.k === k ? " added" : ""}`);
    li.dataset.stop = String(k);
    const handle = el("span", "ls-handle", "⠿");
    handle.setAttribute("aria-hidden", "true");
    handle.title = tr("Hold and drag to move this stop");
    const num = el("span", "ls-num", `${k + 1}`);
    const main = el("button", "ls-stop-main");
    main.setAttribute("aria-expanded", String(open));
    main.title = open ? tr("Close this stop") : tr("This stop's options");
    const name = el("span", "ls-stop-name", st.name);
    if (st.placeNum) name.append(el("span", "ls-place-num", ` ${st.placeNum}`));
    if (!st.drop || !st.pick) name.append(el("span", "ls-tag", st.drop ? tr("drop only") : tr("pick up only")));
    if (st.waitFill) name.append(el("span", "ls-tag wait", tr("⏳ fills up")));
    const goods = el("span", "ls-goods");
    // (Words with the arrows: "Drops", "Picks up". Bare arrows had no legend till a stop was opened, critique 2026-12-06.)
    if (st.drops.length) goods.append(el("span", "ls-down", `⬇ ${tr("Drops {goods}", { goods: st.drops.join(", ") })}`));
    if (st.picks.length) goods.append(el("span", "ls-up", `⬆ ${tr("Picks up {goods}", { goods: st.picks.join(", ") })}`));
    if (st.passes?.length) goods.append(el("span", "ls-pass", tr("Doesn't need {goods}", { goods: st.passes.join(", ") })));
    if (!st.drops.length && !st.picks.length && !st.passes?.length && !st.waiting) goods.append(el("span", "ls-none", st.lost ? tr("Taken up||a stop whose track is gone") : tr("Nothing to move here yet")));
    main.append(name, goods);
    // (What's waiting there for the line: a stamp on the stop, said again in place as it fills and empties.)
    if (st.waiting) {
      const w = el("span", "ls-waiting-row");
      w.append(el("span", "ls-waiting-l", tr("Waiting||goods at a stop")), el("span", "ls-waiting", st.waiting));
      main.append(w);
    }
    main.addEventListener("click", (e) => (e.stopPropagation(), this.h.open(k)));
    li.append(handle, num, main);
    if (!open) return li;
    const opts = el("div", "ls-opts");
    if (st.sentences.length) {
      const says = el("div", "ls-says");
      for (const s of st.sentences) says.append(el("div", "", s));
      opts.append(says);
    }
    const tick = (text: string, on: boolean, cls: string, tip: string, fn: () => void) => {
      const b = this.button("", `ls-tick ${cls}${on ? " on" : ""}`, tip, fn);
      b.setAttribute("aria-pressed", String(on));
      // (The ✓ is drawn by CSS: the button's words are only its name, its state is aria-pressed.)
      const box = el("span", "ls-box");
      box.setAttribute("aria-hidden", "true");
      b.append(box, text);
      return b;
    };
    const row = el("div", "ls-ticks");
    row.setAttribute("role", "group");
    row.setAttribute("aria-label", tr("What the train does here"));
    row.append(
      tick(tr("Drop||goods off a train"), st.drop, "ls-drop", tr("Drop goods off here"), () => this.h.ticks(k, !st.drop, st.pick)),
      tick(tr("Pick up"), st.pick, "ls-pick", tr("Pick goods up here"), () => this.h.ticks(k, st.drop, !st.pick)),
    );
    if (st.pick) row.append(tick(tr("Wait to fill"), st.waitFill, "ls-wait route-wait", tr("Wait here till the wagons are full (of goods a later stop wants)"), () => this.h.wait(k)));
    opts.append(row);
    if (st.note) opts.append(el("div", "ls-note", st.note));
    // (Reordering is the grip's (and ← → with a keyboard); Remove stop a stamp at the end of the row, after a word on
    // passing by. Critique 2026-11-16: ↑ ↓ and Take off fell below the sheet's foot on a phone.)
    const acts = el("div", "ls-acts");
    acts.append(el("div", "ls-note", st.canPass ? tr("Take both pegs out: it passes by") : tr("A stop must drop or pick up: pass by needs 3 stops")));
    acts.append(this.button(tr("Remove stop"), "ls-remove route-remove", tr("Take this stop off the line"), () => this.h.remove(k)));
    opts.append(acts);
    li.append(opts);
    return li;
  }

  private viaRow(m: SheetModel, v: { name: string; stop: boolean }, k: number, i: number): HTMLElement {
    const open = m.openVia?.k === k && m.openVia.i === i;
    const li = el("li", `ls-via${open ? " open" : ""}`);
    const main = el("button", "ls-stop-main");
    main.append(el("span", "ls-tag pass", tr("Passes by")), el("span", "ls-via-name", v.name || tr("this track")));
    main.title = tr("Goes this way, no stop: tap for options");
    main.addEventListener("click", (e) => (e.stopPropagation(), this.h.openVia(k, i)));
    li.append(el("span", "ls-handle none"), el("span", "ls-via-dot"), main);
    if (open) {
      const acts = el("div", "ls-acts");
      if (v.stop) acts.append(this.button(tr("Stop here"), "ls-via-stop", tr("Make it a stop"), () => this.h.viaStop(k, i)));
      acts.append(this.button(tr("Take off"), "ls-via-remove route-remove", tr("Take this off the way"), () => this.h.viaRemove(k, i)));
      li.append(acts);
    }
    return li;
  }

  /** A stop's handle held and dragged up or down: a bar shows where it goes; let go, it moves there. */
  private dragRows(list: HTMLElement, m: SheetModel): void {
    list.addEventListener("pointerdown", (e) => {
      const handle = (e.target as HTMLElement).closest<HTMLElement>(".ls-handle:not(.none)");
      if (!handle) return;
      const row = handle.closest<HTMLElement>(".ls-stop");
      if (!row) return;
      e.preventDefault();
      const from = Number(row.dataset.stop);
      const rows = [...list.querySelectorAll<HTMLElement>(".ls-stop")];
      const mids = rows.map((r) => {
        const b = r.getBoundingClientRect();
        return b.top + b.height / 2;
      });
      const top = row.getBoundingClientRect().top;
      const y0 = e.clientY;
      const bar = el("div", "ls-drop-bar");
      list.append(bar);
      const listTop = list.getBoundingClientRect().top;
      this.dragging = true;
      row.classList.add("lifted");
      handle.setPointerCapture?.(e.pointerId);
      let slot = from;
      const moveTo = (y: number) => {
        // not shown: a CSS transform
        row.style.transform = `translateY(${y - y0}px)`;
        slot = mids.filter((mid) => mid < y).length;
        const at = slot < rows.length ? rows[slot].getBoundingClientRect().top - listTop : rows.at(-1)!.getBoundingClientRect().bottom - listTop;
        bar.style.top = `${at - 2}px`;
      };
      moveTo(top + (e.clientY - top));
      const move = (ev: PointerEvent) => moveTo(ev.clientY);
      const up = () => {
        handle.removeEventListener("pointermove", move);
        handle.removeEventListener("pointerup", up);
        handle.removeEventListener("pointercancel", up);
        this.dragging = false;
        bar.remove();
        row.classList.remove("lifted");
        row.style.transform = "";
        const to = slot > from ? slot - 1 : slot;
        this.shownKey = "";
        if (to !== from) this.h.move(from, to);
        else this.show(JSON.parse(JSON.stringify(m)) as SheetModel);
      };
      handle.addEventListener("pointermove", move);
      handle.addEventListener("pointerup", up);
      handle.addEventListener("pointercancel", up);
    });
  }

  /** A train's row on the spine: its engine as a token on the line, its name and what it's doing; opened, Show and Take off line. */
  private trainRow(m: SheetModel, t: SheetTrain): HTMLElement {
    const open = m.trainOpen === t.engine;
    const li = el("li", `ls-train ${t.health}${open ? " open" : ""}`);
    li.dataset.engine = String(t.engine);
    const token = el("span", "ls-train-token");
    token.setAttribute("aria-hidden", "true");
    const main = el("button", "ls-train-main");
    main.setAttribute("aria-expanded", String(open));
    main.title = open ? tr("Close") : tr("{name}: show it, or take it off this line", { name: t.name });
    const top = el("span", "ls-train-top");
    top.append(el("b", "ls-train-name", t.name));
    if (t.cars?.length) top.append(carStrip(t.cars, { max: 9 }));
    const said = el("span", "ls-train-said");
    said.append(el("span", "ls-train-where", this.whereOf(t)), el("span", "ls-train-status", t.status));
    main.append(top, said);
    main.addEventListener("click", (e) => (e.stopPropagation(), this.h.openTrain(t.engine)));
    li.append(el("span", "ls-handle none"), token, main);
    // (Waiting or stuck: Show at once, to see why. Else in its opened row.)
    const show = () => this.button(tr("Show"), "ls-train-show", tr("Show {place} on the map", { place: t.name }), () => this.h.showTrain(t.engine));
    if (t.health !== "moving" && !open) li.append(show());
    if (open) {
      // Opened: each car's kind and load, then the train card's way in, Show and Take off line.
      if (t.cars?.length) {
        const cars = el("ul", "ls-train-cars");
        cars.setAttribute("aria-label", tr("{name}'s cars", { name: t.name }));
        for (const c of t.cars) cars.append(this.carRow(c));
        li.append(cars);
      }
      const acts = el("div", "ls-acts");
      if (this.h.trainCard) acts.append(this.button(tr("Train card"), "ls-train-card", tr("{name}'s card: its levers, cars and route", { name: t.name }), () => this.h.trainCard?.(t.engine)));
      acts.append(show(), this.button(tr("Take off line"), "ls-train-off", tr("Take {name} off this line: it stops and is run by hand", { name: t.name }), () => this.h.takeOff(t.engine)));
      li.append(acts);
    }
    return li;
  }

  /** Where a train is ("To Sawmill 2 · "), left out when its status already names the stop. */
  private whereOf(t: SheetTrain): string {
    const w = t.where ?? "";
    if (!w) return "";
    return t.stopName && t.status.includes(t.stopName) ? "" : `${w} · `;
  }

  /** One car in an opened train row: its picture and its kind and load in words. */
  private carRow(c: StripCar): HTMLElement {
    const li = el("li", "ls-car");
    li.dataset.car = String(c.id);
    li.append(carStrip([c]), el("span", "ls-car-words", carWords(c)));
    return li;
  }

  /**
   * Put a train's row where it is on the spine (made, the first time: `m`), and say what it's doing: before the stop
   * it's heading for, or after it (and its via rows) standing there. Moved and said in place as it runs: the sheet
   * isn't built again for it.
   */
  private placeTrain(t: SheetTrain, m?: SheetModel, into?: HTMLElement): void {
    const list = into ?? this.root.querySelector<HTMLElement>(".ls-stops");
    if (!list) return;
    let li = list.querySelector<HTMLElement>(`.ls-train[data-engine="${t.engine}"]`);
    if (!li) {
      if (!m || t.heading < 0) return;
      li = this.trainRow(m, t);
    } else {
      const status = li.querySelector<HTMLElement>(".ls-train-status");
      if (status && status.textContent !== t.status) status.textContent = t.status;
      const where = li.querySelector<HTMLElement>(".ls-train-where");
      const w = this.whereOf(t);
      if (where && where.textContent !== w) where.textContent = w;
      const strip = li.querySelector<HTMLElement>(".ls-train-top .train-strip");
      if (strip && t.cars) fillStrip(strip, t.cars, { max: 9 });
      for (const c of t.cars ?? []) {
        const words = li.querySelector<HTMLElement>(`.ls-car[data-car="${c.id}"] .ls-car-words`);
        const strip1 = words?.previousElementSibling as HTMLElement | null;
        if (words && words.textContent !== carWords(c)) words.textContent = carWords(c);
        if (strip1) fillStrip(strip1, [c]);
      }
      for (const h of ["moving", "waiting", "stuck"] as const) li.classList.toggle(h, t.health === h);
    }
    const stop = list.querySelector<HTMLElement>(`.ls-stop[data-stop="${t.heading}"]`);
    if (!stop) return li.remove();
    let at: Element | null = stop;
    if (t.here) {
      // (After its stop and that stop's via rows, ahead of the trains already standing there.)
      at = stop.nextElementSibling;
      while (at && at.classList.contains("ls-via")) at = at.nextElementSibling;
      while (at && at.classList.contains("ls-train") && at !== li && at.classList.contains("here")) at = at.nextElementSibling;
    }
    li.classList.toggle("here", t.here);
    if (li.nextElementSibling !== at || li.parentElement !== list) list.insertBefore(li, at);
  }

  /** Under the spine: free trains to put on the line (or why none), and what it carries. */
  private addTrains(m: SheetModel, body: HTMLElement): void {
    const box = el("div", "ls-add");
    // (A line with none says so in its summary and its box above: here only what to do.)
    box.append(el("div", "ls-h", m.trains.length === 0 && !m.summary ? tr("No train runs it yet: add one") : tr("Add a train")));
    if (m.summary?.empty) box.classList.add("first");
    if (m.free.length === 0) box.append(el("div", "ls-note", tr("No free train can reach this line. Put an engine on its track (the tray's Trains tab), then add it here.")));
    const free = el("div", "ls-free");
    for (const f of m.free) {
      const b = this.button("", "ls-add-train", tr("Put {name} on this line", { name: f.name }), () => this.h.addTrain(f.engine));
      b.dataset.engine = String(f.engine);
      b.append(el("b", "", `+ ${f.name}`), el("span", "", ` · ${f.where}`));
      free.append(b);
    }
    if (m.free.length > 0) box.append(free);
    body.append(box);
    if (m.carries && !m.summary) body.append(el("div", "ls-carries", m.carries));
  }
}
