import { type PerspectiveCamera, Quaternion, Vector3 } from "three";
import { CELL, FEAT_BUILDING, FEAT_DEPOT, FEAT_FIELD, FEAT_SHED, FEAT_STATION, FEAT_TREE, type LandscapeGrid, SURF_RIVER, SURF_SAND, SURF_SEA, SURF_TOWN } from "../landscape/grid";
import type { AmbientEye } from "../render/ambient";
import type { ToyAudio } from "./audio";
import { PLACES, type Place } from "./clips";

/** With no train running, the background rests this long after the player last touched anything (ms). */
export const REST_MS = 3 * 60_000;
/** The view is looked at again at most this often (ms), and only if it or the land has changed. */
export const LOOK_MS = 250;

/** The view is sampled at this many points across and down. */
const COLS = 9;
const ROWS = 7;
/** How much of the view (0 to 1) each kind of place fills to be fully heard. */
const FULL: Record<Exclude<Place, "meadow">, number> = { woods: 0.25, water: 0.1, harbour: 0.25, town: 0.2, farm: 0.15, works: 0.06 };
/** A square's size on screen (px): at `near` places are heard fully, at `far` and under it at `FAR_LEVEL`. */
const NEAR_PX = 34;
const FAR_PX = 8;
const FAR_LEVEL = 0.3;
/** …and the meadow, which is always there, at this much. */
const FAR_MEADOW = 0.45;
/** How far the meadow gives way to a place that fills the view. */
const GIVE_WAY = 0.35;

/** What a square of the land sounds of (null: open grass, or off the land). */
export function placeOf(grid: LandscapeGrid, i: number): Exclude<Place, "meadow"> | null {
  if (i === -1) return null;
  const feature = grid.feature[i];
  if (feature === FEAT_TREE) return "woods";
  if (feature === FEAT_FIELD) return "farm";
  if (feature === FEAT_DEPOT || feature === FEAT_SHED) return "works";
  if (feature === FEAT_BUILDING || feature === FEAT_STATION) return "town";
  const surface = grid.surface[i];
  if (surface === SURF_RIVER) return "water";
  if (surface === SURF_SEA || surface === SURF_SAND) return "harbour";
  if (surface === SURF_TOWN) return "town";
  return null;
}

/** Each layer's level (0 to 1) from the squares seen (−1: off the land) and how near they are (0 to 1). Fills `out`. */
export function mixOf(grid: LandscapeGrid, seen: readonly number[], near: number, out: Record<Place, number>): Record<Place, number> {
  for (const p of PLACES) out[p] = 0;
  for (const i of seen) {
    const p = placeOf(grid, i);
    if (p) out[p]++;
  }
  const scale = FAR_LEVEL + (1 - FAR_LEVEL) * near;
  let most = 0;
  for (const p of PLACES) {
    if (p === "meadow") continue;
    out[p] = Math.min(1, out[p] / Math.max(1, seen.length) / FULL[p]) * scale;
    most = Math.max(most, out[p]);
  }
  out.meadow = (1 - GIVE_WAY * most) * (FAR_MEADOW + (1 - FAR_MEADOW) * near);
  return out;
}

/** What the background needs of the game. */
export interface AmbienceView {
  readonly camera: PerspectiveCamera;
  readonly eye: Pick<AmbientEye, "pixels">;
  readonly landscape: { readonly grid: LandscapeGrid };
  readonly paused: boolean;
}

/**
 * The background: the place in view, heard. `frame` is called every frame and costs a few comparisons while neither the
 * view nor the land changes; a changed one is looked at `LOOK_MS` apart at most (63 squares looked up).
 */
export class Ambience {
  private readonly mix = Object.fromEntries(PLACES.map((p) => [p, 0])) as Record<Place, number>;
  private readonly seen: number[] = [];
  private readonly at = new Vector3();
  private lookedAt = -Infinity;
  private resting = true;
  /** When the camera last moved or a train last ran. */
  private activeAt = -Infinity;
  /** What the mix was worked out from. */
  private readonly key = new Vector3(NaN, 0, 0);
  private readonly keyTurn = new Quaternion();
  private grid: LandscapeGrid | null = null;
  private revision = -1;

  constructor(
    private readonly game: AmbienceView,
    private readonly audio: Pick<ToyAudio, "setPlace" | "setDistance" | "touchedAt">,
  ) {}

  /** This frame's background. `running`: is any train? */
  frame(now: number, running: boolean): void {
    const { camera, landscape, paused } = this.game;
    const moved = !this.key.equals(camera.position) || !this.keyTurn.equals(camera.quaternion);
    if (moved || running) this.activeAt = now;
    const rest = paused || now - Math.max(this.audio.touchedAt, this.activeAt) > REST_MS;
    if (rest) {
      if (!this.resting) for (const p of PLACES) this.audio.setPlace(p, 0);
      this.resting = true;
      return;
    }
    const { grid } = landscape;
    const changed = this.resting || moved || grid !== this.grid || grid.revision !== this.revision;
    if (!changed || (!this.resting && now - this.lookedAt < LOOK_MS)) return;
    this.resting = false;
    this.lookedAt = now;
    this.key.copy(camera.position);
    this.keyTurn.copy(camera.quaternion);
    this.grid = grid;
    this.revision = grid.revision;
    this.lookAt(grid);
    for (const p of PLACES) this.audio.setPlace(p, this.mix[p]);
  }

  /** Works the mix out from the ground seen at a grid of points on the screen. */
  private lookAt(grid: LandscapeGrid): void {
    const { camera, eye } = this.game;
    this.seen.length = 0;
    let px = 0;
    let hits = 0;
    for (let r = 0; r < ROWS; r++) {
      for (let c = 0; c < COLS; c++) {
        const ray = this.at.set(((c + 0.5) / COLS) * 2 - 1, ((r + 0.5) / ROWS) * 2 - 1, 0.5).unproject(camera).sub(camera.position);
        if (ray.y >= 0) {
          this.seen.push(-1); // (sky)
          continue;
        }
        const t = -camera.position.y / ray.y;
        const x = camera.position.x + ray.x * t;
        const z = camera.position.z + ray.z * t;
        this.seen.push(grid.cellAtWorld(x, z));
        px += eye.pixels(x, 0, z, CELL);
        hits++;
      }
    }
    const near = hits === 0 ? 0 : Math.min(1, Math.max(0, (px / hits - FAR_PX) / (NEAR_PX - FAR_PX)));
    this.audio.setDistance(1 - near);
    mixOf(grid, this.seen, near, this.mix);
  }
}
