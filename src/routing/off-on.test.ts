import { describe, it } from "vitest";
import { Layout } from "../track";
import { driveOf } from "../sim/train-cars";
import { SIM_HZ } from "../sim";
import { loading } from "./fuzz-loading";
import { HarnessRun, INVARIANTS } from "./harness";
import { watchSignals } from "./plan-signal-watch";
import { fuzz } from "./scenarios";

/**
 * The dispatcher off against on, over the fuzz's seeds, on the same code and in the same runner (`npm run off-on`,
 * scripts/off-on.mjs, shards it and prints the table). One line of JSON a run. Skipped unless OFFON=1.
 *
 * OFFON_SEEDS: the seeds, comma separated. OFFON_SECONDS: how long (default 600). OFFON_ONLY: "plain" or "signals";
 * OFFON_MODES: "off", "on" (default both), "step" (on only where a train is stuck: the game's switch). "loading": the seed's layout, trains and lines in the game's own economy
 * ("loading-signals": with the seed's signals), its stops forests and sawmills in turn: trains stop, load and unload, which the harness's run through.
 * What two trains lose to each other is mostly while one is worked, so a plan level with off in the harness can be well
 * behind here (2026-12-24: two trains and a spare siding, 53 stops to 32).
 *
 * **Stalled**, the same for both: a stall began (`Stalls.begun`: a ring of waits said on the cards, as the fuzz counts
 * it), **or** a lever-on train stood `DEAD_S` on end, or was still standing so at the end, whatever its card says. The second is read off the
 * trains alone, so a hold that names nobody (which no card calls stuck) counts too.
 */
const ENV: Record<string, string | undefined> = (globalThis as { process?: { env: Record<string, string | undefined> } }).process?.env ?? {};
const SECONDS = Number(ENV.OFFON_SECONDS ?? 600);
const SEEDS = (ENV.OFFON_SEEDS ?? "").split(",").filter(Boolean).map(Number);
const MODES = (ENV.OFFON_MODES ?? "off,on").split(",");
const VARIANTS = ENV.OFFON_ONLY ? ENV.OFFON_ONLY.split("+") : ["plain", "signals"];

describe.skipIf(!ENV.OFFON)("the dispatcher off and on, the fuzz's seeds", () => {
  for (const seed of SEEDS)
    for (const variant of VARIANTS)
      for (const mode of MODES)
        it(`seed ${seed} ${variant} ${mode}`, () => {
          if (variant.startsWith("loading")) return console.log(`OFFON ${JSON.stringify({ seed, variant, mode, ...loading(seed, mode === "step" ? mode : mode === "on", SECONDS, undefined, variant === "loading-signals"), economy: undefined })}`);
          const was = HarnessRun.dispatch;
          HarnessRun.dispatch = mode === "step" ? mode : mode === "on";
          try {
            const h = new HarnessRun(new Layout(), { ...fuzz(seed, SECONDS, variant === "signals"), heldFree: true });
            const still = h.engines.map(() => 0);
            const longest = h.engines.map(() => 0);
            const lastStop = h.engines.map(() => 0);
            const had = h.engines.map(() => 0);
            let firstStall: number | null = null;
            // (One-way signals run against that the router's own way doesn't need: `watchSignals`.)
            const watch = variant === "signals" ? watchSignals(h) : null;
            const watched = h.afterStep;
            h.afterStep = (run) => {
              watched?.(run);
              if (firstStall === null && run.stalls.begun > 0) firstStall = Math.round(run.tick / SIM_HZ);
              run.engines.forEach((engine, k) => {
                const t = run.sim.findCar(engine)?.train;
                if (!t || t.derailed) return;
                if (driveOf(t) !== 0 && t.speed === 0) longest[k] = Math.max(longest[k], ++still[k]);
                else still[k] = 0;
              });
            };
            for (let s = 0; s < SECONDS; s += 5) {
              const r = h.run(5);
              // (`run` folds the stalls begun into its report and clears the count: the first is read there too.)
              if (firstStall === null && r.stalls.begun > 0) firstStall = s + 5;
              r.arrivals.forEach((n, k) => {
                if (n > had[k]) lastStop[k] = s + 5;
                had[k] = n;
              });
            }
            const r = h.run(0);
            const sec = (xs: number[]) => xs.map((x) => Math.round(x / SIM_HZ));
            console.log(
              `OFFON ${JSON.stringify({
                seed,
                variant,
                mode,
                stops: r.arrivals,
                routed: r.routed,
                lines: h.engines.map((e) => h.lineOf.get(e) ?? -1),
                begun: r.stalls.begun,
                firstStall,
                why: r.stalls.why,
                stuck: sec(r.stalls.stuck),
                longest: sec(longest),
                standing: sec(still),
                lastStop,
                broke: INVARIANTS.filter((i) => r.broke[i].count > 0),
                needless: watch ? watch.wrong.filter((w) => /against/.test(w)).length : 0,
                hash: r.trajectory,
              })}`,
            );
          } finally {
            HarnessRun.dispatch = was;
          }
        }, 24 * 3600_000);
});
