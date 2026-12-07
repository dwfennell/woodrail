import { afterEach, describe, expect, it } from "vitest";
import { Layout } from "../track";
import { HarnessRun, type Scenario } from "../routing/harness";
import { fuzz, ringFuzz } from "../routing/scenarios";
import { loadBugMap, replayBugMap } from "../play/bugmap";
import { SECTIONS_MEMO } from "./sections";

/**
 * Sections keeps what `line` works out of the track and the trains' places (`SECTIONS_MEMO`: a running train's zone,
 * the regions a line's network runs through, whether its trains go round one way) by what it's worked out from, not
 * afresh per line per tick. This holds it to the fresh answer: fuzzed runs (src/routing/scenarios.ts `fuzz`, with and
 * without signals, and `ringFuzz`) and the reference maps (the jams bar's, src/play/bugmaps/reference), each run twice:
 *
 * - kept, with `verify` on: every kept answer is worked out afresh too, and a difference throws;
 * - with nothing kept (`on` off): the trains' every place and speed, every tick, the same as kept (a hash).
 *
 * A cache keyed by less than it depends on fails here: add what's missing to its key, don't loosen the test.
 */

const ENV: Record<string, string | undefined> = (globalThis as { process?: { env: Record<string, string | undefined> } }).process?.env ?? {};
const SEEDS = Number(ENV.MEMO_FUZZ ?? 4);
const SECONDS = Number(ENV.MEMO_SECONDS ?? 120);
const MAP_SECONDS = Number(ENV.MEMO_MAP_SECONDS ?? 90);

const REFERENCE = Object.fromEntries(
  Object.entries(import.meta.glob("../play/bugmaps/reference/*.txt", { query: "?raw", import: "default", eager: true }) as Record<string, string>).map(([k, v]) => [k.split("/").pop()!, v]),
);
/** Reference maps where every kept answer is used: own-12-big (lines sharing track, trains of other lines running among them), wren (laps). */
const MAPS = (ENV.MEMO_MAPS ?? "own-12-big.txt,wren.txt").split(",").filter((m) => REFERENCE[m]);

afterEach(() => {
  SECTIONS_MEMO.on = true;
  SECTIONS_MEMO.verify = false;
});

/** FNV-1a over a string, onto `h`. */
function fnv(s: string, h: number): number {
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h;
}

function harness(sc: Scenario, on: boolean): { trajectory: string; arrivals: number[] } {
  SECTIONS_MEMO.on = on;
  SECTIONS_MEMO.verify = on;
  const r = new HarnessRun(new Layout(), sc).run(SECONDS);
  return { trajectory: r.trajectory, arrivals: r.arrivals };
}

async function map(name: string, on: boolean): Promise<{ hash: number; stops: number }> {
  SECTIONS_MEMO.on = on;
  SECTIONS_MEMO.verify = on;
  const { world } = await loadBugMap(REFERENCE[name]);
  let hash = 0x811c9dc5;
  const r = replayBugMap(world, {
    seconds: MAP_SECONDS,
    stopAtFirst: false,
    onTick: (w) => {
      let s = "";
      for (const t of w.sim.trains()) {
        s += `T${t.id}:${t.speed}`;
        for (const b of t.bogies) s += `|${b.pieceId},${b.pathIndex},${b.reversed ? 1 : 0},${b.s}`;
      }
      hash = fnv(s, hash);
    },
  });
  return { hash, stops: [...r.arrivals.values()].reduce((a, b) => a + b, 0) };
}

describe("sections' kept answers are the fresh ones (SECTIONS_MEMO)", () => {
  // (Small maps: their lines mostly one network with every train in it, nothing kept is used much. The runs are the
  // same all the same; the reference maps below are where the kept answers are used.)
  it("on the fuzz (with and without signals, and hand-run trains round a ring): the same runs as with nothing kept", () => {
    for (let seed = 1; seed <= SEEDS; seed++) {
      for (const signals of [false, true]) expect(harness(fuzz(seed, SECONDS, signals), true), `fuzz seed ${seed}${signals ? " with signals" : ""}`).toEqual(harness(fuzz(seed, SECONDS, signals), false));
      expect(harness(ringFuzz(seed, SECONDS), true), `ring fuzz seed ${seed}`).toEqual(harness(ringFuzz(seed, SECONDS), false));
    }
  }, 600_000);

  it("on the reference maps: verified at every use, and the same runs as with nothing kept", async () => {
    expect(MAPS.length).toBeGreaterThan(0);
    const hits0 = { ...SECTIONS_MEMO.hits };
    for (const m of MAPS) {
      const kept = await map(m, true);
      const fresh = await map(m, false);
      expect(kept, m).toEqual(fresh);
      expect(kept.stops, `${m}: trains ran`).toBeGreaterThan(0);
    }
    console.log("sections memo hits", Object.fromEntries(Object.entries(SECTIONS_MEMO.hits).map(([k, v]) => [k, v - hits0[k as keyof typeof hits0]])));
    expect(SECTIONS_MEMO.hits.zone - hits0.zone).toBeGreaterThan(0);
    expect(SECTIONS_MEMO.hits.regions - hits0.regions).toBeGreaterThan(0);
    expect(SECTIONS_MEMO.hits.oneWay - hits0.oneWay).toBeGreaterThan(0);
    expect(SECTIONS_MEMO.hits.lap - hits0.lap).toBeGreaterThan(0);
    expect(SECTIONS_MEMO.hits.circuit - hits0.circuit).toBeGreaterThan(0);
  }, 600_000);
});
