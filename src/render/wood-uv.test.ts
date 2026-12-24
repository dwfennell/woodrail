import { readFileSync } from "node:fs";
import { BoxGeometry } from "three";
import { describe, expect, it } from "vitest";
import { ROOF_PAINTS } from "../props/rows";
import { STATION_THEMES } from "../game/touches";
import { INDUSTRY_MODELS } from "./depot-models";
import { kidPaints } from "./touches-view";
import { woodUv } from "./wood-uv";
import { isRoofPaint } from "./woodblock";

describe("wood grain on a block", () => {
  it("is laid in mm: a face's uv spans its own size, not 0 to 1", () => {
    const uv = woodUv(new BoxGeometry(196, 14, 38)).getAttribute("uv");
    const u = Array.from({ length: uv.count }, (_, i) => uv.getX(i));
    const v = Array.from({ length: uv.count }, (_, i) => uv.getY(i));
    expect(Math.max(...u) - Math.min(...u)).toBeCloseTo(196);
    expect(Math.max(...v) - Math.min(...v)).toBeCloseTo(38);
  });
});

describe("roofs' own paints", () => {
  it("are what stations and industries roof in, and nothing else of a station's is", () => {
    for (const t of STATION_THEMES) {
      expect(isRoofPaint(t.roof), t.roof).toBe(true);
      for (const c of [t.canopy, ...t.bunting]) expect(isRoofPaint(c), c).toBe(false);
    }
    for (const m of Object.values(INDUSTRY_MODELS)) for (const [slot, c] of Object.entries(m.slots)) expect(isRoofPaint(c), `${m.part} ${slot}`).toBe(slot === "roof");
    expect(Object.values(ROOF_PAINTS).every((c) => c === c.toLowerCase())).toBe(true);
  });
  it("are the ones the Blender kit gives its gable roofs", () => {
    const kit = readFileSync(new URL("../../tools/blender/kit.py", import.meta.url), "utf8");
    const map = kit.slice(kit.indexOf("ROOF_PAINT = {"), kit.indexOf("}", kit.indexOf("ROOF_PAINT = {")));
    const twins = [...map.matchAll(/: "(#[0-9a-f]{6})"/g)].map((m) => m[1]);
    expect(twins.length).toBeGreaterThan(0);
    // (`shed` is the engine shed's own slate, built in the game.)
    expect(twins.sort()).toEqual(Object.entries(ROOF_PAINTS).filter(([k]) => k !== "shed").map(([, c]) => c).sort());
  });
});

describe("the child on the platform", () => {
  it("has a coat and hat whatever the town's hash, over 2^31 too", () => {
    for (const v of [0, 5, 2 ** 31, 2 ** 32 - 1, 3_000_000_017]) expect(Object.values(kidPaints(v)).every((c) => /^#[0-9a-f]{6}$/.test(c)), String(v)).toBe(true);
  });
});
