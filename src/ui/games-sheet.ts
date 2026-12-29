/**
 * "Your games" (spec docs/superpowers/specs/2026-11-16-multiple-saves.md): every Game-mode game kept on the device, the
 * last played first, each with its picture, name, when it was last played, the time played, its goals and coins, and
 * Open, Rename, Copy and Delete (which asks first). A page of its own, as the new-game screen is; nothing is drawn
 * behind it while it's open (the game is paused or on the title).
 */
import type { GameEntry } from "../persist/slots";
import { gameLabel, NAME_MAX } from "../persist/slots";
import type { Backup } from "../persist/backups";
import { el } from "./dom";
import { monthShort, type Msg, msg, say, tr, trn } from "../i18n";

export interface GamesHandlers {
  list(): GameEntry[];
  picture(id: string): string | null;
  /** The game being played now (no Open, no Delete: it's the one on screen), or null (from the title). */
  playing(): string | null;
  /** Open a game. A message back: it couldn't (said on the sheet). */
  open(id: string): Promise<string | void>;
  rename(id: string, name: string): void;
  copy(id: string): Promise<string | void>;
  remove(id: string): void;
  /**
   * A "Copy map for a bug report" text pasted, to add as a game beside the others (never over one). What to say:
   * `ok` true when it was added.
   */
  addFromText?(text: string): Promise<{ ok: boolean; say: string }>;
  /** The sheet closed. */
  closed?(): void;
  /** A game's earlier versions (its backups: spec 2026-11-26-save-safety.md), the newest first. */
  earlier?(id: string): Backup[];
  /** An earlier version added as a game beside the others (nothing replaced). What to say; `ok` when added. */
  restoreAsGame?(id: string, n: number): Promise<{ ok: boolean; say: string }>;
  /**
   * The game replaced by an earlier version (the sheet asked first), what it is now kept as an earlier version before.
   * What to say, if it couldn't (nothing changed); the open game's page starts again on it.
   */
  restoreOver?(id: string, n: number): Promise<{ ok: boolean; say: string }>;
}

function chip(label: string, cls: string, onTap: () => void | Promise<void>): HTMLButtonElement {
  const b = el("button", `chip text ${cls}`, label);
  b.type = "button";
  b.addEventListener("click", (e) => {
    e.stopPropagation();
    if (!b.disabled) void onTap();
  });
  return b;
}


/** When it was last played: "Today", "Yesterday", "16 Nov" (with the year when it isn't this year's). */
export function playedWhen(at: number, now = Date.now()): string {
  const d = new Date(at);
  const n = new Date(now);
  const day = (x: Date) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
  const days = Math.round((day(n) - day(d)) / 86_400_000);
  if (days === 0) return tr("Today");
  if (days === 1) return tr("Yesterday");
  const date = { day: d.getDate(), month: monthShort(d.getMonth()) };
  return d.getFullYear() !== n.getFullYear() ? tr("{day} {month} {year}||a date: 16 Nov 2025", { ...date, year: d.getFullYear() }) : tr("{day} {month}||a date: 16 Nov", date);
}

/** Time played: "under a minute", "12 min", "2 h 10 min". */
export function playedFor(ms: number): string {
  const min = Math.floor(ms / 60_000);
  if (min < 1) return tr("under a minute");
  if (min < 60) return `${min} min`;
  const h = Math.floor(min / 60);
  return min % 60 === 0 ? `${h} h` : `${h} h ${min % 60} min`;
}

/** An earlier version's when: "Today 14:02", "16 Nov 09:30". */
export function copyWhen(at: number, now = Date.now()): string {
  const d = new Date(at);
  return `${playedWhen(at, now)} ${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
}

/** Why a copy was kept, in a word or two. */
const COPY_KIND: Record<Backup["kind"], Msg> = { load: msg("Opened||why a copy was kept: the game was opened"), day: msg("Day's copy"), kept: msg("Kept safe"), replaced: msg("Before a restore") };

/** An earlier version's line: when, its trains, pieces and coins, and why it was kept. */
export function copyFacts(b: Backup, now = Date.now()): string {
  return `${copyWhen(b.at, now)} · ${trn(b.trains, "{n} train", "{n} trains")} · ${trn(b.pieces, "{n} pieces||of track", "{n} pieces||of track")} · ${b.coins} 🪙 · ${say(COPY_KIND[b.kind])}`;
}

/** A game's line under its name. */
export function gameFacts(g: GameEntry, now = Date.now()): string {
  return `${playedWhen(g.played, now)} · ${playedFor(g.playMs)} · ${trn(g.goals, "{n} goal", "{n} goals")} · ${g.coins} 🪙`;
}

export class GamesSheet {
  readonly root = el("div", "games-sheet");
  private readonly listEl = el("div", "games-list");
  private readonly noteEl = el("p", "games-note");
  /** "Load a map from text": a button, or the box to paste into (`pasting`). */
  private readonly loadEl = el("div", "games-load");

  constructor(parent: HTMLElement, private readonly h: GamesHandlers) {
    const r = this.root;
    r.hidden = true;
    r.setAttribute("role", "dialog");
    r.setAttribute("aria-modal", "true");
    r.setAttribute("aria-label", tr("Your games"));
    r.addEventListener("pointerdown", (e) => e.stopPropagation());
    r.addEventListener("wheel", (e) => e.stopPropagation());
    r.addEventListener("keydown", (e) => {
      if (e.key === "Escape") this.close();
      e.stopPropagation();
    });
    const head = el("div", "new-game-head games-head");
    const back = chip(`‹ ${tr("Back||a button: to the screen before")}`, "new-game-back games-back", () => this.close());
    head.append(back, el("h2", "new-game-title", tr("Your games")));
    this.noteEl.setAttribute("role", "status");
    this.noteEl.hidden = true;
    const body = el("div", "games-body");
    body.append(this.noteEl, this.listEl);
    if (h.addFromText) body.append(this.loadEl);
    r.append(head, body);
    parent.append(r);
  }

  get shown(): boolean {
    return !this.root.hidden;
  }

  open(): void {
    this.say("");
    this.draw();
    this.loadClosed();
    this.root.hidden = false;
    this.root.querySelector<HTMLElement>(".games-back")?.focus({ preventScroll: true });
  }

  close(): void {
    if (this.root.hidden) return;
    this.root.hidden = true;
    this.listEl.replaceChildren();
    this.h.closed?.();
  }

  /** A note over the list (why something couldn't be done), or none. */
  say(text: string, good = false): void {
    this.noteEl.textContent = text;
    this.noteEl.hidden = !text;
    this.noteEl.classList.toggle("good", good);
  }

  /** "Load a map from text", folded: one button. */
  private loadClosed(): void {
    this.loadEl.replaceChildren(chip(tr("Load a map from text…"), "games-load-open", () => this.pasting()));
  }

  /** The box to paste a copied map into, with Add to Your games and Cancel. */
  private pasting(): void {
    const box = el("textarea", "games-load-text");
    box.setAttribute("aria-label", tr("Map text"));
    box.placeholder = tr("Paste a map copied with ☰ Copy map for a bug report (woodrail-map:1:…)");
    box.rows = 4;
    box.spellcheck = false;
    box.addEventListener("keydown", (e) => e.stopPropagation());
    const add: HTMLButtonElement = chip(tr("Add to Your games"), "primary games-load-add", async () => {
      add.disabled = true;
      let r: { ok: boolean; say: string };
      try {
        r = await this.h.addFromText!(box.value);
      } finally {
        add.disabled = false;
      }
      if (this.root.hidden) return;
      if (r.ok) {
        this.draw();
        this.loadClosed();
      }
      this.say(r.say, r.ok);
      this.root.querySelector(".games-body")?.scrollTo({ top: 0 });
    });
    const buttons = el("div", "games-buttons");
    buttons.append(add, chip(tr("Cancel"), "games-load-cancel", () => this.loadClosed()));
    this.loadEl.replaceChildren(el("p", "games-load-help", tr("A game copied as text, from this device or another, is added here as a new game. Nothing is replaced.")), box, buttons);
    box.focus();
  }

  /** The list drawn again from the store. */
  draw(): void {
    const playing = this.h.playing();
    const games = this.h.list();
    this.listEl.replaceChildren();
    if (games.length === 0) {
      this.listEl.append(el("p", "games-empty", tr("No games yet. Start one with New game.")));
      return;
    }
    const now = Date.now();
    for (const g of games) this.listEl.append(this.row(g, g.id === playing, now));
  }

  private row(g: GameEntry, isPlaying: boolean, now: number): HTMLElement {
    const row = el("section", "games-row");
    row.dataset.id = g.id;
    const pic = el("div", "games-pic");
    const url = this.h.picture(g.id);
    if (url) {
      const img = el("img", "games-img");
      img.alt = "";
      img.src = url;
      pic.append(img);
    } else pic.classList.add("none");
    const text = el("div", "games-text");
    const name = el("h3", "games-name", gameLabel(g.name));
    text.append(name, el("p", "games-facts", gameFacts(g, now)));
    const top = el("div", "games-top");
    top.append(pic, text);
    const buttons = el("div", "games-buttons");
    const busy = async (b: HTMLButtonElement, run: () => Promise<string | void>) => {
      for (const x of this.listEl.querySelectorAll("button")) x.disabled = true;
      b.classList.add("busy");
      let said: string | void;
      try {
        said = await run();
      } finally {
        b.classList.remove("busy");
      }
      if (this.root.hidden) return;
      this.draw();
      this.say(said ?? "");
    };
    if (isPlaying) buttons.append(el("span", "games-playing", tr("Playing now")));
    else {
      const open = chip(tr("Open||a button: open this game"), "primary games-open", () => void busy(open, () => this.h.open(g.id)));
      buttons.append(open);
    }
    const copy: HTMLButtonElement = chip(tr("Copy"), "games-copy", () => void busy(copy, () => this.h.copy(g.id)));
    buttons.append(chip(tr("Rename||a game"), "games-rename", () => this.renaming(row, g)), copy);
    if (!isPlaying) buttons.append(chip(tr("Delete"), "games-delete", () => this.confirming(row, g)));
    row.append(top, buttons);
    if (this.h.earlier) {
      const shown = this.earlierOpen === g.id;
      const toggle = chip(shown ? tr("Hide earlier versions") : tr("Restore an earlier version"), "games-earlier-open", () => {
        this.earlierOpen = shown ? null : g.id;
        this.draw();
      });
      toggle.setAttribute("aria-expanded", String(shown));
      row.append(toggle);
      if (shown) row.append(this.earlier(g, now));
    }
    return row;
  }

  /** The game whose earlier versions are shown (one at a time), or null. */
  private earlierOpen: string | null = null;

  /** A game's earlier versions: each with Add as a game and Replace (which asks first). */
  private earlier(g: GameEntry, now: number): HTMLElement {
    const box = el("div", "games-earlier");
    const copies = this.h.earlier!(g.id);
    if (copies.length === 0) {
      box.append(el("p", "games-earlier-none", tr("No earlier versions yet. One is kept each time the game opens, and one a day.")));
      return box;
    }
    const run = async (b: HTMLButtonElement, go: () => Promise<{ ok: boolean; say: string }>) => {
      for (const x of this.listEl.querySelectorAll("button")) x.disabled = true;
      b.classList.add("busy");
      let r: { ok: boolean; say: string };
      try {
        r = await go();
      } finally {
        b.classList.remove("busy");
      }
      if (this.root.hidden) return;
      this.draw();
      this.say(r.say, r.ok);
      this.root.querySelector(".games-body")?.scrollTo({ top: 0 });
    };
    for (const c of copies) {
      const item = el("div", "games-copy-item");
      item.dataset.n = String(c.n);
      const buttons = el("div", "games-buttons");
      const add: HTMLButtonElement = chip(tr("Add as a game"), "games-copy-add", () => void run(add, () => this.h.restoreAsGame!(g.id, c.n)));
      const replace = chip(tr("Replace||a button: this game by an earlier copy"), "games-copy-replace", () => {
        const yes: HTMLButtonElement = chip(tr("Replace||a button: this game by an earlier copy"), "danger games-copy-confirm", () => void run(yes, () => this.h.restoreOver!(g.id, c.n)));
        buttons.replaceChildren(el("p", "games-ask", tr("Replace “{name}” with this copy? What it is now is kept as an earlier version.", { name: gameLabel(g.name) })), yes, chip(tr("Keep||a button: don't delete or replace it"), "games-copy-keep", () => this.draw()));
      });
      buttons.append(add, replace);
      item.append(el("p", "games-copy-facts", copyFacts(c, now)), buttons);
      box.append(item);
    }
    return box;
  }

  /** Rename: the name becomes a box, with Save and Cancel. */
  private renaming(row: HTMLElement, g: GameEntry): void {
    const name = row.querySelector(".games-name")!;
    const buttons = row.querySelector(".games-buttons")!;
    const input = el("input", "games-name-input");
    // (A name the game gave is shown in the player's language: left as it is, it stays as saved.)
    const was = gameLabel(g.name);
    input.value = was;
    input.maxLength = NAME_MAX;
    input.setAttribute("aria-label", tr("Name||a game's"));
    const save = () => {
      const v = input.value.trim();
      if (v && v !== was) this.h.rename(g.id, v);
      this.draw();
    };
    input.addEventListener("keydown", (e) => {
      if (e.key === "Enter") save();
      else if (e.key === "Escape") {
        e.preventDefault();
        this.draw();
      }
      e.stopPropagation();
    });
    name.replaceWith(input);
    buttons.replaceChildren(chip(tr("Save||a button: the new name"), "primary games-save", save), chip(tr("Cancel"), "games-cancel", () => this.draw()));
    input.focus();
    input.select();
  }

  /** Delete asks first, on the row: Delete (red) or Keep. */
  private confirming(row: HTMLElement, g: GameEntry): void {
    const buttons = row.querySelector(".games-buttons")!;
    const ask = el("p", "games-ask", tr("Delete “{name}”? It can't be undone.", { name: gameLabel(g.name) }));
    buttons.replaceChildren(
      ask,
      chip(tr("Delete"), "danger games-confirm", () => {
        this.h.remove(g.id);
        this.draw();
      }),
      chip(tr("Keep||a button: don't delete or replace it"), "games-keep", () => this.draw()),
    );
  }
}

/**
 * A small copy of a frame (`Game.grabSmall`) as a game's picture: WebP (JPEG where the browser can't), at falling
 * quality until its data URL is under `maxChars`. Null if it can't be made small enough.
 */
export function smallPicture(c: HTMLCanvasElement, maxChars: number): string | null {
  for (const q of [0.7, 0.5, 0.35]) {
    let url = c.toDataURL("image/webp", q);
    if (!url.startsWith("data:image/webp")) url = c.toDataURL("image/jpeg", q);
    if (url.length <= maxChars) return url;
  }
  return null;
}
