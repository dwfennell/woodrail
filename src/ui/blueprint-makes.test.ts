import { describe, expect, it } from "vitest";
import { TECHS, unlocksOf } from "../game/tech";
import { THING_RULES, type ThingId } from "../game/things";
import { blueprintMake } from "./blueprint-makes";

describe("blueprintMake: what each blueprint's ticket shows it makes", () => {
  // Every thing any blueprint unlocks draws: a look (the Metro train) read as a car once threw, and the Research board
  // showed only its head (2026-11-30).
  it("draws every thing every blueprint unlocks, with a label and an icon", () => {
    let n = 0;
    for (const t of TECHS) {
      for (const id of unlocksOf(t.id)) {
        const m = blueprintMake(id);
        expect(m.label, id).toBe(THING_RULES[id]!.label);
        expect(m.icon.length, id).toBeGreaterThan(0);
        expect(m.icon, id).not.toContain("NaN");
        n++;
      }
    }
    expect(n).toBeGreaterThan(50);
  });

  it("draws every kind of thing there is, whether or not a blueprint makes it now", () => {
    for (const id of Object.keys(THING_RULES) as ThingId[]) expect(() => blueprintMake(id), id).not.toThrow();
  });

  it("shows the Metro train as its tray card: an engine and two cars", () => {
    const m = blueprintMake("look:metro");
    expect(m.label).toBe("Metro train");
    expect(m.picture).toBe("train:Metro train");
    expect(unlocksOf("metro")).toContain("look:metro");
  });

  it("keeps a car's picture and a piece's", () => {
    expect(blueprintMake("piece:kit-metro-stop").picture).toBe("piece:kit-metro-stop");
    expect(blueprintMake("car:timber").icon).toContain("<rect");
  });
});
