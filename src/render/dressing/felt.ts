import { BufferAttribute, BufferGeometry, ExtrudeGeometry, Group, Mesh, Path, PlaneGeometry, Shape, ShapeGeometry, Vector2, type Material } from "three";
import { compact } from "../compact";
import { useFarDetail } from "../far-detail";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import {
  CELL,
  FEAT_NONE,
  FEAT_TREE,
  hashInts,
  PLOT_COLS,
  PLOT_DEPTH,
  PLOT_ROWS,
  PLOT_WIDTH,
  plotKey,
  SURF_GRASS,
  SURF_SAND,
  type LandscapeGrid,
  type PlotCoord,
  type Rect,
} from "../../landscape";
import { insideLoops, loopArea, smoothLoop, traceRegions, type Loop, type LoopPoint } from "../../landscape/outline";
import { setCullRects, TILE_DEPTH, TILE_WIDTH, tileAt } from "./tiles";
import { FELT_TILE, type Materials } from "../materials";

/** The felt ground runs this far (mm) past the mat on every side: well into the total haze. */
const GROUND_REACH = 4000;
const HEM_INSET = 14;
const HEM_WIDTH = 9;
const STITCH_LENGTH = 9;

/**
 * The felt ground: one sheet running from the land out under the scenery into the haze, with a darker bound hem and a
 * running stitch marking the edge of the land that can be built on (the owned plots, `plots`).
 */
export function buildFeltGround(mats: Materials, land: Rect, plots: readonly PlotCoord[], holes: readonly { x: number; z: number }[][] = []): Group {
  const group = new Group();
  const w = land.x1 - land.x0 + 2 * GROUND_REACH;
  const d = land.z1 - land.z0 + 2 * GROUND_REACH;
  let sheet: BufferGeometry;
  if (holes.length === 0) {
    sheet = new PlaneGeometry(w, d);
    sheet.rotateX(-Math.PI / 2);
    sheet.translate((land.x0 + land.x1) / 2, 0, (land.z0 + land.z1) / 2);
    // Felt tiles in mm, like the river and road ribbons.
    const uv = sheet.getAttribute("uv");
    for (let i = 0; i < uv.count; i++) uv.setXY(i, (uv.getX(i) * w) / FELT_TILE, (uv.getY(i) * d) / FELT_TILE);
  } else {
    // With the underpasses' trenches cut out (shape x/y is world x/−z, laid flat).
    const x0 = land.x0 - GROUND_REACH;
    const z0 = land.z0 - GROUND_REACH;
    const shape = new Shape([new Vector2(x0, -z0), new Vector2(x0 + w, -z0), new Vector2(x0 + w, -(z0 + d)), new Vector2(x0, -(z0 + d))]);
    for (const h of holes) shape.holes.push(new Path(h.map((q) => new Vector2(q.x, -q.z))));
    sheet = new ShapeGeometry(shape);
    sheet.rotateX(-Math.PI / 2);
    const pos = sheet.getAttribute("position");
    const uv = sheet.getAttribute("uv");
    for (let i = 0; i < uv.count; i++) uv.setXY(i, (pos.getX(i) - x0) / FELT_TILE, (z0 + d - pos.getZ(i)) / FELT_TILE);
  }
  const ground = new Mesh(sheet, mats.felt);
  ground.receiveShadow = true;
  group.add(ground);

  // Hem: a strip just inside each edge of the land's outline, a hair above the surface, each with a stitch line down
  // its middle. Strips along x run on over the corners, those along z stop short, so each corner is covered once.
  const hem: BufferGeometry[] = [];
  const stitches: BufferGeometry[] = [];
  const strip = (cx: number, cz: number, length: number, alongX: boolean) => {
    const h = new PlaneGeometry(length, HEM_WIDTH);
    const s = new PlaneGeometry(length, 4);
    const uv = s.getAttribute("uv");
    for (let i = 0; i < uv.count; i++) uv.setX(i, uv.getX(i) * (length / STITCH_LENGTH));
    for (const [g, y] of [[h, 0.25], [s, 0.4]] as const) {
      g.rotateX(-Math.PI / 2);
      if (!alongX) g.rotateY(Math.PI / 2);
      g.translate(cx, y, cz);
    }
    hem.push(h);
    stitches.push(s);
  };
  for (const loop of hemOutline(plots, HEM_INSET)) {
    for (let i = 0; i < loop.length; i++) {
      const a = loop[i];
      const b = loop[(i + 1) % loop.length];
      const alongX = Math.abs(b.x - a.x) > Math.abs(b.z - a.z);
      const length = Math.abs(b.x - a.x) + Math.abs(b.z - a.z) + (alongX ? HEM_WIDTH : -HEM_WIDTH);
      if (length > 0) strip((a.x + b.x) / 2, (a.z + b.z) / 2, length, alongX);
    }
  }
  if (hem.length > 0) {
    const hemMesh = new Mesh(mergeGeometries(hem), mats.hemFelt);
    hemMesh.receiveShadow = true;
    const stitchMesh = new Mesh(mergeGeometries(stitches), mats.stitch);
    stitchMesh.receiveShadow = true;
    group.add(hemMesh, stitchMesh);
  }
  for (const g of [...hem, ...stitches]) g.dispose();
  return group;
}

/**
 * The outline of a set of plots (world mm), each corner moved `inset` in from the edge: one loop per outline (and
 * per hole), with only its corners.
 */
export function hemOutline(plots: readonly PlotCoord[], inset: number): { x: number; z: number }[][] {
  if (plots.length === 0) return [];
  const px0 = Math.min(...plots.map((p) => p.px));
  const pz0 = Math.min(...plots.map((p) => p.pz));
  const pw = Math.max(...plots.map((p) => p.px)) - px0 + 1;
  const ph = Math.max(...plots.map((p) => p.pz)) - pz0 + 1;
  const have = new Set(plots.map((p) => `${p.px - px0},${p.pz - pz0}`));
  const loops = traceRegions((c, r) => have.has(`${c},${r}`), pw, ph);
  return loops.map((loop) => {
    // Corners only: drop points along a straight run.
    const pts = loop.filter((p, i) => {
      const a = loop[(i + loop.length - 1) % loop.length];
      const b = loop[(i + 1) % loop.length];
      return (p.x - a.x) * (b.z - p.z) - (p.z - a.z) * (b.x - p.x) !== 0;
    });
    // Each edge moves in along its inward normal (the region is on the right of the walk): a corner moves by both.
    return pts.map((p, i) => {
      const a = pts[(i + pts.length - 1) % pts.length];
      const b = pts[(i + 1) % pts.length];
      const n1 = inward(a, p);
      const n2 = inward(p, b);
      return { x: (px0 + p.x) * PLOT_WIDTH + (n1.x + n2.x) * inset, z: (pz0 + p.z) * PLOT_DEPTH + (n1.z + n2.z) * inset };
    });
  });
}

function inward(a: { x: number; z: number }, b: { x: number; z: number }): { x: number; z: number } {
  const len = Math.hypot(b.x - a.x, b.z - a.z) || 1;
  return { x: -(b.z - a.z) / len, z: (b.x - a.x) / len };
}

/** One region of felt: its outline and holes (in squares) extruded `thickness` tall, uv in felt tiles. */
function extrudeFelt(outer: Loop, holes: readonly Loop[], thickness: number, bevel: number): BufferGeometry {
  // Shape space is (world x, −world z): extruding along +z then rotating −90° about x stands it on the mat.
  // Points on a straight run between their neighbours (clipping to the tile leaves them along its edge) are dropped,
  // and repeated ones: the caps' triangulation makes a zero-area sliver of them, whose normals come out zero-length and
  // light as NaN (specks, spread into squares by the depth of field far out).
  const toPts = (l: Loop) => {
    let pts = l.map((p) => ({ x: p.x * CELL, y: -(p.z * CELL) }));
    for (let changed = true; changed && pts.length > 3; ) {
      changed = false;
      const keep = pts.filter((p, i) => {
        const q = pts[(i + pts.length - 1) % pts.length];
        const r = pts[(i + 1) % pts.length];
        const len = Math.hypot(r.x - q.x, r.y - q.y);
        const off = len < 1e-6 ? Math.hypot(p.x - q.x, p.y - q.y) : Math.abs((r.x - q.x) * (p.y - q.y) - (r.y - q.y) * (p.x - q.x)) / len;
        return off > 1e-3;
      });
      if (keep.length >= 3 && keep.length < pts.length) {
        pts = keep;
        changed = true;
      }
    }
    return pts;
  };
  const shape = new Shape();
  const pts = toPts(outer);
  shape.moveTo(pts[0].x, pts[0].y);
  for (let i = 1; i < pts.length; i++) shape.lineTo(pts[i].x, pts[i].y);
  for (const hole of holes) {
    const hp = toPts(hole);
    const path = new Path();
    path.moveTo(hp[0].x, hp[0].y);
    for (let i = 1; i < hp.length; i++) path.lineTo(hp[i].x, hp[i].y);
    shape.holes.push(path);
  }
  const g = new ExtrudeGeometry(shape, {
    depth: thickness - 2 * bevel,
    bevelEnabled: true,
    bevelThickness: bevel,
    bevelSize: bevel,
    bevelSegments: 2,
  });
  g.rotateX(-Math.PI / 2);
  g.translate(0, bevel - 0.2, 0);
  const uv = g.getAttribute("uv");
  for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) / FELT_TILE, uv.getY(i) / FELT_TILE);
  return g;
}

/**
 * A tile's felt without its walls along the tile's own edges, where its neighbour's felt goes on (`near`: how far from
 * the edge they stand; `felt`: is there this felt at a point?). A shore that lies along the edge keeps its own. Nothing sees them but through the hairline join of the two tops, where they showed as a dotted
 * line of light across open water.
 */
function withoutCutWalls(g: BufferGeometry, tile: Rect, near: number, felt: (x: number, z: number) => boolean): BufferGeometry {
  const pos = g.getAttribute("position");
  const keep: number[] = [];
  for (let i = 0; i < pos.count; i += 3) {
    const x = (k: number) => pos.getX(k);
    const z = (k: number) => pos.getZ(k);
    const mid = (get: (k: number) => number) => (get(i) + get(i + 1) + get(i + 2)) / 3;
    const along = (edge: number, get: (k: number) => number) => Math.abs(get(i) - edge) < near && Math.abs(get(i + 1) - edge) < near && Math.abs(get(i + 2) - edge) < near;
    const cutX = [tile.x0, tile.x1].some((e) => along(e, x) && felt(e - 1, mid(z)) && felt(e + 1, mid(z)));
    const cutZ = [tile.z0, tile.z1].some((e) => along(e, z) && felt(mid(x), e - 1) && felt(mid(x), e + 1));
    if (!cutX && !cutZ) keep.push(i, i + 1, i + 2);
  }
  if (keep.length === pos.count || keep.length === 0) return g;
  const out = new BufferGeometry();
  for (const [name, a] of Object.entries(g.attributes)) {
    const array = new Float32Array(keep.length * a.itemSize);
    keep.forEach((k, j) => {
      for (let n = 0; n < a.itemSize; n++) array[j * a.itemSize + n] = a.array[k * a.itemSize + n];
    });
    out.setAttribute(name, new BufferAttribute(array, a.itemSize));
  }
  g.dispose();
  return out;
}

const BANK_WIDTH = 3.5 / CELL;

/** The sand backing peeks out from under the blue felt. Offset the real outline before clipping
 * to draw tiles, so tile boundaries never acquire a strip. Hole loops run the other way. */
function bankLip(loop: Loop): Loop {
  return loop.map((p, i) => {
    const a = inward(loop[(i + loop.length - 1) % loop.length], p);
    const b = inward(p, loop[(i + 1) % loop.length]);
    const miter = BANK_WIDTH / Math.max(0.5, 1 + a.x * b.x + a.z * b.z);
    return { x: p.x - (a.x + b.x) * miter, z: p.z - (a.z + b.z) * miter };
  });
}

/** How far (squares) past its tile a tile's felt is traced, so smoothing near its edge comes out as if traced whole. */
const TILE_MARGIN = 8;

/** One tile's felt as built: what it was built from (a hash of the squares it was traced over), and its mesh. */
interface FeltTile {
  key: number;
  geometry: BufferGeometry | null;
}
/** Felt by tile (see `buildFeltTiles`), kept between builds. */
export type FeltTiles = Map<number, FeltTile>;

/**
 * Tiles' geometry a cache has let go (its tile made again, or no longer wanted), freed only once no group drawn draws
 * it (`freeRetired`, when the group built from it is swapped out). Freed at once, it was freed under the felt still
 * on screen (a warm-up's build, `LandscapeView.warmAround`, or a build ahead of its swap): three uploaded it again on
 * the next frame and, when that group went, kept it for good, on the GPU and in its binding states (3.5 MB and 14
 * geometries every game switched on the late map).
 */
const retired = new WeakMap<FeltTiles, BufferGeometry[]>();

function retire(cache: FeltTiles, g: BufferGeometry | null | undefined): void {
  if (!g) return;
  let list = retired.get(cache);
  if (!list) retired.set(cache, (list = []));
  list.push(g);
}

/** Free what this cache let go: call once the group that drew it is out of the scene (and freed). */
export function freeRetired(cache: FeltTiles): void {
  const list = retired.get(cache);
  if (!list) return;
  retired.delete(cache);
  for (const g of list) g.dispose();
}

/**
 * Felt cut-outs for every region of cells with one of `surfaces` on some grids (the land, and land shown around it),
 * a mesh per tile (see `tiles.ts`) so the camera skips tiles out of view, and a river running across the whole world
 * costs no more to draw close up than a pond. Each tile is traced over its own squares and a margin round them, smoothed,
 * and cut back to the tile, so its felt meets its neighbours' as if traced whole. A tile is extruded again only when
 * the squares it was traced over change (kept in `cache`). `thickness(surface)` is each surface's height.
 */
export function buildFeltTiles(
  grids: readonly LandscapeGrid[],
  /** The surfaces drawn, each its own felt; a list of several is drawn as one (a river running into the sea). */
  surfaces: readonly (number | readonly number[])[],
  material: Material,
  thickness: (surface: number) => number,
  cache: FeltTiles,
  /** Squares drawn some other way (as road pieces), left out of the felt. */
  skip: (grid: LandscapeGrid, i: number) => boolean = () => false,
): Group {
  const group = new Group();
  const groups = surfaces.map((s) => (typeof s === "number" ? [s] : s));
  const groupOf = (s: number) => groups.findIndex((g) => g.includes(s));
  const tileCols = TILE_WIDTH / CELL;
  const tileRows = TILE_DEPTH / CELL;
  // Which grid has each plot (the land's, and each plot around's): a square's grid found at once, not by asking each.
  const gridOf = new Map<number, LandscapeGrid>();
  for (const g of grids) for (const p of g.plots) if (!gridOf.has(plotKey(p.px, p.pz))) gridOf.set(plotKey(p.px, p.pz), g);
  const at = (col: number, row: number): number => {
    const g = gridOf.get(plotKey(Math.floor(col / PLOT_COLS), Math.floor(row / PLOT_ROWS)));
    const i = g ? g.index(col, row) : -1;
    if (i === -1) return -1;
    return skip(g!, i) ? -1 : g!.surface[i];
  };
  // The tiles any of these surfaces is in.
  const tiles = new Map<number, { tc: number; tr: number }>();
  for (const g of grids) {
    g.forEachCell((i, col, row) => {
      const family = groupOf(g.surface[i]);
      if (family === -1 || skip(g, i)) return;
      // A backing can extend into an otherwise dry tile when the bank follows a tile boundary.
      const pad = groups[family][0] === SURF_SAND ? BANK_WIDTH : 0;
      const lastCol = Math.ceil((col + 1 + pad) / tileCols) - 1;
      const lastRow = Math.ceil((row + 1 + pad) / tileRows) - 1;
      for (let tc = Math.floor((col - pad) / tileCols); tc <= lastCol; tc++) {
        for (let tr = Math.floor((row - pad) / tileRows); tr <= lastRow; tr++) {
          tiles.set(tileAt(tc * TILE_WIDTH, tr * TILE_DEPTH), { tc, tr });
        }
      }
    });
  }
  const used = new Set<number>();
  for (const [id, { tc, tr }] of tiles) {
    used.add(id);
    const col0 = tc * tileCols - TILE_MARGIN;
    const row0 = tr * tileRows - TILE_MARGIN;
    const w = tileCols + 2 * TILE_MARGIN;
    const d = tileRows + 2 * TILE_MARGIN;
    // What this tile's felt is made from: which surface each square of the window has.
    const window = new Int8Array(w * d);
    let key = 0x811c9dc5;
    for (let r = 0; r < d; r++) {
      for (let c = 0; c < w; c++) {
        const s = at(col0 + c, row0 + r);
        const k = groupOf(s);
        window[r * w + c] = k;
        key = Math.imul(key ^ (k + 2), 0x01000193);
      }
    }
    let tile = cache.get(id);
    if (!tile || tile.key !== key) {
      retire(cache, tile?.geometry);
      const parts: BufferGeometry[] = [];
      groups.forEach(([surface], k) => {
        const loops = traceRegions((c, r) => window[r * w + c] === k, w, d).map((l) => {
          // A loop cut off by the window's edge continues beyond it: smooth it fully, as the whole world's would be.
          const cut = l.some((p) => p.x <= 0 || p.z <= 0 || p.x >= w || p.z >= d);
          const smooth = smoothLoop(l, 8, 2, cut);
          return (surface === SURF_SAND ? bankLip(smooth) : smooth).map((p) => ({ x: col0 + p.x, z: row0 + p.z }));
        });
        const x0 = tc * tileCols;
        const z0 = tr * tileRows;
        const clipped = loops.map((l) => clipLoop(l, x0, z0, x0 + tileCols, z0 + tileRows)).filter((l) => l.length >= 3);
        const outers = clipped.filter((l) => loopArea(l) > 0);
        const holes = clipped.filter((l) => loopArea(l) < 0);
        const t = thickness(surface);
        for (const outer of outers) {
          const inside = holes.filter((h) => insideLoops([outer], h[0].x, h[0].z));
          const bevel = Math.min(0.6, t / 3);
          parts.push(withoutCutWalls(extrudeFelt(outer, inside, t, bevel), { x0: x0 * CELL, z0: z0 * CELL, x1: (x0 + tileCols) * CELL, z1: (z0 + tileRows) * CELL }, bevel + 0.01, (x, z) => window[(Math.floor(z / CELL) - row0) * w + Math.floor(x / CELL) - col0] === k));
        }
      });
      const merge = (list: BufferGeometry[]) => {
        const g = list.length === 0 ? null : list.length === 1 ? list[0] : mergeGeometries(list);
        if (list.length > 1) for (const p of list) p.dispose();
        return g;
      };
      const merged = merge(parts);
      cache.set(id, (tile = { key, geometry: merged && compact(merged) }));
    }
    if (!tile.geometry) continue;
    // The cache owns the geometry: the mesh mustn't free it.
    const mesh = useFarDetail(new Mesh(tile.geometry, material));
    mesh.receiveShadow = true;
    mesh.userData.sharedGeometry = true;
    setCullRects(mesh, [{ x0: tc * TILE_WIDTH, z0: tr * TILE_DEPTH, x1: (tc + 1) * TILE_WIDTH, z1: (tr + 1) * TILE_DEPTH }], 4);
    group.add(mesh);
  }
  for (const [id, tile] of cache) {
    if (used.has(id)) continue;
    retire(cache, tile.geometry);
    cache.delete(id);
  }
  return group;
}

/** Cut a loop back to a rectangle (Sutherland–Hodgman: where it leaves and comes back, it runs along the edge). */
export function clipLoop(loop: Loop, x0: number, z0: number, x1: number, z1: number): Loop {
  let pts = loop;
  const edges: [(p: LoopPoint) => boolean, (a: LoopPoint, b: LoopPoint) => LoopPoint][] = [
    [(p) => p.x >= x0, (a, b) => ({ x: x0, z: a.z + ((b.z - a.z) * (x0 - a.x)) / (b.x - a.x) })],
    [(p) => p.x <= x1, (a, b) => ({ x: x1, z: a.z + ((b.z - a.z) * (x1 - a.x)) / (b.x - a.x) })],
    [(p) => p.z >= z0, (a, b) => ({ x: a.x + ((b.x - a.x) * (z0 - a.z)) / (b.z - a.z), z: z0 })],
    [(p) => p.z <= z1, (a, b) => ({ x: a.x + ((b.x - a.x) * (z1 - a.z)) / (b.z - a.z), z: z1 })],
  ];
  for (const [inside, cross] of edges) {
    const out: Loop = [];
    for (let i = 0; i < pts.length; i++) {
      const a = pts[(i + pts.length - 1) % pts.length];
      const b = pts[i];
      if (inside(b)) {
        if (!inside(a)) out.push(cross(a, b));
        out.push(b);
      } else if (inside(a)) out.push(cross(a, b));
    }
    pts = out;
    if (pts.length === 0) break;
  }
  return pts;
}

/** One tile's stitched meadow felt appliqué as built, kept between builds. */
export interface MeadowPatchTile {
  key: number;
  felt: BufferGeometry | null;
  stitch: BufferGeometry | null;
}
export type MeadowPatchTiles = Map<number, MeadowPatchTile>;

const PATCH_Y = 0.22;
const PATCH_STITCH_Y = 0.34;
const PATCH_STITCH_INSET = 6.5 / CELL;
const PATCH_STITCH_WIDTH = 3.0;
const PATCH_MIN_AREA = 3.5;

/** Flat felt appliqué patch lying at `y = PATCH_Y`, UV in felt tiles (a fraction of ExtrudeGeometry's triangles). */
function flatFelt(outer: Loop, holes: readonly Loop[]): BufferGeometry {
  const shape = new Shape();
  shape.moveTo(outer[0].x * CELL, -(outer[0].z * CELL));
  for (let i = 1; i < outer.length; i++) shape.lineTo(outer[i].x * CELL, -(outer[i].z * CELL));
  for (const hole of holes) {
    const path = new Path();
    path.moveTo(hole[0].x * CELL, -(hole[0].z * CELL));
    for (let i = 1; i < hole.length; i++) path.lineTo(hole[i].x * CELL, -(hole[i].z * CELL));
    shape.holes.push(path);
  }
  const g = new ShapeGeometry(shape);
  g.rotateX(-Math.PI / 2);
  g.translate(0, PATCH_Y, 0);
  const pos = g.getAttribute("position");
  const uv = g.getAttribute("uv");
  for (let i = 0; i < uv.count; i++) uv.setXY(i, pos.getX(i) / FELT_TILE, -pos.getZ(i) / FELT_TILE);
  return g;
}

/** Smooth 2D value noise over coarse 6-cell blocks so felt meadow patches form organic, generous appliqués. */
function meadowPatchNoise(seed: number, col: number, row: number): number {
  const step = 6;
  const gx = Math.floor(col / step);
  const gz = Math.floor(row / step);
  const fx = (col - gx * step) / step;
  const fz = (row - gz * step) / step;
  const sx = fx * fx * (3 - 2 * fx);
  const sz = fz * fz * (3 - 2 * fz);
  const v = (x: number, z: number) => (hashInts(seed, x, z, 823) >>> 0) / 4294967296;
  const a = v(gx, gz) + (v(gx + 1, gz) - v(gx, gz)) * sx;
  const b = v(gx, gz + 1) + (v(gx + 1, gz + 1) - v(gx, gz + 1)) * sx;
  return a + (b - a) * sz;
}

/** Offset a smooth loop inward by `inset` cells (miter-clamped), for the running stitch inside a felt patch. */
function insetLoop(loop: Loop, inset: number): Loop {
  return loop.map((p, i) => {
    const a = inward(loop[(i + loop.length - 1) % loop.length], p);
    const b = inward(p, loop[(i + 1) % loop.length]);
    const miter = inset / Math.max(0.55, 1 + a.x * b.x + a.z * b.z);
    return { x: p.x + (a.x + b.x) * miter, z: p.z + (a.z + b.z) * miter };
  });
}

/** Flat ribbon along the non-clipped edges of `loops` for `mats.stitch` (running cream thread along u). */
function stitchRibbon(loops: readonly Loop[], x0: number, z0: number, x1: number, z1: number): BufferGeometry | null {
  const pos: number[] = [];
  const norm: number[] = [];
  const uv: number[] = [];
  const eps = 1e-4;
  const onClip = (a: LoopPoint, b: LoopPoint) =>
    (Math.abs(a.x - x0) < eps && Math.abs(b.x - x0) < eps) ||
    (Math.abs(a.x - x1) < eps && Math.abs(b.x - x1) < eps) ||
    (Math.abs(a.z - z0) < eps && Math.abs(b.z - z0) < eps) ||
    (Math.abs(a.z - z1) < eps && Math.abs(b.z - z1) < eps);
  const half = PATCH_STITCH_WIDTH / 2;

  for (const loop of loops) {
    const n = loop.length;
    if (n < 3) continue;
    let dist = 0;
    for (let i = 0; i < n; i++) {
      const a = loop[i];
      const b = loop[(i + 1) % n];
      const ax = a.x * CELL;
      const az = a.z * CELL;
      const bx = b.x * CELL;
      const bz = b.z * CELL;
      const len = Math.hypot(bx - ax, bz - az);
      if (len < 1e-3 || onClip(a, b)) {
        dist += len;
        continue;
      }
      const nx = -(bz - az) / len;
      const nz = (bx - ax) / len;
      const u0 = dist / STITCH_LENGTH;
      const u1 = (dist + len) / STITCH_LENGTH;
      dist += len;

      const p0x = ax - nx * half, p0z = az - nz * half;
      const p1x = ax + nx * half, p1z = az + nz * half;
      const p2x = bx + nx * half, p2z = bz + nz * half;
      const p3x = bx - nx * half, p3z = bz - nz * half;
      // Two upward-facing triangles
      pos.push(p0x, PATCH_STITCH_Y, p0z, p1x, PATCH_STITCH_Y, p1z, p2x, PATCH_STITCH_Y, p2z);
      pos.push(p0x, PATCH_STITCH_Y, p0z, p2x, PATCH_STITCH_Y, p2z, p3x, PATCH_STITCH_Y, p3z);
      for (let k = 0; k < 6; k++) norm.push(0, 1, 0);
      uv.push(u0, 0, u0, 1, u1, 1, u0, 0, u1, 1, u1, 0);
    }
  }
  if (pos.length === 0) return null;
  const g = new BufferGeometry();
  g.setAttribute("position", new BufferAttribute(new Float32Array(pos), 3));
  g.setAttribute("normal", new BufferAttribute(new Float32Array(norm), 3));
  g.setAttribute("uv", new BufferAttribute(new Float32Array(uv), 2));
  g.computeBoundingSphere();
  return g;
}

/**
 * Flat cut-out felt meadow appliqué patches sewn onto large open stretches of grass (like the stitched hem):
 * flat sage felt with a delicate running stitch inset from the edge. Cached per tile.
 */
export function buildMeadowPatchTiles(
  grids: readonly LandscapeGrid[],
  seed: number,
  mats: Materials,
  cache: MeadowPatchTiles,
): Group {
  const group = new Group();
  const tileCols = TILE_WIDTH / CELL;
  const tileRows = TILE_DEPTH / CELL;

  const openGrass = (col: number, row: number): boolean => {
    for (const g of grids) {
      const i = g.index(col, row);
      if (i === -1) continue;
      return g.height[i] === 0 && g.surface[i] === SURF_GRASS && (g.feature[i] === FEAT_NONE || g.feature[i] === FEAT_TREE) && g.road[i] === 0;
    }
    return false;
  };

  const patchAt = (col: number, row: number): boolean => {
    if (meadowPatchNoise(seed, col, row) <= 0.6) return false;
    // Stay inside open flat meadows with a 1-cell margin from hills, rivers, towns, fields and depots.
    for (let dr = -1; dr <= 1; dr++) {
      for (let dc = -1; dc <= 1; dc++) {
        if (!openGrass(col + dc, row + dr)) return false;
      }
    }
    return true;
  };

  const tiles = new Map<number, { tc: number; tr: number }>();
  for (const g of grids) {
    for (const p of g.plots) {
      const tc = Math.floor((p.px * PLOT_WIDTH) / TILE_WIDTH);
      const tr = Math.floor((p.pz * PLOT_DEPTH) / TILE_DEPTH);
      tiles.set(tileAt(tc * TILE_WIDTH, tr * TILE_DEPTH), { tc, tr });
    }
  }

  const used = new Set<number>();
  for (const [id, { tc, tr }] of tiles) {
    used.add(id);
    const col0 = tc * tileCols - TILE_MARGIN;
    const row0 = tr * tileRows - TILE_MARGIN;
    const w = tileCols + 2 * TILE_MARGIN;
    const d = tileRows + 2 * TILE_MARGIN;
    const window = new Uint8Array(w * d);
    let key = 0x811c9dc5;
    for (let r = 0; r < d; r++) {
      for (let c = 0; c < w; c++) {
        const v = patchAt(col0 + c, row0 + r) ? 1 : 0;
        window[r * w + c] = v;
        key = Math.imul(key ^ (v + 1), 0x01000193);
      }
    }
    let tile = cache.get(id);
    if (!tile || tile.key !== key) {
      tile?.felt?.dispose();
      tile?.stitch?.dispose();
      const x0 = tc * tileCols;
      const z0 = tr * tileRows;
      const x1 = x0 + tileCols;
      const z1 = z0 + tileRows;

      const smoothLoops = traceRegions((c, r) => window[r * w + c] === 1, w, d)
        .map((l) => {
          const cut = l.some((p) => p.x <= 0 || p.z <= 0 || p.x >= w || p.z >= d);
          return smoothLoop(l, 3, 2, cut).map((p) => ({ x: col0 + p.x, z: row0 + p.z }));
        })
        .filter((l) => Math.abs(loopArea(l)) >= PATCH_MIN_AREA);

      const clipped = smoothLoops.map((l) => clipLoop(l, x0, z0, x1, z1)).filter((l) => l.length >= 3);
      const outers = clipped.filter((l) => loopArea(l) > 0);
      const holes = clipped.filter((l) => loopArea(l) < 0);
      const parts: BufferGeometry[] = [];
      for (const outer of outers) {
        const inside = holes.filter((h) => insideLoops([outer], h[0].x, h[0].z));
        parts.push(flatFelt(outer, inside));
      }
      const merged = parts.length === 0 ? null : parts.length === 1 ? parts[0] : mergeGeometries(parts);
      if (parts.length > 1) for (const p of parts) p.dispose();

      const stitchLoops = smoothLoops
        .map((l) => clipLoop(insetLoop(l, PATCH_STITCH_INSET), x0, z0, x1, z1))
        .filter((l) => l.length >= 3);
      const stitch = stitchRibbon(stitchLoops, x0, z0, x1, z1);

      cache.set(id, (tile = { key, felt: merged && compact(merged), stitch: stitch && compact(stitch) }));
    }
    const rect = { x0: tc * TILE_WIDTH, z0: tr * TILE_DEPTH, x1: (tc + 1) * TILE_WIDTH, z1: (tr + 1) * TILE_DEPTH };
    if (tile.felt) {
      const mesh = useFarDetail(new Mesh(tile.felt, mats.meadowFelt));
      mesh.receiveShadow = true;
      mesh.userData.sharedGeometry = true;
      setCullRects(mesh, [rect], 4);
      group.add(mesh);
    }
    if (tile.stitch) {
      const mesh = new Mesh(tile.stitch, mats.stitch);
      mesh.receiveShadow = true;
      mesh.userData.sharedGeometry = true;
      setCullRects(mesh, [rect], 4);
      group.add(mesh);
    }
  }
  for (const [id, tile] of cache) {
    if (used.has(id)) continue;
    tile.felt?.dispose();
    tile.stitch?.dispose();
    cache.delete(id);
  }
  return group;
}

