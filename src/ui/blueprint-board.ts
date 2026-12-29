import { andEach, type CardState, type ResearchCardView } from "../game/research-text";
import { type Msg, msg, say, tr } from "../i18n";
import { uiIcon } from "./icons";
import { researchWikiUrl } from "./wiki-link";

/** One blueprint, as a tag on the board's web. */
export interface Station {
  id: string;
  label: string;
  blurb: string;
  /** Its branch (a band of the web). */
  branch: string;
  /**
   * What it lets you make: a name and a small picture (SVG) each, and the key of its tray picture (`piece:<type>`,
   * `prop:<asset>`) shown instead once there is one (see `BlueprintBoardHandlers.picture`).
   */
  makes: { label: string; icon: string; picture?: string }[];
  /**
   * learned: painted. researching: under way at the schools. next: up next. ready: can be picked for research now.
   * locked: later (needs another blueprint first, or something done).
   */
  state: CardState;
  /** How much of it a player sees: all of it, a "?" (it's next to something they know), or nothing yet. */
  seen: "shown" | "hint" | "unseen";
  /** Blueprints to learn first. */
  needs: string[];
  /** What researching it takes, in a few words ("10\uE000 20🪙"), or "free". */
  price: string;
  /** Everything it costs, in words with the icons ("6 🌾 grain, 40 🪙 coins"): see `costWords`. */
  cost: string;
  /** What it unlocks, in words ("Switch, Y switch"): see `unlocksWords`. */
  unlocks: string;
  /** For researching, next and ready: its goods chips, study time, how it stands and its one button. */
  research?: ResearchCardView;
  /** For `next`: where it waits in the queue (1 is up next; #14). */
  queued?: number;
  /** The current goal asks for it (its card's button is lit for the goal). */
  goal?: boolean;
  /** What must be done first, in words, and whether it is. */
  requires: { text: string; met: boolean }[];
  /** For `locked`: what it waits for. */
  waits?: string;
  /**
   * For `locked`: the school it must be studied at, while you have none (tech tree 3): its tag in the web says so, in
   * place of its price, so it doesn't look like any other node you could buy.
   */
  school?: "College" | "University";
  /** For `locked`, with what it needs learned: the first other thing it waits for, short ("🏙️ A city"), in its tag. */
  gate?: string;
}

export interface BoardView {
  stations: Station[];
  /** The web's bands, in order. */
  branches: { id: string; label: string; color: string }[];
  /** The card to open on when the picker opens (the current goal's research), if any. */
  focus?: string;
}

export interface BlueprintBoardHandlers {
  /**
   * A tap on its button (#14): it starts if nothing is under way or waiting, else joins the end of the queue; one in
   * the queue is taken out of it (the same tap again).
   */
  pick(id: string): void;
  /** Research now, for one in the queue: it swaps in for the one under way (which waits up next). */
  now?(id: string): void;
  close(): void;
  /** A thing's tray picture (an image URL) by its key, if drawn. */
  picture?(key: string): string | undefined;
  /**
   * The ticket shows things whose pictures aren't drawn yet (their SVG stands in): draw them if they can be (a kit's,
   * a prop's or a car's model), first, calling `pictureCame` with each as it comes. Each call replaces the last: the
   * ticket showing's (none, [], once it's left or the board's shut).
   */
  needPictures?(keys: string[]): void;
}

/** Where a tag goes on the web (px from the web's top left), and where each band starts. */
export interface WebLayout {
  at: Map<string, { x: number; y: number }>;
  bands: { id: string; top: number; height: number }[];
  width: number;
  height: number;
}

/** Tag size and spacing on the web (px). */
export const TAG_W = 148;
/** A "?" (not found yet) is a small token, not a full tag: there are many of them and they say little. */
export const HINT_W = 44;
const COL_W = 176;
// A tag with a two-line name and its price is about 62 px tall: rows 68 apart keep it clear of the tag below (at 60
// they touched, and a lit tag's shadow lay over the next: playthrough).
const ROW_H = 68;
const BAND_PAD = 8;
/**
 * Each band's name sits in a strip above its tags (sticky as the web scrolls), never over them: 10 px above its 24 px
 * tag and 10 px below it, in every band.
 */
const BAND_HEAD = 44;
/** A tag's height (CSS `.bp-node` min-height): arrows meet tags, and "?"s, at its middle. */
export const TAG_H = 48;
/** Where a tag of this width sits in its column's slot: a "?" is centred both ways in the slot of the tag it stands for. */
export const slotInset = (w: number) => ({ x: (TAG_W - w) / 2, y: (TAG_H - Math.min(w, TAG_H)) / 2 });
const LEFT = 14;
/**
 * Lay out the web: each blueprint one column right of its furthest prerequisite (among those drawn), each branch a band
 * across the web, and within a band's column the tags ordered by where their prerequisites sit (a few sweeps), so lines
 * mostly run straight. Bands with nothing drawn take no room. Pure: the board draws from it, tests check it.
 */
export function layoutWeb(stations: readonly Station[], branches: readonly string[]): WebLayout {
  const byId = new Map(stations.map((s) => [s.id, s]));
  const depth = new Map<string, number>();
  const depthOf = (s: Station): number => {
    let d = depth.get(s.id);
    if (d === undefined) {
      depth.set(s.id, 0); // (a guard against loops in bad data)
      d = 1 + Math.max(0, ...s.needs.map((n) => byId.get(n)).filter((x): x is Station => !!x).map(depthOf));
      depth.set(s.id, d);
    }
    return d;
  };
  stations.forEach(depthOf);
  const cells = new Map<string, Station[]>();
  for (const s of stations) {
    const key = `${s.branch}:${depth.get(s.id)}`;
    if (!cells.has(key)) cells.set(key, []);
    cells.get(key)!.push(s);
  }
  const cols = Math.max(1, ...depth.values());
  const order = new Map(stations.map((s, k) => [s.id, k]));
  const y = new Map<string, number>();
  let bands: WebLayout["bands"] = [];
  let height = 0;
  const place = () => {
    bands = [];
    let top = 0;
    for (const b of branches) {
      let rows = 0;
      for (let c = 1; c <= cols; c++) {
        const list = cells.get(`${b}:${c}`) ?? [];
        list.forEach((s, r) => y.set(s.id, top + BAND_HEAD + r * ROW_H));
        rows = Math.max(rows, list.length);
      }
      if (rows === 0) continue;
      const h = BAND_HEAD + BAND_PAD + rows * ROW_H;
      bands.push({ id: b, top, height: h });
      top += h;
    }
    height = top;
  };
  place();
  const kids = new Map<string, Station[]>();
  for (const s of stations) for (const n of s.needs) if (byId.has(n)) kids.set(n, [...(kids.get(n) ?? []), s]);
  for (let sweep = 0; sweep < 4; sweep++) {
    for (const list of cells.values()) {
      const key = (s: Station) => {
        const ps = s.needs.filter((n) => y.has(n)).map((n) => y.get(n)!);
        if (ps.length) return ps.reduce((a, b) => a + b, 0) / ps.length;
        const ks = (kids.get(s.id) ?? []).map((k) => y.get(k.id)!);
        return ks.length ? Math.min(...ks) : 1e6 + order.get(s.id)!;
      };
      list.sort((a, b) => key(a) - key(b) || order.get(a.id)! - order.get(b.id)!);
    }
    place();
  }
  const at = new Map(stations.map((s) => [s.id, { x: LEFT + (depth.get(s.id)! - 1) * COL_W, y: y.get(s.id)! }]));
  return { at, bands, width: LEFT + (cols - 1) * COL_W + TAG_W + LEFT, height };
}

/** One arrow on the web: from a tag's right edge to another's left, at their middles. */
export interface WebLink {
  from: string;
  to: string;
  /** The width of the tag it leaves (a "?" is narrower, centred in its slot). */
  fromW: number;
  /** The width of the tag it goes to (TAG_W if not given). */
  toW?: number;
}

/**
 * The arrows' paths, laid like track: straight out of a tag, one turn down or up in the gap between columns, straight
 * in. Arrows leaving different tags into the same gap get lanes of their own, so they never run on top of each other,
 * and one that spans more than a column runs its long straight along whichever row is clear of tags (its own or its
 * end's), not through them. Pure, worked out once per redraw of the web.
 */
export function routeLinks(web: WebLayout, links: readonly WebLink[]): string[] {
  const MID = TAG_H / 2;
  const colOf = (x: number) => Math.round((x - LEFT) / COL_W);
  // The tags in each column, by their top (for "is this row clear").
  const cols = new Map<number, number[]>();
  for (const p of web.at.values()) cols.set(colOf(p.x), [...(cols.get(colOf(p.x)) ?? []), p.y]);
  const clear = (c0: number, c1: number, y: number) => {
    for (let c = c0; c <= c1; c++) if ((cols.get(c) ?? []).some((t) => y > t - 6 && y < t + 50)) return false;
    return true;
  };
  // Each arrow's turns: in the gap before its end (its straight at its start's row), or after its start (the straight at
  // its end's row), whichever row is clear of cards; if neither is, down into the gutter under its start's row, along
  // it, and up in the gap before its end.
  const plan = links.map((l) => {
    const a = web.at.get(l.from)!, b = web.at.get(l.to)!;
    const ca = colOf(a.x), cb = colOf(b.x);
    const y0 = a.y + MID, y1 = b.y + MID;
    const near = cb - ca <= 1;
    const turns: { gap: number; y: number }[] =
      near || clear(ca + 1, cb - 1, y0) ? (Math.abs(y1 - y0) < 1 ? [] : [{ gap: cb - 1, y: y1 }])
      : clear(ca + 1, cb - 1, y1) ? [{ gap: ca, y: y1 }]
      : [{ gap: ca, y: a.y + ROW_H - 7 }, { gap: cb - 1, y: y1 }];
    return { l, a, b, y0, y1, turns };
  });
  const lanes = new Map<number, string[]>();
  for (const p of plan)
    for (const t of p.turns) {
      const list = lanes.get(t.gap) ?? [];
      if (!list.includes(p.l.from)) list.push(p.l.from);
      lanes.set(t.gap, list);
    }
  for (const list of lanes.values()) list.sort((u, v) => web.at.get(u)!.y - web.at.get(v)!.y);
  const GAP = COL_W - TAG_W;
  const laneX = (gap: number, from: string) => {
    const list = lanes.get(gap)!;
    const k = list.indexOf(from), n = list.length;
    return LEFT + gap * COL_W + TAG_W + GAP / 2 + (n > 1 ? (k - (n - 1) / 2) * Math.min(6, (GAP - 8) / (n - 1)) : 0);
  };
  return plan.map(({ l, a, b, y0, turns }) => {
    // The corners: out along the start's row, then for each turn across to its lane and down (or up) to its row.
    const pts: [number, number][] = [[a.x + slotInset(l.fromW).x + l.fromW, y0]];
    for (const t of turns) {
      const x = laneX(t.gap, l.from);
      pts.push([x, pts[pts.length - 1][1]], [x, t.y]);
    }
    pts.push([b.x + slotInset(l.toW ?? TAG_W).x - 2, pts[pts.length - 1][1]]);
    return rounded(pts);
  });
}

/** A path through right-angled corners, each rounded (up to 8 px, less where the runs are short). */
function rounded(pts: [number, number][]): string {
  let d = `M${pts[0][0]} ${pts[0][1]}`;
  for (let i = 1; i < pts.length - 1; i++) {
    const [px, py] = pts[i - 1], [x, y] = pts[i], [nx, ny] = pts[i + 1];
    const r = Math.min(8, Math.hypot(x - px, y - py) / 2, Math.hypot(nx - x, ny - y) / 2);
    if (r < 0.5) continue;
    const ux = Math.sign(x - px), uy = Math.sign(y - py), vx = Math.sign(nx - x), vy = Math.sign(ny - y);
    d += ` ${uy === 0 ? "H" : "V"}${uy === 0 ? x - ux * r : y - uy * r} Q${x} ${y} ${x + vx * r} ${y + vy * r}`;
  }
  const [lx, ly] = pts[pts.length - 1], [qx] = pts[pts.length - 2];
  return d + (lx !== qx ? ` H${lx}` : ` V${ly}`);
}

const esc = (t: string) => t.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

/**
 * The Research picker (Game mode), the blueprint board drawn as a web: a band for each branch (track, trains,
 * industry, food…), each blueprint a tag, an arrow from each to what it opens in its branch. Painted tags are learned,
 * the blue one is under way at the schools (another is up next), lit ones can be picked now, plain ones come later.
 * A player sees what they know and what's next to it; further on is a "?", and
 * beyond that nothing yet. Tapping a tag opens its ticket: what it brings, its goods and study time, what it needs, and
 * one button (Research, or Next up). Rebuilt only when what it shows changed.
 */
/** The schools a card can wait for, as its tag says them. */
const SCHOOL_WORDS: Record<"College" | "University", Msg> = { College: msg("College"), University: msg("University") };

/**
 * The small tag on a card in the web, by its state: every card not learned has one, in the same slot (its price while
 * it can be or will be researched, else where it stands).
 */
const NODE_TAG: Partial<Record<CardState, (s: Station) => string>> = {
  researching: () => `<span class="bp-tag now">${tr("📘 Researching")}</span>`,
  next: (s) => `<span class="bp-tag next">${s.queued && s.queued > 1 ? tr("In line: {n}", { n: s.queued }) : tr("Next up")}</span>`,
  ready: (s) => `<span class="bp-tag price">${esc(s.price)}</span>`,
  locked: (s) =>
    s.school
      ? `<span class="bp-tag school">${s.school === "University" ? "🏛️" : "🎓"} ${say(SCHOOL_WORDS[s.school])}</span>`
      : s.gate
        ? `<span class="bp-tag gate">${esc(s.gate)}</span>`
        : `<span class="bp-tag price later">${esc(s.price)}</span>`,
};
/** A card's tag in the web (empty for a learned one). */
export const nodeTag = (s: Station): string => NODE_TAG[s.state]?.(s) ?? "";
/** How a card stands, in words, for a screen reader (its tag and dot say it on screen). */
const STATE_WORDS: Record<CardState, Msg> = { learned: msg("learned"), researching: msg("researching now"), next: msg("in the queue"), ready: msg("can research"), locked: msg("later") };

/** A tag's tooltip (a hover on desktop; a tap opens its ticket, which says the same): "Mills. Unlocks: Mill. Costs: 6 🌾 grain, 40 🪙 coins". */
export const tagTitle = (s: Pick<Station, "label" | "unlocks" | "cost">): string => s.unlocks ? tr("{research}. Unlocks: {things}. Costs: {cost}", { research: s.label, things: s.unlocks, cost: s.cost }) : tr("{research}. Costs: {cost}", { research: s.label, cost: s.cost });

/**
 * A research card's foot: its goods as chips ("\uE000 6/10", the coins red while short) and its study time, a bar for the
 * one under way, how it stands, and its one button (Research, Add to queue, "Queue Farming, then Mills"; in the queue Remove
 * and Research now, the swap, or "Research Farming now" for one that needs Farming; only Remove while what it needs is
 * under way; none while something else must happen first, its why saying what), 44 px tall.
 */
export function researchFoot(id: string, r: ResearchCardView, goal: boolean): string {
  const chips = r.chips.map((c) => `<span class="bp-chip${c.short ? " short" : ""}" title="${esc(c.title)}">${esc(c.text)}</span>`).join("") + `<span class="bp-chip study" title="${tr("Study time at the school, once the goods are in")}">⏱ ${esc(r.study)}</span>`;
  const bar = r.fill !== undefined ? `<span class="bp-gauge"><span class="bp-gauge-fill" style="width:${Math.round(r.fill * 100)}%"></span></span>` : "";
  const why = r.why ? `<span class="${r.blocked ? "bp-why" : "bp-gauge-text"}">${esc(r.why)}</span>` : "";
  // (In the queue: Remove, the tap that put it in again, and Research now, which swaps it in.)
  const act = r.remove ? "now" : "pick";
  const button = r.action
    ? `<button class="chip text${r.blocked ? "" : " primary"}${goal && !r.blocked ? " bp-goal" : ""}" data-act="${act}" data-id="${id}"${r.blocked ? ` aria-disabled="true" title="${esc(r.why ?? "")}"` : ""}>${esc(r.action)}</button>`
    : r.remove || r.fill === undefined
      ? ""
      : `<span class="bp-now">${tr("📘 Researching")}</span>`;
  const remove = r.remove ? `<button class="chip text bp-remove" data-act="pick" data-id="${id}" title="${tr("Take it out of the queue")}">${tr("✕ Remove")}</button>` : "";
  return `<span class="bp-cost"><span class="bp-chips">${chips}</span>${bar}${why}</span>${remove}${button}`;
}

export class BlueprintBoard {
  readonly root = document.createElement("div");
  private readonly body = document.createElement("div");
  /** The selected blueprint's ticket: a sheet under the web, always in full view (its Learn button with it). */
  private readonly sheet = document.createElement("div");
  private shownKey = "";
  private view: BoardView | null = null;
  /** The tag whose ticket is showing. */
  private selected = "";
  /** Pictures the ticket showing waits for (`needPictures`), and whether it's to be rebuilt for one that came. */
  private wanted = new Set<string>();
  private redraw = false;
  /**
   * On a phone, the ticket's facts (Unlocks, Needs, Opens, Costs) folded under a "Details" line, so the list above keeps
   * most of the panel (QA 2026-11-03: open, they left the list a 300 px window, its lower tags under the ticket). Kept
   * while the board is open.
   */
  private detailsOpen = false;
  /** The ⓘ (an SVG, `uiIcon("info")`) that shows what the colours mean. */
  private readonly legendBox: HTMLDetailsElement;
  /**
   * Where the body (and the web's pane, on a wide screen) is scrolled to, kept from their scroll events, for `render`
   * to keep. (Read from the elements as it renders, a board just opened was laid out twice in the tap: for that
   * read, then again after the new tags went in. 30–100 ms of the tap at 4× CPU on the late map.)
   */
  private readonly scrolled = { left: 0, top: 0, body: 0 };

  constructor(parent: HTMLElement, private readonly handlers: BlueprintBoardHandlers) {
    this.root.className = "board-panel";
    this.root.hidden = true;
    const head = document.createElement("div");
    head.className = "board-head";
    head.innerHTML = `<h2>${tr("Research")}</h2><span class="board-sub">${tr("Pick one, or line up a few; trains bring the goods to your school")}</span><details class="bp-legend-box"><summary aria-label="${tr("What the colours mean")}">${uiIcon("info")}</summary></details>`;
    // What the colours mean: a strip under the head while the ⓘ is open, pushing the list down, not a pop-up over its
    // first row; each key kept with its word (QA 2026-11-03: at 390 px "Researching ◯" ended a line, "Next up" began
    // the next).
    const legend = document.createElement("div");
    legend.className = "bp-legend";
    legend.hidden = true;
    const keys: [string, string][] = [["learned", tr("Learned")], ["researching", tr("Researching")], ["next", tr("Next up")], ["ready", tr("Can research")], ["locked", tr("Later")], ["hint", tr("Not found yet")]];
    legend.innerHTML = keys.map(([k, w]) => `<span class="bp-legend-item"><span class="bp-key ${k}">${k === "hint" ? "?" : ""}</span>${w}</span>`).join("");
    this.legendBox = head.querySelector("details")!;
    this.legendBox.addEventListener("toggle", () => {
      legend.hidden = !this.legendBox.open;
    });
    const close = document.createElement("button");
    close.className = "close";
    close.textContent = "✕";
    close.title = tr("Close");
    close.setAttribute("aria-label", tr("Close research"));
    close.addEventListener("click", (e) => {
      e.stopPropagation();
      handlers.close();
    });
    head.appendChild(close);
    this.body.className = "board-body";
    this.sheet.className = "board-sheet";
    this.root.append(head, legend, this.body, this.sheet);
    const onClick = (e: MouseEvent) => {
      const b = (e.target as HTMLElement).closest<HTMLElement>("[data-act]");
      if (!b || (b as HTMLButtonElement).disabled || b.getAttribute("aria-disabled") === "true") return;
      e.stopPropagation();
      const act = b.dataset.act;
      if (act === "select") {
        this.selected = b.dataset.id!;
        this.render();
      } else if (act === "pick") handlers.pick(b.dataset.id!);
      else if (act === "now") handlers.now?.(b.dataset.id!);
    };
    this.body.addEventListener("click", onClick);
    // (Scroll events don't bubble: the web pane's caught on the way down.)
    this.body.addEventListener(
      "scroll",
      (e) => {
        const t = e.target as HTMLElement;
        if (t === this.body) this.scrolled.body = t.scrollTop;
        else if (t.classList?.contains("bp-web-scroll")) {
          this.scrolled.left = t.scrollLeft;
          this.scrolled.top = t.scrollTop;
        }
      },
      { capture: true, passive: true },
    );
    this.sheet.addEventListener("click", onClick);
    // (A toggle event doesn't bubble: caught on the way down.)
    this.sheet.addEventListener(
      "toggle",
      (e) => {
        const d = e.target as HTMLDetailsElement;
        if (!d.classList?.contains("bp-more")) return;
        this.detailsOpen = d.open;
        this.keepSelectedInView();
      },
      true,
    );
    parent.appendChild(this.root);
    // Turning a phone (or resizing a window) across the phone width switches between the web and the lists.
    let wasNarrow = this.narrow();
    window.addEventListener("resize", () => {
      const now = this.narrow();
      if (now === wasNarrow) return;
      wasNarrow = now;
      if (this.open) this.render();
    });
  }

  /** A phone-width panel: the web is shown as lists. */
  private narrow(): boolean {
    return typeof window !== "undefined" && window.matchMedia?.("(max-width: 560px)").matches === true;
  }

  get open(): boolean {
    return !this.root.hidden;
  }

  setOpen(open: boolean): void {
    this.root.hidden = !open;
    if (!open) {
      this.shownKey = "";
      this.selected = "";
      this.detailsOpen = false;
      this.legendBox.open = false;
      // Its pictures not drawn yet aren't waited for any more.
      if (this.wanted.size > 0) {
        this.wanted = new Set();
        this.handlers.needPictures?.([]);
      }
    }
  }

  /** Open on this card ("Show me" for a goal's research): its ticket shows, whatever was showing before. */
  focus(id: string): void {
    this.selected = id;
    if (this.open && this.view) this.render();
  }

  /**
   * A tray picture was drawn: if the ticket showing is waiting for it (`needPictures`), the ticket is rebuilt to show
   * it (once for pictures that come together; the web isn't).
   */
  pictureCame(key: string): void {
    if (!this.open || !this.wanted.has(key) || this.redraw) return;
    this.redraw = true;
    queueMicrotask(() => {
      this.redraw = false;
      if (this.open && this.view) this.renderSheet(this.view);
    });
  }

  show(v: BoardView): void {
    // (A tag's `makes` is fixed per blueprint, and its drawings are most of the view: left out of the key.)
    const key = JSON.stringify(v, (k, x) => (k === "makes" ? undefined : x));
    if (key === this.shownKey) return;
    this.shownKey = key;
    this.view = v;
    // What was learned since the board last showed (open, or the next time it opens): stamped in once (`render`). Not
    // on the first showing, nor for a handful at once (a save loaded, not a research finished).
    const learned = new Set(v.stations.filter((s) => s.state === "learned").map((s) => s.id));
    if (this.learnedSeen) {
      const fresh = [...learned].filter((id) => !this.learnedSeen!.has(id));
      if (fresh.length > 0 && fresh.length <= 2) {
        this.fresh = new Set(fresh);
        this.freshUntil = performance.now() + 1500;
      }
    }
    this.learnedSeen = learned;
    // Keep the ticket that's showing; else open on the goal's research, or the one under way, or one to pick.
    const shown = v.stations.filter((s) => s.seen === "shown");
    if (!shown.some((s) => s.id === this.selected)) {
      const pick = shown.find((s) => s.id === v.focus) ?? shown.find((s) => s.state === "researching") ?? shown.find((s) => s.state === "ready") ?? shown[0];
      this.selected = pick?.id ?? "";
    }
    // The web shows each tag's name, state and price: when only a ticket's words changed (a second of
    // study, a delivery's chips), only the ticket is drawn again.
    // (Opened again on the same tag with nothing changed: the web as it was, scrolled as it was.)
    const web = JSON.stringify([v.stations.map((s) => [s.id, s.state, s.seen, s.label, s.price, s.branch, s.needs]), v.branches]);
    if (web === this.webKey && this.bodySelected === this.selected && this.body.childElementCount > 0) this.renderSheet(v);
    else this.render();
    this.webKey = web;
  }
  /** What the web was last drawn from (see `show`), and the tag selected in it. */
  private webKey = "";
  private bodySelected = "";
  /** Learned blueprints as last shown, and the ones just learned (stamped in until `freshUntil`). */
  private learnedSeen: Set<string> | null = null;
  private fresh = new Set<string>();
  private freshUntil = 0;

  private render(): void {
    const v = this.view;
    if (!v) return;
    const drawn = v.stations.filter((s) => s.seen !== "unseen");
    const byId = new Map(drawn.map((s) => [s.id, s]));
    const web = layoutWeb(drawn, v.branches.map((b) => b.id));
    const color = new Map(v.branches.map((b) => [b.id, b.color]));
    // The selected tag's whole path: what it needs, all the way back, and what it opens.
    const path = new Set<string>([this.selected]);
    const back = (id: string) => {
      for (const n of byId.get(id)?.needs ?? []) if (!path.has(n) && byId.has(n)) (path.add(n), back(n));
    };
    back(this.selected);
    for (const s of drawn) if (s.needs.includes(this.selected)) path.add(s.id);
    // Just learned (`show`): its dot is stamped and the track to what it opens is laid, once.
    const fresh = performance.now() < this.freshUntil ? this.fresh : new Set<string>();

    const hintOf = (s: Station) => s.seen === "hint";
    const links: (WebLink & { cls: string; color: string })[] = [];
    for (const s of drawn) {
      for (const n of s.needs) {
        const from = byId.get(n);
        if (!from || !web.at.has(n)) continue;
        const cross = from.branch !== s.branch;
        // Lit: the selected tag's path, between tags you know. A link into a "?" says nothing the "?" doesn't, and lit
        // into each of a tag's six "?"s it was six long blue lines bundled across the web (user review): it follows the
        // quiet rules instead, unless that "?" is the one picked.
        const lit = path.has(s.id) && path.has(n) && (!hintOf(s) || s.id === this.selected) && (!hintOf(from) || from.id === this.selected);
        // Within a branch, always drawn; across branches, only on the selected path (the ticket names the rest). One
        // "?" to another says nothing: not drawn.
        if ((cross && !lit) || (hintOf(from) && hintOf(s) && !lit)) continue;
        // Laid: both learned (quiet track behind you). Open: learned into one you can research, or under way (an
        // arrow). Future: anything further on (a faint dotted line, no arrow).
        const done = from.state === "learned" && !hintOf(from);
        const kind = done && s.state === "learned" && !hintOf(s) ? "laid" : done && !hintOf(s) && (s.state === "ready" || s.state === "researching" || s.state === "next") ? "open" : "future";
        // A dotted line across several columns only tangles the web: the ticket names what a card needs.
        if (kind === "future" && !lit && web.at.get(s.id)!.x - web.at.get(n)!.x > 1.5 * COL_W) continue;
        const cls = `bp-link ${kind}${lit ? " lit" : ""}${fresh.has(n) && kind !== "future" ? " fresh" : ""}`;
        links.push({ from: n, to: s.id, fromW: hintOf(from) ? HINT_W : TAG_W, toW: hintOf(s) ? HINT_W : TAG_W, cls, color: color.get(from.branch) ?? "#b8a68c" });
      }
    }
    // Future lines first, then laid, open and lit on top.
    const rank = (c: string) => (c.includes(" lit") ? 3 : c.includes(" open") ? 2 : c.includes(" laid") ? 1 : 0);
    links.sort((x, y) => rank(x.cls) - rank(y.cls));
    const paths = routeLinks(web, links);
    let svg = `<defs><marker id="bp-arrow" viewBox="0 0 10 10" refX="8" refY="5" markerUnits="userSpaceOnUse" markerWidth="9" markerHeight="9" orient="auto"><path d="M0 0 L10 5 L0 10 z" fill="context-stroke"/></marker></defs>`;
    links.forEach((l, i) => {
      const arrow = l.cls.includes(" open") || l.cls.includes(" lit") ? ` marker-end="url(#bp-arrow)"` : "";
      svg += `<path class="${l.cls}" style="stroke:${l.color}"${arrow}${l.cls.includes(" fresh") ? ` pathLength="1"` : ""} d="${paths[i]}"/>`;
    });
    let bands = "";
    web.bands.forEach((b, i) => {
      const br = v.branches.find((x) => x.id === b.id)!;
      bands += `<div class="bp-band${i % 2 ? " alt" : ""}" style="top:${b.top}px;height:${b.height}px"><span class="bp-band-label" style="--c:${br.color}">${esc(br.label)}</span></div>`;
    });
    const opened = new Set(drawn.filter((s) => s.needs.some((n) => fresh.has(n)) && s.state !== "learned").map((s) => s.id));
    const node = (s: Station, p: { x: number; y: number } | null) => {
      const hint = hintOf(s);
      const tag = hint ? "" : nodeTag(s);
      const cls = `bp-node ${hint ? "hint" : s.state}${s.id === this.selected ? " selected" : ""}${fresh.has(s.id) ? " fresh" : ""}${opened.has(s.id) && !hint ? " opened" : ""}`;
      // (A "?" centred in its slot, both ways.)
      const inset = slotInset(hint ? HINT_W : TAG_W);
      const at = p ? `left:${p.x + inset.x}px;top:${p.y + inset.y}px;` : "";
      const fill = s.state === "researching" && s.research?.fill !== undefined ? `--fill:${Math.round(s.research.fill * 100)}%;` : "";
      const gauge = s.state === "researching" && !hint ? `<span class="bp-node-gauge" aria-hidden="true"></span>` : "";
      const label = hint ? tr("Not found yet, in {branch}", { branch: v.branches.find((b) => b.id === s.branch)?.label ?? tr("this branch") }) : `${s.label}, ${s.state === "locked" && s.school ? (s.school === "University" ? tr("needs a University") : tr("needs a College")) : say(STATE_WORDS[s.state])}`;
      return `<button class="${cls}" style="${at}${fill}--c:${color.get(s.branch)}" data-act="select" data-id="${s.id}" aria-label="${esc(label)}"${s.id === this.selected ? ` aria-current="true"` : ""} title="${hint ? tr("Not found yet") : esc(tagTitle(s))}"><span class="bp-dot">${s.state === "learned" && !hint ? "✓" : ""}</span><span class="bp-name">${hint ? "?" : esc(s.label)}</span>${tag}${gauge}</button>`;
    };
    let html = "";
    const narrow = this.narrow();
    if (narrow) {
      // A phone: each branch a list of its tags, earliest first, in columns that fit the width (no sideways
      // scrolling, and only the panel scrolls). A tag's ticket names what it needs. Its "?"s are one chip at the end
      // ("2 more to find"), which opens the first one's ticket.
      for (const b of web.bands) {
        const br = v.branches.find((x) => x.id === b.id)!;
        const mine = drawn.filter((s) => s.branch === b.id).sort((a, c) => web.at.get(a.id)!.x - web.at.get(c.id)!.x || web.at.get(a.id)!.y - web.at.get(c.id)!.y);
        const hints = mine.filter(hintOf);
        const more = hints.length ? `<button class="bp-hints${hints.some((h) => h.id === this.selected) ? " selected" : ""}" data-act="select" data-id="${hints[0].id}" aria-label="${esc(tr("{n} more not found yet in {branch}", { n: hints.length, branch: br.label }))}"><span class="bp-dot" aria-hidden="true">?</span>${tr("{n} more to find", { n: hints.length })}</button>` : "";
        html += `<div class="bp-list-band"><span class="bp-band-label" style="--c:${br.color}">${esc(br.label)}</span><div class="bp-list">${mine.filter((s) => !hintOf(s)).map((s) => node(s, null)).join("")}${more}</div></div>`;
      }
    } else html += `<div class="bp-web-scroll"><div class="bp-web" style="width:${web.width}px;height:${web.height}px">${bands}<svg class="bp-links" width="${web.width}" height="${web.height}" aria-hidden="true">${svg}</svg>${drawn.map((s) => node(s, web.at.get(s.id)!)).join("")}</div></div>`;
    this.renderSheet(v, byId);
    const scroll = this.body.querySelector(".bp-web-scroll");
    const was = this.scrolled;
    const kept = scroll ? { left: was.left, top: was.top, body: was.body } : narrow && this.body.childElementCount > 0 ? { left: 0, top: was.body, body: was.body } : null;
    this.body.innerHTML = html;
    this.bodySelected = this.selected;
    // Keep the web where it was scrolled to; on first opening, bring the selected tag into view (its band's name
    // with it: the pane scrolls to the band's top when the tag is near it).
    const pane = this.body.querySelector<HTMLElement>(".bp-web-scroll");
    const sel = this.body.querySelector<HTMLElement>(".bp-node.selected, .bp-hints.selected");
    if (kept) {
      (pane ?? this.body).scrollLeft = kept.left;
      (pane ?? this.body).scrollTop = kept.top;
      if (pane) this.body.scrollTop = kept.body;
    } else if (pane && sel) {
      const band = web.bands.find((b) => b.top <= sel.offsetTop && sel.offsetTop < b.top + b.height);
      // Only as far right as shows the tag: what leads to it stays in view on a wide screen.
      const want = Math.max(0, Math.min(sel.offsetLeft - LEFT, sel.offsetLeft + sel.offsetWidth + 24 - pane.clientWidth));
      // …and from a column's edge, the first column shown whole, not cut mid-card (QA 2026-11-03: "ctions and ps" on a
      // phone on its side). The tag's own column is one, so it stays in view.
      const cols = [...new Set([...pane.querySelectorAll<HTMLElement>(".bp-node:not(.hint)")].map((n) => n.offsetLeft - LEFT))];
      pane.scrollLeft = want <= 0 ? 0 : Math.min(...cols.filter((c) => c >= want - 1), sel.offsetLeft - LEFT);
      // (A phone on its side: the web isn't capped in height, and the panel's body scrolls it.)
      const scroller = pane.scrollHeight > pane.clientHeight + 1 ? pane : this.body;
      const top = Math.max(0, band && sel.offsetTop - band.top < scroller.clientHeight - 60 ? band.top : sel.offsetTop - 60);
      if (scroller === pane) pane.scrollTop = top;
      else this.body.scrollTop = top + pane.offsetTop - this.body.offsetTop;
    } else if (sel) {
      // The list: its band's name and the tag in view above the ticket.
      const band = sel.closest<HTMLElement>(".bp-list-band");
      this.body.scrollTop = Math.max(0, (band && sel.offsetTop - band.offsetTop < this.body.clientHeight - 80 ? band.offsetTop : sel.offsetTop - 40) - this.body.offsetTop - 4);
    }
    if (narrow) this.keepSelectedInView();
    // (As placed: the scroll events come later. Laid out by now, so read for nothing.)
    if (pane || sel) this.noteScroll(pane);
  }

  private noteScroll(pane: HTMLElement | null): void {
    this.scrolled.body = this.body.scrollTop;
    this.scrolled.left = pane?.scrollLeft ?? 0;
    this.scrolled.top = pane?.scrollTop ?? 0;
  }

  /**
   * The phone's list: the picked tag wholly in view above the ticket (a tap on one low in the list opens a ticket that
   * shrinks the list under it).
   */
  private keepSelectedInView(): void {
    const sel = this.body.querySelector<HTMLElement>(".bp-node.selected, .bp-hints.selected");
    if (!sel || !this.narrow()) return;
    const box = this.body.getBoundingClientRect();
    const r = sel.getBoundingClientRect();
    const pad = 8;
    if (r.bottom > box.bottom - pad) this.body.scrollTop += r.bottom - box.bottom + pad;
    else if (r.top < box.top + pad) this.body.scrollTop -= box.top + pad - r.top;
    this.scrolled.body = this.body.scrollTop;
  }

  /**
   * The ticket under the web (alone when a picture it waits for comes: the web is as it was), and the pictures it
   * waits for asked for (none, so the last ticket's stop being waited for).
   */
  private renderSheet(v: BoardView, byId = new Map(v.stations.filter((s) => s.seen !== "unseen").map((s) => [s.id, s]))): void {
    const s = byId.get(this.selected);
    this.wanted = new Set();
    // (A ticket that fails to build leaves the web and the other tickets as they are: once, one thing a blueprint made
    // threw, and the whole board showed only its head, no cards (2026-11-30).)
    let sheet = "";
    try {
      sheet = s ? this.ticket(s, v, byId) : "";
    } catch (e) {
      console.error("Woodrail: a research ticket failed to draw", s?.id, e);
    }
    if (this.sheet.innerHTML !== sheet) this.sheet.innerHTML = sheet;
    // The one under way's gauge on the web moves with the ticket's, without drawing the web again.
    const now = v.stations.find((x) => x.state === "researching");
    if (now?.research?.fill !== undefined) this.body.querySelector<HTMLElement>(`.bp-node.researching[data-id="${now.id}"]`)?.style.setProperty("--fill", `${Math.round(now.research.fill * 100)}%`);
    this.handlers.needPictures?.([...this.wanted]);
  }

  /** The ticket for a tag: what it is, what it brings, what it needs, and how to get it. */
  private ticket(s: Station, v: BoardView, byId: Map<string, Station>): string {
    if (s.seen === "hint") {
      const known = s.needs.map((n) => byId.get(n)).filter((x): x is Station => !!x && x.seen === "shown");
      return `<div class="bp-ticket hint"><div class="bp-ticket-head"><b>${tr("Not found yet")}</b><span>${esc(known.length ? tr("Something new after {research}. Learn what leads to it to see what it is.", { research: andEach(known.map((k) => k.label)) }) : tr("Something new. Learn what leads to it to see what it is."))}</span></div></div>`;
    }
    // Each thing as its tray picture (its model) where it's drawn; else its SVG, and the picture asked for.
    const wanted = new Set<string>();
    const makes = s.makes
      .map((m) => {
        const url = m.picture ? this.handlers.picture?.(m.picture) : undefined;
        if (m.picture && !url) wanted.add(m.picture);
        return `<span class="bp-make">${url ? `<img src="${url}" alt="" draggable="false">` : m.icon}<span>${esc(m.label)}</span></span>`;
      })
      .join("");
    this.wanted = wanted;
    // What it needs and what it opens, in words (on a phone the list draws no links between them).
    const needs = s.needs.map((n) => {
      const x = byId.get(n);
      return x ? `${x.label}${x.state === "learned" ? " ✓" : ""}` : tr("something not found yet");
    });
    const opens = [...byId.values()].filter((x) => x.needs.includes(s.id) && x.seen === "shown").map((x) => x.label);
    const reqs = s.requires.map((r) => `<span class="bp-req${r.met ? " met" : ""}">${r.met ? "✓ " : ""}${esc(r.text)}</span>`).join("");
    let foot = "";
    if (s.state === "learned") foot = `<span class="bp-done">${tr("Learned")}</span>`;
    else if (s.research) foot = researchFoot(s.id, s.research, !!s.goal);
    else foot = `<span class="bp-waits">${esc(s.waits ?? tr("Later"))}</span>`;
    const wiki = researchWikiUrl(s.id);
    const wikiLink = wiki ? `<a class="learn-more wiki-link" href="${wiki}" target="_blank" rel="noopener">${tr("On the wiki")}</a>` : "";
    const fact = (label: string, body: string, cls: string) => `<div class="bp-fact ${cls}"><b>${label}</b><span class="bp-fact-body">${body}</span></div>`;
    const facts =
      (makes ? `<div class="bp-fact bp-makes"><b class="bp-makes-head">${tr("Unlocks:")}</b><span class="bp-fact-body">${makes}</span></div>` : "") +
      // (What must be done first, besides research, sits with what it needs: "Needs: Harvesters ✓ [100 logs cut]".)
      (needs.length || (s.state !== "learned" && reqs) ? fact(tr("Needs:"), `${needs.length ? `<span>${esc(needs.join(" + "))}</span>` : ""}${s.state !== "learned" ? reqs : ""}`, "bp-ticket-needs") : "") +
      (opens.length ? fact(tr("Opens:||the researches this one leads to"), `${esc(opens.slice(0, 2).join(", "))}${opens.length > 2 ? "…" : ""}`, "bp-opens") : "") +
      (s.state !== "learned" ? `<div class="bp-full-cost"><b>${tr("Costs:")}</b> ${esc(s.cost)}</div>` : "") +
      // (Last in the facts: on a phone, folded with them, so the list above keeps its room.)
      wikiLink;
    // A phone: the facts folded under one line saying what's in them (the foot, with its button, always shows).
    const more = makes ? esc(s.makes.length === 1 ? tr("Unlocks {thing}", { thing: s.makes[0].label }) : tr("Unlocks {n} things", { n: s.makes.length })) : tr("Details");
    const factsHtml = !facts ? "" : this.narrow() ? `<details class="bp-more"${this.detailsOpen ? ` open=""` : ""}><summary>${more}<span class="bp-more-hint" aria-hidden="true"></span></summary><div class="bp-facts">${facts}</div></details>` : `<div class="bp-facts">${facts}</div>`;
    return `<div class="bp-ticket ${s.state}" style="--c:${v.branches.find((b) => b.id === s.branch)?.color ?? "#b8a68c"}"><div class="bp-ticket-head"><b>${esc(s.label)}</b>${s.goal ? `<span class="bp-tag goal">${tr("🎯 Goal")}</span>` : ""}<span>${esc(s.blurb)}</span></div>${factsHtml}<div class="bp-ticket-foot">${foot}</div></div>`;
  }
}
