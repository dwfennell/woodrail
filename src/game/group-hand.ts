import type { Vector3 } from "three";
import { pieceCentre, TRAIN_ON_TRACK, type Editor } from "../editor/editor";
import { checkSupport, hillsOf } from "../landscape";
import { shrinkAway } from "../render/flourishes";
import { ghostMesh, type OutlineTone } from "../render/track-view";
import { connectorRef, getPieceDef, normalizeAngle, pieceOfRef, RISER_HEIGHT, type PieceTypeId, type Pose, type WorldConnector } from "../track";
import type { Hud } from "../ui/hud";
import type { Game } from "./game";
import { GROUP_SNAP_ANGLE, GROUP_SNAP_REACH, type Mode, type PlaceBlock } from "./interaction-types";
import { say } from "../i18n";

export type DragGroupMode = Extract<Mode, { kind: "drag-group" }>;

export interface GroupHost {
  readonly game: Game;
  readonly hud: Hud;
  readonly editor: () => Editor;
  readonly setMode: (m: Mode) => void;
  readonly selectedPiece: () => number;
  readonly armNone: () => void;
  readonly clearSelection: () => void;
  readonly fixedLabel: (id: number) => string | null;
  readonly blockedBy: (type: PieceTypeId, flipped: boolean, pose: Pose, y: number, ignore: number) => PlaceBlock | null;
  readonly yardBlock: (type: PieceTypeId, pose: Pose, y: number, ignore: number) => PlaceBlock | null;
  readonly inYard: (type: PieceTypeId, flipped: boolean, pose: Pose, y: number, ignore: number) => PlaceBlock | null;
  readonly blockMessage: (reason: PlaceBlock) => string | null;
  readonly trainOn: (ids: readonly number[]) => boolean;
  readonly liftHeld: (id: number) => boolean;
  readonly planeAt: (x: number, y: number, height: number) => Vector3 | null;
  readonly onPickup: () => void;
  readonly onPlaced: (snapped: boolean) => void;
  readonly onRefused: () => void;
  readonly onTurned: () => void;
}

/**
 * Picking several pieces together ("Select more" / Shift+click): adding/removing pieces from the
 * selection, selecting joined track, rigidly dragging/snapping, turning, and removing the group
 * together with its carrying risers as one undo step.
 */
export class GroupHand {
  private pickingNow = false;
  readonly picked = new Set<number>();
  private readonly nearEnds: number[] = [];
  private readonly otherEnd: WorldConnector = { x: 0, z: 0, heading: 0, y: 0, kind: "socket" };

  constructor(private readonly host: GroupHost) {}

  get picking(): boolean {
    return this.pickingNow;
  }

  set picking(on: boolean) {
    this.pickingNow = on;
    this.host.hud.setMapTaps("picking", on);
  }

  /** Piece card "Select more": the selected piece is the first picked, and taps on track pick more. */
  selectMore(): void {
    this.host.armNone();
    const first = this.host.selectedPiece();
    this.host.clearSelection();
    this.picking = true;
    this.pickFirst(first);
    this.showPicked();
  }

  /**
   * The piece selected when picking starts becomes the first picked, unless a train is on it (said so: a group with
   * it couldn't be moved, turned or taken up).
   */
  private pickFirst(id: number): void {
    if (id === -1) return;
    if (this.host.game.sim.pieceOccupied(id)) this.host.hud.toast(say(TRAIN_ON_TRACK));
    else this.picked.add(id);
  }

  /** Group card "Done": let the picked pieces go. */
  doneSelecting(): void {
    this.host.clearSelection();
    this.host.hud.hideCards();
  }

  /** Can this piece be picked to move with others? Not stations and depots, nor track a train stands on. */
  private pickable(id: number): boolean {
    return this.host.game.layout.getPiece(id) !== undefined && this.host.fixedLabel(id) === null && !this.host.game.sim.pieceOccupied(id);
  }

  /** Tap while picking (or Shift+click): pick a piece, or put it back. */
  togglePick(id: number): void {
    if (!this.picking) {
      const first = this.host.selectedPiece();
      this.host.clearSelection();
      this.picking = true;
      this.pickFirst(first);
      // (Shift+click on the piece selected, a train on it: said once.)
      if (first === id && !this.picked.has(id)) {
        this.showPicked();
        return;
      }
    }
    if (this.picked.has(id)) this.picked.delete(id);
    else if (this.host.game.sim.pieceOccupied(id)) this.host.hud.toast(say(TRAIN_ON_TRACK));
    else if (this.pickable(id)) this.picked.add(id);
    this.showPicked();
  }

  /** Group card "Joined track": pick all the track joined to the picked pieces (up to stations, depots and trains). */
  selectJoined(): void {
    for (const id of this.joinedTrack()) this.picked.add(id);
    this.showPicked();
  }

  /** The pickable track joined (through any number of joints) to the picked pieces, not yet picked. */
  private joinedTrack(limit = Infinity): number[] {
    const layout = this.host.game.layout;
    const seen = new Set(this.picked);
    const queue = [...this.picked];
    const found: number[] = [];
    while (queue.length > 0 && found.length < limit) {
      const id = queue.pop()!;
      const p = layout.getPiece(id);
      if (!p) continue;
      const count = getPieceDef(p.type, p.flipped).connectors.length;
      for (let i = 0; i < count; i++) {
        const other = layout.joinedConnector(connectorRef(id, i));
        if (other === -1) continue;
        const next = pieceOfRef(other);
        if (seen.has(next)) continue;
        seen.add(next);
        if (!this.pickable(next)) continue;
        found.push(next);
        queue.push(next);
      }
    }
    return found;
  }

  showPicked(tone: OutlineTone = "select"): void {
    this.host.game.trackView.setHighlights(this.picked, tone);
    this.host.hud.showGroupCard(this.picked.size, this.joinedTrack(1).length > 0);
    this.host.game.invalidate();
  }

  /**
   * The picked pieces and the risers that hold only them up (a raised run takes its stands along; a riser under a
   * joint to track left behind stays with that track).
   */
  pickedWithRisers(): number[] {
    return this.withRisers(this.picked);
  }

  /** These pieces and the risers that hold only them up (see `pickedWithRisers`). */
  withRisers(pieces: Iterable<number>): number[] {
    const layout = this.host.game.layout;
    const ids = [...pieces].filter((id) => layout.getPiece(id));
    const members = new Set(ids);
    const ends: { x: number; z: number; y: number; mine: boolean }[] = [];
    const w: WorldConnector = { x: 0, z: 0, heading: 0, y: 0, kind: "socket" };
    for (const id of layout.pieceIds()) {
      const p = layout.getPiece(id)!;
      if (p.type === "riser") continue;
      const count = getPieceDef(p.type, p.flipped).connectors.length;
      for (let i = 0; i < count; i++) {
        layout.worldConnector(connectorRef(id, i), w);
        ends.push({ x: w.x, z: w.z, y: w.y, mine: members.has(id) });
      }
    }
    for (const id of layout.pieceIds()) {
      const r = layout.getPiece(id)!;
      if (r.type !== "riser" || members.has(id)) continue;
      const over = ends.filter((e) => Math.hypot(e.x - r.pose.x, e.z - r.pose.z) < 6 && e.y > r.y);
      if (over.length > 0 && over.every((e) => e.mine)) ids.push(id);
    }
    return ids;
  }

  /** Why the group can't stand where it now is in the layout (each piece, and what holds it up), or null. */
  private groupBlocked(ids: readonly number[], members: ReadonlySet<number>): PlaceBlock | null {
    const g = this.host.game;
    const hills = hillsOf(g.landscape.grid);
    for (const id of ids) {
      const p = g.layout.getPiece(id)!;
      const why = this.host.blockedBy(p.type, p.flipped, p.pose, p.y, id) ?? this.host.yardBlock(p.type, p.pose, p.y, id) ?? this.host.inYard(p.type, p.flipped, p.pose, p.y, id);
      if (why) return why;
      if (p.type === "riser") {
        // A stand rests on the ground, or on another stand that came along.
        const onGround = Math.abs(hills.groundAt(p.pose.x, p.pose.z) - p.y) <= 1;
        const onStand = ids.some((o) => {
          const q = g.layout.getPiece(o)!;
          return members.has(o) && q.type === "riser" && Math.hypot(q.pose.x - p.pose.x, q.pose.z - p.pose.z) < 2 && Math.abs(q.y + RISER_HEIGHT - p.y) <= 1;
        });
        if (!onGround && !onStand) return "unsupported";
        continue;
      }
      const s = checkSupport(g.landscape, g.layout, p.type, p.flipped, p.pose, p.y, id);
      if (s.kind === "unsupported" || s.risers.length > 0) return "unsupported";
    }
    return null;
  }

  /** The group's poses turned an eighth about its middle. */
  private turnedPoses(ids: readonly number[]): Map<number, Pose> {
    const layout = this.host.game.layout;
    let cx = 0;
    let cz = 0;
    for (const id of this.picked) {
      const c = pieceCentre(layout, id);
      cx += c.x / this.picked.size;
      cz += c.z / this.picked.size;
    }
    const a = Math.PI / 4;
    const ca = Math.cos(a);
    const sa = Math.sin(a);
    const out = new Map<number, Pose>();
    for (const id of ids) {
      const p = layout.getPiece(id)!.pose;
      const x = p.x - cx;
      const z = p.z - cz;
      out.set(id, { x: cx + x * ca - z * sa, z: cz + x * sa + z * ca, heading: p.heading + a });
    }
    return out;
  }

  /** Turn the picked pieces together, an eighth about their middle (one undo step). */
  turnPicked(): void {
    const g = this.host.game;
    if (this.picked.size === 0) return;
    const ids = this.pickedWithRisers();
    if (this.host.trainOn(ids)) return;
    const members = new Set(ids);
    const before = new Map(ids.map((id) => [id, { ...g.layout.getPiece(id)!.pose }]));
    const after = this.turnedPoses(ids);
    // Try it in place, then put it back for the editor to do as one step.
    const parted = g.layout.partFrom(members);
    g.layout.nudgePieces(after);
    const blocked = this.groupBlocked(ids, members);
    g.layout.nudgePieces(before);
    for (const ref of parted) g.layout.seatFree(ref);
    if (blocked) {
      this.host.hud.refuse(this.host.blockMessage(blocked) ?? "");
      this.host.onRefused();
      return;
    }
    this.host.editor().moveGroup(before, after);
    g.trackView.sync();
    this.showPicked();
    this.host.onTurned();
  }

  /** Take up all the picked pieces (and the stands under them), as one undo step. */
  deletePicked(): void {
    const g = this.host.game;
    const ids = this.pickedWithRisers();
    if (ids.length === 0 || ids.some((id) => this.host.liftHeld(id)) || this.host.trainOn(ids)) return;
    const pieces = ids.map((id) => g.layout.getPiece(id)!);
    this.host.clearSelection();
    this.host.hud.hideCards();
    if (!this.host.editor().removeGroup(ids)) return;
    // Stand-ins lift and shrink away where the pieces were (a few, for a big group).
    for (const p of pieces.slice(0, 24)) {
      const mesh = ghostMesh(p.type, p.flipped, [g.mats.track, g.mats.trackCut, g.mats.bridgePaint, g.mats.viaductStone], g.bridgeLevelsOf(p), g.archFloorsOf(p));
      mesh.position.set(p.pose.x, p.y, p.pose.z);
      mesh.rotation.y = -p.pose.heading;
      g.scene.add(mesh);
      g.flourishes.add(shrinkAway(mesh, () => g.scene.remove(mesh)));
    }
  }

  /** A picked piece taken hold of: all the picked pieces come along, parted from the track around them. */
  beginGroupMove(pieceId: number, pointerId: number, x: number, y: number): void {
    const g = this.host.game;
    const held = g.layout.getPiece(pieceId);
    const grab = held && this.host.planeAt(x, y, held.y);
    if (!held || !grab) return;
    const ids = this.pickedWithRisers();
    const members = new Set(ids);
    const before = new Map(ids.map((id) => [id, { ...g.layout.getPiece(id)!.pose }]));
    const parted = g.layout.partFrom(members);
    g.sim.trackChanged();
    // Parted from the track around it: the pegs at those joints go back to their own ends (and the ends show free).
    g.trackView.jointsChanged();
    const ends: WorldConnector[] = [];
    for (const id of ids) {
      const p = g.layout.getPiece(id)!;
      const count = getPieceDef(p.type, p.flipped).connectors.length;
      for (let i = 0; i < count; i++) {
        const ref = connectorRef(id, i);
        if (g.layout.joinedConnector(ref) === -1) ends.push({ ...g.layout.worldConnector(ref, { x: 0, z: 0, heading: 0, y: 0, kind: "socket" }) });
      }
    }
    this.host.setMode({ kind: "drag-group", pointerId, grab, ids, members, before, parted, ends, dx: 0, dz: 0, snapped: false, blocked: null, key: "" });
    this.host.onPickup();
  }

  updateGroup(m: DragGroupMode, x: number, y: number): void {
    const g = this.host.game;
    const at = this.host.planeAt(x, y, m.grab.y);
    if (!at) return;
    let dx = at.x - m.grab.x;
    let dz = at.z - m.grab.z;
    // A free end of the group near a free end of other track (the other kind, facing it, level with it): click on.
    let best = GROUP_SNAP_REACH;
    let sx = 0;
    let sz = 0;
    for (const e of m.ends) {
      const ex = e.x + dx;
      const ez = e.z + dz;
      const n = g.layout.queryFreeConnectors(ex, ez, GROUP_SNAP_REACH, this.nearEnds);
      for (let k = 0; k < n; k++) {
        const ref = this.nearEnds[k];
        if (m.members.has(pieceOfRef(ref))) continue;
        const o = g.layout.worldConnector(ref, this.otherEnd);
        if (o.kind === e.kind || Math.abs(o.y - e.y) > 2 || Math.abs(normalizeAngle(o.heading - e.heading - Math.PI)) > GROUP_SNAP_ANGLE) continue;
        const d = Math.hypot(o.x - ex, o.z - ez);
        if (d >= best) continue;
        best = d;
        sx = o.x - ex;
        sz = o.z - ez;
      }
    }
    m.snapped = best < GROUP_SNAP_REACH;
    dx += sx;
    dz += sz;
    const key = `${Math.round(dx * 4)},${Math.round(dz * 4)}`;
    if (key === m.key) return;
    m.key = key;
    m.dx = dx;
    m.dz = dz;
    const poses = new Map<number, Pose>();
    for (const [id, p] of m.before) poses.set(id, { x: p.x + dx, z: p.z + dz, heading: p.heading });
    g.layout.nudgePieces(poses, true);
    g.trackView.moveInstances(m.ids);
    g.kitView.moveInstances(g.layout, m.ids);
    const blocked = this.groupBlocked(m.ids, m.members);
    this.host.hud.setRefusal(blocked ? this.host.blockMessage(blocked) : null);
    m.blocked = blocked;
    g.trackView.setHighlights(this.picked, m.blocked ? "blocked" : m.snapped ? "snap" : "select");
    g.moveShadows();
    g.invalidate();
  }

  /** Back where the group was taken from, joined as it was. */
  putGroupBack(m: DragGroupMode): void {
    const g = this.host.game;
    g.layout.nudgePieces(m.before);
    for (const ref of m.parted) g.layout.seatFree(ref);
    g.trackView.moveInstances(m.ids);
    g.kitView.moveInstances(g.layout, m.ids);
    g.trackView.jointsChanged();
    g.trackView.setHighlights(this.picked);
    g.sim.trackChanged();
    g.moveShadows();
    g.invalidate();
  }

  dropGroup(m: DragGroupMode): void {
    const g = this.host.game;
    this.host.setMode({ kind: "idle" });
    g.director.setEdgePointer(null);
    const after = new Map(m.ids.map((id) => [id, { ...g.layout.getPiece(id)!.pose }]));
    // Put back as it was: the editor then moves it, as one undo step.
    this.putGroupBack(m);
    this.host.hud.setRefusal(null);
    if (Math.hypot(m.dx, m.dz) < 0.5) return;
    if (m.blocked) {
      this.host.hud.refuse(this.host.blockMessage(m.blocked) ?? "");
      this.host.onRefused();
      return;
    }
    this.host.editor().moveGroup(m.before, after);
    g.trackView.sync();
    this.showPicked();
    this.host.onPlaced(m.snapped);
  }
}
