import { type Language, setLanguage } from "./index";

/**
 * Which language the game is played in, and fetching it. The link's (`?lang=xx`, for testing) comes first, then the
 * player's choice in the ☰ menu (kept on this device), then the first of the browser's languages the game may take from it
 * (`byBrowser`: only English so far), then English. The game's English is in the code; any other is a file of its own, fetched beside the models as the game
 * loads, so the first download doesn't grow with them.
 */

export interface LanguageInfo {
  readonly code: string;
  /** What it calls itself, for the menu. */
  readonly name: string;
  /**
   * Offered to players, in the menu. Not offered: only by `?lang=`. Offered once the whole game is in it and the checks
   * pass (scripts/i18n/messages.test.mjs, `npm run e2e:languages`).
   */
  readonly offered: boolean;
  /**
   * Played in without being chosen, where the browser asks for it. Not for a machine's words no player has read yet: those
   * are only for who picks them (the user, 2026-12-29).
   */
  readonly byBrowser: boolean;
  /** Its words (null: English, which is in the code). */
  readonly load: (() => Promise<Language>) | null;
}

export const LANGUAGES: readonly LanguageInfo[] = [
  { code: "en", name: "English", offered: true, byBrowser: true, load: null },
  { code: "de", name: "Deutsch", offered: true, byBrowser: false, load: () => import("./lang/de").then((m) => m.default) },
  { code: "fr", name: "Français", offered: true, byBrowser: false, load: () => import("./lang/fr").then((m) => m.default) },
  { code: "es", name: "Español", offered: true, byBrowser: false, load: () => import("./lang/es").then((m) => m.default) },
  { code: "xx", name: "⟦Pseudo⟧", offered: false, byBrowser: false, load: () => import("./pseudo").then((m) => m.PSEUDO) },
];

const KEY = "woodrail.language";

/** The player's choice in the menu, or null (none made, or no storage). */
export function savedLanguage(): string | null {
  try {
    return localStorage.getItem(KEY);
  } catch {
    return null;
  }
}

export function saveLanguage(code: string): void {
  try {
    localStorage.setItem(KEY, code);
  } catch {
    // storage unavailable: the browser's language again next time
  }
}

/**
 * The language to play in: `link` (any the game has), else `saved`, else the first of `browser`'s the game takes from it
 * (`byBrowser`; "de-AT" is met by "de"), else English.
 */
export function pickLanguage(link: string | null, saved: string | null, browser: readonly string[], all: readonly LanguageInfo[] = LANGUAGES): LanguageInfo {
  const offered = all.filter((l) => l.offered);
  const asked = all.find((l) => l.code === link) ?? offered.find((l) => l.code === saved);
  if (asked) return asked;
  const taken = offered.filter((l) => l.byBrowser);
  for (const b of browser) {
    const tag = b.toLowerCase();
    // (Its own tag first ("pt-br"), then its language alone.)
    const found = taken.find((l) => l.code.toLowerCase() === tag) ?? taken.find((l) => l.code.toLowerCase() === tag.split("-")[0]);
    if (found) return found;
  }
  return all[0];
}

/**
 * The language the browser asks for first, for the play stats (docs/stats.md): one the game is offered in, else
 * "other". Never the browser's own tag, which says more about a player than the stats need.
 */
export function browserLanguage(browser: readonly string[], all: readonly LanguageInfo[] = LANGUAGES): string {
  const first = (browser[0] ?? "").toLowerCase().split("-")[0];
  return all.find((l) => l.offered && l.code === first)?.code ?? "other";
}

let playing: LanguageInfo = LANGUAGES[0];
let machine = false;

/** Are the words on screen a machine's, not checked by a native speaker (`Language.draft`)? */
export const byMachine = (): boolean => machine;

/** The language being played in. */
export const currentLanguage = (): LanguageInfo => playing;

/**
 * ☰ Language's list: the languages offered; or, in one that isn't (tried by its link), every one the game has. One alone
 * is nothing to choose: the menu has no Language then.
 */
export const languageChoices = (): LanguageInfo[] => LANGUAGES.filter((l) => l.offered || !playing.offered);

/** This page's address to play in `code`: without `?lang=`, which would win over the choice, but for one not offered. */
export function addressFor(code: string, href: string, all: readonly LanguageInfo[] = LANGUAGES): string {
  const url = new URL(href);
  if (all.find((l) => l.code === code)?.offered) url.searchParams.delete("lang");
  else url.searchParams.set("lang", code);
  return url.href;
}

/** A sentence whose marks keep to their words: French's " :", " !" and « », and every language's " %", never start a line. */
export const keepMarks = (s: string): string => s.replace(/ (?=[:;!?»%](?!\p{L}))/gu, "\u00a0").replace(/« /g, "«\u00a0");

/**
 * Work out the language and fetch it, before anything is said. Never fails: one that can't be fetched leaves the game
 * in English (and says so in the console).
 */
export async function startLanguage(): Promise<void> {
  const want = pickLanguage(new URLSearchParams(location.search).get("lang"), savedLanguage(), navigator.languages ?? []);
  if (!want.load) return;
  try {
    const words = await want.load();
    const text = Object.entries(words.text).map(([en, said]) => [en, typeof said === "string" ? keepMarks(said) : Object.fromEntries(Object.entries(said).map(([form, s]) => [form, keepMarks(s as string)]))]);
    setLanguage({ ...words, text: Object.fromEntries(text) as typeof words.text });
    playing = want;
    machine = words.draft;
    document.documentElement.lang = words.code;
  } catch (e) {
    console.warn(`Woodrail: couldn't load ${want.code}, playing in English`, e);
  }
}
