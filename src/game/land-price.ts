import { farPlot, type Landscape, type PlotCoord } from "../landscape";
import { BANK_SHARE, hasBank } from "./places";
import { FAR_PLOT_PRICE, plotPrice } from "./towns";

/**
 * Coins for a plot of land for sale: the mainland's dearer the more of it the map has (`plotPrice`); the far shore's the
 * same always, and never counted toward the mainland's (spec 2026-12-24-far-shore.md). With a bank, a quarter less for
 * either. No plot: the mainland's next.
 */
export function landPrice(land: Landscape, plot: PlotCoord | null = null): number {
  const coast = land.coast ?? null;
  const bank = hasBank(land);
  if (plot && farPlot(coast, plot.px, plot.pz)) return bank ? Math.round(FAR_PLOT_PRICE * BANK_SHARE) : FAR_PLOT_PRICE;
  return plotPrice(land.grid.plots.filter((p) => !farPlot(coast, p.px, p.pz)).length, bank);
}
