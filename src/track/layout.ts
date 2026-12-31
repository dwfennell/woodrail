import { JOINT_ANGLE_TOLERANCE, JOINT_POS_TOLERANCE, SPATIAL_CELL_SIZE } from "./constants";
import { angleDiff, transformPose, type Pose } from "./math";
import { getPieceDef, MAX_CONNECTORS, type ConnectorKind, type PieceTypeId } from "./pieces";
import { SpatialHash } from "./spatial-hash";

export const connectorRef = (pieceId: number, index: number): number => pieceId * MAX_CONNECTORS + index;
export const pieceOfRef = (ref: number): number => Math.floor(ref / MAX_CONNECTORS);
export const indexOfRef = (ref: number): number => ref % MAX_CONNECTORS;

/** How a signal mark is drawn (docs/superpowers/specs/2026-10-31-signals.md §5). */
export type SignalStyle = "plain" | "semaphore" | "colour-light";
export const SIGNAL_STYLES: readonly SignalStyle[] = ["plain", "semaphore", "colour-light"];

/**
 * A signal the player put on a joint (signals spec §3): not a piece but a mark on a joint between two pieces already
 * laid, facing one way. `at` is the joint's end on the approach piece (a connector ref): it guards trains crossing the
 * joint from that piece. A joint takes one signal each way.
 */
/**
 * How a signal works, set on its card: "auto" (red while a train is on its block ahead, else green), "red" (held at
 * red by hand: a tap, or Always red) or "green" (Always green: never red for a train on its block. Trains still keep
 * their distance as on track with no signals, easing up behind one ahead and stopping short of it, and wait at points
 * another train is on; and a routed train still waits for its turn where the router holds it: `Sim.updateSignals`).
 */
export type SignalMode = "auto" | "red" | "green";
export const SIGNAL_MODES: readonly SignalMode[] = ["auto", "red", "green"];

export interface Signal {
  readonly id: number;
  readonly at: number;
  readonly style: SignalStyle;
  readonly mode: SignalMode;
  /** Held at red by hand (a tap, or Always red): `mode` "red". */
  readonly held: boolean;
  /** Always green: `mode` "green". */
  readonly forced: boolean;
}

const markOf = (id: number, at: number, style: SignalStyle, mode: SignalMode): Signal => ({ id, at, style, mode, held: mode === "red", forced: mode === "green" });

export interface PlacedPiece {
  readonly id: number;
  readonly type: PieceTypeId;
  readonly flipped: boolean;
  readonly pose: Pose;
  readonly y: number;
}

/** A seated peg/socket pair. a < b; errors record how far from perfectly seated it is. */
export interface Joint {
  readonly a: number;
  readonly b: number;
  readonly posError: number;
  readonly angleError: number;
}

export interface WorldConnector {
  x: number;
  z: number;
  heading: number;
  y: number;
  kind: ConnectorKind;
}

export const createWorldConnector = (): WorldConnector => ({ x: 0, z: 0, heading: 0, y: 0, kind: "peg" });

/**
 * How far off facing (radians) a joint a save recorded may be and still be joined again on loading: past the joint
 * tolerance (`JOINT_ANGLE_TOLERANCE`), for joints older builds let joint play take past it (up to about 8.6°), but not
 * so far that a save could join ends that never met.
 */
export const SAVED_JOINT_ANGLE = (10 * Math.PI) / 180;

const scratchA = createWorldConnector();
const scratchB = createWorldConnector();
const candidates: number[] = [];
const detachScratch: number[] = [];
const pieceScratch: number[] = [];

/**
 * The pieces' index (`queryPieces`) files each piece by its pose in cells this big (mm): about a piece's own size, so
 * a placement check's query (its piece's reach and the largest piece's) looks in a few cells.
 */
const PIECE_CELL_SIZE = 256;

export class Layout {
  private nextId = 1;
  private readonly pieces = new Map<number, PlacedPiece>();
  private readonly joinedTo = new Map<number, number>();
  private readonly jointMap = new Map<number, Joint>();
  private readonly freeConnectors = new SpatialHash(SPATIAL_CELL_SIZE);
  /** Every piece (lifted too) by its pose, for `queryPieces`. */
  private readonly pieceCells = new SpatialHash(PIECE_CELL_SIZE);
  /** Each piece's place in `pieces`' order (the order `pieceIds` gives), for `queryPieces` to keep it. */
  private readonly pieceOrder = new Map<number, number>();
  private pieceSeq = 0;
  private readonly switchStates = new Map<number, number>();
  /** Switch states (not 0) of pieces taken up, kept so that putting the piece back (undo) sets it as it was. Ids aren't reused. */
  private readonly takenStates = new Map<number, number>();
  private readonly lifted = new Set<number>();

  // ---- signal marks (signals spec §3) ----
  private nextSignalId = 1;
  private readonly signalMarks = new Map<number, Signal>();
  /** The mark on each joint end (`Signal.at`), by id. */
  private readonly signalByAt = new Map<number, number>();
  /**
   * Marks whose joint parted (a piece taken up, lifted to be moved, or a joint broken), kept by their `at` with the end
   * they were joined to: the same joint made again (undo, a piece put back where it was) brings the mark back.
   */
  private readonly stashedSignals = new Map<number, { signal: Signal; partner: number }>();

  /** Bumped whenever a signal mark is added, taken away (or its joint parts), turned round or restyled. */
  signalsVersion = 0;

  get pieceCount(): number {
    return this.pieces.size;
  }

  /** Bumped whenever a piece is added or taken away (not moved): for caches of which pieces are on the map. */
  piecesVersion = 0;

  /** Bumped whenever a piece is added, taken away or put down somewhere (moved or nudged): for caches of where track is. */
  revision = 0;

  /**
   * As `revision`, but not while a group of track is held (`nudgePieces`' `held`): for caches dear to make again, which
   * a drag would otherwise make again on every pointer move. The group put down (or back) bumps it.
   */
  settledRevision = 0;

  /** Bumped whenever a joint is made or parted: for caches of which pieces are joined (`Economy`'s track networks). */
  jointsVersion = 0;

  get jointCount(): number {
    return this.jointMap.size;
  }

  pieceIds(): IterableIterator<number> {
    return this.pieces.keys();
  }

  getPiece(id: number): PlacedPiece | undefined {
    return this.pieces.get(id);
  }

  joints(): IterableIterator<Joint> {
    return this.jointMap.values();
  }

  addPiece(type: PieceTypeId, pose: Pose, y = 0, flipped = false): number {
    const id = this.nextId++;
    this.pieces.set(id, { id, type, flipped, pose: { ...pose }, y });
    this.indexPiece(id, pose, true);
    this.piecesVersion++;
    this.revision++;
    this.settledRevision++;
    this.seatAll(id);
    return id;
  }

  /** Re-add a piece under a specific id (undo, loading saves). Returns false if the id is taken. */
  restorePiece(id: number, type: PieceTypeId, pose: Pose, y: number, flipped: boolean): boolean {
    if (this.pieces.has(id)) return false;
    this.pieces.set(id, { id, type, flipped, pose: { ...pose }, y });
    this.indexPiece(id, pose, true);
    this.piecesVersion++;
    this.revision++;
    this.settledRevision++;
    if (id >= this.nextId) this.nextId = id + 1;
    this.seatAll(id);
    // A pin taken up with the piece comes back with it (undoing its removal), if it's still a switch.
    if (this.unpinned.delete(id)) this.setPinned(id, true);
    // Points come back set as they were when taken up (a lift's platform where it stood, a deck on its road). Not by
    // `setSwitchState`: nothing's thrown (the invariants watch it for a throw under a train).
    const state = this.takenStates.get(id);
    if (state !== undefined) {
      this.takenStates.delete(id);
      this.switchStates.set(id, state);
      this.switchesVersion++;
    }
    return true;
  }

  removePiece(id: number): boolean {
    if (!this.pieces.has(id)) return false;
    if (!this.lifted.delete(id)) this.detachAll(id);
    this.pieces.delete(id);
    this.pieceCells.remove(id);
    this.pieceOrder.delete(id);
    this.piecesVersion++;
    this.revision++;
    this.settledRevision++;
    const state = this.switchState(id);
    if (state !== 0) this.takenStates.set(id, state);
    this.switchStates.delete(id);
    if (this.pinned.delete(id)) {
      this.unpinned.add(id);
      this.switchesVersion++;
    }
    return true;
  }

  /**
   * Change a piece's type in place (a town's station upgraded to a bigger one): its id, pose and height stay, and so do
   * its joints, where the new type has the same connector at the same index (same place, heading and kind). Connectors
   * only the new type has are seated as a new piece's are. An explicit replace, never a remove and add: whatever is keyed
   * by the piece's id (its depot, the stops of routes and lines, trains standing on its first path) is untouched.
   * Returns false, changing nothing, if a joined connector wouldn't survive or the piece is lifted.
   */
  retype(id: number, type: PieceTypeId): boolean {
    const piece = this.pieces.get(id);
    if (!piece || !this.canRetype(id, type)) return false;
    const before = getPieceDef(piece.type, piece.flipped).connectors;
    const after = getPieceDef(type, false).connectors;
    // The old type's free connectors leave the index; the new type's (all but the joints kept) are seated afresh.
    for (let i = 0; i < before.length; i++) {
      const ref = connectorRef(id, i);
      if (!this.joinedTo.has(ref)) this.freeConnectors.remove(ref);
    }
    this.pieces.set(id, { ...piece, type, flipped: false });
    this.piecesVersion++;
    this.revision++;
    this.settledRevision++;
    for (let i = 0; i < after.length; i++) {
      const ref = connectorRef(id, i);
      if (!this.joinedTo.has(ref)) this.seatConnector(ref);
    }
    return true;
  }

  /** Could piece `id` become a `type` in place (`retype`): every joined connector kept, the piece not lifted? */
  canRetype(id: number, type: PieceTypeId): boolean {
    const piece = this.pieces.get(id);
    if (!piece || this.lifted.has(id)) return false;
    const before = getPieceDef(piece.type, piece.flipped).connectors;
    const after = getPieceDef(type, false).connectors;
    for (let i = 0; i < before.length; i++) {
      if (!this.joinedTo.has(connectorRef(id, i))) continue;
      const a = before[i];
      const b = after[i];
      if (!b || b.kind !== a.kind || b.y !== a.y || Math.hypot(a.pose.x - b.pose.x, a.pose.z - b.pose.z) > 1e-6 || angleDiff(a.pose.heading, b.pose.heading) > 1e-6) return false;
    }
    return true;
  }

  movePiece(id: number, pose: Pose, y: number): boolean {
    if (!this.liftPiece(id)) return false;
    return this.dropPiece(id, pose, y);
  }

  /** Take a piece out of the joint graph (e.g. while it is being dragged). Its neighbours become free. */
  liftPiece(id: number): boolean {
    if (!this.pieces.has(id)) return false;
    if (this.lifted.has(id)) return true;
    this.detachAll(id);
    this.lifted.add(id);
    return true;
  }

  /** Put a lifted piece down at a new pose (mirrored or not, if given) and seat it. */
  dropPiece(id: number, pose: Pose, y: number, flipped?: boolean): boolean {
    const piece = this.pieces.get(id);
    if (!piece) return false;
    if (!this.lifted.has(id)) this.detachAll(id);
    this.lifted.delete(id);
    this.pieces.set(id, { ...piece, pose: { ...pose }, y, flipped: flipped ?? piece.flipped });
    this.indexPiece(id, pose, false);
    this.revision++;
    this.settledRevision++;
    this.seatAll(id);
    return true;
  }

  /**
   * Shift seated pieces by small amounts (joint play taken up) without changing which joints are seated: poses are
   * replaced, free connectors re-indexed and the seating errors of their joints recomputed. Joints aren't checked
   * against the tolerance here: callers move pieces rigidly together (a group) or as `relaxJoints` fits them, which
   * never turns a joint past it. `held`: a group following the finger, not put down yet (see `settledRevision`).
   */
  nudgePieces(poses: ReadonlyMap<number, Pose>, held = false): void {
    if (poses.size > 0) {
      this.revision++;
      if (!held) this.settledRevision++;
    }
    for (const [id, pose] of poses) {
      const piece = this.pieces.get(id);
      if (!piece || this.lifted.has(id)) continue;
      this.pieces.set(id, { ...piece, pose: { ...pose } });
      this.indexPiece(id, pose, false);
    }
    for (const id of poses.keys()) {
      const piece = this.pieces.get(id);
      if (!piece || this.lifted.has(id)) continue;
      const count = getPieceDef(piece.type, piece.flipped).connectors.length;
      for (let i = 0; i < count; i++) {
        const ref = connectorRef(id, i);
        const partner = this.joinedTo.get(ref);
        const w = this.worldConnector(ref, scratchA);
        if (partner === undefined) {
          this.freeConnectors.remove(ref);
          this.freeConnectors.insert(ref, w.x, w.z);
          continue;
        }
        const o = this.worldConnector(partner, scratchB);
        const a = Math.min(ref, partner);
        this.jointMap.set(a, {
          a,
          b: Math.max(ref, partner),
          posError: Math.hypot(o.x - w.x, o.z - w.z),
          angleError: angleDiff(w.heading, o.heading + Math.PI),
        });
      }
    }
  }

  /** File a piece in the pieces' index where it now is; `added`: it's new to `pieces` (last in its order). */
  private indexPiece(id: number, pose: Pose, added: boolean): void {
    this.pieceCells.insert(id, pose.x, pose.z);
    if (added) this.pieceOrder.set(id, this.pieceSeq++);
  }

  /**
   * The pieces (lifted ones too) whose pose is within `reach` (mm) of (x, z), into `out`, in `pieceIds`' order: a
   * check that scans for the first piece it meets, or every one, finds the same ones in the same order as a scan of
   * every piece would, without visiting the rest. Returns how many.
   */
  queryPieces(x: number, z: number, reach: number, out: number[]): number {
    this.pieceCells.query(x, z, reach, pieceScratch);
    out.length = 0;
    const r2 = reach * reach;
    for (const id of pieceScratch) {
      const p = this.pieces.get(id)!.pose;
      const dx = p.x - x;
      const dz = p.z - z;
      if (dx * dx + dz * dz <= r2) out.push(id);
    }
    if (out.length > 1) out.sort(this.byOrder);
    return out.length;
  }

  private readonly byOrder = (a: number, b: number): number => this.pieceOrder.get(a)! - this.pieceOrder.get(b)!;

  isLifted(id: number): boolean {
    return this.lifted.has(id);
  }

  worldConnector(ref: number, out: WorldConnector): WorldConnector {
    const piece = this.pieces.get(pieceOfRef(ref));
    if (!piece) throw new Error(`worldConnector: no piece for connector ref ${ref}`);
    const c = getPieceDef(piece.type, piece.flipped).connectors[indexOfRef(ref)];
    transformPose(piece.pose, c.pose, out);
    out.y = piece.y + c.y;
    out.kind = c.kind;
    return out;
  }

  joinedConnector(ref: number): number {
    return this.joinedTo.get(ref) ?? -1;
  }

  jointAt(ref: number): Joint | undefined {
    const other = this.joinedTo.get(ref);
    return other === undefined ? undefined : this.jointMap.get(Math.min(ref, other));
  }

  queryFreeConnectors(x: number, z: number, radius: number, out: number[]): number {
    return this.freeConnectors.query(x, z, radius, out);
  }

  switchState(pieceId: number): number {
    return this.switchStates.get(pieceId) ?? 0;
  }

  setSwitchState(pieceId: number, state: number): void {
    this.switchStates.set(pieceId, state);
    this.switchesVersion++;
  }

  /** Bumped whenever a switch state is set, or a switch is pinned or unpinned (a turntable's deck follows it: `KitView`). */
  switchesVersion = 0;

  /** Switches pinned: routed engines don't throw them (`steer`), and a way to a stop sees only the route they're set to. */
  private readonly pinned = new Set<number>();
  /** Pins of pieces taken up, kept so that putting the piece back (undo) brings its pin back. Ids aren't reused. */
  private readonly unpinned = new Set<number>();

  /** How many switches are pinned (none: a search needn't ask about each one). */
  get pinnedCount(): number {
    return this.pinned.size;
  }

  isPinned(pieceId: number): boolean {
    return this.pinned.size > 0 && this.pinned.has(pieceId);
  }

  /** Pin a switch, or unpin it. A piece that isn't a switch (or isn't there) is left unpinned. */
  setPinned(pieceId: number, on: boolean): void {
    if (on) {
      const piece = this.pieces.get(pieceId);
      if (!piece || !getPieceDef(piece.type, piece.flipped).isSwitch || this.pinned.has(pieceId)) return;
      this.pinned.add(pieceId);
    } else if (!this.pinned.delete(pieceId)) return;
    this.switchesVersion++;
  }

  /** The pinned switches' ids (for saving). */
  pinnedIds(): IterableIterator<number> {
    return this.pinned.values();
  }

  /** Decks on their way to their next road (turning: they join nothing yet). Not saved: a loaded deck is there. */
  private readonly turning = new Set<number>();

  deckTurning(pieceId: number): boolean {
    return this.turning.size > 0 && this.turning.has(pieceId);
  }

  setDeckTurning(pieceId: number, on: boolean): void {
    const was = this.turning.size;
    if (on) this.turning.add(pieceId);
    else this.turning.delete(pieceId);
    if (this.turning.size !== was) this.decksVersion++;
  }

  /** Bumped whenever a deck starts or stops turning (`deckTurning`: the ways out of it change). For caches keyed by them. */
  decksVersion = 0;

  /** Seat a free connector on a free one within the joint tolerance, if there is one (a near miss just closed). */
  seatFree(ref: number): boolean {
    if (this.joinedTo.has(ref) || !this.pieces.has(pieceOfRef(ref)) || this.lifted.has(pieceOfRef(ref))) return false;
    this.freeConnectors.remove(ref);
    this.seatConnector(ref);
    return this.joinedTo.has(ref);
  }

  /**
   * Join two connectors as a save had them (loading): each parted from any other it was seated on, and seated together
   * if they meet within the joint's position tolerance and `SAVED_JOINT_ANGLE` (any parted partner then seats wherever
   * it meets a free end). False, and nothing changed, if they don't (or either isn't there).
   */
  restoreJoint(a: number, b: number): boolean {
    const pa = this.pieces.get(pieceOfRef(a));
    const pb = this.pieces.get(pieceOfRef(b));
    if (!pa || !pb || pa === pb || this.lifted.has(pa.id) || this.lifted.has(pb.id)) return false;
    if (indexOfRef(a) >= getPieceDef(pa.type, pa.flipped).connectors.length || indexOfRef(b) >= getPieceDef(pb.type, pb.flipped).connectors.length) return false;
    if (this.joinedTo.get(a) === b) return true;
    const w = this.worldConnector(a, scratchA);
    const o = this.worldConnector(b, scratchB);
    const pos = Math.hypot(o.x - w.x, o.z - w.z);
    const angle = angleDiff(w.heading, o.heading + Math.PI);
    if (pos > JOINT_POS_TOLERANCE || Math.abs(o.y - w.y) > JOINT_POS_TOLERANCE || angle > SAVED_JOINT_ANGLE) return false;
    const parted: number[] = [];
    for (const ref of [a, b]) {
      const partner = this.joinedTo.get(ref);
      if (partner === undefined) continue;
      this.unseat(ref);
      parted.push(partner);
    }
    this.freeConnectors.remove(a);
    this.freeConnectors.remove(b);
    this.joinedTo.set(a, b);
    this.joinedTo.set(b, a);
    const lo = Math.min(a, b);
    this.jointMap.set(lo, { a: lo, b: Math.max(a, b), posError: pos, angleError: angle });
    this.jointMade(a, b);
    for (const ref of parted) this.seatFree(ref);
    return true;
  }

  /**
   * Join every two free ends that meet within the joint's position tolerance and `SAVED_JOINT_ANGLE` (loading a save
   * from before saves listed their joints: joints joint play took a little past the tolerance were joined when it was
   * saved). Each end joins the nearest such end that will. Returns the joints made, by one of their ends.
   */
  seatNearMisses(): number[] {
    const made: number[] = [];
    const ends: number[] = [];
    for (const [id, piece] of this.pieces) {
      if (this.lifted.has(id)) continue;
      const count = getPieceDef(piece.type, piece.flipped).connectors.length;
      for (let i = 0; i < count; i++) if (!this.joinedTo.has(connectorRef(id, i))) ends.push(connectorRef(id, i));
    }
    for (const ref of ends) {
      if (this.joinedTo.has(ref)) continue;
      const w = this.worldConnector(ref, scratchA);
      const wx = w.x;
      const wz = w.z;
      const n = this.freeConnectors.query(wx, wz, JOINT_POS_TOLERANCE, candidates);
      // Nearest first; one that won't join (too far off facing, or another level) gives way to the next.
      const near: { ref: number; pos: number }[] = [];
      for (let k = 0; k < n; k++) {
        const other = candidates[k];
        if (pieceOfRef(other) === pieceOfRef(ref) || this.joinedTo.has(other)) continue;
        const o = this.worldConnector(other, scratchB);
        near.push({ ref: other, pos: Math.hypot(o.x - wx, o.z - wz) });
      }
      near.sort((a, b) => a.pos - b.pos);
      // (restoreJoint checks the height, the position and the facing.)
      for (const c of near)
        if (this.restoreJoint(ref, c.ref)) {
          made.push(ref);
          break;
        }
    }
    return made;
  }

  /** Part a joint (undoing a near miss closed): both ends become free where they are. */
  unseat(ref: number): void {
    const partner = this.joinedTo.get(ref);
    if (partner === undefined) return;
    this.joinedTo.delete(ref);
    this.joinedTo.delete(partner);
    this.jointMap.delete(Math.min(ref, partner));
    this.jointsVersion++;
    this.jointParted(ref, partner);
    for (const r of [ref, partner]) {
      const w = this.worldConnector(r, scratchA);
      this.freeConnectors.insert(r, w.x, w.z);
    }
  }

  /** Part every joint between the pieces `ids` and track outside them; returns the parted ends on their side. */
  partFrom(ids: ReadonlySet<number>): number[] {
    const parted: number[] = [];
    for (const id of ids) {
      const piece = this.pieces.get(id);
      if (!piece || this.lifted.has(id)) continue;
      const count = getPieceDef(piece.type, piece.flipped).connectors.length;
      for (let i = 0; i < count; i++) {
        const ref = connectorRef(id, i);
        const partner = this.joinedTo.get(ref);
        if (partner === undefined || ids.has(pieceOfRef(partner))) continue;
        this.unseat(ref);
        parted.push(ref);
      }
    }
    return parted;
  }

  /** Seat each free end of the pieces `ids` that now meets a free end; returns the ends seated. */
  seatEnds(ids: Iterable<number>): number[] {
    const seated: number[] = [];
    for (const id of ids) {
      const piece = this.pieces.get(id);
      if (!piece) continue;
      const count = getPieceDef(piece.type, piece.flipped).connectors.length;
      for (let i = 0; i < count; i++) if (this.seatFree(connectorRef(id, i))) seated.push(connectorRef(id, i));
    }
    return seated;
  }

  // ---- signal marks ----

  get signalCount(): number {
    return this.signalMarks.size;
  }

  signals(): IterableIterator<Signal> {
    return this.signalMarks.values();
  }

  getSignal(id: number): Signal | undefined {
    return this.signalMarks.get(id);
  }

  /** The mark guarding trains that cross a joint from this end of it (a connector ref), if any. */
  /**
   * A signal's set partner: the signal facing the other way on the same joint (the user: "signal sets should move
   * together"). Two marks on one joint's two ends are one set, placed together; a lone one (an old save's, or one whose
   * partner was turned or taken away by itself) has none.
   */
  signalPartner(id: number): Signal | undefined {
    const m = this.signalMarks.get(id);
    if (!m) return undefined;
    const other = this.joinedTo.get(m.at);
    return other === undefined ? undefined : this.signalAt(other);
  }

  signalAt(at: number): Signal | undefined {
    if (this.signalMarks.size === 0) return undefined;
    const id = this.signalByAt.get(at);
    return id === undefined ? undefined : this.signalMarks.get(id);
  }

  /**
   * Put a signal on a joint, guarding trains that cross it from `at`'s piece. Its id, or −1 when `at` isn't one end of
   * a joint (signals go on joints only) or a signal already faces that way there. `id`: as a save or undo had it.
   */
  addSignal(at: number, style: SignalStyle = "plain", mode: SignalMode | boolean = "auto", id?: number): number {
    // (A boolean: held or not, as saves and callers before modes had it.)
    const m: SignalMode = mode === true ? "red" : mode === false ? "auto" : mode;
    if (!this.joinedTo.has(at) || this.signalByAt.has(at)) return -1;
    if (id !== undefined && this.signalMarks.has(id)) return -1;
    const sid = id ?? this.nextSignalId;
    if (sid >= this.nextSignalId) this.nextSignalId = sid + 1;
    this.signalMarks.set(sid, markOf(sid, at, style, m));
    this.signalByAt.set(at, sid);
    this.stashedSignals.delete(at);
    this.signalsVersion++;
    return sid;
  }

  removeSignal(id: number): boolean {
    const s = this.signalMarks.get(id);
    if (!s) return false;
    this.signalMarks.delete(id);
    this.signalByAt.delete(s.at);
    this.signalsVersion++;
    return true;
  }

  /** Turn a signal round to face the other way on its joint. False if one already faces that way there. */
  turnSignal(id: number): boolean {
    const s = this.signalMarks.get(id);
    const other = s ? this.joinedTo.get(s.at) : undefined;
    if (!s || other === undefined || this.signalByAt.has(other)) return false;
    this.signalByAt.delete(s.at);
    this.signalByAt.set(other, id);
    this.signalMarks.set(id, markOf(id, other, s.style, s.mode));
    this.signalsVersion++;
    return true;
  }

  setSignalStyle(id: number, style: SignalStyle): void {
    const s = this.signalMarks.get(id);
    if (!s || s.style === style) return;
    this.signalMarks.set(id, markOf(id, s.at, style, s.mode));
    this.signalsVersion++;
  }

  /** Hold a signal at red by hand, or let it go (no version bump: the sim reads holds as it works out aspects). */
  setSignalHeld(id: number, held: boolean): void {
    const s = this.signalMarks.get(id);
    if (s && s.held !== held) this.signalMarks.set(id, markOf(id, s.at, s.style, held ? "red" : "auto"));
  }

  /** Set how a signal works (its card's Auto, Always red, Always green; no version bump, as `setSignalHeld`). */
  setSignalMode(id: number, mode: SignalMode): void {
    const s = this.signalMarks.get(id);
    if (s && s.mode !== mode) this.signalMarks.set(id, markOf(id, s.at, s.style, mode));
  }

  /** A joint parted: its marks are put by, to come back if the same joint is made again. */
  private jointParted(a: number, b: number): void {
    if (this.signalMarks.size === 0) return;
    for (const [at, partner] of [
      [a, b],
      [b, a],
    ]) {
      const id = this.signalByAt.get(at);
      if (id === undefined) continue;
      this.stashedSignals.set(at, { signal: this.signalMarks.get(id)!, partner });
      this.signalMarks.delete(id);
      this.signalByAt.delete(at);
      this.signalsVersion++;
    }
  }

  /** A joint made: a mark put by when this same joint parted comes back. */
  private jointMade(a: number, b: number): void {
    if (this.stashedSignals.size === 0) return;
    for (const [at, partner] of [
      [a, b],
      [b, a],
    ]) {
      const st = this.stashedSignals.get(at);
      if (!st || st.partner !== partner) continue;
      this.stashedSignals.delete(at);
      if (this.signalMarks.has(st.signal.id) || this.signalByAt.has(at)) continue;
      this.signalMarks.set(st.signal.id, st.signal);
      this.signalByAt.set(at, st.signal.id);
      this.signalsVersion++;
    }
  }

  private seatAll(id: number): void {
    const piece = this.pieces.get(id)!;
    const count = getPieceDef(piece.type, piece.flipped).connectors.length;
    for (let i = 0; i < count; i++) this.seatConnector(connectorRef(id, i));
  }

  private seatConnector(ref: number): void {
    const w = this.worldConnector(ref, scratchA);
    const self = pieceOfRef(ref);
    const n = this.freeConnectors.query(w.x, w.z, JOINT_POS_TOLERANCE, candidates);
    let best = -1;
    let bestPos = Infinity;
    let bestAngle = 0;
    for (let i = 0; i < n; i++) {
      const other = candidates[i];
      if (pieceOfRef(other) === self) continue;
      // Peg or hole alike: any two ends that meet join (a joint is drawn as a peg in a hole whichever they are).
      const o = this.worldConnector(other, scratchB);
      const pos = Math.hypot(o.x - w.x, o.z - w.z);
      if (pos > JOINT_POS_TOLERANCE || Math.abs(o.y - w.y) > JOINT_POS_TOLERANCE) continue;
      const angle = angleDiff(w.heading, o.heading + Math.PI);
      if (angle > JOINT_ANGLE_TOLERANCE) continue;
      if (pos < bestPos) {
        best = other;
        bestPos = pos;
        bestAngle = angle;
      }
    }
    if (best === -1) {
      this.freeConnectors.insert(ref, w.x, w.z);
      return;
    }
    this.freeConnectors.remove(best);
    this.joinedTo.set(ref, best);
    this.joinedTo.set(best, ref);
    const a = Math.min(ref, best);
    this.jointMap.set(a, { a, b: Math.max(ref, best), posError: bestPos, angleError: bestAngle });
    this.jointsVersion++;
    this.jointMade(ref, best);
  }

  private detachAll(id: number): void {
    const piece = this.pieces.get(id)!;
    const count = getPieceDef(piece.type, piece.flipped).connectors.length;
    // First take every own connector out of the graph, so freed partners cannot re-seat onto this piece.
    const partners = detachScratch;
    partners.length = 0;
    for (let i = 0; i < count; i++) {
      const ref = connectorRef(id, i);
      const partner = this.joinedTo.get(ref);
      if (partner === undefined) {
        this.freeConnectors.remove(ref);
        continue;
      }
      this.joinedTo.delete(ref);
      this.joinedTo.delete(partner);
      this.jointMap.delete(Math.min(ref, partner));
      this.jointsVersion++;
      this.jointParted(ref, partner);
      partners.push(partner);
    }
    // Freed partners may now meet another free connector at the same spot (overlapping pieces).
    for (let i = 0; i < partners.length; i++) this.seatConnector(partners[i]);
  }
}
