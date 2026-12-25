// Running e2e suites side by side: `npm run e2e:affected -- --run --jobs N` (scripts/e2e/affected.mjs). See
// docs/agents/e2e.md, "Side by side".
//
// planUnits(want, …): what's selected (suite → its groups, or "all") as units to run: one a suite, and a long grouped
// suite (touch, click, draw, sky…) cut into E2E_SHARD slices, so its groups run side by side too. Longest first.
// runUnits(units, …): runs them `jobs` at a time, each in its own process with its own log (e2e-out/affected-run/), a
// line as each one ends, a failed one's log tail at once, then each failed unit again on its own (its passed groups are
// cached, so only what failed runs again), and a table at the end: each unit's result and time, the wall time in all.
//
// Each suite is one headless Chrome on SwiftShader plus its own Vite dev server: about 2–3 cores while it draws. So the
// default is a job for every 4 cores (4 on a 16-core Mac). A suite marked `alone` in SUITES (one that fails when the
// machine is loaded, and can't be made not to) runs with nothing else beside it, after the rest.
import { spawn } from "node:child_process";
import { createWriteStream, mkdirSync } from "node:fs";
import { availableParallelism } from "node:os";
import { join } from "node:path";

/** The default number of jobs: one for every 4 cores, at least 1 (E2E_JOBS overrides). */
export function defaultJobs(cores = availableParallelism()) {
  const env = Number(process.env.E2E_JOBS);
  if (env >= 1) return Math.floor(env);
  return Math.max(1, Math.floor(cores / 4));
}

/** A grouped suite's selection longer than this (minutes) is cut into slices (E2E_SHARD), as many as fit in it. */
export const SLICE_MINUTES = 8;

/**
 * `want` (Map suite → Set of groups | "all") → units: { label, suite, script, env, minutes, alone }, longest first
 * (alone ones last). `minutesOf(suite, groups)`: the estimate for one suite's selection. A grouped suite over
 * SLICE_MINUTES is cut into ceil(minutes / SLICE_MINUTES) slices, at most twice `jobs`, by E2E_SHARD (round-robin over its
 * selected groups, as groups.mjs slices them), each with the same E2E_ONLY.
 */
export function planUnits(want, { suites, jobs, minutesOf }) {
  const units = [];
  for (const [suite, g] of want) {
    const s = suites[suite];
    const env = {};
    if (g !== "all" && s.groups) env.E2E_ONLY = [...g].join(",");
    const minutes = minutesOf(suite, g);
    const nGroups = g === "all" ? Infinity : g.size;
    const slices = s.groups && jobs > 1 ? Math.min(2 * jobs, nGroups, Math.ceil(minutes / SLICE_MINUTES)) : 1;
    const groupsLabel = g === "all" || !s.groups ? "" : `:${[...g].join(",")}`;
    if (slices <= 1) {
      units.push({ label: `${suite}${groupsLabel}`, suite, script: s.script, env, minutes, alone: !!s.alone });
      continue;
    }
    for (let i = 1; i <= slices; i++)
      units.push({ label: `${suite} ${i}/${slices}`, suite, script: s.script, env: { ...env, E2E_SHARD: `${i}/${slices}` }, minutes: minutes / slices, alone: !!s.alone });
  }
  return units.sort((a, b) => a.alone - b.alone || b.minutes - a.minutes);
}

/** The shell form of a unit, to print or paste: `E2E_ONLY=a,b E2E_SHARD=1/2 npm run e2e:touch`. */
export const commandOf = (u) => `${Object.entries(u.env).map(([k, v]) => `${k}=${v} `).join("")}npm run ${u.script}`;

const PASS_LINE = /all passed$|ALL PASS|^([0-9]+)\/\1 passed$|^([0-9]+)\/\2 PASS/i;
const fmt = (ms) => {
  const s = Math.round(ms / 1000);
  return s >= 60 ? `${Math.floor(s / 60)}m${String(s % 60).padStart(2, "0")}s` : `${s}s`;
};
const fileOf = (label) => label.replace(/[^a-z0-9-]+/gi, "_").slice(0, 120);

/**
 * Run `units` `jobs` at a time from `root`. With jobs 1 a unit's output goes to the terminal as it comes, as before;
 * with more, to `logDir/<unit>.log`, a line as each ends. `retries`: a failed unit is run again (alone, after the rest)
 * this many times; a pass then is reported as flaky. `extraEnv(slot)`: env for the job slot a unit runs in (its own
 * Vite cache, coverage). Resolves to the results: { unit, ok, flaky, ms, last, log, attempts }.
 */
export async function runUnits(units, { root, jobs, logDir, retries = 1, timeoutMinutes = (u) => Math.max(20, 3 * u.minutes), extraEnv = () => ({}), print = console.log }) {
  const inline = jobs <= 1;
  if (!inline) mkdirSync(logDir, { recursive: true });
  const t0 = Date.now();
  const results = new Map();
  const children = new Set();
  // A unit side by side runs in its own process group: a kill reaches the suite's node under npm, and its Chrome and
  // Vite (killing npm alone left node holding the log's pipes, and the runner waiting on it for hours, 2026-12-09).
  const kill = (c, sig) => {
    try {
      if (inline) c.kill(sig);
      else process.kill(-c.pid, sig);
    } catch {
      /* gone already */
    }
  };
  const stop = () => {
    for (const c of children) kill(c, "SIGTERM");
    process.exit(130);
  };
  process.once("SIGINT", stop);
  process.once("SIGTERM", stop);

  const runOne = (u, slot, attempt) =>
    new Promise((done) => {
      const log = inline ? null : join(logDir, `${fileOf(u.label)}${attempt > 1 ? `.try${attempt}` : ""}.log`);
      const env = { ...process.env, ...u.env, ...extraEnv(slot, u) };
      const started = Date.now();
      if (!inline) print(`  ▶ ${u.label}${attempt > 1 ? ` (again, alone: try ${attempt})` : ""}`);
      else print(`\n=== ${commandOf(u)}`);
      const child = spawn("npm", ["run", "-s", u.script], { cwd: root, env, stdio: inline ? "inherit" : ["ignore", "pipe", "pipe"], detached: !inline });
      children.add(child);
      let tail = "";
      if (!inline) {
        const out = createWriteStream(log);
        out.write(`$ ${commandOf(u)}\n`);
        const take = (d) => {
          out.write(d);
          tail = (tail + d.toString()).split("\n").slice(-60).join("\n");
        };
        child.stdout.on("data", take);
        child.stderr.on("data", take);
        child.on("close", () => out.end());
      }
      const limit = timeoutMinutes(u) * 60000;
      const timer = setTimeout(() => {
        tail += `\n(killed: over ${Math.round(limit / 60000)} min)`;
        kill(child, "SIGTERM");
        setTimeout(() => kill(child, "SIGKILL"), 10000).unref();
      }, limit);
      child.on("close", (code) => {
        clearTimeout(timer);
        children.delete(child);
        const last = tail.split("\n").map((l) => l.trim()).filter((l) => PASS_LINE.test(l)).at(-1) ?? "";
        done({ ok: code === 0, ms: Date.now() - started, last, log, tail });
      });
    });

  const report = (u, r, attempt) => {
    const done = [...results.values()].length;
    if (inline) return;
    print(`  ${r.ok ? "✓" : "✗"} ${u.label}  ${fmt(r.ms)}  ${r.last || (r.ok ? "" : "(no pass line)")}   [${done}/${units.length} done, ${fmt(Date.now() - t0)}]`);
    if (!r.ok) {
      print(`    ── last lines of ${r.log} ──`);
      for (const l of r.tail.split("\n").slice(-25)) print(`    │ ${l}`);
      if (attempt <= retries) print(`    (it runs again, alone, once the rest are done)`);
    }
  };

  // The side-by-side pass: units not marked alone, `jobs` at a time, longest first. Then the alone ones, one by one.
  const queue = units.filter((u) => !u.alone);
  const free = Array.from({ length: jobs }, (_, k) => k + 1);
  await new Promise((finish) => {
    let running = 0;
    const next = () => {
      while (running < jobs && queue.length) {
        const u = queue.shift();
        const slot = free.shift();
        running++;
        void runOne(u, slot, 1).then((r) => {
          results.set(u, { unit: u, ...r, attempts: 1, flaky: false });
          report(u, r, 1);
          free.push(slot);
          running--;
          next();
        });
      }
      if (!running && !queue.length) finish();
    };
    next();
  });
  for (const u of units.filter((x) => x.alone)) {
    const r = await runOne(u, 1, 1);
    results.set(u, { unit: u, ...r, attempts: 1, flaky: false });
    report(u, r, 1);
  }
  // Failed ones again, alone (a group that passed is cached: only what failed runs again).
  for (let attempt = 2; attempt <= retries + 1; attempt++) {
    for (const u of units) {
      const prev = results.get(u);
      if (prev.ok) continue;
      const r = await runOne(u, 1, attempt);
      results.set(u, { unit: u, ...r, ms: prev.ms + r.ms, attempts: attempt, flaky: r.ok });
      report(u, r, attempt);
    }
  }
  process.off("SIGINT", stop);
  process.off("SIGTERM", stop);
  return { results: units.map((u) => results.get(u)), wallMs: Date.now() - t0 };
}

/** The table at the end: each unit's result, time and pass line; the wall time against the units' time added up. */
export function summary({ results, wallMs }, { jobs }) {
  const rows = [...results].sort((a, b) => a.ok - b.ok || b.ms - a.ms);
  const w = Math.min(60, Math.max(...rows.map((r) => r.unit.label.length)));
  const lines = ["", `── e2e: ${results.filter((r) => r.ok).length}/${results.length} units passed ──`];
  for (const r of rows) {
    const mark = !r.ok ? "FAIL " : r.flaky ? "flaky" : "pass ";
    lines.push(`  ${mark}  ${r.unit.label.slice(0, 60).padEnd(w)}  ${fmt(r.ms).padStart(7)}  ${r.last}${!r.ok && r.log ? `  (${r.log})` : ""}`);
  }
  const sum = results.reduce((t, r) => t + r.ms, 0);
  lines.push(`  wall ${fmt(wallMs)} with ${jobs} job${jobs > 1 ? "s" : ""}; the units' own times add up to ${fmt(sum)} (${(sum / Math.max(1, wallMs)).toFixed(1)}× side by side)`);
  if (results.some((r) => r.flaky)) lines.push("  flaky: failed side by side, passed on its own. If it does that again, mark its suite `alone` in SUITES or make it wait on game time (docs/agents/e2e.md, \"Side by side\").");
  return lines.join("\n");
}
