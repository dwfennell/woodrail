import { BufferAttribute, BufferGeometry, type Color, InstancedMesh, type Material, Matrix3, type Matrix4 } from "three";

/**
 * Many instances of a few shapes baked into one geometry, in world space: one draw (a draw per material group) where
 * they took one per shape. For a tile's far track (`TrackView`: drawn small, a few hundred triangles a piece, a mesh a
 * kind of piece a tile was a third of a far frame's draw calls) and its shadow casters.
 */
export interface MergePart {
  geometry: BufferGeometry;
  /** Each instance's matrix (a rotation and a move: normals turn by it as they are). */
  matrices: readonly Matrix4[];
  /** Each instance's colour, for `colours`. */
  colours?: readonly Color[];
}

/**
 * Bake `parts` into one geometry: positions (and normals and uvs where `full`), the instances' colours as a 16-bit
 * `instanceColor` attribute per vertex where `full` (drawn by `mergedMesh`), its index grouped by material (each group
 * of the parts' geometries keeps its `materialIndex`; a part with no groups is all of material 0). Not `full`: only
 * positions, one group (a shadow caster: depth only), and normals as bytes left zero, unread by the depth pass, there
 * so it's drawn by the depth program the instanced casters were (not one more to compile).
 */
export function mergeInstances(parts: readonly MergePart[], full: boolean): BufferGeometry {
  let vertices = 0;
  for (const { geometry: g, matrices } of parts) vertices += g.attributes.position.count * matrices.length;
  const position = new Float32Array(vertices * 3);
  // (A caster's normals aren't read by the depth pass, only there: bytes, left zero, not worked out.)
  const normal = full ? new Float32Array(vertices * 3) : new Int8Array(vertices * 3);
  const uv = full ? new Float32Array(vertices * 2) : null;
  const colour = full ? new Uint16Array(vertices * 3) : null;
  // Index runs by material: how many each takes, then where each starts.
  const perMaterial: number[] = [];
  const groupsOf = (g: BufferGeometry) => (g.groups.length > 0 ? g.groups : [{ start: 0, count: g.index ? g.index.count : g.attributes.position.count, materialIndex: 0 }]);
  for (const { geometry: g, matrices } of parts) {
    for (const gr of groupsOf(g)) {
      const k = full ? (gr.materialIndex ?? 0) : 0;
      perMaterial[k] = (perMaterial[k] ?? 0) + gr.count * matrices.length;
    }
  }
  const starts: number[] = [];
  let at = 0;
  for (let k = 0; k < perMaterial.length; k++) {
    starts[k] = at;
    at += perMaterial[k] ?? 0;
  }
  const filled = starts.slice();
  const index = vertices > 65535 ? new Uint32Array(at) : new Uint16Array(at);
  const nm = new Matrix3();
  let base = 0;
  for (const { geometry: g, matrices, colours } of parts) {
    const pos = floats(g.attributes.position as BufferAttribute);
    const nor = full && g.attributes.normal ? floats(g.attributes.normal as BufferAttribute) : null;
    const tex = uv && g.attributes.uv ? floats(g.attributes.uv as BufferAttribute) : null;
    const n = g.attributes.position.count;
    const ix = g.index;
    const groups = groupsOf(g);
    for (let m = 0; m < matrices.length; m++) {
      const e = matrices[m].elements;
      const ne = nm.getNormalMatrix(matrices[m]).elements;
      for (let i = 0; i < n; i++) {
        const o = (base + i) * 3;
        const x = pos[i * 3];
        const y = pos[i * 3 + 1];
        const z = pos[i * 3 + 2];
        // (Rotations and moves only: no projective part to divide by.)
        position[o] = e[0] * x + e[4] * y + e[8] * z + e[12];
        position[o + 1] = e[1] * x + e[5] * y + e[9] * z + e[13];
        position[o + 2] = e[2] * x + e[6] * y + e[10] * z + e[14];
        if (nor) {
          const a = nor[i * 3];
          const b = nor[i * 3 + 1];
          const c = nor[i * 3 + 2];
          const nx = ne[0] * a + ne[3] * b + ne[6] * c;
          const ny = ne[1] * a + ne[4] * b + ne[7] * c;
          const nz = ne[2] * a + ne[5] * b + ne[8] * c;
          const l = Math.sqrt(nx * nx + ny * ny + nz * nz) || 1;
          normal[o] = nx / l;
          normal[o + 1] = ny / l;
          normal[o + 2] = nz / l;
        }
      }
      if (uv && tex) uv.set(tex, base * 2);
      if (colour) {
        const c = colours?.[m];
        const r = Math.round(Math.max(0, Math.min(1, c ? c.r : 1)) * 65535);
        const gg = Math.round(Math.max(0, Math.min(1, c ? c.g : 1)) * 65535);
        const b = Math.round(Math.max(0, Math.min(1, c ? c.b : 1)) * 65535);
        for (let i = 0; i < n; i++) {
          const o = (base + i) * 3;
          colour[o] = r;
          colour[o + 1] = gg;
          colour[o + 2] = b;
        }
      }
      const ia = ix ? (ix.array as ArrayLike<number>) : null;
      for (const gr of groups) {
        const k = full ? (gr.materialIndex ?? 0) : 0;
        let w = filled[k];
        for (let j = gr.start; j < gr.start + gr.count; j++) index[w++] = base + (ia ? ia[j] : j);
        filled[k] = w;
      }
      base += n;
    }
  }
  const out = new BufferGeometry();
  out.setAttribute("position", new BufferAttribute(position, 3));
  out.setAttribute("normal", new BufferAttribute(normal, 3, !full));
  if (uv) out.setAttribute("uv", new BufferAttribute(uv, 2));
  if (colour) out.setAttribute("instanceColor", new BufferAttribute(colour, 3, true));
  out.setIndex(new BufferAttribute(index, 1));
  if (full) for (let k = 0; k < perMaterial.length; k++) if (perMaterial[k]) out.addGroup(starts[k], perMaterial[k], k);
  out.computeBoundingSphere();
  out.computeBoundingBox();
  return out;
}

/** An attribute's values as plain floats, packed (a compact one's read back through its accessors). */
function floats(a: BufferAttribute): ArrayLike<number> {
  if (a.array instanceof Float32Array && !a.normalized && a.array.length === a.count * a.itemSize) return a.array;
  const out = new Float32Array(a.count * a.itemSize);
  for (let i = 0; i < a.count; i++) for (let c = 0; c < a.itemSize; c++) out[i * a.itemSize + c] = a.getComponent(i, c);
  return out;
}

/**
 * A merged geometry drawn as the instanced meshes it stands for: an instanced mesh of one instance (its matrix the
 * identity), its `instanceColor` the geometry's per-vertex colour (bound without a divisor, it's read per vertex). So
 * it draws with the same shader programs as they do (no new program to compile) and the same colours. Not picked
 * (the meshes it stands for are, hidden or not).
 */
export function mergedMesh(geometry: BufferGeometry, material: Material | Material[]): InstancedMesh {
  const mesh = new InstancedMesh(geometry, material, 1);
  const colour = geometry.getAttribute("instanceColor") as BufferAttribute | undefined;
  // (three binds `instanceColor` from the mesh, by its type: a plain attribute is per vertex.)
  if (colour) (mesh as unknown as { instanceColor: BufferAttribute }).instanceColor = colour;
  mesh.matrixAutoUpdate = false;
  mesh.raycast = () => {};
  mesh.computeBoundingSphere();
  return mesh;
}
