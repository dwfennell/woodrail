import { BufferAttribute, BufferGeometry, Mesh, type Material } from "three";
import { CELL, CORNER_RADIUS, CORNERS, forEachInPlot, hillsOf, type LandscapeGrid } from "../../landscape";
import { shadowLook } from "../shadow-strength";
import { BLOCK_GAP } from "./blocks";

/** Deep warm-forest felt shade (linear RGB) so contact grounding reads like pressed wool felt, not grey ink. */
const SHADE_R = 0.018;
const SHADE_G = 0.044;
const SHADE_B = 0.01;

/** Height of the grounding ribbon above the felt (below hem 0.25 and sand backing 0.8). */
const HILL_GROUNDING_Y = 0.18;

/** Hill-base skirt reach (mm): tucked slightly under the wooden block, pressing visibly into the felt. */
const HILL_TUCK = 1.5;
const HILL_MID = 5.0;
const HILL_REACH = 14.5;
const HILL_ALPHA = 0.42;

/** Mid-band alpha fraction (gives a soft falloff without a texture). */
const MID_FRAC = 0.42;

/** Builder for flat upward-facing RGBA vertex-colored grounding ribbons. */
class RibbonBuilder {
  private readonly pos: number[] = [];
  private readonly col: number[] = [];

  constructor(private readonly y: number) {}

  tri(ax: number, az: number, aA: number, bx: number, bz: number, bA: number, cx: number, cz: number, cA: number): void {
    // Enforce upward (+y) normal winding in right-handed XZ: (b - a) × (c - a) has y = (bz - az)*(cx - ax) - (bx - ax)*(cz - az).
    const crossY = (bz - az) * (cx - ax) - (bx - ax) * (cz - az);
    if (Math.abs(crossY) < 1e-6) return;
    if (crossY > 0) {
      this.vert(ax, az, aA);
      this.vert(bx, bz, bA);
      this.vert(cx, cz, cA);
    } else {
      this.vert(ax, az, aA);
      this.vert(cx, cz, cA);
      this.vert(bx, bz, bA);
    }
  }

  quad(
    ax: number, az: number, aA: number,
    bx: number, bz: number, bA: number,
    cx: number, cz: number, cA: number,
    dx: number, dz: number, dA: number,
  ): void {
    this.tri(ax, az, aA, bx, bz, bA, cx, cz, cA);
    this.tri(ax, az, aA, cx, cz, cA, dx, dz, dA);
  }

  /** Two-band fading quad from segment (a → b) along outward normals (nax, naz) and (nbx, nbz). */
  band(
    ax: number, az: number, nax: number, naz: number,
    bx: number, bz: number, nbx: number, nbz: number,
    tuck: number, mid: number, reach: number, alpha: number,
  ): void {
    const aMid = alpha * MID_FRAC;
    const ax0 = ax - nax * tuck;
    const az0 = az - naz * tuck;
    const bx0 = bx - nbx * tuck;
    const bz0 = bz - nbz * tuck;
    const ax1 = ax + nax * mid;
    const az1 = az + naz * mid;
    const bx1 = bx + nbx * mid;
    const bz1 = bz + nbz * mid;
    const ax2 = ax + nax * reach;
    const az2 = az + naz * reach;
    const bx2 = bx + nbx * reach;
    const bz2 = bz + nbz * reach;
    this.quad(ax0, az0, alpha, bx0, bz0, alpha, bx1, bz1, aMid, ax1, az1, aMid);
    this.quad(ax1, az1, aMid, bx1, bz1, aMid, bx2, bz2, 0, ax2, az2, 0);
  }

  private vert(x: number, z: number, a: number): void {
    this.pos.push(x, this.y, z);
    this.col.push(SHADE_R, SHADE_G, SHADE_B, a);
  }

  build(): BufferGeometry | null {
    if (this.pos.length === 0) return null;
    const g = new BufferGeometry();
    g.setAttribute("position", new BufferAttribute(new Float32Array(this.pos), 3));
    g.setAttribute("color", new BufferAttribute(new Float32Array(this.col), 4));
    g.computeBoundingSphere();
    return g;
  }
}

/**
 * Tight contact-grounding rim around every ground-level terraced hill block in `slots` that borders open felt,
 * so wooden blocks sit firmly pressed into the mat. One merged static mesh per tile, zero textures, zero per-frame work.
 */
export function buildHillGrounding(grid: LandscapeGrid, slots: readonly number[], material: Material): Mesh | null {
  const rb = new RibbonBuilder(HILL_GROUNDING_Y);
  const hills = hillsOf(grid);
  const half = CELL / 2 - BLOCK_GAP / 2;
  const alpha = HILL_ALPHA * shadowLook().contact;
  const aMid = alpha * MID_FRAC;

  const isOpen = (col: number, row: number): boolean => {
    const j = grid.index(col, row);
    return j !== -1 && grid.height[j] === 0;
  };

  for (const slot of slots) {
    forEachInPlot(slot, grid.plots[slot], (i, col, row) => {
      if (grid.height[i] === 0) return;
      const cx = grid.centreX(col);
      const cz = grid.centreZ(row);
      const corners = hills.blockCorners(col, row, 0);
      const openPx = isOpen(col + 1, row);
      const openNx = isOpen(col - 1, row);
      const openPz = isOpen(col, row + 1);
      const openNz = isOpen(col, row - 1);
      if (!openPx && !openNx && !openPz && !openNz) return;

      const bitAt = (sx: number, sz: number) => CORNERS.find((c) => c.sx === sx && c.sz === sz)!.bit;
      const rounded = (sx: number, sz: number) => (corners & bitAt(sx, sz)) !== 0;

      // Four cardinal exposed edges (trimmed back at rounded corners so the corner arc takes over cleanly).
      if (openPx) {
        const z0 = cz - half + (rounded(1, -1) ? CORNER_RADIUS : 0);
        const z1 = cz + half - (rounded(1, 1) ? CORNER_RADIUS : 0);
        rb.band(cx + half, z0, 1, 0, cx + half, z1, 1, 0, HILL_TUCK, HILL_MID, HILL_REACH, alpha);
      }
      if (openNx) {
        const z0 = cz - half + (rounded(-1, -1) ? CORNER_RADIUS : 0);
        const z1 = cz + half - (rounded(-1, 1) ? CORNER_RADIUS : 0);
        rb.band(cx - half, z1, -1, 0, cx - half, z0, -1, 0, HILL_TUCK, HILL_MID, HILL_REACH, alpha);
      }
      if (openPz) {
        const x0 = cx - half + (rounded(-1, 1) ? CORNER_RADIUS : 0);
        const x1 = cx + half - (rounded(1, 1) ? CORNER_RADIUS : 0);
        rb.band(x0, cz + half, 0, 1, x1, cz + half, 0, 1, HILL_TUCK, HILL_MID, HILL_REACH, alpha);
      }
      if (openNz) {
        const x0 = cx - half + (rounded(-1, -1) ? CORNER_RADIUS : 0);
        const x1 = cx + half - (rounded(1, -1) ? CORNER_RADIUS : 0);
        rb.band(x1, cz - half, 0, -1, x0, cz - half, 0, -1, HILL_TUCK, HILL_MID, HILL_REACH, alpha);
      }

      // Outer corners where two open edges meet (and the diagonal is open): smooth rounded or bevelled wrap.
      for (const { sx, sz, bit } of CORNERS) {
        const edgeX = sx > 0 ? openPx : openNx;
        const edgeZ = sz > 0 ? openPz : openNz;
        if (!edgeX || !edgeZ || !isOpen(col + sx, row + sz)) continue;
        // Start angle along x-axis (0 or π) toward z-axis (±π/2), sweeping 90° around the outer quadrant.
        const a0 = sx > 0 ? (sz > 0 ? 0 : (3 * Math.PI) / 2) : (sz > 0 ? Math.PI / 2 : Math.PI);
        const isRound = (corners & bit) !== 0;
        const steps = isRound ? 5 : 3;
        const ox = cx + sx * (isRound ? half - CORNER_RADIUS : half);
        const oz = cz + sz * (isRound ? half - CORNER_RADIUS : half);
        const rInner = isRound ? Math.max(0, CORNER_RADIUS - HILL_TUCK) : 0;
        const rMid = (isRound ? CORNER_RADIUS : 0) + HILL_MID;
        const rOuter = (isRound ? CORNER_RADIUS : 0) + HILL_REACH;
        for (let k = 0; k < steps; k++) {
          const t0 = a0 + (k / steps) * (Math.PI / 2);
          const t1 = a0 + ((k + 1) / steps) * (Math.PI / 2);
          const c0 = Math.cos(t0), s0 = Math.sin(t0);
          const c1 = Math.cos(t1), s1 = Math.sin(t1);
          if (rInner > 0) {
            rb.quad(
              ox + c0 * rInner, oz + s0 * rInner, alpha,
              ox + c1 * rInner, oz + s1 * rInner, alpha,
              ox + c1 * rMid, oz + s1 * rMid, aMid,
              ox + c0 * rMid, oz + s0 * rMid, aMid,
            );
          } else {
            rb.tri(ox, oz, alpha, ox + c1 * rMid, oz + s1 * rMid, aMid, ox + c0 * rMid, oz + s0 * rMid, aMid);
          }
          rb.quad(
            ox + c0 * rMid, oz + s0 * rMid, aMid,
            ox + c1 * rMid, oz + s1 * rMid, aMid,
            ox + c1 * rOuter, oz + s1 * rOuter, 0,
            ox + c0 * rOuter, oz + s0 * rOuter, 0,
          );
        }
      }
    });
  }

  const geometry = rb.build();
  if (!geometry) return null;
  const mesh = new Mesh(geometry, material);
  mesh.renderOrder = 1;
  mesh.name = "hill-grounding";
  return mesh;
}
