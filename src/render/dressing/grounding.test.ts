import { MeshBasicMaterial } from "three";
import { describe, expect, it } from "vitest";
import { gridWithPlots, SURF_RIVER } from "../../landscape";
import { buildHillGrounding } from "./grounding";

describe("hill-base contact grounding", () => {
  it("returns null for flat plots without hills", () => {
    const g = gridWithPlots(0, 0, 1, 1);
    const mat = new MeshBasicMaterial({ vertexColors: true, transparent: true });
    expect(buildHillGrounding(g, [0], mat)).toBeNull();
  });

  it("builds upward-facing RGBA contact ribbons around hill bases and rounded river corners", () => {
    const g = gridWithPlots(0, 0, 1, 1);
    // 2×2 hill beside a river so one corner is rounded and interior edges are skipped.
    g.height[g.index(10, 10)] = 1;
    g.height[g.index(11, 10)] = 1;
    g.height[g.index(10, 11)] = 1;
    g.height[g.index(11, 11)] = 2;
    g.surface[g.index(9, 10)] = SURF_RIVER;
    g.surface[g.index(9, 9)] = SURF_RIVER;

    const mat = new MeshBasicMaterial({ vertexColors: true, transparent: true });
    const mesh = buildHillGrounding(g, [0], mat);
    expect(mesh).not.toBeNull();
    const pos = mesh!.geometry.getAttribute("position");
    const col = mesh!.geometry.getAttribute("color");
    expect(pos.count).toBeGreaterThan(0);
    expect(col.itemSize).toBe(4);

    // Every triangle must face upward (+y) and have alpha in [0, 1].
    for (let i = 0; i < pos.count; i += 3) {
      const ax = pos.getX(i), az = pos.getZ(i);
      const bx = pos.getX(i + 1), bz = pos.getZ(i + 1);
      const cx = pos.getX(i + 2), cz = pos.getZ(i + 2);
      const crossY = (bz - az) * (cx - ax) - (bx - ax) * (cz - az);
      expect(crossY).toBeGreaterThan(0);
    }
    for (let i = 0; i < col.count; i++) {
      expect(col.getW(i)).toBeGreaterThanOrEqual(0);
      expect(col.getW(i)).toBeLessThanOrEqual(1);
    }
  });
});
