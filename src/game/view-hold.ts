import { Vector3 } from "three";
import { PLOT_DEPTH, PLOT_WIDTH } from "../landscape";
import { NEAR_MAX_POLAR as NEAR_MAX_POLAR_ANGLE, farInset, heldBounds, landMaxDistance, maxPolarFor, type ViewBounds } from "./camera-director";
import { summitPoint } from "./world";
import type { Game } from "./game";

/**
 * How far the camera may pull back: the same however big the land grows, so (with the view's reach: see `viewReach`)
 * only so much of the world is ever drawn.
 */
export const MAX_DISTANCE = 14000;

/** Room round the summit's site the camera may look to (mm): the site and its peak's slopes. */
export const SUMMIT_ROOM_MM = 400;

/** What holding and framing the view needs of the game. */
type ViewHost = Pick<Game, "camera" | "controls" | "director" | "landscape" | "layout" | "trainView" | "steepAllowed" | "invalidate">;

/**
 * Where the camera may look and how far out (the land's bounds, held in far out: see `heldBounds`), and putting it on
 * a view: framing the layout, looking at a point, following a car. Owned by `Game`.
 */
export class ViewHold {
  /** The land's bounds for the look-at point (half a plot past its edge), before the far view holds them in. */
  private landBounds: ViewBounds = { x0: -Infinity, z0: -Infinity, x1: Infinity, z1: Infinity };
  /** The zoom limit for this land (`landMaxDistance`); the map view may go out to `MAX_DISTANCE`. */
  private landMax = MAX_DISTANCE;
  /** The inset the bounds were last held in by (`farInset`, rounded): set again only when it changes. */
  private heldInset = -1;
  /** The bounds a view `distance` mm out is held to (`CameraDirector.boundsFor`: a glide's goal), reused. */
  private readonly glideBounds: ViewBounds = { x0: 0, z0: 0, x1: 0, z1: 0 };
  private choosingLandOn = false;
  private followCarId = -1;

  constructor(private readonly game: ViewHost) {}

  /**
   * Far out, the view is held to the table (see `heldBounds` in camera-director.ts): the zoom limit, the tilt limit and
   * the look-at point's bounds, for the view's distance now. Not for the map view (it looks straight down, as far out
   * as it needs). A few multiplications a frame, no allocation.
   */
  boundsAt(distance: number): ViewBounds {
    if (this.choosingLand) return Object.assign(this.glideBounds, this.wideBounds());
    const inset = this.game.steepAllowed ? 0 : Math.round(farInset(distance, this.game.camera.fov) / 10) * 10;
    return heldBounds(this.landBounds, inset, this.glideBounds);
  }

  /**
   * Add land is open: the look-at point may go a plot and a half past the land, not held in far out, so a plot for
   * sale (beyond the land's edge) can be framed whole above the card. (QA: held in, a phone choosing a plot on the
   * camera's side was left with it off the screen's edge.) Back as it was when Add land closes.
   */
  get choosingLand(): boolean {
    return this.choosingLandOn;
  }
  set choosingLand(on: boolean) {
    if (on === this.choosingLandOn) return;
    this.choosingLandOn = on;
    this.heldInset = -1;
    this.holdFarView();
  }

  /** The land with a plot and a half round it (where the look-at point may go while choosing land). */
  private wideBounds(): ViewBounds {
    const e = this.game.landscape.grid.extent();
    const m = 1.5 * PLOT_WIDTH;
    return { x0: Math.min(this.landBounds.x0, e.x0 - m), z0: Math.min(this.landBounds.z0, e.z0 - m), x1: Math.max(this.landBounds.x1, e.x1 + m), z1: Math.max(this.landBounds.z1, e.z1 + m) };
  }

  holdFarView(): void {
    const { camera, controls, director } = this.game;
    const map = this.game.steepAllowed;
    controls.maxDistance = map ? MAX_DISTANCE : this.landMax;
    const dist = camera.position.distanceTo(controls.target);
    controls.maxPolarAngle = map ? NEAR_MAX_POLAR_ANGLE : maxPolarFor(dist);
    if (this.choosingLandOn) {
      // (−2: held wide while choosing land, set once.)
      if (this.heldInset === -2) return;
      this.heldInset = -2;
      Object.assign(director.bounds, this.wideBounds());
      return;
    }
    const inset = map ? 0 : Math.round(farInset(dist, camera.fov) / 10) * 10;
    if (inset === this.heldInset) return;
    this.heldInset = inset;
    heldBounds(this.landBounds, inset, director.bounds);
  }

  /** Where the camera may look: half a plot past the land, and as far as the summit's site (`summitPoint`). */
  fitBounds(): void {
    const e = this.game.landscape.grid.extent();
    const m = PLOT_DEPTH / 2;
    const b = { x0: e.x0 - m, z0: e.z0 - m, x1: e.x1 + m, z1: e.z1 + m };
    // (And as far as the summit's site, on land for sale beside it: the game arc's first wonder, in view from the start.)
    const top = summitPoint(this.game.landscape);
    if (top) {
      const r = SUMMIT_ROOM_MM;
      b.x0 = Math.min(b.x0, top.x - r);
      b.z0 = Math.min(b.z0, top.z - r);
      b.x1 = Math.max(b.x1, top.x + r);
      b.z1 = Math.max(b.z1, top.z + r);
    }
    this.landBounds = b;
    this.game.director.bounds = { ...b };
    this.landMax = landMaxDistance(this.landBounds, this.game.camera.fov, MAX_DISTANCE);
    this.heldInset = -1;
  }

  /** Point the camera at the layout from the current viewing direction, fitting it on screen. */
  frameLayout(): void {
    const { camera, controls, layout } = this.game;
    let minX = Infinity;
    let maxX = -Infinity;
    let minZ = Infinity;
    let maxZ = -Infinity;
    for (const id of layout.pieceIds()) {
      const p = layout.getPiece(id)!;
      minX = Math.min(minX, p.pose.x);
      maxX = Math.max(maxX, p.pose.x);
      minZ = Math.min(minZ, p.pose.z);
      maxZ = Math.max(maxZ, p.pose.z);
    }
    // Always include the land.
    const e = this.game.landscape.grid.extent();
    minX = Math.min(minX, e.x0);
    maxX = Math.max(maxX, e.x1);
    minZ = Math.min(minZ, e.z0);
    maxZ = Math.max(maxZ, e.z1);
    const cx = (minX + maxX) / 2;
    const cz = (minZ + maxZ) / 2;
    const radius = Math.hypot(maxX - minX, maxZ - minZ) / 2;
    const fov = (camera.fov * Math.PI) / 180;
    const fit = radius / Math.tan(fov / 2) / Math.min(1, camera.aspect);
    const dir = camera.position.clone().sub(controls.target).normalize();
    controls.target.set(cx, 0, cz);
    camera.position.set(cx, 0, cz).addScaledVector(dir, Math.min(fit * 0.62, controls.maxDistance));
    controls.update();
  }

  /**
   * Put the camera straight onto a view (no glide): looking at `target` from `distance`, tilted `phi` from straight
   * down, from the side it's on now.
   */
  lookAt(target: Vector3, distance: number, phi: number, theta: number | null = null): void {
    const { camera, controls } = this.game;
    const dir = camera.position.clone().sub(controls.target);
    dir.y = 0;
    if (theta !== null) dir.set(Math.sin(theta), 0, Math.cos(theta));
    if (dir.lengthSq() < 1e-6) dir.set(0, 0, 1);
    dir.normalize();
    controls.target.copy(target);
    camera.position.set(target.x + dir.x * Math.sin(phi) * distance, target.y + Math.cos(phi) * distance, target.z + dir.z * Math.sin(phi) * distance);
    controls.update();
    this.game.director.constrain();
    this.game.invalidate();
  }

  /** Follow a car with the camera (or stop following with −1). */
  follow(carId: number): void {
    this.followCarId = carId;
    const at = new Vector3();
    this.game.director.follow(
      carId === -1
        ? null
        : () => {
            if (this.followCarId !== carId) return null;
            const obj = this.game.trainView.carObject(carId);
            if (!obj) {
              this.followCarId = -1;
              return null;
            }
            return at.set(obj.position.x, obj.position.y + 20, obj.position.z);
          },
    );
  }

  get following(): number {
    return this.followCarId;
  }
}
