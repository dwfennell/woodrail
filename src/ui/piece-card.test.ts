import { afterEach, describe, expect, it, vi } from "vitest";
import { FakeDocument, type FakeElement } from "./fake-dom";
import { Hud } from "./hud";
import { PieceCard } from "./piece-card";

/** A name as a save, or a player, could give it. */
const BAD = "<img src=x onerror=alert(1)>";

describe("names from a save on the HUD's cards", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("are text, not markup: a halt's towns, the trains in a signal box's reach, the engine short of a spark", () => {
    vi.stubGlobal("document", new FakeDocument());
    const h = { flip: () => {}, rotate: () => {}, deletePiece: () => {}, selectMore: () => {}, selectJoined: () => {}, doneSelecting: () => {}, closeCards: () => {} };
    const piece = new PieceCard(h, { root: document.createElement("div"), hideCards: () => {}, showExplainer: () => {} });
    const card = piece.card as unknown as FakeElement;
    piece.showHaltCard(false, "", [{ label: `Serve ${BAD} instead`, title: "" }], () => {});
    expect(card.markup()).not.toContain("<img");
    expect(card.find("halt-town").textContent).toBe(`Serve ${BAD} instead`);
    piece.showReachTrains([{ name: BAD, called: false }], () => {});
    expect(card.markup()).not.toContain("<img");
    expect(card.find("reach-name").textContent).toContain(BAD);

    const sheet = document.createElement("div") as unknown as FakeElement;
    const hud = Object.assign(Object.create(Hud.prototype) as object, { sparkSheet: sheet }) as unknown as { drawSparkSheet(v: unknown): void };
    hud.drawSparkSheet({ spare: -1, made: 0, short: 1, label: "", title: "", key: "", lines: [{ text: `${BAD} runs at steam speed`, warn: true }] });
    expect(sheet.markup()).not.toContain("<img");
    expect(sheet.textContent).toContain(BAD);
  });
});
