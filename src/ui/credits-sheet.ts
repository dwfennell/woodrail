import { type Msg, msg, say, tr } from "../i18n";
import { el } from "./dom";

/**
 * ☰ Credits: the things Woodrail is made with that ask to be named. The EFF's word list (CC BY 3.0, for the cloud
 * save's code words) needs its attribution and licence link somewhere a player can find it; the font and the
 * libraries are named with their licences too. Opened from the menu; nothing is drawn till it is.
 */

export interface Credit {
  /** What it is, as a player would call it: its own name, in every language. */
  what: string;
  /** Who made it: names (`msg` where they're joined by a word). */
  by: string;
  /** What it's used for in the game. */
  use: Msg;
  licence: string;
  /** The licence's text, or the work's own page where it gives the licence. */
  link: string;
  /** The work's page (optional). */
  home?: string;
}

export const CREDITS: readonly Credit[] = [
  {
    // not shown: names, the same in every language
    what: "EFF Short Wordlist 1",
    // not shown: names, the same in every language
    by: "Electronic Frontier Foundation",
    use: msg("The words in your cloud save code (cut to 1024 words)"),
    // not shown: names, the same in every language
    licence: "CC BY 3.0",
    link: "https://creativecommons.org/licenses/by/3.0/",
    home: "https://www.eff.org/dice",
  },
  {
    // not shown: names, the same in every language
    what: "Nunito",
    by: msg("Vernon Adams, Cyreal and Jacques Le Bailly"),
    use: msg("The lettering"),
    // not shown: names, the same in every language
    licence: "SIL Open Font License 1.1",
    link: "https://openfontlicense.org/",
    home: "https://fonts.google.com/specimen/Nunito",
  },
  {
    // not shown: names, the same in every language
    what: "Lilita One",
    // not shown: names, the same in every language
    by: "Juan Montoreano",
    use: msg("The titles and buttons"),
    // not shown: names, the same in every language
    licence: "SIL Open Font License 1.1",
    link: "https://openfontlicense.org/",
    home: "https://fonts.google.com/specimen/Lilita+One",
  },
  // not shown: names, the same in every language
  { what: "three.js", by: msg("The three.js authors"), use: msg("Drawing the 3D world"), licence: "MIT", link: "https://github.com/mrdoob/three.js/blob/dev/LICENSE" },
  // not shown: names, the same in every language
  { what: msg("three-mesh-bvh and three-bvh-csg"), by: "Garrett Johnson", use: msg("Carving the track pieces"), licence: "MIT", link: "https://github.com/gkjohnson/three-mesh-bvh/blob/master/LICENSE" },
  // not shown: names, the same in every language
  { what: "polygon-clipping", by: "Mike Fogel", use: msg("Shaping the track pieces"), licence: "MIT", link: "https://github.com/mfogel/polygon-clipping/blob/master/LICENSE" },
  // not shown: names, the same in every language
  { what: "meshoptimizer", by: "Arseny Kapoulkine", use: msg("Simpler buildings far away"), licence: "MIT", link: "https://github.com/zeux/meshoptimizer/blob/master/LICENSE.md" },
  // not shown: names, the same in every language
  { what: "Zod", by: "Colin McDonnell", use: msg("Checking saves as they load"), licence: "MIT", link: "https://github.com/colinhacks/zod/blob/main/LICENSE" },
  // not shown: names, the same in every language
  { what: "Capacitor", by: "Ionic", use: msg("The Android and iPhone apps"), licence: "MIT", link: "https://github.com/ionic-team/capacitor/blob/main/LICENSE" },
];

function link(href: string, text: string): HTMLAnchorElement {
  const a = el("a", "credits-link", text);
  a.href = href;
  a.target = "_blank";
  a.rel = "noopener noreferrer";
  return a;
}

export class CreditsSheet {
  readonly root = el("div", "card report-card credits-sheet");
  private drawn = false;

  constructor(parent: HTMLElement) {
    const r = this.root;
    r.hidden = true;
    r.setAttribute("role", "dialog");
    r.setAttribute("aria-label", tr("Credits"));
    r.addEventListener("pointerdown", (e) => e.stopPropagation());
    r.addEventListener("keydown", (e) => {
      if (e.key === "Escape") this.hide();
      e.stopPropagation();
    });
    parent.appendChild(r);
  }

  private draw(): void {
    const list = el("ul", "credits-list");
    for (const c of CREDITS) {
      const li = el("li", "credits-item");
      const head = el("div", "credits-what");
      // (A name has no words to say: it comes back as it is.)
      const what = say(c.what as Msg);
      head.append(c.home ? link(c.home, what) : el("span", "", what));
      li.append(head, el("div", "credits-by", `${say(c.by as Msg)}. ${say(c.use)}.`));
      const lic = el("div", "credits-licence");
      lic.append(link(c.link, c.licence));
      li.append(lic);
      list.append(li);
    }
    const row = el("div", "card-row");
    const close = el("button", "chip text primary credits-close", tr("Close"));
    close.type = "button";
    close.addEventListener("click", (e) => {
      e.stopPropagation();
      this.hide();
    });
    row.append(close);
    this.root.append(el("div", "card-title", tr("Credits")), el("p", "credits-intro", tr("Woodrail is made with these, with thanks.")), list, row);
    this.drawn = true;
  }

  show(): void {
    if (!this.drawn) this.draw();
    this.root.hidden = false;
    this.root.querySelector<HTMLButtonElement>(".credits-close")?.focus({ preventScroll: true });
  }

  hide(): void {
    this.root.hidden = true;
  }
}
