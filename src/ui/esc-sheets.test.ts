import { afterEach, describe, expect, it, vi } from "vitest";
import mainSrc from "../main.ts?raw";
import type { Stats } from "../stats/stats";
import { closeTopSheet, type EscSheet } from "./esc-sheets";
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
