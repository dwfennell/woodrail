import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FakeDocument, type FakeElement } from "./fake-dom";
import type { HudHandlers } from "./hud";
import { TrainCards } from "./train-cards";

/** The engine card alone, over engines with names: `names` is what the game holds. */
function cards() {
  const names = new Map([
    [7, "Tansy"],
    [9, "Muffin"],
  ]);
  const h = {
    renameEngine: (id: number, raw: string) => {
      if (names.has(id)) names.set(id, raw.trim());
      return names.get(id) ?? "";
    },
  } as unknown as HudHandlers;
  const root = document.createElement("div");
  const host = { root, hideCards: () => (t.keepName(), (t.engineCard.hidden = true)), resized: () => {}, shown: () => {} };
  const t: TrainCards = new TrainCards(h, host);
  const card = t.engineCard as unknown as FakeElement;
  const title = card.find("engine-name");
  const input = card.find("engine-name-input");
  const open = (id: number) => t.showEngineCard(id, 0, false, names.get(id)!);
  const type = (s: string) => {
    title.fire("click");
    input.value = s;
  };
  return { names, title, input, open, type, host };
}

describe("an engine renamed on its card", () => {
  beforeEach(() => {
    vi.stubGlobal("document", new FakeDocument());
    vi.stubGlobal("window", { clearTimeout: () => {} });
  });
  afterEach(() => vi.unstubAllGlobals());

  it("keeps the name typed when a tap on empty ground puts the card away", () => {
    const c = cards();
    c.open(7);
    c.type("Rocket");
    c.host.hideCards();
    c.input.blur();
    expect([...c.names.values()]).toEqual(["Rocket", "Muffin"]);
  });

  it("gives the name to the engine it was typed on when another's card opens", () => {
    const c = cards();
    c.open(7);
    c.type("Rocket");
    c.open(9);
    c.input.blur();
    expect([...c.names.values()]).toEqual(["Rocket", "Muffin"]);
    expect(c.title.textContent).toBe("Muffin");
    expect(c.title.hidden).toBe(false);
  });

  it("shows the new name when the same engine's card opens again, and drops one given up with Esc", () => {
    const c = cards();
    c.open(7);
    c.type("Rocket");
    c.open(7);
    expect(c.title.textContent).toBe("Rocket");
    c.type("Zebra");
    c.input.fire("keydown", { key: "Escape" });
    c.host.hideCards();
    expect(c.names.get(7)).toBe("Rocket");
  });
});
