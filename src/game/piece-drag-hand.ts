import type { Mesh, Vector3 } from "three";
import { type Editor, poseForCentre, type RiserAt } from "../editor/editor";
import { bridgeLevels, inTunnel, looseHeight, riserStackAt, tunnelsOn } from "../landscape";
import { dustPuff } from "../render/dust";
import { type PiecePose, settle, shrinkAway, wobbleBack } from "../render/flourishes";
import { setRim } from "../render/materials";
import { endBoardModel, ghostMesh, pieceGeometry, pieceMatrix } from "../render/track-view";
import { disposeObject } from "../render/train-models";
import {
  canStandOnArches,
  findLowCrossing,
  findSnap,
  findSnapAhead,
  findSnapAtPoint,
  findSpliceThatFits,
  fitAutoStraight,
  getPieceDef,
  isBridge,
  isPlainStraight,
  isTunnelMouth,
  keepTurning,
  kitOf,
  RISER_HEIGHT,
  SPLICE_POINTS,
  seatBy,
  TRACK_WIDTH,
  type Ignore,
  type PieceTypeId,
  type Pose,
  type SnapResult,
  type Splice,
} from "../track";
import type { Hud, TrayItem } from "../ui/hud";
import { isYardBlock } from "./depot-footprint";
import { dropOutcome, heldReason } from "./drop";
import type { Game } from "./game";
import { geometryMiddle, GUIDE_REACH, HOLD_LIFT, mirrors, PLACE_GRID, TOUCH_LIFT_PX, visualCentre, type Mode, type PlaceBlock } from "./interaction-types";
import type { TunnelPlan } from "./tunnel-dig";
import { DIG_TRAIN, type DigPlan } from "./underpass-dig";
import { DEPOT_NAMES, freeMapDepot, INDUSTRY_ROLE } from "./world";
import { mid, say, tr, trn } from "../i18n";

export type DragPieceMode = Extract<Mode, { kind: "drag-piece" }>;

export interface PieceDragHost {
  readonly game: Game;
  readonly hud: Hud;
  readonly editor: () => Editor;
  readonly changed: () => void;
  readonly setMode: (m: Mode) => void;
  readonly lastPointerWasTouch: () => boolean;
  readonly guideSpots: () => readonly { x: number; z: number }[];
  readonly preview: () => DragPieceMode | null;
  readonly flipPressed: () => boolean;
  readonly setFlipPressed: (v: boolean) => void;
  readonly flipSeat: () => { target: number; connector: number } | null;
  readonly setFlipSeat: (v: { target: number; connector: number } | null) => void;
  readonly guided: () => { type: PieceTypeId; heading: number } | null;
  readonly setGuided: (v: { type: PieceTypeId; heading: number } | null) => void;
  readonly isDrawing: () => boolean;
  readonly isCarried: () => boolean;
  readonly clearSelection: () => void;
  readonly clearYardMemo: () => void;
  readonly arm: (item: TrayItem | null) => void;
  readonly previewNextAt: (pieceId: number) => void;
  readonly noteLaid: (pieceId: number) => void;
  readonly trayHas: (item: TrayItem) => boolean;
  readonly trayCanCarry: (item: TrayItem) => boolean;
  readonly splices: (type: PieceTypeId) => boolean;
  readonly splicesIn: (type: PieceTypeId) => boolean;
  readonly inlineEnds: (pieceId: number) => DragPieceMode["leaves"];
  readonly movesAsPlaced: (pieceId: number) => boolean;
  readonly mapDepotOf: (pieceId: number) => number;
  readonly planeAt: (x: number, y: number, height: number) => Vector3 | null;
  readonly captureRadius: (x: number, y: number) => number;
  readonly ignoreFor: (m: DragPieceMode) => Ignore;
  readonly placement: (type: PieceTypeId, flipped: boolean, pose: Pose, y: number, ignore: Ignore) => { reason: PlaceBlock | null; risers: RiserAt[] };
  readonly blockedBy: (type: PieceTypeId, flipped: boolean, pose: Pose, y: number, ignore: Ignore) => PlaceBlock | null;
  readonly digPlan: (type: PieceTypeId, flipped: boolean, pose: Pose, y: number, ignore: Ignore) => DigPlan | null;
  readonly aheadPlan: (type: PieceTypeId, flipped: boolean, pose: Pose, y: number) => DigPlan | null;
  readonly borePlan: (type: PieceTypeId, flipped: boolean, pose: Pose, y: number) => TunnelPlan | null;
  readonly turnedSeat: (type: PieceTypeId, flipped: boolean, snap: Extract<SnapResult, { kind: "snapped" }>, pieceId: number) => Extract<SnapResult, { kind: "snapped" }> | null;
  readonly flipHint: (reason: PlaceBlock) => string | null;
  readonly depotFlipHint: (type: PieceTypeId, flipped: boolean, pose: Pose, y: number, ignore: Ignore, reason: PlaceBlock) => string | null;
  readonly fitHint: (type: PieceTypeId, flipped: boolean, snap: Extract<SnapResult, { kind: "snapped" }>, pieceId: number) => string | null;
  readonly turnHint: (type: PieceTypeId, flipped: boolean, pose: Pose, y: number, pieceId: number) => string | null;
  readonly blockMessage: (reason: PlaceBlock) => string;
  readonly shrinkStandIn: (pieceId: number) => void;
  readonly fillFor: (m: DragPieceMode, pose: Pose, y: number) => { type: PieceTypeId; pose: Pose; y: number }[];
  readonly onPickup: () => void;
  readonly onPlaced: (snapped: boolean) => void;
  readonly onRefused: () => void;
  readonly onTrayPieceDropped: (placed: boolean) => void;
}

/**
 * Single-piece drag, snap, splice, preview-tree, and drop/settle handling for Interaction.
 */
export class PieceDragHand {
  /** What the trees last made way for while a piece was held ("" for nothing). */
  treeKey = "";

  constructor(private readonly host: PieceDragHost) {}

  beginPieceMove(pieceId: number, pointerId: number, ground: Vector3): void {
    const g = this.host.game;
    const layout = g.layout;
    const p = layout.getPiece(pieceId);
    if (!p) return;
    this.host.clearSelection();
    this.host.hud.hideCards();
    const from = { pose: { ...p.pose }, y: p.y };
    const leaves = this.host.splices(p.type) ? this.host.inlineEnds(pieceId) : null;
    // The starter map's lumber yard or sawmill, picked up the first time: it gives up its squares on the map, and is
    // put down by a placed industry's rules from now on (`freeMapDepot`).
    if (this.host.movesAsPlaced(pieceId)) freeMapDepot(g.landscape, this.host.mapDepotOf(pieceId));
    layout.liftPiece(pieceId);
    // An industry's yard goes up with it (drawn in the hand, not where it stood).
    if (INDUSTRY_ROLE[p.type]) g.depotView.syncSites(g.economy, layout);
    g.sim.trackChanged();
    this.host.changed();
    const ghost = this.heldMesh(p.type, p.flipped);
    const centre = poseForCentre(p.type, p.flipped, 0, 0, p.pose.heading);
    // offset from the grab point to the piece centre, so the piece doesn't jump under the finger
    const cx = p.pose.x - centre.x;
    const cz = p.pose.z - centre.z;
    this.host.setMode({
      kind: "drag-piece",
      pointerId,
      type: p.type,
      flipped: p.flipped,
      heldFlipped: p.flipped,
      heading: p.pose.heading,
      pieceId,
      from,
      leaves,
      offset: { x: cx - ground.x, z: cz - ground.z },
      ghost,
      snap: { kind: "none" },
      pose: { ...p.pose },
      looseY: p.y,
      covers: null,
      rest: null,
      blocked: null,
      risers: [],
      overTray: false,
      goal: { x: p.pose.x, y: p.y + HOLD_LIFT, z: p.pose.z, heading: p.pose.heading },
      // Starts exactly where the piece lay, then lifts.
      shown: { x: p.pose.x, y: p.y, z: p.pose.z, heading: p.pose.heading, scale: 1, tiltX: 0, tiltZ: 0 },
      fresh: false,
    });
    this.host.onPickup();
  }

  /** A held auto straight that leaves a gap: an end board on its far end (the end that stays open), else none. */
  private markGap(m: DragPieceMode): void {
    let board = m.ghost.getObjectByName("gap-board");
    if (!m.gap || m.snap.kind !== "snapped") {
      if (board) {
        m.ghost.remove(board);
        disposeObject(board);
      }
      return;
    }
    if (!board) {
      board = endBoardModel(this.host.game.mats);
      // Bigger than a placed end's, to be seen past the finger.
      board.scale.setScalar(1.6);
      board.name = "gap-board";
      board.matrixAutoUpdate = false;
      m.ghost.add(board);
    }
    const c = getPieceDef(m.type, m.flipped).connectors[m.snap.connector === 0 ? 1 : 0];
    board.matrix.copy(pieceMatrix(c.pose.x, c.y, c.pose.z, c.pose.heading)).scale(board.scale);
  }

  /**
   * The held piece's shaders compiled ahead of the first drag from the tray (a plain mesh in the held paint: a program
   * the instanced track doesn't have), so that first drag doesn't stall on it. Once, after the map's first frames.
   */
  warmHeld(): Promise<void> {
    const mats = this.host.game.mats;
    setRim(mats.held, "#ffffff", 0);
    const mesh = ghostMesh("straight-216", false, [mats.held, mats.trackCut, mats.held]);
    mesh.castShadow = true;
    return this.host.game.warmShaders([mesh]);
  }

  /** A held piece: the real wooden piece (not a see-through ghost), with a rim glow for snap / blocked. */
  heldMesh(type: PieceTypeId, flipped: boolean): Mesh {
    const g = this.host.game;
    const mats = g.mats;
    // While track is held, the track in tunnels shows through the ground (to join on to).
    g.trackView.showTunnels(true);
    setRim(mats.held, "#ffffff", 0);
    const mesh = ghostMesh(type, flipped, [mats.held, mats.trackCut, mats.held]);
    mesh.castShadow = true;
    mesh.renderOrder = 0;
    mesh.matrixAutoUpdate = false;
    // An industry comes with its yard and buildings; a kit with its model.
    const role = INDUSTRY_ROLE[type];
    if (role) mesh.add(g.depotView.model(role));
    else if (kitOf(type)) mesh.add(g.kitView.model(type));
    g.scene.add(mesh);
    return mesh;
  }

  /** A held piece made mirrored (or not), its ghost made anew to match. */
  mirrorHeld(m: DragPieceMode, flipped: boolean): void {
    if (m.heldFlipped === flipped && m.flipped === flipped) return;
    m.heldFlipped = flipped;
    m.flipped = flipped;
    const visible = m.ghost.visible;
    this.dropHeld(m.ghost);
    m.ghost = this.heldMesh(m.type, flipped);
    m.ghost.visible = visible;
  }

  /** Put a held piece's stand-in away (and its buildings, which are its own). */
  dropHeld(mesh: Mesh): void {
    const g = this.host.game;
    g.trackView.showTunnels(false);
    if (!g.mats.held.depthTest) {
      g.mats.held.depthTest = true;
      g.mats.held.needsUpdate = true;
    }
    g.scene.remove(mesh);
    for (const child of [...mesh.children]) {
      mesh.remove(child);
      disposeObject(child);
    }
  }

  updatePieceDrag(m: DragPieceMode, x: number, y: number, ground: Vector3 | null, keepingTurn: SnapResult | null = null): void {
    const g = this.host.game;
    m.ghost.visible = !m.overTray && !!ground;
    if (!ground) return;
    // On touch the piece floats a little above the finger so it isn't hidden: not with the finger on a guide's marker.
    const onGuide = this.host.guideSpots().some((s) => Math.hypot(s.x - ground.x, s.z - ground.z) <= GUIDE_REACH);
    const touch = this.host.lastPointerWasTouch();
    const sy = touch && !onGuide ? y - TOUCH_LIFT_PX : y;
    // Where the piece would be held at a given height: under the finger as seen at that height (a raised end shows
    // well in front of the ground under it).
    // The auto straight is held, and seeks a seat, as the long straight it starts as.
    const holdType: PieceTypeId = m.auto ? "straight-216" : m.type;
    // On touch the piece's centre is held at the lifted point, as drawn (it hovers HOLD_LIFT over its seat): not where
    // it was grabbed, which put it a varying distance from the finger. A mouse keeps the grab point.
    // (The shape as last drawn: a bridge's arches, down to the ground, are part of how it looks.)
    const shape = m.auto ? pieceGeometry(holdType, m.heldFlipped) : m.ghost.geometry;
    const heldAt = (height: number): Pose | null => {
      const p = this.host.planeAt(x, sy, height + (touch ? HOLD_LIFT + geometryMiddle(shape).y : 0));
      if (!p) return null;
      const pose = poseForCentre(holdType, m.heldFlipped, p.x + (touch ? 0 : m.offset.x), p.z + (touch ? 0 : m.offset.z), m.heading);
      if (!touch) return pose;
      // By the piece as it looks (its middle, not the middle of its ends: a buffer's or a switch's are well apart).
      const v = visualCentre(holdType, m.heldFlipped, pose, shape);
      pose.x += p.x - v.x;
      pose.z += p.z - v.z;
      return pose;
    };
    // Loose, a piece's first end lands on a quarter-square grid, so square-laid track lines up with the squares and
    // with other track.
    const loose = (pose: Pose): Pose => {
      pose.x = Math.round(pose.x / PLACE_GRID) * PLACE_GRID;
      pose.z = Math.round(pose.z / PLACE_GRID) * PLACE_GRID;
      return pose;
    };
    m.pose = loose(heldAt(0) ?? poseForCentre(holdType, m.heldFlipped, ground.x + (touch ? 0 : m.offset.x), ground.z + (touch ? 0 : m.offset.z), m.heading));
    m.looseY = looseHeight(g.landscape, g.layout, holdType, m.heldFlipped, m.pose, m.pieceId);
    // Resting up off the ground (on a hill, a riser, as a bridge), it's held where the finger points at that height.
    if (m.looseY > 0) {
      const up = heldAt(m.looseY);
      if (up) m.pose = loose(up);
    }
    // A bridge held over track stands high enough for trains to pass under it: one level up where an underpass can be
    // dug under it (`planUnderpass`), else two levels over that track.
    const clears = () => findLowCrossing(g.layout, holdType, m.heldFlipped, m.pose, m.looseY, m.pieceId) === -1 || this.host.digPlan(holdType, m.heldFlipped, m.pose, m.looseY, m.pieceId)?.kind === "dig";
    for (let k = 0; k < 4 && isBridge(holdType) && !clears(); k++) {
      m.looseY += RISER_HEIGHT;
      const up = heldAt(m.looseY);
      if (up) m.pose = loose(up);
    }
    // A riser over another riser stacks squarely on top of it.
    const stack = getPieceDef(m.type, m.heldFlipped).connectors.length === 0 ? riserStackAt(g.layout, m.pose.x, m.pose.z, m.pieceId) : null;
    if (stack) m.pose = { ...stack.pose };
    const capture = this.host.captureRadius(x, y);
    // Look for track ends on the floor, up to a few risers up, and on whatever the piece is over. Any end joins, peg or
    // hole: the piece keeps the turn and the hand it's held with (it never turns or mirrors itself to fit).
    // (Mirrored to keep turning: seated as worked out, below.)
    m.snap = keepingTurn ?? { kind: "none" };
    // A free end under the finger wins: the piece goes where it's pointed. Else the nearest end to the held piece's.
    let atFinger = false;
    for (const level of keepingTurn ? [] : new Set([0, RISER_HEIGHT, 2 * RISER_HEIGHT, 3 * RISER_HEIGHT, 4 * RISER_HEIGHT, m.looseY, m.looseY + RISER_HEIGHT])) {
      const held = heldAt(level) ?? m.pose;
      const finger = this.host.planeAt(x, sy, level);
      const f = finger ? findSnapAtPoint(g.layout, holdType, m.heldFlipped, held, level, finger, m.pieceId, Math.max(capture, m.tapReach ?? 0)) : null;
      let s = f?.kind === "snapped" ? f : findSnap(g.layout, holdType, m.heldFlipped, held, level, m.pieceId, capture);
      // Held loose, it's drawn on the quarter-square grid: up to 13 mm from where the finger holds it. Drawn with an
      // end on a free end, it joins there (the tight capture alone would miss a ghost that looks seated).
      if (s.kind !== "snapped") s = findSnap(g.layout, holdType, m.heldFlipped, loose({ ...held }), level, m.pieceId, capture);
      // A bridge only joins track it can stand at (raised track, another bridge): beside track on the ground it
      // keeps to its own height, a level up.
      if (s.kind === "snapped" && isBridge(holdType) && bridgeLevels(g.landscape, m.type, s.flipped, s.pose, s.y) === 0) continue;
      if (s.kind !== "snapped") continue;
      const fingered = s === f;
      if (atFinger && !fingered) continue;
      if (m.snap.kind !== "snapped" || (fingered && !atFinger) || s.distance < m.snap.distance) {
        m.snap = s;
        atFinger = fingered;
      }
    }
    // Nothing in reach of its ends or under the finger, but the finger is out in front of a free end, on its line
    // (aiming into a gap, the piece held at an angle): it goes on that end.
    if (m.snap.kind !== "snapped" && getPieceDef(holdType, m.heldFlipped).connectors.length > 0) {
      for (const level of new Set([0, RISER_HEIGHT, 2 * RISER_HEIGHT, 3 * RISER_HEIGHT, 4 * RISER_HEIGHT, m.looseY])) {
        // Where the held piece's middle is drawn (on touch it's held lifted, as `heldAt`): on a tilted view the
        // ground under the finger is well behind it, off the end's line.
        const finger = this.host.planeAt(x, sy, level + (touch ? HOLD_LIFT + geometryMiddle(shape).y : 0));
        const s = finger ? findSnapAhead(g.layout, holdType, m.heldFlipped, heldAt(level) ?? m.pose, level, finger, m.pieceId) : null;
        if (s?.kind !== "snapped") continue;
        if (isBridge(holdType) && bridgeLevels(g.landscape, m.type, s.flipped, s.pose, s.y) === 0) continue;
        m.snap = s;
        break;
      }
    }
    // A curve or curved ramp from the tray (held, carried, or waiting at the end of the last one put down) seated on
    // the end of a curve goes on turning that way: round, or a spiral, not an S-bend (QA; #8: seated by whichever end
    // turns it least, the next curve often came backwards). Not once Flip's been pressed for it: then it's as the
    // player holds it. (No more snaps: it's seated by the same end on the same end, and the second pass takes that.)
    if (m.pieceId === -1 && !keepingTurn && !m.auto) {
      const keep = keepTurning(g.layout, m.type, m.heldFlipped, m.heading, m.snap, this.host.flipPressed());
      if (keep?.kind === "snapped") {
        this.mirrorHeld(m, keep.flipped);
        this.updatePieceDrag(m, x, y, ground, keep);
        return;
      }
    }
    // Flipped while seated here: seated by the same of its ends, mirrored (not by its other end: the same shape).
    const pin = this.host.flipSeat();
    if (pin && m.pieceId === -1 && !keepingTurn && m.snap.kind === "snapped") {
      if (m.snap.target !== pin.target) this.host.setFlipSeat(null);
      else if (m.snap.connector !== pin.connector) m.snap = seatBy(g.layout, holdType, m.heldFlipped, m.snap, pin.connector) ?? m.snap;
    }
    if (m.auto) {
      const fit = m.snap.kind === "snapped" && m.snap.connector <= 1 ? fitAutoStraight(g.layout, m.snap.pose, m.snap.y, m.snap.connector as 0 | 1, [m.pieceId]) : null;
      // Shrink to meet a free end along its line, or bend (a join) to meet one a little to one side.
      if (fit && m.snap.kind === "snapped") m.snap = { ...m.snap, pose: fit.pose, flipped: fit.flipped };
      const type = fit?.type ?? "straight-216";
      if (type !== m.type) {
        m.type = type;
        m.ghost.geometry = pieceGeometry(type, m.flipped);
      }
      m.gap = fit?.gap ?? 0;
    }
    // A depot held over a straight of a line takes its place (or a run of straights its length), turned along it.
    m.covers = null;
    m.rest = null;
    let spliceWhy: PlaceBlock | null = null;
    // The placement check last made of a splice (reused below for the one taken, not worked out twice).
    let spliceFit = null as { pose: Pose; placed: { reason: PlaceBlock | null; risers: RiserAt[] } } | null;
    // (Points: spliced where that fits, else as before: seated on an open end, or loose. Never refused for not
    // being over a line.)
    const points = SPLICE_POINTS.has(m.type);
    if (this.host.splicesIn(m.type)) {
      // Its centre as held under the finger, seen at the height of each straight it may be over (a few heights).
      // On touch, where it's drawn (held by its middle, not where it was taken hold of: QA N1).
      const seen = new Map<number, { x: number; z: number } | null>();
      const o = poseForCentre(holdType, m.heldFlipped, 0, 0, m.heading);
      const centre = (h: number) => {
        let c = seen.get(h);
        if (c === undefined) {
          if (touch) {
            const q = heldAt(h);
            c = q && { x: q.x - o.x, z: q.z - o.z };
          } else {
            const p = this.host.planeAt(x, sy, h);
            c = p && { x: p.x + m.offset.x, z: p.z + m.offset.z };
          }
          seen.set(h, c);
        }
        return c;
      };
      const sim = g.sim;
      const free = (id: number) => !sim.pieceOccupied(id);
      const reach = Math.max(capture, TRACK_WIDTH);
      // (Its whole track is looked along: held across a line with its middle off it, it still meets it.)
      // Held at a joint, where the straight it would take won't do (too few trees by it, no room for its yard), it
      // takes the one on the other side of the joint if it can go there (QA: a Harvester at a joint was refused).
      const fits = (f: Extract<Splice, { kind: "splice" }>) => {
        const ignore = new Set([m.pieceId, ...f.covers]);
        const placed = this.host.placement(m.type, m.heldFlipped, f.pose, f.y, ignore);
        spliceFit = { pose: f.pose, placed };
        return placed.reason === null;
      };
      // (At the joint: the finger on it, within a finger's width. On touch the piece is drawn above the finger.)
      const finger = (h: number) => this.host.planeAt(x, y, h);
      const s = findSpliceThatFits(g.layout, m.type, m.heldFlipped, centre, m.heading, reach, free, fits, finger, capture);
      if (s.kind === "splice" && (!points || (spliceFit?.pose === s.pose ? spliceFit.placed.reason === null : fits(s)))) {
        m.snap = { kind: "snapped", pose: s.pose, y: s.y, connector: 0, target: -1, distance: 0, flipped: m.heldFlipped };
        m.covers = s.covers;
        m.rest = s.rest ? s.rest.map((f) => ({ type: f.type, pose: f.pose, y: f.y })) : null;
      } else if (points) spliceFit = null;
      else if (s.kind !== "none") spliceWhy = s.kind === "busy" ? "splice-busy" : "splice-fit";
      else spliceWhy = "splice-onto";
    }
    const fitFlipped = m.snap.kind === "snapped" ? m.snap.flipped : m.heldFlipped;
    if (fitFlipped !== m.flipped) {
      // Show it mirrored (or back as held) while it fits that way.
      m.flipped = fitFlipped;
      const visible = m.ghost.visible;
      this.dropHeld(m.ghost);
      m.ghost = this.heldMesh(m.type, m.flipped);
      m.ghost.visible = visible;
    }
    let pose = m.snap.kind === "snapped" ? m.snap.pose : m.pose;
    let py = m.snap.kind === "snapped" ? m.snap.y : m.looseY;
    let placed = spliceFit?.pose === pose && m.flipped === m.heldFlipped ? spliceFit.placed : this.host.placement(m.type, m.flipped, pose, py, this.host.ignoreFor(m));
    // Seated on an end where it can't go, but seated by another of its ends there it can (a curve bending the other
    // way, clear of a house): it goes that way. (Never mirrored: that's the player's Flip.) Turn still turns it.
    // (Not a depot spliced into a straight: that snap has no end of its own.)
    // Not once Flip's been pressed for a piece whose other end is its mirror (a curve): seated by that end, it would
    // lie just as it did before the Flip. It stays as flipped, refused, and says why (`flipHint`).
    const flippedByHand = this.host.flipPressed() && m.pieceId === -1 && mirrors(m.type);
    if (placed.reason && m.snap.kind === "snapped" && m.snap.target >= 0 && !m.auto && !flippedByHand) {
      const turned = this.host.turnedSeat(m.type, m.flipped, m.snap, m.pieceId);
      if (turned) {
        m.snap = turned;
        pose = turned.pose;
        py = turned.y;
        placed = this.host.placement(m.type, m.flipped, pose, py, this.host.ignoreFor(m));
      }
    }
    // On other track but not where it can take a straight's place: say what would work. Over a straight a train
    // stands on, that's what to say, whatever else is in the way where it's held (a house it's slanting across).
    const reason = heldReason(placed.reason, spliceWhy);
    const risers = placed.risers;
    // (A preview under the mouse just shows red: the reason comes if it's clicked.)
    // While it's held where it can't go, the reason stays up (and goes once it can, or it's over the tray).
    // (Over a line, a depot's own message says what works: not the turn-to-fit hints.)
    m.hint =
      !reason || reason === spliceWhy
        ? null
        : flippedByHand && m.snap.kind === "snapped"
          ? this.host.flipHint(reason)
          : isYardBlock(reason) || (m.covers && this.host.splices(m.type))
            ? // A depot taking straights' place, refused for anything (its yard, its trees, the river): Flip, if it'd
              // fit turned right round (QA: a Harvester short of trees said nothing of Flip, though it fit flipped).
              this.host.depotFlipHint(m.type, m.flipped, pose, py, this.host.ignoreFor(m), reason)
            : m.snap.kind === "snapped"
              ? m.covers
                ? null // (taking straights' place: there's no end it's seated on to turn about)
                : this.host.fitHint(m.type, m.flipped, m.snap, m.pieceId)
              : this.host.turnHint(holdType, m.heldFlipped, m.pose, m.looseY, m.pieceId);
    if (m !== this.host.preview()) this.host.hud.setRefusal(reason && !m.overTray ? (m.hint || this.host.blockMessage(reason)) : null);
    m.blocked = reason;
    m.risers = risers;
    // Trees hop out of the way of where the piece would go (and back when it moves on); a ramp shows its cutting.
    const treeKey = reason || m.overTray ? "" : `${m.type}|${m.flipped}|${Math.round(pose.x)}|${Math.round(pose.z)}|${pose.heading.toFixed(3)}|${py}`;
    if (treeKey !== this.treeKey) {
      this.treeKey = treeKey;
      g.previewTrees(treeKey ? { type: m.type, flipped: m.flipped, pose, y: py } : null);
    }
    if (canStandOnArches(m.type)) {
      // A bridge's arches reach down to the ground under it (one level while it can't stand here); a ramp has
      // arches only while it's up off the ground.
      const arches = bridgeLevels(g.landscape, m.type, m.flipped, pose, py);
      const levels = isBridge(m.type) ? Math.max(1, arches) : arches;
      const geometry = pieceGeometry(m.type, m.flipped, levels);
      if (m.ghost.geometry !== geometry) m.ghost.geometry = geometry;
    }
    const held = g.mats.held;
    if (reason) setRim(held, "#ff4a3a", 1.2);
    // Joined at one end, but leaving a gap to an end ahead (another one closes it): amber, not "joined".
    else if (m.snap.kind === "snapped" && m.gap) setRim(held, "#ff9d00", 1.8);
    else if (m.snap.kind === "snapped") setRim(held, "#7ddc58", 0.9);
    else setRim(held, "#fff2d8", 0.12);
    this.markGap(m);
    // Held under the ground (in a tunnel, or a mouth going down): seen through it.
    const under = tunnelsOn() && (py < -0.5 || isTunnelMouth(m.type) || inTunnel(g.landscape, pose.x, pose.z, py));
    if (held.depthTest === under) {
      held.depthTest = !under;
      held.needsUpdate = true;
    }
    m.goal.x = pose.x;
    m.goal.y = py + HOLD_LIFT;
    m.goal.z = pose.z;
    m.goal.heading = pose.heading;
    if (m.fresh && m.ghost.visible) {
      Object.assign(m.shown, m.goal);
      m.fresh = false;
    }
  }

  dropPiece(m: DragPieceMode): void {
    // Trees stay aside for a piece now placed (the layout change settles them), and go back where nothing was.
    this.treeKey = "";
    this.host.game.previewTrees(null, false);
    this.putDown(m);
    this.host.game.previewTrees(null);
  }

  private putDown(m: DragPieceMode): void {
    const g = this.host.game;
    const hud = this.host.hud;
    g.director.setEdgePointer(null);
    this.host.setMode({ kind: "idle" });
    const ed = this.host.editor();
    const pose = m.snap.kind === "snapped" ? m.snap.pose : m.pose;
    const y = m.snap.kind === "snapped" ? m.snap.y : m.looseY;
    const { reason: final, risers } = this.host.placement(m.type, m.flipped, pose, y, this.host.ignoreFor(m));
    this.host.clearYardMemo();
    // The reason it couldn't go (if it can't) stays up long enough to read; else the held one goes.
    hud.setRefusal(null);
    if (final && !m.overTray) hud.refuse(m.hint || this.host.blockMessage(final === "piece" ? (m.blocked ?? final) : final));
    const mesh = m.ghost;
    const shown: PiecePose = { x: m.shown.x, y: m.shown.y, z: m.shown.z, heading: m.shown.heading };
    const industry = !!INDUSTRY_ROLE[m.type];
    const discard = () => {
      this.dropHeld(mesh);
      // The yard shows where it stands again once the one in the hand has gone.
      if (industry) g.depotView.syncSites(g.economy, g.layout);
    };
    const isNew = m.pieceId === -1;
    // The stand-in stops sharing the held-piece material (the next piece picked up re-tints that): plain wood when
    // it's going down, see-through red when it's refused.
    const refused = final !== null || m.overTray;
    mesh.material = refused ? [g.mats.trackGhostBlocked, g.mats.trackGhostBlocked, g.mats.trackGhostBlocked, g.mats.trackGhostBlocked] : [g.mats.track, g.mats.trackCut, g.mats.bridgePaint, g.mats.viaductStone];
    let outcome = dropOutcome({ blocked: final !== null, overTray: m.overTray, isNew });
    // (The map's own lumber yard or sawmill, moved, doesn't go in the box: it floats back to where it was.)
    if (outcome === "delete" && this.host.mapDepotOf(m.pieceId) !== -1) {
      hud.toast(tr("The {place} came with the map: it can't go in the box", { place: mid(say(DEPOT_NAMES[m.type === "depot-forest" ? "forest" : "sawmill"])) }));
      outcome = "return";
    }
    switch (outcome) {
      case "place": {
        const snapped = m.snap.kind === "snapped";
        const covers = m.covers;
        // A depot dropped onto a line: the straights it takes the place of lift and shrink away (back in the box).
        if (covers) for (const c of covers) this.host.shrinkStandIn(c);
        // A depot moved off a line: straights close the gap it leaves (in the same undo step).
        const fill = [...this.host.fillFor(m, pose, y), ...(m.rest ?? [])];
        // A bridge one level up over a line: the straights under it make way for an underpass, in the same undo step.
        const dug = !covers && isBridge(m.type) ? this.host.digPlan(m.type, m.flipped, pose, y, this.host.ignoreFor(m)) : null;
        const lay = () =>
          covers
            ? ed.replace(covers, m.type, pose, y, m.flipped, isNew ? undefined : { id: m.pieceId, from: m.from! }, fill)
            : isNew
              ? ed.place(m.type, pose, y, m.flipped, risers)
              : (ed.move(m.pieceId, pose, y, m.from!, risers, m.flipped, fill), m.pieceId);
        let id = -1;
        // A new straight under a bridge one level up: straights on to an underpass under it go down in its place.
        const ahead = !covers && isNew && isPlainStraight(m.type) ? this.host.aheadPlan(m.type, m.flipped, pose, y) : null;
        // A new straight run into a hill's side: a tunnel under the hill in its place (`planBore`).
        const bore = !covers && isNew && isPlainStraight(m.type) && tunnelsOn() && this.host.blockedBy(m.type, m.flipped, pose, y, -1) === "hill" ? this.host.borePlan(m.type, m.flipped, pose, y) : null;
        if (bore?.kind === "bore") {
          const ids = bore.covers.length > 0 ? ed.replaceRun(bore.covers, bore.pieces) : ed.placeRun(bore.pieces);
          id = ids[0];
          hud.toast(tr("Dug a tunnel under the hill"));
        } else if (ahead?.kind === "dig") {
          const ids = ed.placeRun(ahead.pieces);
          id = ids[0];
          hud.toast(tr("Dug an underpass under the bridge"));
        } else if (dug?.kind === "dig") {
          ed.group(() => {
            const ids = ed.replaceRun(dug.covers, dug.pieces);
            // (Refused, a train on those straights: the bridge doesn't go down over them either.)
            if (ids.length > 0 && g.layout.getPiece(ids[0])) id = lay();
          });
          if (id === -1 || !g.layout.getPiece(id)) {
            hud.refuse(say(DIG_TRAIN));
            discard();
            this.host.onRefused();
            return;
          }
          hud.toast(tr("Dug an underpass so trains fit under"));
        } else id = lay();
        // (The next one from the tray turns on with the curve it meets again, till Flip's pressed for it.)
        if (isNew) {
          this.host.setFlipPressed(false);
          this.host.setFlipSeat(null);
        }
        if (covers) hud.toast(trn(covers.length, "Straight back in the box", "{n} straights back in the box"));
        else if (fill.length > 0) hud.toast(fill.length === 1 ? tr("A straight closes the gap") : tr("Straights close the gap"));
        g.trackView.setHidden(id, true);
        setRim(g.mats.held, "#ffffff", 0);
        g.flourishes.add(
          settle(mesh, shown, { x: pose.x, y, z: pose.z, heading: pose.heading }, () => {
            discard();
            g.trackView.setHidden(id, false);
          }),
        );
        if (m.snap.kind === "snapped") {
          const c = getPieceDef(m.type, m.flipped).connectors[m.snap.connector].pose;
          const ch = Math.cos(pose.heading);
          const sh = Math.sin(pose.heading);
          g.flourishes.add(dustPuff(g.scene, pose.x + c.x * ch - c.z * sh, y, pose.z + c.x * sh + c.z * ch));
        }
        if (isNew) this.host.onTrayPieceDropped(true);
        if (isNew && this.host.guided()?.type === m.type) this.host.setGuided(null);
        this.host.onPlaced(snapped);
        // The next is likely the same kind: it stays ready, waiting at this one's free end for a tap. (Not while
        // drawing: a press there draws.)
        // (Game mode: not when that was the last of it in the toy box.)
        const drawing = this.host.isDrawing();
        const carried = this.host.isCarried();
        if (m.tray) this.host.noteLaid(id);
        if (m.tray && !drawing && this.host.trayHas(m.tray)) {
          this.host.arm(m.tray);
          // (Carried, the next follows the mouse instead: see `carried`.)
          if (!carried) this.host.previewNextAt(id);
        } else if (m.tray && !drawing && carried && this.host.trayCanCarry(m.tray)) {
          // Carried, the last in the toy box gone: the next is made on the spot (`trayCanCarry` said why, if it can't).
        } else if (m.tray && !drawing) this.host.arm(null);
        return;
      }
      case "return": {
        // Can't go there: float back to where it was.
        const from = m.from!;
        g.layout.dropPiece(m.pieceId, from.pose, from.y);
        g.trackView.setHidden(m.pieceId, true);
        this.host.changed();
        const id = m.pieceId;
        g.flourishes.add(
          wobbleBack(mesh, shown, { x: from.pose.x, y: from.y, z: from.pose.z, heading: from.pose.heading }, () => {
            discard();
            g.trackView.setHidden(id, false);
          }),
        );
        this.host.onRefused();
        return;
      }
      case "to-tray": {
        // A new piece not put down: what was made for it from the tray is given back.
        this.host.onTrayPieceDropped(false);
        if (m.overTray || !mesh.visible) {
          // Put back in the box: nothing ready any more.
          if (m.overTray) this.host.arm(null);
          discard();
          return;
        }
        // A new piece that can't go there: shake "no", then back in the box.
        g.flourishes.add(wobbleBack(mesh, shown, shown, () => g.flourishes.add(shrinkAway(mesh, discard))));
        this.host.onRefused();
        return;
      }
      case "delete": {
        // Dragged back into the box: delete (undo restores it where it was).
        discard();
        g.layout.dropPiece(m.pieceId, m.from!.pose, m.from!.y);
        ed.remove(m.pieceId);
        hud.toast(tr("Back in the box"));
        return;
      }
    }
  }
}
