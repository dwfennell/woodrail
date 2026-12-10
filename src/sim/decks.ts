/**
 * Decks: a turntable's or a transfer table's deck turning (or sliding) to another road, and the rides of the trains
 * standing on a deck while it goes, a lift's platform's included (`carry`). Split out of `Sim` (sim.ts), which keeps
 * the public calls and hands them on; the rides' state lives here.
 */
import { DECK_GLIDE_S, getPieceDef, normalizeAngle, type Layout, type PieceDef } from "../track";
import { SIM_HZ } from "./clock";
import type { WorldSample } from "./cursor";
import type { Train } from "./sim";

/** Why a deck (or a lift) won't go now: see `Sim.deckRefusal`. */
export type DeckRefusal = "partly" | "moving" | "turning" | "approaching";

/** What the decks need of the sim. */
export interface DeckHost {
  readonly layout: Layout;
  readonly byId: ReadonlyMap<number, Train>;
  readonly ticks: number;
  findCar(carId: number): { train: Train; index: number } | undefined;
  refreshWorld(train: Train): void;
  updateSignals(): void;
  /** Is a train coming in to this piece within its braking distance (`Lifts.approaching`)? */
  approaching(pieceId: number): boolean;
}

/** A deck's ride: see `Decks.rides`. */
export interface Ride {
  trainIds: number[];
  from: WorldSample[][];
  angle: number;
  cx: number;
  cz: number;
  dx: number;
  dz: number;
  dy: number;
  start: number;
  done: number;
}

export class Decks {
  constructor(private readonly sim: DeckHost) {}

  /** Goes up on every tick a deck or lift is carrying (or moving empty), so its moving parts are redrawn only then. */
  version = 0;

  /** Decks turning (see `Sim.toggleSwitch`): the tick each is at its next road. */
  private readonly turning = new Map<number, number>();

  /**
   * Trains riding a turning deck, by deck: held still, set on the deck's new road at once (their axles), but drawn
   * carried round from where they stood (`world`), over the deck's glide: a turn by `angle` about (cx, cz), or a slide
   * by (dx, dz) where the deck slides.
   */
  readonly rides = new Map<number, Ride>();

  /**
   * Turn a deck (a turntable's, a transfer table's: not a lift) straight to road `road` (Turntable controls: a tap on a
   * road turns the deck to it), over one glide however far round, carrying any train standing wholly on it. False if
   * it can't turn now (`deckRefusal`), it isn't a deck, or it lies along that road already.
   */
  turnDeckTo(pieceId: number, road: number): boolean {
    const layout = this.sim.layout;
    const piece = layout.getPiece(pieceId);
    const def = piece ? getPieceDef(piece.type, piece.flipped) : null;
    if (!def?.gated || def.lift || this.deckRefusal(pieceId)) return false;
    const to = ((road % def.paths.length) + def.paths.length) % def.paths.length;
    if (layout.switchState(pieceId) % def.paths.length === to) return false;
    // (Its model always turns on round the same way, `KitStateMotion.round`: a train on it goes round with it.)
    return this.turnDeck(pieceId, def, to, true);
  }

  /**
   * A deck set to road `to`: it joins nothing till it's there, and carries round any train standing on it (`forward`:
   * round the way its model turns, however far, rather than the nearer way).
   */
  turnDeck(pieceId: number, def: PieceDef, to: number, forward: boolean): boolean {
    const layout = this.sim.layout;
    const was = layout.switchState(pieceId);
    layout.setSwitchState(pieceId, to);
    layout.setDeckTurning(pieceId, true);
    const done = this.sim.ticks + Math.round(DECK_GLIDE_S * SIM_HZ);
    this.turning.set(pieceId, done);
    this.startRide(pieceId, was % def.paths.length, to, done, forward);
    this.sim.updateSignals();
    return true;
  }

  /**
   * Why a deck (a turntable's) can't turn now: a train partly on it (it would be torn apart), or one on it that's
   * moving or waiting to turn back, or it's still carrying one round. Null if it can: empty, or carrying trains
   * standing wholly on it (they turn with it: an engine turned round).
   */
  deckRefusal(pieceId: number): DeckRefusal | null {
    // (Points: see `pointsHeld`. Signals are thrown whatever stands on them.)
    const layout = this.sim.layout;
    const piece = layout.getPiece(pieceId);
    const def = piece && getPieceDef(piece.type, piece.flipped);
    if (!def?.gated) return null;
    if (this.rides.has(pieceId) || (def.lift && layout.deckTurning(pieceId))) return "turning";
    for (const t of this.sim.byId.values()) {
      if (t.derailed) continue;
      let on = 0;
      for (const b of t.bogies) if (b.pieceId === pieceId) on++;
      if (on === 0) continue;
      if (on < t.bogies.length) return "partly";
      if (t.speed > 0 || t.turnback >= 0) return "moving";
    }
    // A lift waits for a train coming in to its open end (it would run off the end of the line).
    if (def.lift && this.sim.approaching(pieceId)) return "approaching";
    return null;
  }

  /**
   * A deck turned from road `from` to `to`: the trains standing on it go with it. Each axle goes to the same place on
   * the new road (its start is the old one's turned or slid there); on a turntable turned past half round the new road
   * points the other way, so the train runs along it the other way.
   */
  private startRide(pieceId: number, from: number, to: number, done: number, forward = false): void {
    const piece = this.sim.layout.getPiece(pieceId)!;
    const def = getPieceDef(piece.type, piece.flipped);
    const riders = [...this.sim.byId.values()].filter((t) => !t.derailed && t.bogies.length > 0 && t.bogies.every((b) => b.pieceId === pieceId));
    if (riders.length === 0 || from === to) return;
    const a = def.paths[from].geom;
    const b = def.paths[to].geom;
    if (a.kind !== "line" || b.kind !== "line") return;
    // The old road's start, turned onto the new road's: by the angle between them, or half round more if that's
    // nearer (then the new road runs the other way).
    let angle = normalizeAngle(b.start.heading - a.start.heading);
    // (Turned straight to a road, `turnDeckTo`, the deck goes on round the way its model turns, up to half round, its
    // road the same either way along: so does the train, the new road then run the other way if the turn's back.)
    const flip = forward ? angle < -1e-9 : Math.abs(angle) > Math.PI / 2;
    if (flip) angle = normalizeAngle(angle + Math.PI);
    const from0 = riders.map((t) => t.world.map((w) => ({ ...w })));
    for (const t of riders) {
      for (const c of t.bogies) {
        c.pathIndex = to;
        // (A cursor's `s` is from where it starts travelling: the same distance from the turned start, on the new
        // road run the other way.)
        if (flip) c.reversed = !c.reversed;
      }
      t.memory.clear();
      this.sim.refreshWorld(t);
    }
    // The move as the world sees it: one axle from where it stood to where it is now gives the turn's centre (or, no
    // turn, the slide).
    const p = from0[0][0];
    const q = riders[0].world[0];
    const ch = Math.cos(angle);
    const sh = Math.sin(angle);
    let cx = 0;
    let cz = 0;
    if (Math.abs(angle) > 1e-9) {
      // q − c = R(p − c): c = (I − R)⁻¹ (q − R p).
      const rx = q.x - (ch * p.x - sh * p.z);
      const rz = q.z - (sh * p.x + ch * p.z);
      const m00 = 1 - ch;
      const m01 = sh;
      const m10 = -sh;
      const m11 = 1 - ch;
      const det = m00 * m11 - m01 * m10;
      cx = (m11 * rx - m01 * rz) / det;
      cz = (-m10 * rx + m00 * rz) / det;
    }
    this.rides.set(pieceId, { trainIds: riders.map((t) => t.id), from: from0, angle, cx, cz, dx: q.x - p.x, dz: q.z - p.z, dy: 0, start: this.sim.ticks, done });
    for (let i = 0; i < riders.length; i++) this.drawCarried(riders[i], from0[i], 0, angle, cx, cz, q.x - p.x, q.z - p.z, 0);
  }

  /** A riding train drawn `e` (0 to 1) of the way round (or across, or up) from where it stood. */
  private drawCarried(t: Train, from: readonly WorldSample[], e: number, angle: number, cx: number, cz: number, dx: number, dz: number, dy: number): void {
    const turn = Math.abs(angle) > 1e-9;
    const ch = Math.cos(angle * e);
    const sh = Math.sin(angle * e);
    for (let i = 0; i < t.world.length && i < from.length; i++) {
      const f = from[i];
      const w = t.world[i];
      if (turn) {
        w.x = cx + ch * (f.x - cx) - sh * (f.z - cz);
        w.z = cz + sh * (f.x - cx) + ch * (f.z - cz);
        w.heading = normalizeAngle(f.heading + angle * e);
      } else {
        w.x = f.x + dx * e;
        w.z = f.z + dz * e;
        w.heading = f.heading;
      }
      w.y = f.y + dy * e;
      w.slope = f.slope;
    }
  }

  /** Riding trains carried on with their decks; a ride over, they're drawn where they now stand. */
  updateRides(): void {
    this.version++;
    const ticks = this.sim.ticks;
    for (const [id, r] of this.rides) {
      const over = ticks >= r.done;
      const u = over ? 1 : (ticks - r.start) / (r.done - r.start);
      const e = u * u * (3 - 2 * u);
      r.trainIds.forEach((tid, i) => {
        const t = this.sim.byId.get(tid);
        // (One that came off the rails meanwhile, a deck picked up under it, lies where it fell.)
        if (!t || t.derailed) return;
        if (over) this.sim.refreshWorld(t);
        else this.drawCarried(t, r.from[i], e, r.angle, r.cx, r.cz, r.dx, r.dz, r.dy);
      });
      if (over) this.rides.delete(id);
    }
  }

  /** Decks at their new road this tick: they join their roads again. */
  updateTurning(): void {
    if (this.turning.size === 0) return;
    for (const [id, done] of this.turning)
      if (done <= this.sim.ticks) {
        this.sim.layout.setDeckTurning(id, false);
        this.turning.delete(id);
      }
  }

  /**
   * The deck (a turntable's: a gated piece) the train with this car stands still wholly on, or -1: moving or waiting to
   * turn back, partly on, derailed, or on ordinary track. (A tap there is the deck's: see `Interaction.pick`.)
   */
  deckUnder(carId: number): number {
    const found = this.sim.findCar(carId);
    if (!found) return -1;
    const t = found.train;
    if (t.derailed || t.speed > 0 || t.turnback >= 0 || t.bogies.length === 0) return -1;
    const pieceId = t.bogies[0].pieceId;
    if (t.bogies.some((b) => b.pieceId !== pieceId)) return -1;
    const piece = this.sim.layout.getPiece(pieceId);
    return piece && getPieceDef(piece.type, piece.flipped).gated ? pieceId : -1;
  }

  /** Is a train standing on this deck (one it would carry round if it turned)? */
  deckCarries(pieceId: number): boolean {
    for (const t of this.sim.byId.values()) if (!t.derailed && t.bogies.some((b) => b.pieceId === pieceId)) return true;
    return false;
  }

  /** Is this train riding a turning deck (held still)? (Callers ask only while `rides` has any.) */
  riding(train: Train): boolean {
    for (const r of this.rides.values()) if (r.trainIds.includes(train.id)) return true;
    return false;
  }

  /**
   * The new move: carry the trains standing wholly on a deck from the road it lies on (end A) to road `to` (end B)
   * over `seconds`. Each axle goes at once to the same spot on the new road (straight roads: the spot across, or above,
   * from where it stood), running the same way, so a train driving in drives on out at the far end with its lever
   * left on; the trains are drawn carried there over the time (`ridesVersion`), held still, nothing coupling to them.
   * The deck joins nothing meanwhile (`Layout.deckTurning`: the far end holds trains like a red signal). It moves only
   * as the sim ticks, so paused, a ride holds where it is. A lift's tap, and its own ride once a train's halted on it,
   * come here. The riders' ids, or null if it can't (`deckRefusal`, or not straight roads).
   */
  carry(pieceId: number, to: number, seconds: number): number[] | null {
    const layout = this.sim.layout;
    const piece = layout.getPiece(pieceId);
    const def = piece && getPieceDef(piece.type, piece.flipped);
    if (!def?.gated || this.deckRefusal(pieceId)) return null;
    const from = layout.switchState(pieceId) % def.paths.length;
    const a = def.paths[from]?.geom;
    const b = def.paths[to]?.geom;
    if (from === to || a?.kind !== "line" || b?.kind !== "line") return null;
    const done = this.sim.ticks + Math.max(1, Math.round(seconds * SIM_HZ));
    layout.setSwitchState(pieceId, to);
    layout.setDeckTurning(pieceId, true);
    this.turning.set(pieceId, done);
    const riders = [...this.sim.byId.values()].filter((t) => !t.derailed && t.bogies.length > 0 && t.bogies.every((c) => c.pieceId === pieceId));
    const from0 = riders.map((t) => t.world.map((w) => ({ ...w })));
    const lenA = a.length;
    const lenB = b.length;
    const bh = b.start.heading;
    for (const t of riders) {
      for (const c of t.bogies) {
        // Where it stands in the piece, and which way it runs; then the same on the new road.
        const u = c.reversed ? lenA - c.s : c.s;
        const px = a.start.x + u * Math.cos(a.start.heading);
        const pz = a.start.z + u * Math.sin(a.start.heading);
        const way = a.start.heading + (c.reversed ? Math.PI : 0);
        const ub = Math.min(lenB, Math.max(0, (px - b.start.x) * Math.cos(bh) + (pz - b.start.z) * Math.sin(bh)));
        c.pathIndex = to;
        c.reversed = Math.cos(way - bh) < 0;
        c.s = c.reversed ? lenB - ub : ub;
      }
      t.memory.clear();
      this.sim.refreshWorld(t);
    }
    // The move as the world sees it (one axle from where it stood to where it is now; empty, the roads' own).
    const p = from0[0]?.[0];
    const q = riders[0]?.world[0];
    const dx = p && q ? q.x - p.x : 0;
    const dz = p && q ? q.z - p.z : 0;
    const dy = p && q ? q.y - p.y : b.y0 - a.y0;
    this.rides.set(pieceId, { trainIds: riders.map((t) => t.id), from: from0, angle: 0, cx: 0, cz: 0, dx, dz, dy, start: this.sim.ticks, done });
    for (let i = 0; i < riders.length; i++) this.drawCarried(riders[i], from0[i], 0, 0, 0, 0, dx, dz, dy);
    this.sim.updateSignals();
    return riders.map((t) => t.id);
  }
}
