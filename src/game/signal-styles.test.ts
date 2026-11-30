import { describe, expect, it } from "vitest";
import { nextStyle, signalStylesFor } from "./signal-hand";

describe("a signal's looks on its card (feature audit 2026-11-29)", () => {
  it("Game mode: lamps and semaphore; the colour light once Electricity is learned (its blueprint's promise)", () => {
    expect(signalStylesFor(true, new Set(["routes"]))).toEqual(["plain", "semaphore"]);
    expect(signalStylesFor(true, new Set(["routes", "electricity"]))).toEqual(["plain", "semaphore", "colour-light"]);
  });

  it("Sandbox: all three", () => {
    expect(signalStylesFor(false, new Set())).toEqual(["plain", "semaphore", "colour-light"]);
  });

  it("a tap shows the next look, round again after the last; one not offered (an old save's colour light) goes to lamps", () => {
    const two = signalStylesFor(true, new Set());
    expect(nextStyle("plain", two)).toBe("semaphore");
    expect(nextStyle("semaphore", two)).toBe("plain");
    expect(nextStyle("colour-light", two)).toBe("plain");
    const all = signalStylesFor(true, new Set(["electricity"]));
    expect(nextStyle("semaphore", all)).toBe("colour-light");
    expect(nextStyle("colour-light", all)).toBe("plain");
  });
});
