import { afterEach, describe, expect, it, vi } from "vitest";
import mainSrc from "../main.ts?raw";
import type { Stats } from "../stats/stats";
import { ContextLostCard } from "./context-lost";
import { showElsewhereCard } from "./elsewhere-card";
import { closeNotice, closeTopSheet, type EscSheet } from "./esc-sheets";
import { FakeDocument } from "./fake-dom";
import { StatsCard } from "./stats-card";

/** A sheet on the page, up or not; `inside` is what it holds. */
function sheet(up: boolean, inside: unknown = null) {
  const s = { up, root: { getClientRects: () => (s.up ? [1] : []), contains: (e: unknown) => e === inside } as unknown as Element, close: () => void (s.up = false) };
  return s satisfies EscSheet & { up: boolean };
}
const inDialog = (dialog: unknown) => ({ closest: () => dialog }) as unknown as EventTarget;

describe("Esc and Android's Back, with a sheet up that takes no keys itself", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("closes the topmost alone, one a press, then leaves the key to the cards", () => {
    const [paint, help] = [sheet(true), sheet(true)];
    expect(closeTopSheet([paint, null, help], inDialog(null))).toBe(true);
    expect([paint.up, help.up]).toEqual([false, true]);
    expect(closeTopSheet([paint, null, help], inDialog(null))).toBe(true);
    expect(help.up).toBe(false);
    expect(closeTopSheet([paint, null, help], inDialog(null))).toBe(false);
  });

  it("closes a sheet from its own dialog, and leaves the key to another dialog over it", () => {
    const panel = {};
    const rewards = sheet(true, panel);
    expect(closeTopSheet([rewards], inDialog({}))).toBe(false);
    expect(closeTopSheet([rewards], inDialog(panel))).toBe(true);
  });

  it("knows each of them: the paint shop, a town's rewards, How to play and play stats", () => {
    const listed = /const sheets = \[([\s\S]*?)\n {6}\];/.exec(mainSrc)![1];
    for (const s of ["paintSheet", "research.sheet", "helpSheet", "stats.hide()"]) expect(listed).toContain(s);
  });

  it("answers nothing for the play-stats question: put away, it's still to be asked", () => {
    vi.stubGlobal("document", new FakeDocument());
    const said = { setConsent: vi.fn(), setMaps: vi.fn(), asksAboutMaps: false };
    const card = new StatsCard(document.createElement("div"), said as unknown as Stats, () => {});
    card.ask();
    expect(card.open).toBe(true);
    card.hide();
    expect(card.open).toBe(false);
    expect(said.setConsent).not.toHaveBeenCalled();
    expect(said.setMaps).not.toHaveBeenCalled();
  });
});

describe("Esc and Android's Back, with a card over everything up", () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  /** A page with nothing on it, and the lost picture's card made (hidden), as the game makes it. */
  function page() {
    vi.useFakeTimers();
    const doc = new FakeDocument();
    const body = doc.createElement("body");
    vi.stubGlobal("document", Object.assign(doc, { body }));
    vi.stubGlobal("window", globalThis);
    const lost = new ContextLostCard(() => {});
    // (The stand-in page finds nothing by selector: its button, for the focus.)
    Object.assign(lost.root, { querySelector: () => null });
    return { body, lost };
  }

  it("open in another tab: closes it as its Close does, and it can come up again", () => {
    const { body, lost } = page();
    expect(closeNotice(lost)).toBe(false);
    const reload = vi.fn();
    showElsewhereCard(reload);
    expect(body.children).toHaveLength(2);
    expect(closeNotice(lost)).toBe(true);
    expect(body.children).toEqual([lost.root]);
    expect(closeNotice(lost)).toBe(false);
    showElsewhereCard(reload);
    expect(body.children).toHaveLength(2);
    body.children[1].find("text").fire("click");
    expect(body.children).toEqual([lost.root]);
    expect(reload).not.toHaveBeenCalled();
  });

  it("the picture stopped: takes the key and stays up, till the picture's back", () => {
    const { lost } = page();
    lost.lost(false);
    vi.advanceTimersByTime(0);
    for (let press = 0; press < 2; press++) {
      expect(closeNotice(lost)).toBe(true);
      expect(lost.root.hidden).toBe(false);
    }
    lost.restored();
    expect(closeNotice(lost)).toBe(false);
  });

  it("is asked before the menu and the sheets behind, and the key goes no further", () => {
    const handler = /if \(e\.key !== "Escape"\) return;([\s\S]*?)const sheets = \[/.exec(mainSrc)![1];
    expect(handler).toMatch(/if \(closeNotice\(lostCard\)\) return e\.stopImmediatePropagation\(\);\s*if \(hud\.menuOpen\) return;/);
  });
});
