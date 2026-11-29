import { describe, expect, it } from "vitest";
import { approachCells, frameOf, MAX_HEIGHT, PLOT_COLS, PLOT_ROWS, ringOf, siteCells, type Landscape, type SecretSite } from "../landscape";
import { Progress } from "./progress";
import { createWorld, landForSale, plotsForSale, summitPlot, unlockPlot, type World } from "./world";
import { serializeWorld, deserializeWorld } from "../persist/save";
import { advanceWonder, nextStage, stageFill, stageFilled, stagesDone, startStage, stageUnderWay, WONDERS, wonderLacks, wonderOf, wonderOpen, wonderTake } from "./wonders";
import type { Hilliness } from "../landscape/hills";

const summitPlan = (land: Landscape) => land.secretPlan?.find((p) => p.kind === "summit" && !p.alt);

/** The summit's site on its plot's land for sale, and that land. */
function summitOf(w: World): { site: SecretSite; land: Landscape } {
  const p = summitPlan(w.landscape)!;
  const land = landForSale(w.landscape, p.px, p.pz);
  return { site: land.secrets!.find((s) => s.kind === "summit")!, land };
}

describe("the summit: its peak on every map", () => {
  const maps: { seed: number; hills: Hilliness; water?: "none" | "some" | "lots"; coast?: boolean }[] = [
    { seed: 7, hills: "hilly" },
    { seed: 31, hills: "flat" },
    { seed: 58, hills: "gentle", water: "lots" },
    { seed: 99, hills: "mountains", water: "none", coast: false },
    { seed: 1234, hills: "hilly", water: "some" },
  ];
  for (const m of maps) {
    it(`seed ${m.seed} (${m.hills}, water ${m.water ?? "some"}): planned beside the start, on a peak of the full height`, () => {
      const w = createWorld(m.seed, m.seed === 7, true, true, { hills: m.hills, water: m.water ?? "some", coast: m.coast ?? true });
      const p = summitPlan(w.landscape)!;
      expect(p, "planned").toBeDefined();
      expect(ringOf(p.px, p.pz)).toBe(1);
      const { site, land } = summitOf(w);
      expect(site).toBeDefined();
      // Its plot gets none of the map's extras (`summitPlot`): no old industries' sites on it.
      expect(summitPlot(w.landscape.secretPlan!, p.px, p.pz)).toBe(true);
      expect(land.sites ?? []).toHaveLength(0);
      const g = land.grid;
      const f = frameOf(site.piece);
      for (const [c, r] of [...siteCells(f, "summit"), ...approachCells(f)]) expect(g.height[g.index(c, r)], `${c},${r}`).toBe(MAX_HEIGHT);
      // The land's rule holds: a level a square at most between neighbours.
      const col0 = p.px * PLOT_COLS;
      const row0 = p.pz * PLOT_ROWS;
      for (let r = row0; r < row0 + PLOT_ROWS; r++)
        for (let c = col0; c < col0 + PLOT_COLS; c++) {
          const h = g.height[g.index(c, r)];
          if (c + 1 < col0 + PLOT_COLS) expect(Math.abs(h - g.height[g.index(c + 1, r)]), `${c},${r}`).toBeLessThanOrEqual(1);
          if (r + 1 < row0 + PLOT_ROWS) expect(Math.abs(h - g.height[g.index(c, r + 1)]), `${c},${r}`).toBeLessThanOrEqual(1);
        }
    });
  }

  it("bought, its plot brings the summit's site onto the map, hidden, on its peak", () => {
    const w = createWorld(1234, false);
    const p = summitPlan(w.landscape)!;
    // (The plots between it and the start bought first, nearest it each time: a plot is bought beside the land.)
    for (let tries = 0; !w.landscape.grid.hasPlot(p.px, p.pz) && tries < 12; tries++) {
      const sale = plotsForSale(w.landscape).sort((a, b) => Math.hypot(a.px - p.px, a.pz - p.pz) - Math.hypot(b.px - p.px, b.pz - p.pz));
      expect(unlockPlot(w, sale[0].px, sale[0].pz)).not.toBeNull();
    }
    const site = w.landscape.secrets!.find((s) => s.kind === "summit")!;
    expect(site).toBeDefined();
    expect(site.found).toBeFalsy();
    const g = w.landscape.grid;
    for (const [c, r] of siteCells(frameOf(site.piece), "summit")) expect(g.height[g.index(c, r)]).toBe(MAX_HEIGHT);
  });

  it("found, its halt is laid on the peak's top and joins a line laid up to it there", async () => {
    const { buildStarterWorld } = await import("./world");
    const { Editor } = await import("../editor/editor");
    const { findSecret, haltPieceOf } = await import("./secrets");
    const { connectorRef, pieceOfRef } = await import("../track/layout");
    const { frameToWorld } = await import("../landscape/secrets");
    const w = buildStarterWorld();
    const q = summitPlan(w.landscape)!;
    expect(unlockPlot(w, q.px, q.pz)).not.toBeNull();
    const s = w.landscape.secrets!.find((x) => x.kind === "summit")!;
    const f = frameOf(s.piece);
    const editor = new Editor(w.layout, w.sim, () => {}, () => false);
    const a = frameToWorld(f, -216, 170);
    const top = editor.place("straight-108", { x: a.x, z: a.z, heading: f.heading }, MAX_HEIGHT * 48, false);
    expect(top).not.toBe(-1);
    const halt = findSecret(w, s);
    expect(haltPieceOf(w.layout, s)).toBe(halt);
    expect(pieceOfRef(w.layout.joinedConnector(connectorRef(halt, 0)))).toBe(top);
  });

  it("an older save (no summit in its plan) loads with one planned, off the land it has, and keeps it", () => {
    const w = createWorld(1234, false);
    const data = serializeWorld(w);
    data.landscape.secretPlan = data.landscape.secretPlan!.filter((p) => p.kind !== "summit");
    const back = deserializeWorld(data);
    expect(back.ok).toBe(true);
    if (!back.ok) return;
    const land = back.value.landscape;
    const p = summitPlan(land)!;
    expect(p).toBeDefined();
    expect(land.grid.hasPlot(p.px, p.pz)).toBe(false);
    expect(ringOf(p.px, p.pz)).toBeGreaterThan(0);
    const again = deserializeWorld(serializeWorld(back.value));
    expect(again.ok && summitPlan(again.value.landscape)).toEqual(p);
  });
});

describe("the summit: opening and its stages", () => {
  const summit = wonderOf("summit");
  const site = (): SecretSite => ({ id: 0, kind: "summit", piece: { x: 0, z: 0, heading: 0 }, plot: { px: 2, pz: 0 } });

  it("opens with a City on the map and its rows learned, each said on its card", () => {
    expect(wonderOpen(summit, 2, new Set(["rack", "tunnels"])).open).toBe(false);
    expect(wonderOpen(summit, 3, new Set(["rack"])).open).toBe(false);
    const o = wonderOpen(summit, 3, new Set(["rack", "tunnels"]));
    expect(o.open).toBe(true);
    expect(o.needs.map((n) => n.label)).toEqual(["A town grown into a City", "Mountain railway learned", "Tunnels learned"]);
  });

  it("a stage is started for its coins, takes only what it lacks, and is done when its goods are in", () => {
    const s = site();
    const p = new Progress();
    p.coins = 400;
    // Not found yet: nothing to start.
    expect(startStage(s, p)).toBe("Nothing to start");
    s.found = true;
    expect(nextStage(s)?.name).toBe("The foundations");
    expect(startStage(s, p)).toBe("🪙 100 short");
    expect(wonderLacks(s, "stone")).toBe(0);
    p.coins = 600;
    expect(startStage(s, p)).toBeNull();
    expect(p.coins).toBe(100);
    expect(stageUnderWay(s)?.name).toBe("The foundations");
    expect(wonderLacks(s, "stone")).toBe(24);
    expect(wonderLacks(s, "coal")).toBe(0);
    expect(wonderTake(s, "coal")).toBe(false);
    for (let i = 0; i < 24; i++) expect(wonderTake(s, "stone")).toBe(true);
    expect(wonderTake(s, "stone")).toBe(false);
    expect(stageFilled(s)).toBe(false);
    expect(stageFill(s)).toBeCloseTo(24 / 44);
    expect(advanceWonder(s)).toBe(-1);
    for (let i = 0; i < 20; i++) wonderTake(s, "planks");
    expect(stageFilled(s)).toBe(true);
    expect(advanceWonder(s)).toBe(0);
    expect(stagesDone(s)).toBe(1);
    expect(stageUnderWay(s)).toBeNull();
    expect(nextStage(s)?.name).toBe("The lodge");
  });

  it("opening night counts riders off at its halt from when it starts, and then it's built", () => {
    const s = { ...site(), found: true, stage: 3, trips: 500 };
    const p = new Progress();
    p.coins = 0;
    expect(startStage(s, p)).toBeNull();
    for (let i = 0; i < 10; i++) wonderTake(s, "bread");
    for (let i = 0; i < 8; i++) wonderTake(s, "icecream");
    expect(stageFilled(s)).toBe(false);
    s.trips = 579;
    expect(stageFilled(s)).toBe(false);
    s.trips = 580;
    expect(advanceWonder(s)).toBe(3);
    expect(stagesDone(s)).toBe(summit.stages.length);
    expect(nextStage(s)).toBeNull();
  });

  it("every wonder's stages and rows are real: research rows that exist, goods that are goods", async () => {
    const { BLUEPRINTS } = await import("./blueprints");
    const ids = new Set(BLUEPRINTS.map((b) => b.id));
    for (const w of WONDERS) for (const s of w.stems) expect(ids.has(s.id), s.id).toBe(true);
  });
});
