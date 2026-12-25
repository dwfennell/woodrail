import { describe, expect, it } from "vitest";
import { createWorld, farOpen, landForSale, plotsAround, plotsForSale, unlockPlot } from "../game/world";
import { coastOf, farDistance, farPlot, farPlots, farTowns, seaPlot, shoreDistance } from "./coast";
import { generatePlot, reachable } from "./generate";
import { forEachInPlot, PLOT_COLS, PLOT_ROWS, SURF_SEA } from "./grid";

const SEEDS = Array.from({ length: 40 }, (_, i) => i * 7919 + 1);

/** The strait's width in squares at each line across it, by a map's coast. */
function strait(seed: number): number[] {
  const c = coastOf(seed);
  const across = c.side === "n" || c.side === "s";
  const span = across ? PLOT_COLS : PLOT_ROWS;
  const deep = across ? PLOT_ROWS : PLOT_COLS;
  const out: number[] = [];
  const first = farPlots(c)[0];
  const a0 = (across ? first.px : first.pz) * span;
  for (let a = a0 + 12; a < a0 + 2 * span - 12; a++) {
    let n = 0;
    for (let k = 0; k < 2 * deep; k++) {
      const w = c.side === "s" || c.side === "e" ? c.plot * deep + k : (c.plot + 1) * deep - 1 - k;
      if (shoreDistance(c, across ? a : w, across ? w : a) <= 0) n++;
    }
    out.push(n);
  }
  return out;
}

describe("the far shore (spec 2026-12-24-far-shore.md)", () => {
  it("is four plots past the coast, across from the start, on every map with a sea", () => {
    for (const seed of SEEDS) {
      const c = coastOf(seed);
      const plots = farPlots(c);
      expect(plots.length).toBe(4);
      for (const p of plots) {
        expect(farPlot(c, p.px, p.pz)).toBe(true);
        expect(seaPlot(c, p.px, p.pz)).toBe(true);
      }
      const along = plots.map((p) => (c.side === "n" || c.side === "s" ? p.px : p.pz));
      expect(along.some((a) => a === -1 || a === 0)).toBe(true);
    }
    expect(farPlots(null)).toEqual([]);
  });

  it("lies over a strait 12 to 36 squares wide, its own land all inside its plots", () => {
    for (const seed of SEEDS) {
      const widths = strait(seed);
      expect(Math.min(...widths), `seed ${seed}`).toBeGreaterThanOrEqual(12);
      expect(Math.max(...widths), `seed ${seed}`).toBeLessThanOrEqual(36);
      const c = coastOf(seed);
      const xs = farPlots(c).map((p) => p.px);
      const zs = farPlots(c).map((p) => p.pz);
      const c0 = Math.min(...xs) * PLOT_COLS;
      const c1 = (Math.max(...xs) + 1) * PLOT_COLS;
      const r0 = Math.min(...zs) * PLOT_ROWS;
      const r1 = (Math.max(...zs) + 1) * PLOT_ROWS;
      for (let col = c0 - 3; col < c1 + 3; col++) for (let row = r0 - 3; row < r1 + 3; row++) {
        const inside = col > c0 && col < c1 - 1 && row > r0 && row < r1 - 1;
        if (!inside) expect(farDistance(c, col, row), `${seed} ${col},${row}`).toBeLessThanOrEqual(0);
      }
    }
  });

  it("leaves every plot of the mainland as it was: a coast plot's land asks the mainland's shore alone", () => {
    for (const seed of SEEDS.slice(0, 12)) {
      const c = coastOf(seed);
      for (const a of [-1, 0]) {
        const [px, pz] = c.side === "n" || c.side === "s" ? [a, c.plot] : [c.plot, a];
        for (let col = px * PLOT_COLS; col < (px + 1) * PLOT_COLS; col++) for (let row = pz * PLOT_ROWS; row < (pz + 1) * PLOT_ROWS; row++) expect(farDistance(c, col, row)).toBeLessThan(0);
      }
    }
  });

  it("has three towns on its four plots, each reached from its edge, and an old industry", () => {
    const short: string[] = [];
    for (const seed of SEEDS) {
      const w = createWorld(seed, true, true, true);
      const c = w.landscape.coast!;
      let towns = 0;
      let sites = 0;
      for (const p of farPlots(c)) {
        const land = landForSale(w.landscape, p.px, p.pz);
        expect(land.towns.length, `${seed} ${p.px},${p.pz}`).toBeLessThanOrEqual(farTowns(c, p.px, p.pz));
        towns += land.towns.length;
        sites += land.sites?.length ?? 0;
        expect(reachable(generatePlot(seed, p.px, p.pz, c)), `${seed}`).toBe(true);
        let dry = 0;
        const g = land.grid;
        forEachInPlot(0, p, (i) => void (dry += g.surface[i] === SURF_SEA ? 0 : 1));
        expect(dry / (PLOT_COLS * PLOT_ROWS), `${seed} ${p.px},${p.pz} dry`).toBeGreaterThan(0.4);
      }
      if (towns < 3) short.push(`${seed}: ${towns}`);
      expect(sites, `${seed} sites`).toBeGreaterThan(0);
    }
    expect(short).toEqual([]);
  });

  it("isn't for sale from the mainland's coast till one of its plots is the map's; then the rest are", () => {
    const w = createWorld(11, true, true, true);
    const c = w.landscape.coast!;
    const far = farPlots(c);
    // (Out to the coast across from it, the player's way.)
    for (let n = 0; n < 12; n++) {
      const p = plotsForSale(w.landscape).sort((a, b) => Math.min(...far.map((f) => Math.hypot(a.px - f.px, a.pz - f.pz))) - Math.min(...far.map((f) => Math.hypot(b.px - f.px, b.pz - f.pz))))[0];
      expect(farPlot(c, p.px, p.pz)).toBe(false);
      unlockPlot(w, p.px, p.pz);
    }
    const near = far.find((f) => [[1, 0], [-1, 0], [0, 1], [0, -1]].some(([dx, dz]) => w.landscape.grid.hasPlot(f.px + dx, f.pz + dz)))!;
    expect(near).toBeDefined();
    expect(farOpen(w.landscape)).toBe(false);
    expect(unlockPlot(w, near.px, near.pz)).toBeNull();
    // Seen, though: all four are among the land around.
    for (const f of far) expect(plotsAround(w.landscape).some((p) => p.px === f.px && p.pz === f.pz)).toBe(true);
    expect(unlockPlot(w, near.px, near.pz, true)).not.toBeNull();
    expect(farOpen(w.landscape)).toBe(true);
    expect(plotsForSale(w.landscape).filter((p) => farPlot(c, p.px, p.pz)).length).toBeGreaterThanOrEqual(2);
    // Never the open sea beside it.
    for (const p of plotsForSale(w.landscape)) expect(seaPlot(c, p.px, p.pz) && !farPlot(c, p.px, p.pz)).toBe(false);
  });
});
