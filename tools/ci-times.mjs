#!/usr/bin/env node
// What the e2e workflow's runs cost, from GitHub's REST API by `gh api` (no GraphQL):
//   node tools/ci-times.mjs [--runs 60] [--repo owner/name] [--branch name] [--run id,id]
// Over the latest finished runs of .github/workflows/e2e.yml: each run's e2e minutes added up and its longest shard,
// the unit shards' times (how uneven `vitest --shard` leaves them), the Playwright install step, and which jobs and
// steps failed, counted. Used for docs/agents/reports/2026-12-10-code-and-test-review.md.
import { execFileSync } from "node:child_process";

const args = process.argv.slice(2);
const opt = (name, def) => (args.includes(`--${name}`) ? args[args.indexOf(`--${name}`) + 1] : def);
const RUNS = Number(opt("runs", 60));
const REPO = opt("repo", "dwfennell/woodrail");
const gh = (path) => JSON.parse(execFileSync("gh", ["api", path], { encoding: "utf8", maxBuffer: 1 << 28 }));
const secs = (step) => (Date.parse(step.completed_at) - Date.parse(step.started_at)) / 1000;
const median = (xs) => [...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)] ?? 0;
const pct = (xs, p) => [...xs].sort((a, b) => a - b)[Math.min(xs.length - 1, Math.floor(xs.length * p))] ?? 0;

const BRANCH = opt("branch", "");
const ONLY = opt("run", "");
const runs = ONLY
  ? ONLY.split(",").map((id) => gh(`repos/${REPO}/actions/runs/${id}`))
  : gh(`repos/${REPO}/actions/workflows/e2e.yml/runs?per_page=${Math.min(100, RUNS)}&status=completed${BRANCH ? `&branch=${encodeURIComponent(BRANCH)}` : ""}`).workflow_runs.filter((r) => r.conclusion === "success" || r.conclusion === "failure");
// A shard's setup: from its job starting to its e2e step starting (checkout, merge, node_modules, Chromium and its
// system packages, dist/).
const setup = [];
const e2eWork = [];
const longest = [];
const install = [];
const unit = new Map();
const failed = new Map();
let gateGreenUnitRed = 0;
for (const run of runs) {
  const jobs = gh(`repos/${REPO}/actions/runs/${run.id}/jobs?per_page=100`).jobs;
  const shardSecs = [];
  for (const job of jobs) {
    const e2eStep = job.name.startsWith("shard") ? job.steps?.find((st) => st.name.startsWith("e2e ") && st.started_at) : null;
    if (e2eStep && job.started_at) setup.push((Date.parse(e2eStep.started_at) - Date.parse(job.started_at)) / 1000);
    const pwSecs = (job.steps ?? []).filter((st) => st.name.startsWith("Playwright's Chromium") && st.started_at && st.completed_at).reduce((t, st) => t + secs(st), 0);
    if (job.name.startsWith("shard") && pwSecs > 0) install.push(pwSecs);
    for (const step of job.steps ?? []) {
      if (!step.started_at || !step.completed_at) continue;
      if (job.name.startsWith("shard") && step.name.startsWith("e2e ")) shardSecs.push(secs(step));
      if (job.name.startsWith("unit") && /^(Run npx vitest|vitest)/.test(step.name)) unit.set(job.name, [...(unit.get(job.name) ?? []), secs(step)]);
      if (step.conclusion === "failure" && job.name !== "e2e") {
        const key = `${job.name.split(" ")[0]}: ${step.name.slice(0, 32)}`;
        failed.set(key, (failed.get(key) ?? 0) + 1);
      }
    }
  }
  if (shardSecs.length) {
    e2eWork.push(shardSecs.reduce((a, b) => a + b, 0) / 60);
    longest.push(Math.max(...shardSecs) / 60);
  }
  const gate = jobs.find((j) => j.name === "e2e");
  if (gate?.conclusion === "success" && jobs.some((j) => (j.name.startsWith("unit") || j.name === "lint") && j.conclusion === "failure")) gateGreenUnitRed++;
}
console.log(`${runs.length} runs of e2e.yml (success or failure)`);
console.log(`e2e minutes a run, added up over its shards: median ${median(e2eWork).toFixed(0)}, p90 ${pct(e2eWork, 0.9).toFixed(0)}, max ${Math.max(...e2eWork).toFixed(0)}`);
console.log(`the longest shard's e2e step (what a run waits for): median ${median(longest).toFixed(1)} min, max ${Math.max(...longest).toFixed(1)}`);
for (const [name, xs] of [...unit].sort()) console.log(`${name}: median ${median(xs).toFixed(0)} s, max ${Math.max(...xs).toFixed(0)} s (${xs.length} runs)`);
console.log(`shard setup (job start to its e2e step): ${setup.length} shards, median ${median(setup)} s, p90 ${pct(setup, 0.9)} s, max ${Math.max(...setup)} s`);
console.log(`Playwright install steps, a shard: ${install.length} shards, median ${median(install)} s, p90 ${pct(install, 0.9)} s, max ${Math.max(...install)} s, over 60 s: ${install.filter((s) => s > 60).length}, ${(install.reduce((a, b) => a + b, 0) / 60).toFixed(0)} runner minutes in all`);
console.log(`runs where the e2e check was green with a unit or lint job red: ${gateGreenUnitRed}`);
console.log("failed steps, counted:");
for (const [key, count] of [...failed].sort((a, b) => b[1] - a[1])) console.log(`${String(count).padStart(4)}  ${key}`);
