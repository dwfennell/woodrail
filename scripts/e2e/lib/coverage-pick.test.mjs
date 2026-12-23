// Picking e2e suites by recorded coverage: a file's scopes, a diff's lines in the merge base's terms, and the units
// whose recordings ran them (scripts/e2e/lib/scopes.mjs, coverage-pick.mjs, and affected.mjs with a coverage map).
import { describe, expect, it } from "vitest";
import { SMOKE, affected } from "../affected.mjs";
import { addRecord, blobId, hunksOf, lineMapper, targetsOf, touched, unitsTouching } from "./coverage-pick.mjs";
import { lineScopes, quietLines, runtimeLines } from "./scopes.mjs";
import { packLines, unpackLines } from "./sourcemap.mjs";

const FILE = `import { a } from "./a";
import type { T } from "./t";

export interface Shape {
  w: number;
}

export class Yard {
  private n = 0;
  constructor(private s: number) {
    this.n = s;
  }
  work(): void {
    for (const c of [1, 2]) {
      if (c > 1) {
        this.n += c;
      }
    }
    [1].forEach((v) => {
      this.n += v;
    });
  }
  private carAlong(c: number): number {
    return c * 2;
  }
}

export const helper = (x: number) => x + 1;

hud.onTap = () => {
  helper(1);
};
window.addEventListener("resize", () => {
  helper(2);
});
const LIMIT = 4;
`;
const lineOf = (text, needle) => text.split("\n").findIndex((l) => l.includes(needle)) + 1;

describe("scopes", () => {
  it("names each line by the function it's in, as a reader would", () => {
    const s = lineScopes("yard.ts", FILE);
    expect(s[lineOf(FILE, "import { a }")]).toBe("<module>");
    expect(s[lineOf(FILE, "private n = 0")]).toBe("Yard");
    expect(s[lineOf(FILE, "this.n = s")]).toBe("Yard");
    expect(s[lineOf(FILE, "work(): void")]).toBe("Yard.work");
    expect(s[lineOf(FILE, "this.n += c")]).toBe("Yard.work");
    expect(s[lineOf(FILE, "this.n += v")]).toBe("Yard.work.forEach()");
    expect(s[lineOf(FILE, "return c * 2")]).toBe("Yard.carAlong");
    expect(s[lineOf(FILE, "export const helper")]).toBe("helper");
    expect(s[lineOf(FILE, "helper(1)")]).toBe("hud.onTap");
    expect(s[lineOf(FILE, "helper(2)")]).toBe('addEventListener(resize)');
    expect(s[lineOf(FILE, "const LIMIT")]).toBe("<module>");
  });
  it("imports that bind names and types are no code; the stripped output's lines are", () => {
    const quiet = quietLines("yard.ts", FILE);
    expect([1, 2, 4, 5, 6].every((l) => quiet.has(l))).toBe(true);
    expect(quiet.has(lineOf(FILE, "this.n += c"))).toBe(false);
    const run = runtimeLines("yard.ts", FILE);
    expect(run.has(lineOf(FILE, "w: number"))).toBe(false);
    expect(run.has(lineOf(FILE, "this.n += c"))).toBe(true);
  });
  it("packs line lists", () => {
    expect(packLines([5, 1, 2, 3, 9])).toBe("1-3,5,9");
    expect([...unpackLines("1-3,5,9")]).toEqual([1, 2, 3, 5, 9]);
  });
});

describe("hunks and line maps", () => {
  it("reads -U0 hunks", () => {
    expect(hunksOf("@@ -10,2 +10,3 @@ x\n-a\n@@ -20 +21,0 @@\n@@ -30,0 +31 @@\n")).toEqual([
      { oldStart: 10, oldCount: 2, newStart: 10, newCount: 3 },
      { oldStart: 20, oldCount: 1, newStart: 21, newCount: 0 },
      { oldStart: 30, oldCount: 0, newStart: 31, newCount: 1 },
    ]);
  });
  it("carries a line of the new copy back to the old one, null where they differ", () => {
    // old 1..40 → new: lines 10–11 replaced by three, line 20 taken out, a line put in after line 30.
    const m = lineMapper(hunksOf("@@ -10,2 +10,3 @@\n@@ -20 +20,0 @@\n@@ -30,0 +31 @@\n"));
    expect([5, 9, 10, 12, 13, 20, 21, 22, 30, 31, 32, 41].map(m)).toEqual([5, 9, null, null, 12, 19, 21, 22, 30, null, 31, 40]);
  });
});

/** The file with `from` replaced by `to` (each a line's text), and the -U0 hunks git would give. */
function edit(text, from, to) {
  const lines = text.split("\n");
  const at = lines.findIndex((l) => l.includes(from));
  const repl = to === null ? [] : to.split("\n");
  const out = [...lines.slice(0, at), ...repl, ...lines.slice(at + 1)].join("\n");
  const hunk = repl.length ? { oldStart: at + 1, oldCount: 1, newStart: at + 1, newCount: repl.length } : { oldStart: at + 1, oldCount: 1, newStart: at, newCount: 0 };
  return { after: out, hunks: [hunk] };
}
function insertAfter(text, after, added) {
  const lines = text.split("\n");
  const at = lines.findIndex((l) => l.includes(after)) + 1;
  const repl = added.split("\n");
  return { after: [...lines.slice(0, at), ...repl, ...lines.slice(at)].join("\n"), hunks: [{ oldStart: at, oldCount: 0, newStart: at + 1, newCount: repl.length }] };
}

describe("touched", () => {
  it("a changed line is that line of the base", () => {
    const { after, hunks } = edit(FILE, "this.n += c;", "        this.n += c * 2;");
    const t = touched("yard.ts", FILE, after, hunks);
    expect([...t.lines]).toEqual([lineOf(FILE, "this.n += c")]);
  });
  it("code put in: the base's code lines either side of it, in the same function", () => {
    const { after, hunks } = insertAfter(FILE, "this.n += c;", "        this.n -= 1;");
    const t = touched("yard.ts", FILE, after, hunks);
    expect([...t.lines].sort((a, b) => a - b)).toEqual([lineOf(FILE, "this.n += c"), lineOf(FILE, "[1].forEach")]);
  });
  it("a comment, an import or a type changed: nothing", () => {
    expect(touched("yard.ts", FILE, ...Object.values(insertAfter(FILE, "this.n += c;", "        // more"))).lines.size).toBe(0);
    expect(touched("yard.ts", FILE, ...Object.values(edit(FILE, "import { a }", 'import { a, b } from "./a";'))).lines.size).toBe(0);
    expect(touched("yard.ts", FILE, ...Object.values(edit(FILE, "w: number", "  w: string;"))).lines.size).toBe(0);
  });
  it("a new function is picked by its callers, not by itself", () => {
    const { after, hunks } = insertAfter(FILE, "export const helper", "export function fresh(): number {\n  return 3;\n}");
    const t = touched("yard.ts", FILE, after, hunks);
    expect(t.lines.size).toBe(0);
    expect([...t.added]).toEqual(["fresh"]);
  });
});

/** A coverage map of hand-made recordings: unit → lines of FILE it ran (its names from them). */
function coverageOf(runs, { blob = blobId(FILE), suites } = {}) {
  const cov = { units: new Map(), byFile: new Map(), recorded: new Map() };
  const scopes = lineScopes("src/yard.ts", FILE);
  for (const [unit, lines] of Object.entries(runs)) {
    const [suite, group = "all"] = unit.split(":");
    addRecord(cov, { suite, group, at: "2026-12-08T00:00:00Z", files: { "src/yard.ts": { blob, lines: packLines(lines), names: [...new Set(lines.map((l) => scopes[l]))] } } });
  }
  for (const s of suites ?? []) if (!cov.recorded.has(s)) cov.recorded.set(s, new Set(["all"]));
  return cov;
}

describe("unitsTouching", () => {
  const work = lineOf(FILE, "this.n += c");
  const along = lineOf(FILE, "return c * 2");
  const runs = { crane: [work, along], "touch:routes": [along], life: [lineOf(FILE, "for (const c")] };
  const noDiff = () => [];

  it("the units whose recording ran the changed line", () => {
    const { after, hunks } = edit(FILE, "this.n += c;", "        this.n += c * 2;");
    expect([...unitsTouching(coverageOf(runs), "src/yard.ts", FILE, after, hunks, noDiff).units]).toEqual(["crane"]);
    const b = edit(FILE, "return c * 2", "    return c * 3;");
    expect([...unitsTouching(coverageOf(runs), "src/yard.ts", FILE, b.after, b.hunks, noDiff).units].sort()).toEqual(["crane", "touch:routes"]);
  });
  it("a recording of another copy: its lines carried through git's diff of the two", () => {
    // The recording's copy had one more line at the top: each of its lines is one further down.
    const shifted = Object.fromEntries(Object.entries(runs).map(([u, ls]) => [u, ls.map((l) => l + 1)]));
    const cov = coverageOf(shifted, { blob: "older" });
    const { after, hunks } = edit(FILE, "this.n += c;", "        this.n += c * 2;");
    const blobHunks = (a, b) => (a === "older" && b === blobId(FILE) ? [{ oldStart: 1, oldCount: 1, newStart: 0, newCount: 0 }] : null);
    expect([...unitsTouching(cov, "src/yard.ts", FILE, after, hunks, blobHunks).units]).toEqual(["crane"]);
  });
  it("where the copies differ (or git hasn't got it): the units that ran the function at all", () => {
    const cov = coverageOf(runs, { blob: "gone" });
    const { after, hunks } = edit(FILE, "this.n += c;", "        this.n += c * 2;");
    // (life ran Yard.work's loop, not that line: by name it counts.)
    expect([...unitsTouching(cov, "src/yard.ts", FILE, after, hunks, () => null).units].sort()).toEqual(["crane", "life"]);
  });
});

describe("targetsOf", () => {
  it("a line most suites ran, nothing known of who tests it closest: the smoke set and the quickest that ran it", () => {
    const line = lineOf(FILE, "this.n += c");
    const units = ["a", "b", "c", "d", "e"];
    const cov = coverageOf(Object.fromEntries(units.map((u) => [u, [line]])), { suites: ["f", "g"] });
    const hits = { perLine: [{ line, units: new Set(units) }], byScope: [] };
    const minutes = { a: 9, b: 1, c: 5, d: 2, e: 7 };
    const { targets, common } = targetsOf(cov, hits, { smoke: ["touch:map-taps"], minutesOf: (u) => minutes[u] });
    expect(common).toEqual([line]);
    expect([...targets].sort()).toEqual(["b", "c", "d", "touch:map-taps"]);
  });
  it("a line most suites ran: the smoke set and those that ran most of the code around it, rarer lines counting most", () => {
    const line = lineOf(FILE, "this.n += c");
    const units = ["a", "b", "c", "d", "e"];
    const cov = coverageOf(Object.fromEntries(units.map((u) => [u, [line]])), { suites: ["f", "g"] });
    const depth = new Map([["a", 3], ["e", 2.5], ["c", 0.5]]);
    const minutes = { a: 9, b: 1, c: 5, d: 2, e: 7 };
    const { targets } = targetsOf(cov, { perLine: [{ line, units: new Set(units), depth }], byScope: [] }, { smoke: ["s"], minutesOf: (u) => minutes[u] });
    expect([...targets].sort()).toEqual(["a", "c", "e", "s"]);
  });
  it("depth: the units that ran the lines near a changed one, in its function, a line run by fewer counting more", () => {
    // crane ran the loop and the line; life the loop only: both near, crane deeper.
    const cov = coverageOf({ crane: [lineOf(FILE, "for (const c"), lineOf(FILE, "this.n += c")], life: [lineOf(FILE, "for (const c")] });
    const { after, hunks } = edit(FILE, "this.n += c;", "        this.n += c * 2;");
    const [hit] = unitsTouching(cov, "src/yard.ts", FILE, after, hunks, () => null).perLine;
    expect(hit.depth.get("crane")).toBeGreaterThan(hit.depth.get("life") ?? 0);
  });
  it("a line a few ran: those", () => {
    const line = lineOf(FILE, "this.n += c");
    const cov = coverageOf({ a: [line], b: [] }, { suites: ["c", "d", "e"] });
    const { targets, common } = targetsOf(cov, { perLine: [{ line, units: new Set(["a"]) }], byScope: [] }, { smoke: ["s"], minutesOf: () => 1 });
    expect([...targets]).toEqual(["a"]);
    expect(common).toEqual([]);
  });
});

describe("affected, with a coverage map", () => {
  const readers = (after) => ({ before: (p) => (p === "src/yard.ts" ? FILE : null), after: (p) => (p === "src/yard.ts" ? after : null), hunks: () => hunksOf(`@@ -${lineOf(FILE, "this.n += c")} +${lineOf(FILE, "this.n += c")} @@\n`) });
  const smoke = Object.fromEntries(SMOKE.map((t) => t.split(":")).map(([s, g]) => [s, g.split(",").sort()]));
  const asObj = (want) => Object.fromEntries([...want].map(([s, g]) => [s, g === "all" ? "all" : [...g].sort()]));

  it("a recorded file: the units that ran the line, and the smoke set", () => {
    const cov = coverageOf({ crane: [lineOf(FILE, "this.n += c")], "touch:routes": [lineOf(FILE, "return c * 2")] });
    const { after } = edit(FILE, "this.n += c;", "        this.n += c * 2;");
    const { want, light } = affected(["src/yard.ts"], null, readers(after), { coverage: cov, blobHunks: () => [] });
    expect(asObj(want)).toEqual({ ...smoke, crane: "all" });
    expect(light).toMatchObject([{ path: "src/yard.ts", kind: "coverage", lines: 1, units: ["crane"] }]);
  });
  it("rules still pick, for a suite no recording has", () => {
    // (src/economy/** maps to crane and depot-tracks, among others: crane is recorded, depot-tracks isn't.)
    const cov = coverageOf({ crane: [] });
    const path = "src/economy/yard.ts";
    for (const r of cov.byFile.values()) for (const x of r) x.unit = "crane";
    cov.byFile.set(path, cov.byFile.get("src/yard.ts"));
    const { after } = edit(FILE, "this.n += c;", "        this.n += c * 2;");
    const rd = { before: () => FILE, after: () => after, hunks: readers(after).hunks };
    const { want } = affected([path], null, rd, { coverage: cov, blobHunks: () => [] });
    expect(want.get("depot-tracks")).toBe("all");
    expect(want.has("crane")).toBe(false);
  });
  it("a recording of a run that failed: what it ran picks it, and rules pick it too", () => {
    const cov = { units: new Map(), byFile: new Map(), recorded: new Map() };
    const scopes = lineScopes("src/yard.ts", FILE);
    const line = lineOf(FILE, "this.n += c");
    addRecord(cov, { suite: "depot-tracks", group: "all", at: "2026-12-08T00:00:00Z", passed: false, files: { "src/economy/yard.ts": { blob: blobId(FILE), lines: packLines([line]), names: [scopes[line]] } } });
    expect(cov.recorded.has("depot-tracks")).toBe(false);
    const { after } = edit(FILE, "this.n += c;", "        this.n += c * 2;");
    const rd = { before: () => FILE, after: () => after, hunks: readers(after).hunks };
    const { want, light } = affected(["src/economy/yard.ts"], null, rd, { coverage: cov, blobHunks: () => [] });
    expect(want.get("depot-tracks")).toBe("all");
    expect(light[0].ruled).toContain("depot-tracks");
  });
  it("a file no recording ran: rules, as before", () => {
    const cov = coverageOf({ crane: [1] });
    const { want } = affected(["src/sim/new-thing.ts"], null, { before: () => null, after: () => "export const x = 1;\n", hunks: () => [] }, { coverage: cov, blobHunks: () => [] });
    expect(want.has("signals")).toBe(true);
  });
});
