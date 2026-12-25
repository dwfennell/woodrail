import type { BufferGeometry } from "three";

/**
 * A block's wood grain at its real size: its uv in mm (as the beech map's repeat expects), laid by the way each face
 * looks, the grain along the block's x (or its z, for an end). For three's own boxes, whose uv spans 0 to 1 a face, so
 * the whole face was one speck of the map: plain, however close. Call it before the block is turned into place.
 */
export function woodUv(g: BufferGeometry, alongZ = false): BufferGeometry {
  const p = g.getAttribute("position");
  const n = g.getAttribute("normal");
  const uv = g.getAttribute("uv");
  for (let i = 0; i < p.count; i++) {
    const nx = Math.abs(n.getX(i)), ny = Math.abs(n.getY(i)), nz = Math.abs(n.getZ(i));
    const x = p.getX(i), y = p.getY(i), z = p.getZ(i);
    if (ny >= nx && ny >= nz) uv.setXY(i, alongZ ? z : x, alongZ ? x : z);
    else if (nz >= nx) uv.setXY(i, x, y);
    else uv.setXY(i, z, y);
  }
  return g;
}
