import { MeshBasicMaterial, Raycaster, Vector3, type Mesh } from "three";
import { describe, expect, it } from "vitest";
import { CELL, generateLandscape, gridWithPlots, SURF_RIVER, SURF_ROAD, SURF_SAND, SURF_SEA, type LandscapeGrid } from "../../landscape";
import { buildFeltTiles, buildMeadowPatchTiles, clipLoop, freeRetired, type FeltTiles, type MeadowPatchTiles } from "./felt";

/** A river wandering diagonally across the tile edge at x = 0. */
function riverGrid(): LandscapeGrid {
  const g = gridWithPlots(-1, -1, 2, 2);
  for (let c = -25; c <= 25; c++) {
    const r = 11 + Math.round(c * 0.2 + Math.sin(c / 3) * 2);
    for (const dr of [0, 1]) g.surface[g.index(c, r + dr)] = SURF_RIVER;
  }
  return g;
}

/** The z of the felt's top outline where it meets the plane x = `x` (from one tile's mesh). */
function edgeZs(mesh: Mesh, x: number): number[] {
  const pos = mesh.geometry.getAttribute("position");
  let top = -Infinity;
  for (let i = 0; i < pos.count; i++) top = Math.max(top, pos.getY(i));
  const zs = new Set<number>();
  for (let i = 0; i < pos.count; i++) if (Math.abs(pos.getX(i) - x) < 1e-6 && Math.abs(pos.getY(i) - top) < 1e-6) zs.add(Math.round(pos.getZ(i) * 100) / 100);
  return [...zs].sort((a, b) => a - b);
}

describe("felt in tiles", () => {
  it("has no walls where a tile is cut from its neighbour (they showed as dots of light through the join), but a shore along that line keeps its own", () => {
    /** Triangles standing along x = 0, 10 squares and more from the grid's edges. */
    const walls = (g: LandscapeGrid) => {
      let n = 0;
      for (const mesh of buildFeltTiles([g], [SURF_RIVER], new MeshBasicMaterial(), () => 1.6, new Map()).children as Mesh[]) {
        const [p, idx] = [mesh.geometry.getAttribute("position"), mesh.geometry.index];
        for (let k = 0; k < (idx ? idx.count : p.count); k += 3) {
          const at = [0, 1, 2].map((q) => (idx ? idx.getX(k + q) : k + q));
          if (at.every((v) => Math.abs(p.getX(v)) < 0.65) && Math.abs(p.getZ(at[0])) < 12 * CELL) n++;
        }
      }
      return n;
    };
    const water = (from: number) => {
      const g = gridWithPlots(-1, -1, 2, 2);
      g.forEachCell((i, col) => {
        if (col >= from) g.surface[i] = SURF_RIVER;
      });
      return g;
    };
    expect(walls(water(-20))).toBe(0);
    expect(walls(water(0))).toBeGreaterThan(0);
  });

  it("draws a tile only where there's felt, and meets its neighbour exactly across their edge", () => {
    const cache: FeltTiles = new Map();
    const group = buildFeltTiles([riverGrid()], [SURF_RIVER], new MeshBasicMaterial(), () => 1.6, cache);
    expect(group.children).toHaveLength(2);
    const [a, b] = group.children as Mesh[];
    const left = edgeZs(a, 0);
    const right = edgeZs(b, 0);
    expect(left.length).toBeGreaterThanOrEqual(2);
    expect(left).toEqual(right);
  });

  it("the river backing extends across a dry tile boundary without an interior seam", () => {
    const grid = gridWithPlots(-1, 0, 2, 1);
    for (let row = 3; row < 12; row++) grid.surface[grid.index(-1, row)] = SURF_RIVER;
    const backing = buildFeltTiles([grid], [[SURF_SAND, SURF_RIVER]], new MeshBasicMaterial(), () => 0.8, new Map());
    const [left, right] = backing.children as Mesh[];
    expect(right).toBeDefined();
    expect(edgeZs(left, 0)).toEqual(edgeZs(right, 0));
    // Measure along the straight bank, away from the rounded ends.
    const hits = (x: number) => new Raycaster(new Vector3(x, 10, 7.5 * CELL), new Vector3(0, -1, 0)).intersectObject(right).length;
    expect(hits(2)).toBeGreaterThan(0);
    expect(hits(5)).toBe(0);
  });

  it("extrudes a tile again only when its squares change", () => {
    const cache: FeltTiles = new Map();
    const g = riverGrid();
    buildFeltTiles([g], [SURF_RIVER], new MeshBasicMaterial(), () => 1.6, cache);
    const before = new Map([...cache].map(([k, t]) => [k, t.geometry]));
    // A pond far into the left tile (beyond the right tile's margin).
    g.surface[g.index(-28, -18)] = SURF_RIVER;
    buildFeltTiles([g], [SURF_RIVER], new MeshBasicMaterial(), () => 1.6, cache);
    const changed = [...cache].filter(([k, t]) => before.get(k) !== t.geometry).map(([k]) => k);
    expect(changed).toHaveLength(1);
    expect(CELL).toBe(72);
  });

  it("frees a tile's old geometry only once the felt drawn from it is gone (freeRetired), not under it", () => {
    const cache: FeltTiles = new Map();
    const g = riverGrid();
    const shown = buildFeltTiles([g], [SURF_RIVER], new MeshBasicMaterial(), () => 1.6, cache);
    let freed = 0;
    for (const m of shown.children as Mesh[]) m.geometry.addEventListener("dispose", () => freed++);
    // Built again (a warm-up, or ahead of its swap): one tile made again, the shown felt still drawing the old one.
    // (The river narrowed in the left tile, well inside it.)
    const r = 11 + Math.round(-10 * 0.2 + Math.sin(-10 / 3) * 2);
    g.surface[g.index(-10, r)] = 0;
    buildFeltTiles([g], [SURF_RIVER], new MeshBasicMaterial(), () => 1.6, cache);
    expect(freed).toBe(0);
    // The shown felt swapped out: what it drew that the cache let go is freed now.
    freeRetired(cache);
    expect(freed).toBe(1);
  });

  it("has no zero-length normals (they light as NaN: dark or bright specks far out)", () => {
    let zero = 0;
    let verts = 0;
    for (const seed of [1, 7, 42, 600189]) {
      const grid = generateLandscape(seed, { coast: true }).grid;
      for (const surfaces of [[[SURF_RIVER, SURF_SEA]], [[SURF_SAND, SURF_SEA, SURF_RIVER]], [SURF_ROAD]] as const) {
        const group = buildFeltTiles([grid], surfaces, new MeshBasicMaterial(), () => 1.6, new Map());
        for (const m of group.children as Mesh[]) {
          const n = m.geometry.getAttribute("normal");
          verts += n.count;
          for (let i = 0; i < n.count; i++) if (Math.hypot(n.getX(i), n.getY(i), n.getZ(i)) < 1e-6) zero++;
        }
      }
    }
    expect(verts).toBeGreaterThan(0);
    expect(zero).toBe(0);
  });

  it("clips an outline to a rectangle", () => {
    const square = [{ x: -2, z: -2 }, { x: 2, z: -2 }, { x: 2, z: 2 }, { x: -2, z: 2 }];
    const out = clipLoop(square, 0, 0, 5, 5);
    expect(out.map((p) => [p.x, p.z]).sort()).toEqual([[0, 0], [0, 2], [2, 0], [2, 2]].sort());
  });

  it("builds cached stitched meadow felt patches with valid normals", () => {
    const g = generateLandscape(7, { coast: false }).grid;
    const mat = new MeshBasicMaterial();
    const mats = { meadowFelt: mat, stitch: mat } as unknown as Parameters<typeof buildMeadowPatchTiles>[2];
    const cache: MeadowPatchTiles = new Map();
    const group = buildMeadowPatchTiles([g], 7, mats, cache);
    expect(group.children.length).toBeGreaterThan(0);
    for (const m of group.children as Mesh[]) {
      const n = m.geometry.getAttribute("normal");
      for (let i = 0; i < n.count; i++) expect(Math.hypot(n.getX(i), n.getY(i), n.getZ(i))).toBeGreaterThan(1e-6);
    }
    const before = new Map([...cache].map(([k, t]) => [k, t.felt]));
    buildMeadowPatchTiles([g], 7, mats, cache);
    for (const [k, t] of cache) expect(t.felt).toBe(before.get(k));
  });
});
