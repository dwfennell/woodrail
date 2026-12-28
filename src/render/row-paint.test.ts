import { Color, MeshStandardMaterial, type BatchedMesh, type DataTexture } from "three";
import { describe, expect, it } from "vitest";
import type { Prop } from "../props/store";
import { ROW_SLOTS } from "../props/rows";
import type { Materials } from "./materials";
import { drawnKey, PropLibrary } from "./props/library";
import { PropsView } from "./props/props-view";
import { withRowColours } from "./row-paint";

/** Lacquers that fold into one vertex-coloured paint, as the game's do. */
function stubMaterials(): { mats: Materials; paint: MeshStandardMaterial } {
  const paint = withRowColours(new MeshStandardMaterial({ vertexColors: true }));
  const other = new MeshStandardMaterial();
  const lacquer = (c: string) => {
    const m = new MeshStandardMaterial({ color: new Color(c) });
    m.userData.paintColor = c;
    return m;
  };
  return { paint, mats: new Proxy({ lacquer, paint } as unknown as Materials, { get: (t, k) => (k in t ? t[k as keyof Materials] : other) }) };
}

const row = (id: number, variant: number): Prop => ({ id, asset: "row-pair-a", x: id * 100, z: 0, heading: 0, y: 0, variant });
const variants = (paint: MeshStandardMaterial) => (paint.userData.rowVariants as { value: DataTexture | null }).value?.image.data as Uint8Array;

describe("rows coloured as they're drawn", () => {
  it("keep one model for every colour, each instance with its own variant, through growth, repainting and removal", async () => {
    const { mats, paint } = stubMaterials();
    const lib = new PropLibrary(mats);
    await lib.load(drawnKey("row-pair-a", 0));
    const view = new PropsView(lib);
    const props = new Map<number, Prop>();
    // (More than the batch's first room, 64: it grows, and the lookup with it.)
    for (let id = 1; id <= 150; id++) props.set(id, row(id, id % 32));
    const store = { version: 1, get: (id: number) => props.get(id), all: () => props.values() };
    view.sync(store);
    const mesh = view.group.children.find((b) => (b as BatchedMesh).material === paint) as BatchedMesh;
    const check = () => {
      const seen = new Set<number>();
      for (let i = 0; i < 400; i++) {
        const p = props.get(view.propAt(mesh, i));
        if (!p) continue;
        seen.add(p.id);
        expect(variants(paint)[i], `prop ${p.id}`).toBe(p.variant);
      }
      expect(seen.size).toBe(props.size);
      expect(new Set([...seen.keys()].map((_, i) => i).filter((i) => view.propAt(mesh, i) > 0).map((i) => mesh.getGeometryIdAt(i))).size).toBe(1);
    };
    check();
    // One repainted, one gone, and another in its place.
    props.set(5, row(5, 31));
    props.delete(7);
    props.set(200, row(200, 12));
    store.version++;
    view.sync(store);
    check();
    view.dispose();
    expect(variants(paint)).toBeUndefined();
  });

  it("draw from a model in the stand-in colours, exact enough for the shader to know them", async () => {
    const { mats, paint } = stubMaterials();
    const lib = new PropLibrary(mats);
    for (const [slot, hex] of Object.entries(ROW_SLOTS)) {
      // (A landmark's roof is in the shingled stand-in, a house's in the smooth one.)
      const model = (await lib.load(drawnKey(slot === "tiles" ? "row-church" : "row-pair-a", 9)))!;
      const colour = model.parts.find((p) => p.material === paint)!.geometry.getAttribute("color");
      const c = new Color(hex);
      let found = false;
      for (let i = 0; i < colour.count && !found; i++) found = Math.max(Math.abs(colour.getX(i) - c.r), Math.abs(colour.getY(i) - c.g), Math.abs(colour.getZ(i) - c.b)) < 0.0005;
      expect(found, slot).toBe(true);
    }
  });
});
