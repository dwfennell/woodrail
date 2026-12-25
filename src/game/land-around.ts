import type { AroundPlot } from "../render/landscape-view";
import { PLOT_DEPTH, PLOT_WIDTH } from "../landscape";
import { plotKey, type PlotCoord } from "../landscape/grid";
import { hasLandForSale, landForSale, plotsAround, plotsForSale, prepareLandForSale } from "./world";
import type { Game } from "./game";

/** Cheap pieces of making the land around (a plot's land, its scenery) share a slice up to this long (ms). */
const AROUND_SLICE_MS = 8;
/**
 * A plot chosen in Add land, not all drawn yet: its pieces (its land, scenery, felt, the draw, its ruins) run on in one
 * frame up to this long (ms), dear or not, rather than a dear one a frame.
 */
const AROUND_CHOSEN_MS = 500;
/** Plots of the land around are drawn at most this many at a time (batches grow to it: see `prepare`). */
const AROUND_BATCH = 8;

/** What making the land around needs of the game. */
type AroundHost = Pick<Game, "landscape" | "landscapeView" | "controls" | "syncRuins" | "invalidate">;

/**
 * The land around the world, made and drawn a slice a frame (`prepare`, `frame`): the countryside beyond, then plot by
 * plot. `shown` is told the land around drawn so far; `made` when all of it is.
 */
export class LandAround {
  private token = 0;
  /** How many times the land around has been set making (`prepare`): a new world, or the land grew. */
  get runs(): number {
    return this.token;
  }
  /** The land around is being made ready, a slice at a time (`prepare`): its frames still to come, for `Game.settled`. */
  preparing = false;
  /** A plot of the land around wanted first (the one chosen in Add land: `want`), or null. */
  private first: PlotCoord | null = null;
  /** The ruins of the land around drawn so far are wanted in the next slice (a plot chosen: `want`). */
  private ruinsNow = false;
  /** The plots for sale (`plotsForSale`), for `orderRank`: worked out again when the land's plots change. */
  private saleKeys: { of: unknown; plots: number; keys: Set<number> } | null = null;
  /** The land around's next slice of work (`prepare`), run once a frame while it's being made; null when not. */
  private slice: (() => void) | null = null;

  constructor(
    private readonly game: AroundHost,
    private readonly shown: (around: AroundPlot[]) => void,
    private readonly made: () => void,
  ) {}

  /** The land around's next slice of work, if it's being made (once a frame, from `Game.frame`). */
  frame(): void {
    this.slice?.();
  }

  /** The land around that has been generated already, to show around the world. */
  ready(): AroundPlot[] {
    const land = this.game.landscape;
    return plotsAround(land)
      .filter((p) => hasLandForSale(land, p.px, p.pz))
      .map((p) => ({ ...p, land: landForSale(land, p.px, p.pz) }));
  }

  /**
   * A plot of the land around is wanted now (chosen in Add land before it's drawn): it's made and drawn next, ahead of
   * the rest. Nothing to do if it's drawn already.
   */
  want(p: PlotCoord): void {
    const drawn = this.game.landscapeView.aroundShown(p.px, p.pz);
    this.first = this.preparing && !drawn ? p : null;
    // (Drawn already in a batch, its ruins waiting for the end with the rest's: they're built next.)
    this.ruinsNow = this.preparing && drawn;
  }

  /**
   * The land around in the order it's made: a plot wanted first (`want`), then the plots for sale (beside the land:
   * what Add land offers), then the rest, each nearest the point the camera looks at first.
   */
  private order(all: readonly PlotCoord[]): PlotCoord[] {
    const t = this.game.controls.target;
    const far = (p: PlotCoord) => Math.hypot((p.px + 0.5) * PLOT_WIDTH - t.x, (p.pz + 0.5) * PLOT_DEPTH - t.z);
    return [...all].sort((a, b) => this.orderRank(a) - this.orderRank(b) || far(a) - far(b));
  }

  /** A plot of the land around's place in `order`: 0 wanted first, 1 for sale, 2 the rest. */
  private orderRank(p: PlotCoord): number {
    const first = this.first;
    if (first && p.px === first.px && p.pz === first.pz) return 0;
    const land = this.game.landscape;
    const g = land.grid;
    if (this.saleKeys?.of !== g || this.saleKeys.plots !== g.plots.length) this.saleKeys = { of: g, plots: g.plots.length, keys: new Set(plotsForSale(land).map((q) => plotKey(q.px, q.pz))) };
    return this.saleKeys.keys.has(plotKey(p.px, p.pz)) ? 1 : 2;
  }

  /**
   * Make the land around the world and draw it, a piece of work a slice between frames (so nothing stalls), each plot
   * drawn as soon as it's ready: the countryside beyond first (round all the land around there will be), then plot by
   * plot (`order`: one chosen in Add land first, then those for sale, nearest the view first), its land generated,
   * its scenery made, then it and any others ready drawn together (`LandscapeView.showAround`: only their tiles built
   * again). Does nothing more once it's all there; the same map set again finds it all made (`Game.setWorld`).
   */
  prepare(): void {
    const game = this.game;
    const land = game.landscape;
    const token = ++this.token;
    this.preparing = true;
    const all = plotsAround(land);
    const view = () => game.landscapeView;
    const key = (p: PlotCoord) => plotKey(p.px, p.pz);
    const ready = (p: PlotCoord) => hasLandForSale(land, p.px, p.pz) && view().aroundReady(p.px, p.pz);
    const shown = new Set<number>();
    let backdrop = false;
    /** The plots whose felt was extruded last (`warmAround`): drawn in the slice after. */
    let warmed = "";
    let ruins = false;
    /** Draws of the land around so far (`showAround`): batches grow with them. */
    let draws = 0;
    /** One piece of work: "dear" ends the slice, "cheap" leaves room for more in it, "done" when there's no more. */
    const work = (): "dear" | "cheap" | "done" => {
      // The countryside beyond, round all of it (kept for the same land around).
      if (!backdrop) {
        backdrop = true;
        view().prepareBackdrop(all);
        return "dear";
      }
      // The ruins and secrets on plots just drawn (their models, by tile), a slice after them.
      if (ruins || this.ruinsNow) {
        ruins = this.ruinsNow = false;
        game.syncRuins();
        return "dear";
      }
      const next = this.order(all).find((p) => !shown.has(key(p)) && !ready(p));
      // Draw what's ready and not drawn, a few plots at a time (each plot drawn on its own builds its neighbours' felt
      // again: a few at once build it once), its felt extruded in one slice, then drawn in the next.
      const waiting = all.filter((p) => !shown.has(key(p)) && ready(p));
      // When: the plot chosen in Add land at once; otherwise a batch at a time, the first one plot and each after twice
      // the last (up to `AROUND_BATCH`): a plot soon, and few draws in all.
      const chosen = waiting.some((p) => this.orderRank(p) === 0);
      const flush = !next || chosen || waiting.length >= Math.min(AROUND_BATCH, 2 ** draws);
      if (waiting.length > 0 && flush) {
        const around = all.filter((p) => shown.has(key(p)) || ready(p)).map((p) => ({ ...p, land: landForSale(land, p.px, p.pz) }));
        const now = around.map(key).join(",");
        if (warmed !== now) {
          warmed = now;
          view().warmAround(around, all);
          return "dear";
        }
        for (const p of waiting) shown.add(key(p));
        draws++;
        view().showAround(around, all);
        this.shown(around);
        if (this.first && shown.has(key(this.first))) this.first = null;
        // (The chosen plot's ruins and secrets drawn a slice after, if it has any; the rest's all at once at the end.)
        ruins =
          chosen &&
          waiting.some((p) => {
            const l = landForSale(land, p.px, p.pz);
            return (l.sites ?? []).length > 0 || (l.secrets ?? []).length > 0;
          });
        game.invalidate();
        return "dear";
      }
      if (!next) return "done";
      // The next plot's land (the plot, then its extras), then its scenery.
      if (!hasLandForSale(land, next.px, next.pz)) {
        prepareLandForSale(land, next.px, next.pz);
        return "cheap";
      }
      view().prepareAround({ ...next, land: landForSale(land, next.px, next.pz) });
      return "cheap";
    };
    // A slice each frame (`frame`), not on a timer: a timer starves on a slow machine, where each frame is long and
    // the browser, a frame always wanted (`setAnimationLoop`), runs the next frame first (on CI a chosen plot, drawn in
    // 3 s here, took 10 to 26 s, a slice every few seconds).
    const step = () => {
      if (token !== this.token) return void (this.slice = null);
      if (land !== game.landscape) {
        this.slice = null;
        this.preparing = false;
        return;
      }
      const t0 = performance.now();
      for (;;) {
        const r = work();
        if (r === "done") {
          this.slice = null;
          this.preparing = false;
          // (The summit's site, on the land around now made: the camera may look that far.)
          this.made();
          return;
        }
        // A plot chosen in Add land and not all drawn yet (it, then its ruins): its pieces go on in this frame, dear or
        // not, up to `AROUND_CHOSEN_MS` (it's what the player is looking at). Otherwise a dear piece ends the slice.
        const chosen = this.first !== null || this.ruinsNow || ruins;
        const spent = performance.now() - t0;
        if (chosen ? spent >= AROUND_CHOSEN_MS : r === "dear" || spent >= AROUND_SLICE_MS) break;
      }
    };
    this.slice = step;
  }
}
