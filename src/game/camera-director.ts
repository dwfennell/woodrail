import { PerspectiveCamera, Spherical, Vector3 } from "three";
import type { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import { damp, easeInOutCubic } from "../lib/tween";

/** Camera distance at which a sphere of `radius` just fits the view (the narrower of the two fovs decides). */
export function frameDistance(radius: number, fovDeg: number, aspect: number): number {
  const vHalf = (fovDeg * Math.PI) / 360;
  const hHalf = Math.atan(Math.tan(vHalf) * aspect);
  return radius / Math.sin(Math.min(vHalf, hHalf));
}

/**
 * A view of some places (on the ground, mm) with the two furthest apart along the screen's long side (up the screen on
 * a phone held upright, across it on a wide one): where to look, how far back, and which way to face (`theta`, as
 * three's Spherical has it). `margin` is room round the places. With one place, `theta` is null (face as before).
 */
export function frameAlong(
  points: readonly { x: number; z: number }[],
  fovDeg: number,
  aspect: number,
  margin: number,
): { x: number; z: number; distance: number; theta: number | null } {
  let a = points[0];
  let b = points[0];
  let far = 0;
  if (points.length <= 16) {
    for (const p of points) {
      for (const q of points) {
        const d = Math.hypot(p.x - q.x, p.z - q.z);
        if (d > far) {
          far = d;
          a = p;
          b = q;
        }
      }
    }
  } else {
    // Many places (a big layout's track): the two furthest along its bounding box's longer side, near enough.
    const xs0 = points.reduce((m, p) => (p.x < m.x ? p : m));
    const xs1 = points.reduce((m, p) => (p.x > m.x ? p : m));
    const zs0 = points.reduce((m, p) => (p.z < m.z ? p : m));
    const zs1 = points.reduce((m, p) => (p.z > m.z ? p : m));
    [a, b] = xs1.x - xs0.x >= zs1.z - zs0.z ? [xs0, xs1] : [zs0, zs1];
    far = Math.hypot(a.x - b.x, a.z - b.z);
  }
  const xs = points.map((p) => p.x);
  const zs = points.map((p) => p.z);
  const x = (Math.min(...xs) + Math.max(...xs)) / 2;
  const z = (Math.min(...zs) + Math.max(...zs)) / 2;
  const vHalf = (fovDeg * Math.PI) / 360;
  const hHalf = Math.atan(Math.tan(vHalf) * aspect);
  const long = Math.max(vHalf, hHalf);
  const short = Math.min(vHalf, hHalf);
  // The span fits the long side, and the places' own surroundings the short one.
  const distance = Math.max((far / 2 + margin) / Math.sin(long), margin / Math.sin(short));
  if (far < 1) return { x, z, distance, theta: null };
  // The camera stands back along `theta`: facing along the span puts it up the screen.
  const along = Math.atan2(b.x - a.x, b.z - a.z);
  return { x, z, distance, theta: aspect < 1 ? along : along + Math.PI / 2 };
}

/**
 * Where to look from, and how far back, so that `points` (in the world, mm) all show inside `rect` (px on a
 * `width`×`height` view: the part of the screen not under the HUD) with `margin` px to spare, the camera at polar angle
 * `phi` and heading `theta` (as three's Spherical has them) about the point it looks at, `camera` giving the lens. By
 * the points' own projections, so a tilted view's near and far ends and the HUD's bars are allowed for (a guess from
 * the field of view alone left a long line off the ends of a phone). A few rounds of moving and zooming to suit.
 */
/** The part of the view (px) that shows the map: not under the top bar, the tray, an open card or a sheet. */
export interface ViewRoom {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

const aimCam = new PerspectiveCamera();
const aimSph = new Spherical();
const aimV = new Vector3();
/**
 * Where to look (the controls' target) so that `target` shows in the middle of `room` rather than of the screen, the
 * camera `distance` away at `phi`, `theta` about where it looks (`camera` gives the lens; the view is `width`×`height`
 * px). Moving the camera along the ground moves every ground point on screen alike, so one step is exact: the target
 * goes by however far the room's middle is from the screen's, as seen on the ground at the target's height. Written
 * into `out`.
 */
export function aimInRoom(target: Vector3, distance: number, phi: number, theta: number, camera: PerspectiveCamera, width: number, height: number, room: ViewRoom, out = new Vector3()): Vector3 {
  aimCam.copy(camera);
  aimCam.position.setFromSpherical(aimSph.set(distance, phi, theta)).add(target);
  aimCam.lookAt(target);
  aimCam.updateMatrixWorld();
  const cx = (room.left + room.right) / 2;
  const cy = (room.top + room.bottom) / 2;
  aimV.set((cx / width) * 2 - 1, 1 - (cy / height) * 2, 0.5).unproject(aimCam).sub(aimCam.position);
  // (Looking up at the room's middle, or along the ground: as it was.)
  if (aimV.y >= -1e-9) return out.copy(target);
  const k = (target.y - aimCam.position.y) / aimV.y;
  // The ground under the room's middle; the target goes as far the other way.
  return out.set(2 * target.x - (aimCam.position.x + aimV.x * k), target.y, 2 * target.z - (aimCam.position.z + aimV.z * k));
}

export function fitToRect(
  points: readonly Vector3[],
  camera: PerspectiveCamera,
  phi: number,
  theta: number,
  rect: { left: number; top: number; right: number; bottom: number },
  width: number,
  height: number,
  margin: number,
  minDistance = 0,
  maxDistance = Infinity,
): { target: Vector3; distance: number } {
  const cam = camera.clone();
  const target = new Vector3();
  for (const p of points) target.add(p);
  target.divideScalar(Math.max(1, points.length)).setY(0);
  // Start from a guess, the points' spread at a distance that shows it whole, then correct it.
  let spread = 1;
  for (const p of points) spread = Math.max(spread, p.distanceTo(target));
  let distance = frameDistance(spread, cam.fov, cam.aspect);
  const v = new Vector3();
  const place = () => {
    cam.position.setFromSpherical(new Spherical(distance, phi, theta)).add(target);
    cam.lookAt(target);
    cam.updateMatrixWorld();
  };
  const goalW = Math.max(1, rect.right - rect.left - 2 * margin);
  const goalH = Math.max(1, rect.bottom - rect.top - 2 * margin);
  const box = { x0: 0, x1: 0, y0: 0, y1: 0 };
  const measure = () => {
    place();
    box.x0 = box.y0 = Infinity;
    box.x1 = box.y1 = -Infinity;
    for (const p of points) {
      v.copy(p).project(cam);
      const x = ((v.x + 1) / 2) * width;
      const y = ((1 - v.y) / 2) * height;
      box.x0 = Math.min(box.x0, x);
      box.x1 = Math.max(box.x1, x);
      box.y0 = Math.min(box.y0, y);
      box.y1 = Math.max(box.y1, y);
    }
  };
  const ground = (sx: number, sy: number): Vector3 | null => {
    v.set((sx / width) * 2 - 1, 1 - (sy / height) * 2, 0.5).unproject(cam).sub(cam.position);
    if (v.y >= -1e-9) return null;
    return cam.position.clone().addScaledVector(v, -cam.position.y / v.y);
  };
  for (let round = 0; round < 6; round++) {
    // Zoom so the spread fills the room (on screen, size goes as one over distance)...
    // (Within the distances it may be glided to: the move into the room is worked out at the distance it ends at. A
    // lone point has no spread, so its fit closes right in, and a shift made there was lost when moved back: QA.)
    measure();
    distance = Math.min(maxDistance, Math.max(minDistance, distance * Math.max((box.x1 - box.x0) / goalW, (box.y1 - box.y0) / goalH, 0.05)));
    // ...and move so its middle is the room's: by the ground under the two, as seen from there. (Measured again at the
    // new distance: a move worked out at the old one was off by as much as the zoom changed, which in a thin room far
    // from the screen's middle, a phone's band above a tall card, left the route 13-70 px under it: QA, route-ux F5.)
    measure();
    const from = ground((box.x0 + box.x1) / 2, (box.y0 + box.y1) / 2);
    const to = ground((rect.left + rect.right) / 2, (rect.top + rect.bottom) / 2);
    if (from && to) target.add(from.sub(to)).setY(0);
  }
  return { target, distance };
}

/**
 * Near clipping plane for a camera `distance` from what it looks at. Depth precision falls with the square of
 * distance over the near plane, so a fixed close plane makes the felt's hem, the rivers and the blocks' painted tops
 * shimmer against what's under them in wide views. Scaling it with distance keeps that steady while staying well
 * short of anything in view (the camera is never steeper than its polar limit above the ground).
 */
export function nearPlaneFor(distance: number): number {
  return Math.max(5, distance / 30);
}

/**
 * Far out, the view is held to the table (bug report 2026-11-29, "zoomed out far enough this looks odd": a line's
 * sheet open, the view pulled back and panned to the land's edge, two thirds of the screen was haze and the countryside
 * beyond, the map small in a corner). Three limits that tighten only as the view pulls back, so close up nothing
 * changes:
 *
 * - `heldBounds`: the point looked at is kept in from the land's edge by about half the ground the view spans
 *   (`farInset`): at the zoom limit, near the land's middle.
 * - `maxPolarFor`: the view looks down more steeply (no lower than `FAR_MAX_POLAR` from straight down), so the horizon
 *   and the hazy countryside don't fill the top of the screen.
 * - `landMaxDistance`: no further out than shows the whole land (a small land isn't seen from as far as a big one).
 *
 * All a few multiplications, no allocation: set every frame.
 */
export const NEAR_MAX_POLAR = 1.42;
export const FAR_MAX_POLAR = 0.95;
/** The tilt limit eases from `NEAR_MAX_POLAR` to `FAR_MAX_POLAR` between these distances (mm). */
export const FAR_TILT_FROM = 3000;
export const FAR_TILT_TO = 9000;
/** Ground the view may show past the land's edge before the look-at point is held in (mm). */
export const FAR_EDGE_SLACK = 1500;
/** A land's whole span fits the zoom limit's view this many times over (with the haze around it). */
const LAND_FIT = 0.85;
/** The zoom limit is never nearer than this (a tiny land: still a way out). */
export const LAND_MAX_MIN = 6000;

export function maxPolarFor(distance: number): number {
  const t = Math.min(1, Math.max(0, (distance - FAR_TILT_FROM) / (FAR_TILT_TO - FAR_TILT_FROM)));
  const e = t * t * (3 - 2 * t);
  return NEAR_MAX_POLAR + (FAR_MAX_POLAR - NEAR_MAX_POLAR) * e;
}

/** How far in from the land's edge (mm) the look-at point is held from `distance` mm out. 0 close up. */
export function farInset(distance: number, fovDeg: number): number {
  return Math.max(0, distance * Math.tan((fovDeg * Math.PI) / 360) - FAR_EDGE_SLACK);
}

/** `land` pulled in by `inset` on every side, never past its middle (in place in `out`). */
export function heldBounds(land: ViewBounds, inset: number, out: ViewBounds): ViewBounds {
  if (!Number.isFinite(land.x0 + land.x1 + land.z0 + land.z1)) return Object.assign(out, land);
  const cx = (land.x0 + land.x1) / 2;
  const cz = (land.z0 + land.z1) / 2;
  out.x0 = Math.min(cx, land.x0 + inset);
  out.x1 = Math.max(cx, land.x1 - inset);
  out.z0 = Math.min(cz, land.z0 + inset);
  out.z1 = Math.max(cz, land.z1 - inset);
  return out;
}

/** The zoom limit for a land (its bounds, mm): far enough to see it all, within `cap`. */
export function landMaxDistance(land: ViewBounds, fovDeg: number, cap: number): number {
  const half = Math.hypot(land.x1 - land.x0, land.z1 - land.z0) / 2;
  if (!Number.isFinite(half)) return cap;
  return Math.min(cap, Math.max(LAND_MAX_MIN, (LAND_FIT * half) / Math.tan((fovDeg * Math.PI) / 360)));
}

const sph = new Spherical();
const off = new Vector3();

/** Keep the camera within its distance range and above the polar limit (in place). */
export function clampView(target: Vector3, position: Vector3, minDist: number, maxDist: number, maxPolar: number): void {
  off.subVectors(position, target);
  sph.setFromVector3(off);
  sph.radius = Math.min(maxDist, Math.max(minDist, sph.radius));
  sph.phi = Math.min(maxPolar, Math.max(0.05, sph.phi));
  position.copy(target).add(off.setFromSpherical(sph));
}

/** A rectangle the camera may look at (world mm). */
export interface ViewBounds {
  x0: number;
  z0: number;
  x1: number;
  z1: number;
}

/** Keep the look-at point within the bounds (over the land), moving the camera by the same amount (in place). */
export function clampTarget(target: Vector3, position: Vector3, b: ViewBounds): void {
  const x = Math.min(b.x1, Math.max(b.x0, target.x));
  const z = Math.min(b.z1, Math.max(b.z0, target.z));
  position.x += x - target.x;
  position.z += z - target.z;
  target.x = x;
  target.z = z;
}

/**
 * How hard to pan when the pointer is near a screen edge: −1..1 per axis, zero outside a `zone`-pixel band,
 * ramping in quadratically.
 */
export function edgePan(x: number, y: number, w: number, h: number, zone: number, out: { dx: number; dy: number }): void {
  const ramp = (v: number, size: number) => {
    if (v < zone) return -(((zone - Math.max(0, v)) / zone) ** 2);
    if (v > size - zone) return ((Math.min(size, v) - (size - zone)) / zone) ** 2;
    return 0;
  };
  out.dx = ramp(x, w);
  out.dy = ramp(y, h);
}

export interface TapRecord {
  t: number;
  x: number;
  y: number;
}

export function isDoubleTap(prev: TapRecord | null, now: TapRecord, maxMs = 300, maxPx = 24): boolean {
  return !!prev && now.t - prev.t <= maxMs && Math.hypot(now.x - prev.x, now.y - prev.y) <= maxPx;
}

/** Interpolate between angles the short way round. */
export function lerpAngle(a: number, b: number, t: number): number {
  let d = (b - a) % (Math.PI * 2);
  if (d > Math.PI) d -= Math.PI * 2;
  if (d < -Math.PI) d += Math.PI * 2;
  return a + d * t;
}

interface Shot {
  fromTarget: Vector3;
  toTarget: Vector3;
  from: Spherical;
  to: Spherical;
  elapsed: number;
  duration: number;
  delay: number;
  /** Keep the destination on something moving (writes into the given vector; false when it's gone). */
  track?: (out: Vector3) => boolean;
  /** Its target is shown in the room's middle (see `CameraDirector.roomOf`). */
  inRoom?: boolean;
  /** Not stepped yet: its first step is the frame's capped `dt` (see `update`). */
  fresh: boolean;
}

const EDGE_PAN_SPEED = 0.9; // view distances per second at full push

/**
 * On touch, panning while placing waits and creeps (QA: the view ran off with the target mid-drag): the finger must stay
 * in a narrow band at the edge for EDGE_TOUCH_DWELL seconds before the view moves, then it eases in over
 * EDGE_TOUCH_RAMP seconds to EDGE_TOUCH_SPEED of the mouse's speed. A finger passing through the band, or resting
 * near the edge to place something there, leaves the view be.
 */
export const EDGE_TOUCH_ZONE = 36;
export const EDGE_TOUCH_DWELL = 0.5;
export const EDGE_TOUCH_RAMP = 0.3;
export const EDGE_TOUCH_SPEED = 0.5;
/** Frames a finger must be seen in the band, after the one it came in on, before the view moves (see `update`). */
export const EDGE_TOUCH_FRAMES = 3;

/**
 * How much of its speed an edge pan has, `held` seconds after the pointer came into the band (0 while waiting). A mouse
 * pans at once and in full; a finger waits, then eases in, and goes at most half as fast.
 */
export function edgeDwell(held: number, touch: boolean): number {
  if (!touch) return 1;
  if (held < EDGE_TOUCH_DWELL) return 0;
  return EDGE_TOUCH_SPEED * Math.min(1, (held - EDGE_TOUCH_DWELL) / EDGE_TOUCH_RAMP);
}
const ZOOM_RATE = 0.0026;
const ZOOM_LAMBDA = 22;
const FOLLOW_LAMBDA = 5;

/**
 * Moves the camera on the game's behalf: eased glides (fly-in, focus), smooth zoom toward the pointer, edge panning
 * while dragging, and following a train. Any direct camera input from the player cancels a glide.
 */
export class CameraDirector {
  private shot: Shot | null = null;
  private zoomGoal = -1;
  private readonly zoomAnchor = new Vector3();
  private followed: (() => Vector3 | null) | null = null;
  private readonly edge = { dx: 0, dy: 0 };
  private edgePointer: { x: number; y: number; zone: number; bottom?: number; touch: boolean } | null = null;
  /** A drag that asked to wait hasn't yet left the edge band: no panning until it does. */
  private edgeWaiting = false;
  /** How long (s) the pointer has been in the edge band (see `edgeDwell`). */
  private edgeHeld = 0;
  private readonly tmp = new Vector3();
  private readonly tmp2 = new Vector3();
  private readonly right = new Vector3();
  private readonly forward = new Vector3();
  /** Half extents of the area the camera may look at (the mat). */
  bounds: ViewBounds = { x0: -Infinity, z0: -Infinity, x1: Infinity, z1: Infinity };
  /**
   * The bounds that hold with the view `distance` mm out (the game holds a far view in from the land's edge:
   * `heldBounds`); null: `bounds` whatever the distance. A glide's goal is kept within those of where it ends, not
   * where it starts: from far out, a glide in to a point near the land's edge stopped short at the far view's held
   * bounds (e2e:landscaping: the hill square off the screen, its tap on nothing).
   */
  boundsFor: ((distance: number) => ViewBounds) | null = null;
  /**
   * The part of the view that shows the map (see `ViewRoom`), as the game measures it: glides asked to (`inRoom`), and
   * a followed train, centre their target there, not behind an open card. Measured only when it may have changed
   * (`roomChanged`), never per frame.
   */
  roomOf: (() => ViewRoom | null) | null = null;
  private room: ViewRoom | null = null;
  private roomStale = true;
  /** The HUD's layout changed (a card opened, closed or grew; the window turned): the room is measured again. */
  roomChanged(): void {
    this.roomStale = true;
  }
  private currentRoom(): ViewRoom | null {
    if (this.roomStale) {
      this.room = this.roomOf?.() ?? null;
      this.roomStale = false;
    }
    return this.room;
  }
  /** Where to look so `target` shows in the room's middle from `sph` (or `target` itself, with no room known). */
  private aimed(target: Vector3, s: Spherical, out: Vector3): Vector3 {
    const room = this.currentRoom();
    if (!room) return out.copy(target);
    const w = this.viewW;
    const h = this.viewH;
    if (w <= 0 || h <= 0) return out.copy(target);
    // (Asked every tick by `constrain`, with the camera still as often as not: worked out again only when what it's
    // worked from changed (the target, the view's angles and distance, the screen, the room, the lens).)
    const now = this.aimNow;
    const e = this.camera.projectionMatrix.elements;
    now[0] = target.x;
    now[1] = target.y;
    now[2] = target.z;
    now[3] = s.radius;
    now[4] = s.phi;
    now[5] = s.theta;
    now[6] = w;
    now[7] = h;
    now[8] = room.left;
    now[9] = room.top;
    now[10] = room.right;
    now[11] = room.bottom;
    for (let i = 0; i < 16; i++) now[12 + i] = e[i];
    let same = this.aimKeyed;
    for (let i = 0; same && i < 28; i++) if (now[i] !== this.aimKey[i]) same = false;
    if (same) return out.copy(this.aimWas);
    this.aimKeyed = true;
    this.aimKey.set(now);
    aimInRoom(target, s.radius, s.phi, s.theta, this.camera, w, h, room, out);
    this.aimWas.copy(out);
    return out;
  }
  /** `aimed`'s inputs when last worked out, and what it gave. */
  private readonly aimKey = new Float64Array(28);
  private readonly aimNow = new Float64Array(28);
  private aimKeyed = false;
  private readonly aimWas = new Vector3();
  private viewW = 0;
  private viewH = 0;
  private readonly followAim = new Vector3();

  constructor(
    private readonly camera: PerspectiveCamera,
    private readonly controls: OrbitControls,
  ) {
    controls.addEventListener("start", () => this.cancel());
  }

  /** True while a glide is running. */
  get busy(): boolean {
    return this.shot !== null;
  }

  /** Stop any glide or pending zoom where it is. */
  cancel(): void {
    this.shot = null;
    this.zoomGoal = -1;
  }

  /** Glide to look at `target` from `distance`, at polar angle `phi` (keeps the current heading unless given). */
  glideTo(
    target: Vector3,
    distance: number,
    opts: { phi?: number; theta?: number; duration?: number; delay?: number; track?: (out: Vector3) => boolean; inRoom?: boolean } = {},
  ): void {
    const c = this.controls;
    const from = new Spherical().setFromVector3(this.tmp.subVectors(this.camera.position, c.target));
    const to = new Spherical(distance, opts.phi ?? from.phi, opts.theta ?? from.theta);
    to.radius = Math.min(c.maxDistance, Math.max(c.minDistance, to.radius));
    to.phi = Math.min(c.maxPolarAngle, Math.max(0.05, to.phi));
    this.zoomGoal = -1;
    // (In the room: the target in the middle of what the map shows, above a card, not behind it. Measured afresh: a
    // card closed just now is still in the room the ResizeObserver last reported (it reports after the next layout),
    // and a glide set off in the same moment framed its target where the card had left room, under the goal bar
    // (e2e:water: the shipyard's card closed, the yard glided to, its tap on the bar). A layout read a glide.)
    if (opts.inRoom) this.roomStale = true;
    const goal = opts.inRoom ? this.aimed(target, to, new Vector3()) : target.clone();
    this.shot = { fromTarget: c.target.clone(), toTarget: this.onMat(goal, this.seenBounds(goal, to, this.boundsFor?.(to.radius) ?? this.bounds)), from, to, elapsed: 0, duration: opts.duration ?? 0.7, delay: opts.delay ?? 0, track: opts.track, inRoom: opts.inRoom, fresh: true };
  }

  /** Frame a point of interest of the given radius, keeping the viewing direction. Never zooms out. */
  focus(point: Vector3, radius: number): void {
    const current = this.camera.position.distanceTo(this.controls.target);
    const d = Math.min(frameDistance(radius, this.camera.fov, this.camera.aspect), current * 0.7);
    this.glideTo(point, d, { duration: 0.75, inRoom: true });
  }

  /** Follow a moving object (or stop following with null), easing to a lower, closer angle. */
  follow(position: (() => Vector3 | null) | null): void {
    this.followed = position;
    if (!position) return;
    const p = position();
    if (p) this.glideTo(p, 420, { phi: 1.08, duration: 0.9, inRoom: true });
  }

  get following(): boolean {
    return this.followed !== null;
  }

  /** Wheel zoom: ease toward a new distance, keeping the ground point under the pointer fixed on screen. */
  zoomAt(anchor: Vector3 | null, deltaY: number): void {
    const c = this.controls;
    this.shot = null;
    const current = this.camera.position.distanceTo(c.target);
    const base = this.zoomGoal > 0 ? this.zoomGoal : current;
    this.zoomGoal = Math.min(c.maxDistance, Math.max(c.minDistance, base * Math.exp(deltaY * ZOOM_RATE)));
    // A pointer out over the scenery anchors at the nearest point on the mat, where the view is allowed to go.
    this.onMat(this.zoomAnchor.copy(anchor ?? c.target));
  }

  /** Move a point onto the area the camera may look at (in place); `b` for the bounds as seen from a view (`seenBounds`). */
  private onMat(p: Vector3, b: ViewBounds = this.bounds): Vector3 {
    p.x = Math.min(b.x1, Math.max(b.x0, p.x));
    p.z = Math.min(b.z1, Math.max(b.z0, p.z));
    return p;
  }

  private readonly seen: ViewBounds = { x0: 0, z0: 0, x1: 0, z1: 0 };
  private readonly seenSph = new Spherical();
  private readonly seenAim = new Vector3();
  /**
   * The bounds for the point looked at from `s` about `target`, widened (never narrowed) so the ground in the room's
   * middle (the map above an open card) may be anywhere the bounds allow, not only the point behind the card the camera
   * looks at. QA (e2e route-ux F5): at 360x740 a train's full card leaves a 99 px room at the top; a route near the
   * land's edge needed the look-at point 600 mm past the bound, it was clamped, and the route stayed under the card.
   * With no room, or a room centred on the screen, they're the bounds. A few microseconds: no allocation.
   */
  private seenBounds(target: Vector3, s: Spherical, b: ViewBounds = this.bounds): ViewBounds {
    const a = this.currentRoom() ? this.aimed(target, s, this.seenAim) : this.seenAim.copy(target);
    // (Looking at `a` shows `target` in the room's middle: the bounds go as far the same way.)
    const dx = a.x - target.x;
    const dz = a.z - target.z;
    const o = this.seen;
    o.x0 = Math.min(b.x0, b.x0 + dx);
    o.x1 = Math.max(b.x1, b.x1 + dx);
    o.z0 = Math.min(b.z0, b.z0 + dz);
    o.z1 = Math.max(b.z1, b.z1 + dz);
    return o;
  }

  /**
   * While dragging a piece: pan when the pointer nears a screen edge (null when not dragging). `bottom` is where the
   * usable view ends (the top of the tray), so the bottom edge zone sits just above it. With `waitForExit`, a pointer
   * that arrives inside the band (a drag coming up out of the tray) doesn't pan until it has left the band once.
   * `zone` overrides the band's width (px).
   */
  setEdgePointer(p: { x: number; y: number; touch: boolean; bottom?: number; waitForExit?: boolean; zone?: number } | null): void {
    if (p && !this.edgePointer) this.edgeWaiting = !!p.waitForExit;
    if (!p) this.edgeHeld = 0;
    this.edgePointer = p ? { x: p.x, y: p.y, zone: p.zone ?? (p.touch ? EDGE_TOUCH_ZONE : 48), bottom: p.bottom, touch: p.touch } : null;
  }

  /** True when the last update panned the view (dragged things under the pointer need re-placing). */
  edgePanning = false;
  /** The pointer was in the edge band (and not waiting to leave it first) on the last update (see `update`). */
  private edgeIn = false;
  /** Frames the pointer has been in the band since the one it was first seen there in (see `update`). */
  private edgeFrames = 0;

  /**
   * `elapsed` is the real time since the last update, where `dt` is capped (a slow frame doesn't jump the view): the
   * wait before an edge pan is in real time, so it doesn't stretch on a phone running slowly.
   */
  update(dt: number, viewW: number, viewH: number, elapsed = dt): void {
    const c = this.controls;
    const cam = this.camera;
    if (viewW !== this.viewW || viewH !== this.viewH) {
      this.viewW = viewW;
      this.viewH = viewH;
      this.roomStale = true;
    }
    this.edgePanning = false;

    if (this.shot) {
      const s = this.shot;
      if (s.track && !s.track(s.toTarget)) s.track = undefined;
      // (Within the bounds of where it ends: `boundsFor`.)
      this.onMat(s.toTarget, this.seenBounds(s.toTarget, s.to, this.boundsFor?.(s.to.radius) ?? this.bounds));
      // (By the time that's passed, not the frame's step capped at a tenth of a second: on a device that draws a frame
      // every few seconds a 0.9 s glide took a frame a tenth, crawling on for half a minute, QA. A long frame lands it.)
      // Its first step is capped all the same: the time before it is the frame that started it (a slow tap's handler,
      // QA: 683 ms on a slowed phone jumped the glide most of the way in its first frame), not time it was gliding.
      const step = s.fresh ? dt : elapsed;
      s.fresh = false;
      if (s.delay > 0) s.delay -= step;
      else {
        s.elapsed += step;
        const k = easeInOutCubic(s.elapsed / s.duration);
        c.target.lerpVectors(s.fromTarget, s.toTarget, k);
        sph.radius = s.from.radius + (s.to.radius - s.from.radius) * k;
        sph.phi = s.from.phi + (s.to.phi - s.from.phi) * k;
        sph.theta = lerpAngle(s.from.theta, s.to.theta, k);
        cam.position.copy(c.target).add(off.setFromSpherical(sph));
        if (s.elapsed >= s.duration) this.shot = null;
      }
    } else if (this.zoomGoal > 0) {
      // Scale the view about the anchor: the anchor stays put on screen while the camera closes in.
      const d = cam.position.distanceTo(c.target);
      const next = damp(d, this.zoomGoal, ZOOM_LAMBDA, elapsed);
      const k = next / d;
      c.target.sub(this.zoomAnchor).multiplyScalar(k).add(this.zoomAnchor);
      cam.position.sub(this.zoomAnchor).multiplyScalar(k).add(this.zoomAnchor);
      if (Math.abs(next - this.zoomGoal) < 0.5) this.zoomGoal = -1;
    }

    if (this.followed && !this.shot) {
      let p = this.followed();
      if (!p) this.followed = null;
      else {
        // (Kept in the room's middle, as seen from where the camera is now.)
        p = this.aimed(p, sph.setFromVector3(this.tmp.subVectors(cam.position, c.target)), this.followAim);
        this.tmp2.copy(c.target);
        c.target.set(damp(c.target.x, p.x, FOLLOW_LAMBDA, dt), damp(c.target.y, p.y, FOLLOW_LAMBDA, dt), damp(c.target.z, p.z, FOLLOW_LAMBDA, dt));
        cam.position.add(this.tmp.subVectors(c.target, this.tmp2));
      }
    } else if (this.followed && this.shot) {
      // Keep the glide's destination on the moving train.
      const p = this.followed();
      if (p) {
        const t = this.shot.inRoom ? this.aimed(p, this.shot.to, this.shot.toTarget) : this.shot.toTarget.copy(p);
        this.onMat(t, this.seenBounds(t, this.shot.to));
      }
    }

    if (this.edgePointer) {
      edgePan(this.edgePointer.x, this.edgePointer.y, viewW, this.edgePointer.bottom ?? viewH, this.edgePointer.zone, this.edge);
      const inBand = this.edge.dx !== 0 || this.edge.dy !== 0;
      if (!inBand) this.edgeWaiting = false;
      // (Held from the frame it's first seen in the band: counted from the frame before, the first one in, where frames
      // come slowly (QA's box: about one a second), was past the dwell already, and a stroke let go just after reaching
      // the band panned the view, or didn't, by a frame's timing (QA, branch-z-near: 1 piece or 2 by the run).)
      // A finger also waits `EDGE_TOUCH_FRAMES` frames in the band after that one, however long they take: half a second
      // at 60 fps is 30 frames, and where they come slowly, one long frame isn't a finger resting there.
      const held = inBand && !this.edgeWaiting;
      this.edgeHeld = held ? (this.edgeIn ? this.edgeHeld + elapsed : 0) : 0;
      this.edgeFrames = held ? (this.edgeIn ? this.edgeFrames + 1 : 0) : 0;
      this.edgeIn = held;
      const push = this.edgePointer.touch && this.edgeFrames < EDGE_TOUCH_FRAMES ? 0 : edgeDwell(this.edgeHeld, this.edgePointer.touch);
      if (inBand && !this.edgeWaiting && push > 0) {
        const dist = cam.position.distanceTo(c.target);
        cam.getWorldDirection(this.forward);
        this.forward.y = 0;
        this.forward.normalize();
        this.right.set(-this.forward.z, 0, this.forward.x);
        const step = EDGE_PAN_SPEED * push * dist * dt;
        this.tmp.copy(this.right).multiplyScalar(this.edge.dx * step).addScaledVector(this.forward, -this.edge.dy * step);
        c.target.add(this.tmp);
        cam.position.add(this.tmp);
        this.edgePanning = true;
      }
    }

    this.constrain();
  }

  /** Pull the view back within bounds: target over the mat, distance and tilt within limits. */
  constrain(): void {
    const c = this.controls;
    const s = this.seenSph.setFromVector3(this.tmp.subVectors(this.camera.position, c.target));
    // (The bounds for the view's distance now: a glide's last frame came in close, and the bounds of the frame before,
    // far out, held it in short of where it was sent. `bounds` is set after the director's update each frame.)
    clampTarget(c.target, this.camera.position, this.seenBounds(c.target, s, this.boundsFor?.(s.radius) ?? this.bounds));
    clampView(c.target, this.camera.position, c.minDistance, c.maxDistance, c.maxPolarAngle);
  }
}
