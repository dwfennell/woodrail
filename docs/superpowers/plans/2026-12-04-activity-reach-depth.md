# Woodrail Activity: reach and depth — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The Woodrail Activity dashboard answers "is it reaching more people, and are they playing more of it", this
week against last, in a sprucer wooden-toy look.

**Architecture:** `scripts/activity.mjs` (run by `npm run activity` under `op run`) gains goal ticks by day and hands
the daily rows to a new pure module, `scripts/activity-weeks.mjs`, which writes `weekly.json` (calendar weeks) and
`compare.json` (last 7 complete days against the 7 before). The dashboard artifact's page (db doc `files/index.html`,
Dashboard type: `dash.data`, `dash.draw`, `dash.calc`, d3) is rewritten to draw Reach, Depth and Details from those.

**Tech Stack:** Node ESM scripts, Vitest, Cloudflare Analytics Engine SQL, a claude.ai Dashboard-type artifact (d3).

**Spec:** `docs/superpowers/specs/2026-12-04-activity-reach-depth-design.md`

## Global Constraints

- Only plain counts from everyone for Reach and Depth (`new_games_all`, `minutes_all`, `ticks_all`, itch's numbers);
  nothing that counts distinct people or returning players.
- A week = the last 7 complete days ending yesterday (UTC) against the 7 before; charts use calendar weeks starting
  Monday, the current one marked partial.
- Milestones: Train running = `get-moving`, First delivery = `deliver-planks`, Two trains running = `two-trains`.
- Downloads: itch's 30-day total from `itch-totals.json` `downloads`, shown as a 30-day total, never week on week.
- The old "Games played" (`games`, every start) appears only under Details, as "Times play was opened".
- The artifact keeps its URL; its numbers stay totals only (no device ids, no maps).

## Review Focus

- A day missing from `daily.json` (no events, no itch row) counts as 0 in its week, not as a gap that drops the week.
- Last week 0 and this week >0: shown as "new" (no ▲∞ or percentage).
- A week with 0 new games: Minutes per new game is "—", not Infinity or NaN.
- Days before the stats began (itch-only days) still fill Reach's itch columns; stats columns 0.
- The page in dark mode: tile text and the ▲/▼ colours readable.

---

### Task 1: Weeks and this-week-against-last

**Files:**
- Create: `scripts/activity-weeks.mjs`
- Test: `scripts/activity-weeks.test.mjs`

**Interfaces:**
- Produces:
  - `MILESTONES: { key: string; goal: string; label: string }[]` — `train_running`/`get-moving`/"Train running",
    `first_delivery`/`deliver-planks`/"First delivery", `two_trains`/`two-trains`/"Two trains running".
  - `weekly(daily: DailyRow[], goalsDaily: {day, goal, ticks}[], today: string): WeekRow[]` — one row per calendar
    week (Monday, `YYYY-MM-DD`) from the first day in `daily` to today's week:
    `{ week, partial: boolean, new_games, itch_plays, itch_views, minutes, minutes_per_game: number | null, train_running, first_delivery, two_trains }`.
    `partial` is true for the week holding `today`.
  - `compare(daily, goalsDaily, today: string): CompareRow[]` — one row per measure, `{ measure, label, this_week, last_week }`,
    measures in this order: `new_games`, `itch_plays`, `itch_views`, `minutes`, `minutes_per_game`, `first_delivery`,
    `two_trains`, `train_running`. `this_week` sums the 7 days ending the day before `today`; `last_week` the 7 before.
  - `DailyRow` is `daily.json`'s row: `new_games_all`, `itch_plays`, `itch_views`, `minutes_all` are the fields used.

- [ ] **Step 1: Write the failing tests** (`scripts/activity-weeks.test.mjs`, Vitest)
  - `weekly` groups `2026-12-01` (Tue) … `2026-12-07` (Mon) into weeks `2026-11-30` and `2026-12-07`; sums
    `new_games_all` → `new_games`, `minutes_all` → `minutes`; milestone ticks from `goalsDaily` by goal.
  - a missing day inside a week counts as 0; the week holding `today` has `partial: true`, earlier ones `false`.
  - `minutes_per_game` is `minutes / new_games` rounded to a whole number, `null` when `new_games` is 0.
  - `compare` with `today = "2026-12-15"`: `this_week` sums 12-08..12-14, `last_week` 12-01..12-07; today's own row
    is left out.
  - `compare`'s `minutes_per_game` row: `null` for a 7 days with no new games.

- [ ] **Step 2: Run them and see them fail**
  Run: `npx vitest run scripts/activity-weeks.test.mjs` — Expected: FAIL (module not found).

- [ ] **Step 3: Implement `MILESTONES`, `weekly`, `compare` in `scripts/activity-weeks.mjs`**
  Plain JS, dates as UTC `YYYY-MM-DD` strings (`Date.UTC` arithmetic); no dependencies.

- [ ] **Step 4: Run the tests and see them pass** — same command, Expected: PASS.

- [ ] **Step 5: Commit** — `git add scripts/activity-weeks.*` · `git commit -m "Activity: weeks and this week against last"`

### Task 2: The script writes them

**Files:**
- Modify: `scripts/activity.mjs` (the goals block near line 63; the itch block near line 125; the `write` calls)
- Modify: `docs/activity.md` (step 1's `itch-totals.json` fields gain `downloads`; step 2's file list gains
  `goals-daily.json`, `weekly.json`, `compare.json`)

**Interfaces:**
- Consumes: `weekly`, `compare` (Task 1).
- Produces: `activity-out/goals-daily.json` `[{day, goal, ticks}]` (everyone, `SINCE`, by `${DAY}` and `blob3`);
  `weekly.json`; `compare.json`; `summary.json` gains `itch_downloads` (from `itch-totals.json`'s `downloads`).

- [ ] **Step 1:** Add the goal-ticks-by-day query (`SUM(_sample_interval)` as `ticks`, `blob1 = 'goal' AND ${SINCE}`,
  grouped by day and goal), `write("goals-daily", …)`.
- [ ] **Step 2:** After `daily` is built (itch merged in), `write("weekly", weekly(daily, goalsDaily, today))` and
  `write("compare", compare(daily, goalsDaily, today))`, `today` the UTC date now; add `itch_downloads` to the summary.
- [ ] **Step 3:** Run `npm run activity` (1Password approves) — Expected: it prints `goals-daily`, `weekly`, `compare`
  with rows; `weekly.json`'s last row `partial: true`; `compare.json` has 8 rows.
- [ ] **Step 4:** Update `docs/activity.md` as above; commit (`scripts/activity.mjs docs/activity.md`).

### Task 3: The page

**Files:** the artifact's db doc `files/index.html` (worked on as a local file in the scratchpad, written back with
`ArtifactData update` pinned to its version), and its `datasets` collection (new docs `weekly`, `compare`, shaped
like the existing ones: `title`, `description`, `source {format:"json", kind:"file", name, url}`, `staleAfterHours: 336`, `updated`).

**Interfaces:**
- Consumes: datasets `weekly`, `compare`, `summary`, `goals`, `daily`, `releases`, `referrers`, `feedback`, `progress`.

- [ ] **Step 1:** Upload `weekly.json`, `compare.json` and the refreshed others as assets; create the two dataset docs and
  point every dataset at its new upload (one batch).
- [ ] **Step 2:** Rewrite `index.html`:
  - Header: "Woodrail — how it's doing", updated date, "a week = the last 7 days to yesterday".
  - **Reach** card: tiles New games, itch plays, itch page views (from `compare`, with ▲/▼ and last week's number),
    Downloads (`summary.itch_downloads`, "last 30 days"); a weekly chart from `weekly` (bars new games and itch plays,
    a line for views; partial week drawn lighter; releases marked).
  - **Depth** card: tiles Minutes played, Minutes per new game ("rough: how long a railway holds someone"), First
    delivery, Two trains running; a weekly chart (bars minutes, lines the three milestones); "How far games get" from
    `goals` (`ticks_all`).
  - **Details** (quieter, smaller): where itch visitors come from, bug reports and ideas, crash reports, the sharing
    players' charts, "Times play was opened" (`daily.games`, by day).
  - Look per the spec's Look: wood and felt tones as CSS tokens with dark-mode values, rounded type, ▲ green / ▼ red,
    "new" when last week was 0, "—" for nulls.
- [ ] **Step 3:** Write it back; open the artifact and look at it in light and dark, at phone width and desktop
  (screenshots), checking each tile against `compare.json` by hand.
- [ ] **Step 4:** Commit the spec and plan with the scripts; PR.
