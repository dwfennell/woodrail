import { Vector3 } from "three";
import { afterEach, describe, expect, it, vi } from "vitest";
import { FakeDocument } from "../ui/fake-dom";
import { createLine, recolourLine, LINE_COLOURS } from "./lines";
import { LinesViewController, type LinesViewHost } from "./lines-view-controller";
import { buildStarterWorld } from "./world";

/** The Lines view open on the starter map with one line between its first two towns; its ribbons only counted. */
function openView() {
  vi.stubGlobal("document", new FakeDocument());
  vi.stubGlobal("window", { addEventListener: () => {} });
  const world = buildStarterWorld();
  const [a, b] = world.economy.allDepots().filter((d) => d.role === "town");
  const line = createLine(world.economy, [
    { depotId: a.id, action: "auto" },
    { depotId: b.id, action: "auto" },
  ]);
  const { layout, economy } = world;
  const game = { world, layout, economy, trackVersion: 0, camera: { position: new Vector3(0, 3000, 0), fov: 40 }, controls: { target: new Vector3() }, canvas: { clientHeight: 800 }, invalidate: vi.fn() };
  const host = { game, hud: { root: document.createElement("div"), setLinesAvailable: () => {} }, interaction: { openEngineCarId: -1 }, mode: () => "sandbox", healthOf: () => "none" };
  const ctl = new LinesViewController(host as unknown as LinesViewHost);
  const show = vi.fn();
  Object.assign(ctl, { allLines: { show, fan: () => false, clear: () => {} }, allLinesLayout: layout });
  (ctl as unknown as { view: { setOpen(on: boolean): void } }).view.setOpen(true);
  ctl.show();
  return { ctl, show, game, layout, economy, line };
}

describe("the Lines view's ribbons", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("aren't built again, nor a frame drawn, when points thrown elsewhere leave every line's way as it was", () => {
    const { ctl, show, game, layout } = openView();
    expect(show).toHaveBeenCalledTimes(1);
    const points = layout.addPiece("switch", { x: 5000, z: 5000, heading: 0 });
    game.invalidate.mockClear();
    for (const state of [1, 0, 1]) {
      layout.setSwitchState(points, state);
      ctl.show();
    }
    expect(show).toHaveBeenCalledTimes(1);
    expect(game.invalidate).not.toHaveBeenCalled();
  });

  it("are built again when what they show changes, or a deck has turned", () => {
    const { ctl, show, layout, economy, line } = openView();
    recolourLine(economy, line.id, LINE_COLOURS.find((c) => c.colour !== line.colour)!.colour);
    ctl.show();
    expect(show).toHaveBeenCalledTimes(2);
    layout.decksVersion++;
    layout.switchesVersion++;
    ctl.show();
    expect(show).toHaveBeenCalledTimes(3);
  });
});
