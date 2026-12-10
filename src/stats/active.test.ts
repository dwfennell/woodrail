import { describe, expect, it } from "vitest";
import { ACTIVE_GAP_MS, ActiveClock } from "./active";

const MIN = 60_000;

describe("ActiveClock: active time in a stretch of play", () => {
  it("steady input: all of it counts", () => {
    const c = new ActiveClock();
    for (let t = 0; t <= 10 * MIN; t += 20_000) c.input(1000 + t, 1000);
    expect(c.end(1000 + 10 * MIN, 1000)).toBe(10 * MIN);
  });

  it("left open: only ACTIVE_GAP_MS after the last input counts", () => {
    const c = new ActiveClock();
    c.input(2 * MIN, 0);
    // (An hour left in view, nothing touched.)
    expect(c.end(62 * MIN, 0)).toBe(2 * MIN + ACTIVE_GAP_MS);
  });

  it("a long gap in the middle counts ACTIVE_GAP_MS, the rest as it came", () => {
    const c = new ActiveClock();
    c.input(1 * MIN, 0);
    c.input(41 * MIN, 0);
    expect(c.end(42 * MIN, 0)).toBe(1 * MIN + ACTIVE_GAP_MS + 1 * MIN);
  });

  it("a new stretch starts afresh; input while not playing counts nothing", () => {
    const c = new ActiveClock();
    c.input(2 * MIN, 0);
    expect(c.end(2 * MIN, 0)).toBe(2 * MIN);
    c.input(9 * MIN, null);
    c.input(11 * MIN, 10 * MIN);
    expect(c.end(12 * MIN, 10 * MIN)).toBe(2 * MIN);
    expect(c.end(13 * MIN, null)).toBe(0);
  });

  it("a stretch with no input at all: up to ACTIVE_GAP_MS", () => {
    expect(new ActiveClock().end(30 * MIN, 0)).toBe(ACTIVE_GAP_MS);
    expect(new ActiveClock().end(1 * MIN, 0)).toBe(1 * MIN);
  });
});
