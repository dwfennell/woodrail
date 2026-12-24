// Leaves out the triangles nobody can ever see: those wholly inside another solid part of the same model (the back of a
// window frame sunk in its wall, a chimney's foot in its roof). The carved models are made of hundreds of blocks set
// into each other, and each block's buried faces cost as much to keep and draw as its front.
//
//   node tools/blender/cull-hidden.mjs tools/blender/out/<set>.glb …      (in place, between Blender and gltfpack)
//
// Only parts that hold still count, as what hides and as what's hidden: a pivot's (`<model>|<part>|<n>`), a wheel, lamp,
// door, heap of coal or slab of track may turn, open or be left out. Only the index changes; gltfpack then drops the
// vertices no triangle uses.
import { readFileSync, writeFileSync } from "node:fs";
import { pathToFileURL } from "node:url";

const MOVES = /\||^(wheel_|lamp|door_|coal|slab)/;
/** How far off its face a triangle's sight is tested (mm): less than a part's step from its neighbour (0.1). */
const NUDGE = 0.04;
/** Two skew directions: a point is inside a solid only if both rays leave it an odd number of times. */
const RAYS = [[0.5377, 0.7913, 0.2909], [-0.4231, 0.3617, 0.8307]];

/** Column-major local matrix of a glTF node. */
function local(n) {
  if (n.matrix) return n.matrix;
  const [x, y, z, w] = n.rotation ?? [0, 0, 0, 1];
  const [a, b, c] = n.scale ?? [1, 1, 1];
  const [tx, ty, tz] = n.translation ?? [0, 0, 0];
  return [
    (1 - 2 * (y * y + z * z)) * a, 2 * (x * y + z * w) * a, 2 * (x * z - y * w) * a, 0,
    2 * (x * y - z * w) * b, (1 - 2 * (x * x + z * z)) * b, 2 * (y * z + x * w) * b, 0,
    2 * (x * z + y * w) * c, 2 * (y * z - x * w) * c, (1 - 2 * (x * x + y * y)) * c, 0,
    tx, ty, tz, 1,
  ];
}
function times(a, b) {
  const o = new Array(16).fill(0);
  for (let c = 0; c < 4; c++) for (let r = 0; r < 4; r++) for (let k = 0; k < 4; k++) o[c * 4 + r] += a[k * 4 + r] * b[c * 4 + k];
  return o;
}

/**
 * The closed solids in some triangles (`tris`: nine numbers each): joined where they share corners, kept if every edge
 * is shared by an even number of triangles. Each its triangles and its box.
 */
export function solidsOf(tris) {
  const ids = new Map();
  const parent = [];
  const find = (i) => {
    while (parent[i] !== i) i = parent[i] = parent[parent[i]];
    return i;
  };
  const corner = (x, y, z) => {
    const k = `${Math.round(x * 2000)},${Math.round(y * 2000)},${Math.round(z * 2000)}`;
    let id = ids.get(k);
    if (id === undefined) {
      ids.set(k, (id = parent.length));
      parent.push(id);
    }
    return id;
  };
  const corners = tris.map((t) => [corner(t[0], t[1], t[2]), corner(t[3], t[4], t[5]), corner(t[6], t[7], t[8])]);
  for (const [a, b, c] of corners) {
    parent[find(b)] = find(a);
    parent[find(c)] = find(a);
  }
  const groups = new Map();
  corners.forEach((c, i) => {
    const r = find(c[0]);
    let g = groups.get(r);
    if (!g) groups.set(r, (g = { tris: [], edges: new Map() }));
    g.tris.push(tris[i]);
    for (const [a, b] of [[c[0], c[1]], [c[1], c[2]], [c[2], c[0]]]) {
      if (a === b) continue;
      const k = a < b ? `${a},${b}` : `${b},${a}`;
      g.edges.set(k, (g.edges.get(k) ?? 0) + 1);
    }
  });
  const out = [];
  for (const g of groups.values()) {
    if ([...g.edges.values()].some((n) => n % 2)) continue;
    const box = [Infinity, Infinity, Infinity, -Infinity, -Infinity, -Infinity];
    for (const t of g.tris) for (let i = 0; i < 9; i++) {
      box[i % 3] = Math.min(box[i % 3], t[i]);
      box[3 + (i % 3)] = Math.max(box[3 + (i % 3)], t[i]);
    }
    out.push({ tris: g.tris, box });
  }
  return out;
}

/** Does a ray from `p` along `d` go through triangle `t` (Möller and Trumbore)? */
function crosses(p, d, t) {
  const e1 = [t[3] - t[0], t[4] - t[1], t[5] - t[2]];
  const e2 = [t[6] - t[0], t[7] - t[1], t[8] - t[2]];
  const h = [d[1] * e2[2] - d[2] * e2[1], d[2] * e2[0] - d[0] * e2[2], d[0] * e2[1] - d[1] * e2[0]];
  const det = e1[0] * h[0] + e1[1] * h[1] + e1[2] * h[2];
  if (Math.abs(det) < 1e-12) return false;
  const s = [p[0] - t[0], p[1] - t[1], p[2] - t[2]];
  const u = (s[0] * h[0] + s[1] * h[1] + s[2] * h[2]) / det;
  if (u < 0 || u > 1) return false;
  const q = [s[1] * e1[2] - s[2] * e1[1], s[2] * e1[0] - s[0] * e1[2], s[0] * e1[1] - s[1] * e1[0]];
  const v = (d[0] * q[0] + d[1] * q[1] + d[2] * q[2]) / det;
  if (v < 0 || u + v > 1) return false;
  return (e2[0] * q[0] + e2[1] * q[1] + e2[2] * q[2]) / det > 0;
}
const inBox = (p, b) => p[0] > b[0] && p[1] > b[1] && p[2] > b[2] && p[0] < b[3] && p[1] < b[4] && p[2] < b[5];
const inside = (p, solid) => inBox(p, solid.box) && RAYS.every((d) => solid.tris.reduce((n, t) => n + (crosses(p, d, t) ? 1 : 0), 0) % 2 === 1);

/** Is triangle `t` (counter-clockwise from outside) wholly inside one of the solids, seen from just off its face? */
export function hidden(t, solids) {
  const e1 = [t[3] - t[0], t[4] - t[1], t[5] - t[2]];
  const e2 = [t[6] - t[0], t[7] - t[1], t[8] - t[2]];
  const n = [e1[1] * e2[2] - e1[2] * e2[1], e1[2] * e2[0] - e1[0] * e2[2], e1[0] * e2[1] - e1[1] * e2[0]];
  const l = Math.hypot(...n);
  if (l < 1e-9) return false;
  // Points over the face, right into its corners: a long triangle may dip in and out of a solid with a hollow.
  const at = [];
  for (let i = 0; i <= 6; i++) for (let j = 0; j <= 6 - i; j++) {
    const a = 0.002 + 0.994 * (i / 6), b = 0.002 + 0.994 * (j / 6), c = 1 - a - b;
    at.push([0, 1, 2].map((k) => a * t[k] + b * t[3 + k] + c * t[6 + k] + (n[k] / l) * NUDGE));
  }
  return solids.some((s) => at.every((p) => inBox(p, s.box)) && at.every((p) => inside(p, s)));
}

/** A .glb without its hidden triangles: [the new file, triangles before, triangles after]. */
export function cullHidden(glb) {
  const out = Buffer.from(glb);
  const jsonLength = out.readUInt32LE(12);
  const g = JSON.parse(out.subarray(20, 20 + jsonLength).toString());
  const bin = 20 + jsonLength + 8;
  const at = (a) => bin + (g.bufferViews[a.bufferView].byteOffset ?? 0) + (a.byteOffset ?? 0);
  let before = 0;
  let after = 0;
  const uses = new Map();
  for (const n of g.nodes) if (n.mesh !== undefined) uses.set(n.mesh, (uses.get(n.mesh) ?? 0) + 1);
  const indexUses = new Map();
  for (const m of g.meshes) for (const p of m.primitives) indexUses.set(p.indices, (indexUses.get(p.indices) ?? 0) + 1);
  for (const root of g.scenes[g.scene ?? 0].nodes) {
    const parts = [];
    const visit = (i, m, moves) => {
      const n = g.nodes[i];
      const still = !moves && !(i !== root && MOVES.test(n.name ?? ""));
      const world = times(m, local(n));
      if (n.mesh !== undefined) for (const p of g.meshes[n.mesh].primitives) {
        const ix = g.accessors[p.indices];
        before += ix.count / 3;
        if (!still || uses.get(n.mesh) > 1 || indexUses.get(p.indices) > 1) {
          after += ix.count / 3;
          continue;
        }
        const pos = g.accessors[p.attributes.POSITION];
        const stride = g.bufferViews[pos.bufferView].byteStride ?? 12;
        const size = ix.componentType === 5125 ? 4 : 2;
        const read = (k) => (size === 4 ? out.readUInt32LE(at(ix) + k * 4) : out.readUInt16LE(at(ix) + k * 2));
        const tris = [];
        const index = [];
        for (let k = 0; k < ix.count; k += 3) {
          const t = [];
          for (let c = 0; c < 3; c++) {
            const v = read(k + c);
            index.push(v);
            const o = at(pos) + v * stride;
            const x = out.readFloatLE(o), y = out.readFloatLE(o + 4), z = out.readFloatLE(o + 8);
            for (let r = 0; r < 3; r++) t.push(world[r] * x + world[4 + r] * y + world[8 + r] * z + world[12 + r]);
          }
          tris.push(t);
        }
        parts.push({ ix, size, tris, index });
      }
      for (const c of n.children ?? []) visit(c, world, !still);
    };
    visit(root, [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1], false);
    const solids = parts.flatMap((p) => solidsOf(p.tris));
    for (const { ix, size, tris, index } of parts) {
      let kept = tris.map((t, i) => i).filter((i) => !hidden(tris[i], solids));
      // (A mesh with nothing left would be an empty accessor: keep one.)
      if (kept.length === 0) kept = [0];
      kept.forEach((i, k) => {
        for (let c = 0; c < 3; c++) {
          const o = at(ix) + (k * 3 + c) * size;
          if (size === 4) out.writeUInt32LE(index[i * 3 + c], o);
          else out.writeUInt16LE(index[i * 3 + c], o);
        }
      });
      ix.count = kept.length * 3;
      delete ix.min;
      delete ix.max;
      after += kept.length;
    }
  }
  const json = Buffer.from(JSON.stringify(g));
  const padded = Buffer.concat([json, Buffer.alloc((4 - (json.length % 4)) % 4, 0x20)]);
  const head = Buffer.from(out.subarray(0, 20));
  head.writeUInt32LE(padded.length, 12);
  const rest = out.subarray(20 + jsonLength);
  head.writeUInt32LE(20 + padded.length + rest.length, 8);
  return [Buffer.concat([head, padded, rest]), before, after];
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  for (const file of process.argv.slice(2)) {
    const [glb, before, after] = cullHidden(readFileSync(file));
    writeFileSync(file, glb);
    console.log(`${file}: ${before} triangles, ${after} once the hidden are out (−${Math.round((1 - after / before) * 100)}%)`);
  }
}
