import { Frustum, Group, Matrix4, Mesh, Sphere, type Camera, type Object3D } from "three";
import { modelKey, type PropLibrary } from "./props/library";
import { AMBIENT_MIN_PX, type AmbientEye } from "./ambient";
import { BOAT_HULL, SHIP_HULL } from "../game/berth";
import { smooth } from "../game/harbours";

/** The boat that calls at harbours (a catalogue model; Asset Gen's own boats can take over later). */
const BOAT_ASSET = "veh-rowing-boat";
/** The cargo ship that calls instead, once Cargo ships is learned (water spec §5). */
const SHIP_ASSET = "water-cargo-ship";
/** How high a boat floats: its hull sits in the felt water (1.6 thick). */
export const FLOAT_Y = 0.6;
/**
 * Near the far end of its way (out at sea, or past the land's edge) a boat sinks below the sea's sheet as it goes, so it
 * comes in over the horizon and goes out the same way, not appearing or vanishing on the water in view (a desktop's
 * view of a harbour takes in its boat's starting point). `SINK_MM` down, over the last `SINK_RAMP` mm.
 */
export const SINK_MM = 90;
export const SINK_RAMP = 220;

/** Room round a boat's middle for the whole of it (and its shadow) when asking if it's in view. */
const BOAT_REACH = 120;
/** Seconds (game) a launched ship takes to turn from broadside to its way as it sets out. */
const LATE_TURN = 3;
/** A boat's length (mm), for the ambient rule: one drawn smaller than `AMBIENT_MIN_PX.boat` sails on unseen. */
const BOAT_SIZE = 100;

type Point = { readonly x: number; readonly z: number };

/** A boat on the move: along `way` over `seconds` from `start` (the view's clock: game seconds), then `done`. */
interface Sailing {
  boat: Object3D;
  way: readonly Point[];
  at: number[];
  seconds: number;
  leaving: boolean;
  start: number;
  done: (seen: boolean) => void;
  /** Was it in view at the last frame (so its leaving the view is drawn too)? */
  seen: boolean;
  /**
   * Leaving with no room ahead: it backs out stern first this far (mm, facing as it lay, `facing`), then turns onto
   * its way over the next `TURN` of its length. 0: it sails off bow first.
   */
  backOut: number;
  facing: number;
  /** Its hull's length (mm). */
  len: number;
  /**
   * Set out late (`arrive`'s `after`: a cargo ship launched at a shipyard): hidden till it starts, then turning from
   * broadside (`turn` radians off its way) as it gets going; its way starts at the yard, not out at sea, so it doesn't
   * rise from under the sea there.
   */
  late?: boolean;
  turn?: number;
}

/** How far ahead along its way, and behind, a boat looks to face (of its length): it swings round bends, a long hull slower. */
const LOOK = 0.4;
/** How far a boat that backed out from its berth takes to turn onto its way (of its length; at least `TURN_MIN` mm). */
const TURN = 1.25;
const TURN_MIN = 90;

const frustum = new Frustum();
const viewProj = new Matrix4();
const sphere = new Sphere();

/**
 * Boats calling at harbours (Game mode): one sails in along its way, stays tied up at the quay (drawn once), and
 * sails out the same way backwards. Moving boats are placed by game time (`clock`, as the harbour's own timetable is:
 * paused, they hold still; at 2× or 3× they keep pace with it, tying up as the goods come off the quay), and ask for a
 * frame to be drawn only while one moved in view.
 */
export class BoatsView {
  readonly group = new Group();
  /** Each harbour's boat that's in (sailing in, or tied up), by depot id. */
  private readonly docked = new Map<number, Object3D>();
  private readonly sailing: Sailing[] = [];
  /** Each harbour's boat still loading, by a token that a later arrive, a remove or a clear makes stale. */
  private readonly pending = new Map<number, number>();
  private token = 0;
  /** A boat moved while out of view since the shadows were last drawn for it (its old shadow may be on the map). */
  shadowsStale = false;

  /** The clock last seen by `update` (to skip a frame where game time stood still: paused). */
  private last = Number.NaN;

  constructor(
    private readonly library: PropLibrary,
    private readonly invalidate: () => void,
    /** Game seconds (the harbours' timetable runs on them). */
    private readonly clock: () => number = () => performance.now() / 1000,
  ) {
    this.group.name = "boats";
  }

  /**
   * A boat sails in to depot `depotId`'s quay along `way` (`seconds` long), and stays there. `after`: it sets out that
   * many game seconds from now, unseen till then (a cargo ship launched at a shipyard: once its slide down the ways is
   * done, from where the slide left it), turning from broadside (lying along `fromHeading`) as it gets going.
   */
  arrive(depotId: number, way: readonly Point[], seconds: number, ship = false, after = 0, fromHeading?: number): void {
    this.remove(depotId);
    if (way.length < 2) return;
    const token = ++this.token;
    this.pending.set(depotId, token);
    // (Timed from now, not from when its model comes: a slow load doesn't leave it behind the timetable.)
    const start = this.clock() + after;
    void this.boat(ship ? SHIP_ASSET : BOAT_ASSET).then((boat) => {
      // Gone, or another boat called, or a new map, while the model loaded.
      if (this.pending.get(depotId) !== token) return;
      this.pending.delete(depotId);
      if (!boat) return;
      boat.userData.ship = ship;
      this.docked.set(depotId, boat);
      this.group.add(boat);
      this.sail(boat, way, seconds, false, (seen) => seen && this.invalidate(), start, after > 0 ? (fromHeading ?? null) : undefined);
    });
  }

  /** The boat at depot `depotId` sails away along `way` (from its berth, in the order it sails), and is gone. */
  leave(depotId: number, way: readonly Point[], seconds: number): void {
    this.pending.delete(depotId);
    const boat = this.docked.get(depotId);
    this.docked.delete(depotId);
    if (!boat) return;
    this.stop(boat);
    if (way.length < 2) {
      this.dispose(boat);
      return;
    }
    // (In the order it sails: on ahead from its berth, or backing out the way it came where there's no room ahead.)
    this.sail(boat, way, seconds, true, (seen) => this.dispose(boat, seen));
  }

  /** The boat at depot `depotId` is gone at once (its harbour was taken up, or moved). */
  remove(depotId: number): void {
    this.pending.delete(depotId);
    const b = this.docked.get(depotId);
    this.docked.delete(depotId);
    if (!b) return;
    this.stop(b);
    this.dispose(b);
  }

  /** Every boat gone at once (a new map). */
  clear(): void {
    this.pending.clear();
    this.docked.clear();
    this.sailing.length = 0;
    this.group.clear();
  }

  /** The boat tied up at a harbour (not sailing in or out): its middle, heading and length; null if none. */
  dockedAt(depotId: number): { x: number; z: number; heading: number; len: number } | null {
    const boat = this.docked.get(depotId);
    if (!boat || this.sailing.some((s) => s.boat === boat)) return null;
    return { x: boat.position.x, z: boat.position.z, heading: -boat.rotation.y, len: boat.userData.ship ? SHIP_HULL.len : BOAT_HULL.len };
  }

  /** How many boats there are (tied up, or sailing in or out). */
  get count(): number {
    return this.group.children.length;
  }

  /**
   * Move the boats on (by the clock): true if one moved in view, so a frame should be drawn. `eye` (the ambient rule):
   * one too small on screen to see it move counts as out of view.
   */
  update(camera: Camera, eye: AmbientEye | null = null): boolean {
    if (this.sailing.length === 0) return false;
    const now = this.clock();
    // (Game time stood still, paused: nothing moved.)
    if (now === this.last) return false;
    this.last = now;
    viewProj.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
    frustum.setFromProjectionMatrix(viewProj);
    let draw = false;
    for (let i = this.sailing.length - 1; i >= 0; i--) {
      const s = this.sailing[i];
      // (A launched ship waiting for its slide to end: unseen, nothing to draw.)
      if (s.late && now < s.start) continue;
      s.boat.visible = true;
      const t = Math.min(s.seconds, Math.max(0, now - s.start));
      const u = t / s.seconds;
      place(s, ease(s, u));
      if (s.late && s.turn && t < LATE_TURN) {
        // From broadside, as it slid off the ways, to along its way.
        const f = t / LATE_TURN;
        s.boat.rotation.y += (1 - f * f * (3 - 2 * f)) * s.turn;
      }
      sphere.center.copy(s.boat.position);
      sphere.radius = BOAT_REACH;
      const seen = frustum.intersectsSphere(sphere) && (!eye || eye.pixels(sphere.center.x, sphere.center.y, sphere.center.z, BOAT_SIZE) >= AMBIENT_MIN_PX.boat);
      if (seen || s.seen) draw = true;
      else this.shadowsStale = true;
      s.seen = seen;
      if (t >= s.seconds) {
        this.sailing.splice(i, 1);
        s.done(seen);
      }
    }
    return draw;
  }

  /** `fromHeading`: set out late (a launched ship; null: no turn), lying along that heading. */
  private sail(boat: Object3D, squares: readonly Point[], seconds: number, leaving: boolean, done: (seen: boolean) => void, start = this.clock(), fromHeading?: number | null): void {
    // (Its corners rounder still, for a hull to swing through: the ends, and a straight run along the quay, stay put.)
    const way = smooth([...squares], 2);
    // Distances along the way, to move at an even speed.
    const at: number[] = [0];
    for (let k = 1; k < way.length; k++) at.push(at[k - 1] + Math.hypot(way[k].x - way[k - 1].x, way[k].z - way[k - 1].z));
    // By game time, not by frames: a slow device's frames (whose steps the game caps) don't leave the boat behind
    // its harbour's timetable, and a paused game holds it still.
    // (Leaving, a way that starts back over its stern: it backs out to where it came in along the quay, then turns.)
    const facing = -boat.rotation.y;
    let backOut = 0;
    if (leaving && way.length >= 2) {
      const dx = way[1].x - way[0].x;
      const dz = way[1].z - way[0].z;
      if (dx * Math.cos(facing) + dz * Math.sin(facing) < -0.5 * Math.hypot(dx, dz)) {
        // (As far as the way runs straight back.)
        let k = 1;
        while (k + 1 < way.length && Math.abs(angleDiff(Math.atan2(way[k + 1].z - way[k].z, way[k + 1].x - way[k].x), facing + Math.PI)) < 0.35) k++;
        backOut = at[k];
      }
    }
    const s: Sailing = { boat, way, at, seconds, leaving, start, done, seen: false, backOut, facing, len: boat.userData.ship ? SHIP_HULL.len : BOAT_HULL.len };
    if (fromHeading !== undefined) {
      s.late = true;
      place(s, 0);
      // (A hull slides off its ways sideways, along its yard's line: it turns from there to its way.)
      let d = fromHeading === null ? 0 : -fromHeading - boat.rotation.y;
      d -= Math.round(d / (2 * Math.PI)) * 2 * Math.PI;
      s.turn = d;
      boat.visible = this.clock() >= start;
    }
    const u = Math.min(1, Math.max(0, (this.clock() - start) / seconds));
    place(s, ease(s, u));
    this.sailing.push(s);
    // (Looked at on the next frame's `update`, paused too, which asks for a frame if it's in view: none is asked for
    // here, or a boat setting out at a harbour out of view drew one.)
    this.last = Number.NaN;
  }

  /** Stop moving `boat` (where it is). */
  private stop(boat: Object3D): void {
    const i = this.sailing.findIndex((s) => s.boat === boat);
    if (i !== -1) this.sailing.splice(i, 1);
  }

  /** `seen`: false for one gone out of view (nothing to draw; its shadow goes when next drawn). */
  private dispose(boat: Object3D, seen = true): void {
    this.group.remove(boat);
    if (seen) this.invalidate();
    else this.shadowsStale = true;
  }

  private async boat(asset: string): Promise<Object3D | null> {
    const model = await this.library.load(modelKey(asset)).catch(() => null);
    if (!model) return null;
    const g = new Group();
    for (const part of model.parts) {
      const m = new Mesh(part.geometry, part.material);
      // The library owns the geometry.
      m.userData.sharedGeometry = true;
      m.castShadow = true;
      g.add(m);
    }
    g.position.y = FLOAT_Y;
    return g;
  }
}

/**
 * How far along its way (0–1) a boat is at `u` of its time: easing in when arriving (slowing to the quay), out when
 * leaving (getting going); a launched ship both (it gets going from the ways, and slows to the quay).
 */
function ease(s: Sailing, u: number): number {
  return s.leaving ? u * u : s.late ? u * u * (3 - 2 * u) : 1 - (1 - u) * (1 - u);
}

/** The point `d` mm along a sailing boat's way. */
function pointAt(s: Sailing, d: number, out: { x: number; z: number }): { x: number; z: number } {
  const { way, at } = s;
  const total = at[at.length - 1];
  const dd = Math.max(0, Math.min(total, d));
  let k = 0;
  while (k < way.length - 2 && at[k + 1] < dd) k++;
  const a = way[k];
  const b = way[k + 1];
  const f = (dd - at[k]) / Math.max(1e-6, at[k + 1] - at[k]);
  out.x = a.x + (b.x - a.x) * f;
  out.z = a.z + (b.z - a.z) * f;
  return out;
}

/** The difference b − a between two angles, in (−π, π]. */
function angleDiff(b: number, a: number): number {
  let d = (b - a) % (Math.PI * 2);
  if (d > Math.PI) d -= Math.PI * 2;
  if (d <= -Math.PI) d += Math.PI * 2;
  return d;
}

const _a = { x: 0, z: 0 };
const _b = { x: 0, z: 0 };

/**
 * Put a sailing boat `u` (0–1) of the way along its way, facing along it: toward a point a little ahead (and from a
 * little behind), so it swings round the way's bends; backing out of a berth, facing as it lay, then turning.
 */
function place(s: Sailing, u: number): void {
  const { at, boat } = s;
  const total = at[at.length - 1] || 1;
  const d = u * total;
  const p = pointAt(s, d, _a);
  boat.position.x = p.x;
  boat.position.z = p.z;
  // (Over the horizon: sunk near the way's far end, its start coming in, its end going out.)
  // (A launched ship's way starts at its shipyard: afloat from the first.)
  const far = s.leaving ? total - d : s.late ? Number.POSITIVE_INFINITY : d;
  boat.position.y = FLOAT_Y - SINK_MM * Math.max(0, 1 - far / SINK_RAMP);
  const ahead = pointAt(s, d + LOOK * s.len, _b);
  const behind = pointAt(s, d - LOOK * s.len, _a);
  let heading = Math.atan2(ahead.z - behind.z, ahead.x - behind.x);
  if (s.backOut > 0) {
    const f = Math.min(1, Math.max(0, (d - s.backOut) / Math.max(TURN_MIN, TURN * s.len)));
    heading = s.facing + angleDiff(heading, s.facing) * f * f * (3 - 2 * f);
  }
  boat.rotation.y = -heading;
}
