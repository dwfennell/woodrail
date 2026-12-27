/**
 * Which of a card's buttons have just moved. A tap that comes down on a button that had only just moved there (the card
 * changed size under the finger) was meant for what was there before, and is dropped (hud.ts). A button that's only
 * drawn again where one saying the same stood (a town's card, its numbers changing) hasn't moved: its tap counts.
 */

/** A tap coming down this soon (ms) after its button moved is dropped. */
export const CARD_MOVED_MS = 150;
/** Moved by more than this many px: moved, as far as a finger's concerned. */
const MOVED_PX = 6;

/** What's read of a button (an `HTMLElement`). */
export interface CardButton {
  readonly className: string;
  readonly textContent: string | null;
  getBoundingClientRect(): { left: number; top: number; width: number };
}
interface Place {
  readonly says: string;
  readonly x: number;
  readonly y: number;
}

export class MovedButtons {
  /** Where each button was when its card last changed size. */
  private readonly at = new WeakMap<CardButton, Place>();
  /** Where each card's shown buttons were then, for one drawn again since. */
  private readonly last = new WeakMap<object, Place[]>();
  private readonly movedAt = new WeakMap<CardButton, number>();

  /** `card` has changed size, its buttons now `buttons` (called then, not per frame). */
  note(card: object, buttons: Iterable<CardButton>, now: number): void {
    const before = this.last.get(card);
    const places: Place[] = [];
    for (const b of buttons) {
      const r = b.getBoundingClientRect();
      const place: Place = { says: `${b.className}\n${b.textContent}`, x: r.left, y: r.top };
      const near = (p: Place): boolean => Math.abs(p.x - place.x) <= MOVED_PX && Math.abs(p.y - place.y) <= MOVED_PX;
      const was = this.at.get(b);
      // (One shown for the first time, or come into place as the card opened, has moved; one hidden takes no taps.)
      const stayed = was ? near(was) : !!before?.some((p) => p.says === place.says && near(p));
      if (!stayed) this.movedAt.set(b, now);
      this.at.set(b, place);
      if (r.width > 0) places.push(place);
    }
    this.last.set(card, places);
  }

  /** When `b` last moved (ms), if it has. */
  get(b: CardButton): number | undefined {
    return this.movedAt.get(b);
  }

  /** `b` moved too short a while ago for a tap on it at `now` to be meant for it. */
  justMoved(b: CardButton, now: number): boolean {
    return now - (this.movedAt.get(b) ?? -Infinity) < CARD_MOVED_MS;
  }
}
