import { hintSeen, markHintSeen, unmarkHintSeen } from "../ui/prefs";
import { msg, say } from "../i18n";

/** What a pin does, said the first time a switch is pinned. */
export const PIN_HINT = msg("Pinned: trains on a route won't change this switch. Hold again to unpin.");
/** How to pin, said once before the first pin: the first time a lever is tapped, or a train throws a switch in view. */
export const PIN_HOW_HINT = msg("Hold a switch's lever to pin it: trains on a route then leave it as it is");
/** Said each time a switch is unpinned (its peg goes, its burned chevrons turn from red back to brown). */
export const UNPINNED = msg("Unpinned");

/** Which pin hints have been said (see `PinHint.state`). */
export interface PinHintState {
  seen: boolean;
  howSeen: boolean;
}

/**
 * The pinning hints (QA N3): how to pin, once before the first pin (the first time a lever is tapped, or a routed
 * train throws a switch in view, whichever comes first, and never once a switch has been pinned); what a pin does, the
 * first time ever one is; and a word each time one is unpinned. Once means once on this device.
 */
export class PinHint {
  constructor(
    private seen = hintSeen("pin-switch"),
    private howSeen = hintSeen("pin-switch-how"),
  ) {}

  /** A switch was pinned (`on`) or unpinned: the words to say, or null. */
  next(on: boolean): string | null {
    if (!on) return say(UNPINNED);
    // (Pinned already: how to pin goes without saying from now on.)
    this.markHow();
    if (this.seen) return null;
    this.seen = true;
    markHintSeen("pin-switch");
    return say(PIN_HINT);
  }

  /** A lever was tapped, or a train threw a switch in view: how to pin, the first time (before any pin), else null. */
  how(): string | null {
    if (this.howSeen || this.seen) return null;
    this.markHow();
    return say(PIN_HOW_HINT);
  }

  /** Which hints have been said, to put back with `restore`. */
  state(): PinHintState {
    return { seen: this.seen, howSeen: this.howSeen };
  }

  /**
   * Put the hints back as they were at `was` (here and on the device): a pin undone, the lift of a tap delivered late,
   * didn't happen, so what it said doesn't count (QA: a slow phone's first tap on a lever said what a pin does, and how
   * to pin never came).
   */
  restore(was: PinHintState): void {
    if (this.seen && !was.seen) unmarkHintSeen("pin-switch");
    if (this.howSeen && !was.howSeen) unmarkHintSeen("pin-switch-how");
    this.seen = was.seen;
    this.howSeen = was.howSeen;
  }

  private markHow(): void {
    if (this.howSeen) return;
    this.howSeen = true;
    markHintSeen("pin-switch-how");
  }
}
