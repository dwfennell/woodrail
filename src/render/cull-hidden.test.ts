import { BoxGeometry } from "three";
import { describe, expect, it } from "vitest";
// @ts-expect-error (a build script, plain JS)
import { hidden as hiddenJs, solidsOf as solidsJs } from "../../tools/blender/cull-hidden.mjs";

type Tri = number[];
const hidden = hiddenJs as (t: Tri, solids: unknown[]) => boolean;
const solidsOf = solidsJs as (tris: Tri[]) => unknown[];

function box(w: number, h: number, d: number, x: number, y: number, z: number): Tri[] {
  const p = new BoxGeometry(w, h, d).translate(x, y, z).toNonIndexed().getAttribute("position");
  return Array.from({ length: p.count / 3 }, (_, t) => Array.from({ length: 9 }, (_, i) => p.array[t * 9 + i]));
}

/** The models' build leaves out what's buried (`tools/blender/cull-hidden.mjs`): only what no one can see. */
describe("hidden faces left out of the models", () => {
  const wall = box(40, 20, 10, 0, 10, 0);

  it("takes a frame's back, sunk in its wall, and nothing else of it", () => {
    // Its back 0.4 mm into the wall's front (z = 5), the rest standing off it.
    const frame = box(6, 8, 1.4, 0, 10, 5.3);
    const gone = frame.filter((t) => hidden(t, solidsOf([...wall, ...frame])));
    expect(gone).toHaveLength(2);
    for (const t of gone) expect([t[2], t[5], t[8]].every((z) => Math.abs(z - 4.6) < 1e-6)).toBe(true);
    expect(wall.filter((t) => hidden(t, solidsOf([...wall, ...frame])))).toHaveLength(0);
  });

  it("keeps a face that's only partly covered, or flush with another's", () => {
    const half = box(6, 8, 1.4, 20, 10, 5.3); // half past the wall's end
    expect(half.filter((t) => hidden(t, solidsOf([...wall, ...half])))).toHaveLength(0);
    const flush = box(6, 8, 2, 0, 10, 4); // its front in the wall's own plane: drawn, so kept
    const kept = flush.filter((t) => !hidden(t, solidsOf([...wall, ...flush])));
    expect(kept).toHaveLength(2);
  });

  it("hides nothing behind what isn't solid", () => {
    const sheet = wall.slice(0, 11);
    const inner = box(2, 2, 2, 0, 10, 0);
    expect(solidsOf(sheet)).toHaveLength(0);
    expect(inner.filter((t) => hidden(t, solidsOf([...sheet, ...inner])))).toHaveLength(0);
  });
});
