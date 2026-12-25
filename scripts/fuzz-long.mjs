#!/usr/bin/env node
/**
 * The long routing fuzz (src/routing/harness-fuzz.test.ts), for release points: 200 seeds × 30 game minutes each,
 * sharded over the cores, every invariant (src/sim/invariants.ts) checked every tick. No CI job runs it.
 *
 *   npm run fuzz:long                         (200 seeds × 1800 s, one shard a core)
 *   npm run fuzz:long -- --seeds 40 --seconds 600 --shards 2 [--out <dir>]
 *
 * Prints each seed that broke an invariant or stalled (as the test's long mode does), then a summary; the shards' full
 * logs go to <out> (default .fuzz-long/). Exits non-zero if any shard's tests failed, or a counted kind of break
 * (harness-fuzz.test.ts, COUNTED) broke on more or fewer seeds in all than its list names.
 */
import { spawn } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { cpus } from "node:os";
import { join } from "node:path";

const args = process.argv.slice(2);
const opt = (name, def) => {
  const i = args.indexOf(`--${name}`);
  return i === -1 ? def : args[i + 1];
};
const SEEDS = Number(opt("seeds", 200));
const SECONDS = Number(opt("seconds", 1800));
const SHARDS = Math.max(1, Math.min(SEEDS, Number(opt("shards", Math.max(1, cpus().length)))));
const OUT = opt("out", ".fuzz-long");
mkdirSync(OUT, { recursive: true });

const per = Math.ceil(SEEDS / SHARDS);
const t0 = Date.now();
console.log(`long fuzz: ${SEEDS} seeds × ${SECONDS} s in ${SHARDS} shards (logs in ${OUT}/)`);

function shard(k) {
  const first = 1 + k * per;
  const count = Math.min(per, SEEDS - k * per);
  if (count <= 0) return Promise.resolve({ k, code: 0, lines: [], counted: [] });
  return new Promise((resolve) => {
    const env = { ...process.env, ROUTING_FUZZ: String(count), ROUTING_FUZZ_FIRST: String(first), ROUTING_FUZZ_SECONDS: String(SECONDS), ROUTING_FUZZ_SHARD: "1" };
    const child = spawn("npx", ["vitest", "run", "--silent=false", "src/routing/harness-fuzz.test.ts"], { env, stdio: ["ignore", "pipe", "pipe"] });
    let log = "";
    child.stdout.on("data", (d) => (log += d));
    child.stderr.on("data", (d) => (log += d));
    child.on("close", (code) => {
      writeFileSync(join(OUT, `shard-${k}.log`), log);
      const lines = log.split("\n").filter((l) => /^seed \d+/.test(l.trim())).map((l) => l.trim());
      const counted = log.split("\n").map((l) => l.trim()).filter((l) => l.startsWith("counted "));
      console.log(`shard ${k} (seeds ${first}-${first + count - 1}): ${code === 0 ? "passed" : "FAILED"}, ${lines.length} lines, ${((Date.now() - t0) / 60000).toFixed(1)} min`);
      resolve({ k, code, lines, counted });
    });
  });
}

const results = await Promise.all(Array.from({ length: SHARDS }, (_, k) => shard(k)));
const lines = results.flatMap((r) => r.lines).sort((a, b) => Number(a.match(/\d+/)[0]) - Number(b.match(/\d+/)[0]));
for (const l of lines) console.log(l);
const broke = lines.filter((l) => !l.includes(" stalls: "));
const stalled = lines.filter((l) => l.includes(" stalls: "));

// Counted kinds (harness-fuzz.test.ts, COUNTED): each shard prints "counted <invariant> <plain|signals>: broke 3,9; listed
// 9,12"; over all the shards, more seeds broken than listed fails (a worse router), fewer fails (take the ones come off
// off the list), and the same number with different seeds is a swap: printed, and passes.
const kinds = new Map();
for (const l of results.flatMap((r) => r.counted)) {
  const m = /^counted (\S+) (\S+): broke ([\d,-]+); listed ([\d,-]+)/.exec(l);
  if (!m) continue;
  const key = `${m[1]} ${m[2]}`;
  const k = kinds.get(key) ?? { broken: [], listed: [] };
  const nums = (t) => (t === "-" ? [] : t.split(",").map(Number));
  k.broken.push(...nums(m[3]));
  k.listed.push(...nums(m[4]));
  kinds.set(key, k);
}
let countedFailed = 0;
for (const [key, { broken, listed }] of kinds) {
  const wentOn = broken.filter((s) => !listed.includes(s));
  const cameOff = listed.filter((s) => !broken.includes(s));
  const diff = `went on: ${wentOn.join(", ") || "none"}; came off: ${cameOff.join(", ") || "none"}`;
  if (broken.length > listed.length) {
    countedFailed++;
    console.log(`✗ ${key}: ${broken.length} seeds broke, ${listed.length} listed (${diff})`);
  } else if (broken.length < listed.length) {
    countedFailed++;
    console.log(`✗ ${key}: ${broken.length} seeds broke, fewer than the ${listed.length} listed: take off ${cameOff.join(", ")} (${diff})`);
  } else console.log(`✓ ${key}: ${broken.length} seeds, as listed${wentOn.length > 0 ? ` (a swap, ${diff}: update the list)` : ""}`);
}

const shardsFailed = results.filter((r) => r.code !== 0).length;
console.log(`\nlong fuzz: ${SEEDS} seeds; ${broke.length} broke an invariant, ${stalled.length} stalled (said stuck); ${shardsFailed} shards failed; ${countedFailed} counted kinds off their lists; ${((Date.now() - t0) / 60000).toFixed(1)} min`);
process.exit(shardsFailed > 0 || countedFailed > 0 ? 1 : 0);
