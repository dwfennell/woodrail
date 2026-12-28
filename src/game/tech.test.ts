import { describe, expect, it } from "vitest";
import { capOf } from "../economy/economy";
import { BLUEPRINTS, CITY_SCHOOL_ID } from "./blueprints";
import { keepsForOrder, orderPlanks } from "./crafting";
import { GOALS } from "./goals";
import { Progress } from "./progress";
import { canResearch } from "./research";
import { needCount, needMet, ready, TECHS } from "./tech";
import { THING_RULES } from "./things";

describe("blueprints", () => {
  it("anything ready can be researched from the start; junctions wait for switches, mills for farming", () => {
    const p = Progress.fresh();
    expect(ready(p, "switches") && ready(p, "farming")).toBe(true);
    expect(ready(p, "mills")).toBe(false);
    expect(ready(p, "junctions")).toBe(false);
    p.learned.add("switches");
    expect(ready(p, "junctions")).toBe(true);
  });

  it("one workshop's yard holds the planks for any building it makes (it once held 12: a mill could never be made)", () => {
    const most = Math.max(...Object.values(THING_RULES).map((r) => r!.cost.planks ?? 0));
    expect(capOf("workshop")).toBeGreaterThanOrEqual(most);
  });

  it("every blueprint is researched (nothing comes by itself), the school and library rows are gone", () => {
    expect(TECHS.some((t) => t.id === "school" || t.id === "library")).toBe(false);
    for (const t of TECHS) {
      expect(Object.keys(t.research.goods).length + (t.research.coins ?? 0), t.id).toBeGreaterThan(0);
      expect("learn" in t, t.id).toBe(false);
      for (const n of t.needs) expect(TECHS.some((x) => x.id === n), `${t.id} needs ${n}`).toBe(true);
    }
  });

  it("the passenger line is researched once enough people are carried", () => {
    const p = Progress.fresh();
    p.learned.add("passengers");
    expect(canResearch(p, "dining")).toBe(false);
    p.riders = 20;
    expect(canResearch(p, "dining")).toBe(true);
    p.learned.add("dining");
    p.riders = 59;
    expect(canResearch(p, "first-class")).toBe(false);
    p.riders = 60;
    expect(canResearch(p, "first-class")).toBe(true);
  });

  it("every tier-3 research needs a school beside a city (its library wing), or a College in a city or a University there (tech tree 3); College needs Routes", () => {
    const city = [CITY_SCHOOL_ID, "college-school", "university-school"];
    for (const b of BLUEPRINTS.filter((x) => x.tier === 3)) expect(b.requires.filter((n) => n.kind === "landmark" && city.includes(n.id)), b.id).toHaveLength(1);
    for (const b of BLUEPRINTS.filter((x) => x.tier !== 3)) expect(b.requires.some((n) => n.kind === "landmark" && n.id === CITY_SCHOOL_ID), b.id).toBe(false);
    const p = Progress.fresh();
    for (const id of ["farming", "mills"]) p.learned.add(id);
    expect(canResearch(p, "quarries")).toBe(false);
    p.landmarks.add(CITY_SCHOOL_ID);
    expect(canResearch(p, "quarries")).toBe(true);
    expect(BLUEPRINTS.find((b) => b.id === "college")!.needs).toEqual(["routes"]);
  });
});

describe("planks kept for the workshop (no route needed)", () => {
  it("never for research (a school takes its own goods): not for a ready blueprint, nor the goal's", () => {
    const p = Progress.fresh();
    p.learned.add("switches");
    expect(ready(p, "routes") && ready(p, "bridges") && ready(p, "junctions")).toBe(true);
    expect(GOALS.find((g) => g.id === "build-bridge")!.blueprint).toBe("bridges");
    expect(orderPlanks(p)).toBe(0);
    expect(keepsForOrder(p, 0)).toBe(false);
  });

  it("only for the tray order waiting to be made, no more than the yard holds", () => {
    const p = Progress.fresh();
    p.orders.push("piece:depot-workshop");
    expect(orderPlanks(p)).toBe(THING_RULES["piece:depot-workshop"]!.cost.planks);
    expect(keepsForOrder(p, 11)).toBe(true);
    expect(keepsForOrder(p, 12)).toBe(false);
    expect(orderPlanks(p, 6)).toBe(6);
    // Once it's being made (its planks taken), nothing is kept for it.
    p.making = true;
    expect(orderPlanks(p)).toBe(0);
  });

  it("every requirement can be met: a progress with everything meets each blueprint's (Circus's two at Town size never could)", () => {
    const p = Progress.fresh();
    for (const t of TECHS) p.learned.add(t.id);
    p.riders = 1e9;
    for (let id = 0; id < 12; id++) p.reached(id, 9);
    for (const t of TECHS)
      for (const n of t.requires) {
        if (n.kind === "count") p.counts.set(n.stat, 1e9);
        if (n.kind === "delivered") p.counts.set(`delivered:${n.good}`, 1e9);
        if (n.kind === "landmark") p.landmarks.add(n.id);
        if (n.kind === "level") p.bestLevel = Math.max(p.bestLevel, n.level);
      }
    for (const t of TECHS) for (const n of t.requires) expect(needMet(p, n), `${t.id}: ${JSON.stringify(n)}`).toBe(true);
  });

  it("several places at a size: each place counted once, at the furthest it grew (Circus: two at Town size)", () => {
    const two = { kind: "level", level: 2, towns: 2 } as const;
    const p = Progress.fresh();
    p.reached(1, 2);
    p.bestLevel = 3;
    p.reached(1, 3);
    // (One place, however big, is one: a city is at Town size, but it's still one place.)
    expect(needMet(p, two)).toBe(false);
    expect(needCount(p, two)).toBe(" (1/2)");
    p.reached(2, 1);
    expect(needMet(p, two)).toBe(false);
    p.reached(2, 2);
    expect(needMet(p, two)).toBe(true);
    expect(needCount(p, two)).toBe(" (2/2)");
    // (Never lowered: a place that fell back a level, as they did before `keepLevel`, still counts, as bestLevel does.)
    p.reached(2, 1);
    expect(needMet(p, two)).toBe(true);
    // (One place still asks only the biggest; no count in its words.)
    expect(needMet(p, { kind: "level", level: 3 })).toBe(true);
    expect(needCount(p, { kind: "level", level: 3 })).toBe("");
  });

  it("Circus is ready once three places are at City size (its other needs learned, a College in a city)", () => {
    // (Two at Town size till the tech tree audit of 2026-12-04: always met long before its College in a city.)
    const p = Progress.fresh();
    const circus = TECHS.find((t) => t.id === "circus")!;
    expect(circus.requires).toContainEqual({ kind: "level", level: 3, towns: 3 });
    for (const id of circus.needs) p.learned.add(id);
    for (const n of circus.requires) if (n.kind === "landmark") p.landmarks.add(n.id);
    p.bestLevel = 4;
    p.reached(0, 4);
    p.reached(1, 3);
    p.reached(2, 2);
    expect(ready(p, "circus")).toBe(false);
    expect(needCount(p, circus.requires.find((n) => n.kind === "level")!)).toBe(" (2/3)");
    p.reached(4, 3);
    expect(ready(p, "circus")).toBe(true);
  });
});
