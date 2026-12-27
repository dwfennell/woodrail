import { describe, expect, it } from "vitest";
import mainSrc from "../main.ts?raw";
import { installFocusRing, KBD_NAV, spacePauses } from "./focus-ring";

function fake() {
  const listeners = new Map<string, (e: unknown) => void>();
  const classes = new Set<string>();
  const win = { addEventListener: (t: string, f: (e: unknown) => void) => listeners.set(t, f) };
  const root = { classList: { add: (c: string) => classes.add(c), remove: (c: string) => classes.delete(c) } };
  installFocusRing(win as never, root);
  return { fire: (t: string, e: unknown = {}) => listeners.get(t)!(e), classes };
}

describe("installFocusRing", () => {
  it("rings only after Tab, and a pointer press takes it away", () => {
    const f = fake();
    expect(f.classes.has(KBD_NAV)).toBe(false);
    f.fire("keydown", { key: "w" }); // a camera key after a click: no ring
    expect(f.classes.has(KBD_NAV)).toBe(false);
    f.fire("keydown", { key: "Tab" });
    expect(f.classes.has(KBD_NAV)).toBe(true);
    f.fire("keydown", { key: "Enter" }); // still the keyboard
    expect(f.classes.has(KBD_NAV)).toBe(true);
    f.fire("pointerdown");
    expect(f.classes.has(KBD_NAV)).toBe(false);
  });
});

describe("Space, the pause key", () => {
  /** A Space on an element with this tag (and role), as `closest` sees it. */
  const on = (tag: string, role = "", taken = false) => ({ defaultPrevented: taken, target: { closest: (q: string) => (q.split(", ").some((s) => s === tag || s === `[role="${role}"]`) ? {} : null) } as unknown as EventTarget });

  it("pauses from the page and the map, not from a control it works, nor when one took it", () => {
    expect(spacePauses(on("body"))).toBe(true);
    expect(spacePauses(on("canvas"))).toBe(true);
    for (const e of [on("button"), on("summary"), on("a"), on("div", "button"), on("div", "", true)]) expect(spacePauses(e)).toBe(false);
  });

  it("is asked of every Space the game hears", () => {
    expect(mainSrc).toMatch(/e\.key === " " && !title\.shown && spacePauses\(e\)/);
  });
});
