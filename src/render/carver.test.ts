import { describe, expect, it, vi } from "vitest";
import type { Carver } from "./carver";

// A fresh copy of the module (the test setup has loaded the real carver into the shared one).
const fresh = async () => {
  vi.resetModules();
  return import("./carver");
};

describe("the carver's own download", () => {
  it("couldn't be fetched (a tab older than the build now served: crash report 2026-11-28): it's said, nothing throws, and the next ask tries again", async () => {
    const c = await fresh();
    const said: unknown[] = [];
    c.onCarverFailed((e) => said.push(e));
    const gone = new TypeError("Failed to fetch dynamically imported module: piece-carve-DTvx3K83.js");
    // What waits on it (the loading screen's pieces) carries on, with stand-ins, rather than stopping.
    await expect(c.loadCarver(() => Promise.reject(gone))).resolves.toBeUndefined();
    expect(said).toEqual([gone]);
    expect(c.carverNow()).toBeNull();
    const real = { buildPieceGeometry: () => null } as unknown as Carver;
    await c.loadCarver(() => Promise.resolve(real));
    expect(c.carverNow()).toBe(real);
  });
});
