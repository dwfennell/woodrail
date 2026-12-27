import { afterEach, describe, expect, it, vi } from "vitest";
import { FakeDocument, type FakeElement } from "./fake-dom";
import { LinesView, type LineRow } from "./lines-view";

const row = (id: number, health: LineRow["health"]): LineRow => ({ id, name: `Line ${id}`, colour: "#2f6db5", stops: ["Larkfield", "Pinehill"], trains: 1, carries: "", health, healthWords: health, loads: "" });

describe("the Lines list", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("keeps a keyboard on its line's row as another line's words change", () => {
    const page = new FakeDocument();
    vi.stubGlobal("document", page);
    vi.stubGlobal("window", { addEventListener: () => {} });
    const view = new LinesView(document.createElement("div"), { open: () => {}, turnRound: () => {}, newLine: () => {}, close: () => {} });
    view.setOpen(true);
    view.show([row(1, "moving"), row(2, "moving"), row(3, "moving")]);
    const second = (view.root as unknown as FakeElement).all().find((e) => e.dataset.line === "2")!;
    second.focus();
    // (Stuck lines come first: the rows change places too.)
    view.show([row(1, "moving"), row(2, "moving"), row(3, "stuck")]);
    expect(page.activeElement?.dataset.line).toBe("2");
    expect(page.activeElement).not.toBe(second);
  });
});
