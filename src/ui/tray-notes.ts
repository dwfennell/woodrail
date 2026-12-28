import { EXPLAINER_TITLES, explainerIdFor, type ExplainerId } from "./explainer-keys";
import type { GameMode } from "../game/modes";
import type { HudHandlers } from "./hud";
import { button, el } from "./hud-dom";
import { placeCardInfo } from "./piece-info";
import type { TrayItem } from "./tray-catalogue";
import { say } from "../i18n";

/** What the tray's notes reach in the HUD (made once by Hud). */
export interface TrayNotesHost {
  /** The tray: its tiles are what the notes stand over. */
  readonly tray: HTMLElement;
  /** How a locked tray item is unlocked (`Hud.trayLock`, set by the game), or null. */
  trayLock(): ((item: TrayItem) => { text: string; jump: string | null } | null) | null;
  /** The tray piece readied for placing (`trayKey`), or null. */
  armedKey(): string | null;
  /** The mode the tray is showing, or null before one is set. */
  trayMode(): GameMode | null;
  /** Put a hover's or long press's details away (they'd sit where a note goes). */
  hideTips(): void;
  /** Open a "Learn more" sheet (`onClose` once it's closed). */
  showExplainer(id: ExplainerId, onClose?: () => void): void;
}

/**
 * The tray's notes (split from hud.ts), each over a tile just above the tray: the place card (what a tile is, while it's
 * ready to place or a moment after a tap, with Learn more and a one-way signal's Flip direction) and a locked tile's
 * note (how to unlock it, with Show in Research). Hud owns it, routes a tile's tap through `tapTrayItem` and keeps its
 * API as delegates. Built only when shown for a new item, never per frame or pointer move.
 */
export class TrayNotes {
  constructor(
    private readonly h: Pick<HudHandlers, "buttonTap" | "showResearch" | "flipSignal">,
    private readonly host: TrayNotesHost,
  ) {}

  private lockNoteEl: HTMLElement | null = null;
  private lockNoteTimer = 0;
  private lockNoteOff: (() => void) | null = null;

  /**
   * A tap (or click) on a locked tray tile: a note over it says how to unlock it, with "Show in Research" to open the
   * picker on that blueprint. Nothing is picked up. Returns false if the tile isn't locked (the tap goes on as usual).
   */
  lockedTap(b: HTMLElement, item: TrayItem): boolean {
    if (!b.classList.contains("locked")) return false;
    const lock = this.host.trayLock()?.(item);
    if (!lock) return false;
    this.showLockNote(b, say(item.label), lock);
    return true;
  }

  private showLockNote(b: HTMLElement, name: string, lock: { text: string; jump: string | null }): void {
    this.hideLockNote();
    this.h.buttonTap();
    const note = (this.lockNoteEl ??= el("div", "lock-note"));
    note.setAttribute("role", "status");
    note.innerHTML = "";
    const title = el("div", "lock-note-name");
    title.textContent = `🔒 ${name}`;
    const how = el("div", "lock-note-how");
    how.textContent = lock.text;
    note.append(title, how);
    if (lock.jump && this.h.showResearch) {
      const id = lock.jump;
      const go = button(`<span aria-hidden="true">📘</span> Show in Research`, "Open Research on what unlocks it", () => {
        this.hideLockNote();
        this.h.showResearch!(id);
      }, "chip text primary lock-note-go");
      note.appendChild(go);
    }
    document.body.appendChild(note);
    note.hidden = false;
    // Over the tile (the tray is at the bottom), its notch pointing at it, kept on the screen.
    const r = b.getBoundingClientRect();
    const w = note.offsetWidth;
    const x = Math.min(Math.max(8, r.left + r.width / 2 - w / 2), window.innerWidth - w - 8);
    note.style.left = `${Math.round(x)}px`;
    note.style.bottom = `${Math.round(window.innerHeight - r.top + 10)}px`;
    note.style.setProperty("--notch", `${Math.round(Math.min(Math.max(16, r.left + r.width / 2 - x), w - 16))}px`);
    note.classList.remove("in");
    void note.offsetWidth;
    note.classList.add("in");
    // Gone with a tap anywhere else, the tray scrolled, a key, or after a while (long enough to read and tap).
    const away = (e: Event) => {
      if (e.target instanceof Node && (note.contains(e.target) || b.contains(e.target))) return;
      this.hideLockNote();
    };
    const key = (e: KeyboardEvent) => {
      if (e.key === "Escape") this.hideLockNote();
    };
    const scroll = () => this.hideLockNote();
    const scroller = b.closest(".scroller");
    document.addEventListener("pointerdown", away, true);
    document.addEventListener("keydown", key);
    scroller?.addEventListener("scroll", scroll, { passive: true });
    window.addEventListener("resize", scroll);
    this.lockNoteOff = () => {
      document.removeEventListener("pointerdown", away, true);
      document.removeEventListener("keydown", key);
      scroller?.removeEventListener("scroll", scroll);
      window.removeEventListener("resize", scroll);
    };
    this.lockNoteTimer = window.setTimeout(() => this.hideLockNote(), 9000);
  }

  /** Take the locked tile's note away (if it's up). */
  hideLockNote(): void {
    clearTimeout(this.lockNoteTimer);
    this.lockNoteOff?.();
    this.lockNoteOff = null;
    if (this.lockNoteEl) this.lockNoteEl.hidden = true;
  }

  /**
   * The place card: an item's name, what it does and what sets it apart (piece-info's `placeCardInfo`), docked above
   * the tray over the item while it's ready to place (clicked, or a road tapped), so the choice is explained without
   * covering the map's middle. On touch, a tap that makes nothing ready (a train, a piece) shows it a moment instead
   * (`timed`). A locked tile's tap shows its lock note instead (`lockedTap`). `pointer-events: none`: it never takes a drop or a
   * click. Built only when it's shown for a new item (a selection change), never per frame or pointer move.
   */
  private placeCard: { el: HTMLElement | null; key: string | null; timed: boolean; timer: number } = { el: null, key: null, timed: false, timer: 0 };

  /** A tap on a tray item: `run` does what a tap does; then the place card for what it made ready, or a moment's. */
  tapTrayItem(b: HTMLElement, item: TrayItem, up: PointerEvent, run: () => void): void {
    const key = b.dataset.key ?? null;
    // (Whatever card was up gives way to this tap's.)
    if (this.placeCard.key !== key) this.hidePlaceCard();
    // Locked: its note says how to unlock it, with Show in Research (and nothing is picked up).
    if (this.lockedTap(b, item)) return;
    const before = this.host.armedKey();
    run();
    // (A piece tapped with a finger waits out on the map: its card gives way to it after a moment.)
    if (key && this.host.armedKey() === key && before !== key) this.showPlaceCard(b, item, up.pointerType === "touch" && item.kind === "piece");
    else if (up.pointerType === "touch" && before !== key && this.placeCard.key !== key) this.showPlaceCard(b, item, true);
    else this.hidePlaceCard();
  }

  /** How long a place card shown by a tap that made nothing ready stays up (ms). */
  static readonly PLACE_CARD_MS = 3500;

  private showPlaceCard(b: HTMLElement, item: TrayItem, timed: boolean): void {
    const card = this.placeCard;
    clearTimeout(card.timer);
    if (!card.el) {
      card.el = el("div", "place-card");
      card.el.setAttribute("role", "status");
      card.el.hidden = true;
      document.body.appendChild(card.el);
      // Kept over its item when the screen changes (a turn of the phone).
      window.addEventListener("resize", () => {
        if (card.key === null) return;
        const at = this.host.tray.querySelector<HTMLElement>(`.tray-item[data-key="${CSS.escape(card.key)}"]`);
        if (at) this.placeCardAt(at);
        else this.hidePlaceCard();
      });
    }
    const info = placeCardInfo(item);
    const line = (cls: string, text: string) => {
      const d = el("div", cls);
      d.textContent = text;
      return d;
    };
    const lines: HTMLElement[] = [line("pc-name", info.name), line("pc-what", info.detail), ...info.facts.map((f) => line("pc-fact", f))];
    // What it does in Game mode (a caboose: makes its train a bit faster).
    if (item.kind === "train" && this.host.trayMode() === "game" && item.gameDetail) lines.push(line("pc-fact", say(item.gameDetail)));
    // Learn more, for an item with an explainer (a signal): a short sheet on how it works. Placing goes on after.
    const more = explainerIdFor(item);
    const canFlip = item.kind === "signal" && !!item.oneWay && !!this.h.flipSignal;
    if (more || canFlip) {
      const actions = el("div", "pc-actions");
      if (more) {
        const b = el("button", "learn-more pc-learn", "Learn more");
        b.type = "button";
        b.dataset.explainer = more;
        b.setAttribute("aria-label", `Learn more about ${EXPLAINER_TITLES[more].toLowerCase()}`);
        b.addEventListener("pointerdown", (e) => e.stopPropagation());
        b.addEventListener("click", (e) => {
          e.stopPropagation();
          // (Put by while its sheet is open, and back after, over its item, if it's still that item's: placing goes on.
          // A moment's card has its moment again.)
          clearTimeout(card.timer);
          const key = card.key;
          card.el!.hidden = true;
          this.host.showExplainer(more, () => {
            if (card.key === null || card.key !== key) return;
            const at = this.host.tray.querySelector<HTMLElement>(`.tray-item[data-key="${CSS.escape(card.key)}"]`);
            if (at) this.placeCardAt(at);
            else this.hidePlaceCard();
            if (card.timed) card.timer = window.setTimeout(() => this.hidePlaceCard(), TrayNotes.PLACE_CARD_MS);
          });
        });
        actions.append(b);
      }
      if (canFlip) {
        const flip = el("button", "chip text pc-flip", "⇄ Flip direction");
        flip.type = "button";
        flip.title = "Flip which way the next one-way signal faces (R)";
        flip.setAttribute("aria-pressed", "false");
        flip.addEventListener("pointerdown", (e) => e.stopPropagation());
        flip.addEventListener("click", (e) => {
          e.stopPropagation();
          const flipped = this.h.flipSignal?.() ?? false;
          flip.classList.toggle("on", flipped);
          flip.setAttribute("aria-pressed", String(flipped));
        });
        actions.append(flip);
      }
      lines.push(actions);
    }
    card.el.replaceChildren(...lines);
    this.hideLockNote();
    this.host.tray.querySelector(".tray-item.has-card")?.classList.remove("has-card");
    b.classList.add("has-card");
    card.key = b.dataset.key ?? null;
    card.timed = timed;
    // (Its details from a hover or long press would sit in the same place, saying less.)
    this.host.hideTips();
    this.placeCardAt(b);
    if (timed) card.timer = window.setTimeout(() => this.hidePlaceCard(), TrayNotes.PLACE_CARD_MS);
  }

  /** Dock the place card above the tray, over item `b` (kept on the screen). */
  private placeCardAt(b: HTMLElement): void {
    const c = this.placeCard.el!;
    c.hidden = false;
    const r = b.getBoundingClientRect();
    // Over the tray and anything standing on it (Clear, Turn and Flip), so nothing of the tray is hidden.
    let top = Math.min(r.top, this.host.tray.getBoundingClientRect().top);
    for (const t of this.host.tray.querySelectorAll<HTMLElement>(".tray-tools > *")) {
      const box = t.getBoundingClientRect();
      if (box.height > 0 && box.right > 0) top = Math.min(top, box.top);
    }
    const w = c.offsetWidth;
    const x = Math.min(Math.max(8, r.left + r.width / 2 - w / 2), window.innerWidth - w - 8);
    c.style.left = `${Math.round(x)}px`;
    c.style.bottom = `${Math.round(window.innerHeight - top + 8)}px`;
  }

  /** The place card taken away (placing ended, or its moment is up). */
  hidePlaceCard(): void {
    const card = this.placeCard;
    clearTimeout(card.timer);
    if (card.key === null) return;
    card.key = null;
    card.el!.hidden = true;
    this.host.tray.querySelector(".tray-item.has-card")?.classList.remove("has-card");
  }

  /** Something from the tray was put down: the item's card has said its piece (the next goes down without it). */
  trayPlaced(): void {
    if (this.placeCard.key !== null && !this.placeCard.timed) this.hidePlaceCard();
  }

  /** The key of the item whose place card is up, or null (for tests). */
  get placeCardShown(): string | null {
    return this.placeCard.key;
  }
}
