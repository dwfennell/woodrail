// The Woodrail Activity dashboard's languages (docs/activity.md): how many games are opened by someone whose browser
// asks for a language, how many of those are played in it, and whether they play longer than the ones left in English.

/**
 * A row a language, most asked for first. `rows` are `{playing, browser, games, new_games, minutes, first_deliveries}`,
 * one a pair of languages (played in, the browser's), only from builds that send them. `asked`: games opened (carried
 * on too) where the browser asks for it; `switched`: of those, played in it; `played`: games played in it, whatever the browser
 * asks for. `own_…` and `english_…`: minutes and first deliveries a new game, for those browsers, played in their
 * language and left in English (null with no new games; English's own row has only `own_…`). `other` is every
 * language the game hasn't got: asked for, never played in. Games, not players: plain counts can't tell those apart.
 */
export function languageTotals(rows) {
  const sum = (pick, key) => rows.filter(pick).reduce((a, r) => a + r[key], 0);
  const per = (pick, key) => {
    const games = sum(pick, "new_games");
    return games > 0 ? Math.round((sum(pick, key) / games) * 10) / 10 : null;
  };
  return [...new Set(rows.flatMap((r) => [r.browser, r.playing]))]
    .map((language) => {
      const own = (r) => r.browser === language && r.playing === language;
      const english = (r) => language !== "en" && r.browser === language && r.playing === "en";
      const has = language !== "other";
      return {
        language,
        asked: sum((r) => r.browser === language, "games"),
        switched: has ? sum(own, "games") : null,
        played: has ? sum((r) => r.playing === language, "games") : null,
        own_new_games: has ? sum(own, "new_games") : null,
        own_minutes_per_game: has ? per(own, "minutes") : null,
        own_deliveries_per_game: has ? per(own, "first_deliveries") : null,
        english_new_games: language === "en" ? null : sum(english, "new_games"),
        english_minutes_per_game: per(english, "minutes"),
        english_deliveries_per_game: per(english, "first_deliveries"),
      };
    })
    .sort((a, b) => b.asked - a.asked || a.language.localeCompare(b.language));
}
