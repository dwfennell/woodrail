import { mid, type Msg, msg, say, tr } from "../i18n";
import type { CargoKind } from "../economy/cargo";
import type { ThingId } from "../game/things";

export interface MakeRow {
  id: ThingId;
  label: string;
  /** "3 planks". */
  cost: string;
  /** In the toy box now. */
  have: number;
  /** Ordered and not yet made. */
  queued: number;
  shelf: string;
  /** A short line under its name ("Needs Signals to share a line"). */
  note?: string | null;
}

/** One row of the workshop's card. */
export function makeRowHtml(r: MakeRow): string {
  const note = r.note ? `<span class="make-note">${r.note}</span>` : "";
  return `<div class="make-row"><span><b>${r.label}</b> <span class="cost">${r.cost}</span>${note}</span><span class="box">${tr("{n} in box", { n: r.have })}${r.queued ? ` · ${tr("{n} to make", { n: r.queued })}` : ""}</span>${r.queued ? `<button class="chip text" data-make="${r.id}" data-less="1" title="${tr("Make one fewer")}">−</button>` : "<span></span>"}<button class="chip text primary" data-make="${r.id}" title="${tr("Make one more")}">+</button></div>`;
}

export interface MakeNow {
  label: string;
  fill: number;
  /** Waiting for goods: what for. */
  waiting: string | null;
}

/** "Making a switch", or what it waits for to. */
function makingText(now: MakeNow): string {
  const thing = mid(now.label);
  const an = /^[aeiou]/.test(thing);
  if (now.waiting) return an ? tr("Waiting for {goods} to make an {thing}", { goods: now.waiting, thing }) : tr("Waiting for {goods} to make a {thing}", { goods: now.waiting, thing });
  return an ? tr("Making an {thing}", { thing }) : tr("Making a {thing}", { thing });
}

/** How the workshop's yard shares planks (its card's two-way choice): `keeps` and `cap` are said in the hint. */
export interface YardMode {
  takesAll: boolean;
  /** Planks it keeps while sharing (`yardKeeps`). */
  keeps: number;
  /** What those planks are for (a waiting order, or the next industry: `shopSpare`), said in the hint. */
  keptFor?: string;
  /** Its yard's cap. */
  cap: number;
  /** A school is set to Research first (trains keep what its research lacks for it, past the workshop): said. */
  school?: boolean;
  /** Its keep steppers, shown while it shares: one a good (planks first). None: no steppers. */
  keepRows?: KeepRow[];
}

/**
 * One keep stepper on the workshop's card: how many of a good its yard keeps while it shares (`DepotState.keeps`,
 * `Economy.setKeep`). `data-keep` (the good) and `data-step` ("-1", "1", or "auto" to go back to the game's own).
 */
export interface KeepRow {
  kind: CargoKind;
  /** The good's name, plural ("planks"). */
  label: string;
  /** The number shown: the player's own, or the game's (`set` false). */
  n: number;
  /** The player set it (an Auto button goes back to the game's own). */
  set: boolean;
  /** The most it can keep (its yard's cap). */
  max: number;
  /** The game's own amount is all of it (called "All" while it isn't set, not "Auto" and a number). */
  all?: boolean;
}

/** A keep stepper: "Keeps − 7 + planks", and Auto while the player's set it. */
export function keepRowHtml(r: KeepRow): string {
  const auto = r.all ? tr("All||of a good: the workshop keeps all of it") : tr("Auto||the game sets it itself");
  const shown = r.set || !r.all ? String(r.n) : auto;
  const autoBtn = r.set ? `<button class="chip text keep-auto" data-keep="${r.kind}" data-step="auto" title="${tr("Let the game choose again")}">${auto}</button>` : "";
  return (
    `<div class="keep-row" data-kind="${r.kind}"><span class="keep-label">${tr("Keeps||a workshop, of a good: a number follows")}</span>` +
    `<button class="chip text" data-keep="${r.kind}" data-step="-1" aria-label="${tr("Keep fewer {goods}", { goods: r.label })}"${r.n <= 0 ? " disabled" : ""}>−</button>` +
    `<b class="keep-n" aria-live="polite">${shown}</b>` +
    `<button class="chip text" data-keep="${r.kind}" data-step="1" aria-label="${tr("Keep more {goods}", { goods: r.label })}"${r.n >= r.max ? " disabled" : ""}>+</button>` +
    `<span class="keep-kind">${r.label}</span>${autoBtn}</div>`
  );
}

export const SHARES_LABEL = msg("Shares with towns");
export const TAKES_ALL_LABEL = msg("Takes all planks");

/** The line under the choice: what the workshop does with the planks trains bring. */
export function yardHint(m: YardMode): string {
  if (m.takesAll) {
    if (m.school) return tr("Fills its yard first, up to {cap}, after your school's research (it's set to Research first)", { cap: m.cap });
    return tr("Fills its yard first, up to {cap}", { cap: m.cap });
  }
  if (!m.keptFor) return tr("Leaves planks for towns and schools further on, keeping {n} for you", { n: m.keeps });
  const kept = { n: m.keeps, thing: m.keptFor };
  return /^[aeiou]/i.test(m.keptFor) ? tr("Leaves planks for towns and schools further on, keeping {n} for you, enough for an {thing}", kept) : tr("Leaves planks for towns and schools further on, keeping {n} for you, enough for a {thing}", kept);
}

export const RESEARCH_FIRST_LABEL = msg("Research first");

/**
 * The school's two-way choice (its card, Game mode), beside the workshop's: Shares with towns (its default: trains drop
 * goods at each stop in turn, and here it takes its share of a load while a town the train goes on to wants it too:
 * `SCHOOL_SHARE`), or Research first (`takesAll` on its depot: trains keep what its research lacks for it (on a route
 * up to one wagon's worth: `Economy.schoolHold`), past towns and the workshop, and it takes all of it). `data-school`.
 */
export function schoolYardHtml(first: boolean): string {
  const chip = (on: boolean, label: Msg) =>
    `<button class="chip text${first === on ? " active" : ""}" data-school="${on ? "first" : "share"}" aria-pressed="${first === on}">${say(label)}</button>`;
  return `<div class="yard-mode" role="group" aria-label="${tr("Goods")}">${chip(false, SHARES_LABEL)}${chip(true, RESEARCH_FIRST_LABEL)}</div><div class="yard-hint">${schoolHint(first)}</div>`;
}

/** The line under the school's choice. */
export function schoolHint(first: boolean): string {
  return first ? tr("Trains keep what its research needs for it, past towns and the workshop. On a route, up to one wagon") : tr("Trains drop goods at each stop in turn; here, a share when a town further on wants them too");
}

/** The workshop's two-way choice, Shares with towns / Takes all planks, and its hint. */
export function yardModeHtml(m: YardMode): string {
  const chip = (all: boolean, label: Msg) =>
    `<button class="chip text${m.takesAll === all ? " active" : ""}" data-yard="${all ? "all" : "share"}" aria-pressed="${m.takesAll === all}">${say(label)}</button>`;
  const keeps = !m.takesAll && m.keepRows?.length ? `<div class="keep-rows">${m.keepRows.map(keepRowHtml).join("")}</div>` : "";
  return `<div class="yard-mode" role="group" aria-label="${tr("Planks")}">${chip(false, SHARES_LABEL)}${chip(true, TAKES_ALL_LABEL)}</div>${keeps}<div class="yard-hint">${yardHint(m)}</div>`;
}

/**
 * The workshop's card (Game mode): what it's making now, and everything it can make, by shelf, each with its cost,
 * how many are in the toy box, and buttons to order one more or one fewer.
 */
export class WorkshopPanel {
  private shownKey = "";
  /** The progress bar's fill now (and the % it shows), set in place as it fills: the card isn't made again. */
  private bar: HTMLElement | null = null;
  private barShown = -1;

  /**
   * `root`: the card's box for what it makes; `yardRoot`: a box of its own for the plank choice, on the card beside
   * it (a phone on its side moves it up under the title, where the short card has room for it), or none (it goes on
   * top of `root`).
   */
  constructor(
    private readonly root: HTMLElement,
    handlers: { order(id: ThingId): void; cancel(id: ThingId): void; takesAll?(on: boolean): void; keep?(kind: CargoKind, step: number | "auto"): void },
    private readonly yardRoot: HTMLElement | null = null,
  ) {
    const onClick = (e: MouseEvent) => {
      const y = (e.target as HTMLElement).closest<HTMLElement>("[data-yard]");
      if (y) {
        e.stopPropagation();
        if (!y.classList.contains("active")) handlers.takesAll?.(y.dataset.yard === "all");
        return;
      }
      const k = (e.target as HTMLElement).closest<HTMLButtonElement>("[data-keep]");
      if (k) {
        e.stopPropagation();
        if (!k.disabled) handlers.keep?.(k.dataset.keep as CargoKind, k.dataset.step === "auto" ? "auto" : Number(k.dataset.step));
        return;
      }
      const b = (e.target as HTMLElement).closest<HTMLElement>("[data-make]");
      if (!b) return;
      e.stopPropagation();
      const id = b.dataset.make as ThingId;
      if (b.dataset.less) handlers.cancel(id);
      else handlers.order(id);
    };
    root.addEventListener("click", onClick);
    yardRoot?.addEventListener("click", onClick);
  }

  hide(): void {
    this.root.hidden = true;
    if (this.yardRoot) this.yardRoot.hidden = true;
    this.forget();
  }

  /**
   * Forget what was drawn, leaving the box alone: another card has it now (it's shared with a town's ledger, a
   * depot's notes), and hiding it would hide what that card just drew there.
   */
  forget(): void {
    this.shownKey = "";
    this.bar = null;
  }

  /** What `show` drew is still up: not put away, forgotten, or emptied by another card. */
  get drawn(): boolean {
    return this.shownKey !== "" && !this.root.hidden && this.root.firstElementChild !== null;
  }

  /** `yard`: its two-way plank choice, on top (null: none). */
  show(now: MakeNow | null, rows: MakeRow[], yard: YardMode | null = null): void {
    const fill = now ? Math.round(now.fill * 100) : -1;
    // The card's made again only when what it says changes, not as the bar fills (a tap on a button mid-way
    // would be lost).
    const key = JSON.stringify([now && { ...now, fill: 0 }, rows, yard]);
    // (Still there: the card's box can be emptied by others, e.g. when another card opens.)
    const intact = this.bar ? this.root.contains(this.bar) : this.root.firstElementChild !== null;
    if (key === this.shownKey && intact) {
      if (this.bar && fill !== this.barShown) this.bar.style.width = `${(this.barShown = fill)}%`;
      return;
    }
    this.shownKey = key;
    this.root.hidden = false;
    const head = now
      ? `<div class="make-now">${makingText(now)}<span class="bar"><i style="width:${Math.round(now.fill * 100)}%"></i></span></div>`
      : `<div class="make-now">${tr("Choose what to make: trains bring the planks.")}</div>`;
    let body = "";
    let shelf = "";
    for (const r of rows) {
      if (r.shelf !== shelf) body += `<div class="make-head">${say((shelf = r.shelf) as Msg)}</div>`;
      body += makeRowHtml(r);
    }
    if (this.yardRoot) {
      this.yardRoot.innerHTML = yard ? yardModeHtml(yard) : "";
      this.yardRoot.hidden = !yard;
      this.root.innerHTML = head + body;
    } else this.root.innerHTML = (yard ? yardModeHtml(yard) : "") + head + body;
    this.bar = this.root.querySelector<HTMLElement>(".make-now .bar > i");
    this.barShown = fill;
  }
}
