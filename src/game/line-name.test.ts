import { afterEach, describe, expect, it } from "vitest";
import { setLanguage } from "../i18n";
import de from "../i18n/lang/de";
import { colourLabel, lineLabel } from "./line-name";
import { LINE_COLOURS } from "./lines";

afterEach(() => setLanguage(null));

describe("a line's name as it's shown", () => {
  it("is the one it keeps, in English", () => {
    for (const n of ["Red line", "Red line 2", "Home", "Express", "Quarry run"]) expect(lineLabel(n)).toBe(n);
  });

  it("is said in the player's language where the game gave it, numbered or not", () => {
    setLanguage(de);
    expect(lineLabel("Red line")).toBe("Rote Linie");
    expect(lineLabel("Blue line 12")).toBe("Blaue Linie 12");
    expect(lineLabel("Home")).toBe("Heimfahrt");
  });

  it("is left alone where the player typed it", () => {
    setLanguage(de);
    for (const n of ["Express", "Red line to Ashby", "Mainline", "Silver line", "red line", ""]) expect(lineLabel(n)).toBe(n);
  });

  it("knows every colour a line can have", () => {
    setLanguage(de);
    for (const { name } of LINE_COLOURS) {
      expect(lineLabel(`${name} line`), name).toMatch(/ Linie$/);
      expect(colourLabel(name), name).not.toBe("");
    }
    expect(colourLabel("Red")).toBe("Rot");
  });
});
