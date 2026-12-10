// The debug-handle check (scripts/e2e/debug-handle-check.mjs) follows a name that holds the handle or a path on it.
// The case it was made for: tools/e2e/map-sites.mjs kept `window.woodrail.interaction` in `it` and called
// `it.blockMessage(r)`; the interaction split moved blockMessage into PlaceRules, and the check (reading only
// `woodrail.…` as written) passed while the suite failed with "it.blockMessage is not a function".
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { aliasPaths, blank, checkHandle, suitePaths } from "./debug-handle-check.mjs";

/** tools/e2e/map-sites.mjs as it was before 10a6d6f put a blockMessage delegate back on Interaction. */
const MAP_SITES = `
const ruinRefusal = () =>
  p.evaluate((s) => {
    const it = window.woodrail.interaction;
    const c = Math.cos(s.piece.heading);
    const n = Math.sin(s.piece.heading);
    const mid = { x: s.piece.x + c * 108 - n * 72, z: s.piece.z + n * 108 + c * 72 };
    const r = it.placement("straight-216", false, { x: mid.x - c * 108, z: mid.z - n * 108, heading: s.piece.heading }, 0, -1).reason;
    return r && it.blockMessage(r);
  }, farm);
`;

const paths = (src) => aliasPaths(src).map((u) => u.path);
const dirs = [];
/** A suites root holding `tools/e2e/<name>` with `src`. */
function suites(name, src) {
  const root = mkdtempSync(join(tmpdir(), "handle-check-"));
  dirs.push(root);
  mkdirSync(join(root, "tools/e2e"), { recursive: true });
  writeFileSync(join(root, "tools/e2e", name), src);
  return root;
}
afterAll(() => { for (const d of dirs) rmSync(d, { recursive: true, force: true }); });

describe("aliasPaths", () => {
  it("reads map-sites' `it.blockMessage(r)` as woodrail.interaction.blockMessage", () => {
    const uses = aliasPaths(MAP_SITES);
    expect(uses).toContainEqual({ path: "interaction.blockMessage", line: 9, as: "it.blockMessage" });
    expect(uses.map((u) => u.path)).toContain("interaction.placement");
    // (`s.piece.heading`, a parameter's, isn't the handle's.)
    expect(uses.every((u) => u.path.startsWith("interaction."))).toBe(true);
  });

  it("follows the handle itself, a name set from another, and destructuring", () => {
    const src = `p.evaluate(() => {
      const w = window.woodrail;
      const d = w.interaction.draw;
      const { hud, interaction: inter } = window.woodrail;
      const { tray } = w.hud;
      return [d.active, hud.toast, inter.mode.kind, tray.items, w?.economy?.depots];
    });`;
    expect(new Set(paths(src))).toEqual(
      new Set(["interaction.draw", "hud", "interaction", "hud.tray", "interaction.draw.active", "hud.toast", "interaction.mode.kind", "hud.tray.items", "economy.depots"]),
    );
  });

  it("stops at a call or an index, and a name set from one isn't the handle's", () => {
    const src = `const w = window.woodrail;
      const s = w.interaction.debugState();
      const t = w.trains[0];
      s.blocked; t.speed; w.progress().coins;`;
    expect(paths(src).sort()).toEqual(["interaction.debugState", "progress", "trains"]);
  });

  it("keeps to its scope: a parameter, an inner declaration, another function, a let set again", () => {
    const src = `
      p.evaluate(() => {
        const w = window.woodrail;
        list.map((w) => w.notHandle);
        list.forEach(w => w.notHandleEither);
        { const w = other; w.inner; }
        function f(w) { return w.param; }
        try {} catch (w) { w.caught; }
        return w.layout.pieceIds;
      });
      p.evaluate(() => w.outside);
      p.evaluate(() => { let it = window.woodrail.interaction; it = it.draw; return it.x; });`;
    expect(paths(src)).toEqual(["layout.pieceIds"]);
  });

  it("isn't fooled by strings, comments, templates or regexes", () => {
    const src = `const w = window.woodrail;
      // w.inComment
      const a = "w.inString", b = 'w.too', r = /w.inRegex/g, q = x / 2 / w.hud.afterDivision;
      const t = \`w.inTemplate \${w.inside.template} w.after\`;
      /* w.block */ w.done;`;
    expect(paths(src).sort()).toEqual(["done", "hud.afterDivision", "inside.template"]);
  });

  it("keeps each line where it was", () => {
    const src = "const a = `x\n${1}\ny`; // c\n/* d\ne */ 'f'";
    const b = blank(src);
    expect(b.length).toBe(src.length);
    expect(b.split("\n").length).toBe(src.split("\n").length);
  });
});

describe("checkHandle", () => {
  it("a suite's path through a name counts, from where it's written", () => {
    expect(suitePaths(suites("map-sites.mjs", MAP_SITES)).get("interaction.blockMessage")).toBe("tools/e2e/map-sites.mjs:9 (it.blockMessage)");
  });

  it("fails on a member the handle hasn't, reached through a name (as blockMessage was after the split)", () => {
    const root = suites("map-sites.mjs", MAP_SITES.replace("it.blockMessage(r)", "it.blockMessageGone(r)"));
    const { failures } = checkHandle(undefined, root);
    expect(failures).toHaveLength(1);
    expect(failures[0]).toMatch(/^tools\/e2e\/map-sites\.mjs:9 \(it\.blockMessageGone\): woodrail\.interaction\.blockMessageGone: /);
  }, 60_000);

  it("passes the same suite with the member there", () => {
    expect(checkHandle(undefined, suites("map-sites.mjs", MAP_SITES)).failures).toEqual([]);
  }, 60_000);
});
