// What carved track is kept under between visits (`PIECES_KEY`, src/render/piece-carving.ts) is the piece worker's file
// name: the same from build to build while nothing that carves a piece has changed, another as soon as anything has. If
// a build ever named it without what it imports, players would see old track after an update.
import { build } from "vite";
import { describe, expect, it } from "vitest";

/**
 * Only what carves the pieces, and the worker: a tenth of the whole game's build. Enough to see a change carried into
 * the worker's name, but not to see the name left alone: how the game's other code shares chunks with it isn't there.
 */
const CARVING_ONLY = { copyPublicDir: false, rolldownOptions: { input: "src/render/piece-carving.ts" } };

/** The piece worker's file name in a build (the whole game's, or `only`), with `from` turned into `to` in one source file. */
async function workerName([file, from, to] = [], only = {}) {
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
  const { output } = await build({ logLevel: "silent", plugins: [edit], build: { write: false, ...only } });
  expect(changed).toBe(!!file);
  const names = output.map((o) => o.fileName).filter((f) => /piece-worker-.+\.js$/.test(f));
  expect(names.length).toBe(1);
  return names[0];
}

describe("what carved track is kept under", () => {
  it("stays from build to build of the whole game, with the game changed but not the track", { timeout: 300_000 }, async () => {
    expect(await workerName(["/src/sim/clock.ts", "SIM_HZ = 120", "SIM_HZ = 121"])).toBe(await workerName());
  });

  it("changes with anything a piece is carved from", { timeout: 300_000 }, async () => {
    const name = await workerName([], CARVING_ONLY);
    // The carving itself, the wood's grain and the pieces' own shapes (each a chunk or two further in).
    for (const edit of [
      ["/src/render/piece-carve.ts", "levels = 0, floors", "levels = 1, floors"],
      ["/src/render/wood-grain.ts", "0.25 * point.y", "0.5 * point.y"],
      ["/src/track/kits.ts", "ROYAL_SHED_ROAD = 324", "ROYAL_SHED_ROAD = 342"],
    ])
      expect(await workerName(edit, CARVING_ONLY), edit[0]).not.toBe(name);
  });
});
