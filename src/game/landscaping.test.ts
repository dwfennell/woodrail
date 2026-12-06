import { describe, expect, it } from "vitest";
import { LandEditor } from "../landscape/edit";
import { FEAT_NONE, FEAT_RUIN, FEAT_STATION, MAX_HEIGHT, SURF_GRASS, SURF_TOWN } from "../landscape/grid";
import { techOf } from "./tech";
import { checkPlacement } from "../landscape/clearance";
import { LANDSCAPING, lowerPrice, lowerQuestion, lowerRefusal, raisePrice, raiseRefusal } from "./landscaping";
import { buildStarterWorld } from "./world";
import { getPieceDef } from "../track/pieces";

const RICH = 10_000;

/** The starter map, and a hill square on it that can be lowered a step. */
function withHill() {
  const w = buildStarterWorld(true);
  const g = w.landscape.grid;
  const editor = new LandEditor(w.landscape, w.layout);
  let hill = -1;
  for (let i = 0; i < g.height.length && hill === -1; i++) if (g.height[i] > 0 && editor.check(i, -1) === null) hill = i;
  return { w, g, editor, hill };
}

describe("Landscaping: lowering hills for coins", () => {
  it("is a research in the midgame: tier 2, after bridges, once you have a city; mostly coins", () => {
    const t = techOf(LANDSCAPING)!;
    expect([t.tier, t.needs, t.research.coins, t.research.goods.planks]).toEqual([2, ["bridges"], 200, 6]);
    expect(t.requires).toContainEqual({ kind: "level", level: 3 });
  });

  it("costs 200, 300 or 400 coins a step: more for a higher hill", () => {
    expect([1, 2, 3].map((h) => lowerPrice(h))).toEqual([200, 300, 400]);
    expect(lowerQuestion(2, 900)).toBe("Lower this hill a step, from level 2 to 1? It costs 300 coins (you have 900).");
  });

  it("a hill square on open grass can be lowered, if you have the coins", () => {
    const { w, g, editor, hill } = withHill();
    expect(hill).not.toBe(-1);
    const price = lowerPrice(g.height[hill]);
    expect(lowerRefusal(w.landscape, editor, hill, price)).toBeNull();
    expect(lowerRefusal(w.landscape, editor, hill, price - 1)).toBe(`Lowering this costs ${price} coins: you have ${price - 1}`);
    const h = g.height[hill];
    expect(editor.apply(hill, -1)).toBeNull();
    expect(g.height[hill]).toBe(h - 1);
  });

  it("refuses flat ground, towns and stations, and old industries' sites", () => {
    const { w, g, editor } = withHill();
    const flat = g.height.findIndex((h, i) => h === 0 && g.surface[i] === SURF_GRASS && g.feature[i] === FEAT_NONE);
    expect(lowerRefusal(w.landscape, editor, flat, RICH)).toBe("That's flat already: tap a hill");
    // Anything that isn't open grass (a town's squares, a station's, a ruin's), even raised up a step to test it.
    for (const pick of [(i: number) => g.surface[i] === SURF_TOWN, (i: number) => g.feature[i] === FEAT_STATION, (i: number) => g.feature[i] === FEAT_RUIN]) {
      const i = g.height.findIndex((_, k) => pick(k));
      if (i === -1) continue;
      const was = g.height[i];
      g.height[i] = Math.max(1, was);
      expect(lowerRefusal(w.landscape, editor, i, RICH), `square ${i}`).toMatch(/^(Only grass can be raised or lowered|Something stands there)$/);
      g.height[i] = was;
    }
  });

  it("refuses a square with track on it or beside it", () => {
    const { w, g, hill } = withHill();
    w.layout.addPiece("straight-216", { x: g.centreX(g.colOf(hill)) - 108, z: g.centreZ(g.rowOf(hill)), heading: 0 });
    expect(lowerRefusal(w.landscape, new LandEditor(w.landscape, w.layout), hill, RICH)).toBe("There's track on or beside it");
  });

  it("refuses a step too steep for the squares around it", () => {
    const { w, g, editor } = withHill();
    // A square a step up beside one two up: lowered to flat, it would be two below its neighbour.
    const corridors = new Set(w.landscape.corridors);
    for (let i = 0; i < g.height.length; i++) {
      if (g.height[i] !== 1 || g.surface[i] !== SURF_GRASS || g.feature[i] !== FEAT_NONE || corridors.has(i)) continue;
      const col = g.colOf(i);
      const row = g.rowOf(i);
      const high = [g.index(col + 1, row), g.index(col - 1, row), g.index(col, row + 1), g.index(col, row - 1)].some((n) => n !== -1 && g.height[n] === 2);
      if (!high) continue;
      expect(lowerRefusal(w.landscape, editor, i, RICH)).toBe("Too steep: raise or lower the squares around it first");
      return;
    }
    throw new Error("no square a step up beside one two up on the starter map");
  });
});

describe("Landscaping: raising land for coins", () => {
  /** A flat grass square on the starter map that can be raised a step, and a flat neighbour east of it. */
  function withFlat() {
    const w = buildStarterWorld(true);
    const g = w.landscape.grid;
    const editor = new LandEditor(w.landscape, w.layout);
    for (let i = 0; i < g.height.length; i++) {
      const east = g.index(g.colOf(i) + 1, g.rowOf(i));
      if (g.height[i] === 0 && east !== -1 && g.height[east] === 0 && g.surface[east] === SURF_GRASS && editor.check(i, 1) === null) return { w, g, editor, flat: i, east };
    }
    throw new Error("no flat square to raise on the starter map");
  }

  it("costs as lowering from the level it rises to: 200, 300 or 400 a step; a bank, a quarter less", () => {
    expect([1, 2, 3].map((h) => raisePrice(h))).toEqual([200, 300, 400]);
    expect([1, 2, 3].map((h) => raisePrice(h, true))).toEqual([150, 225, 300]);
  });

  it("raises open grass a step, if you have the coins", () => {
    const { w, g, editor, flat } = withFlat();
    expect(raiseRefusal(w.landscape, editor, flat, 200)).toBeNull();
    expect(raiseRefusal(w.landscape, editor, flat, 199)).toBe("Raising this costs 200 coins: you have 199");
    expect(editor.apply(flat, 1)).toBeNull();
    expect(g.height[flat]).toBe(1);
  });

  it("never above the tallest the land goes, nor on a town's or a station's squares", () => {
    const { w, g, editor } = withFlat();
    // A level-3 hilltop on the starter map: no higher.
    const top = g.height.findIndex((h, i) => h === MAX_HEIGHT && editor.check(i, 1) === "top");
    if (top === -1) throw new Error("no level-3 hilltop on the starter map");
    expect(raiseRefusal(w.landscape, editor, top, RICH)).toBe("That's as high as the land goes");
    for (const pick of [(i: number) => g.surface[i] === SURF_TOWN, (i: number) => g.feature[i] === FEAT_STATION]) {
      const i = g.height.findIndex((_, k) => pick(k));
      if (i === -1) continue;
      expect(raiseRefusal(w.landscape, editor, i, RICH), `square ${i}`).toMatch(/^(Only grass can be raised or lowered|Something stands there)$/);
    }
  });

  it("a step raised still needs a ramp: track on the ground can't run onto it, and level track never climbs (the Summit's too)", () => {
    const { w, g, editor, flat, east } = withFlat();
    expect(editor.apply(flat, 1)).toBeNull();
    // A straight on the ground, centred on the edge between the raised square and its flat neighbour: the hill's in the way.
    const pose = { x: (g.centreX(g.colOf(flat)) + g.centreX(g.colOf(east))) / 2 - 108, z: g.centreZ(g.rowOf(flat)), heading: 0 };
    expect(checkPlacement(w.landscape, "straight-216", false, pose, 0)).toEqual({ kind: "blocked", reason: "hill" });
    // Raised land changes where track can go, never how it climbs: a straight's or a curve's ends are level, so a line
    // from a station (towns and stations are never raised) up to the peak's halt still climbs by ramps, racks or a lift.
    for (const type of ["straight-216", "curve-large", "switch"] as const) {
      const ys = new Set(getPieceDef(type, false).connectors.map((c) => c.y ?? 0));
      expect([...ys], type).toEqual([0]);
    }
  });
});
