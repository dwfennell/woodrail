// The Woodrail Activity dashboard's weeks (docs/activity.md): the daily rows summed into calendar weeks for its charts,
// and the last 7 complete days against the 7 before for its tiles. Plain counts from everyone only (spec:
// docs/superpowers/specs/2026-12-04-activity-reach-depth-design.md). Dates are UTC `YYYY-MM-DD`.

/** The goals that stand for how deep a game gets: ticks from everyone, summed by week. */
export const MILESTONES = [
  { key: "train_running", goal: "get-moving", label: "Train running" },
  { key: "first_delivery", goal: "deliver-planks", label: "First delivery" },
  { key: "two_trains", goal: "two-trains", label: "Two trains running" },
];

/** The day the game began sending plain counts from everyone (before it, only from players who share stats). */
export const EVERYONE_SINCE = "2026-11-25";

const DAY_MS = 86_400_000;
const ms = (d) => Date.parse(`${d}T00:00:00Z`);
const iso = (t) => new Date(t).toISOString().slice(0, 10);
const addDays = (d, n) => iso(ms(d) + n * DAY_MS);
/** The Monday on or before `d`. */
const mondayOf = (d) => addDays(d, -((new Date(ms(d)).getUTCDay() + 6) % 7));
const perGame = (minutes, games) => (games > 0 ? Math.round(minutes / games) : null);

/** Sums of the daily rows and milestone ticks for the days in [from, to) (missing days count 0). itch's numbers are
 * null when the itch file (`itch: {from, through}`, the first and last day it holds) doesn't cover those days up to
 * `today`: a day it doesn't hold is unknown, not 0. */
function sums(daily, goalsDaily, from, to, { itch, today } = {}) {
  const s = { new_games: 0, itch_plays: 0, itch_views: 0, minutes: 0 };
  for (const r of daily) {
    if (r.day < from || r.day >= to) continue;
    s.new_games += r.new_games_all ?? 0;
    s.itch_plays += r.itch_plays ?? 0;
    s.itch_views += r.itch_views ?? 0;
    s.minutes += r.minutes_all ?? 0;
  }
  const last = today && today < to ? today : addDays(to, -1);
  if (itch && (from < itch.from || last > itch.through)) s.itch_plays = s.itch_views = null;
  for (const m of MILESTONES) s[m.key] = goalsDaily.filter((t) => t.goal === m.goal && t.day >= from && t.day < to).reduce((a, t) => a + (t.ticks ?? 0), 0);
  s.minutes_per_game = perGame(s.minutes, s.new_games);
  return s;
}

/** A row per calendar week (Monday first) from the first day in `daily` to `today`'s week, that one `partial`. */
export function weekly(daily, goalsDaily, today, { itch } = {}) {
  if (daily.length === 0) return [];
  const firstDay = daily.reduce((a, r) => (r.day < a ? r.day : a), daily[0].day);
  const first = mondayOf(firstDay);
  const last = mondayOf(today);
  const rows = [];
  // (The first week is partial too when the data starts mid-week: the 90 days' cutoff lands on any weekday.)
  for (let w = first; w <= last; w = addDays(w, 7)) rows.push({ week: w, partial: w === last || (w === first && firstDay !== first), ...sums(daily, goalsDaily, w, addDays(w, 7), { itch, today }) });
  return rows;
}

const MEASURES = [
  ["new_games", "New games"],
  ["itch_plays", "itch plays"],
  ["itch_views", "itch page views"],
  ["minutes", "Minutes played"],
  ["minutes_per_game", "Minutes per new game"],
  ...MILESTONES.filter((m) => m.key !== "train_running").map((m) => [m.key, m.label]),
  ["train_running", "Train running"],
];

const ITCH = new Set(["itch_plays", "itch_views"]);

/** Each measure over the 7 days ending the day before `today`, and over the 7 before those. A week that starts before
 * the game counted everyone (`everyoneSince`) has no stats figure to compare (null): it counted only the players who
 * share, so a rise against it would be the counting switching on, not growth. itch's numbers as `sums` says. */
export function compare(daily, goalsDaily, today, { everyoneSince, itch } = {}) {
  const span = (from, to) => ({ from, to, ...sums(daily, goalsDaily, from, to, { itch, today }) });
  const thisWeek = span(addDays(today, -7), today);
  const lastWeek = span(addDays(today, -14), addDays(today, -7));
  const fair = (w, measure) => (ITCH.has(measure) || !everyoneSince || w.from >= everyoneSince ? w[measure] : null);
  return MEASURES.map(([measure, label]) => {
    const row = { measure, label, this_week: fair(thisWeek, measure), last_week: fair(lastWeek, measure) };
    // Why a figure is missing, for the page to say: "counting" (before everyone was counted) or "itch" (not in the
    // itch file).
    if (row.this_week === null || row.last_week === null) {
      if (ITCH.has(measure)) row.why = "itch";
      else if (everyoneSince && lastWeek.from < everyoneSince) row.why = "counting";
    }
    return row;
  });
}
