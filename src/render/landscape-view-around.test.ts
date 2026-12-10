import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { deserializeWorld, serializeWorld } from "../persist/save";
import { createWorld, keepLandForSale, landForSale, plotsAround, type World } from "../game/world";
import { loadBlenderModels } from "./blender-models";
import { createMaterials } from "./materials";
import { LandscapeView } from "./landscape-view";

// A canvas that draws nothing (the land's signs and badges are drawn on canvases): enough to build the view in Node.
beforeAll(async () => {
  await loadBlenderModels();
  const image = (w = 1, h = 1) => ({ width: w, height: h, data: new Uint8ClampedArray(w * h * 4) });
  const nothing = (): unknown => new Proxy(() => {}, { get: (_t, k) => (k === "data" ? new Uint8ClampedArray(4) : k === "width" ? 10 : nothing()), apply: () => nothing() });
  const ctx = new Proxy({}, { get: (_t, k) => (k === "getImageData" || k === "createImageData" ? image : nothing()) });
  vi.stubGlobal("document", { createElement: () => ({ width: 0, height: 0, getContext: () => ctx, style: {} }) });
});
afterAll(() => vi.unstubAllGlobals());

const again = (w: World): World => {
  const r = deserializeWorld(JSON.parse(JSON.stringify(serializeWorld(w))));
  if (!r.ok) throw new Error(r.error);
  return r.value;
};

describe("the land around, the same map set again", () => {
  it("is taken over by the new view: its plots' scenery and the countryside beyond aren't made again", () => {
    const mats = createMaterials(1, true);
    const w = createWorld(31);
    const all = plotsAround(w.landscape);
    const around = all.map((p) => ({ ...p, land: landForSale(w.landscape, p.px, p.pz) }));
    const first = new LandscapeView(w.landscape, mats, true);
    first.prepareBackdrop(all);
    for (const a of around) first.prepareAround(a);
    first.showAround(around, all);
    expect(first.aroundShownCount()).toBe(all.length);

    type Inside = { aroundParts: Map<number, unknown>; backdrop: unknown };
    const made = [...(first as unknown as Inside).aroundParts.values()];
    const backdrop = (first as unknown as Inside).backdrop;
    const loaded = again(w);
    expect(keepLandForSale(w.landscape, loaded.landscape)).toBe(true);
    const next = new LandscapeView(loaded.landscape, mats, true);
    expect(all.some((p) => next.aroundReady(p.px, p.pz))).toBe(false);
    next.adoptAround(first);
    first.dispose();
    // Every plot ready: nothing to make, only to show.
    expect(all.every((p) => next.aroundReady(p.px, p.pz))).toBe(true);
    next.showAround(
      all.map((p) => ({ ...p, land: landForSale(loaded.landscape, p.px, p.pz) })),
      all,
    );
    expect(next.aroundShownCount()).toBe(all.length);
    // The very scenery and countryside made for the first: nothing made again.
    const kept = [...(next as unknown as Inside).aroundParts.values()];
    expect(kept).toHaveLength(made.length);
    made.forEach((part, k) => expect(kept[k]).toBe(part));
    expect((next as unknown as Inside).backdrop).toBe(backdrop);
    next.dispose();
  });

  it("keeps what the new view draws already: nothing under its meshes is freed by taking the old one's over", () => {
    const mats = createMaterials(1, true);
    const w = createWorld(31);
    const first = new LandscapeView(w.landscape, mats, true);
    const next = new LandscapeView(again(w).landscape, mats, true);
    // (Freed under a mesh, a geometry is uploaded again when it's drawn, and three keeps it for good once it's let go.)
    const drawn = new Set<{ addEventListener: (t: "dispose", f: () => void) => void }>();
    next.group.traverse((o) => {
      const g = (o as { geometry?: { addEventListener: (t: "dispose", f: () => void) => void } }).geometry;
      if (g) drawn.add(g);
    });
    expect(drawn.size).toBeGreaterThan(0);
    let freed = 0;
    for (const g of drawn) g.addEventListener("dispose", () => freed++);
    next.adoptAround(first);
    first.dispose();
    expect(freed).toBe(0);
    next.dispose();
  });
});
