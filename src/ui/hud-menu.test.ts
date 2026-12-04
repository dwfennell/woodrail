import { describe, expect, it } from "vitest";
import { Hud } from "./hud";

/** The ☰ menu's opening, without a page: a Hud with only what `toggleMenu` touches. */
function menuHud(): { hud: Hud; menu: { hidden: boolean; scrollTop: number } } {
  const menu = { hidden: true, scrollTop: 0 };
  const hud = Object.create(Hud.prototype) as Hud;
  Object.assign(hud, {
    menu,
    mapCodeItem: { textContent: "" },
    handlers: { mapCode: () => "7" },
    toastEl: { classList: { contains: () => false } },
  });
  return { hud, menu };
}

describe("the ☰ menu", () => {
  it("opens at its top, though it was left scrolled down (to Report a bug, at its foot)", () => {
    const { hud, menu } = menuHud();
    hud.toggleMenu();
    menu.scrollTop = 420;
    hud.toggleMenu();
    expect(menu.hidden).toBe(true);
    hud.toggleMenu();
    expect(menu.hidden).toBe(false);
    expect(menu.scrollTop).toBe(0);
  });
});
