// What carved track is kept under between visits (`PIECES_KEY`, src/render/piece-carving.ts) is the piece worker's file
// name: the same from build to build while nothing that carves a piece has changed, another as soon as anything has. If
// a build ever named it without what it imports, players would see old track after an update.
import { build } from "vite";
import { describe, expect, it } from "vitest";

/** The piece worker's file name in a build of the game, with `from` turned into `to` in one source file. */
async function workerName(file, from, to) {
  let changed = false;
  const edit = {
    name: "edit-one-file",
    enforce: "pre",
    transform(code, id) {
      if (!file || !id.endsWith(file)) return null;
      expect(code).toContain(from);
      changed = true;
      return code.replace(from, to);
    },
  };
  const { output } = await build({ logLevel: "silent", plugins: [edit], build: { write: false } });
  expect(changed).toBe(!!file);
  const names = output.map((o) => o.fileName).filter((f) => /piece-worker-.+\.js$/.test(f));
  expect(names.length).toBe(1);
  return names[0];
}

describe("what carved track is kept under", () => {
  it("stays from build to build, and changes with anything a piece is carved from", { timeout: 300_000 }, async () => {
    const name = await workerName();
    // Another build, with the game changed but not the track.
    expect(await workerName("/src/sim/clock.ts", "SIM_HZ = 120", "SIM_HZ = 121")).toBe(name);
    // The carving itself, the wood's grain and the pieces' own shapes (each a chunk or two further in).
    for (const [file, from, to] of [
      ["/src/render/piece-carve.ts", "levels = 0, floors", "levels = 1, floors"],
      ["/src/render/wood-grain.ts", "0.25 * point.y", "0.5 * point.y"],
      ["/src/track/kits.ts", "ROYAL_SHED_ROAD = 324", "ROYAL_SHED_ROAD = 342"],
    ])
      expect(await workerName(file, from, to), file).not.toBe(name);
  });
});
