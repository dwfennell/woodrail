import { describe, expect, it } from "vitest";
import { compare, EVERYONE_SINCE, MILESTONES, weekly } from "./activity-weeks.mjs";

const day = (d, o = {}) => ({ day: d, new_games_all: 0, itch_plays: 0, itch_views: 0, minutes_all: 0, ...o });

describe("weekly", () => {
  it("sums days into calendar weeks starting Monday, milestones from the goal ticks", () => {
    const daily = [day("2026-12-01", { new_games_all: 2, minutes_all: 30, itch_plays: 5, itch_views: 9 }), day("2026-12-06", { new_games_all: 1, minutes_all: 15 }), day("2026-12-07", { new_games_all: 4, minutes_all: 100 })];
    const ticks = [{ day: "2026-12-02", goal: "deliver-planks", ticks: 2 }, { day: "2026-12-07", goal: "two-trains", ticks: 1 }, { day: "2026-12-07", goal: "get-moving", ticks: 3 }];
    const w = weekly(daily, ticks, "2026-12-08");
    expect(w.map((r) => r.week)).toEqual(["2026-11-30", "2026-12-07"]);
    expect(w[0]).toMatchObject({ partial: true, new_games: 3, minutes: 45, itch_plays: 5, itch_views: 9, first_delivery: 2, two_trains: 0, train_running: 0, minutes_per_game: 15 });
    expect(w[1]).toMatchObject({ partial: true, new_games: 4, minutes: 100, two_trains: 1, train_running: 3, minutes_per_game: 25 });
  });

  it("counts a missing day as 0, keeps an empty week, and has no minutes per game without new games", () => {
    const w = weekly([day("2026-11-24", { minutes_all: 40 }), day("2026-12-08", { new_games_all: 1 })], [], "2026-12-10");
    expect(w.map((r) => r.week)).toEqual(["2026-11-23", "2026-11-30", "2026-12-07"]);
    expect(w[0]).toMatchObject({ new_games: 0, minutes: 40, minutes_per_game: null });
    expect(w[1]).toMatchObject({ new_games: 0, minutes: 0, minutes_per_game: null, partial: false });
    expect(w[2].partial).toBe(true);
  });

  it("rounds minutes per game to a whole number", () => {
    const [w] = weekly([day("2026-12-01", { new_games_all: 3, minutes_all: 10 })], [], "2026-12-02");
    expect(w.minutes_per_game).toBe(3);
  });
});

describe("compare", () => {
  const daily = [];
  for (let d = 1; d <= 15; d++) daily.push(day(`2026-12-${String(d).padStart(2, "0")}`, { new_games_all: d <= 7 ? 1 : 2, minutes_all: 10, itch_plays: 1 }));

  it("sums the 7 days to yesterday against the 7 before, leaving today out", () => {
    const c = compare(daily, [{ day: "2026-12-10", goal: "deliver-planks", ticks: 2 }, { day: "2026-12-03", goal: "deliver-planks", ticks: 1 }], "2026-12-15");
    expect(c.map((r) => r.measure)).toEqual(["new_games", "itch_plays", "itch_views", "minutes", "minutes_per_game", "first_delivery", "two_trains", "train_running", "typical_minutes", "minutes_without_busiest", "busiest_share", "active_share"]);
    const by = Object.fromEntries(c.map((r) => [r.measure, r]));
    expect(by.new_games).toMatchObject({ this_week: 14, last_week: 7 });
    expect(by.minutes).toMatchObject({ this_week: 70, last_week: 70 });
    expect(by.minutes_per_game).toMatchObject({ this_week: 5, last_week: 10 });
    expect(by.first_delivery).toMatchObject({ this_week: 2, last_week: 1 });
    expect(by.new_games.label).toBe("New games");
  });

  it("has no minutes per game for 7 days without new games", () => {
    const c = compare([day("2026-12-03", { minutes_all: 50 })], [], "2026-12-15");
    expect(c.find((r) => r.measure === "minutes_per_game")).toMatchObject({ this_week: null, last_week: null });
  });
});

it("names the three milestones", () => {
  expect(MILESTONES.map((m) => [m.key, m.goal])).toEqual([["train_running", "get-moving"], ["first_delivery", "deliver-planks"], ["two_trains", "two-trains"]]);
});

describe("what can't be compared", () => {
  const daily = [];
  for (let d = 1; d <= 15; d++) daily.push(day(`2026-12-${String(d).padStart(2, "0")}`, { new_games_all: 1, minutes_all: 10, itch_plays: 2, itch_views: 3 }));

  it("gives no last week for the stats when it starts before everyone was counted, but keeps itch's", () => {
    const by = Object.fromEntries(compare(daily, [], "2026-12-15", { everyoneSince: "2026-12-03" }).map((r) => [r.measure, r]));
    for (const m of ["new_games", "minutes", "minutes_per_game", "first_delivery", "two_trains", "train_running"]) expect(by[m].last_week).toBeNull();
    expect(by.new_games.this_week).toBe(7);
    expect(by.new_games.why).toBe("counting");
    expect(by.itch_plays.why).toBeUndefined();
    expect(by.itch_plays).toMatchObject({ this_week: 14, last_week: 14 });
  });

  it("gives no itch numbers for days the itch file doesn't cover", () => {
    const by = Object.fromEntries(compare(daily, [], "2026-12-15", { itch: { from: "2026-12-01", through: "2026-12-10" } }).map((r) => [r.measure, r]));
    expect(by.itch_plays).toMatchObject({ this_week: null, last_week: 14 });
    expect(by.itch_views.this_week).toBeNull();
    expect(by.itch_plays.why).toBe("itch");
    const w = weekly(daily, [], "2026-12-15", { itch: { from: "2026-12-03", through: "2026-12-15" } });
    expect(w[0]).toMatchObject({ week: "2026-11-30", itch_plays: null, itch_views: null, new_games: 6 });
    expect(w[1].itch_plays).toBe(14);
  });

  it("marks a first week that starts mid-week as partial", () => {
    const w = weekly([day("2026-12-03", { new_games_all: 1 })], [], "2026-12-15");
    expect(w[0]).toMatchObject({ week: "2026-11-30", partial: true });
    expect(w[1].partial).toBe(false);
  });
});

it("knows when the game began counting everyone", () => expect(EVERYONE_SINCE).toBe("2026-11-25"));

describe("how legible the minutes are", () => {
  // (Mon 2026-11-30 to Sun 2026-12-06, a full week.)
  const daily = [day("2026-12-01", { minutes_all: 600, active_minutes: 40, active_of_minutes: 200 }), day("2026-12-03", { minutes_all: 400 })];

  it("a typical stretch is the median, weighted by how many there were", () => {
    const stretches = [{ day: "2026-12-01", minutes: 2, n: 5 }, { day: "2026-12-02", minutes: 4.5, n: 1 }, { day: "2026-12-03", minutes: 300, n: 3 }];
    const [w] = weekly(daily, [], "2026-12-08", { stretches });
    expect(w.typical_minutes).toBe(2);
    // (Without stretches: nothing to say.)
    expect(weekly(daily, [], "2026-12-08")[0].typical_minutes).toBeNull();
  });

  it("the busiest sharing player's minutes over the week, left out and as a share", () => {
    const byPlayer = [{ day: "2026-12-01", player: 1, minutes: 300 }, { day: "2026-12-03", player: 1, minutes: 400 }, { day: "2026-12-02", player: 2, minutes: 100 }];
    const [w] = weekly(daily, [], "2026-12-08", { byPlayer });
    expect(w).toMatchObject({ minutes: 1000, minutes_without_busiest: 300, busiest_share: 0.7 });
    // (No sharing player: all the minutes, none of them one player's.)
    expect(weekly(daily, [], "2026-12-08")[0]).toMatchObject({ minutes_without_busiest: 1000, busiest_share: 0 });
  });

  it("active share only from the minutes of builds that measure it", () => {
    const [w] = weekly(daily, [], "2026-12-08");
    expect(w.active_share).toBe(0.2);
    expect(weekly([day("2026-12-01", { minutes_all: 50 })], [], "2026-12-08")[0].active_share).toBeNull();
  });

  it("compare: says why active share is missing", () => {
    const rows = [];
    for (let d = 1; d <= 15; d++) rows.push(day(`2026-12-${String(d).padStart(2, "0")}`, { minutes_all: 10 }));
    const c = compare(rows, [], "2026-12-15", { everyoneSince: "2026-11-25" });
    expect(c.find((r) => r.measure === "active_share")).toMatchObject({ this_week: null, last_week: null, why: "active" });
  });
});
