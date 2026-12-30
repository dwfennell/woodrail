import { msg, say, tr } from "../i18n";
import type { Stats } from "../stats/stats";
import { chip, el } from "./dom";

const WHAT = msg("Share your play stats under a random number made on this device, so we can see how a player gets on (which goals, how long, in which language, any errors), and now and then a copy of your railway, to see what people build. No names, nothing that says who you are.");
/** Plain counts (on unless turned off), said in the menu's card. */
const COUNTS = msg("Either way, Woodrail counts how many games start, which goals are reached, a few moments between them (like a second engine, a research learned or a help page opened), how long play lasts, which language the game is in and which your browser asks for, with no number or anything kept on your device: nothing tells one player from another.");
/** For a player who said yes before the question mentioned railways. */
const MAPS = msg("Can we also have a copy of your railway now and then? It shows us what people build. No names, nothing that says who you are.");

/**
 * "Help improve Woodrail": asks once (after the first goods are delivered) whether to share play stats under a random id, and from the
 * menu shows the answer and lets it be changed, and plain counts (no id) turned off or on (see stats/stats.ts).
 */
export class StatsCard {
  readonly root = el("div", "card cloud-card stats-card");

  constructor(
    parent: HTMLElement,
    private readonly stats: Stats,
    private readonly toast: (m: string) => void,
  ) {
    this.root.hidden = true;
    this.root.addEventListener("pointerdown", (e) => e.stopPropagation());
    parent.appendChild(this.root);
  }

  get open(): boolean {
    return !this.root.hidden;
  }

  /**
   * The one-time question. (Or, for a player sharing stats from before railways were part of it, the one about
   * railways alone: a no keeps the stats.)
   */
  ask(): void {
    const r = this.root;
    const maps = this.stats.asksAboutMaps;
    r.replaceChildren(el("div", "card-title", `💛 ${maps ? tr("Thanks for sharing stats!") : tr("Help improve Woodrail?")}`), el("p", "cloud-text", say(maps ? MAPS : WHAT)));
    const row = el("div", "card-row");
    row.append(
      maps ? chip(tr("Just stats"), "stats-no", () => this.answerMaps(false)) : chip(tr("No thanks"), "stats-no", () => this.answer(false)),
      maps ? chip(tr("Yes, share it"), "primary stats-yes", () => this.answerMaps(true)) : chip(tr("Yes, share"), "primary stats-yes", () => this.answer(true)),
    );
    r.append(row, el("p", "cloud-credit", maps ? tr("You can change this any time in the ☰ menu.") : tr("Without a yes, Woodrail only counts plays, goals and languages, with nothing that tells players apart. Change either in the ☰ menu.")));
    r.hidden = false;
  }

  /** From the menu: what's chosen, and a switch. */
  show(): void {
    const r = this.root;
    const on = this.stats.consent === "yes";
    const maps = this.stats.shareMaps;
    r.replaceChildren(
      el("div", "card-title", `💛 ${tr("Help improve Woodrail")}`),
      el("p", "cloud-text", say(WHAT)),
      el("div", "cloud-status", on ? (maps ? tr("Sharing: thank you!") : tr("Sharing stats, not your railway: thank you!")) : tr("Not sharing")),
    );
    const row = el("div", "card-row");
    row.append(
      chip(on ? tr("Stop sharing") : tr("Share||a button: play stats, with us"), on ? "" : "primary", () => {
        this.stats.setConsent(!on);
        this.show();
      }),
    );
    // (Sharing: the railway can go on or off by itself.)
    if (on) {
      row.append(
        chip(maps ? tr("Not my railway") : tr("Share my railway too"), "", () => {
          this.stats.setMaps(!maps);
          this.show();
        }),
      );
    }
    row.append(chip(tr("Done"), "", () => this.hide()));
    const counts = this.stats.countsOn;
    const countRow = el("div", "card-row");
    countRow.append(
      chip(counts ? tr("Stop counting") : tr("Count again"), "stats-counts", () => {
        this.stats.setCounts(!counts);
        this.show();
      }),
    );
    r.append(row, el("p", "cloud-text stats-counts-text", say(COUNTS)), el("div", "cloud-status stats-counts-status", counts ? (on ? tr("Counting: on (your shared stats count instead)") : tr("Counting: on")) : tr("Counting: off")), countRow);
    r.hidden = false;
  }

  /** Put away. (By Esc or Back, the question is not answered: it's asked again another time.) */
  hide(): void {
    this.root.hidden = true;
  }

  private answerMaps(yes: boolean): void {
    this.stats.setMaps(yes);
    this.hide();
    this.toast(yes ? tr("Thank you! We'd love to see it.") : tr("No problem: just the stats, then."));
  }

  private answer(yes: boolean): void {
    this.stats.setConsent(yes);
    this.hide();
    this.toast(yes ? tr("Thank you! That helps a lot.") : tr("No problem: your stats and railway stay with you."));
  }
}
