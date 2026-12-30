import type { Sim } from "../sim";
import {
  connectorRef,
  getPieceDef,
  normalizeAngle,
  pieceOfRef,
  relaxJoints,
  solveParentPose,
  transformPose,
  type Layout,
  type PlacedPiece,
  type PieceTypeId,
  type Pose,
  type SignalStyle,
  type WorldConnector,
} from "../track";
import { msg } from "../i18n";

interface PieceRecord {
  id: number;
  type: PieceTypeId;
  pose: Pose;
  y: number;
  flipped: boolean;
}

interface Command {
  do(): void;
  undo(): void;
  /** Existing pieces this command moves or reshapes (trains standing on them derail). */
  moves?: number[];
  /** Pieces this command put down: joint play near them is taken up afterwards (part of the same undo step). */
  seats?: () => number[];
  /**
   * The pieces put down were fitted to each other and to what they close onto already (a drawn line, as its ghosts
   * showed it): their play isn't spread again (only a near miss they leave is pulled shut).
   */
  fitted?: boolean;
  /** Changes only props (not the track): undo and redo skip the track's work and tell `onPropsChange`. */
  props?: boolean;
  /** Changes only signal marks on joints (no track): undo and redo skip the track's work and tell `onSignalsChange`. */
  signals?: boolean;
  /** Changes only trains' lines and routes (no track): undo and redo skip the track's work and tell `onRoutesChange`. */
  routes?: boolean;
  /** Changes the land (squares' heights): undo and redo tell `onLandChange` the plots to redraw. */
  land?: () => number[];
  /** Changes only road pieces: done, undone and redone, it tells `onRoadsChange` the plots (and whether trees went). */
  roads?: { slots: number[]; trees: boolean };
  /** Asked before an undo or a redo: a reason refuses it (`onRefused` is told), the history kept as it was. */
  refuse?: (way: "undo" | "redo") => string | null;
  /** Several edits made as one undo step (see `group`): done in order, undone in reverse. */
  parts?: Command[];
}

/** What a swap (`Editor.swap`) tells and asks its caller, inside its undo step. */
export interface SwapHooks {
  /** Done or redone: the new piece is down (its id). */
  done?(pieceId: number): void;
  /** Undone: the old piece is back. */
  undone?(): void;
  /** Asked before an undo or a redo (a reason refuses it). */
  refuse?(way: "undo" | "redo"): string | null;
}

const HISTORY_LIMIT = 100;
/** How far apart (mm) and how far from facing (radians) two free ends may be for the track to be pulled together. */
const NEAR_MISS_REACH = 45;
const NEAR_MISS_ANGLE = (12 * Math.PI) / 180;

/** Said when an undo or redo is refused because a train is on track it would take up or move (`Editor.onTrainOn`). */
export const TRAIN_ON_TRACK = msg("A train is on that track");

/** A piece to put down along with an edit. */
export interface Placement {
  type: PieceTypeId;
  pose: Pose;
  y: number;
  flipped?: boolean;
}

/** A riser to put down under a piece. */
export interface RiserAt {
  pose: Pose;
  y: number;
}

/** Piece-local centre: the mean of its connector positions (origin for pieces without connectors). */
export function localCentre(type: PieceTypeId, flipped: boolean): { x: number; z: number } {
  const cs = getPieceDef(type, flipped).connectors;
  if (cs.length === 0) return { x: 0, z: 0 };
  let x = 0;
  let z = 0;
  for (const c of cs) {
    x += c.pose.x;
    z += c.pose.z;
  }
  return { x: x / cs.length, z: z / cs.length };
}

/** World (plan) centre of a placed piece. */
export function pieceCentre(layout: Layout, id: number): { x: number; z: number } {
  const p = layout.getPiece(id)!;
  const c = localCentre(p.type, p.flipped);
  const ch = Math.cos(p.pose.heading);
  const sh = Math.sin(p.pose.heading);
  return { x: p.pose.x + c.x * ch - c.z * sh, z: p.pose.z + c.x * sh + c.z * ch };
}

/** World (plan) centre of a piece at `pose`. */
export function poseCentre(type: PieceTypeId, flipped: boolean, pose: Pose): { x: number; z: number } {
  const c = localCentre(type, flipped);
  const ch = Math.cos(pose.heading);
  const sh = Math.sin(pose.heading);
  return { x: pose.x + c.x * ch - c.z * sh, z: pose.z + c.x * sh + c.z * ch };
}

/** The pose that puts a piece's centre at (x, z) with the given heading. */
export function poseForCentre(type: PieceTypeId, flipped: boolean, x: number, z: number, heading: number): Pose {
  const c = localCentre(type, flipped);
  const ch = Math.cos(heading);
  const sh = Math.sin(heading);
  return { x: x - (c.x * ch - c.z * sh), z: z - (c.x * sh + c.z * ch), heading };
}

/** Undoable track edits. Every change notifies the simulation (trains on removed track derail) and `onChange`. */
export class Editor {
  private undoStack: Command[] = [];
  private redoStack: Command[] = [];
  /** While `group` runs: the edits made, to become one undo step. */
  private grouped: Command[] | null = null;

  constructor(
    private readonly layout: Layout,
    private readonly sim: Sim,
    private readonly onChange: () => void,
    /**
     * Map pieces (stations, depots): they never shift to take up joint play, nor to close a near miss; the loose track
     * bends to meet them, within joint play, or stays apart. Track under a train never shifts either.
     */
    private readonly fixed: (pieceId: number) => boolean = () => false,
  ) {}

  /** Called when an edit, undo or redo was refused: it would have taken up or moved this lift while it's held (`run`). */
  onHeld: ((liftId: number) => void) | null = null;

  /**
   * Called when an edit, undo or redo was refused because it would take up or move track a train is on (it would
   * derail the train), with that piece. The history is kept as it was, to try again once the train has gone.
   */
  onTrainOn: ((pieceId: number) => void) | null = null;

  /**
   * Asked about each piece an undo or redo puts back or moves, as it would then lie: a reason refuses the step
   * (`onRefused` is told), the history kept as it was. Game mode: the town has built there since.
   */
  refusePiece: ((piece: PlacedPiece) => string | null) | null = null;

  /** Called when an undo or redo was refused by the edit itself (`Command.refuse`: a restore's redo short of coins). */
  onRefused: ((why: string) => void) | null = null;

  /** Called when track is put down or moved (not undone), with the pieces it put down. */
  onTrackEdit: ((ids: number[]) => void) | null = null;

  /** Called after a props-only edit is done, undone or redone (instead of `onChange`). */
  onPropsChange: (() => void) | null = null;

  /** Called after a land edit is undone or redone, with the plots it changed (the editor redraws its own edits). */
  onLandChange: ((slots: number[]) => void) | null = null;

  /** Called after a route edit is undone or redone (instead of `onChange`: no track changed). */
  onRoutesChange: (() => void) | null = null;

  /**
   * Record a route edit (lines, stops, which train runs which), already done by the caller, as one undo step: `undo`
   * puts it back, `redo` makes it again. Nothing is told now (the caller has shown it); undone or redone,
   * `onRoutesChange`.
   */
  recordRoutes(c: { redo(): void; undo(): void; refuse?: (way: "undo" | "redo") => string | null }): void {
    this.push({ do: c.redo, undo: c.undo, routes: true, ...(c.refuse ? { refuse: c.refuse } : {}) });
  }

  /** Record a land edit, already done (by the caller, who redrew it), as one undo step. `slots` gives its plots. `refuse` as `Command`'s. */
  recordLand(c: { do(): void; undo(): void; slots: () => number[]; refuse?: (way: "undo" | "redo") => string | null }): void {
    this.push({ do: c.do, undo: c.undo, land: c.slots, ...(c.refuse ? { refuse: c.refuse } : {}) });
    this.onPropsChange?.();
  }

  /**
   * Make the edits `edit` makes (track, props, land, roads: each done as it's made) one undo step: undo takes them back
   * together, the last first (the eraser's sweep). True if any was made. (The step it makes ignores its parts'
   * `refuse`: fine while a sweep can't take in a ruin's edits, the only ones that refuse (`restore.ts`); pass it on if
   * one can.)
   */
  group(edit: () => void): boolean {
    const outer = this.grouped;
    const parts: Command[] = [];
    this.grouped = parts;
    try {
      edit();
    } finally {
      this.grouped = outer;
    }
    if (parts.length === 0) return false;
    if (parts.length === 1) this.push(parts[0]);
    else
      this.push({
        do: () => {
          for (const c of parts) c.do();
        },
        undo: () => {
          for (let i = parts.length - 1; i >= 0; i--) parts[i].undo();
        },
        parts,
        moves: parts.flatMap((c) => c.moves ?? []),
      });
    return true;
  }

  /** Put an edit on the undo stack (or in the group being made), and forget what was undone. */
  private push(c: Command): void {
    if (this.grouped) {
      this.grouped.push(c);
      return;
    }
    this.undoStack.push(c);
    if (this.undoStack.length > HISTORY_LIMIT) this.undoStack.shift();
    this.redoStack = [];
  }

  /** Called after a road edit is done, undone or redone, with its plots and whether it cleared or brought back trees. */
  onRoadsChange: ((slots: number[], trees: boolean) => void) | null = null;

  /** Do a road edit (pieces on squares) as one undo step. `refuse` as `Command`'s (Game mode: a road square short of coins). */
  editRoads(c: { do(): void; undo(): void; slots: number[]; trees: boolean; refuse?: (way: "undo" | "redo") => string | null }): void {
    this.run({ do: c.do, undo: c.undo, roads: { slots: c.slots, trees: c.trees }, ...(c.refuse ? { refuse: c.refuse } : {}) });
  }

  /** Do a props edit (or one of trains, off the track: a train put away) as one undo step. `refuse` as `Command`'s. */
  editProps(c: { do(): void; undo(): void; refuse?: (way: "undo" | "redo") => string | null }): void {
    this.run({ ...c, props: true });
  }

  /**
   * Change a piece's type in place (`Layout.retype`: a town's station upgraded) as one undo step, with `land` (houses
   * moved out of its way, the squares it now stands on: done already, as `recordLand`'s) done before it and undone
   * after. Trains on it stay where they are (its first road is the old piece's track). Undo is refused while track is
   * joined to a road the old type hadn't (`refuseUndo`'s words). False if the layout can't retype it.
   */
  retype(id: number, type: PieceTypeId, land: { do(): void; undo(): void; slots: () => number[] } | null, refuseUndo: string): boolean {
    const from = this.layout.getPiece(id)?.type;
    if (from === undefined || from === type || !this.layout.canRetype(id, type)) return false;
    const track: Command = { do: () => void this.layout.retype(id, type), undo: () => void this.layout.retype(id, from) };
    const landPart: Command | null = land && { do: land.do, undo: land.undo, land: land.slots };
    // (The land part is done already, by the caller: only the track part is done here.)
    track.do();
    const parts = landPart ? [landPart, track] : [track];
    const c: Command = {
      do: () => {
        for (const p of parts) p.do();
      },
      undo: () => {
        for (let i = parts.length - 1; i >= 0; i--) parts[i].undo();
      },
      parts,
      refuse: (way) => (way === "undo" && !this.layout.canRetype(id, from) ? refuseUndo : null),
    };
    this.push(c);
    this.changed(c);
    return true;
  }

  get canUndo(): boolean {
    return this.undoStack.length > 0;
  }

  get canRedo(): boolean {
    return this.redoStack.length > 0;
  }

  /** Place a piece, with any risers it rests on (`risers`, added in the same undo step). */
  place(type: PieceTypeId, pose: Pose, y: number, flipped: boolean, risers: readonly RiserAt[] = []): number {
    let id = -1;
    const supports = this.supports(risers);
    this.run({
      do: () => {
        supports.add();
        if (id === -1) id = this.layout.addPiece(type, pose, y, flipped);
        else this.layout.restorePiece(id, type, pose, y, flipped);
      },
      undo: () => {
        this.layout.removePiece(id);
        supports.remove();
      },
      seats: () => [id],
    });
    return id;
  }

  /**
   * Place a run of pieces (a drawn line), in order, as one undo step. Returns their ids. `fitted`: they go down where
   * they are, their joint play already taken up (a drawn line, as its ghosts showed: see `DrawLine.closedOnto`).
   */
  placeRun(pieces: readonly { type: PieceTypeId; pose: Pose; y: number; flipped: boolean }[], fitted = false): number[] {
    const ids: number[] = [];
    this.run({
      do: () => {
        pieces.forEach((p, i) => {
          if (ids[i] === undefined) ids[i] = this.layout.addPiece(p.type, p.pose, p.y, p.flipped);
          else this.layout.restorePiece(ids[i], p.type, p.pose, p.y, p.flipped);
        });
      },
      undo: () => {
        for (let i = ids.length - 1; i >= 0; i--) this.layout.removePiece(ids[i]);
      },
      seats: () => [...ids],
      fitted,
    });
    return ids;
  }

  /**
   * Take up `covers` and put `pieces` down, in one undo step: a drawn line with the switch it swaps into the line it
   * leaves or meets (and the plain straights either side of it). A switch put down starts unpinned, unless it takes the
   * place of a pinned one (`pinOf`: a switch swapped for a three-way, set the same way). Undone, the covers go back as
   * they were (their switch states and pins too). The ids of the pieces put down, in order. `fitted`: as for `placeRun`
   * (QA: a loop drawn off a straight and merged back went down 2.5 to 3.8 mm and 0.84° off its ghosts, spread).
   */
  replaceRun(
    covers: readonly number[],
    pieces: readonly { type: PieceTypeId; pose: Pose; y: number; flipped: boolean; state?: number; pinOf?: number }[],
    fitted = false,
  ): number[] {
    const recs = covers.map((id) => this.record(id)).filter((r): r is PieceRecord => r !== null);
    const pinned = new Set(covers.filter((id) => this.layout.isPinned(id)));
    const ids: number[] = [];
    this.run({
      do: () => {
        for (const r of recs) this.layout.removePiece(r.id);
        pieces.forEach((p, i) => {
          if (ids[i] === undefined) {
            ids[i] = this.layout.addPiece(p.type, p.pose, p.y, p.flipped);
            // (A switch put in for one taken up is set to the old line's way. Only now: put back, it's as last thrown and pinned.)
            if (p.state) this.layout.setSwitchState(ids[i], p.state);
            if (p.pinOf !== undefined && pinned.has(p.pinOf)) this.layout.setPinned(ids[i], true);
          } else this.layout.restorePiece(ids[i], p.type, p.pose, p.y, p.flipped);
        });
      },
      undo: () => {
        for (let i = ids.length - 1; i >= 0; i--) this.layout.removePiece(ids[i]);
        for (const r of recs) this.restore(r);
      },
      seats: () => [...ids],
      fitted,
    });
    return ids;
  }

  /** Called after a signal-mark edit is done, undone or redone (instead of `onChange`: no track changed). */
  onSignalsChange: (() => void) | null = null;

  /**
   * Put a signal mark on a joint (signals spec §3), guarding trains that cross it from `at`'s piece, as one undo step.
   * Its id, or −1 if it can't go there (not a joint, or one faces that way there already).
   */
  addSignal(at: number, style: SignalStyle = "plain"): number {
    if (this.layout.joinedConnector(at) === -1 || this.layout.signalAt(at)) return -1;
    let id = -1;
    this.run({
      do: () => void (id = this.layout.addSignal(at, style, false, id === -1 ? undefined : id)),
      undo: () => void this.layout.removeSignal(id),
      signals: true,
    });
    return id;
  }

  /** Take a signal mark away, as one undo step (undone, it's back as it was, its mode too). */
  removeSignal(id: number): boolean {
    const m = this.layout.getSignal(id);
    if (!m) return false;
    return this.run({
      do: () => void this.layout.removeSignal(id),
      undo: () => void this.layout.addSignal(m.at, m.style, m.mode, id),
      signals: true,
    });
  }

  /**
   * Take a signal away with its set partner (the one facing the other way on its joint), as one undo step; a lone one
   * by itself. Undone, both are back as they were.
   */
  removeSignalSet(id: number): boolean {
    const m = this.layout.getSignal(id);
    if (!m) return false;
    const marks = [m, this.layout.signalPartner(id)].filter((x): x is NonNullable<typeof x> => !!x);
    return this.run({
      do: () => {
        for (const x of marks) this.layout.removeSignal(x.id);
      },
      undo: () => {
        for (const x of marks) this.layout.addSignal(x.at, x.style, x.mode, x.id);
      },
      signals: true,
    });
  }

  /**
   * Where a signal's set would go with it on joint end `at` (the user: sets "move together"): its partner, if it has
   * one, on the same joint's other end. Null if it can't: not a joint, or another signal (not the set's own) on either
   * end. `ids` the set's marks, `ats` their ends there, in the same order.
   */
  signalSetAt(id: number, at: number): { ids: number[]; ats: number[] } | null {
    const L = this.layout;
    const m = L.getSignal(id);
    const other = L.joinedConnector(at);
    if (!m || other === -1) return null;
    const partner = L.signalPartner(id);
    const ids = partner ? [id, partner.id] : [id];
    const ats = partner ? [at, other] : [at];
    for (const a of ats) {
      const there = L.signalAt(a);
      if (there && !ids.includes(there.id)) return null;
    }
    return { ids, ats };
  }

  /** Turn a signal mark round on its joint, as one undo step. False if one faces the other way there already. */
  turnSignal(id: number): boolean {
    const m = this.layout.getSignal(id);
    const other = m ? this.layout.joinedConnector(m.at) : -1;
    if (other === -1 || this.layout.signalAt(other)) return false;
    return this.run({ do: () => void this.layout.turnSignal(id), undo: () => void this.layout.turnSignal(id), signals: true });
  }

  /**
   * Move a signal to another joint end with its set partner, which goes to that joint's other end (the user: "signal
   * sets should move together"), as one undo step; each keeps its id, style and mode. A lone one moves by itself. False
   * if they can't go there (`signalSetAt`), or it's where it is.
   */
  moveSignal(id: number, at: number): boolean {
    const m = this.layout.getSignal(id);
    const set = this.signalSetAt(id, at);
    if (!m || !set || m.at === at) return false;
    const from = set.ids.map((i) => this.layout.getSignal(i)!.at);
    const move = (to: readonly number[]) => {
      const now = set.ids.map((i) => this.layout.getSignal(i)!);
      for (const x of now) this.layout.removeSignal(x.id);
      now.forEach((x, k) => this.layout.addSignal(to[k], x.style, x.mode, x.id));
    };
    return this.run({ do: () => move(set.ats), undo: () => move(from), signals: true });
  }

  /** Put signal marks on several joint ends at once (a drag along the track with the Signal tool), as one undo step. */
  addSignals(ats: readonly number[], style: SignalStyle = "plain"): number[] {
    const ok = ats.filter((at, i) => ats.indexOf(at) === i && this.layout.joinedConnector(at) !== -1 && !this.layout.signalAt(at));
    if (ok.length === 0) return [];
    let ids: number[] = [];
    this.run({
      do: () => void (ids = ok.map((at, i) => this.layout.addSignal(at, style, false, ids.length === ok.length ? ids[i] : undefined))),
      undo: () => {
        for (const id of ids) this.layout.removeSignal(id);
      },
      signals: true,
    });
    return ids;
  }

  /** Give a signal mark another style (plain, semaphore, colour light), as one undo step. */
  setSignalStyle(id: number, style: SignalStyle): boolean {
    const m = this.layout.getSignal(id);
    if (!m || m.style === style) return false;
    const was = m.style;
    return this.run({ do: () => this.layout.setSignalStyle(id, style), undo: () => this.layout.setSignalStyle(id, was), signals: true });
  }

  /** Take up a piece. False if there's none, or it may not be taken up now (see `run`). */
  remove(id: number): boolean {
    const rec = this.record(id);
    if (!rec) return false;
    return this.run({
      do: () => {
        this.layout.removePiece(id);
      },
      undo: () => {
        this.restore(rec);
      },
    });
  }

  /** Move a piece (it may currently be lifted for dragging; `from` is where it was picked up). */
  /**
   * Pieces pushed a little, together (a run of track pulled along): from `before` to `after`, keeping their joints.
   * Their ends may then close near misses (a run's tail pulled up to a station). One undo step.
   */
  nudge(before: ReadonlyMap<number, Pose>, after: ReadonlyMap<number, Pose>): void {
    const ids = [...after.keys()];
    this.run({
      do: () => this.layout.nudgePieces(after),
      undo: () => this.layout.nudgePieces(before),
      moves: ids,
      seats: () => ids,
    });
  }

  /**
   * Move pieces together, rigidly (a selection dragged or turned): from `before` to `after`. Joints among them hold;
   * joints to other track part, and their free ends seat wherever they now meet track. One undo step.
   */
  moveGroup(before: ReadonlyMap<number, Pose>, after: ReadonlyMap<number, Pose>): void {
    const ids = new Set(after.keys());
    let parted: number[] = [];
    let seated: number[] = [];
    this.run({
      do: () => {
        parted = this.layout.partFrom(ids);
        this.layout.nudgePieces(after);
        seated = this.layout.seatEnds(ids);
      },
      undo: () => {
        for (const ref of seated) this.layout.unseat(ref);
        this.layout.nudgePieces(before);
        for (const ref of parted) this.layout.seatFree(ref);
      },
      moves: [...ids],
      seats: () => [...ids],
    });
  }

  /** Take up several pieces at once (one undo step). */
  removeGroup(ids: readonly number[]): boolean {
    const recs = ids.map((id) => this.record(id)).filter((r): r is PieceRecord => r !== null);
    if (recs.length === 0) return false;
    return this.run({
      do: () => {
        for (const r of recs) this.layout.removePiece(r.id);
      },
      undo: () => {
        for (const r of recs) this.restore(r);
      },
    });
  }

  /**
   * Put a piece down in place of others (a depot dropped onto the straights of a line): they're taken up and it goes
   * down where they were, joined to the track either side. With `move`, it's that piece moved there (it may be lifted
   * for dragging; `move.from` is where it was picked up), else a new one. `fill`: pieces put down where a moved piece
   * was (straights closing the gap a depot leaves in a line). One undo step: undo puts the straights back.
   * Returns the piece's id.
   */
  replace(
    covers: readonly number[],
    type: PieceTypeId,
    pose: Pose,
    y: number,
    flipped: boolean,
    move?: { id: number; from: { pose: Pose; y: number } },
    fill: readonly Placement[] = [],
  ): number {
    const recs = covers.map((id) => this.record(id)).filter((r): r is PieceRecord => r !== null);
    const was = move ? this.record(move.id) : null;
    let id = move?.id ?? -1;
    const filler = this.filler(fill);
    this.run({
      do: () => {
        for (const r of recs) this.layout.removePiece(r.id);
        if (move) this.layout.dropPiece(id, pose, y, flipped);
        else if (id === -1) id = this.layout.addPiece(type, pose, y, flipped);
        else this.layout.restorePiece(id, type, pose, y, flipped);
        filler.add();
      },
      undo: () => {
        filler.remove();
        if (move) this.layout.dropPiece(id, move.from.pose, move.from.y, was?.flipped);
        else this.layout.removePiece(id);
        for (const r of recs) this.layout.restorePiece(r.id, r.type, r.pose, r.y, r.flipped);
      },
      moves: move ? [move.id] : [],
      seats: () => [id, ...filler.ids],
    });
    return id;
  }

  /**
   * Move a piece; `flipped`, when given, is how it lands (a ramp may swap its ends to fit where it's put). `fill`:
   * pieces put down where it was, in the same undo step (straights closing the gap a depot leaves in a line).
   */
  move(id: number, pose: Pose, y: number, from?: { pose: Pose; y: number }, risers: readonly RiserAt[] = [], flipped?: boolean, fill: readonly Placement[] = []): boolean {
    const rec = this.record(id);
    if (!rec) return false;
    const start = from ?? { pose: rec.pose, y: rec.y };
    const wasFlipped = rec.flipped;
    const supports = this.supports(risers);
    const filler = this.filler(fill);
    return this.run({
      do: () => {
        supports.add();
        this.layout.dropPiece(id, pose, y, flipped);
        filler.add();
      },
      undo: () => {
        filler.remove();
        this.layout.dropPiece(id, start.pose, start.y, wasFlipped);
        supports.remove();
      },
      moves: [id],
      seats: () => [id, ...filler.ids],
    });
  }

  rotate(id: number, delta: number): boolean {
    const rec = this.record(id);
    if (!rec) return false;
    const c = pieceCentre(this.layout, id);
    return this.move(id, poseForCentre(rec.type, rec.flipped, c.x, c.z, rec.pose.heading + delta), rec.y);
  }

  /**
   * Where a piece goes when flipped: mirrored about an end that's joined to other track (else its first end), so that
   * end stays put and the piece bends the other way from it.
   */
  flippedPose(id: number): Pose | null {
    const rec = this.record(id);
    if (!rec) return null;
    const def = getPieceDef(rec.type, rec.flipped);
    let pivot = def.connectors.findIndex((_, i) => this.layout.joinedConnector(connectorRef(id, i)) !== -1);
    if (pivot === -1) pivot = 0;
    if (def.connectors.length === 0) return rec.pose;
    const end = transformPose(rec.pose, def.connectors[pivot].pose, { x: 0, z: 0, heading: 0 });
    return solveParentPose(getPieceDef(rec.type, !rec.flipped).connectors[pivot].pose, end, { x: 0, z: 0, heading: 0 });
  }

  flip(id: number): boolean {
    const rec = this.record(id);
    if (!rec || !getPieceDef(rec.type, false).flippable) return false;
    const flippedPose = this.flippedPose(id)!;
    const swap = (flipped: boolean, pose: Pose) => {
      this.layout.removePiece(id);
      this.layout.restorePiece(id, rec.type, pose, rec.y, flipped);
    };
    return this.run({ do: () => swap(!rec.flipped, flippedPose), undo: () => swap(rec.flipped, rec.pose), moves: [id], seats: () => [id] });
  }

  /**
   * Swap piece `id` for a new piece of `type` in its place (same pose, height and way round), as one undo step: an old
   * industry's stub of track restored to its industry. Its joints stay (the new piece seats where the old one was).
   * `hooks` are told inside the step, each way, and asked before an undo or a redo. The new piece's id (kept on redo),
   * or −1 if refused.
   */
  swap(id: number, type: PieceTypeId, hooks: SwapHooks = {}): number {
    const rec = this.record(id);
    if (!rec) return -1;
    let made = -1;
    const ok = this.run({
      do: () => {
        this.layout.removePiece(id);
        if (made === -1) made = this.layout.addPiece(type, rec.pose, rec.y, rec.flipped);
        else this.layout.restorePiece(made, type, rec.pose, rec.y, rec.flipped);
        hooks.done?.(made);
      },
      undo: () => {
        this.layout.removePiece(made);
        this.restore(rec);
        hooks.undone?.();
      },
      refuse: hooks.refuse ? (way) => hooks.refuse!(way) : undefined,
    });
    return ok ? made : -1;
  }

  /**
   * Take up piece `id` as one undo step that `hooks` are told about inside, and asked before an undo or a redo: an old
   * industry's ruin cleared away with its stub (undone, the stub, the same piece, and the ruin come back). True if done.
   */
  takeUp(id: number, hooks: { done?(): void; undone?(): void; refuse?(way: "undo" | "redo"): string | null } = {}): boolean {
    const rec = this.record(id);
    if (!rec) return false;
    return this.run({
      do: () => {
        this.layout.removePiece(id);
        hooks.done?.();
      },
      undo: () => {
        this.restore(rec);
        hooks.undone?.();
      },
      refuse: hooks.refuse ? (way) => hooks.refuse!(way) : undefined,
    });
  }

  /** Undo the last edit. Refused, the history kept as it was, if it would take up or move a held lift (see `run`). */
  undo(): boolean {
    const c = this.undoStack[this.undoStack.length - 1];
    if (c && this.refused(c, "undo")) return false;
    if (!c || !this.step(c, () => c.undo(), () => c.do())) return false;
    this.redoStack.push(this.undoStack.pop()!);
    this.changed(c);
    return true;
  }

  /** Redo the last edit undone. Refused, as `undo` is, if it would take up or move a held lift. */
  redo(): boolean {
    const c = this.redoStack[this.redoStack.length - 1];
    if (c && this.refused(c, "redo")) return false;
    if (!c || !this.step(c, () => c.do(), () => c.undo())) return false;
    this.undoStack.push(this.redoStack.pop()!);
    this.changed(c);
    return true;
  }

  /** Does the edit refuse to be undone or redone now (`Command.refuse`)? `onRefused` is told why. */
  private refused(c: Command, way: "undo" | "redo"): boolean {
    const why = c.refuse?.(way) ?? null;
    if (why) this.onRefused?.(why);
    return why !== null;
  }

  /**
   * One way of an undo step (`go`), put straight back (`back`) and refused if it disturbed a held lift, or track a
   * train is on (QA: undoing a line a train had rolled onto derailed it, cargo spilt), or put track back where it
   * can't go any more (`refusePiece`).
   */
  private step(c: Command, go: () => void, back: () => void): boolean {
    const track = c.parts ? c.parts.some((p) => !(p.props || p.land || p.roads || p.signals || p.routes)) : !(c.props || c.land || c.roads || c.signals || c.routes);
    const held = track ? this.held() : null;
    const under = track ? this.underTrains() : null;
    const before = track && this.refusePiece ? new Map([...this.layout.pieceIds()].map((id) => [id, this.layout.getPiece(id)])) : null;
    go();
    const lift = held ? this.disturbed(held, c) : -1;
    const train = lift === -1 && under ? this.disturbed(under, c) : -1;
    const why = lift === -1 && train === -1 && before ? this.refusedPiece(before) : null;
    if (lift === -1 && train === -1 && why === null) return true;
    back();
    if (why !== null) this.onRefused?.(why);
    else if (lift !== -1) this.onHeld?.(lift);
    else this.onTrainOn?.(train);
    return false;
  }

  /** Why a piece that wasn't there, or not as it lies now, `before` can't be there (`refusePiece`), or null. */
  private refusedPiece(before: ReadonlyMap<number, PlacedPiece | undefined>): string | null {
    for (const id of this.layout.pieceIds()) {
      const p = this.layout.getPiece(id)!;
      const why = before.get(id) === p ? null : this.refusePiece!(p);
      if (why) return why;
    }
    return null;
  }

  /** The pieces a train (on the rails) is on, under a wheel or a car between them, or null for none. */
  private underTrains(): PieceRecord[] | null {
    let out: PieceRecord[] | null = null;
    const seen = new Set<number>();
    for (const t of this.sim.trains()) {
      for (const id of this.sim.piecesUnder(t.id)) {
        if (seen.has(id)) continue;
        seen.add(id);
        const r = this.record(id);
        if (r) (out ??= []).push(r);
      }
    }
    return out;
  }

  clearHistory(): void {
    this.undoStack = [];
    this.redoStack = [];
  }

  /**
   * Do an edit as one undo step. Refused (false, undone at once) if it would take up or move a lift that's carrying a
   * train or has one on it (`Sim.heldLifts`: the train would be left derailed in mid-air; `onHeld` told), or track a
   * train is on, under a wheel or a car (it would derail: `onTrainOn` told). The same rule as undo and redo (`step`),
   * so no edit, however it's asked for (Delete, Rotate, Flip, a group's), takes track from under a train.
   */
  private run(c: Command): boolean {
    const track = !(c.props || c.land || c.roads || c.signals || c.routes);
    const held = track ? this.held() : null;
    const under = track ? this.underTrains() : null;
    c.do();
    const lift = held ? this.disturbed(held, c) : -1;
    const train = lift === -1 && under ? this.disturbed(under, c) : -1;
    if (lift !== -1 || train !== -1) {
      c.undo();
      if (lift !== -1) this.onHeld?.(lift);
      else this.onTrainOn?.(train);
      return false;
    }
    if (c.seats) {
      const seeds = c.seats();
      this.onTrackEdit?.(seeds);
      c = this.takeUpPlay(c, seeds);
    }
    this.push(c);
    this.changed(c);
    return true;
  }

  private changed(c: Command): void {
    if (c.parts) {
      for (const p of c.parts) this.changed(p);
      return;
    }
    if (c.roads) {
      this.onRoadsChange?.(c.roads.slots, c.roads.trees);
      return;
    }
    if (c.land) {
      this.onLandChange?.(c.land());
      // (A land edit can carry props with it, a town's house its squares: they're redrawn where they now stand, and the
      // undo and redo buttons follow, as for a props edit. QA: an undone house move left the picture as it was.)
      this.onPropsChange?.();
      return;
    }
    if (c.props) {
      this.onPropsChange?.();
      return;
    }
    if (c.signals) {
      this.onSignalsChange?.();
      return;
    }
    if (c.routes) {
      this.onRoutesChange?.();
      return;
    }
    this.sim.trackChanged(c.moves ?? []);
    this.onChange();
  }

  /**
   * Spread any joint play the command left near `seeds` along the loose track around it, so no joint gapes. The
   * shift joins the command: redo puts the pieces back where they were shifted to, undo where they were before.
   */
  private takeUpPlay(c: Command, seeds: number[]): Command {
    // (Map pieces never move: QA saw stations drift up to 8 mm and 0.9° as track closed on them, then refuse track at
    // their other end as "in the way".)
    const pinned = (id: number) => this.fixed(id) || this.sim.pieceOccupied(id) || !this.sim.liftFree(id);
    const posesOf = (ids: Iterable<number>) => new Map([...ids].map((id) => [id, { ...this.layout.getPiece(id)!.pose }]));
    const wrap = (after: Map<number, Pose>, before: Map<number, Pose>, close: readonly number[]): Command => ({
      do: () => {
        c.do();
        this.layout.nudgePieces(after);
        for (const ref of close) this.layout.seatFree(ref);
      },
      undo: () => {
        // Near misses it closed part again (a pushed run isn't taken up, which would part them).
        for (const ref of close) this.layout.unseat(ref);
        this.layout.nudgePieces(before);
        c.undo();
      },
      moves: c.moves,
    });
    // Ends left a near miss apart (a loop closing a little off) are pulled together: the loose track around them
    // gives a little at each joint, as wooden track does when pushed. If that can't seat them, they stay apart.
    const near = this.nearMisses(seeds);
    if (near.length > 0) {
      const pulled = relaxJoints(this.layout, seeds, pinned, near);
      if (pulled.size > 0) {
        const before = posesOf(pulled.keys());
        this.layout.nudgePieces(pulled);
        const closed = near.map(([a]) => a).filter((ref) => this.layout.seatFree(ref));
        if (closed.length > 0) {
          return wrap(pulled, before, closed);
        }
        this.layout.nudgePieces(before);
      }
    }
    // (Fitted already, as shown: what goes down stays where it was shown.)
    if (c.fitted) return c;
    const after = relaxJoints(this.layout, seeds, pinned);
    if (after.size === 0) return c;
    const before = posesOf(after.keys());
    this.layout.nudgePieces(after);
    return wrap(after, before, []);
  }

  /**
   * Free ends of the pieces just put down that nearly meet another free end: of the other kind, at the same height,
   * facing it, but further off than the joint's play (`JOINT_POS_TOLERANCE`, `JOINT_ANGLE_TOLERANCE`).
   */
  private nearMisses(seeds: readonly number[]): [number, number][] {
    const out: [number, number][] = [];
    const a: WorldConnector = { x: 0, z: 0, heading: 0, y: 0, kind: "socket" };
    const b: WorldConnector = { x: 0, z: 0, heading: 0, y: 0, kind: "socket" };
    const near: number[] = [];
    for (const id of seeds) {
      const p = this.layout.getPiece(id);
      if (!p) continue;
      const count = getPieceDef(p.type, p.flipped).connectors.length;
      for (let i = 0; i < count; i++) {
        const ref = connectorRef(id, i);
        if (this.layout.joinedConnector(ref) !== -1) continue;
        this.layout.worldConnector(ref, a);
        const n = this.layout.queryFreeConnectors(a.x, a.z, NEAR_MISS_REACH, near);
        let best = -1;
        let bestDistance = Infinity;
        for (let k = 0; k < n; k++) {
          const other = near[k];
          if (pieceOfRef(other) === id || this.layout.joinedConnector(other) !== -1) continue;
          this.layout.worldConnector(other, b);
          const d = Math.hypot(b.x - a.x, b.z - a.z);
          const facing = Math.abs(normalizeAngle(b.heading - a.heading - Math.PI)) <= NEAR_MISS_ANGLE;
          if (!facing || Math.abs(b.y - a.y) > 2 || d > NEAR_MISS_REACH || d >= bestDistance) continue;
          best = other;
          bestDistance = d;
        }
        if (best !== -1) out.push([ref, best]);
      }
    }
    return out;
  }

  /** Pieces to put down with an edit (a fill): added the first time, restored with the same ids on redo. */
  private filler(fill: readonly Placement[]): { add(): void; remove(): void; ids: number[] } {
    const ids: number[] = [];
    return {
      ids,
      add: () => {
        fill.forEach((p, i) => {
          if (ids[i] === undefined) ids[i] = this.layout.addPiece(p.type, p.pose, p.y, p.flipped ?? false);
          else this.layout.restorePiece(ids[i], p.type, p.pose, p.y, p.flipped ?? false);
        });
      },
      remove: () => {
        for (let i = ids.length - 1; i >= 0; i--) this.layout.removePiece(ids[i]);
      },
    };
  }

  /** Risers to put down with a piece: added the first time, restored with the same ids on redo. */
  private supports(risers: readonly RiserAt[]): { add(): void; remove(): void } {
    const ids: number[] = [];
    return {
      add: () => {
        risers.forEach((r, i) => {
          if (ids[i] === undefined) ids[i] = this.layout.addPiece("riser", r.pose, r.y);
          else this.layout.restorePiece(ids[i], "riser", r.pose, r.y, false);
        });
      },
      remove: () => {
        for (const id of ids) this.layout.removePiece(id);
      },
    };
  }

  private record(id: number): PieceRecord | null {
    const p = this.layout.getPiece(id);
    if (!p) return null;
    return { id, type: p.type, pose: { ...p.pose }, y: p.y, flipped: p.flipped };
  }

  /** Put a piece taken up back as it was (its switch state and pin too: `Layout.restorePiece`). */
  private restore(r: PieceRecord): void {
    this.layout.restorePiece(r.id, r.type, r.pose, r.y, r.flipped);
  }

  /**
   * The lifts that mustn't be taken up or moved now (`Sim.heldLifts`: carrying a train, going, or with a train on
   * one), as they stand; null if none (at once, on a layout without a lift).
   */
  private held(): PieceRecord[] | null {
    const ids = this.sim.heldLifts();
    return ids.length === 0 ? null : ids.map((id) => this.record(id)!);
  }

  /** The first of `held` that `c` took up, moved, turned or flipped (it's done), or −1. */
  private disturbed(held: readonly PieceRecord[], c: Command): number {
    for (const r of held) {
      const p = this.layout.getPiece(r.id);
      const moved = !p || this.layout.isLifted(r.id) || p.y !== r.y || p.flipped !== r.flipped || p.pose.x !== r.pose.x || p.pose.z !== r.pose.z || p.pose.heading !== r.pose.heading;
      if (moved || c.moves?.includes(r.id)) return r.id;
    }
    return -1;
  }
}
