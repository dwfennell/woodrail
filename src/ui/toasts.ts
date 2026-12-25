import { note } from "../debug/report";
import { clearSpot, leastCovered, type Label, type Spot } from "./toast-room";

/**
 * The HUD's toasts (split from hud.ts): one message at a time, each up long enough to read, queued and timed; held
 * while the help card or the camera tutorial is up; waiting while an open card leaves no room; placed clear of the
 * goals, the cards, the tray and the map's labels (measured when one shows or is refitted, never per frame); and a tap
 * on one dismisses it, or opens what it offers.
 */

/**
 * How long a toast stays up (ms), and before the next replaces it: long enough to read, at least 3 s (a celebration
 * 4 s), longer for longer text. One timing for every toast. Tapping one dismisses it early.
 */
export function toastMs(message: string, celebrate: boolean, ms = 0): number {
  return Math.max(ms, celebrate ? 4000 : 3000, 1200 + message.length * 45);
}
/** Toasts waiting their turn at most (a busy moment drops the oldest plain ones). */
const TOAST_QUEUE = 3;
/** A toast this soon after a HUD button is pressed answers it (ms). */
const TOAST_ANSWER_MS = 600;
/** A toast that came on less than this before a refusal pushed it off (ms) shows again after the refusal. */
const REFUSAL_BUMP_MS = 1000;
/**
 * A toast up this long (ms) has been read: a card opening over it puts it away for good, not back to wait (QA: a goal's
 * tick shown, then shown again whole once the workshop's card closed).
 */
const TOAST_SEEN_MS = 1500;
/** How far above its place a toast starts its slide in (px: `.toast` in style.css, translate −14 px till shown). */
const TOAST_SLIDE = 14;
/** A toast queued or showing. */
export interface Toast {
  message: string;
  celebrate: boolean;
  ms: number;
  urgent: boolean;
  tap?: () => void;
}

/** What the toasts lay themselves out against, from the HUD. */
export interface ToastHost {
  /** The HUD's root: its cards, the goals, the map's labels and bar, and its `map-open` class. */
  readonly root: HTMLElement;
  /** The piece tray, which a toast keeps clear of. */
  readonly tray: HTMLElement;
  /** Toasts are held (the help card or the camera tutorial is up: they'd cover each other). */
  held(): boolean;
}

export class Toasts {
  /** The toast element: put beside the HUD's root by the HUD (so it shows over panels opened over the HUD too). */
  readonly el: HTMLDivElement;
  private timer = 0;
  /** Toasts waiting their turn. */
  readonly queue: Toast[] = [];
  /** When a button of the HUD was last pressed: a toast soon after answers it (it shows even over a card). */
  lastButtonAt = -Infinity;
  /** A HUD button's click is being handled (set as it's dispatched, cleared after): a toast now answers it. */
  answering = false;
  /** A toast waits for an open card to close (there was no room for it above the card). */
  waitsForCard = false;
  /** The toast on screen, from the queue (null: none, or a held piece's refusal). */
  showing: Toast | null = null;
  /** Until when (performance.now) the message showing may not be replaced. */
  private heldUntil = 0;
  /** When (performance.now) the toast showing came on. */
  private shownAt = 0;
  private flushTimer = 0;

  constructor(private readonly host: ToastHost) {
    this.el = document.createElement("div");
    this.el.className = "toast";
    // (Read out by a screen reader when it's done with what it's saying: refusals and results are said nowhere else.)
    this.el.setAttribute("role", "status");
    // A tap dismisses a toast early (and the next waiting comes on); one with something to open opens it.
    this.el.addEventListener("click", (e) => {
      e.stopPropagation();
      const t = this.showing;
      const tap = t && this.el.textContent === t.message ? t.tap : undefined;
      this.dismiss();
      tap?.();
    });
  }

  /** Is a toast on screen (shown, not yet gone)? */
  get up(): boolean {
    return this.el.classList.contains("show");
  }

  /**
   * Show a message. Toasts come one at a time, each up long enough to read; celebrations go ahead of plain ones
   * waiting, a few wait at most, and the same message isn't queued twice.
   */
  toast(message: string, celebrate = false, ms = 2200, tap?: () => void): void {
    this.queueToast(message, celebrate, ms, this.answering || performance.now() - this.lastButtonAt < TOAST_ANSWER_MS, tap);
  }

  /** Is toast `message` showing, or waiting its turn (not yet gone)? */
  has(message: string): boolean {
    if (this.queue.some((t) => t.message === message)) return true;
    const t = this.showing;
    return !!t && t.message === message && this.el.classList.contains("show") && this.el.textContent === message;
  }

  /** Take toast `message` back, showing or waiting (what it said was undone): the next waiting comes on. */
  withdraw(message: string): void {
    const i = this.queue.findIndex((t) => t.message === message);
    if (i >= 0) this.queue.splice(i, 1);
    const t = this.showing;
    if (t && t.message === message && this.el.classList.contains("show") && this.el.textContent === message) {
      this.showing = null;
      this.dismiss();
    }
  }

  /**
   * Say `message` in place of toast `old` (several goals ticked together become one line): changed where it shows or
   * waits, its time to read starting again; a plain toast if `old` has gone.
   */
  retoast(old: string, message: string, celebrate = false, ms = 2200): void {
    const queued = this.queue.find((t) => t.message === old);
    if (queued) {
      queued.message = message;
      return;
    }
    const t = this.showing;
    if (t && t.message === old && this.el.classList.contains("show") && this.el.textContent === old) {
      note("toast", message);
      t.message = message;
      this.showToast(message, celebrate, ms, t.urgent);
      this.shownAt = performance.now();
      this.heldUntil = this.shownAt + toastMs(message, celebrate, ms);
      return;
    }
    this.toast(message, celebrate, ms);
  }

  /**
   * `urgent`: it answers what the player just did (a refusal, a button's "can't"): it shows at once, even over an open
   * card. Anything else (a hint, news of the world) waits while an open card leaves it no room (see `placeToast`).
   */
  private queueToast(message: string, celebrate: boolean, ms: number, urgent: boolean, tap?: () => void): void {
    note("toast", message);
    const showing = this.heldUntil > performance.now() && this.el.textContent === message;
    if (showing || this.queue.some((t) => t.message === message)) return;
    const t = { message, celebrate, ms, urgent, ...(tap ? { tap } : {}) };
    if (urgent && !celebrate) {
      // It answers a button just pressed: a plain toast showing (a hint, news) gives way to it now, not after its
      // time to read ("…has 2 tracks now" waited 3.6 s behind the drag hint the depot's tap brought up). One that had
      // only just come on shows again after it; one up long enough to read (`TOAST_SEEN_MS`) just goes.
      const now = performance.now();
      const was = this.showing;
      if (was && !was.celebrate && !was.urgent && this.heldUntil > now && this.el.textContent === was.message) {
        const back = now - this.shownAt < TOAST_SEEN_MS ? [was] : [];
        this.queue.splice(0, 0, t, ...back);
        this.showing = null;
        this.heldUntil = 0;
        clearTimeout(this.timer);
        this.el.classList.remove("show");
        while (this.queue.length > TOAST_QUEUE) this.queue.pop();
        this.flush();
        return;
      }
    }
    // (Never ahead of a refusal: that answers what was just done. An answer goes ahead of plain ones waiting.)
    const plain = celebrate || urgent ? this.queue.findIndex((q) => !q.celebrate && !q.urgent) : -1;
    if (plain !== -1) this.queue.splice(plain, 0, t);
    else this.queue.push(t);
    // (Too many waiting: the oldest plain one goes (a hint, news), never an answer to what the player just did while a
    // plain one waits. The oldest non-celebration was dropped before: Leave line's "…is off Red line (Undo puts it
    // back)", at the queue's front behind a goal's celebration, went when the next hint came, and was never shown.)
    while (this.queue.length > TOAST_QUEUE) {
      const plain = this.queue.findIndex((q) => !q.celebrate && !q.urgent);
      const old = plain !== -1 ? plain : this.queue.findIndex((q) => !q.celebrate);
      this.queue.splice(old === -1 ? 0 : old, 1);
    }
    this.flush();
  }

  /** The toast showing goes now, and the next waiting comes on. */
  dismiss(): void {
    clearTimeout(this.timer);
    this.el.classList.remove("show");
    this.heldUntil = 0;
    this.heldRefusal = null;
    this.flush();
  }

  flush(): void {
    clearTimeout(this.flushTimer);
    // Held while the help card or the camera tutorial is up (they'd cover each other); closing it lets them through.
    if (this.host.held()) return;
    const wait = this.heldUntil - performance.now();
    if (wait > 0) {
      this.flushTimer = window.setTimeout(() => this.flush(), wait);
      return;
    }
    if (this.queue.length === 0) return;
    // The first that may show: one with no room (a card open) waits till the cards close (`hideCards`), and lets one
    // that answers the player go ahead of it.
    const i = this.queue.findIndex((q) => this.placeToast(q.message, q.urgent));
    this.waitsForCard = i === -1;
    if (i === -1) return;
    const [next] = this.queue.splice(i, 1);
    this.showToast(next.message, next.celebrate, next.ms, next.urgent);
    this.showing = next;
    this.shownAt = performance.now();
    this.heldUntil = this.shownAt + toastMs(next.message, next.celebrate, next.ms);
    if (this.queue.length > 0) this.flush();
  }

  /**
   * A card changed size under the toast showing: move it clear, or, with no room left, put it back to wait for the
   * cards to close if it had only just come on; one up long enough to read (`TOAST_SEEN_MS`) just goes, so it isn't
   * shown twice.
   */
  refit(): void {
    const t = this.showing;
    if (!t || !this.el.classList.contains("show") || this.el.textContent !== t.message) return;
    if (this.placeToast(t.message, t.urgent)) return;
    clearTimeout(this.timer);
    this.el.classList.remove("show");
    this.showing = null;
    this.heldUntil = 0;
    if (performance.now() - this.shownAt >= TOAST_SEEN_MS) {
      this.flush();
      return;
    }
    this.queue.unshift(t);
    this.waitsForCard = true;
  }

  /** The refusal showing while a held piece is over where it can't go (kept up until it can, or it's put down). */
  private heldRefusal: string | null = null;

  /**
   * Why the piece in hand can't go where it is (null: it can now). Stays on screen as long as that's so, rather than
   * flashing by; once it can go, it goes after a short while (it may still be being read).
   */
  setRefusal(message: string | null): void {
    if (message === this.heldRefusal) return;
    this.heldRefusal = message;
    if (message) {
      this.queue.length = 0;
      this.showing = null;
      this.showToast(message, false, 600000, true);
      this.heldUntil = performance.now() + toastMs(message, false);
    } else if (this.el.classList.contains("show")) {
      clearTimeout(this.timer);
      // (Quickly: the piece in hand now shows it can go, so the old reason reads as stale if it lingers.)
      this.timer = window.setTimeout(() => this.el.classList.remove("show"), 400);
      // It no longer holds the toast: what comes next (the drop's "Joined", a hint) may show at once.
      this.heldUntil = 0;
    }
  }

  /**
   * A refusal when something's put down where it can't go: up long enough to read (`toastMs`, as every toast). It
   * answers what was just done, so it goes first, never waiting behind another toast (the "Made a switch" of the same
   * drop). One that had only just come on (or a celebration) shows again after it.
   */
  refuse(message: string): void {
    this.heldRefusal = null;
    note("toast", message);
    const now = performance.now();
    const ms = 2200;
    const up = this.el.classList.contains("show") && this.el.textContent === message;
    if (up) {
      // Already showing (it was the held refusal): it stays up long enough to read from now.
      this.queue.splice(0, this.queue.length, ...this.queue.filter((q) => q.message !== message));
      clearTimeout(this.timer);
      this.timer = window.setTimeout(() => this.el.classList.remove("show"), toastMs(message, false, ms));
      this.showing = { message, celebrate: false, ms, urgent: true };
      this.shownAt = now;
      this.heldUntil = now + toastMs(message, false, ms);
      return;
    }
    const queue = this.queue.filter((q) => q.message !== message);
    const was = this.showing;
    if (was && this.heldUntil > now && this.el.textContent === was.message && (was.celebrate || now - this.shownAt < REFUSAL_BUMP_MS)) queue.unshift(was);
    this.queue.splice(0, this.queue.length, { message, celebrate: false, ms, urgent: true }, ...queue.slice(0, TOAST_QUEUE));
    this.showing = null;
    this.heldUntil = 0;
    this.flush();
  }

  private showToast(message: string, celebrate: boolean, ms: number, urgent = false): void {
    this.el.textContent = message;
    this.el.classList.toggle("celebrate", celebrate);
    this.el.classList.remove("show");
    this.placeToast(message, urgent);
    // Restart the slide-in even when a toast is already showing.
    void this.el.offsetWidth;
    this.el.classList.add("show");
    clearTimeout(this.timer);
    this.timer = window.setTimeout(() => this.el.classList.remove("show"), toastMs(message, celebrate, ms));
  }

  /**
   * Put the toast (with `message`) clear of what's pinned under the top bar (the goals; the picking card): below it if
   * they'd overlap (on a phone they always do). Clear of an open card too: beside it if there's room (a phone on its
   * side), else just above it. False if a card leaves it no room (it'd cover the card's top rows). Measured when a toast
   * shows, not per frame.
   */
  private placeToast(message: string, urgent = false): boolean {
    if (!this.fitToast(message, urgent)) return false;
    // Wherever it went, clear of the tray (QA, 667x375: a three-line toast beside a docked card reached 2 px into it).
    const t = this.el;
    const floor = this.toastFloor();
    if (t.offsetTop + t.offsetHeight > floor) t.style.top = `${Math.max(this.toastAbove, Math.round(floor - t.offsetHeight))}px`;
    return true;
  }

  /** How high the tray's clamp may lift the toast: clear of the goals it was put under (see `fitToast`). */
  private toastAbove = 8;

  /**
   * In the room left of a docked card (`card`), down to `floor`: the highest place clear of what's pinned under the
   * top bar (the goals: below them or beside them), at the width it has there, else narrower a step at a time down to
   * 200 px (more lines). False if none: it's left as it was. A few layouts, as it shows.
   */
  private besideNarrower(card: DOMRect, floor: number): boolean {
    const t = this.el;
    const was = [t.style.left, t.style.top, t.style.maxWidth];
    const pinned = [...this.host.root.querySelectorAll<HTMLElement>(".goals, .piece-card.group")]
      .filter((p) => !p.hidden && p.offsetParent !== null && getComputedStyle(p).visibility !== "hidden")
      .map((p) => p.getBoundingClientRect())
      .filter((q) => q.width > 0)
      // (8 px kept from them, as under them: `clearSpot` keeps 4 of its own.)
      .map((q) => ({ left: q.left - 4, top: q.top - 4, right: q.right + 4, bottom: q.bottom + 4 }));
    t.style.top = t.style.left = "";
    const area = { left: 0, right: card.left - 8, top: t.offsetTop, bottom: floor };
    const widest = Math.round(card.left - 24);
    const widths: number[] = [];
    for (let w = widest; w > 200 && widths.length < 6; w *= 0.85) widths.push(Math.round(w));
    widths.push(200);
    for (const width of widths) {
      t.style.maxWidth = `${width}px`;
      const spot = clearSpot(pinned, t.offsetWidth, t.offsetHeight, area);
      if (spot) {
        t.style.left = `${spot.x}px`;
        t.style.top = `${spot.top}px`;
        this.toastAbove = spot.top;
        return true;
      }
    }
    [t.style.left, t.style.top, t.style.maxWidth] = was;
    return false;
  }

  /**
   * How low the toast as laid out may reach: clear of the tray by 6 px (or of the screen's foot), less what its tilt
   * takes. One rule, for beside a card as anywhere (QA: beside a card wanted 10 px, the clamp 6, so a toast between
   * the two went over the engine card's Go). By layout, not its box: the toast slides in, its box a little higher till
   * it's shown; shown, it's tilted 0.8°, a corner that much lower (QA: a wide one cleared the tray by 1-2 px).
   */
  private toastFloor(): number {
    const t = this.el;
    const tilt = Math.ceil((t.offsetWidth * Math.sin((0.8 * Math.PI) / 180)) / 2);
    const tray = this.host.tray.getBoundingClientRect();
    const out = tray.height > 0 && getComputedStyle(this.host.tray).visibility !== "hidden";
    return (out ? tray.top - 6 : window.innerHeight - 8) - tilt;
  }

  /**
   * The toast over a docked card (`card`, at `box`; `below`: the foot of the goals, 0 if none): under the goals at its
   * own width if that covers none of the card's controls; else as wide as the card, over its title or text, on the
   * first rows that keep its controls clear; else where it covers fewest, its main button (Go) counting most (QA: a
   * toast over the engine card hid Go). Measured when it shows: a few layouts.
   */
  private overCard(card: HTMLElement, box: DOMRect, below: number): void {
    const t = this.el;
    const controls = [...card.querySelectorAll<HTMLElement>("button, input, select, .chip, [role=switch]")]
      .filter((c) => c.offsetParent !== null)
      .map((c) => ({ q: c.getBoundingClientRect(), main: c.classList.contains("primary") || c.classList.contains("go") }));
    // (By layout, not its box, which is higher while it slides in: its middle across is `offsetLeft`, as it's centred.)
    const cost = () => {
      const l = t.offsetLeft - t.offsetWidth / 2;
      const r = l + t.offsetWidth;
      const top = t.offsetTop;
      const bottom = top + t.offsetHeight;
      let n = 0;
      for (const { q, main } of controls) if (q.right > l && q.left < r && q.bottom > top && q.top < bottom) n += main ? 10 : 1;
      return n;
    };
    const floor = this.toastFloor();
    // Under the goals, at its own width.
    t.style.top = t.style.left = t.style.maxWidth = "";
    if (below > 0) t.style.top = `${Math.round(below + 22)}px`;
    let best = { cost: cost(), left: "", maxWidth: "", top: t.style.top };
    if (best.cost === 0) return;
    // Over the card, as wide as it: from its top, then under each of its controls.
    t.style.left = `${Math.round((box.left + box.right) / 2)}px`;
    t.style.maxWidth = `${Math.round(box.width - 16)}px`;
    const h = t.offsetHeight;
    const tops = [box.top + 4, ...controls.map(({ q }) => q.bottom + 4)].filter((y) => y + h <= floor).sort((a, b) => a - b);
    for (const y of tops) {
      t.style.top = `${Math.round(y)}px`;
      const c = cost();
      if (c < best.cost) best = { cost: c, left: t.style.left, maxWidth: t.style.maxWidth, top: t.style.top };
      if (c === 0) break;
    }
    t.style.left = best.left;
    t.style.maxWidth = best.maxWidth;
    t.style.top = best.top;
  }

  /** Where a toast goes (see `placeToast`): false if there's no room for it now. */
  private fitToast(message: string, urgent: boolean): boolean {
    const t = this.el;
    t.textContent = message;
    t.style.top = t.style.left = t.style.maxWidth = "";
    this.toastAbove = 8;
    let r = t.getBoundingClientRect();
    const cardEls = [...this.host.root.querySelectorAll<HTMLElement>(".card")].filter((c) => !c.hidden && c.offsetParent !== null && !c.classList.contains("group"));
    const cards = cardEls.map((c) => c.getBoundingClientRect());
    const over = (q: DOMRect) => !(q.right < r.left || q.left > r.right || q.bottom < r.top || q.top > r.bottom);
    // Beside a card (on a phone on its side, cards dock at the right, under the top bar): in the room to its left.
    const beside = cards.find((q) => over(q) && q.left >= 200);
    if (beside) {
      t.style.left = `${Math.round(beside.left / 2)}px`;
      t.style.maxWidth = `${Math.round(beside.left - 24)}px`;
      r = t.getBoundingClientRect();
    }
    // Below what's pinned under the top bar where it would be.
    const underPinned = () => {
      let below = 0;
      for (const p of this.host.root.querySelectorAll<HTMLElement>(".goals, .piece-card.group")) {
        // (Put away by the map or the board, the goals keep their box: QA, the toast went under them, over the map's labels.)
        if (p.hidden || p.offsetParent === null || getComputedStyle(p).visibility === "hidden") continue;
        const q = p.getBoundingClientRect();
        if (q.width === 0 || q.right < r.left || q.left > r.right || q.bottom < r.top) continue;
        below = Math.max(below, q.bottom);
      }
      if (below > 0) {
        t.style.top = `${Math.round(below + 22)}px`;
        r = t.getBoundingClientRect();
      }
      // (The tray's clamp never lifts it back into them: QA, a toast over a docked card went up into the goals pill.)
      this.toastAbove = below > 0 ? below + 8 : 8;
      return below;
    };
    const below = underPinned();
    if (beside) {
      const floor = this.toastFloor();
      if (t.offsetTop + t.offsetHeight <= floor) return true;
      // Short of room down to the tray: nearer the goals, down to 8 px under them (QA, 740x360: two lines missed by a
      // pixel and went over the engine card's Go).
      if (below > 0 && floor - t.offsetHeight >= below + 8) {
        t.style.top = `${Math.round(floor - t.offsetHeight)}px`;
        return true;
      }
      // Narrower, more lines, anywhere in the room left of the card clear of the goals (beside them too), down to
      // 200 px (QA: three lines at 740x360 went over the card's Go).
      if (this.besideNarrower(beside, floor)) return true;
      // Nowhere there (QA, 667 wide: six lines, pushed up off the tray over the goals and the date): over the card
      // instead, where it covers none of its controls if it can (see `overCard`).
      this.overCard(cardEls[cards.indexOf(beside)], beside, below);
      return true;
    }
    if (this.host.root.classList.contains("map-open")) {
      this.fitToastOnMap();
      return true;
    }
    // Over a card (a tall one, on a phone held upright): just above its top edge if it fits there, else no room.
    const card = cards.find(over);
    if (!card) return true;
    const h = t.offsetHeight;
    if (card.top - t.offsetTop >= h + 8) {
      t.style.top = `${Math.round(card.top - h - 8)}px`;
      return true;
    }
    // No room above it: a toast that answers the player (urgent) shows now all the same, at the card's foot, just
    // above the tray (QA: over its top it hid the card's ✕ and title); any other waits for the card to close.
    if (!urgent) return false;
    t.style.top = `${Math.round(card.bottom - h - 10)}px`;
    return true;
  }

  /**
   * The map open: the toast clear of its labels and badges (QA: it covered the top ones), between the top bar and the
   * map's bar. The highest clear place, in the middle or at a side; else made narrower (more lines) and tried again;
   * else wherever it hides least, never a badge if a label will do (see `leastCovered`). Measured as it shows (and again
   * once the view settles: `mapSettled`), a few layouts, nothing per frame.
   */
  private fitToastOnMap(): void {
    const t = this.el;
    const labels: Label[] = [...this.host.root.querySelectorAll<HTMLElement>(".map-marker:not(.off)")].map((m) => {
      const q = m.getBoundingClientRect();
      return { left: q.left, top: q.top, right: q.right, bottom: q.bottom, badge: m.classList.contains("kind-ruin") };
    });
    const bar = this.host.root.querySelector<HTMLElement>(".map-bar")?.getBoundingClientRect();
    const vw = document.documentElement.clientWidth;
    const top = t.offsetTop;
    const bottom = bar && bar.height > 0 ? bar.top - 12 : window.innerHeight - 12;
    const natural = t.offsetWidth;
    // (Narrower a step at a time, more lines each, down to a readable 220 px: a gap between labels is found at most a
    // step's width short. Each is one layout.)
    const widths = [0];
    for (let w = natural * 0.85; w > 220 && widths.length < 7; w *= 0.85) widths.push(Math.round(w));
    if (natural > 220) widths.push(220);
    // Clear of the labels through its slide in too (it starts `TOAST_SLIDE` px higher), if there's room for that at any
    // width; else clear once it's in (QA: reserving the slide, a toast fell back to covering a label by 10 px when it
    // fitted clear without).
    for (const slide of [TOAST_SLIDE, 0]) {
      const area = { left: 0, right: vw, top: top - slide, bottom };
      for (const width of widths) {
        t.style.maxWidth = width ? `${width}px` : "";
        const spot = clearSpot(labels, t.offsetWidth, t.offsetHeight + slide, area);
        if (spot) {
          t.style.left = `${spot.x}px`;
          t.style.top = `${spot.top + slide}px`;
          return;
        }
      }
    }
    // Nowhere clear: where it hides least (see `leastCovered`), once it's in.
    let fallback: { width: number; spot: Spot; cost: number } | null = null;
    for (const width of widths) {
      t.style.maxWidth = width ? `${width}px` : "";
      const least = leastCovered(labels, t.offsetWidth, t.offsetHeight, { left: 0, right: vw, top, bottom });
      if (!fallback || least.cost < fallback.cost) fallback = { width, spot: least, cost: least.cost };
    }
    if (!fallback) return;
    t.style.maxWidth = fallback.width ? `${fallback.width}px` : "";
    t.style.left = `${fallback.spot.x}px`;
    t.style.top = `${fallback.spot.top}px`;
  }
}
