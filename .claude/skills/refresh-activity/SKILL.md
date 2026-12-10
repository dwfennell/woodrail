---
name: refresh-activity
description: "Refresh the Woodrail Activity dashboard (https://claude.ai/artifact/PRR4xFMmvHJ4WpFTuMZM8y): itch.io's numbers from its summary page, `npm run activity` for play stats, feedback, crashes and GitHub, then the files uploaded to the dashboard. Use when asked to refresh or update the activity dashboard or tracker, or by a scheduled run."
user-invocable: true
argument-hint: "[--skip-itch] [--skip-stats]"
---

# Refresh the activity dashboard

The dashboard is a private claude.ai Dashboard artifact, `PRR4xFMmvHJ4WpFTuMZM8y`. Its numbers are JSON files attached
to it as assets. What each file holds and where it comes from: `docs/activity.md`. Read that first; this skill is the
order to do it in and what to do when a step can't run.

**Unattended is fine.** Each step stands alone. If one can't run (Chrome not connected, 1Password not approved, an
artifact tool missing), skip it, keep the dashboard's last files for that part, and say so at the end. Never stop the
whole refresh for one step, and never wait on a prompt nobody will answer.

## Ground rules

- **Secrets never show.** The keys come only through `op run --env-file scripts/activity.env` (`npm run activity`).
  Never print, echo or log them, never write them to a file, never pass them on a command line. If anything would
  show one, stop that step.
- Run from an up-to-date checkout of `origin/main` (a worktree is fine): `scripts/activity.mjs` changes with the
  dashboard.
- `activity-out/` is git-ignored. Nothing here is committed.
- The dashboard holds totals only: no device ids, no maps, no player names.

## 1. itch.io (needs Chrome, signed in to itch)

Skip it with `--skip-itch`, or when no Claude in Chrome tools are connected.

Open https://itch.io/game/summary/5284263 in a new tab with the Claude in Chrome tools. If it shows a login page,
stop this step and say so: the user signs in themselves. Read the page's `R.GameEdit.Analytics({...})` script for
`views` and `plays` by day, and the totals and referrer table from the page. Write `activity-out/itch-daily.json`,
`itch-totals.json` and `itch-referrers.json` in the shapes `docs/activity.md` gives (`downloads` included). Close the
tab.

## 2. Play stats, feedback, crashes, GitHub (needs 1Password)

Skip it with `--skip-stats`.

```sh
npm ci --silent   # only if node_modules is missing
npm run activity
```

The run takes the Cloudflare token and `ADMIN_KEY` from 1Password. Unless the user has set up unattended access
(`docs/activity.md`), 1Password asks the user to approve it. If `op` fails (not signed in, approval refused or timed
out), don't retry in a loop: skip the step and say "1Password wasn't approved, play stats not refreshed".

It writes the files listed in `docs/activity.md` step 2 into `activity-out/`. Check each one parses and isn't empty
before uploading it. An empty `daily.json` means the query failed, not that nobody played.

## 3. Upload to the dashboard (needs the claude-artifacts tools)

1. `get_artifact PRR4xFMmvHJ4WpFTuMZM8y` for its live version, then `describe_type` for its type: the dashboard type's
   instructions say how datasets point at their files.
2. For each fresh file: `upload_asset` it, then point the dataset that reads it at the new upload's URL and stamp
   `updated` with the current time (UTC). Leave the datasets of skipped steps alone.
3. Open the dashboard (built-in browser or Chrome) and check that the Reach and Depth numbers changed and no chart
   shows an error.

## 4. Report

One short message:

- When it ran (UTC) and which parts were refreshed.
- Which steps were skipped, and why (Chrome, 1Password, a tool).
- The headline numbers: yesterday's players and games, the last 7 days against the 7 before (`compare.json`),
  itch views and plays over the week, and new bug reports or crashes.

Snapshots and play stats can go in this report, which only the user reads. They never go in devlogs or public posts.
