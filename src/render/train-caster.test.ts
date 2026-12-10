import { BoxGeometry, BufferAttribute, type BufferGeometry } from "three";
import { describe, expect, it } from "vitest";
import { swapIndex } from "./train-models";

/** What three's own dispose listener (WebGLGeometries) frees: the index and attributes on the geometry then. */
function threeFrees(g: BufferGeometry): unknown[][] {
  const freed: unknown[][] = [];
  g.addEventListener("dispose", () => freed.push([g.index, ...Object.values(g.attributes)]));
  return freed;
}

describe("swapIndex (a car's shadow stand-in simplified after upload)", () => {
  it("frees the old index alone, keeping the vertices (drawn-only: they can't be uploaded again)", () => {
    const g = new BoxGeometry(1, 1, 1);
    const old = g.index;
    const attributes = { ...g.attributes };
    const freed = threeFrees(g);
    const next = new BufferAttribute(new Uint16Array([0, 1, 2]), 1);
    let swapping = false;
    const seen: boolean[] = [];
    g.addEventListener("dispose", () => seen.push(swapping));
    swapIndex(g, next, (on) => (swapping = on));
    expect(freed).toEqual([[old]]);
    expect(seen).toEqual([true]);
    expect(g.index).toBe(next);
    expect(g.attributes).toEqual(attributes);
    for (const name of Object.keys(attributes)) expect(g.getAttribute(name)).toBe(attributes[name]);
  });

  it("frees nothing when there was no index", () => {
    const g = new BoxGeometry(1, 1, 1).toNonIndexed();
    const freed = threeFrees(g);
    swapIndex(g, new BufferAttribute(new Uint16Array([0, 1, 2]), 1));
    expect(freed).toEqual([]);
  });
});
