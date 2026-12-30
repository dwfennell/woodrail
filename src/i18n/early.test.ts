import { describe, expect, it } from "vitest";
import { LANGUAGES, pickLanguage } from "./choose";
import { BY_BROWSER_EARLY, earlyWords, OFFERED_EARLY, pickEarly } from "./early";

describe("the words said before the language is in (early.ts)", () => {
  it("offers the languages choose.ts offers (one offered there: add it to OFFERED_EARLY)", () => {
    expect([...OFFERED_EARLY]).toEqual(LANGUAGES.filter((l) => l.offered).map((l) => l.code));
    expect([...BY_BROWSER_EARLY]).toEqual(LANGUAGES.filter((l) => l.byBrowser).map((l) => l.code));
  });

  it("picks the language the game will be in, whatever's offered", () => {
    const all4 = ["en", "de", "fr", "es"];
    for (const [offered, byBrowser] of [[["en"], ["en"]], [["en", "de"], ["en", "de"]], [all4, ["en"]], [all4, ["en", "fr"]], [all4, all4]]) {
      const all = LANGUAGES.map((l) => ({ ...l, offered: offered.includes(l.code), byBrowser: byBrowser.includes(l.code) }));
      for (const link of [null, "de", "es", "en", "xx", "nl", ""])
        for (const saved of [null, "fr", "en", "de", "nl"])
          for (const browser of [[], ["de-AT", "en"], ["nl", "FR-ca"], ["en-GB", "de"], ["pt-BR", "es"]]) {
            const game = pickLanguage(link, saved, browser, all).code;
            expect(pickEarly(link, saved, browser, offered, byBrowser), JSON.stringify({ offered, byBrowser, link, saved, browser })).toBe(game === "xx" ? "en" : game);
          }
    }
  });

  it("says English where the page has nothing to go by (or only a browser in German), the player's choice, and the link's language where it asks", () => {
    expect(earlyWords({} as Window).code).toBe("en");
    const page = (search: string, saved: string | null = null) => ({ location: { search }, localStorage: { getItem: () => saved }, navigator: { languages: ["de"] } }) as unknown as Window;
    expect(earlyWords(page("")).code).toBe("en");
    expect(earlyWords(page("", "fr")).words.reload).toBe("Recharger");
    expect(earlyWords(page("?lang=de")).words.reload).toBe("Neu laden");
  });
});
