// Folding CI's measured times into scripts/e2e/durations.json (scripts/e2e/fold-durations.mjs).
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { fold } from "./fold-durations.mjs";

const table = { _about: "a", overhead: 30, suites: { a: 100, b: 200 }, groups: { touch: { x: 10 } } };

describe("fold", () => {
  it("takes each measured suite and group, the median of several runs, and keeps the rest", () => {
    const runs = [
      { measured: { suites: { a: 90 }, groups: { touch: { x: 12, y: 40 } } } },
      { measured: { suites: { a: 110, c: 50 }, groups: {} } },
      { measured: { suites: { a: 130 }, groups: {} } },
    ];
    const { table: out, changes } = fold(table, runs);
    expect(out).toEqual({ _about: "a", overhead: 30, suites: { a: 110, b: 200, c: 50 }, groups: { touch: { x: 12, y: 40 } } });
    expect(changes).toEqual(["a: 100 → 110 s", "c: — → 50 s", "touch:x: 10 → 12 s", "touch:y: — → 40 s"]);
    expect(table.suites.a).toBe(100);
  });
  it("nothing measured: the table as it was", () => {
    const real = JSON.parse(readFileSync(new URL("./durations.json", import.meta.url), "utf8"));
    expect(fold(real, [{ measured: { suites: {}, groups: {} } }])).toEqual({ table: real, changes: [] });
  });
});
