import { describe, expect, it } from "vitest";
import { englishCases } from "./english-cases";

describe("English through the translation layer", () => {
  // The file was written by the game's code from before the layer (5e13d2c, e78a787), so a difference is a change to what
  // players read. Meant one? `npx vitest run src/i18n/english.test.ts -u`, and read the diff.
  it("says what it said before, word for word", async () => {
    await expect(`${JSON.stringify(englishCases(), null, 1)}\n`).toMatchFileSnapshot("./english.golden.json");
  });
});
