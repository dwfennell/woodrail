import { describe, expect, it, vi } from "vitest";
import { CARGO } from "../economy/cargo";
import { Editor } from "../editor/editor";
import { Progress } from "./progress";
import { RuinsController, type RuinsHost } from "./ruins-controller";
import { buildStarterWorld, fixedPieces, syncIndustries } from "./world";

// (Rings drawn on the map, not wanted here.)
vi.mock("../render/goal-marks", () => ({ goalMarks: () => null }));

/** The ruins of the starter map in Game mode, and the player's progress, which a cloud merge replaces. */
function ruins() {
  const w = buildStarterWorld();
  const shop = w.layout.addPiece("depot-workshop", { x: -20000, z: -20000, heading: 0 });
  syncIndustries(w);
  w.economy.depotAtPiece(shop)!.piles[CARGO.planks.index] = 10;
  const fixed = fixedPieces(w);
  const editor = new Editor(w.layout, w.sim, () => {}, (id) => fixed.has(id));
  const now = { progress: Progress.fresh() };
  now.progress.learned.add("farming");
  now.progress.coins = 100;
  const game = { world: w, landscape: w.landscape, layout: w.layout, economy: w.economy, syncRuins: () => {}, propLibrary: { footprint: () => undefined }, ruinsView: { lastBuildMs: 0 } };
  const nothing = new Proxy({}, { get: () => () => {}, set: () => true });
  const c = new RuinsController({ game, hud: nothing, interaction: { clearSelection: () => {} }, audio: nothing, progress: () => now.progress, mode: () => "game", editor: () => editor, showWorkshop: () => {}, scheduleSave: () => {} } as unknown as RuinsHost);
  /** Another device's progress merged in, as main's `cloud.onMerged` does. */
  const merge = () => (now.progress = Progress.fromJSON(now.progress.toJSON()));
  return { c, editor, now, merge, farm: w.landscape.sites!.find((s) => s.role === "farm")! };
}

describe("a ruin's undo steps, when the player's progress has been merged with another device's since", () => {
  it("Clear the ruin: undone, the coins come back to the player; redone, they're paid again", () => {
    const { c, editor, now, merge, farm } = ruins();
    c.openRuin(farm.id);
    c.clearShownRuin();
    expect(now.progress.coins).toBe(90);
    merge();
    editor.undo();
    expect(now.progress.coins).toBe(100);
    merge();
    editor.redo();
    expect(now.progress.coins).toBe(90);
  });

  it("Restore: undone, the coins come back and the industry's no longer owned; redone, paid again", () => {
    const { c, editor, now, merge, farm } = ruins();
    c.openRuin(farm.id);
    c.restoreShownRuin();
    expect([now.progress.coins, now.progress.owned.get("piece:depot-farm")]).toEqual([55, 1]);
    merge();
    editor.undo();
    expect([now.progress.coins, now.progress.owned.get("piece:depot-farm") ?? 0]).toEqual([100, 0]);
    merge();
    editor.redo();
    expect([now.progress.coins, now.progress.owned.get("piece:depot-farm")]).toEqual([55, 1]);
  });
});
