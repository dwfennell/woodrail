import {
  BufferAttribute,
  Color,
  CylinderGeometry,
  Group,
  InstancedMesh,
  LatheGeometry,
  Matrix4,
  Quaternion,
  SphereGeometry,
  Vector2,
  Vector3,
  type BufferGeometry,
  type Material,
  type Object3D,
} from "three";
import { mergeGeometries, mergeVertices } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import { rng } from "../../lib/rng";
import { farPlot, FEAT_TREE, forEachInPlot, PLOT_DEPTH, PLOT_WIDTH, treeSeed, type Landscape } from "../../landscape";
import { byTile, setCullBox } from "./tiles";
import type { Materials } from "../materials";
import { mapBoardGrain } from "../wood-grain";
import { nonIndexed } from "../non-indexed";
import { compactVertices } from "../compact-vertices";

export const MAX_LEAN = 0.05;
const JITTER = 14;
export const TREE_GREENS = ["#3f8f4a", "#2f7a43", "#5ba356", "#6fae4f", "#4c9a3c"];

/** The turned trees, and the small countryside props (bushes, boulders) that stand and step aside like them. */
export const TREE_KINDS = ["fir", "ball", "discs", "birch", "apple", "autumn", "willow", "bush", "rock", "palm"] as const;
export type TreeKind = (typeof TREE_KINDS)[number];

export interface TreePlacement {
  x: number;
  z: number;
  /** Ground height under the tree. */
  y: number;
  kind: TreeKind;
  scale: number;
  lean: number;
  leanDir: number;
  yaw: number;
  tint: number;
}

/**
 * Where each toy tree stands, with a little random size, lean and colour, plot by plot in slot order (so the trees of
 * plots added later come after those already there). Each tree's look comes from its own seed (`treeSeed`), so
 * removing or moving one leaves the others as they were.
 */
export function treePlacements(land: Landscape, plots: readonly number[] = land.grid.plots.map((_, slot) => slot)): TreePlacement[] {
  const g = land.grid;
  const out: TreePlacement[] = [];
  for (const slot of plots) {
    const far = farPlot(land.coast ?? null, g.plots[slot].px, g.plots[slot].pz);
    forEachInPlot(slot, g.plots[slot], (i, col, row) => {
      if (g.feature[i] !== FEAT_TREE) return;
      const r = rng(treeSeed(land, i, col, row));
      out.push({
        x: g.centreX(col) + (r() * 2 - 1) * JITTER,
        z: g.centreZ(row) + (r() * 2 - 1) * JITTER,
        y: g.groundY(i),
        kind: treeKind(r(), far ? FAR_ODDS : KIND_ODDS),
        scale: 0.8 + r() * 0.4,
        lean: r() * MAX_LEAN,
        leanDir: r() * Math.PI * 2,
        yaw: r() * Math.PI * 2,
        tint: Math.floor(r() * TREE_GREENS.length),
      });
    });
  }
  return out;
}

/** Which shape a tree (or prop) is, from a uniform random number: mostly the three turned trees. */
export function treeKind(v: number, odds: readonly (readonly [TreeKind, number])[] = KIND_ODDS): TreeKind {
  for (const [kind, upTo] of odds) if (v < upTo) return kind;
  return "rock";
}

/**
 * Each kind's share, as cumulative upper bounds on a uniform number. Autumn trees aren't in the mix for now: on
 * their own among green ones they look out of season (kept for a seasons feature).
 */
const KIND_ODDS: readonly (readonly [TreeKind, number])[] = [
  ["fir", 0.3],
  ["ball", 0.61],
  ["discs", 0.77],
  ["birch", 0.84],
  ["apple", 0.9],
  ["willow", 0.94],
  ["bush", 0.975],
  ["rock", 1],
];

/** The far shore's (spec 2026-12-24-far-shore.md): palms most, round fruit trees among them, low scrub and rocks. */
const FAR_ODDS: readonly (readonly [TreeKind, number])[] = [
  ["palm", 0.62],
  ["apple", 0.76],
  ["bush", 0.9],
  ["rock", 1],
];

/** The kinds the map plants (autumn trees are left out for now). */
export const PLANTED_KINDS: readonly TreeKind[] = KIND_ODDS.map(([k]) => k);

const BASE_H = 4;
const TRUNK_H = 26;
const BIRCH_H = 36;
const PALM_H = 44;

type CrownId = "fir" | "ball" | "discs" | "birch" | "willow" | "bush" | "rock" | "palm";
interface KindLook {
  /** Stands on a round wooden base. */
  base: boolean;
  trunk: "wood" | "birch" | "palm" | null;
  crown: CrownId;
  /** Crown colours, picked by the placement's `tint`. */
  palette: readonly string[];
  /** Red apples dotted over the crown. */
  apples?: boolean;
}

const LOOKS: Record<TreeKind, KindLook> = {
  fir: { base: true, trunk: "wood", crown: "fir", palette: ["#347e53", "#386e50", "#548957", "#417958", "#578957"] },
  ball: { base: true, trunk: "wood", crown: "ball", palette: TREE_GREENS },
  discs: { base: true, trunk: "wood", crown: "discs", palette: TREE_GREENS },
  birch: { base: true, trunk: "birch", crown: "birch", palette: ["#9fd36a", "#b3dc78", "#8cc95e", "#a6d46f", "#c0e07f"] },
  apple: { base: true, trunk: "wood", crown: "ball", palette: ["#4f9e45", "#3f8f4a", "#5ba356", "#4c9a3c", "#46953f"], apples: true },
  autumn: { base: true, trunk: "wood", crown: "ball", palette: ["#e0662a", "#c8402a", "#f0a830", "#e8862c", "#d9502e"] },
  willow: { base: true, trunk: "wood", crown: "willow", palette: ["#86b84a", "#9cc356", "#7aae46", "#a9c95e", "#8fbd52"] },
  bush: { base: false, trunk: null, crown: "bush", palette: ["#3a7d3c", "#2f6f38", "#4a8c40", "#3f8445", "#356f30"] },
  rock: { base: false, trunk: null, crown: "rock", palette: ["#9a9a96", "#8a8c8e", "#a8a49c", "#7f8184", "#b0aea8"] },
  palm: { base: true, trunk: "palm", crown: "palm", palette: ["#4f9a3c", "#5fa844", "#458f45", "#6bb04a", "#57a04f"] },
};
const APPLE_REDS = ["#d42a1f", "#c21d1a", "#e0392a"];
const BIRCH_BARK = "#f2efe8";
const BIRCH_MARK = "#2b2622";

/** A turned fir: three tiers, each with a rounded lip, like a lathe-made toy tree. Base at y = 0. */
function firCrown(segments: number): BufferGeometry {
  const p = [
    [0, 0], [17.5, 0], [21, 1.7], [20.5, 4.5], [10, 17], [15.5, 17], [17, 19], [16, 21.5],
    [7, 33], [11, 33], [12.8, 35], [12, 37], [3, 51], [1.5, 52.5], [0, 52.8],
  ].map(([x, y]) => new Vector2(x, y));
  return new LatheGeometry(p, segments);
}

/** Stacked discs, widest at the bottom, each with rounded edges, like a stacking toy. Base at y = 0. */
function discCrown(segments: number): BufferGeometry {
  const p: Vector2[] = [new Vector2(0, 0)];
  let y = 0;
  for (const [r, h] of [[18, 9], [15, 8.5], [11.5, 8], [7.5, 7.5]]) {
    // Each disc: a short drum with rounded top and bottom edges, then a narrow neck to the next.
    p.push(new Vector2(r - 2, y), new Vector2(r, y + 2), new Vector2(r, y + h - 2), new Vector2(r - 2, y + h), new Vector2(4, y + h));
    y += h + 1;
    p.push(new Vector2(4, y));
  }
  p.push(new Vector2(0, y));
  return new LatheGeometry(p, segments);
}

const BALL_R = 19;
const BALL_Y = BASE_H + TRUNK_H + 13;

/** The ball crown, centred on `BALL_Y`. */
function ballCrown(segments: number, lowDetail: boolean, coarse = false): BufferGeometry {
  const ball = new SphereGeometry(BALL_R, segments, lowDetail ? 6 : coarse ? 7 : 10);
  ball.scale(1, 1.05, 1);
  ball.translate(0, BALL_Y, 0);
  return ball;
}

/** Little red apples half sunk into the ball crown, spread round it by the golden angle. */
function apples(lowDetail: boolean, coarse = false): BufferGeometry {
  const parts: BufferGeometry[] = [];
  const n = 11;
  for (let i = 0; i < n; i++) {
    const theta = 0.55 + (i / (n - 1)) * 1.4; // from near the top to just below the equator
    const phi = i * 2.39996;
    const a = new SphereGeometry(3.4, lowDetail ? 5 : coarse ? 6 : 8, lowDetail || coarse ? 4 : 6);
    a.translate(Math.sin(theta) * Math.cos(phi) * BALL_R * 0.98, BALL_Y + Math.cos(theta) * BALL_R * 1.05 * 0.98, Math.sin(theta) * Math.sin(phi) * BALL_R * 0.98);
    parts.push(a);
  }
  const g = mergeGeometries(parts)!;
  parts.forEach((p) => p.dispose());
  return g;
}

/** A tall, light birch crown: a stretched oval on a taller trunk. */
function birchCrown(segments: number, lowDetail: boolean, coarse = false): BufferGeometry {
  const g = new SphereGeometry(13, segments, lowDetail ? 6 : coarse ? 7 : 10);
  g.scale(1, 1.75, 1);
  g.translate(0, BASE_H + BIRCH_H + 16, 0);
  return g;
}

/** A palm's crown: broad carved fronds arching out and down from the trunk's top. */
function palmCrown(coarse: boolean): BufferGeometry {
  const parts: BufferGeometry[] = [new SphereGeometry(4.2, 8, 5)];
  const n = 8;
  for (let i = 0; i < n; i++) {
    const long = i % 2 ? 24 : 28;
    const f = new SphereGeometry(1, coarse ? 6 : 10, coarse ? 4 : 6);
    // (Its poles at the leaf's root and tip, so the facets run across it and it bends smoothly.)
    f.rotateZ(Math.PI / 2);
    f.scale(long / 2, 1.5, 4.6);
    f.translate(long / 2, 0, 0);
    const pos = f.getAttribute("position");
    for (let k = 0; k < pos.count; k++) {
      const u = pos.getX(k) / long;
      pos.setY(k, pos.getY(k) + 3 + 14 * u - 27 * u * u);
    }
    f.computeVertexNormals();
    f.rotateY((i / n) * Math.PI * 2);
    parts.push(f);
  }
  const g = mergeGeometries(parts)!;
  parts.forEach((p) => p.dispose());
  g.translate(0, BASE_H + PALM_H, 0);
  return g;
}

/** A palm's trunk: slimmer to the top, turned in rings. */
function palmTrunk(lowDetail: boolean): BufferGeometry {
  const rings = lowDetail ? 1 : 6;
  const p: Vector2[] = [];
  for (let i = 0; i < rings; i++) {
    const r = 5 - (i / rings) * 2;
    p.push(new Vector2(r - 0.9, (i * PALM_H) / rings), new Vector2(r + 0.3, ((i + 0.85) * PALM_H) / rings));
  }
  p.push(new Vector2(2.4, PALM_H));
  return new LatheGeometry(p, 8).translate(0, BASE_H, 0);
}

/** A white birch trunk with dark bark marks painted in vertex colours (for `paint`). */
function birchTrunk(lowDetail: boolean): BufferGeometry {
  const radial = 8;
  const rows = lowDetail ? 1 : 18;
  const g = nonIndexed(new CylinderGeometry(3, 3.6, BIRCH_H, radial, rows, true));
  g.translate(0, BASE_H + BIRCH_H / 2, 0);
  const n = g.getAttribute("position").count;
  const col = new Float32Array(n * 3);
  const bark = new Color(BIRCH_BARK);
  const mark = new Color(BIRCH_MARK);
  // Triangles come in pairs per quad, column by column (radial), row by row within each column.
  for (let t = 0; t < n / 3; t++) {
    const quad = t >> 1;
    const x = Math.floor(quad / rows);
    const y = quad % rows;
    const h = Math.sin(x * 12.9898 + y * 78.233) * 43758.5453;
    const dark = !lowDetail && y > 0 && h - Math.floor(h) < 0.16;
    const c = dark ? mark : bark;
    for (let v = 0; v < 3; v++) col.set([c.r, c.g, c.b], (t * 3 + v) * 3);
  }
  g.setAttribute("color", new BufferAttribute(col, 3));
  return g;
}

/** A carved willow canopy. Broad flutes end in a scalloped skirt around the trunk. */
function willowCrown(segments: number, lowDetail: boolean): BufferGeometry {
  const lift = BASE_H + TRUNK_H - 20;
  const flutes = lowDetail ? 6 : 9;
  const profile = [
    [0, 12], [12, 10], [17, 6], [18, 8], [17.5, 16], [16, 24],
    [14, 31], [10, 36], [5, 38.5], [0, 39],
  ];
  const g = new LatheGeometry(profile.map(([r, h]) => new Vector2(r, h)), Math.max(segments, flutes * (lowDetail ? 3 : 4)));
  const pos = g.getAttribute("position");
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i), z = pos.getZ(i), h = pos.getY(i);
    const weight = Math.max(0, 1 - h / 36) * Math.min(1, Math.hypot(x, z) / 10);
    const lobe = Math.cos(flutes * Math.atan2(x, z));
    const radiusScale = 1 + 0.12 * weight * lobe;
    pos.setXYZ(i, x * radiusScale, lift + h - 4 * weight * lobe, z * radiusScale);
  }
  // Weld the revolution seam before shading the flutes. Detailed paint gets its grain below.
  g.deleteAttribute("normal");
  g.deleteAttribute("uv");
  const carved = mergeVertices(g);
  g.dispose();
  carved.computeVertexNormals();
  return carved;
}

/** A low bush: a cluster of balls sitting on the ground, no trunk. */
function bushCrown(lowDetail: boolean, coarse = false): BufferGeometry {
  const balls = [
    [0, 10, 0, 10.5],
    [9, 7.5, 3, 8],
    [-8, 7, 4.5, 7.5],
    [2, 7.5, -9, 8],
    [-2.5, 15, -2, 7],
  ];
  const parts = balls.map(([x, y, z, r]) => {
    const s = new SphereGeometry(r, lowDetail || coarse ? 6 : 8, lowDetail || coarse ? 4 : 6);
    s.translate(x, y, z);
    return s;
  });
  const g = mergeGeometries(parts)!;
  parts.forEach((q) => q.dispose());
  return g;
}

/** A grey, rounded boulder: a gently lumpy squashed ball with a flat underside. */
function rockCrown(lowDetail: boolean, coarse = false): BufferGeometry {
  const g = new SphereGeometry(1, lowDetail ? 7 : coarse ? 8 : 12, lowDetail ? 5 : coarse ? 6 : 8);
  const pos = g.getAttribute("position");
  const v = new Vector3();
  const size = new Vector3(15, 10, 12);
  for (let i = 0; i < pos.count; i++) {
    v.fromBufferAttribute(pos, i);
    // Smooth lumps from the direction alone, so the seam's duplicate vertices move together.
    const k = 1 + 0.11 * Math.sin(2.7 * v.x + 1.3) * Math.cos(2.1 * v.z) + 0.07 * Math.sin(3.3 * v.y + 2 * v.x);
    v.multiplyScalar(k).multiply(size);
    v.y = Math.max(v.y, -4) + 4;
    pos.setXYZ(i, v.x, v.y, v.z);
  }
  // Weld the seam so the shading runs smoothly round it.
  g.deleteAttribute("normal");
  g.deleteAttribute("uv");
  const welded = mergeVertices(g);
  g.dispose();
  welded.computeVertexNormals();
  return welded;
}

function crownGeometry(id: CrownId, round: number, lowDetail: boolean, coarse = false): BufferGeometry {
  switch (id) {
    case "fir": {
      const g = firCrown(round);
      g.translate(0, BASE_H + TRUNK_H - 6, 0);
      return g;
    }
    case "discs": {
      const g = discCrown(round);
      g.translate(0, BASE_H + TRUNK_H - 4, 0);
      return g;
    }
    case "ball":
      return ballCrown(round, lowDetail, coarse);
    case "birch":
      return birchCrown(round, lowDetail, coarse);
    case "willow":
      return willowCrown(round, lowDetail);
    case "bush":
      return bushCrown(lowDetail, coarse);
    case "rock":
      return rockCrown(lowDetail, coarse);
    case "palm":
      return palmCrown(lowDetail || coarse);
  }
}

/**
 * Each tree shape's geometry, made once and shared by every tile's (and plot's) instanced draw of it: they were a copy
 * each, a dozen copies of every shape on a late map. Never disposed (a few hundred kilobytes in all).
 */
const shapes = new Map<string, BufferGeometry>();
function shape(key: string, make: () => BufferGeometry): BufferGeometry {
  let g = shapes.get(key);
  if (!g) shapes.set(key, (g = compactVertices(make())));
  return g;
}

function instanced(geometry: BufferGeometry, material: Material, count: number): InstancedMesh {
  const mesh = new InstancedMesh(geometry, material, Math.max(1, count));
  // (Its geometry is one of `shapes`: not the mesh's to free.)
  mesh.userData.sharedGeometry = true;
  mesh.count = count;
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  return mesh;
}

/** Where a tree is drawn; `s` scales it (1 by default, 0 hides it), for growing and shrinking. */
export interface TreeAt {
  x: number;
  z: number;
  y: number;
  s?: number;
}
/** Move trees (one spot per placement, in order; null takes a tree away) — see `buildTrees`. */
export type PlaceTrees = (spots: readonly (TreeAt | null)[]) => void;

/** One instance a tree draws: which mesh, which slot in it, and whether it leans with the tree (bases don't). */
interface Part {
  mesh: InstancedMesh;
  k: number;
  lean: boolean;
}

/**
 * Turned-wood toy trees on round wooden bases, plus bushes and boulders that behave like them: one instanced draw
 * call per shape (bases, trunks, birch trunks, each crown shape, apples), and none for shapes the map doesn't use.
 * The group's `userData.place` (a `PlaceTrees`) moves them. `lowDetail` trees (for distant scenery) have fewer
 * facets, cheaper materials and no bases.
 */
export function buildTrees(placements: readonly TreePlacement[], mats: Materials, lowDetail = false, withCoarse = false): Group {
  const round = lowDetail ? 7 : 14;
  const group = new Group();
  const looks = placements.map((t) => LOOKS[t.kind]);
  const count = (f: (l: KindLook) => boolean) => looks.filter(f).length;

  const crownMat = lowDetail ? mats.scenery.crown : mats.lacquer("#ffffff");
  const woodMat = lowDetail ? mats.scenery.wood : mats.naturalWood;
  const meshes: InstancedMesh[] = [];
  /** Each mesh's full and coarse geometry (`withCoarse`: see `setCoarse`). */
  const swaps: { mesh: InstancedMesh; full: BufferGeometry; coarse: BufferGeometry }[] = [];
  const make = (geometry: BufferGeometry, material: Material, n: number, coarse?: () => BufferGeometry) => {
    const mesh = instanced(geometry, material, n);
    meshes.push(mesh);
    if (withCoarse && coarse) swaps.push({ mesh, full: geometry, coarse: coarse() });
    return mesh;
  };

  // Distant trees go without their base discs: too small to see through the haze.
  const nBases = lowDetail ? 0 : count((l) => l.base);
  let bases: InstancedMesh | null = null;
  if (nBases) {
    // A low turned foot with a small bevel and a raised socket around the dowel.
    const foot = (segments: number) => mapBoardGrain(new LatheGeometry([
      new Vector2(14.5, 0), new Vector2(14.5, 2),
      new Vector2(12.8, BASE_H), new Vector2(6.8, BASE_H),
      new Vector2(5.7, BASE_H + 1.4), new Vector2(2.6, BASE_H + 1.4),
    ], segments));
    bases = make(shape("turned-foot", () => foot(12)), woodMat, nBases, () => shape("turned-foot:coarse", () => foot(COARSE_ROUND)));
    bases.castShadow = false; // flat discs: their shadow would hide under them anyway
  }
  let trunks: InstancedMesh | null = null;
  const nTrunks = count((l) => l.trunk === "wood");
  if (nTrunks) {
    const trunk = shape("trunk", () => {
      const g = new CylinderGeometry(4, 5, TRUNK_H, 8, 1, true);
      // Grain runs up the dowel. Keep its seam at the back of the cylinder.
      const uv = g.getAttribute("uv");
      for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getY(i) * TRUNK_H, uv.getX(i) * Math.PI * 9);
      return g.translate(0, BASE_H + TRUNK_H / 2, 0);
    });
    trunks = make(trunk, woodMat, nTrunks);
  }
  let birchTrunks: InstancedMesh | null = null;
  const nBirch = count((l) => l.trunk === "birch");
  if (nBirch) birchTrunks = make(shape(`birch:${lowDetail}`, () => birchTrunk(lowDetail)), lowDetail ? crownMat : mats.paint, nBirch);
  let palmTrunks: InstancedMesh | null = null;
  const nPalms = count((l) => l.trunk === "palm");
  if (nPalms) palmTrunks = make(shape(`palm-trunk:${lowDetail}`, () => mapBoardGrain(palmTrunk(lowDetail))), woodMat, nPalms);
  let appleMesh: InstancedMesh | null = null;
  const nApples = count((l) => !!l.apples);
  if (nApples) appleMesh = make(shape(`apples:${lowDetail}`, () => apples(lowDetail)), crownMat, nApples, () => shape("apples:coarse", () => apples(false, true)));
  const crowns = new Map<CrownId, InstancedMesh>();
  for (const id of new Set(looks.map((l) => l.crown))) {
    const geometry = shape(`${id}:${round}:${lowDetail}`, () => {
      const crown = crownGeometry(id, round, lowDetail);
      return lowDetail || id === "rock" ? crown : mapBoardGrain(crown);
    });
    const coarse = () =>
      shape(`${id}:coarse`, () => {
        const crown = crownGeometry(id, COARSE_ROUND, false, true);
        return id === "rock" ? crown : mapBoardGrain(crown);
      });
    crowns.set(id, make(geometry, crownMat, count((l) => l.crown === id), lowDetail ? undefined : coarse));
  }

  const c = new Color();
  const used = new Map<InstancedMesh, number>();
  const slot = (mesh: InstancedMesh, lean: boolean, color?: string): Part => {
    const k = used.get(mesh) ?? 0;
    used.set(mesh, k + 1);
    if (color) mesh.setColorAt(k, c.set(color));
    return { mesh, k, lean };
  };
  // Each tree's instances, and their colours, set once.
  const partsOf: Part[][] = placements.map((t, i) => {
    const l = looks[i];
    const parts: Part[] = [];
    if (l.base && bases) parts.push(slot(bases, false));
    if (l.trunk === "wood" && trunks) parts.push(slot(trunks, true));
    if (l.trunk === "birch" && birchTrunks) parts.push(slot(birchTrunks, true, lowDetail ? BIRCH_BARK : undefined));
    if (l.trunk === "palm" && palmTrunks) parts.push(slot(palmTrunks, true));
    parts.push(slot(crowns.get(l.crown)!, true, l.palette[t.tint % l.palette.length]));
    if (l.apples && appleMesh) parts.push(slot(appleMesh, true, APPLE_REDS[t.tint % APPLE_REDS.length]));
    return parts;
  });

  const m = new Matrix4();
  const q = new Quaternion();
  const tilt = new Quaternion();
  const axis = new Vector3();
  const pos = new Vector3();
  const scl = new Vector3();
  const up = new Vector3(0, 1, 0);
  const hidden = new Matrix4();
  const upright = new Matrix4();
  const place: PlaceTrees = (spots) => {
    placements.forEach((t, i) => {
      const at = spots[i];
      const parts = partsOf[i];
      if (!at || (at.s ?? 1) <= 1e-3) {
        // Shrunk away where it stood (not at the origin, which would stretch the mesh's bounds there).
        hidden.makeScale(0, 0, 0).setPosition(t.x, t.y, t.z);
        for (const p of parts) p.mesh.setMatrixAt(p.k, hidden);
        return;
      }
      pos.set(at.x, at.y, at.z);
      scl.setScalar(t.scale * (at.s ?? 1));
      q.setFromAxisAngle(up, t.yaw);
      upright.compose(pos, q, scl);
      axis.set(Math.cos(t.leanDir), 0, Math.sin(t.leanDir));
      tilt.setFromAxisAngle(axis, t.lean);
      q.premultiply(tilt);
      m.compose(pos, q, scl);
      for (const p of parts) p.mesh.setMatrixAt(p.k, p.lean ? m : upright);
    });
    for (const mesh of meshes) {
      mesh.instanceMatrix.needsUpdate = true;
      mesh.computeBoundingSphere();
    }
  };
  place(placements);
  group.userData.place = place;
  if (swaps.length > 0) {
    let isCoarse = false;
    const setCoarse: SetCoarse = (on) => {
      if (on === isCoarse) return false;
      isCoarse = on;
      for (const s of swaps) s.mesh.geometry = on ? s.coarse : s.full;
      return true;
    };
    group.userData.setCoarse = setCoarse;
  }
  // (A tile of scenery over the open sea may have no trees.)
  if (meshes.length > 0) group.add(...meshes);
  return group;
}

/**
 * Draw a set of trees in their coarse shapes (`on`) or their full ones; true if that changed anything. The coarse
 * shapes are the same lathe profiles and spheres round in fewer steps (`COARSE_ROUND` for 14), in the same materials
 * and instances: a far tile's trees, drawn only where an 8-sided crown is within about half a pixel of a round one
 * (`TREE_COARSE_REACH`). About half the triangles, in the shadow pass too.
 */
export type SetCoarse = (on: boolean) => boolean;
const COARSE_ROUND = 8;

/** One tile of trees as built (see `buildTiledTrees`): what it was built from, its draws, and where it last put them. */
export interface TreeTile {
  sig: number;
  group: Group;
  place: PlaceTrees;
  last: (TreeAt | null)[];
}

/** Tiles of trees nearer the camera than this (mm) are drawn plot by plot (see `buildTiledTrees`). */
const TREE_SPLIT_REACH = 3000;
/**
 * Tiles of trees further than this (mm) are drawn in their coarse shapes (`SetCoarse`). A ball crown (19 mm round) in 8
 * steps strays from a circle by under 1.5 mm; at this distance a millimetre is under half a pixel on a phone held
 * upright (30° of view over 1,700 px; 0.7 px on a 2,400 px tall one), so under a pixel.
 */
export const TREE_COARSE_REACH = 6500;

/**
 * Trees as `buildTrees`, but a set of draws per tile (see `tiles.ts`), so trees out of view are skipped. The group's
 * `userData.place` takes one spot per placement, in order, as for `buildTrees`, and moves only the tiles whose trees
 * moved. Tiles in `reuse` whose trees are the same are kept rather than built again (taken out of their old group);
 * `reuse` is left holding this build's tiles. `extra` adds something per tile (such as contact shadows).
 */
export function buildTiledTrees(
  placements: readonly TreePlacement[],
  mats: Materials,
  lowDetail = false,
  reuse: Map<number, TreeTile> = new Map(),
  extra?: (trees: readonly TreePlacement[]) => Object3D | null,
): Group {
  const group = new Group();
  const kept = new Map<number, TreeTile>();
  const tiles = [...byTile(placements.map((t, i) => ({ t, i })), ({ t }) => t)].map(([key, list]) => {
    const trees = list.map(({ t }) => t);
    let sig = 0x811c9dc5;
    for (const t of trees) sig = Math.imul(sig ^ Math.round(t.x * 10) ^ Math.imul(Math.round(t.z * 10), 31) ^ Math.round(t.y), 0x01000193);
    let tile = reuse.get(key);
    if (!tile || tile.sig !== sig) {
      // Close up, a set per plot, each culled on its own (a close view takes in only a plot or two); further off, the
      // same trees as one set for the whole tile, in fewer draws (see `cullTiles`). Both in full: they look the same.
      const places: PlaceTrees[] = [];
      const near = new Group();
      for (const plot of byTile(trees.map((t, k) => ({ t, k })), ({ t }) => t, PLOT_WIDTH, PLOT_DEPTH).values()) {
        const pg = buildTrees(plot.map(({ t }) => t), mats, lowDetail);
        setCullBox(pg, plot.map(({ t }) => t), plot.reduce((top, { t }) => Math.max(top, t.y + 150 * t.scale), 0));
        near.add(pg);
        const placeIt = pg.userData.place as PlaceTrees;
        const ks = plot.map(({ k }) => k);
        places.push((spots) => placeIt(ks.map((k) => spots[k])));
      }
      const g = new Group();
      g.add(near);
      const far = buildTrees(trees, mats, lowDetail, true);
      far.visible = false;
      g.add(far);
      g.userData.lod = { near, far };
      if (far.userData.setCoarse) g.userData.coarse = { reach: TREE_COARSE_REACH, set: far.userData.setCoarse as SetCoarse };
      g.userData.lodReach = TREE_SPLIT_REACH;
      places.push(far.userData.place as PlaceTrees);
      const more = extra?.(trees);
      if (more) g.add(more);
      // Trees are under 120 mm tall (a little more for big scenery ones), and step up to 144 mm aside.
      setCullBox(g, trees, trees.reduce((top, t) => Math.max(top, t.y + 150 * t.scale), 0));
      const place: PlaceTrees = (spots) => {
        for (const p of places) p(spots);
      };
      tile = { sig, group: g, place, last: trees.map((t) => ({ x: t.x, y: t.y, z: t.z, s: 1 })) };
    }
    kept.set(key, tile);
    group.add(tile.group);
    return { indices: list.map(({ i }) => i), tile };
  });
  reuse.clear();
  for (const [k, t] of kept) reuse.set(k, t);
  const same = (a: TreeAt | null, b: TreeAt | null) => a === b || (!!a && !!b && a.x === b.x && a.y === b.y && a.z === b.z && (a.s ?? 1) === (b.s ?? 1));
  const place: PlaceTrees = (spots) => {
    for (const { indices, tile } of tiles) {
      const mine = indices.map((i) => spots[i]);
      if (mine.length === tile.last.length && mine.every((s, k) => same(s, tile.last[k]))) continue;
      tile.place(mine);
      tile.last = mine.map((s) => (s ? { ...s } : null));
    }
  };
  group.userData.place = place;
  return group;
}
