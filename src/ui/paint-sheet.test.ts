import { afterEach, describe, expect, it, vi } from "vitest";
import { PAINT_COLOURS } from "../game/paint-shop";
import { Progress } from "../game/progress";
import { FakeDocument, type FakeElement } from "./fake-dom";
import { PAINT_COLOUR_NAMES, PaintSheet } from "./paint-sheet";

describe("your own colours at the paint shop", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("each have a name of their own", () => {
    expect(Object.keys(PAINT_COLOUR_NAMES)).toEqual(PAINT_COLOURS);
    expect(new Set(Object.values(PAINT_COLOUR_NAMES)).size).toBe(PAINT_COLOURS.length);
  });

  it("say it, not their code, in the tooltip and to a screen reader", () => {
    const page = new FakeDocument();
    vi.stubGlobal("document", Object.assign(page, { body: page.createElement("body") }));
    const sheet = new PaintSheet({ paint: () => false, progress: () => Progress.fresh(), liveryOf: () => "", nameOf: () => "Tansy", ownOpen: () => true, wagonsOf: () => [], pots: () => 0, paintOwn: () => false });
    sheet.show(1);
    const grid = (sheet.root as unknown as FakeElement).all().filter((e) => e.classList.contains("paint-colour"));
    expect(grid).toHaveLength(PAINT_COLOURS.length);
    for (const b of grid) {
      expect(b.title).toMatch(/^[A-Z][a-z ]+$/);
      expect(b.getAttribute("aria-label")).toBe(`Body: ${b.title}`);
    }
  });
});
