// `npm run perf:check`: a short perf run (tools/perf/run.mjs --quick) checked against tools/perf/budgets.json, then
// the memory check (tools/perf/memory-check.mjs, `npm run perf:memory`) against tools/perf/memory-budgets.json. Fails
// (exit 1) when a measure is over its budget by more than its margin, or over a memory budget. Run after
// `npm run build` (it measures dist/). See docs/agents/perf.md.
//
//   npm run perf:check [-- --update] [-- --from perf-out/check/perf.json] [-- --no-memory] [-- --maps fresh,sandbox]
//
// Where WebGL is software (SwiftShader, in a cloud container), budgets marked `gpuOnly` (the main thread's share of
// wall time) are skipped, said so; the game's own JavaScript (`jsPct`, `jsMsPerFrame`: tools/perf/own-js.mjs), the
// frames drawn and why, shadow passes, DOM writes, draw calls and triangles are checked on any machine.
// `--no-memory` leaves the memory check out (`--from` and `--update` do too: they're about the run's own budgets).
// `--update` writes the budgets afresh from this run (each budget its value with the headroom below, rounded up):
// for after a change that rightly costs more (say why in the commit), or that saved a lot (tighten them).
// `--from` checks a run already made instead of making one. `--update --from a --from b --from c` writes each budget
// from the most of three runs (above the run-to-run noise); `--only <regex>` writes only the budgets it matches.
import { spawnSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const HERE = fileURLToPath(new URL(".", import.meta.url));
const BUDGETS = `${HERE}/budgets.json`;
const args = process.argv.slice(2);
const opt = (name) => {
  const i = args.indexOf(`--${name}`);
  return i === -1 ? undefined : args[i + 1];
};
const budgets = JSON.parse(readFileSync(BUDGETS, "utf8"));
const OUT = "perf-out/check";

// `--maps fresh,sandbox`: only those maps (the run's others' budgets are left out, said so): quicker, for a change that
// only they cover, or while working on one. The full check (every map) is what the release gate runs.
const onlyMaps = opt("maps")?.split(",") ?? null;
const runArgs = [...budgets.run];
if (onlyMaps) runArgs[runArgs.indexOf("--maps") + 1] = onlyMaps.join(",");
// `--root <dir>`: measure the build in <dir>/dist instead of ./dist (another build of the game, side by side).
if (opt("root")) runArgs.push("--root", opt("root"));
let file = opt("from");
if (!file) {
  const r = spawnSync("node", [`${HERE}/run.mjs`, "--quick", ...runArgs, "--out", OUT], { stdio: ["ignore", "inherit", "inherit"] });
  if (r.status !== 0) {
    console.error("perf:check: the run failed");
    process.exit(2);
  }
  file = `${OUT}/perf.json`;
}
const run = JSON.parse(readFileSync(file, "utf8"));

const get = (o, path) => path.split(".").reduce((x, k) => (x === null || x === undefined ? x : x[k]), o);
/** A measure's value in a run: `bundle.…` from the run's bundle, else `<map>.<path>` from that map's results. */
const valueIn = (r, key) => {
  const [head, ...rest] = key.split(".");
  if (head === "bundle") return get(r.bundle, rest.join("."));
  const m = r.maps[head];
  if (!m || m.failed) return undefined;
  return get(m, rest.join("."));
};
const value = (key) => valueIn(run, key);

if (args.includes("--update")) {
  // From every `--from` given (each measure its most over the runs: `--from a --from b --from c`, three runs on one
  // machine, so a budget sits above the run-to-run noise), else from this run.
  const froms = args.flatMap((a, i) => (a === "--from" ? [args[i + 1]] : []));
  const runs = froms.length > 1 ? froms.map((f) => JSON.parse(readFileSync(f, "utf8"))) : [run];
  // `--only <regex>`: only the budgets whose key it matches (say, the ones a change moved), the rest kept.
  const only = opt("only") ? new RegExp(opt("only")) : null;
  for (const [key, b] of Object.entries(budgets.budgets)) {
    if (only && !only.test(key)) continue;
    const vs = runs.map((r) => valueIn(r, key)).filter((x) => typeof x === "number");
    if (vs.length === 0) continue;
    const v = Math.max(...vs);
    const kind = budgets.kinds[b.kind];
    b.max = roundUp(Math.max(v * kind.headroom, v + kind.floor));
  }
  writeFileSync(BUDGETS, JSON.stringify(budgets, null, 2) + "\n");
  console.log(`perf:check: budgets written from ${runs.length > 1 ? froms.join(", ") : file}`);
  process.exit(0);
}

function roundUp(x) {
  if (x <= 10) return Math.ceil(x * 10) / 10;
  if (x <= 100) return Math.ceil(x);
  const p = 10 ** (Math.floor(Math.log10(x)) - 2);
  return Math.ceil(x / p) * p;
}

// Where WebGL draws in software (SwiftShader in a cloud container: no GPU), the main thread's time is mostly the
// browser's own work for it, not the game's (~110% idle on the Sandbox map, the game's JS a few % of it): a measure
// only meaningful with a GPU (`gpuOnly` in budgets.json) is skipped there, said so in its row and at the end, and the
// game's own work is held by the `js` budgets (its JavaScript from a CPU profile), which mean the same on any machine.
const software = run.gl?.software === true;
let failed = 0;
let skipped = 0;
const rows = [];
let notRun = 0;
for (const [key, b] of Object.entries(budgets.budgets)) {
  const head = key.split(".")[0];
  if (head !== "bundle" && !run.maps[head]) {
    notRun++;
    continue;
  }
  const v = value(key);
  const kind = budgets.kinds[b.kind];
  const limit = b.max * (1 + kind.margin);
  let verdict;
  if (b.gpuOnly && software) {
    verdict = "skipped: software WebGL (held by the js budgets)";
    skipped++;
  } else if (typeof v !== "number") {
    // (A measure the run didn't make is a budget nothing holds: a rename in run.mjs, a profile that never attached.)
    verdict = run.maps[key.split(".")[0]]?.failed ? "FAIL (map failed)" : "FAIL (not measured)";
    failed++;
  } else if (v > limit) {
    verdict = "FAIL";
    failed++;
  } else if (v > b.max) verdict = "over budget, within margin";
  else if (v < b.max / (kind.headroom * 1.5) && b.max > kind.floor * 2) verdict = "ok (well under: tighten with --update?)";
  else verdict = "ok";
  rows.push(`| ${key} | ${v ?? "–"} | ${b.max} (+${Math.round(kind.margin * 100)}%) | ${verdict} |`);
}
console.log(`\n| measure | this run | budget | |\n|---|---|---|---|\n${rows.join("\n")}`);
for (const [id, m] of Object.entries(run.maps)) if (m.errors?.length) console.log(`\n${id}: page errors: ${m.errors.slice(0, 3).join(" | ")}`);
if (notRun) console.log(`\nperf:check: ${notRun} budgets of maps not in this run left out (${Object.keys(run.maps).join(", ")} run): not the full check.`);
if (skipped) console.log(`\nperf:check: WebGL here is ${run.gl.renderer} (software): ${skipped} GPU-only measures (main thread %) skipped, not passed; the game's own JavaScript is checked instead (the \`js\` budgets). Run on a machine with a GPU to check them.`);
console.log(failed ? `\nperf:check: ${failed} over budget (see docs/agents/perf.md)` : "\nperf:check: within budget");

// Memory (its own budgets and table: tools/perf/memory-check.mjs).
let memory = 0;
if (!opt("from") && !args.includes("--no-memory")) {
  const r = spawnSync("node", [`${HERE}/memory-check.mjs`, "--out", "perf-out/check-memory"], { stdio: ["ignore", "inherit", "inherit"] });
  memory = r.status ?? 1;
}
if (failed || memory) console.log(`\nperf:check: FAIL (${[failed && `${failed} over the run's budgets`, memory && "memory: see its table above"].filter(Boolean).join("; ")})`);
else console.log("\nperf:check: all within budget");
process.exit(failed || memory ? 1 : 0);
