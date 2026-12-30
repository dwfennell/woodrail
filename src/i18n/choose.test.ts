import { describe, expect, it } from "vitest";
import { browserLanguage, keepMarks } from "./choose";

describe("keepMarks", () => {
  it("keeps French marks and percent signs on their words' line, and nothing else", () => {
    expect(keepMarks("Touche « Montrer » : c'est 20 % ! Et {n} : {what} ?")).toBe("Touche «\u00a0Montrer\u00a0»\u00a0: c'est 20\u00a0%\u00a0! Et {n}\u00a0: {what}\u00a0?");
    expect(keepMarks("Ein Zug, zwei Wagen: los!")).toBe("Ein Zug, zwei Wagen: los!");
  });
});

describe("browserLanguage", () => {
  it("is the browser's first language if the game is offered in it, else other: never its own tag", () => {
    expect(browserLanguage(["de-AT", "en"])).toBe("de");
    expect(browserLanguage(["FR"])).toBe("fr");
    expect(browserLanguage(["en-GB", "de"])).toBe("en");
    // (Asked for first, whatever comes after it.)
    expect(browserLanguage(["pt-BR", "es"])).toBe("other");
    // (In the game, but not offered.)
    expect(browserLanguage(["xx"])).toBe("other");
    expect(browserLanguage([])).toBe("other");
  });
});
