import { afterEach, describe, expect, it, vi } from "vitest";
import type { Game } from "../game/game";
import { type DebugParts, installDebugHandle } from "./debug-handle";

describe("the debug handle", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("is the game itself, with boot()'s parts assigned onto it, on window.woodrail", () => {
    vi.stubGlobal("window", {});
    const game = { simSeconds: 7 } as unknown as Game;
    const parts = { mode: () => "game", learn: () => {}, lines: { sheetLine: () => -1 } } as unknown as DebugParts;
    const handle = installDebugHandle(game, parts);
    expect(handle).toBe(game);
    expect((window as unknown as { woodrail: unknown }).woodrail).toBe(game);
    expect(handle.simSeconds).toBe(7);
    expect(handle.mode()).toBe("game");
    expect(handle.lines).toBe(parts.lines);
  });
});
