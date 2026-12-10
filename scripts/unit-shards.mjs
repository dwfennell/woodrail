#!/usr/bin/env node
// The unit suite in shards balanced by measured time, for CI's unit jobs (report 2026-12-10 T4: `vitest --shard`
// deals files by name, so the shard holding src/economy/sections-qa.test.ts took 2.5× the others).
//
//   node scripts/unit-shards.mjs --shard 2/4            that shard's test files, a line each (vitest's own list:
//                                                       `vitest list --filesOnly`, so a new file is never left out)
//   node scripts/unit-shards.mjs --plan 4               every shard's files and seconds
//   node scripts/unit-shards.mjs --write <report.json>  scripts/unit-durations.json from a Vitest JSON report
//                                                       (`npx vitest run --reporter=json --outputFile=<report.json>`;
//                                                       CI's unit jobs each upload theirs: artifact unit-times-<i>)
//
// Files are dealt longest first, each to the shard with the least time so far. A file with no time in
// unit-durations.json (a new one) counts as the median file.
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const DURATIONS = join(ROOT, "scripts/unit-durations.json");

/** Vitest's test files, relative to the root, sorted. */
export function testFiles() {
  const out = execFileSync("npx", ["vitest", "list", "--filesOnly", "--json"], { cwd: ROOT, encoding: "utf8", stdio: ["ignore", "pipe", "inherit"], maxBuffer: 1 << 26 });
  return JSON.parse(out.slice(out.indexOf("[")))
    .map((f) => relative(ROOT, f.file))
    .sort();
}

/**
 * A file's cost beyond its own time: its worker's start, the setup file and its imports (CI run 48484851043: the
 * shard of 257 small files took 490 s for 1,071 s of files' time, the others about 2.7 s of files' time a second).
 */
export const PER_FILE = 1;

/** `files` dealt into `n` shards by `seconds` (path → s; missing: the median) plus PER_FILE each, longest first. */
export function deal(files, seconds, n, perFile = PER_FILE) {
  const known = files.map((f) => seconds[f]).filter((s) => typeof s === "number").sort((a, b) => a - b);
  const median = known.length ? known[Math.floor(known.length / 2)] : 1;
  const timed = files.map((f) => ({ file: f, s: (seconds[f] ?? median) + perFile })).sort((a, b) => b.s - a.s || (a.file < b.file ? -1 : 1));
  const shards = Array.from({ length: n }, () => ({ files: [], seconds: 0 }));
  for (const t of timed) {
    const least = shards.reduce((m, s) => (s.seconds < m.seconds ? s : m));
    least.files.push(t.file);
    least.seconds += t.s;
  }
  for (const s of shards) s.files.sort();
  return shards;
}

const durations = () => (existsSync(DURATIONS) ? JSON.parse(readFileSync(DURATIONS, "utf8")).files : {});

if (import.meta.url === `file://${process.argv[1]}`) {
  const args = process.argv.slice(2);
  const opt = (name) => (args.includes(`--${name}`) ? args[args.indexOf(`--${name}`) + 1] : null);
  if (opt("write")) {
    const files = {};
    for (const path of args.slice(args.indexOf("--write") + 1).filter((a) => !a.startsWith("--"))) {
      const report = JSON.parse(readFileSync(path, "utf8"));
      for (const r of report.testResults) files[relative(ROOT, r.name)] = Math.round((r.endTime - r.startTime) / 100) / 10;
    }
    const sorted = Object.fromEntries(Object.entries(files).sort((a, b) => (a[0] < b[0] ? -1 : 1)));
    const about = JSON.parse(readFileSync(DURATIONS, "utf8"))._about;
    writeFileSync(DURATIONS, `${JSON.stringify({ _about: about, files: sorted }, null, 1)}\n`);
    console.log(`${Object.keys(sorted).length} files, ${Math.round(Object.values(sorted).reduce((a, b) => a + b, 0))} s: ${relative(ROOT, DURATIONS)}`);
  } else if (opt("shard")) {
    const [i, n] = opt("shard").split("/").map(Number);
    if (!(i >= 1 && i <= n)) throw new Error(`--shard i/n: ${opt("shard")}`);
    console.log(deal(testFiles(), durations(), n)[i - 1].files.join("\n"));
  } else if (opt("plan")) {
    const shards = deal(testFiles(), durations(), Number(opt("plan")));
    shards.forEach((s, k) => console.log(`shard ${k + 1}: ${s.files.length} files, ${Math.round(s.seconds)} s (longest ${s.files.map((f) => [durations()[f] ?? 0, f]).sort((a, b) => b[0] - a[0])[0]?.[1]})`));
  } else {
    console.error("usage: node scripts/unit-shards.mjs --shard i/n | --plan n | --write <report.json>...");
    process.exit(2);
  }
}
