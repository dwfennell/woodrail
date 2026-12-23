// CI's unit shards by measured time (scripts/unit-shards.mjs).
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { deal } from "./unit-shards.mjs";

describe("deal", () => {
  it("puts every file in exactly one shard, longest first to the emptiest", () => {
    const files = ["a", "b", "c", "d", "e", "f"];
    const shards = deal(files, { a: 10, b: 6, c: 5, d: 4, e: 1, f: 1 }, 2, 0);
    expect(shards.flatMap((s) => s.files).sort()).toEqual(files);
    expect(shards.map((s) => s.seconds).sort()).toEqual([13, 14]);
    expect(shards.map((s) => s.files)).toEqual([["a", "d"], ["b", "c", "e", "f"]]);
  });
  it("a file with no time counts as the median file", () => {
    const shards = deal(["x", "y", "z", "new"], { x: 9, y: 3, z: 1 }, 2, 0);
    expect(shards.reduce((t, s) => t + s.seconds, 0)).toBe(16);
  });
  it("each file costs PER_FILE more: many small files weigh as they run", () => {
    const shards = deal(["big", ...Array.from({ length: 10 }, (_, i) => `s${i}`)], { big: 10, ...Object.fromEntries(Array.from({ length: 10 }, (_, i) => [`s${i}`, 0])) }, 2, 1);
    expect(shards.map((s) => s.seconds).sort((a, b) => a - b)).toEqual([10, 11]);
  });
  it("more shards than files: the rest empty", () => {
    expect(deal(["a"], {}, 3).map((s) => s.files.length)).toEqual([1, 0, 0]);
  });
  it("the committed durations deal the longest file (sections-qa) to a shard of its own share", () => {
    const { files } = JSON.parse(readFileSync(new URL("./unit-durations.json", import.meta.url), "utf8"));
    const shards = deal(Object.keys(files), files, 4);
    const total = shards.reduce((t, s) => t + s.seconds, 0);
    const longest = Math.max(...Object.values(files));
    // Balanced: no shard over the even share by more than the longest file.
    for (const s of shards) expect(s.seconds).toBeLessThanOrEqual(Math.max(total / 4, longest) + longest);
  });
});
