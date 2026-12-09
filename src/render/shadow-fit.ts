import { Vector3, type PerspectiveCamera } from "three";

/** Fitting the sun's shadow frustum to what the camera sees, so shadows stay crisp up close. */

const MIN_RADIUS = 500;
const MAX_RADIUS = 3200;

/** Whether the shadow frustum should be refitted: the view has panned or zoomed enough to matter. */
export function shouldRefit(current: { x: number; z: number; radius: number }, x: number, z: number, radius: number): boolean {
  const moved = Math.hypot(x - current.x, z - current.z);
  return moved > current.radius * 0.1 || Math.abs(radius - current.radius) > current.radius * 0.1;
}

const near = new Vector3();
const far = new Vector3();
const SAMPLES = [
  [-1, -1], [1, -1], [-1, 1], [1, 1], [0, 1], [0, -1], [-1, 0], [1, 0],
] as const;

/**
 * Shadow frustum half-size (mm) that covers the ground the camera can actually see: the farthest point, from the
 * target, where the view's corner and edge rays meet the floor. A view reaching the horizon gets the whole mat.
 */
export function shadowRadiusForView(camera: PerspectiveCamera, target: Vector3): number {
  let r = 0;
  for (const [x, y] of SAMPLES) {
    near.set(x, y, -1).unproject(camera);
    far.set(x, y, 1).unproject(camera).sub(near);
    // Rays that never come down to the floor see all the way to the horizon.
    if (far.y > -1e-6) return MAX_RADIUS;
    const t = -near.y / far.y;
    r = Math.max(r, Math.hypot(near.x + far.x * t - target.x, near.z + far.z * t - target.z));
  }
  return Math.min(MAX_RADIUS, Math.max(MIN_RADIUS, r * 1.05));
}

/** How far the sun's shadow camera stands back from the ground it's fitted on (mm), along the light. */
export const SUN_DISTANCE = 6000;
/**
 * How far the shadow camera may slide along the light from where it was fitted (mm) before it's fitted again: a pan
 * across the ground slides the ground nearer or further from it (its box reaches `SUN_DISTANCE` each way, less its near
 * plane and what stands on the ground).
 */
const DRIFT_LIMIT = 2500;

/** The sun's shadow camera's axes, as three's `lookAt` makes them for a camera looking back along `dir` (towards the sun). */
export interface LightAxes {
  readonly x: Vector3;
  readonly y: Vector3;
  readonly z: Vector3;
}

export function lightAxes(dir: { x: number; y: number; z: number }): LightAxes {
  const z = new Vector3(dir.x, dir.y, dir.z).normalize();
  const x = new Vector3(0, 1, 0).cross(z).normalize();
  return { x, y: new Vector3().crossVectors(z, x), z };
}

/**
 * Where the shadow camera stands, in the light's own frame: across the light in whole texels of its map (`ka`, `kb`:
 * so its texels stay put on the ground as it moves, and shadows' edges don't crawl as the view pans), and along it at
 * `depth` (mm), kept from one fit to the next: moved only across the light, everything's depth in its map stays the
 * same, so what's drawn in it moves by whole texels and can be copied rather than drawn again (`followShadow`).
 */
export interface ShadowGrid {
  /** Half the side of the square it sees (mm). */
  radius: number;
  /** Its map's texels a side. */
  size: number;
  ka: number;
  kb: number;
  depth: number;
}

/** A texel's side (mm). */
export const texelOf = (g: ShadowGrid): number => (2 * g.radius) / g.size;

/** The shadow camera's position (world mm). */
export function gridEye(g: ShadowGrid, axes: LightAxes, out = new Vector3()): Vector3 {
  const t = texelOf(g);
  return out
    .copy(axes.x)
    .multiplyScalar(g.ka * t)
    .addScaledVector(axes.y, g.kb * t)
    .addScaledVector(axes.z, g.depth);
}

const eye = new Vector3();
/** Where the shadow camera's middle meets the ground (y 0). */
export function gridCentre(g: ShadowGrid, axes: LightAxes): { x: number; z: number; along: number } {
  gridEye(g, axes, eye);
  const along = eye.y / axes.z.y;
  return { x: eye.x - axes.z.x * along, z: eye.z - axes.z.z * along, along };
}

/** A shadow camera fitted afresh over (x, z) on the ground, its texels snapped to its map's grid. */
export function fitGrid(x: number, z: number, radius: number, size: number, axes: LightAxes): ShadowGrid {
  const t = (2 * radius) / size;
  return {
    radius,
    size,
    ka: Math.round((x * axes.x.x + z * axes.x.z) / t),
    kb: Math.round((x * axes.y.x + z * axes.y.z) / t),
    depth: x * axes.z.x + z * axes.z.z + SUN_DISTANCE,
  };
}

/**
 * Follow the view (looking at (x, z), its ground reaching `radius` from there) with the shadow camera: `"kept"` (it
 * stays), `"shifted"` (the view panned a tenth of the shadow camera's radius: the same camera moved across the light
 * by whole texels to be over it again: `grid`'s `ka` and `kb`), or `"refit"` (zoomed by a tenth, or slid too far
 * along the light: fitted afresh, as `fitGrid`). The same tenths as `shouldRefit`: the shadows reach as far past the
 * screen's edges as ever.
 */
export function followGrid(grid: ShadowGrid, x: number, z: number, radius: number, axes: LightAxes): "kept" | "shifted" | "refit" {
  const centre = gridCentre(grid, axes);
  if (!shouldRefit({ x: centre.x, z: centre.z, radius: grid.radius }, x, z, radius)) return "kept";
  if (Math.abs(radius - grid.radius) > grid.radius * 0.1) return "refit";
  // Over (x, z), the camera's depth kept: how far along the light that puts the ground.
  const along = grid.depth - (x * axes.z.x + z * axes.z.z);
  if (Math.abs(along - SUN_DISTANCE) > DRIFT_LIMIT) return "refit";
  const t = texelOf(grid);
  grid.ka = Math.round((x * axes.x.x + z * axes.x.z) / t);
  grid.kb = Math.round((x * axes.y.x + z * axes.y.z) / t);
  return "shifted";
}
