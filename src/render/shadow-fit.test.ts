import { describe, expect, it } from "vitest";
import { shouldRefit } from "./shadow-fit";

describe("shouldRefit", () => {
  const fit = { x: 0, z: 0, radius: 1000 };
  it("ignores small moves", () => expect(shouldRefit(fit, 30, 0, 1020)).toBe(false));
  it("refits after a pan of a tenth of the radius", () => expect(shouldRefit(fit, 120, 0, 1000)).toBe(true));
  it("refits after a zoom of 10%", () => expect(shouldRefit(fit, 0, 0, 1120)).toBe(true));
});

import { PerspectiveCamera, Vector3 } from "three";
import { shadowRadiusForView } from "./shadow-fit";

describe("shadowRadiusForView", () => {
  const view = (distance: number, polar: number, aspect = 16 / 9) => {
    const cam = new PerspectiveCamera(30, aspect, 5, 40000);
    const target = new Vector3(0, 0, 0);
    cam.position.set(0, Math.cos(polar) * distance, Math.sin(polar) * distance);
    cam.lookAt(target);
    cam.updateMatrixWorld();
    return shadowRadiusForView(cam, target);
  };

  it("covers the whole visible ground in a low, close follow view", () => {
    // Follow view: distance 420 at polar 1.08 sees ground ~640 mm from the target.
    expect(view(420, 1.08)).toBeGreaterThanOrEqual(640);
  });

  it("stays tight looking straight down up close", () => {
    expect(view(400, 0.1)).toBeLessThan(700);
  });

  it("covers the whole mat when the view reaches the horizon", () => {
    expect(view(600, 1.42)).toBe(3200);
  });

  it("covers the whole bigger mat from the farthest view", () => {
    expect(view(14000, 0.6)).toBeGreaterThanOrEqual(Math.hypot(2240, 1664));
  });
});

import { OrthographicCamera } from "three";
import { fitGrid, followGrid, gridCentre, gridEye, lightAxes, SUN_DISTANCE, texelOf } from "./shadow-fit";

describe("the shadow camera's grid", () => {
  const sun = { x: 0.48, y: 0.82, z: 0.32 };
  const axes = lightAxes(sun);
  /** Where a world point lands in the shadow camera's frame (as three's lookAt would place that camera). */
  const inLight = (g: ReturnType<typeof fitGrid>, p: Vector3) => {
    const cam = new OrthographicCamera(-g.radius, g.radius, g.radius, -g.radius, 100, 2 * SUN_DISTANCE);
    cam.position.copy(gridEye(g, axes));
    cam.lookAt(cam.position.clone().addScaledVector(axes.z, -SUN_DISTANCE));
    cam.updateMatrixWorld();
    return p.clone().applyMatrix4(cam.matrixWorldInverse);
  };

  it("has the axes three's lookAt gives a camera looking back along the light", () => {
    const g = fitGrid(1234, -567, 1500, 2048, axes);
    const p = new Vector3(1300, 40, -500);
    const q = inLight(g, p);
    const e = gridEye(g, axes);
    expect(q.x).toBeCloseTo(p.clone().sub(e).dot(axes.x), 6);
    expect(q.y).toBeCloseTo(p.clone().sub(e).dot(axes.y), 6);
    expect(q.z).toBeCloseTo(p.clone().sub(e).dot(axes.z), 6);
  });

  it("is fitted over the point asked, within a texel, the ground at its distance", () => {
    const g = fitGrid(1234, -567, 1500, 2048, axes);
    const c = gridCentre(g, axes);
    expect(Math.hypot(c.x - 1234, c.z + 567)).toBeLessThan(texelOf(g) * 2);
    expect(c.along).toBeCloseTo(SUN_DISTANCE, 0);
  });

  it("stays put for small pans, and shifts by whole texels keeping every depth for bigger ones", () => {
    const g = fitGrid(0, 0, 1500, 2048, axes);
    expect(followGrid(g, 100, 0, 1500, axes)).toBe("kept");
    const before = { ...g };
    const p = new Vector3(300, 25, 200);
    const q0 = inLight(before, p);
    expect(followGrid(g, 400, 300, 1500, axes)).toBe("shifted");
    expect(g.depth).toBe(before.depth);
    expect(Number.isInteger(g.ka - before.ka) && Number.isInteger(g.kb - before.kb)).toBe(true);
    const q1 = inLight(g, p);
    // The same depth; across the light, moved by exactly the texels the camera moved.
    expect(q1.z).toBeCloseTo(q0.z, 6);
    expect((q0.x - q1.x) / texelOf(g)).toBeCloseTo(g.ka - before.ka, 6);
    expect((q0.y - q1.y) / texelOf(g)).toBeCloseTo(g.kb - before.kb, 6);
    // And it's over the view again.
    const c = gridCentre(g, axes);
    expect(Math.hypot(c.x - 400, c.z - 300)).toBeLessThan(texelOf(g) * 2 + Math.abs(c.along - SUN_DISTANCE) * 2);
  });

  it("is fitted afresh on a zoom of a tenth, or a pan that slides the ground too far along the light", () => {
    const g = fitGrid(0, 0, 1500, 2048, axes);
    expect(followGrid(g, 0, 0, 1700, axes)).toBe("refit");
    const h = fitGrid(0, 0, 1500, 2048, axes);
    expect(followGrid(h, 8000, 6000, 1500, axes)).toBe("refit");
  });

  it("keeps the ground in the shadow camera's depth range over every shift it allows", () => {
    const g = fitGrid(0, 0, 1500, 2048, axes);
    for (let i = 1; i <= 40; i++) {
      const kind = followGrid(g, i * 160, i * 110, 1500, axes);
      if (kind === "refit") break;
      const along = gridCentre(g, axes).along;
      expect(along).toBeGreaterThan(100 + 1000);
      expect(along).toBeLessThan(2 * SUN_DISTANCE - 1000);
    }
  });
});
