#!/usr/bin/env node
// Fold CI's measured times back into scripts/e2e/durations.json (report T8: one duration table, kept current).
//
//   node scripts/e2e/fold-durations.mjs <e2e-results.json>... [--dry-run]
//
// Each file is a run's `e2e-results.json` (the `e2e` job's artifact `e2e-results`): its `measured` holds the seconds
// of each suite run whole and each one-group unit that passed. With several files, a suite or group takes the median
// of its measures. Only what was measured changes; everything else, `_about` and `overhead` included, is kept, in the
// same order (a new suite or group is added at the end of its table). Prints what moved.
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const FILE = join(dirname(fileURLToPath(import.meta.url)), "durations.json");

/** The median of `xs`, rounded to a second. */
const median = (xs) => {
  const s = [...xs].sort((a, b) => a - b);
  const m = s.length >> 1;
  return Math.round(s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2);
};

/** `table` (durations.json's content) with `results` (e2e-results.json contents) folded in; and the changes. */
export function fold(table, results) {
  const suites = new Map();
  const groups = new Map();
  for (const r of results) {
    for (const [suite, s] of Object.entries(r.measured?.suites ?? {})) suites.set(suite, [...(suites.get(suite) ?? []), s]);
    for (const [suite, gs] of Object.entries(r.measured?.groups ?? {}))
      for (const [g, s] of Object.entries(gs)) groups.set(`${suite}\0${g}`, [...(groups.get(`${suite}\0${g}`) ?? []), s]);
  }
  const out = structuredClone(table);
  const changes = [];
  for (const [suite, xs] of suites) {
    const s = median(xs);
    if (out.suites[suite] !== s) changes.push(`${suite}: ${out.suites[suite] ?? "—"} → ${s} s`);
    out.suites[suite] = s;
  }
  for (const [key, xs] of groups) {
    const [suite, g] = key.split("\0");
    const s = median(xs);
    out.groups ??= {};
    out.groups[suite] ??= {};
    if (out.groups[suite][g] !== s) changes.push(`${suite}:${g}: ${out.groups[suite][g] ?? "—"} → ${s} s`);
    out.groups[suite][g] = s;
  }
  return { table: out, changes };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const args = process.argv.slice(2);
  const files = args.filter((a) => !a.startsWith("--"));
  if (!files.length) {
    console.error("usage: node scripts/e2e/fold-durations.mjs <e2e-results.json>... [--dry-run]");
    process.exit(2);
  }
  const { table, changes } = fold(JSON.parse(readFileSync(FILE, "utf8")), files.map((f) => JSON.parse(readFileSync(f, "utf8"))));
  console.log(changes.length ? changes.join("\n") : "Nothing moved.");
  if (!args.includes("--dry-run") && changes.length) {
    writeFileSync(FILE, `${JSON.stringify(table, null, 1)}\n`);
    console.log(`${changes.length} times written to scripts/e2e/durations.json`);
  }
}
