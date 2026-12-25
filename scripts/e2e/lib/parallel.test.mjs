// Cutting a selection into units to run side by side (scripts/e2e/lib/parallel.mjs).
import { describe, expect, it } from "vitest";
import { commandOf, defaultJobs, planUnits } from "./parallel.mjs";

const SUITES = {
  touch: { script: "e2e:touch", groups: true },
  crane: { script: "e2e:crane" },
  sky: { script: "e2e:sky", groups: true },
  gl: { script: "e2e:gl", alone: true },
};
const minutes = { touch: 40, crane: 4, sky: 50, gl: 4 };
const minutesOf = (s, g) => (g === "all" ? minutes[s] : g.size * 3);

describe("planUnits", () => {
  it("one unit a suite with one job, longest first", () => {
    const units = planUnits(new Map([["crane", "all"], ["touch", "all"]]), { suites: SUITES, jobs: 1, minutesOf });
    expect(units.map((u) => u.label)).toEqual(["touch", "crane"]);
    expect(units[0].env).toEqual({});
  });
  it("a long grouped suite in slices (E2E_SHARD, at most twice the jobs), its E2E_ONLY on each", () => {
    const units = planUnits(new Map([["touch", new Set(["a", "b", "c", "d", "e", "f"])], ["sky", "all"], ["crane", "all"]]), { suites: SUITES, jobs: 2, minutesOf });
    expect(units.filter((u) => u.suite === "sky").map((u) => u.env.E2E_SHARD)).toEqual(["1/4", "2/4", "3/4", "4/4"]);
    const touch = units.filter((u) => u.suite === "touch");
    expect(touch.map((u) => u.env)).toEqual([
      { E2E_ONLY: "a,b,c,d,e,f", E2E_SHARD: "1/3" },
      { E2E_ONLY: "a,b,c,d,e,f", E2E_SHARD: "2/3" },
      { E2E_ONLY: "a,b,c,d,e,f", E2E_SHARD: "3/3" },
    ]);
    expect(units.at(-1).label).toBe("crane");
    expect(commandOf(touch[0])).toBe("E2E_ONLY=a,b,c,d,e,f E2E_SHARD=1/3 npm run e2e:touch");
  });
  it("no more slices than groups; a short selection stays whole", () => {
    expect(planUnits(new Map([["touch", new Set(["a", "b"])]]), { suites: SUITES, jobs: 4, minutesOf: () => 60 })).toHaveLength(2);
    expect(planUnits(new Map([["touch", new Set(["a"])]]), { suites: SUITES, jobs: 4, minutesOf })).toHaveLength(1);
  });
  it("a suite marked alone goes last, whatever its length", () => {
    const units = planUnits(new Map([["gl", "all"], ["crane", "all"]]), { suites: SUITES, jobs: 4, minutesOf: (s) => (s === "gl" ? 99 : 1) });
    expect(units.map((u) => [u.label, u.alone])).toEqual([["crane", false], ["gl", true]]);
  });
});

describe("defaultJobs", () => {
  it("a job for every 4 cores, at least one", () => {
    expect(defaultJobs(16)).toBe(4);
    expect(defaultJobs(2)).toBe(1);
  });
});
