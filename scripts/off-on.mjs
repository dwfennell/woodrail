#!/usr/bin/env node
/**
 * The train dispatcher off against on over the fuzz's seeds, with signals and without, on this code
 * (src/routing/off-on.test.ts), sharded over the cores.
 *
 *   npm run off-on                                     (200 seeds × 600 s, both modes)
 *   npm run off-on -- --seeds 22,34 --only signals --modes on [--seconds 600] [--shards 4] [--out runs.json]
 *   npm run off-on -- --only loading                   (the same layouts in the game's economy: trains stop and load;
 *                                                       loading-signals: with the seeds' signals)
 *   npm run off-on -- --modes step                     (on only where a train is stuck: the game's switch)
 *   npm run off-on -- --against runs.json              (this run's modes against one written before, seed by seed)
 *
 * Stalled is one definition for both: a stall said on the cards, or a lever-on train standing DEAD_S seconds on end or at
 * the end of the run (so a wait that names nobody counts too).
 */
import { spawn } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { cpus } from "node:os";

/** A train standing this long (s) on end counts as stalled, whatever its card says. */
const DEAD_S = 120;

/**
 * With signals, seeds that jam with the dispatcher on only because of a one-way signal (`src/routing/aside-one-way.test.ts`):
 * nothing can pass but against it, and the user calls that a legitimate jam (2026-12-24). Counted apart. (34 and 165 with it off too.)
 */
const ONE_WAY_JAMS = new Set([7, 34, 52, 66, 93, 94, 100, 105, 125, 141, 151, 158, 159, 165, 189, 192, 197]);

const args = process.argv.slice(2);
const opt = (name, def) => {
  const i = args.indexOf(`--${name}`);
  return i === -1 ? def : args[i + 1];
};
const list = opt("seeds", "200");
const seeds = list.includes(",") || args.includes("--one") ? list.split(",").map(Number) : Array.from({ length: Number(list) }, (_, k) => k + 1);
const SECONDS = opt("seconds", "600");
const SHARDS = Math.max(1, Math.min(seeds.length, Number(opt("shards", cpus().length))));
const t0 = Date.now();

function shard(k) {
  const mine = seeds.filter((_, i) => i % SHARDS === k);
  return new Promise((resolve) => {
    const env = { ...process.env, OFFON: "1", OFFON_SEEDS: mine.join(","), OFFON_SECONDS: SECONDS, ...(opt("only", "") ? { OFFON_ONLY: opt("only", "") } : {}), OFFON_MODES: opt("modes", "off,on") };
    const child = spawn("npx", ["vitest", "run", "--silent=false", "src/routing/off-on.test.ts"], { env, stdio: ["ignore", "pipe", "pipe"] });
    let log = "";
    child.stdout.on("data", (d) => (log += d));
    child.stderr.on("data", (d) => (log += d));
    child.on("close", (code) => {
      if (code !== 0) console.log(`shard ${k} FAILED\n${log.slice(-3000)}`);
      resolve(log.split("\n").map((l) => l.trim()).filter((l) => l.startsWith("OFFON ")).map((l) => JSON.parse(l.slice(6))));
    });
  });
}

const rows = (await Promise.all(Array.from({ length: SHARDS }, (_, k) => shard(k)))).flat().sort((a, b) => a.seed - b.seed);
if (opt("out", "")) writeFileSync(opt("out", ""), `[\n${rows.map((r) => JSON.stringify(r)).join(",\n")}\n]\n`);

const sum = (xs) => xs.reduce((a, b) => a + b, 0);
const said = (r) => r.begun > 0;
/** A train that stood `DEAD_S` on end, or was standing so when the run ended. */
const dead = (r) => r.longest.some((s) => s >= DEAD_S);
const stalled = (r) => said(r) || dead(r);
const show = (r) => `${r.stops.join("/")}${stalled(r) ? ` STALLED ${r.firstStall ?? "-"} s ${r.why.map((w) => w ?? "-").join("/")}, longest ${r.longest.join("/")}` : ""}${r.needless ? ` against ×${r.needless}` : ""}${r.broke.length ? ` breaks ${r.broke.join(",")}` : ""}`;

for (const variant of ["plain", "signals", "loading", "loading-signals"]) {
  for (const mode of ["off", "on", "step"]) {
    const rs = rows.filter((r) => r.variant === variant && r.mode === mode);
    if (rs.length === 0) continue;
    console.log(`${variant} ${mode}: ${rs.length} seeds, stalled ${rs.filter(stalled).length} (said ${rs.filter(said).length}, stood ${DEAD_S} s ${rs.filter(dead).length}), stops ${sum(rs.flatMap((r) => r.stops))}, one-way signals run against needlessly ${sum(rs.map((r) => r.needless))} (${rs.filter((r) => r.needless > 0).length} seeds), broke ${rs.filter((r) => r.broke.length).map((r) => `${r.seed}:${r.broke.join("+")}`).join(" ") || "none"}`);
    const jams = variant.endsWith("signals") ? rs.filter((r) => stalled(r) && ONE_WAY_JAMS.has(r.seed)) : [];
    console.log(`  stalled: ${rs.filter((r) => stalled(r) && !jams.includes(r)).map((r) => r.seed).join(" ")}`);
    if (jams.length > 0) console.log(`  … only because of a one-way signal, ${jams.length}: ${jams.map((r) => r.seed).join(" ")}`);
  }
}
/** Two runs of each seed set side by side: the seeds that stall in one only, and those with fewer or more stops. */
function compare(was, now, variant, label) {
  const by = new Map(was.map((r) => [r.seed, r]));
  const pairs = now.filter((r) => by.has(r.seed)).map((r) => [by.get(r.seed), r]);
  if (pairs.length === 0) return;
  console.log(`\n${label} (${variant}): ${pairs.filter(([a, b]) => a.hash !== b.hash).length} of ${pairs.length} runs differ`);
  const group = (title, f) => {
    const g = pairs.filter(f);
    console.log(`${title}: ${g.length}`);
    for (const [a, b] of g) console.log(`  ${a.seed}: ${show(a)}  →  ${show(b)}`);
  };
  group("newly stalled", ([a, b]) => !stalled(a) && stalled(b));
  group("no longer stalled", ([a, b]) => stalled(a) && !stalled(b));
  group("stalled in both, stops differ", ([a, b]) => stalled(a) && stalled(b) && sum(a.stops) !== sum(b.stops));
  group("no stall, 5% fewer stops or worse", ([a, b]) => !stalled(a) && !stalled(b) && sum(b.stops) < 0.95 * sum(a.stops));
  group("no stall, 5% more stops or better", ([a, b]) => !stalled(a) && !stalled(b) && sum(b.stops) > 1.05 * sum(a.stops));
}
const of = (rs, variant, mode) => rs.filter((r) => r.variant === variant && r.mode === mode);
const before = opt("against", "") ? JSON.parse(readFileSync(opt("against", ""), "utf8")) : null;
for (const variant of ["plain", "signals", "loading", "loading-signals"]) {
  if (before) for (const mode of ["off", "on"]) compare(of(before, variant, mode), of(rows, variant, mode), variant, `before → now, ${mode}`);
  else compare(of(rows, variant, "off"), of(rows, variant, "on"), variant, "off → on");
}
console.log(`(${((Date.now() - t0) / 60000).toFixed(1)} min)`);
