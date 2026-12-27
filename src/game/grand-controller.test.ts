import { beforeAll, describe, expect, it, vi } from "vitest";
import { loadFootprints } from "../props/footprints-testing";
import type { Footprint } from "../props/placement";
import type { Game } from "./game";
import { GrandController, type GrandHost } from "./grand-controller";
import { grandState } from "./grand";
import { Progress } from "./progress";
import { buildStarterWorld } from "./world";

// (Its bar is DOM, and what a project may start is grand.test.ts's: here, only the wait for its models.)
vi.mock("../ui/site-bar", () => ({ SiteBar: class { show() {} hide() {} } }));
vi.mock("./grand", async (real) => ({ ...(await real<typeof import("./grand")>()), grandState: vi.fn(() => "build") }));

let footprintOf: (asset: string) => Footprint | undefined = () => undefined;
beforeAll(async () => {
  footprintOf = await loadFootprints(["bldg", "scene", "grand"]);
}, 60_000);

/** A controller over the starter map whose models come in (or fail) when the test says. */
function grand() {
  const w = buildStarterWorld();
  const waiting: { in: () => void; fail: () => void }[] = [];
  const toasts: string[] = [];
  const propLibrary = {
    load: () => new Promise<void>((resolve, reject) => waiting.push({ in: resolve, fail: () => reject(new Error("offline")) })),
    footprint: (a: string) => footprintOf(a),
  };
  const game = { world: w, landscape: w.landscape, props: w.props, economy: w.economy, propLibrary, propsChanged: () => {}, syncSiteTrees: () => {}, invalidate: () => {} } as unknown as Game;
  const host = {
    game,
    hud: { toast: (t: string) => toasts.push(t), hideCards: () => {} },
    audio: { tap: () => {}, refuse: () => {} },
    interaction: {},
    mode: () => "game",
    progress: () => progress,
    flyTo: () => {},
  } as unknown as GrandHost;
  const progress = Progress.fresh();
  const settle = async (how: "in" | "fail") => {
    for (const m of waiting.splice(0)) m[how]();
    await new Promise((r) => setTimeout(r));
  };
  const drafts = () => [...w.props.all()].filter((p) => p.draft).length;
  return { c: new GrandController(host), town: w.landscape.towns[0], settle, drafts, toasts };
}

describe("a grand project's Start, while its models load", () => {
  it("tapped twice, puts up one site", async () => {
    const { c, town, settle, drafts } = grand();
    void c.build(town, "exhibition");
    void c.build(town, "exhibition");
    await settle("in");
    expect(vi.mocked(grandState)).toHaveBeenCalled();
    expect(drafts()).toBe(1);
  });

  it("puts up none on a map changed meanwhile", async () => {
    const { c, town, settle, drafts } = grand();
    void c.build(town, "exhibition");
    c.clearSiting();
    await settle("in");
    expect(drafts()).toBe(0);
  });

  it("works again after models that couldn't be fetched, said once", async () => {
    const { c, town, settle, drafts, toasts } = grand();
    void c.build(town, "exhibition");
    void c.build(town, "exhibition");
    await settle("fail");
    expect(toasts).toHaveLength(1);
    void c.build(town, "exhibition");
    await settle("in");
    expect(drafts()).toBe(1);
  });
});
