import { Scene } from "three";
import { describe, expect, it } from "vitest";
import { Editor } from "../editor/editor";
import { checkPlacement, SURF_GRASS, townOnTrack } from "../landscape";
import { LandEditor } from "../landscape/edit";
import { encodeRoad, RoadPlacer } from "../roads";
import type { Hud } from "../ui/hud";
import type { Game } from "./game";
import { RoadHand } from "./road-hand";
import { buildOnLots, nextLots, type Lot } from "./town-growth";
import { TOWN_MOVED_ON } from "./town-moves";
import { buildStarterWorld } from "./world";

// A road or a straight on a lot beside a town, taken off again; the town grows onto the lot; the undo or redo that would
// put it back through the new house is refused, and the history kept.

function setup(can: (w: ReturnType<typeof buildStarterWorld>, cell: number) => boolean) {
  const w = buildStarterWorld();
  const land = w.landscape;
  const g = land.grid;
  const editor = new Editor(w.layout, w.sim, () => {});
  const refused: string[] = [];
  editor.onRefused = (why) => refused.push(why);
  // (As main.ts wires it.)
  editor.refusePiece = (p) => (townOnTrack(land, p.type, p.flipped, p.pose, p.y) ? TOWN_MOVED_ON : null);
  // The next lot of a town that a player could lay on, on open grass.
  for (const town of land.towns) {
    for (const lot of nextLots(land, town, new LandEditor(land, w.layout), 8) as Lot[]) {
      const cell = lot.cells[0];
      if (g.surface[cell] !== SURF_GRASS || !can(w, cell)) continue;
      const grow = () => buildOnLots(land, town, [lot]);
      return { w, land, g, editor, refused, cell, grow };
    }
  }
  throw new Error("no lot to lay on");
}

const straightOn = (g: { centreX(c: number): number; centreZ(r: number): number; colOf(i: number): number; rowOf(i: number): number; groundY(i: number): number }, cell: number) => ({ pose: { x: g.centreX(g.colOf(cell)) - 27, z: g.centreZ(g.rowOf(cell)), heading: 0 }, y: g.groundY(cell) });

describe("track isn't put back through what a town has built since", () => {
  const world = () =>
    setup((w, cell) => {
      const at = straightOn(w.landscape.grid, cell);
      return checkPlacement(w.landscape, "straight-54", false, at.pose, at.y).kind === "clear";
    });

  it("a straight laid and undone, the town grown there: redo is refused; without the growth it goes", () => {
    const { w, g, editor, refused, cell, grow } = world();
    const at = straightOn(g, cell);
    const id = editor.place("straight-54", at.pose, at.y, false);
    expect(editor.undo()).toBe(true);
    expect(editor.redo()).toBe(true);
    expect(editor.undo()).toBe(true);
    grow();
    expect(editor.redo()).toBe(false);
    expect(refused).toEqual([TOWN_MOVED_ON]);
    expect(w.layout.getPiece(id)).toBeUndefined();
    expect(editor.canRedo).toBe(true);
  });

  it("a straight taken up, or moved away, the town grown there: undo is refused", () => {
    for (const away of ["taken up", "moved"]) {
      const { w, g, editor, refused, cell, grow } = world();
      const at = straightOn(g, cell);
      const id = editor.place("straight-54", at.pose, at.y, false);
      const there = { x: at.pose.x, z: at.pose.z + 3000, heading: 0 };
      if (away === "moved") editor.move(id, there, at.y);
      else editor.remove(id);
      grow();
      expect(editor.undo(), away).toBe(false);
      expect(refused).toEqual([TOWN_MOVED_ON]);
      if (away === "moved") expect(w.layout.getPiece(id)!.pose).toEqual(there);
      else expect(w.layout.getPiece(id)).toBeUndefined();
    }
  });

  it("track that was beside a house already goes back: only its centre line counts", () => {
    const { w, land, g, editor, cell, grow } = world();
    grow();
    // Its side a little over the edge of the house's square, as a joint pulled shut may leave it.
    const pose = { ...straightOn(g, cell).pose, z: g.centreZ(g.rowOf(cell)) + 36 + 10 };
    expect(checkPlacement(land, "straight-54", false, pose, g.groundY(cell))).toEqual({ kind: "blocked", reason: "building" });
    const id = editor.place("straight-54", pose, g.groundY(cell), false);
    editor.remove(id);
    expect(townOnTrack(land, "straight-54", false, pose, g.groundY(cell))).toBe(false);
    expect(editor.undo()).toBe(true);
    expect(w.layout.getPiece(id)).toBeDefined();
  });
});

describe("a road isn't put back through what a town has built since", () => {
  const road = encodeRoad("straight", 0);
  const world = () => {
    const s = setup((w, cell) => new RoadPlacer(w.landscape, w.layout).check(cell, road) === null);
    const none = () => {};
    const game = { scene: new Scene(), landscape: s.land, layout: s.w.layout, props: s.w.props, propLibrary: { footprint: () => undefined }, invalidate: none, moveShadows: none, roadsEdited: none } as unknown as Game;
    const hand = new RoadHand(game, { hideCards: none, showPieceCard: none, toast: none } as unknown as Hud, () => s.editor, none, none);
    const lay = () => hand.drop({ ...hand.begin("straight", 0), cell: s.cell, road, overTray: false }, false);
    const takeUp = () => {
      hand.selected = s.cell;
      hand.removeSelected();
    };
    const square = () => [s.g.feature[s.cell], s.g.owner[s.cell], s.g.surface[s.cell], s.g.road[s.cell]];
    return { ...s, hand, lay, takeUp, square };
  };

  it("laid and undone, the town grown there: redo is refused; without the growth it goes", () => {
    const { g, editor, refused, cell, grow, lay, square } = world();
    lay();
    expect(g.road[cell]).toBe(road);
    expect(editor.undo()).toBe(true);
    expect(editor.redo()).toBe(true);
    expect(g.road[cell]).toBe(road);
    expect(editor.undo()).toBe(true);
    grow();
    const built = square();
    expect(editor.redo()).toBe(false);
    expect(refused).toEqual([TOWN_MOVED_ON]);
    expect(square()).toEqual(built);
  });

  it("taken up, the town grown there: undo is refused; without the growth it goes, and coins still count", () => {
    const { g, editor, refused, cell, grow, lay, takeUp, square, hand } = world();
    lay();
    takeUp();
    expect(g.road[cell]).toBe(0);
    expect(editor.undo()).toBe(true);
    expect(g.road[cell]).toBe(road);
    hand.till = { refuse: () => "short" };
    takeUp();
    expect(editor.undo()).toBe(false);
    expect(refused).toEqual(["short"]);
    grow();
    const built = square();
    expect(editor.undo()).toBe(false);
    expect(refused).toEqual(["short", TOWN_MOVED_ON]);
    expect(square()).toEqual(built);
  });
});
