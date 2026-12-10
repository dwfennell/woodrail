// The order Vitest starts the unit suite's files in (vite.config.ts, `sequence.sequencer`): longest first, by
// scripts/unit-durations.json (CI's own measured times, scripts/unit-shards.mjs --write).
//
// Vitest's own order is longest first only from its results cache (node_modules/.vite/vitest), which a cloud container
// or a CI runner never has: without it, it starts the biggest files first, and the long sim files (the routing cases,
// the QA sweeps) aren't the biggest. On a fresh 4-core container the routing cases' files started last (cases-4 … 8 at
// 916-987 s of a 1,023 s run), three workers idle while they finished. Known times first; a file with no time (a new one)
// counts as the median file, as the shard dealer does.
import { existsSync, readFileSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { BaseSequencer } from "vitest/node";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const DURATIONS = join(ROOT, "scripts/unit-durations.json");

export class UnitSequencer extends BaseSequencer {
  async sort(files) {
    const seconds = existsSync(DURATIONS) ? JSON.parse(readFileSync(DURATIONS, "utf8")).files : {};
    const known = Object.values(seconds).sort((a, b) => a - b);
    const median = known.length ? known[Math.floor(known.length / 2)] : 0;
    const of = (spec) => seconds[relative(ROOT, spec.moduleId)] ?? median;
    // (Vitest's order first, so files of equal time keep it; a stable sort.)
    return (await super.sort(files)).map((spec, k) => ({ spec, k, s: of(spec) })).sort((a, b) => b.s - a.s || a.k - b.k).map((x) => x.spec);
  }
}
