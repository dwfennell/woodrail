/**
 * Train lifts (`PieceDef.lift`): a platform that carries a train from one end to the other once it's halted on it (or
 * comes for one waiting at its far end), the trains held coming up to one that's away or busy, and who's just come
 * off one. Split out of `Sim` (sim.ts), which keeps the public calls and hands them on. The ride itself is a deck's
 * (`Decks.carry`).
 */
import { connectorRef, getPieceDef, pathExitConnector, pathLength, pieceOfRef, type Layout, type PieceDef } from "../track";
import { brakeTo, stopDistance } from "./brakes";
import type { Bridges } from "./bridges";
import { CAR_SPECS } from "./cars";
import { SIM_DT, SIM_HZ } from "./clock";
import { ADV_OPEN_END, advanceCursor, flipCursor, type Cursor } from "./cursor";
import type { Decks } from "./decks";
import { LIFT_FACE_GAP, LIFT_LOOK, lookAdv } from "./look";
import type { HeldHow, SimEvent, Train } from "./sim";
import { driveOf, trainLength } from "./train-cars";

/** A lift waits this long (ticks) with a train halted on it, or called, before it goes: a moment's pause. */
export const LIFT_DWELL = SIM_HZ;
/** For this long (2 s) after coming off a lift, a train still has the right of way over one coming toward it. */
const LIFT_GRACE = 2 * SIM_HZ;

/** What the lifts need of the sim. */
export interface LiftHost {
  readonly layout: Layout;
  readonly byId: ReadonlyMap<number, Train>;
  readonly ticks: number;
  readonly events: SimEvent[];
  holdBy(train: Train, by: Train, how: HeldHow): void;
  signalReach(train: Train): number;
  pieceOccupied(pieceId: number): boolean;
}

export class Lifts {
  constructor(
    private readonly sim: LiftHost,
    private readonly decks: Decks,
    private readonly bridges: Bridges,
  ) {}

  /** The lifts on the layout (found again after the track changes), or null till then. */
  private list: number[] | null = null;
  /** Ticks each lift's been ready to go (a train halted on it, or one waiting at its far end): its dwell. */
  private readonly waits = new Map<number, number>();
  /** Lifts a train is waiting at the far (closed) end of this tick: they come for it once empty. */
  private readonly calls = new Set<number>();
  /** Trains told they're too long for a lift (once each time they come onto one). */
  private readonly refused = new Set<number>();
  /** When each train was last on a lift (`Sim.ticks`), for `comingOff`: kept a moment, then forgotten. */
  private readonly offLift = new Map<number, number>();
  private readonly ridingOut: number[] = [];

  /** The track changed: the lifts are found again on the next tick. */
  trackChanged(): void {
    this.list = null;
  }

  /** Are there lifts on the layout (as last found)? */
  any(): boolean {
    return this.list !== null && this.list.length > 0;
  }

  /** A train turned round (a new run): what was kept of it by id goes. */
  forget(trainId: number): void {
    this.refused.delete(trainId);
    this.offLift.delete(trainId);
  }

  /** A train coming off a lift kept standing for another: it keeps its right of way however long that takes. */
  keepRightOfWay(trainId: number): void {
    if (this.offLift.has(trainId)) this.offLift.set(trainId, this.sim.ticks);
  }

  /**
   * Where a lift's platform stands: 0 at its first end (path 0), 1 at its second, between while it's carrying (eased,
   * as its riders are drawn). Its switch state for any other piece.
   */
  position(pieceId: number): number {
    const layout = this.sim.layout;
    const piece = layout.getPiece(pieceId);
    const def = piece && getPieceDef(piece.type, piece.flipped);
    if (!def) return 0;
    if (def.drawbridge) return this.bridges.position(pieceId);
    const at = layout.switchState(pieceId) % Math.max(1, def.paths.length);
    const r = this.decks.rides.get(pieceId);
    if (!r || !def.lift) return at;
    const u = Math.min(1, Math.max(0, (this.sim.ticks - r.start) / (r.done - r.start)));
    const e = u * u * (3 - 2 * u);
    return 1 - at + (2 * at - 1) * e;
  }

  /**
   * The lifts riding now (carrying a train, or going empty), for their sound: none (a comparison) while nothing rides.
   * The list is reused: read it before the next call.
   */
  riding(): readonly number[] {
    this.ridingOut.length = 0;
    if (this.decks.rides.size === 0) return this.ridingOut;
    for (const id of this.decks.rides.keys()) if (this.liftDef(id)) this.ridingOut.push(id);
    return this.ridingOut;
  }

  /**
   * May this lift be taken up, moved, turned or flipped now? Not while it's carrying a train or going (it would leave
   * the train in mid-air), nor with a train on it: false then. True for any other piece.
   */
  free(pieceId: number): boolean {
    if (!this.liftDef(pieceId)) return true;
    return !this.decks.rides.has(pieceId) && !this.sim.layout.deckTurning(pieceId) && !this.sim.pieceOccupied(pieceId);
  }

  /** The lifts that mustn't be taken up or moved now (`free`): none, at once, on a layout without a lift. */
  held(): number[] {
    if (this.list !== null && this.list.length === 0) return [];
    const out: number[] = [];
    for (const id of this.list ?? this.sim.layout.pieceIds()) if (this.liftDef(id) && !this.free(id)) out.push(id);
    return out;
  }

  /** A train at a lift, for its engine's card: being carried, waiting at it (held at its far end, or on it), or null. */
  state(trainId: number): "riding" | "waiting" | null {
    const t = this.sim.byId.get(trainId);
    if (!t || t.derailed || !this.list || this.list.length === 0) return null;
    for (const [id, r] of this.decks.rides) if (r.trainIds.includes(t.id) && this.liftDef(id)) return "riding";
    return t.speed < 1 && driveOf(t) !== 0 && this.cap(t, false) === 0 ? "waiting" : null;
  }

  /** A lift piece's def, or undefined. */
  private liftDef(pieceId: number): PieceDef | undefined {
    const p = this.sim.layout.getPiece(pieceId);
    const def = p && getPieceDef(p.type, p.flipped);
    return def?.lift ? def : undefined;
  }

  /**
   * How fast a train may go for the lifts: on a platform, coming in, to halt with its front just short of its end (if
   * it fits: else it runs on to the end and turns back, told so once); coming up to a lift's end that's closed (its
   * platform away or moving) or busy (another train on it), to halt with its front face at the joint, as at a red
   * signal (and, standing there, it calls the platform: `record`). Infinity otherwise.
   */
  cap(train: Train, record: boolean): number {
    const layout = this.sim.layout;
    const lead = train.bogies[0];
    const def = this.liftDef(lead.pieceId);
    if (def) {
      // Heading out (carried, or turned back at the end): away it goes.
      if (lead.reversed) return Infinity;
      const len = pathLength(def.paths[lead.pathIndex].geom);
      if (trainLength(train) > len - 2 * LIFT_FACE_GAP) {
        if (record && !this.refused.has(train.id)) {
          this.refused.add(train.id);
          this.sim.events.push({ kind: "lift-refused", trainId: train.id, pieceId: lead.pieceId, carIds: train.cars.map((c) => c.id) });
        }
        return Infinity;
      }
      return brakeTo(len - LIFT_FACE_GAP - CAR_SPECS[train.cars[0].kind].bogieInset - lead.s);
    }
    if (record && this.refused.size > 0) this.refused.delete(train.id);
    const inset = CAR_SPECS[train.cars[0].kind].bogieInset;
    const v = train.speed;
    const look = stopDistance(v) + 2 * v * SIM_DT + LIFT_LOOK + inset;
    const c: Cursor = { ...lead };
    advanceCursor(layout, c, look, null, lookAdv);
    let liftId = -1;
    let dist = 0;
    let on: Train | null = null;
    if (lookAdv.status === ADV_OPEN_END) {
      // The end it runs to: a lift's, closed?
      const p = layout.getPiece(c.pieceId)!;
      const exit = pathExitConnector(getPieceDef(p.type, p.flipped), c.pathIndex, c.reversed);
      const joined = exit < 0 ? -1 : layout.joinedConnector(connectorRef(c.pieceId, exit));
      if (joined === -1 || !this.liftDef(pieceOfRef(joined))) return Infinity;
      liftId = pieceOfRef(joined);
      dist = lookAdv.moved;
    } else if (c.pieceId !== lead.pieceId && this.liftDef(c.pieceId) && (on = this.user(c.pieceId, train))) {
      liftId = c.pieceId;
      dist = lookAdv.moved - c.s;
    } else return Infinity;
    const room = dist - inset - LIFT_FACE_GAP;
    if (record && v < 1 && room < 1) {
      this.calls.add(liftId);
      // (Another train on the lift: it waits for that one, however long, saying who for.)
      if (on) this.sim.holdBy(train, on, "follow");
    }
    return brakeTo(room);
  }

  /** Is this train coming off a lift: on its platform, or off it within the last `LIFT_GRACE` ticks? */
  comingOff(t: Train): boolean {
    if (!this.list || this.list.length === 0) return false;
    if (this.onLift(t)) return true;
    const off = this.offLift.get(t.id);
    return off !== undefined && this.sim.ticks - off < LIFT_GRACE;
  }

  /** Is any of this train on a lift's platform? */
  onLift(t: Train): boolean {
    if (!this.list || this.list.length === 0) return false;
    for (const b of t.bogies) if (this.liftDef(b.pieceId)) return true;
    return false;
  }

  /** A train other than `me` on this lift, or null. */
  private user(pieceId: number, me: Train): Train | null {
    for (const t of this.sim.byId.values()) {
      if (t === me || t.derailed) continue;
      for (const b of t.bogies) if (b.pieceId === pieceId) return t;
    }
    return null;
  }

  /**
   * Is a train coming in to this lift within its braking distance (and a margin), so that if the lift went now it
   * would run up to the end it closes? Trains on it are looked at by the caller.
   */
  approaching(pieceId: number): boolean {
    const layout = this.sim.layout;
    for (const t of this.sim.byId.values()) {
      if (t.derailed || t.bogies.length === 0 || t.bogies.some((b) => b.pieceId === pieceId)) continue;
      const net = driveOf(t);
      if (t.speed === 0 && net === 0) continue;
      // Standing, held at a lift's end (waiting behind the train it's carrying) or at a red signal: it isn't coming.
      if (t.speed === 0 && (this.cap(t, false) === 0 || this.sim.signalReach(t) === 0 || this.bridges.cap(t) === 0)) continue;
      // Standing, about to set off backwards: its back leads.
      const back = t.speed === 0 && net < 0;
      const c: Cursor = { ...(back ? t.bogies[t.bogies.length - 1] : t.bogies[0]) };
      if (back) flipCursor(layout, c);
      const inset = CAR_SPECS[t.cars[back ? t.cars.length - 1 : 0].kind].bogieInset;
      advanceCursor(layout, c, stopDistance(t.speed) + LIFT_LOOK + inset, null, lookAdv);
      if (c.pieceId === pieceId) return true;
    }
    return false;
  }

  /**
   * Once a tick (while the layout has lifts, or they're to be found again): each lift's dwell and ride (`update`),
   * then who's on a lift now, for `comingOff`, those long off it forgotten.
   */
  tick(): void {
    if (this.list !== null && this.list.length === 0) return;
    this.update();
    const ticks = this.sim.ticks;
    for (const t of this.sim.byId.values()) if (!t.derailed && this.onLift(t)) this.offLift.set(t.id, ticks);
    for (const [id, at] of this.offLift) if (ticks - at >= LIFT_GRACE || !this.sim.byId.has(id)) this.offLift.delete(id);
  }

  /**
   * Each lift, once a tick: a train halted on its platform (its lever on), or one waiting at its far end while it
   * stands empty, makes it ready; ready for `LIFT_DWELL` ticks, and no train coming in, it goes (`Decks.carry`).
   */
  private update(): void {
    const layout = this.sim.layout;
    const byId = this.sim.byId;
    if (this.list === null) {
      this.list = [];
      for (const id of layout.pieceIds()) if (this.liftDef(id)) this.list.push(id);
      for (const id of this.waits.keys()) if (!this.list.includes(id)) this.waits.delete(id);
    }
    for (const id of this.refused) if (!byId.has(id)) this.refused.delete(id);
    for (const id of this.list) {
      const def = this.liftDef(id);
      if (!def || layout.isLifted(id) || this.decks.rides.has(id)) {
        this.waits.delete(id);
        continue;
      }
      const at = layout.switchState(id) % def.paths.length;
      let partly = false;
      let ridersReady = true;
      let riders = 0;
      let halted = false;
      for (const t of byId.values()) {
        if (t.derailed) continue;
        let on = 0;
        for (const b of t.bogies) if (b.pieceId === id) on++;
        if (on === 0) continue;
        if (on < t.bogies.length) partly = true;
        riders++;
        if (t.speed !== 0 || t.turnback >= 0) ridersReady = false;
        const lead = t.bogies[0];
        if (driveOf(t) !== 0 && !lead.reversed && lead.pathIndex === at && this.cap(t, false) === 0) halted = true;
      }
      const ready = !partly && (riders > 0 ? ridersReady && halted : this.calls.has(id));
      if (!ready) {
        this.waits.delete(id);
        continue;
      }
      const n = (this.waits.get(id) ?? 0) + 1;
      this.waits.set(id, n);
      if (n < LIFT_DWELL || this.approaching(id)) continue;
      this.waits.delete(id);
      this.decks.carry(id, (at + 1) % def.paths.length, def.lift!.seconds);
    }
    this.calls.clear();
  }
}
