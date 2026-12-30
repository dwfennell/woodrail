import { expect, it } from "vitest";
import { STATS_LANGUAGES } from "../cloud/src/stats.ts";
import { LANGUAGES } from "../src/i18n/choose.ts";

it("the Worker keeps every language the game offers (a new one would be counted as other)", () => {
  expect([...STATS_LANGUAGES].sort()).toEqual(LANGUAGES.filter((l) => l.offered).map((l) => l.code).sort());
});
