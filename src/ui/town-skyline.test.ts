import { describe, expect, it } from "vitest";
import { blocksAt, skylineSvg } from "./town-skyline";

const outlines = (svg: string) => svg.match(/stroke-dasharray/g)?.length ?? 0;

describe("a town's skyline on its card", () => {
  it("gains blocks with each level, keeping room for what's next", () => {
    expect([0, 1, 2, 3, 4, 9].map(blocksAt)).toEqual([2, 4, 6, 8, 10, 10]);
    for (const level of [0, 3, 4, 9]) expect(outlines(skylineSvg(3, level))).toBe(2);
  });

  it("is the same each time it's drawn, and differs from town to town", () => {
    expect(skylineSvg(3, 4)).toBe(skylineSvg(3, 4));
    expect(skylineSvg(3, 4)).not.toBe(skylineSvg(4, 4));
  });

  it("draws no NaN and stays inside its box at any level", () => {
    for (let town = 0; town < 40; town++)
      for (let level = 0; level < 9; level++) {
        const svg = skylineSvg(town, level);
        expect(svg).not.toContain("NaN");
        // (Every wall and roof top is a y, none above the box.)
        for (const m of svg.matchAll(/ y="(-?[\d.]+)"/g)) expect(Number(m[1])).toBeGreaterThanOrEqual(0);
      }
  });
});
