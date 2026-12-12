/**
 * What's on the track ahead of a train that it stands short of, and the caps on its speed for them (`Sim.move`): points
 * or a crossing another train is on or coming onto (`crossCap`, with the claims trains make on them), and a rack it may
 * not climb (`rackCap`). Split out of `Sim` (sim.ts), which makes it once and keeps `rackHeld` as a delegate.
 */
import { getPieceDef, isRack, overlaps, pathLength, type Layout, type PieceDef } from "../track";
import { ACCELERATION, stopDistance } from "./brakes";
import { CAR_SPECS } from "./cars";
import { SIM_DT, SIM_HZ } from "./clock";
import { ADV_OK, advanceCursor, type Cursor } from "./cursor";
import { crossAdv, crossAt, MAX_BLOCK } from "./look";
import type { HeldHow, Train } from "./sim";
import { hasEngine, trainKey } from "./train-cars";

/**
 * Where paths meet (a crossing, a switch's roads by its stem: see `track/points.ts` `overlaps`): how far (mm) past its stopping
 * distance a train looks for a piece another train is on or coming onto by a path that meets its own, and how far
 * (mm) short of that piece its front face stops.
 */
const CROSS_LOOK = 24;
const CROSS_GAP = 4;
/**
 * A train coming up to facing points that another train has just left waits this long (s) once they're clear before it
 * goes onto them: time for the player to throw them, so the two go different ways.
 */
export const POINTS_CLEAR_S = 0.5;
/** A train that may not climb a rack stops with its nose this far (mm) short of the rack's joint. */
const RACK_GAP = 6;
/** Paths a piece may have, for keying a piece's path (`crossClaims`). */
const MAX_PATHS = 16;

/** What the track ahead needs of the sim: its track and trains, and the hooks routing and the modes set on it. */
export interface TrackAheadHost {
  readonly layout: Layout;
  readonly byId: ReadonlyMap<number, Train>;
  readonly ticks: number;
  readonly holdsAhead: ((train: Train, pieceId: number, path: number) => boolean) | null;
  readonly waitsAt: ((train: Train) => number) | null;
  readonly mayRack: ((train: Train) => boolean) | null;
  holdBy(train: Train, by: Train, how: HeldHow): void;
  trainByKey(key: number): Train | undefined;
}

export class TrackAhead {
  constructor(private readonly sim: TrackAheadHost) {}

  /** The racks on the layout, found again when its pieces change (`Layout.piecesVersion`). */
  private racks = new Set<number>();
  private racksVersion = -1;
  /** The tick each train (by id) last stood short of a rack it may not climb, and that rack. */
  private readonly rackStops = new Map<number, { tick: number; pieceId: number }>();

  /**
   * Who's on the way onto each piece where paths meet, by the path it'll take (`pieceId * MAX_PATHS + path`): the train,
   * and the tick it said so (good that tick and the next). See `crossCap`.
   */
  private readonly crossClaims = new Map<number, { key: number; tick: number }>();
  /** Points a train coming up to them last saw another train on (`onPoints`), and when. */
  private readonly pointsSeen = new Map<number, { key: number; tick: number }>();

  /** The racks on the layout (piece ids), found again when its pieces change. */
  private racksNow(): ReadonlySet<number> {
    if (this.racksVersion !== this.sim.layout.piecesVersion) {
      this.racksVersion = this.sim.layout.piecesVersion;
      this.racks.clear();
      for (const id of this.sim.layout.pieceIds()) if (isRack(this.sim.layout.getPiece(id)!.type)) this.racks.add(id);
    }
    return this.racks;
  }

  /** Is any of this train's axles on a rack? */
  /** (Not private: `Sim.move` asks.) */
  onRack(train: Train): boolean {
    const racks = this.racksNow();
    if (racks.size === 0) return false;
    for (const b of train.bogies) if (racks.has(b.pieceId)) return true;
    return false;
  }

  /**
   * The speed a train may run at to stop short of a rack ahead that it may not climb (`mayRack`): Infinity when it may,
   * or there's none within its stopping distance. On one already (put down there), it goes on. A walk over the few
   * pieces ahead, only while the layout has a rack.
   */
  /** (Not private: `Sim.move` asks.) */
  rackCap(train: Train, v: number): number {
    const racks = this.racksNow();
    if (racks.size === 0 || this.sim.mayRack === null || this.sim.mayRack(train)) return Infinity;
    const inset = CAR_SPECS[train.cars[0].kind].bogieInset;
    const look = stopDistance(v) + v * SIM_DT + CROSS_LOOK + inset + RACK_GAP;
    const c = crossAt;
    Object.assign(c, train.bogies[0]);
    let dist = -c.s;
    for (let k = 0; k < MAX_BLOCK; k++) {
      const piece = this.sim.layout.getPiece(c.pieceId);
      if (!piece) break;
      if (racks.has(c.pieceId)) {
        if (k === 0) return Infinity;
        const room = dist - inset - RACK_GAP;
        if (room < 0.5) {
          this.rackStops.set(train.id, { tick: this.sim.ticks, pieceId: c.pieceId });
          return 0;
        }
        return Math.sqrt(2 * ACCELERATION * (room - 0.5));
      }
      const len = pathLength(getPieceDef(piece.type, piece.flipped).paths[c.pathIndex].geom);
      dist += len;
      if (dist - inset - RACK_GAP > look) break;
      advanceCursor(this.sim.layout, c, len - c.s + 0.01, null, crossAdv);
      if (crossAdv.status !== ADV_OK) break;
      c.s = 0;
    }
    return Infinity;
  }

  /** The rack a train stands short of, unable to climb it (no rack engine: `mayRack`), or −1. For its card. */
  rackHeld(trainId: number): number {
    const r = this.rackStops.get(trainId);
    if (!r) return -1;
    if (r.tick < this.sim.ticks - 2) {
      this.rackStops.delete(trainId);
      return -1;
    }
    return r.pieceId;
  }

  /**
   * The speed a train may run at to stop short of the next piece where its path meets another's (a crossing, a
   * switch's other road: `overlaps`) that another train is on, or is coming onto (it said so this tick or last, in
   * `crossClaims`), by a path that meets its own: Infinity when there's none within its stopping distance. Else it
   * says it's coming onto each such piece it'll reach, so the first to come near one goes over and the other waits
   * (whichever lines they're on, or none). Only pieces where paths meet cost more than a lookup.
   */
  /** (Not private: `Sim.move` asks.) */
  crossCap(train: Train, v: number): number {
    const inset = CAR_SPECS[train.cars[0].kind].bogieInset;
    const look = stopDistance(v) + v * SIM_DT + CROSS_LOOK + inset + CROSS_GAP;
    const c = crossAt;
    Object.assign(c, train.bogies[0]);
    // How far ahead of the front axle the start of the piece c is on.
    let dist = -c.s;
    for (let k = 0; k < MAX_BLOCK; k++) {
      const piece = this.sim.layout.getPiece(c.pieceId);
      if (!piece) break;
      const def = getPieceDef(piece.type, piece.flipped);
      // Facing points ahead (a choice of way from the end it comes in by) with another train on them, or just off them:
      // it stops short till they've been clear `POINTS_CLEAR_S`, so the player can throw them between the two (the user,
      // 2026-11-05: "this will let the player toggle the switch if they want the trains to go different directions").
      // (Booked ahead for it: its own, the other trains keep off them by its booking and its claim. Facing points just
      // left by another train still hold it the while, booked or not: the player's moment to throw them between the two.)
      const mine = k > 0 && this.sim.holdsAhead !== null && this.sim.holdsAhead(train, c.pieceId, c.pathIndex);
      if (k > 0 && facingChoice(def, c)) {
        const by = this.onPoints(train, c.pieceId);
        if (by) {
          const room = dist - inset - CROSS_GAP;
          if (room < 0.5) this.sim.holdBy(train, by, "follow");
          return room < 0.5 ? 0 : Math.sqrt(2 * ACCELERATION * (room - 0.5));
        }
      }
      const mask = overlaps(def)[c.pathIndex] ?? 0;
      if (mask !== 0) {
        // (On it already: it goes on over, saying so.)
        const by = k === 0 ? null : this.crossHeld(train, c.pieceId, mask, mine);
        if (by) {
          const room = dist - inset - CROSS_GAP;
          // (Claims long stale are forgotten now and then.)
          if (this.crossClaims.size > 64) for (const [key, cl] of this.crossClaims) if (cl.tick < this.sim.ticks - 1) this.crossClaims.delete(key);
          if (room < 0.5) this.sim.holdBy(train, by, "cross");
          return room < 0.5 ? 0 : Math.sqrt(2 * ACCELERATION * (room - 0.5));
        }
        // (Held short of these points by routing: it isn't coming onto them yet, nor beyond.)
        if (k > 0 && this.sim.waitsAt !== null && this.sim.waitsAt(train) === c.pieceId) break;
        const key = c.pieceId * MAX_PATHS + c.pathIndex;
        const claim = this.crossClaims.get(key);
        if (claim) {
          claim.key = trainKey(train);
          claim.tick = this.sim.ticks;
        } else this.crossClaims.set(key, { key: trainKey(train), tick: this.sim.ticks });
      }
      const len = pathLength(def.paths[c.pathIndex].geom);
      dist += len;
      if (dist - inset - CROSS_GAP > look) break;
      // (Onto the next piece, a whisker in.)
      advanceCursor(this.sim.layout, c, len - c.s + 0.01, null, crossAdv);
      if (crossAdv.status !== ADV_OK) break;
      // (Measured from the piece's start.)
      c.s = 0;
    }
    return Infinity;
  }

  /**
   * Another train with an engine on these points, or one that was (seen by a train coming up to them) less than
   * `POINTS_CLEAR_S` ago; else null. (Wagons with no engine on them aren't: an engine runs onto them and couples.)
   */
  private onPoints(train: Train, pieceId: number): Train | null {
    for (const t of this.sim.byId.values()) {
      if (t === train || t.derailed || !hasEngine(t)) continue;
      for (const b of t.bogies)
        if (b.pieceId === pieceId) {
          this.pointsSeen.set(pieceId, { key: trainKey(t), tick: this.sim.ticks });
          return t;
        }
    }
    const seen = this.pointsSeen.get(pieceId);
    if (!seen) return null;
    if (this.sim.ticks - seen.tick >= POINTS_CLEAR_S * SIM_HZ) {
      this.pointsSeen.delete(pieceId);
      return null;
    }
    const t = this.sim.trainByKey(seen.key);
    return t && t !== train && !t.derailed ? t : null;
  }

  /** Another train on, or coming onto, a piece by one of the paths in `mask` (a bit each), or null. */
  private crossHeld(train: Train, pieceId: number, mask: number, onOnly = false): Train | null {
    for (const t of this.sim.byId.values()) {
      if (t === train || t.derailed) continue;
      for (const b of t.bogies) if (b.pieceId === pieceId && (mask >> b.pathIndex) & 1) return t;
    }
    // (Its own, booked: only a train on it counts.)
    if (onOnly) return null;
    for (let m = mask, p = 0; m !== 0; m >>= 1, p++) {
      if ((m & 1) === 0) continue;
      const claim = this.crossClaims.get(pieceId * MAX_PATHS + p);
      if (!claim || claim.key === trainKey(train) || claim.tick < this.sim.ticks - 1) continue;
      const t = this.sim.trainByKey(claim.key);
      if (t && !t.derailed) return t;
    }
    return null;
  }

  /** A train turned round (`Sim.turnAround`): its stand short of a rack ends. */
  forget(trainId: number): void {
    this.rackStops.delete(trainId);
  }
}

/** Does the cursor's path come onto its piece at an end with a choice of way (facing points; not a turntable's deck)? */
function facingChoice(def: PieceDef, c: Cursor): boolean {
  if (def.paths.length < 2 || def.gated) return false;
  const path = def.paths[c.pathIndex];
  if (!path) return false;
  const entry = c.reversed ? path.to : path.from;
  if (entry === null) return false;
  let n = 0;
  for (const p of def.paths) if ((p.from === entry && p.to !== null) || p.to === entry) n++;
  return n > 1;
}
