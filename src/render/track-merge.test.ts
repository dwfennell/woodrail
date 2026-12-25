import { describe, expect, it } from "vitest";
import { BoxGeometry, Color, Matrix4, Vector3 } from "three";
import { mergedMesh, mergeInstances } from "./track-merge";
import { MeshBasicMaterial } from "three";

describe("mergeInstances", () => {
  const box = () => {
    const g = new BoxGeometry(2, 4, 6);
    g.clearGroups();
    // Two material groups, as a far piece has (the wood, the grooves).
    g.addGroup(0, 24, 0);
    g.addGroup(24, 12, 1);
    return g;
  };
  const at = (x: number, heading: number) => new Matrix4().makeRotationY(heading).setPosition(x, 1, 0);

  it("bakes every instance into world space, grouped by material, coloured per instance", () => {
    const g = box();
    const merged = mergeInstances([{ geometry: g, matrices: [at(0, 0), at(100, Math.PI / 2)], colours: [new Color(1, 0.5, 0.25), new Color(0, 1, 0)] }], true);
    const n = g.attributes.position.count;
    expect(merged.attributes.position.count).toBe(n * 2);
    // Groups: the wood of both instances, then the grooves of both.
    expect(merged.groups).toEqual([
      { start: 0, count: 48, materialIndex: 0 },
      { start: 48, count: 24, materialIndex: 1 },
    ]);
    // Each vertex where the instanced mesh draws it, its normal turned with it.
    for (let i = 0; i < n; i++) {
      const p = new Vector3().fromBufferAttribute(g.attributes.position, i).applyMatrix4(at(100, Math.PI / 2));
      const q = new Vector3().fromBufferAttribute(merged.attributes.position, n + i);
      expect(q.distanceTo(p)).toBeLessThan(1e-4);
      const nn = new Vector3().fromBufferAttribute(g.attributes.normal, i).applyAxisAngle(new Vector3(0, 1, 0), Math.PI / 2);
      expect(new Vector3().fromBufferAttribute(merged.attributes.normal, n + i).distanceTo(nn)).toBeLessThan(1e-5);
      expect(merged.attributes.uv.getX(n + i)).toBe(g.attributes.uv.getX(i));
    }
    const c = merged.attributes.instanceColor;
    expect([c.getX(0), c.getY(0), c.getZ(0)].map((x) => Math.round(x * 100) / 100)).toEqual([1, 0.5, 0.25]);
    expect([c.getX(n), c.getY(n), c.getZ(n)]).toEqual([0, 1, 0]);
    // The index of each group points at its own instance's vertices: the second instance's grooves at the second.
    const idx = merged.index!;
    for (let j = 48 + 12; j < 72; j++) expect(idx.getX(j)).toBeGreaterThanOrEqual(n);
  });

  it("casters: positions and normals only, one group", () => {
    const merged = mergeInstances([{ geometry: box(), matrices: [at(0, 0)] }, { geometry: new BoxGeometry(1, 1, 1).toNonIndexed(), matrices: [at(5, 0), at(9, 0)] }], false);
    expect(Object.keys(merged.attributes)).toEqual(["position", "normal"]);
    expect(merged.groups).toEqual([]);
    expect(merged.index!.count).toBe(36 + 36 * 2);
  });

  it("draws as an instanced mesh of one, its colour per vertex", () => {
    const merged = mergeInstances([{ geometry: box(), matrices: [at(0, 0)], colours: [new Color(1, 1, 1)] }], true);
    const mesh = mergedMesh(merged, new MeshBasicMaterial());
    expect(mesh.count).toBe(1);
    expect(mesh.instanceColor).toBe(merged.attributes.instanceColor);
    // Not picked: the meshes it stands for are.
    const hits: unknown[] = [];
    mesh.raycast({} as never, hits as never);
    expect(hits).toEqual([]);
  });
});
