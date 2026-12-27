import { describe, expect, it } from "vitest";
import { CARD_MOVED_MS, type CardButton, MovedButtons } from "./moved-buttons";

const button = (text: string, top: number, width = 100): CardButton & { top: number } => ({
  className: "chip",
  textContent: text,
  top,
  getBoundingClientRect() {
    return { left: 20, top: this.top, width };
  },
});

describe("MovedButtons: which taps on a card come too soon after its button moved", () => {
  const card = {};

  it("drops a tap on a button that has just come up or moved, till CARD_MOVED_MS later", () => {
    const m = new MovedButtons();
    const b = button("Upgrade", 100);
    m.note(card, [b], 1000);
    expect(m.justMoved(b, 1010)).toBe(true);
    expect(m.justMoved(b, 1000 + CARD_MOVED_MS)).toBe(false);
    m.note(card, [b], 2000);
    expect(m.justMoved(b, 2010)).toBe(false);
    b.top = 130;
    m.note(card, [b], 3000);
    expect(m.justMoved(b, 3010)).toBe(true);
  });

  it("counts a tap on a button drawn again where it stood", () => {
    const m = new MovedButtons();
    m.note(card, [button("Station", 100), button("Upgrade", 200)], 1000);
    const again = button("Upgrade", 200);
    m.note(card, [button("Station", 100), again], 2000);
    expect(m.justMoved(again, 2010)).toBe(false);
  });

  it("drops one drawn again elsewhere, or where another button (or another card's) stood", () => {
    const m = new MovedButtons();
    m.note(card, [button("Station", 100), button("Upgrade", 200)], 1000);
    const moved = button("Upgrade", 230);
    const other = button("Demolish", 200);
    m.note(card, [moved, other], 2000);
    expect(m.justMoved(moved, 2010)).toBe(true);
    expect(m.justMoved(other, 2010)).toBe(true);
    const elsewhere = button("Station", 100);
    m.note({}, [elsewhere], 3000);
    expect(m.justMoved(elsewhere, 3010)).toBe(true);
  });
});
