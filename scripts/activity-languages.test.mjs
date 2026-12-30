import { expect, it } from "vitest";
import { languageTotals } from "./activity-languages.mjs";

const pair = (browser, playing, games, new_games, minutes, first_deliveries) => ({ browser, playing, games, new_games, minutes, first_deliveries });

it("sets the games asked for in a language against those played in it, and how long each lasts", () => {
  const t = languageTotals([pair("en", "en", 20, 10, 150, 4), pair("de", "en", 6, 4, 20, 1), pair("de", "de", 3, 2, 50, 2), pair("en", "de", 1, 1, 5, 0), pair("other", "en", 5, 5, 10, 0)]);
  expect(t.map((r) => r.language)).toEqual(["en", "de", "other"]);
  expect(t[0]).toMatchObject({ asked: 21, switched: 20, played: 31, own_minutes_per_game: 15, english_new_games: null, english_minutes_per_game: null });
  // (The browser asking for English doesn't count towards German speakers' own.)
  expect(t[1]).toEqual({ language: "de", asked: 9, switched: 3, played: 4, own_new_games: 2, own_minutes_per_game: 25, own_deliveries_per_game: 1, english_new_games: 4, english_minutes_per_game: 5, english_deliveries_per_game: 0.3 });
  expect(t[2]).toMatchObject({ asked: 5, switched: null, played: null, own_minutes_per_game: null, english_minutes_per_game: 2 });
});

it("says nothing where there's nothing to say", () => {
  expect(languageTotals([])).toEqual([]);
  // (No new games: carried-on ones only.)
  expect(languageTotals([pair("fr", "fr", 2, 0, 30, 0)])[0]).toMatchObject({ asked: 2, switched: 2, own_minutes_per_game: null, english_new_games: 0 });
});
