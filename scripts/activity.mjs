#!/usr/bin/env node
/**
 * The "Woodrail Activity" dashboard's numbers (docs/activity.md): play stats from Analytics Engine, the Worker's
 * feedback and railway snapshots, and GitHub's releases and issues, as JSON files of rows in `activity-out/`. Only
 * totals: no device ids, no maps. itch.io's own numbers are read from its dashboard by hand (`activity-out/itch-*.json`).
 *
 *   op run --env-file scripts/activity.env -- node scripts/activity.mjs [days]
 *
 * Needs CLOUDFLARE_ACCOUNT_ID, CLOUDFLARE_API_TOKEN (Account Analytics: Read) and ADMIN_KEY in the environment
 * (`op run` puts them there from 1Password, never on screen), and `gh` signed in.
 */
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { languageTotals } from "./activity-languages.mjs";
import { compare, EVERYONE_SINCE, weekly } from "./activity-weeks.mjs";

const DAYS = Number(process.argv[2] ?? 90);
const OUT = "activity-out";
const CLOUD = (process.env.WOODRAIL_CLOUD_URL ?? "https://woodrail-cloud.jankfighter.workers.dev").replace(/\/$/, "");
const { CLOUDFLARE_ACCOUNT_ID: ACCOUNT, CLOUDFLARE_API_TOKEN: TOKEN, ADMIN_KEY } = process.env;
if (!ACCOUNT || !TOKEN || !ADMIN_KEY) {
  console.error("Needs CLOUDFLARE_ACCOUNT_ID, CLOUDFLARE_API_TOKEN and ADMIN_KEY: run it under `op run` (docs/activity.md)");
  process.exit(2);
}
mkdirSync(OUT, { recursive: true });
// (`local`, the dev server, and `pages`, our GitHub Pages test copy: our own play.)
const SINCE = `timestamp > NOW() - INTERVAL '${DAYS}' DAY AND blob5 NOT IN ('local', 'pages')`;

async function sql(query) {
  const res = await fetch(`https://api.cloudflare.com/client/v4/accounts/${ACCOUNT}/analytics_engine/sql`, { method: "POST", headers: { Authorization: `Bearer ${TOKEN}` }, body: `${query} FORMAT JSON` });
  if (!res.ok) throw new Error(`Analytics Engine ${res.status}: ${await res.text()}`);
  return (await res.json()).data;
}
async function admin(path) {
  const res = await fetch(`${CLOUD}${path}`, { headers: { Authorization: `Bearer ${ADMIN_KEY}` } });
  if (!res.ok) throw new Error(`${path}: ${res.status}`);
  return res.json();
}
const gh = (args) => JSON.parse(execFileSync("gh", args, { encoding: "utf8" }));
const day = (iso) => String(iso).slice(0, 10);
const num = (rows, ...keys) => rows.map((r) => ({ ...r, ...Object.fromEntries(keys.map((k) => [k, Number(r[k])])) }));
const write = (name, rows) => {
  writeFileSync(`${OUT}/${name}.json`, JSON.stringify(rows, null, 1) + "\n");
  console.log(`${name}: ${rows.length} rows`);
};

// Play stats (docs/stats.md). Shared: players who said yes, each under a device id. Plain counts: everyone else who
// hasn't turned them off, all under the one index "anon" (so `all` is everyone, and only shared stats count players).
const SHARED = `index1 != 'anon'`;
const DAY = `formatDateTime(toStartOfDay(timestamp), '%Y-%m-%d') AS day`;
const players = num(await sql(`SELECT ${DAY}, COUNT(DISTINCT index1) AS players, SUM(_sample_interval) AS sessions, SUM(_sample_interval * double2) AS new_games FROM woodrail_stats WHERE blob1 = 'start' AND ${SHARED} AND ${SINCE} GROUP BY day ORDER BY day`), "players", "sessions", "new_games");
const minutes = num(await sql(`SELECT ${DAY}, ROUND(SUM(_sample_interval * double1)) AS minutes FROM woodrail_stats WHERE blob1 = 'end' AND ${SHARED} AND ${SINCE} GROUP BY day ORDER BY day`), "minutes");
const games = num(await sql(`SELECT ${DAY}, SUM(_sample_interval) AS games, SUM(_sample_interval * double2) AS new_games_all FROM woodrail_stats WHERE blob1 = 'start' AND ${SINCE} GROUP BY day ORDER BY day`), "games", "new_games_all");
const minutesAll = num(await sql(`SELECT ${DAY}, ROUND(SUM(_sample_interval * double1)) AS minutes_all FROM woodrail_stats WHERE blob1 = 'end' AND ${SINCE} GROUP BY day ORDER BY day`), "minutes_all");
// How legible the minutes are (activity-weeks.mjs): every stretch of play's length, for a typical one (the median);
// each sharing player's minutes a day, for the busiest one's share (numbered here, no device ids leave this script);
// and active minutes (src/stats/active.ts), only from builds that send them (double4 = 1).
const stretches = num(await sql(`SELECT ${DAY}, ROUND(double1 * 10) AS m10, SUM(_sample_interval) AS n FROM woodrail_stats WHERE blob1 = 'end' AND ${SINCE} GROUP BY day, m10`), "m10", "n").map((r) => ({ day: r.day, minutes: r.m10 / 10, n: r.n }));
const perDevice = num(await sql(`SELECT ${DAY}, index1 AS id, SUM(_sample_interval * double1) AS minutes FROM woodrail_stats WHERE blob1 = 'end' AND ${SHARED} AND ${SINCE} GROUP BY day, id`), "minutes");
const playerNo = new Map();
const minutesByPlayer = perDevice.map((r) => ({ day: r.day, player: playerNo.get(r.id) ?? playerNo.set(r.id, playerNo.size + 1).get(r.id), minutes: r.minutes }));
const active = num(await sql(`SELECT ${DAY}, SUM(_sample_interval * double3) AS active_minutes, SUM(_sample_interval * double1) AS active_of_minutes FROM woodrail_stats WHERE blob1 = 'end' AND double4 = 1 AND ${SINCE} GROUP BY day ORDER BY day`), "active_minutes", "active_of_minutes");
const [totals] = num(await sql(`SELECT COUNT(DISTINCT index1) AS players, SUM(_sample_interval) AS sessions FROM woodrail_stats WHERE blob1 = 'start' AND ${SHARED} AND ${SINCE}`), "players", "sessions");
const [totalsAll] = num(await sql(`SELECT SUM(_sample_interval) AS games, SUM(_sample_interval * double2) AS new_games FROM woodrail_stats WHERE blob1 = 'start' AND ${SINCE}`), "games", "new_games");
const [errors] = num(await sql(`SELECT SUM(_sample_interval) AS times FROM woodrail_stats WHERE blob1 = 'error' AND ${SINCE}`), "times");
const [played] = num(await sql(`SELECT ROUND(SUM(_sample_interval * double1)) AS minutes FROM woodrail_stats WHERE blob1 = 'end' AND ${SHARED} AND ${SINCE}`), "minutes");
const [playedAll] = num(await sql(`SELECT ROUND(SUM(_sample_interval * double1)) AS minutes FROM woodrail_stats WHERE blob1 = 'end' AND ${SINCE}`), "minutes");
// Languages (activity-languages.mjs), everyone's, only from builds that send them (blob7: played in, blob8: the browser's).
const PAIR = `blob7 AS playing, blob8 AS browser`;
const LANGS = `blob7 != '' AND ${SINCE} GROUP BY playing, browser`;
const [langGames, langMinutes, langDeliveries] = await Promise.all([
  sql(`SELECT ${PAIR}, SUM(_sample_interval) AS games, SUM(_sample_interval * double2) AS new_games FROM woodrail_stats WHERE blob1 = 'start' AND ${LANGS}`),
  sql(`SELECT ${PAIR}, SUM(_sample_interval * double1) AS minutes FROM woodrail_stats WHERE blob1 = 'end' AND ${LANGS}`),
  sql(`SELECT ${PAIR}, SUM(_sample_interval) AS first_deliveries FROM woodrail_stats WHERE blob1 = 'goal' AND blob3 = 'deliver-planks' AND ${LANGS}`),
]);
const ofPair = (rows, g, key) => Number(rows.find((r) => r.playing === g.playing && r.browser === g.browser)?.[key] ?? 0);
write("languages", languageTotals(num(langGames, "games", "new_games").map((g) => ({ ...g, minutes: ofPair(langMinutes, g, "minutes"), first_deliveries: ofPair(langDeliveries, g, "first_deliveries") }))));
// Goals in the game's order (src/game/goals.ts), so the chart reads as how far players get. `players` ticked that goal;
// `got_this_far` reached it or a later one. A goal ticked before a player said yes to sharing isn't sent, so a player
// counts as having passed every goal before their furthest. `ticks_all`: times the goal ticked, plain counts too (a
// game each, roughly: a goal ticks once a game).
const goalOrder = [...readFileSync("src/game/goals.ts", "utf8").matchAll(/^\s*id: "([a-z0-9-]+)"/gm)].map((m) => m[1]);
const ticks = await sql(`SELECT index1 AS id, blob3 AS goal FROM woodrail_stats WHERE blob1 = 'goal' AND ${SHARED} AND ${SINCE} GROUP BY id, goal`);
const ticksAll = num(await sql(`SELECT blob3 AS goal, SUM(_sample_interval) AS ticks FROM woodrail_stats WHERE blob1 = 'goal' AND ${SINCE} GROUP BY goal`), "ticks");
// The same by day, for the dashboard's depth milestones week by week (activity-weeks.mjs).
const goalsDaily = num(await sql(`SELECT ${DAY}, blob3 AS goal, SUM(_sample_interval) AS ticks FROM woodrail_stats WHERE blob1 = 'goal' AND ${SINCE} GROUP BY day, goal ORDER BY day`), "ticks");
write("goals-daily", goalsDaily);
const furthest = new Map();
for (const t of ticks) furthest.set(t.id, Math.max(furthest.get(t.id) ?? 0, goalOrder.indexOf(t.goal) + 1));
const last = Math.max(0, ...furthest.values(), ...ticksAll.map((t) => goalOrder.indexOf(t.goal) + 1));
write("goals", goalOrder.slice(0, last).map((goal, i) => ({ goal, order: i + 1, players: new Set(ticks.filter((t) => t.goal === goal).map((t) => t.id)).size, got_this_far: [...furthest.values()].filter((f) => f > i).length, ticks_all: ticksAll.find((t) => t.goal === goal)?.ticks ?? 0 })));
// How far each sharing player got, day by day: a row a player a day they ticked a goal, with the furthest goal they'd
// reached by then. `started` is the first goal they were seen at (sharing is asked after the first goal, so earlier
// ones aren't sent). Players are numbered by when they were first seen: no device ids.
const dated = await sql(`SELECT index1 AS id, blob3 AS goal, ${DAY} FROM woodrail_stats WHERE blob1 = 'goal' AND ${SHARED} AND ${SINCE} GROUP BY id, goal, day ORDER BY day`);
const byPlayer = new Map();
for (const t of dated) {
  const order = goalOrder.indexOf(t.goal) + 1;
  if (order > 0) (byPlayer.get(t.id) ?? byPlayer.set(t.id, []).get(t.id)).push({ day: t.day, order });
}
const progress = [];
[...byPlayer.values()].sort((a, b) => a[0].day.localeCompare(b[0].day)).forEach((rows, i) => {
  const player = `Player ${i + 1}`;
  const started = Math.min(...rows.filter((r) => r.day === rows[0].day).map((r) => r.order));
  let best = 0;
  for (const d of [...new Set(rows.map((r) => r.day))]) {
    best = Math.max(best, ...rows.filter((r) => r.day === d).map((r) => r.order));
    progress.push({ player, day: d, furthest: best, furthest_goal: goalOrder[best - 1], started, started_goal: goalOrder[started - 1], first_seen: rows[0].day });
  }
});
write("progress", progress);

// Feedback and railway snapshots, from the Worker (newest first; its lists hold the latest 100).
// A report's build id is its build time (base 36 ms): the deploy run it falls in says where it was played. GitHub
// Pages is our own test copy, so a report from it is most likely ours; itch's are players'.
const runs = (workflow, from) => gh(["run", "list", "--workflow", workflow, "--limit", "300", "--json", "createdAt,updatedAt"]).map((r) => ({ from, start: Date.parse(r.createdAt), end: Date.parse(r.updatedAt) + 60_000 }));
const deploys = [...runs("release-itch.yml", "itch"), ...runs("deploy-pages.yml", "GitHub Pages (us)")];
const builtBy = (build) => {
  const at = parseInt(build ?? "", 36);
  return deploys.find((r) => at >= r.start && at <= r.end)?.from ?? "other";
};
const feedback = [];
for (const r of await admin("/feedback")) {
  const report = await (await fetch(`${CLOUD}/feedback/${r.id}`)).json();
  feedback.push({ day: day(r.at), kind: r.kind, title: r.title, from: builtBy(report.build), issue: r.issue || "" });
}
write("feedback", feedback);
const ours = (f) => f.from.startsWith("GitHub Pages");
const snapshots = await admin("/v1/snapshots");
// Crash reports (docs/feedback.md): kind, build, browser and OS only, never the full user agent.
const browserOf = (ua) => {
  const os = /iPhone|iPad/.test(ua) ? "iOS" : /Android/.test(ua) ? "Android" : /Mac OS X/.test(ua) ? "macOS" : /Windows/.test(ua) ? "Windows" : /Linux|CrOS/.test(ua) ? "Linux" : "other";
  const br = /Edg\//.test(ua) ? "Edge" : /Firefox\//.test(ua) ? "Firefox" : /Chrome\//.test(ua) ? "Chrome" : /Safari\//.test(ua) ? "Safari" : "other";
  return `${br} on ${os}`;
};
// A headless browser's reports are bots and test runs (e2e:gl-lost's own included), not players: left out.
const crashes = (await admin("/crash")).reports
  .filter((c) => !/HeadlessChrome/.test(c.userAgent ?? ""))
  .map((c) => ({ day: day(c.at), kind: c.kind, build: c.build, from: builtBy(c.build), browser: browserOf(c.userAgent ?? ""), quality: c.quality, message: (c.message ?? "").slice(0, 120) }));
// (A Pages build is ours, as with feedback: counted apart.)
const theirs = (rows) => rows.filter((c) => !ours(c));
write("crashes", crashes);

// GitHub: releases (the itch versions) and open issues.
write("releases", gh(["release", "list", "--limit", "30", "--json", "tagName,publishedAt"]).map((r) => ({ version: r.tagName, day: day(r.publishedAt) })));
const issues = gh(["issue", "list", "--state", "open", "--limit", "100", "--json", "number"]);

// itch.io, read from its analytics page by hand (docs/activity.md): `itch-daily.json`, `itch-totals.json`.
const read = (name, none) => (existsSync(`${OUT}/${name}.json`) ? JSON.parse(readFileSync(`${OUT}/${name}.json`, "utf8")) : none);
const itchDaily = read("itch-daily", []);
const [itch] = read("itch-totals", [{}]);

// One row a day, every source side by side.
const days = [...new Set([...players, ...minutes, ...games, ...minutesAll, ...itchDaily].map((r) => r.day))].sort();
const on = (rows, d, key) => rows.find((r) => r.day === d)?.[key] ?? 0;
const daily = days.map((d) => ({ day: d, players: on(players, d, "players"), sessions: on(players, d, "sessions"), new_games: on(players, d, "new_games"), minutes: on(minutes, d, "minutes"), games: on(games, d, "games"), new_games_all: on(games, d, "new_games_all"), minutes_all: on(minutesAll, d, "minutes_all"), active_minutes: Math.round(on(active, d, "active_minutes")), active_of_minutes: Math.round(on(active, d, "active_of_minutes")), itch_views: on(itchDaily, d, "views"), itch_plays: on(itchDaily, d, "plays"), feedback: feedback.filter((f) => f.day === d && !ours(f)).length, snapshots: snapshots.filter((s) => day(s.at) === d).length, crashes: theirs(crashes).filter((c) => c.day === d).length }));
write("daily", daily);
// Reach and depth, week by week and this week against last (the dashboard's top half).
const today = new Date().toISOString().slice(0, 10);
// (itch's numbers only where the hand-copied itch file has them: elsewhere unknown, not 0.)
const itchDays = itchDaily.map((r) => r.day).sort();
const itchSpan = itchDays.length ? { from: itchDays[0], through: itchDays[itchDays.length - 1] } : { from: "9999-12-31", through: "0000-01-01" };
write("weekly", weekly(daily, goalsDaily, today, { itch: itchSpan, stretches, byPlayer: minutesByPlayer }));
write("compare", compare(daily, goalsDaily, today, { everyoneSince: EVERYONE_SINCE, itch: itchSpan, stretches, byPlayer: minutesByPlayer }));
write("summary", [{ as_of: new Date().toISOString().slice(0, 10), days: DAYS, players: totals?.players ?? 0, sessions: totals?.sessions ?? 0, minutes: played?.minutes ?? 0, games: totalsAll?.games ?? 0, new_games_all: totalsAll?.new_games ?? 0, minutes_all: playedAll?.minutes ?? 0, errors: errors?.times ?? 0, snapshots: snapshots.length, snapshot_players: new Set(snapshots.map((s) => s.id)).size, crashes: theirs(crashes).length, crashes_ours: crashes.filter(ours).length, crashes_webgl: theirs(crashes).filter((c) => c.kind === "context-lost").length, feedback: feedback.filter((f) => !ours(f)).length, feedback_ours: feedback.filter(ours).length, open_issues: issues.length, itch_as_of: itch.as_of ?? "", itch_window: itch.window ?? "", itch_views: itch.views ?? 0, itch_plays: itch.browser_plays ?? 0, itch_downloads: itch.downloads ?? 0, itch_collections: itch.collections ?? 0, itch_ratings: itch.ratings ?? 0, itch_impressions_7d: itch.impressions_7d ?? 0, itch_ctr_7d: itch.ctr_7d ?? 0 }]);
