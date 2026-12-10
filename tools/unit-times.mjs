#!/usr/bin/env node
// Where the unit suite's time goes, by file and by test, from Vitest's JSON report:
//   npx vitest run --reporter=json --outputFile=.unit-times.json; node tools/unit-times.mjs .unit-times.json [--n 30]
// Prints the files' times added up (the CPU the run cost; the wall time is that over the workers, and never under
// the slowest file), the slowest files with their share, the time by src directory, the slowest tests, and how
// even `vitest --shard=i/4` would be next to a split by time. Used for docs/agents/reports/2026-12-10-code-and-test-review.md.
import { readFileSync } from "node:fs";

const args = process.argv.slice(2);
const file = args.find((a) => !a.startsWith("--") && args[args.indexOf(a) - 1] !== "--n");
if (!file) {
  console.error("usage: node tools/unit-times.mjs <vitest json report> [--n 30]");
  process.exit(2);
}
const n = Number(args[args.indexOf("--n") + 1]) || 30;
const report = JSON.parse(readFileSync(file, "utf8"));
const rel = (name) => name.slice(name.indexOf("/src/") + 1 || name.indexOf("/scripts/") + 1);
const files = report.testResults.map((f) => ({ name: rel(f.name), ms: f.endTime - f.startTime, tests: f.assertionResults })).sort((a, b) => b.ms - a.ms);
const total = files.reduce((s, f) => s + f.ms, 0);
const sec = (ms) => `${(ms / 1000).toFixed(1).padStart(7)} s`;

console.log(`${files.length} files, ${report.numTotalTests} tests: ${(total / 60000).toFixed(1)} min of files' time`);
console.log(`\nThe slowest ${n} files (time, share so far):`);
let cum = 0;
for (const f of files.slice(0, n)) {
  cum += f.ms;
  console.log(`${sec(f.ms)} ${((100 * cum) / total).toFixed(1).padStart(5)}%  ${f.name} (${f.tests.length} tests)`);
}

const byDir = new Map();
for (const f of files) {
  const dir = f.name.split("/").slice(0, 2).join("/");
  byDir.set(dir, (byDir.get(dir) ?? 0) + f.ms);
}
console.log("\nBy directory (min):");
for (const [dir, ms] of [...byDir].sort((a, b) => b[1] - a[1]).slice(0, 10)) console.log(`${(ms / 60000).toFixed(1).padStart(6)}  ${dir}`);

const tests = files.flatMap((f) => f.tests.map((t) => ({ ms: t.duration ?? 0, name: `${f.name} :: ${t.fullName}` }))).sort((a, b) => b.ms - a.ms);
console.log(`\nThe slowest ${Math.min(n, 15)} tests:`);
for (const t of tests.slice(0, Math.min(n, 15))) console.log(`${sec(t.ms)}  ${t.name.slice(0, 150)}`);

// Four shards by time: longest first onto the least loaded (what scripts/e2e/ci.mjs does for the e2e suites).
const shards = [0, 0, 0, 0];
for (const f of files) shards[shards.indexOf(Math.min(...shards))] += f.ms;
console.log(`\nFour shards split by time: ${shards.map((s) => `${(s / 60000).toFixed(1)} min`).join(", ")} (the slowest file alone: ${(files[0].ms / 60000).toFixed(1)} min)`);
