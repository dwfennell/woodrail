import { Spherical, Vector3 } from "three";
import { PLOT_DEPTH, PLOT_WIDTH } from "../landscape";
import { flipCursor, type Cursor } from "../sim";
import { viewRoom } from "../ui/view-room";
import type { AppContext } from "./app-context";
import { fitToRect, type ViewRoom } from "./camera-director";

/** About how tall an engine stands (mm), to keep its top in view as well as its wheels. */
const ENGINE_TOP = 70;

export type RoomFramingHost = Pick<AppContext, "game">;

/**
 * The map's room (between the top bar and the tray, beside or above an open card or sheet) and framing things in it,
 * pulled out of `main.ts`: what the view glides to when a card, a goal or a sheet shows something on the map. Pure
 * over the game and the HUD's laid-out elements: it keeps nothing but the game.
 *
 * Its methods are arrow fields, so `boot()` can hand them on as they are.
 */
export class RoomFraming {
  constructor(private readonly host: RoomFramingHost) {}

  /**
   * The game's glides and a followed train centre their target in the room, not behind a card (QA: an engine glided to
   * sat under the card that was open). Measured when any of these changes size, never per frame. Called where `boot()`
   * did this, once the HUD's elements are there to observe.
   */
  attach(): void {
    const { game } = this.host;
    game.director.roomOf = () => this.measureRoom();
    const changed = new ResizeObserver(() => game.director.roomChanged());
    for (const e of document.querySelectorAll(".hud .tray, .hud .card, .hud .goals, .topbar")) changed.observe(e);
  }

  readonly measureRoom = (): (ViewRoom & { width: number; height: number }) | null => {
    const r = this.host.game.canvas.getBoundingClientRect();
    const rel = (e: Element) => {
      const b = e.getBoundingClientRect();
      return { left: b.left - r.left, top: b.top - r.top, right: b.right - r.left, bottom: b.bottom - r.top };
    };
    const room = viewRoom(r.width, r.height, [...document.querySelectorAll(".hud .brand, .hud .actions, .hud .goals")].map(rel), [...document.querySelectorAll(".hud .tray, .hud .tray-draw, .hud .tray-orient, .hud .card, .hud .coach")].map(rel));
    return room && { ...room, width: r.width, height: r.height };
  };

  readonly mapRoom = (): ViewRoom & { width: number; height: number } => {
    const room = this.measureRoom();
    if (room) return room;
    const r = this.host.game.canvas.getBoundingClientRect();
    return { left: 0, top: 0, right: r.width, bottom: r.height, width: r.width, height: r.height };
  };

  /** A piece's middle, on the ground. */
  readonly pieceSpot = (pieceId: number): Vector3 | null => {
    const p = this.host.game.layout.getPiece(pieceId);
    return p ? new Vector3(p.pose.x, p.y, p.pose.z) : null;
  };

  /**
   * Glide the view to show `points` in the map's room (above the card), at the camera's angle, `minDistance` to
   * `maxDistance` mm away (the furthest of `points`, last, are left out where they'd need it further, down to `fewest`).
   */
  readonly frameInRoom = (points: Vector3[], minDistance: number, maxDistance = this.host.game.controls.maxDistance, mustShow = 0, theta?: number, fewest = 2): void => {
    const { game } = this.host;
    const room = this.mapRoom();
    const now = new Spherical().setFromVector3(game.camera.position.clone().sub(game.controls.target));
    // (Facing as asked: along a goal's places, as Show me does.)
    if (theta !== undefined) now.theta = theta;
    const fitOf = (ps: Vector3[], min = minDistance, max = game.controls.maxDistance) => fitToRect(ps, game.camera, now.phi, now.theta, room, room.width, room.height, 32, min, max);
    // Too far out to show them all: the last (furthest) points go, down to the first two, so what's shown is near. The
    // first `mustShow` never go: they're shown however far out that takes (a line's stops: QA, planning zoomed in on
    // the train and left them off screen).
    let shown = points;
    let fit = fitOf(shown);
    while (fit.distance > maxDistance && shown.length > Math.max(fewest, mustShow)) fit = fitOf((shown = shown.slice(0, -1)));
    const cap = mustShow > 0 && shown.length <= mustShow ? Math.max(maxDistance, fit.distance) : maxDistance;
    const distance = Math.min(Math.max(fit.distance, minDistance), cap, game.controls.maxDistance);
    // (Held back from the fit's distance: where to look worked out again at the distance it's glided to.)
    if (Math.abs(distance - fit.distance) > 1) fit = fitOf(shown, distance, distance);
    game.follow(-1);
    game.director.glideTo(fit.target, distance, { theta: now.theta, duration: 0.7 });
  };

  /** A plot's corners on the ground and its badge (`showForSale`'s, 320 mm up): what framing a plot shows. */
  readonly plotFrame = (p: { px: number; pz: number }): Vector3[] => {
    const x0 = p.px * PLOT_WIDTH;
    const z0 = p.pz * PLOT_DEPTH;
    return [
      new Vector3(x0, 0, z0),
      new Vector3(x0 + PLOT_WIDTH, 0, z0),
      new Vector3(x0, 0, z0 + PLOT_DEPTH),
      new Vector3(x0 + PLOT_WIDTH, 0, z0 + PLOT_DEPTH),
      new Vector3(x0 + PLOT_WIDTH / 2, 320, z0 + PLOT_DEPTH / 2),
    ];
  };

  /** Are these points on screen in the map's room (with a margin), as the camera is now? */
  readonly inRoom = (points: readonly Vector3[], margin = 24): boolean => {
    const { game } = this.host;
    const room = this.mapRoom();
    const v = new Vector3();
    return points.every((p) => {
      v.copy(p).project(game.camera);
      const x = ((v.x + 1) / 2) * room.width;
      const y = ((1 - v.y) / 2) * room.height;
      return v.z < 1 && x >= room.left + margin && x <= room.right - margin && y >= room.top + margin && y <= room.bottom - margin;
    });
  };

  /** The open engine's card shows something on the map: the engine (both ends, and its top) and those points framed in the
   * map's room (between the bar at the top and the card), if they aren't all there now. Not zoomed in. */
  readonly showWithEngine = (carId: number, points: Vector3[]): void => {
    const { game } = this.host;
    const found = carId !== -1 ? game.sim.findCar(carId) : undefined;
    const ends = found ? [found.train.world[2 * found.index], found.train.world[2 * found.index + 1]].filter((w) => w) : [];
    const engine = ends.flatMap((w) => [new Vector3(w.x, 0, w.z), new Vector3(w.x, ENGINE_TOP, w.z)]);
    const all = [...engine, ...points];
    // (Followed, the camera keeps it in the room and goes on following: the way ahead isn't worth stopping that for.
    // QA: opening its card in landscape stopped following it, the Follow button still lit.)
    if (game.following === carId) return;
    if (all.length === 0 || this.inRoom(all)) return;
    this.frameInRoom(all, Math.min(game.camera.position.distanceTo(game.controls.target), 900));
  };

  /** The front of an engine's train, the way it's going (or, standing, the way its front faces), as a cursor. */
  readonly trainFront = (carId: number): Cursor | null => {
    const { game } = this.host;
    const found = carId !== -1 ? game.sim.findCar(carId) : undefined;
    if (!found) return null;
    const t = found.train;
    const engine = t.cars[found.index];
    const way = (engine.lever || 1) * engine.facing;
    const front: Cursor = { ...(way > 0 ? t.bogies[0] : t.bogies[t.bogies.length - 1]) };
    if (way < 0) flipCursor(game.layout, front);
    return front;
  };

  /** The open engine's train's middle, on the ground. */
  readonly trainSpot = (carId: number): Vector3 | null => {
    const found = carId !== -1 ? this.host.game.sim.findCar(carId) : undefined;
    const w = found?.train.world[2 * found.index];
    return w ? new Vector3(w.x, 0, w.z) : null;
  };
}
