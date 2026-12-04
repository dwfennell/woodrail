# Woodrail Activity: reach and depth (design)

The dashboard (https://claude.ai/artifact/PRR4xFMmvHJ4WpFTuMZM8y, refreshed by hand: `docs/activity.md`) is reworked
in place so it answers two questions at a glance: **is Woodrail reaching more people** and **are people playing it
more deeply**, this week against last.

## Why

The page today lists raw numbers and confuses more than it tells. Its "Games played" counts every time play starts
(a phone reloading the page counts again: one player made 31 of Dec 4's 34), and most of it is about the one or two
players a day who share stats. Nothing compares one week with the last, which is what momentum is.

## Goals

- **Reach:** more people finding Woodrail and starting a railway.
- **Depth:** people playing longer and getting further through the goals.
- Both shown as this week against last, with a ▲/▼, and as a weekly trend.
- Only numbers that mean what they say, from everyone (the plain counts), not the sharing few.

## Non-goals and anti-goals

- No counts of distinct people or returning players: players who don't share have no id, so these can't be measured
  and the page doesn't pretend to.
- A number that looks like progress but isn't (page reloads as "games") is worse than no number.
- Not a new page: the same link, refreshed the same way.

## Approaches

1. **Rework the existing dashboard in place** (picked). Same URL; the top becomes Reach and Depth; the rest moves
   under Details. `npm run activity` also writes what the new sections need.
2. A new "at a glance" page beside the old one: two pages to refresh, the confusing one left standing.
3. A written weekly report from `npm run activity`: quickest to read, trends harder to see, throws away the page.

## The page

```
Woodrail — how it's doing                       updated 4 Dec · week = last 7 days to yesterday

REACH  are more people finding it?
[ New games 12 ▲4 ] [ itch plays 41 ▼3 ] [ itch page views 60 ▲8 ] [ Downloads 2 (30 days) ]
weekly bars: new games, itch plays; a line: page views (8-12 weeks, this week's partial one marked; releases marked)

DEPTH  are they playing more of it?
[ Minutes played 1 200 ▲ ] [ Minutes per new game 95 ▲ ] [ First delivery 5 ▲ ] [ Two trains running 2 = ]
weekly bars: minutes played; lines: games reaching each milestone
How far games get (90 days): the goals in order, the count that ticked each

DETAILS (smaller)
Where itch visitors come from · Bug reports and ideas · Crash reports · Players who share stats (their own charts) ·
Times play was opened (the old "games played", named for what it is)
```

- **A week** is the last 7 complete days (ending yesterday) against the 7 before: today is partial. The weekly charts
  use calendar weeks (Monday first), the current one drawn as partial.
- **New games**: `start` events with the fresh flag (`new_games_all`), everyone.
- **itch plays, page views**: itch's browser plays and views by day (`itch-daily.json`). **Downloads**: itch's
  30-day total, entered by hand with the other itch totals (itch shows no daily figure).
- **Minutes played**: `minutes_all`. **Minutes per new game**: minutes played over new games in the same week (a
  rough "how long does a railway hold someone"; labelled as such).
- **Milestones** (goal ticks from everyone, `ticks_all`, by week): *Train running* (`get-moving`, goal 3), *First
  delivery* (`deliver-planks`, goal 7, where the stats ask now comes), *Two trains running* (`two-trains`).
- ▲/▼ only when last week had something to compare with; a change of 1 or 2 on small numbers is shown plainly, not
  as a percentage.

## Look

Spruced up as well (the user's ask): the game's own wooden-toy feel rather than a plain admin page. Warm wood and
felt-green tones, the game's rounded friendly type, big tiles for the eight headline numbers with the change in green
(▲) or red (▼), each section a card with room around it, Details clearly quieter. Light and dark both readable. (The
direction is Claude's call, to be corrected by the user.)

## Data changes (`scripts/activity.mjs`)

- `ticks_all` by day as well as in all (the milestones by week): `goals-daily.json` (`[{day, goal, ticks}]`).
- `itch-totals.json` gains `downloads`.
- The weeks and this week against last are worked out by the script (a small module with its own tests,
  `scripts/activity-weeks.mjs`): `weekly.json` and `compare.json`. The page only draws them.

## Left to the builder

The chart kinds, the exact colours within the direction above, the wording of each tile's one-line explanation.
