import { tr } from "../i18n";
import { titleOffers, type TitleOffer } from "../persist/cloud-known";
import { SAVE_VERSION } from "../persist/save";
import type { TitleScreen } from "../ui/title";
import { cloud, CLOUD_NOTE_KEY, type CloudNotes, reloadInto } from "./boot-env";
import { loading, toys } from "./loading-screen";
import type { GameMode } from "./modes";

export interface TitleHost {
  readonly title: TitleScreen;
  /** What the cloud said at start-up for each mode, shown once it's played (a later check adds to it). */
  readonly cloudNotes: CloudNotes;
  /** The title's cards as storage has them now. */
  readonly showTitleCards: () => void;
  /** Start playing a mode from its save. */
  readonly play: (next: GameMode, fresh: boolean) => void;
  /** The railway is a newer tab's now: its card. */
  readonly openElsewhere: () => void;
}

/**
 * The title's own business, pulled out of `main.ts`: the cloud railways it offers and its "Continue from cloud", and
 * the opening screen at start-up (the title over the loading screen's name and train, laid out as one group, and the
 * loading screen let go once a mode is chosen). Showing the title over the map, and what pauses behind it, stay in
 * `boot()`.
 */
export class TitleController {
  /** The title is up over the opening screen (at start-up), not over the map: the map shows once a mode is chosen. */
  overOpening = false;
  /** A mode was chosen on the opening screen, and the map is about to be built. */
  leaving = false;
  /** The remembered codes asked of the cloud again, once a page, in the background (`refreshCloudOffers`). */
  private knownRefreshed = false;
  /** How far the name and the train have glided (px), to work out where they'd be unmoved (`placeCards`). */
  private readonly glide = { name: 0, train: 0 };
  private readonly refreshToys = () => {
    toys?.refresh();
    this.placeCards();
  };

  constructor(private readonly host: TitleHost) {}

  /** The cloud railways the title offers (cloud-known.ts), from what's remembered: no waiting on the cloud. */
  readonly showCloudOffers = (): void => {
    if (cloud) this.host.title.setCloudOffers(titleOffers(cloud.known.list(), cloud.currentCode(), SAVE_VERSION));
  };

  /** The remembered codes asked of the cloud again, once a page, in the background: the offers redrawn if they changed. */
  refreshCloudOffers(): void {
    this.showCloudOffers();
    if (!cloud || this.knownRefreshed) return;
    this.knownRefreshed = true;
    void cloud.refreshKnown().then((changed) => changed && this.host.title.shown && this.showCloudOffers(), () => {});
  }

  /**
   * The title's "Continue from cloud": under the code in use, the mode's copy checked again with the start-up check's
   * rules (newer wins, the other kept as the backup); under a code used before, that code taken up again (this device's
   * railways kept as backups), as the cloud card's Load does. Either way the game starts again on what storage holds.
   */
  async continueCloud(offer: TitleOffer): Promise<string | void> {
    if (!cloud) return;
    const offline = tr("Can't reach the cloud right now. Try again soon.");
    if (offer.current) {
      const res = await cloud.takeNewer(offer.mode);
      if (!res.ok && res.error === "elsewhere") return this.host.openElsewhere();
      // (Not this device's own started instead: it'd be taken for the cloud's.)
      if (!res.ok && res.error === "room") return tr("Couldn't bring it back: there's no room on this device");
      if (!res.ok) return res.error === "offline" ? offline : res.error === "newer" ? tr("Saved by a newer Woodrail: reload the page to update, then try again") : tr("Still saving: try again in a moment");
      if (res.changed) {
        try {
          if (res.note) sessionStorage.setItem(CLOUD_NOTE_KEY, JSON.stringify({ mode: offer.mode, note: res.note }));
        } catch {
          // (Not said.)
        }
        reloadInto(offer.mode);
        return;
      }
      // (This device's own was the later: nothing taken, nothing lost.)
      if (res.note) this.host.cloudNotes[offer.mode] = res.note;
      this.host.play(offer.mode, false);
      return;
    }
    const res = await cloud.useCode(offer.code);
    if (res.ok) {
      reloadInto(res.took.includes(offer.mode) ? offer.mode : (res.took[0] ?? offer.mode));
      return;
    }
    if (res.error === "elsewhere") return this.host.openElsewhere();
    if (res.error === "nothing") {
      cloud.known.forget(offer.code);
      // (Redrawn a moment later: the message is read first.)
      setTimeout(this.showCloudOffers, 4000);
      return tr("That railway isn't saved online any more");
    }
    return res.error === "newer" ? tr("Saved by a newer Woodrail: reload the page to update, then try again") : res.error === "tries" ? tr("Too many tries from here: wait a minute, then try again") : offline;
  }

  /**
   * At start-up: the title over the opening screen (its toys behind the cards). `boot()` has hidden the HUD and paused
   * the map, built and waiting unseen.
   */
  showOverOpening(): void {
    const { title } = this.host;
    loading?.classList.add("behind-title");
    title.root.classList.add("over-opening");
    // (Its cards wait unseen, and can't be pressed, till they're placed: moved under a finger, a tap on Continue
    // ended on the card round it and did nothing (QA).)
    title.root.classList.add("placing");
    this.host.showTitleCards();
    this.refreshCloudOffers();
    // Of the loading screen's toys, just the train stays, right where it is, under the name: the cards come in below it.
    toys?.showTrainOnly();
    this.settleHop();
    this.placeCards();
    addEventListener("resize", this.refreshToys);
  }

  /** Loaded: the name's letters stop hopping (each finishes the hop it's in), so the title screen sits still. */
  private settleHop(): void {
    for (const block of loading?.querySelectorAll<HTMLElement>(".wb") ?? []) {
      for (const a of block.getAnimations()) {
        const done = a.effect?.getComputedTiming().currentIteration;
        if (typeof done === "number") a.effect?.updateTiming({ iterations: done + 1 });
      }
    }
  }

  /**
   * The title over the opening screen, laid out once the train's drawn (the next frame): the name, the train and the
   * cards as one group in the middle of the screen. The name and the train glide there (moved whole: the train is
   * never drawn afresh); the cards fade in below.
   */
  private placeCards(): void {
    const { title } = this.host;
    const glide = this.glide;
    requestAnimationFrame(() =>
      requestAnimationFrame(() => {
        if (!this.overOpening) return;
        const name = loading?.querySelector<HTMLElement>("h1");
        const canvas = loading?.querySelector<HTMLElement>(".loading-toys");
        const span = toys?.trainSpan;
        const cards = title.root.querySelector<HTMLElement>(".title-cards");
        if (!name || !canvas || !span || !cards) {
          title.root.style.paddingTop = `${Math.round(innerHeight * 0.4)}px`;
          title.root.classList.remove("placing");
          return;
        }
        // Where they'd be unmoved.
        const n = name.getBoundingClientRect();
        const nameTop = n.top - glide.name;
        const trainTop = span.top - glide.train;
        const trainH = span.bottom - span.top;
        const gap = Math.min(28, innerHeight * 0.03);
        // On a short screen (a phone on its side) the train gives up its place, so the cards' buttons stay on screen.
        const withTrain = n.height + gap + trainH + gap + cards.offsetHeight <= innerHeight - 12;
        const trainSlot = withTrain ? trainH + gap : 0;
        const total = n.height + gap + trainSlot + cards.offsetHeight;
        const top = Math.max(12, (innerHeight - total) / 2);
        glide.name = top - nameTop;
        glide.train = top + n.height + gap - trainTop;
        for (const [el, dy] of [
          [name, glide.name],
          [canvas, glide.train],
        ] as const) {
          el.style.transition = "transform 0.7s cubic-bezier(0.3, 0.7, 0.2, 1), opacity 0.4s";
          // not shown: a style
          el.style.transform = `translateY(${Math.round(dy)}px)`;
        }
        canvas.style.opacity = withTrain ? "" : "0";
        title.root.style.paddingTop = `${Math.round(top + n.height + gap + trainSlot)}px`;
        title.root.classList.remove("placing");
      }),
    );
  }

  /**
   * The loading screen fades out (0.6 s) and is then taken out of the page, its toys and its letters' hop with it
   * (left in, merely transparent, the hop would keep the page restyling every frame).
   */
  dismissLoading(): void {
    loading?.classList.add("done");
    setTimeout(() => {
      toys?.stop();
      if (loading) loading.style.display = "none";
    }, 700);
  }

  /** The opening screen goes (fading over the map) once a mode is chosen. */
  leaveOpening(): void {
    if (!this.overOpening) return;
    this.overOpening = false;
    const { title } = this.host;
    title.root.classList.remove("over-opening", "placing");
    title.root.style.paddingTop = "";
    this.dismissLoading();
    removeEventListener("resize", this.refreshToys);
  }
}
