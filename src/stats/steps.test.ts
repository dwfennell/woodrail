import { describe, expect, it } from "vitest";
import { isStepId, StepTracker, worldSteps } from "./steps";

describe("StepTracker", () => {
  it("marks a step once a railway, and keeps what it was given", () => {
    const s = new StepTracker(["learn:switches"]);
    expect(s.mark("learn:switches")).toBe(false);
    expect(s.mark("second-engine")).toBe(true);
    expect(s.mark("second-engine")).toBe(false);
    expect(s.ids()).toEqual(["learn:switches", "second-engine"]);
  });

  it("drops what isn't a step id, from a save and when marked", () => {
    const s = new StepTracker(["ok", 3 as unknown as string, "Bad Id", "x".repeat(60)]);
    expect(s.ids()).toEqual(["ok"]);
    expect(s.mark("Not A Step")).toBe(false);
    expect(s.ids()).toEqual(["ok"]);
  });
});

describe("isStepId", () => {
  it("takes short lower-case ids with a kind before a colon", () => {
    expect(isStepId("explainer:signals")).toBe(true);
    expect(isStepId("jam:jam-loop")).toBe(true);
    expect(isStepId("")).toBe(false);
    expect(isStepId("a b")).toBe(false);
  });
});

describe("worldSteps", () => {
  const world = (trains: number, switches: number, others = 3) => {
    const pieces = new Map<number, { type: string; flipped: boolean }>();
    let id = 1;
    for (let i = 0; i < switches; i++) pieces.set(id++, { type: "switch", flipped: false });
    for (let i = 0; i < others; i++) pieces.set(id++, { type: "straight-216", flipped: false });
    return { sim: { trainCount: trains }, layout: { pieceIds: () => pieces.keys(), getPiece: (i: number) => pieces.get(i) } } as never;
  };

  it("sees a second engine and two switches", () => {
    expect(worldSteps(world(1, 1), () => false)).toEqual([]);
    expect(worldSteps(world(2, 0), () => false)).toEqual(["second-engine"]);
    expect(worldSteps(world(2, 2), () => false)).toEqual(["second-engine", "two-switches"]);
  });

  it("doesn't look again for a step already done", () => {
    let looked = 0;
    const w = world(2, 2);
    const counting = { ...(w as object), layout: { pieceIds: () => (looked++, (w as { layout: { pieceIds: () => Iterable<number> } }).layout.pieceIds()), getPiece: (w as { layout: { getPiece: unknown } }).layout.getPiece } } as never;
    worldSteps(counting, (id) => id === "two-switches");
    expect(looked).toBe(0);
  });
});
