import { Euler, Matrix4, MOUSE, Plane, Vector3, Mesh, type Object3D } from "three";
import { Editor, pieceCentre, poseForCentre, TRAIN_ON_TRACK, type RiserAt } from "../editor/editor";
import { disposeObject } from "../render/train-models";
import { facingAlong, notePointer } from "./place-facing";
import { settle, shrinkAway, turn, type Flourish, type PiecePose } from "../render/flourishes";
import { ghostMesh } from "../render/track-view";
import { damp } from "../lib/tween";
import { createWorldSample, cursorWorld, flipCursor, nearestCursor } from "../sim";
import { kitOf, TRACK_WIDTH, type Ignore, getPieceDef, isLift, type PieceTypeId, type Pose, type SnapResult, SIGNAL_STYLES, type SignalStyle } from "../track";
import type { Hud, TrayItem } from "../ui/hud";
import { pieceInfo } from "../ui/piece-info";
import { haltCard, pickHaltTown } from "./halt-card";
import type { SiteMove } from "./grand";
import { streetTown } from "./street-moves";
import { movableBuilding } from "./town-moves";
import { LandEditor, sceneryCells } from "../landscape/edit";
import type { PropPose } from "../props/store";
import { isDoubleTap, type TapRecord } from "./camera-director";
import { letGoRefusal } from "./drop";
import type { Game } from "./game";
import { pointsSetFor } from "./engine-status";
import { INDUSTRY_ROLE } from "./world";
import { ruinAt } from "./map-sites";
import { haltOfSite, secretOfPiece } from "./secrets";
import { RoadHand, type RoadTill } from "./road-hand";
import { DrawHand } from "./draw-hand";
import { EraseHand } from "./erase-hand";
import { SignalHand } from "./signal-hand";
import { PropHand } from "./prop-hand";
import { TrainHand } from "./train-hand";
import { InteractionPicker } from "./interaction-pick";
import { GroupHand } from "./group-hand";
import { TrayHand } from "./tray-hand";
import { PieceDragHand } from "./piece-drag-hand";
import { PlaceRules } from "./place-rules";
import { branchesOff } from "./draw-junctions";
import { deckLiesAlong, deckRoadAt } from "./deck-roads";
import { pressDraws } from "./draw-press";
import type { TrackRules } from "./track-rules";
import { planUnderpassAhead, type DigPlan } from "./underpass-dig";
import { planTunnel, type TunnelPlan } from "./tunnel-dig";

import { warmDrawing } from "../track/draw-path";
import { dragMoves, dragSlop } from "./drag-rule";
import { PinHint, type PinHintState } from "./switch-pin";
import { branchStrayed, decideHold, HOLD_MS, HOLD_SLOP, holdPicksUp, PIN_HOLD_MS, undoesHold } from "./touch-hold";
import { hintSeen, markHintSeen } from "../ui/prefs";
import type { CargoKind, StoreMode } from "../economy";
import { nextCoarse, nextFine, twistHeading } from "./headings";
import { leverSlackOnPress, pressPins, slackTapThrows } from "./touch-pick";
import { LIFT_NAME, liftHeldMessage } from "./lift-notice";
import {
  angleDelta,
  coalesced,
  FLOOR_TAP_MS,
  GRAB_MIN_PX,
  GRAB_PIECE_MM,
  MAX_TILT,
  mirrors,
  NO_MOUSE,
  NO_TOUCH,
  objectMiddle,
  TOUCH_LIFT_PX,
  TRAIN_DROP_RANGE,
  visualCentre,
  whenIdle,
  type Mode,
  type PlaceBlock,
  type Press,
} from "./interaction-types";

/** Pointer, touch and keyboard input: the object under the pointer decides what a gesture does. */
export class Interaction {
  /** Called after a piece is put down; `snapped` when its peg seated. */
  onPlaced: ((snapped: boolean) => void) | null = null;
  /** Called when a piece is picked up off the mat. */
  onPickup: (() => void) | null = null;
  /** Called when a drop, rotate or flip is refused by the landscape. */
  onRefused: (() => void) | null = null;
  /** Called when a placed piece is rotated or flipped. */
  onTurned: (() => void) | null = null;
  /** An engine was set going from a standstill. */
  onDepart: (() => void) | null = null;
  /** A switch was thrown, or pinned or unpinned (it's saved; nothing else changed). */
  onSwitched: (() => void) | null = null;
  /**
   * May a tap on a road turn a turntable's deck to it (Turntable controls, `deckRoadAt`)? Game mode: once Turntable and
   * roundhouse is learned; Sandbox: always. Null: never (a tap on the deck steps it round, as before).
   */
  deckRoads: (() => boolean) | null = null;
  /** A switch's points were thrown by hand (its lever swings over: the clunk). */
  onLeverThrown: ((pieceId: number) => void) | null = null;
  /**
   * Where the current goal's guide marks a piece to go (Show me's rings), till that goal's done. A finger put on one,
   * holding a piece on touch, holds it there: on the marker, as the player means, not floating above the finger (QA:
   * put on the workshop's marker, it was held 46 px above it, and refused).
   */
  guideSpots: readonly { x: number; z: number }[] = [];
  /** Planning a train's route: a tap on another train (not at a place) ends it, here, before that train's card opens. */
  onLeavePlanning: (() => void) | null = null;
  /** Planning a train's route: a tap on a station or depot is offered here (its economy depot); true if taken. */
  onPickPlace: ((depotId: number) => boolean) | null = null;
  /** The player's boat within a fingertip of a point on the canvas (client px), or −1 (Game mode's River barges). */
  boatAt: ((x: number, y: number) => number) | null = null;
  /** A boat tapped: its card opens. */
  onBoatTap: ((boatId: number) => void) | null = null;
  /** Planning a route: plain track tapped (or a via point's disc), a via point (true: taken as one). */
  onPickVia: ((pieceId: number) => boolean) | null = null;
  /** Do signal boxes reach along telegraph poles (the Telegraph learned, or Sandbox)? Null: no. */
  telegraph: (() => boolean) | null = null;
  /** The looks a signal's card offers (`signalStylesFor`: the colour light once Electricity is learned). Null: all. */
  signalStyles: (() => readonly SignalStyle[]) | null = null;
  /** Planning a train's route: its stop discs (the route view's group), a tap on one handed here (the stop's index). */
  routeGroup: Object3D | null = null;
  onTapStopDisc: ((index: number) => void) | null = null;
  /** Planning, a + peg on the line between two stops tapped (lines UI redesign 2026-11-16): the stop it follows. */
  onTapInsertDisc: ((after: number) => void) | null = null;
  /** Scratch: a + peg's middle on the screen (`pickExact`). */
  /**
   * Planning, a place tapped that a train can't stop at yet (a town with no station, an old industry's ruin): what to
   * say ("Larkfield needs a station first").
   */
  onNoStation: ((text: string) => void) | null = null;
  /**
   * A tap on empty ground (where it landed, and where on screen): true if it was taken (then it doesn't count toward
   * a double tap).
   */
  onFloorTap: ((ground: Vector3, x: number, y: number) => boolean) | null = null;
  private currentMode: Mode = { kind: "idle" };
  /** What the pointer's doing. Set, it tells `onHeld` when the piece in hand changes (picked up, put down, let go). */
  private get mode(): Mode {
    return this.currentMode;
  }
  private set mode(m: Mode) {
    this.currentMode = m;
    const held = m.kind === "drag-piece" ? m.type : null;
    if (held === this.heldType) return;
    this.heldType = held;
    this.onHeld?.(held);
  }
  private heldType: PieceTypeId | null = null;
  /**
   * The kind of piece being held (from the tray, or picked up off the map), once as it's taken and with null once it's
   * gone: not called on moves (Game mode shows a halt's reach while one is held).
   */
  onHeld: ((type: PieceTypeId | null) => void) | null = null;
  /** A track piece's card has opened (`selectPiece`): the game adds its own rows (the Royal shed's). */
  onPieceCard: ((pieceId: number) => void) | null = null;
  /** The piece whose card is open (−1: none). */
  get openPieceId(): number {
    return this.selectedPiece;
  }
  private selectedPiece = -1;
  private readonly groupHand: GroupHand;
  /** Picking pieces to move together ("Select more"): taps on track pick. (The HUD lets taps through a toast meanwhile.) */
  private get picking(): boolean {
    return this.groupHand.picking;
  }
  private set picking(on: boolean) {
    this.groupHand.picking = on;
  }
  private get picked(): Set<number> {
    return this.groupHand.picked;
  }
  private readonly propHand: PropHand;
  private readonly trainHand: TrainHand;
  /** Land editing: show the square under the mouse (its colour), or null for none. */
  landCursor: string | null = null;
  /** Land editing's Move tool: the map's scenery (trees, fields, the shed) can be selected and moved. */
  landMove = false;
  /** Props can be selected and moved (Sandbox); in Game mode the town's houses stay put (the player's own furniture moves). */
  propsEditable = true;
  /** Game mode: road squares cost coins (see `RoadTill`); null in Sandbox. */
  set roadTill(till: RoadTill | null) {
    this.roads.till = till;
  }
  private selectedCar = -1;
  /** Laying road pieces, and the selected one. */
  private readonly roads: RoadHand;
  /** Drawing lines of track. */
  readonly draw: DrawHand;
  /** The Draw chip is on: a drag on the ground, or from a free end of track, draws track. */
  private drawing = false;
  /** Called when drawing is switched on or off (Esc, another tab). */
  onDrawing: ((on: boolean) => void) | null = null;
  /** The Clear chip is on: a tap or a sweep takes away what it passes over. */
  private erasing = false;
  /** Called when clearing is switched on or off (Esc, Draw, a piece taken from the tray). */
  onErasing: ((on: boolean) => void) | null = null;
  private readonly eraseHand: EraseHand;
  private readonly signals: SignalHand;
  /** A new ghost joined the line being drawn. */
  onDrawGrow: (() => void) | null = null;
  /** A drawn line's piece went down (`i` from the line's start). */
  onDrawLaid: ((i: number) => void) | null = null;
  private readonly picker: InteractionPicker;
  private readonly trayHand: TrayHand;
  private readonly pieceDragHand: PieceDragHand;
  /** Where a piece or prop may go, and what's said when it can't (src/game/place-rules.ts). */
  private readonly placeRules: PlaceRules;

  constructor(
    private readonly game: Game,
    private readonly hud: Hud,
    private readonly editor: () => Editor,
    private readonly changed: () => void,
  ) {
    const canvas = game.canvas;
    const c = game.controls;
    this.placeRules = new PlaceRules({
      game,
      hud,
      holding: () => this.mode.kind === "drag-piece",
      propsEditable: () => this.propsEditable,
      tunnelStock: () => this.tunnelStock,
      siteRule: () => this.siteRule,
      ruinMessage: () => this.ruinMessage,
      siteTown: () => this.siteTown,
      siteMove: () => this.siteMove,
    });
    game.postObstacle = (x, z) => this.placeRules.postObstacle(x, z);
    this.propHand = new PropHand({
      game,
      hud,
      editor,
      getMode: () => this.mode,
      setMode: (m) => {
        this.mode = m;
      },
      isTouch: () => this.lastPointerWasTouch,
      lastPointer: () => ({ x: this.lastX, y: this.lastY }),
      planeAt: (x, y, h) => this.planeAt(x, y, h),
      updateDrag: (x, y) => this.updateDrag(x, y),
      clearSelection: () => this.clearSelection(),
      hintDrag: () => this.hintDrag(),
      townHouse: (id) => this.placeRules.townHouse(id),
      grandSite: (id) => this.placeRules.grandSite(id),
      siteMove: (id) => this.siteMove?.(id),
      sitePending: () => this.sitePending,
      propsEditable: () => this.propsEditable,
      landCursor: () => this.landCursor,
      telegraph: () => this.telegraph?.() ?? false,
      propInYard: (fp, pose) => this.placeRules.propInYard(fp, pose),
      propMessage: (reason) => this.placeRules.propMessage(reason),
      setSiteWhyText: (why) => {
        this.placeRules.siteWhyText = why;
      },
      setPropHeading: (h) => {
        this.propHeading = h;
      },
      throwLever: (pieceId, road, corner, deckTo) => this.throwLever(pieceId, road, corner, deckTo),
      onPickup: () => this.onPickup?.(),
      onPlaced: (snapped) => this.onPlaced?.(snapped),
      onRefused: () => this.onRefused?.(),
      onTurned: () => this.onTurned?.(),
      onSiteMoved: () => this.onSiteMoved?.(),
      onCalledHome: () => this.onCalledHome?.(),
    });
    this.trainHand = new TrainHand({
      game,
      hud,
      setMode: (m) => {
        this.mode = m;
      },
      changed: () => this.changed(),
      clearSelection: () => this.clearSelection(),
      groundAt: (x, y) => this.groundAt(x, y),
      pick: (x, y) => this.pick(x, y),
      pieceCentre: (id) => this.pieceCentre(id),
      keepClearOfCard: (at) => this.keepClearOfCard(at),
      movableIndustry: (depotId) => this.placeRules.movableIndustry(depotId),
      hintDrag: () => this.hintDrag(),
      onPickup: () => this.onPickup?.(),
      onPlaced: (snapped) => this.onPlaced?.(snapped),
      onRefused: () => this.onRefused?.(),
      onTrayTrainDropped: (placed) => this.onTrayTrainDropped?.(placed),
    });
    this.roads = new RoadHand(game, hud, editor, () => this.onRefused?.(), () => this.onPlaced?.(false), () => !this.propsEditable);
    this.signals = new SignalHand({
      game,
      hud,
      editor,
      modeKind: () => this.mode.kind,
      setIdle: () => {
        this.mode = { kind: "idle" };
      },
      setLastPointer: (x, y) => {
        this.lastX = x;
        this.lastY = y;
      },
      isTouch: () => this.lastPointerWasTouch,
      groundAt: (x, y) => this.groundAt(x, y),
      cameraHeading: () => this.cameraHeading(),
      armNone: () => this.arm(null),
      clearSelection: () => this.clearSelection(),
      toggleFollow: () => this.toggleFollow(),
      onPickup: () => this.onPickup?.(),
      onSwitched: () => this.onSwitched?.(),
      onArmed: (item) => this.onArmed?.(item),
      styles: () => this.signalStyles?.() ?? SIGNAL_STYLES,
    });
    this.picker = new InteractionPicker({
      game,
      roads: this.roads,
      signals: this.signals,
      isPickingPlace: () => !!this.onPickPlace,
      drawsNow: () => this.drawsNow,
      selectedPiece: () => this.selectedPiece,
      routeGroup: () => this.routeGroup,
      hasTapStopDisc: () => !!this.onTapStopDisc,
      hasTapInsertDisc: () => !!this.onTapInsertDisc,
      deckRoadMeant: (p) => this.deckRoadMeant(p),
      onSpan: (pieceId, x, z) => this.onSpan(pieceId, x, z),
      squareAt: (x, y) => this.squareAt(x, y),
    });
    this.groupHand = new GroupHand({
      game,
      hud,
      editor,
      setMode: (m) => {
        this.mode = m;
      },
      selectedPiece: () => this.selectedPiece,
      armNone: () => this.arm(null),
      clearSelection: () => this.clearSelection(),
      fixedLabel: (id) => this.placeRules.fixedLabel(id),
      blockedBy: (type, flipped, pose, y, ignore) => this.placeRules.blockedBy(type, flipped, pose, y, ignore),
      yardBlock: (type, pose, y, ignore) => this.placeRules.yardBlock(type, pose, y, ignore),
      inYard: (type, flipped, pose, y, ignore) => this.placeRules.inYard(type, flipped, pose, y, ignore),
      blockMessage: (reason) => this.placeRules.blockMessage(reason),
      trainOn: (ids) => this.trainOn(ids),
      liftHeld: (id) => this.liftHeld(id),
      planeAt: (x, y, h) => this.planeAt(x, y, h),
      onPickup: () => this.onPickup?.(),
      onPlaced: (snapped) => this.onPlaced?.(snapped),
      onRefused: () => this.onRefused?.(),
      onTurned: () => this.onTurned?.(),
    });
    this.trayHand = new TrayHand({
      game,
      hud,
      roads: this.roads,
      signals: this.signals,
      propHand: this.propHand,
      trainHand: this.trainHand,
      mode: () => this.mode,
      setMode: (m) => {
        this.mode = m;
      },
      lastPointerWasTouch: () => this.lastPointerWasTouch,
      setLastPointerWasTouch: (touch) => {
        this.lastPointerWasTouch = touch;
      },
      isPicking: () => this.picking,
      somethingSelected: () => this.somethingSelected(),
      cancel: () => this.cancel(),
      setDrawing: (on) => this.setDrawing(on),
      setErasing: (on) => this.setErasing(on),
      clearSelection: () => this.clearSelection(),
      updateDrag: (x, y) => this.updateDrag(x, y),
      dropPiece: (m) => this.dropPiece(m),
      rotateSelected: (fine) => this.rotateSelected(fine),
      flipSelected: () => this.flipSelected(),
      pinFlipSeat: (m) => this.pinFlipSeat(m),
      mirrorHeld: (m, flipped) => this.mirrorHeld(m, flipped),
      heldMesh: (type, flipped) => this.heldMesh(type, flipped),
      dropHeld: (mesh) => this.dropHeld(mesh),
      splices: (type) => this.placeRules.splices(type),
      placement: (type, flipped, pose, y, ignore) => this.placeRules.placement(type, flipped, pose, y, ignore),
      clearTreeKey: () => {
        this.treeKey = "";
      },
      cameraHeading: () => this.cameraHeading(),
      groundAt: (x, y) => this.groundAt(x, y),
      pick: (x, y, touch) => this.pick(x, y, touch),
      trayAllowed: (item) => !this.trayAllowed || this.trayAllowed(item),
      onArmed: (item, carried) => this.onArmed?.(item, carried),
      onTurned: () => this.onTurned?.(),
    });
    this.pieceDragHand = new PieceDragHand({
      game,
      hud,
      editor,
      changed,
      setMode: (m) => {
        this.mode = m;
      },
      lastPointerWasTouch: () => this.lastPointerWasTouch,
      guideSpots: () => this.guideSpots,
      preview: () => this.preview,
      flipPressed: () => this.flipPressed,
      setFlipPressed: (v) => {
        this.flipPressed = v;
      },
      flipSeat: () => this.flipSeat,
      setFlipSeat: (v) => {
        this.flipSeat = v;
      },
      guided: () => this.guided,
      setGuided: (v) => {
        this.guided = v;
      },
      isDrawing: () => this.drawing,
      isCarried: () => this.carried,
      clearSelection: () => this.clearSelection(),
      clearYardMemo: () => this.placeRules.clearYardMemo(),
      arm: (item) => this.arm(item),
      previewNextAt: (id) => this.previewNextAt(id),
      trayHas: (item) => this.trayHas?.(item) ?? true,
      trayCanCarry: (item) => this.trayCanCarry?.(item) ?? true,
      splices: (type) => this.placeRules.splices(type),
      splicesIn: (type) => this.placeRules.splicesIn(type),
      inlineEnds: (pieceId) => this.placeRules.inlineEnds(pieceId),
      movesAsPlaced: (pieceId) => this.placeRules.movesAsPlaced(pieceId),
      mapDepotOf: (pieceId) => this.placeRules.mapDepotOf(pieceId),
      planeAt: (x, y, h) => this.planeAt(x, y, h),
      captureRadius: (x, y) => this.captureRadius(x, y),
      ignoreFor: (m) => this.ignoreFor(m),
      placement: (type, flipped, pose, y, ignore) => this.placeRules.placement(type, flipped, pose, y, ignore),
      blockedBy: (type, flipped, pose, y, ignore) => this.placeRules.blockedBy(type, flipped, pose, y, ignore),
      digPlan: (type, flipped, pose, y, ignore) => this.placeRules.digPlan(type, flipped, pose, y, ignore),
      aheadPlan: (type, flipped, pose, y) => this.placeRules.aheadPlan(type, flipped, pose, y),
      borePlan: (type, flipped, pose, y) => this.placeRules.borePlan(type, flipped, pose, y),
      turnedSeat: (type, flipped, snap, pieceId) => this.placeRules.turnedSeat(type, flipped, snap, pieceId),
      flipHint: (reason) => this.placeRules.flipHint(reason),
      depotFlipHint: (type, flipped, pose, y, ignore, reason) => this.placeRules.depotFlipHint(type, flipped, pose, y, ignore, reason),
      fitHint: (type, flipped, snap, pieceId) => this.placeRules.fitHint(type, flipped, snap, pieceId),
      turnHint: (type, flipped, pose, y, pieceId) => this.placeRules.turnHint(type, flipped, pose, y, pieceId),
      blockMessage: (reason) => this.placeRules.blockMessage(reason),
      shrinkStandIn: (pieceId) => this.shrinkStandIn(pieceId),
      fillFor: (m, pose, y) => this.placeRules.fillFor(m, pose, y),
      onPickup: () => this.onPickup?.(),
      onPlaced: (snapped) => this.onPlaced?.(snapped),
      onRefused: () => this.onRefused?.(),
      onTrayPieceDropped: (placed) => this.onTrayPieceDropped?.(placed),
    });
    this.eraseHand = new EraseHand({
      game,
      hud,
      roads: this.roads,
      editor,
      isTouch: () => this.lastPointerWasTouch,
      isDraggingSignal: () => this.mode.kind === "drag-signal",
      markAt: (x, y, touch) => this.signals.markAt(x, y, touch),
      pickExact: (x, y) => this.pickExact(x, y),
      squareAt: (x, y) => this.squareAt(x, y),
      fixedLabel: (id) => this.placeRules.fixedLabel(id),
      townHouse: (id) => this.placeRules.townHouse(id),
      grandSite: (id) => this.placeRules.grandSite(id),
      withRisers: (ids) => this.groupHand.withRisers(ids),
      liftHeld: (id) => this.liftHeld(id),
      removeProps: (ids) => this.propHand.removeProps(ids),
    });
    this.draw = new DrawHand(game, editor, {
      placement: (type, flipped, pose, y, ignore) => this.placeRules.placement(type, flipped, pose, y, ignore ?? -1, false),
      occupied: (id) => this.game.sim.pieceOccupied(id),
      dig: (type, flipped, pose, y, ignore) => this.placeRules.digPlan(type, flipped, pose, y, ignore ?? -1),
      ahead: (type, pose, y, ignore) => planUnderpassAhead(this.placeRules.rules, type, false, pose, y, ignore ?? -1, true),
      tunnel: (end, ignore) => (this.tunnelStock && this.tunnelStock() < 2 ? null : planTunnel(this.placeRules.rules, end, ignore ?? -1)),
      message: (reason) => this.placeRules.blockMessage(reason as PlaceBlock) ?? reason,
      planeAt: (x, y, h) => this.planeAt(x, y, h),
      toScreen: (v) => {
        const p = v.clone().project(game.camera);
        if (p.z > 1) return null;
        const r = game.canvas.getBoundingClientRect();
        return { x: r.left + ((p.x + 1) / 2) * r.width, y: r.top + ((1 - p.y) / 2) * r.height };
      },
      toast: (text) => hud.toast(text),
      onGrow: () => this.onDrawGrow?.(),
      onPlaced: (i) => this.onDrawLaid?.(i),
    });
    // A left drag pans through TouchCamera, like one finger (the ground stays under the pointer); OrbitControls keeps
    // the right button (turn and tilt) and the middle (zoom).
    c.mouseButtons = { LEFT: NO_MOUSE, MIDDLE: MOUSE.DOLLY, RIGHT: MOUSE.ROTATE };
    // Touch moves the camera through TouchCamera (Maps-style gestures).
    c.touches = { ONE: NO_TOUCH, TWO: NO_TOUCH };
    window.addEventListener("pointerdown", (e) => this.notePointer(e), { capture: true });
    // Hidden (or leaving), the page's frames stop: a line lifted just before, waiting for one to go down, goes down now
    // (and is saved with the rest: these run before the game's own save on the way out).
    document.addEventListener("visibilitychange", () => {
      if (document.visibilityState === "hidden") this.draw.flush();
    });
    addEventListener("pagehide", () => this.draw.flush());
    const lift = (e: PointerEvent) => this.touches.delete(e.pointerId);
    window.addEventListener("pointerup", lift, { capture: true });
    window.addEventListener("pointercancel", lift, { capture: true });
    canvas.addEventListener("pointerdown", (e) => this.onCanvasDown(e), { capture: true });
    window.addEventListener("pointermove", (e) => this.onMove(e));
    window.addEventListener("pointerup", (e) => this.onUp(e));
    window.addEventListener("pointercancel", (e) => {
      if (this.twist?.id === e.pointerId) this.endTwist();
      if (this.mode.kind !== "idle" && this.mode.pointerId === e.pointerId) this.cancel();
    });
    window.addEventListener("keydown", (e) => this.onKey(e));
    // Cmd (Mac) or Ctrl tapped on its own flips the piece in hand: on release, unless another key went with it
    // (Ctrl+Z is undo, not a flip).
    window.addEventListener("keyup", (e) => {
      if ((e.key === "Meta" || e.key === "Control") && this.modTapped) this.flipSelected();
      this.modTapped = false;
    });
    window.addEventListener("blur", () => (this.modTapped = false));
    window.addEventListener("pointerdown", () => (this.modTapped = false), { capture: true });
    canvas.addEventListener("contextmenu", (e) => e.preventDefault());
    // Wheel zoom is ours (eased, toward the pointer): stop it before OrbitControls sees it. Pinch stays with them.
    window.addEventListener(
      "wheel",
      (e) => {
        if (e.target !== canvas) return;
        e.preventDefault();
        e.stopImmediatePropagation();
        const lines = e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? 400 : 1;
        game.director.zoomAt(this.groundAt(e.clientX, e.clientY), Math.max(-240, Math.min(240, e.deltaY * lines)));
      },
      { capture: true, passive: false },
    );
  }

  /** Per frame: keep a dragged piece under the pointer while the view edge-pans, and animate the held piece. */
  tick(dt: number): void {
    this.time += dt;
    this.game.trackView.pulse(this.time);
    const m = this.mode;
    // Held things cast shadows.
    if (m.kind === "drag-piece" || m.kind === "drag-train" || m.kind === "drag-cargo" || m.kind === "drag-prop") this.game.moveShadows();
    if ((m.kind === "drag-piece" || m.kind === "drag-train" || m.kind === "drag-prop" || m.kind === "drag-group") && this.game.director.edgePanning) this.updateDrag(this.lastX, this.lastY);
    if (m.kind === "draw-track" && this.game.director.edgePanning) this.updateDraw(this.lastX, this.lastY);
    // Carrying: the ghost's placed again under the mouse when the view has moved (a pan, the wheel, a glide), and not
    // otherwise (QA: it stayed where it was through a pan).
    if (m.kind === "idle" && this.carrying && this.carryAt && this.carryCameraMoved()) this.refreshCarried();
    if (m.kind === "drag-piece" && dt > 0) {
      const s = m.shown;
      const px = s.x;
      const pz = s.z;
      const lambda = m.snap.kind === "snapped" ? 40 : 26;
      s.x = damp(s.x, m.goal.x, lambda, dt);
      s.z = damp(s.z, m.goal.z, lambda, dt);
      s.y = damp(s.y, m.goal.y, 18, dt);
      s.heading = damp(s.heading, s.heading + angleDelta(s.heading, m.goal.heading), 30, dt);
      s.scale = damp(s.scale, 1, 16, dt);
      // Lean a degree or two into the direction of travel, like a toy held loosely in the fingers.
      const vx = (s.x - px) / dt;
      const vz = (s.z - pz) / dt;
      const clampTilt = (v: number) => Math.max(-MAX_TILT, Math.min(MAX_TILT, v * 0.00004));
      s.tiltX = damp(s.tiltX, clampTilt(vz), 12, dt);
      s.tiltZ = damp(s.tiltZ, clampTilt(-vx), 12, dt);
      const mat = m.ghost.matrix;
      mat.makeRotationY(-s.heading);
      mat.premultiply(this.tiltMatrix.makeRotationFromEuler(this.tiltEuler.set(s.tiltX, 0, s.tiltZ)));
      mat.scale(this.scaleVec.setScalar(s.scale));
      mat.setPosition(s.x, s.y, s.z);
    }
  }

  private time = 0;
  private readonly tiltMatrix = new Matrix4();
  private readonly tiltEuler = new Euler();
  private readonly scaleVec = new Vector3();

  // ---- signal marks (signals spec §4) ------------------------------------------------------------------------

  /** The signal mark whose card is open (its blocks tinted), or −1. */
  get selectedMark(): number {
    return this.signals.selectedMark;
  }
  set selectedMark(id: number) {
    this.signals.selectedMark = id;
  }
  /** How long (ms) each pointer move placing a signal took (its snap and its tint), latest last: for the e2e. */
  get signalMoveMs(): number[] {
    return this.signals.signalMoveMs;
  }
  /** Is the Signal tool on? */
  get signalToolOn(): boolean {
    return this.signals.signalReady;
  }
  /** Flip the One-way signal tool's facing direction; returns the new flipped state. */
  flipSignalTool(): boolean {
    this.signals.flipHeld(this.mode.kind === "drag-signal" ? this.mode : null);
    return this.signals.oneWayFlipped;
  }
  setWaitTint(at: number): void {
    this.signals.setWaitTint(at);
  }
  showWaitSignal(at: number): void {
    this.signals.showWaitSignal(at);
  }
  selectMark(id: number): void {
    this.signals.selectMark(id);
  }
  marksChanged(): void {
    this.signals.marksChanged();
  }
  showSignalSpot(at: number): void {
    this.signals.showSignalSpot(at);
  }
  signalsChanged(): void {
    this.signals.signalsChanged();
  }

  // ---- tray (delegated to TrayHand) -------------------------------------------------------------------------

  /** Called when the ready tray piece changes (`carried`: clicked in the tray, following the mouse: see `carried`). */
  onArmed: ((item: TrayItem | null, carried?: boolean) => void) | null = null;
  /**
   * May one more of this tray item come out now, the toy box having none left of it (Game mode: made on the spot)?
   * Says why not if it can't. Asked as a carried piece's last one goes down. Null: always.
   */
  trayCanCarry: ((item: TrayItem) => boolean) | null = null;
  /** May this tray item come out now (Game mode: in the toy box, or made on the spot)? Null: always. */
  trayAllowed: ((item: TrayItem) => boolean) | null = null;
  /** Is there another of this tray item to put down (Game mode: in the toy box, not made on the spot)? Null: always. */
  trayHas: ((item: TrayItem) => boolean) | null = null;
  /** A piece taken from the tray was put down (`placed`), or not (refused, back over the tray, or the drag let go). */
  onTrayPieceDropped: ((placed: boolean) => void) | null = null;
  /** A train taken from the tray was put down: on the track (`placed`), or not (off it, or back over the tray). */
  onTrayTrainDropped: ((placed: boolean) => void) | null = null;

  startTrayDrag(item: TrayItem, e: PointerEvent): void {
    this.trayHand.startTrayDrag(item, e);
  }
  guideHeld(held: { type: PieceTypeId; heading: number } | null): void {
    this.trayHand.guideHeld(held);
  }
  warmKits(items: readonly TrayItem[]): void {
    this.trayHand.warmKits(items);
  }
  arm(item: TrayItem | null): void {
    this.trayHand.arm(item);
  }
  tapTrayPiece(item: TrayItem): void {
    this.trayHand.tapTrayPiece(item);
  }
  isArmed(item: TrayItem): boolean {
    return this.trayHand.isArmed(item);
  }
  isCarried(item: TrayItem): boolean {
    return this.trayHand.isCarried(item);
  }
  carryTrayItem(item: TrayItem): void {
    this.trayHand.carryTrayItem(item);
  }
  nextPropHeading(): number {
    return this.trayHand.nextPropHeading();
  }
  get holdingKit(): boolean {
    return this.trayHand.holdingKit;
  }
  trayArrow(props: boolean): number {
    return this.trayHand.trayArrow(props);
  }
  turnTrayPiece(props = false, fine = false): void {
    this.trayHand.turnTrayPiece(props, fine);
  }
  flipTrayPiece(): void {
    this.trayHand.flipTrayPiece();
  }

  get trayTurns(): number {
    return this.trayHand.trayTurns;
  }
  set trayTurns(v: number) {
    this.trayHand.trayTurns = v;
  }
  get trayFine(): number {
    return this.trayHand.trayFine;
  }
  set trayFine(v: number) {
    this.trayHand.trayFine = v;
  }
  get trayFlipped(): boolean {
    return this.trayHand.trayFlipped;
  }
  set trayFlipped(v: boolean) {
    this.trayHand.trayFlipped = v;
  }
  get propHeading(): number | null {
    return this.trayHand.propHeading;
  }
  set propHeading(v: number | null) {
    this.trayHand.propHeading = v;
  }

  private get armed(): TrayItem | null {
    return this.trayHand.armed;
  }
  private get carried(): boolean {
    return this.trayHand.carried;
  }
  private get carrying(): boolean {
    return this.trayHand.carrying;
  }
  private get carriedThing() {
    return this.trayHand.carriedThing;
  }
  private get carryAt(): { x: number; y: number } | null {
    return this.trayHand.carryAt;
  }
  private set carryAt(v: { x: number; y: number } | null) {
    this.trayHand.carryAt = v;
  }
  private get rightDown(): { id: number; x: number; y: number } | null {
    return this.trayHand.rightDown;
  }
  private set rightDown(v: { id: number; x: number; y: number } | null) {
    this.trayHand.rightDown = v;
  }
  private get roadReady() {
    return this.trayHand.roadReady;
  }
  private get preview() {
    return this.trayHand.preview;
  }
  private get previewAt(): Vector3 | null {
    return this.trayHand.previewAt;
  }
  private get guided() {
    return this.trayHand.guided;
  }
  private set guided(v: { type: PieceTypeId; heading: number } | null) {
    this.trayHand.guided = v;
  }
  private get flipPressed(): boolean {
    return this.trayHand.flipPressed;
  }
  private set flipPressed(v: boolean) {
    this.trayHand.flipPressed = v;
  }
  private get flipSeat(): { target: number; connector: number } | null {
    return this.trayHand.flipSeat;
  }
  private set flipSeat(v: { target: number; connector: number } | null) {
    this.trayHand.flipSeat = v;
  }

  private showCarriedThing(at: { x: number; y: number } | null): void {
    this.trayHand.showCarriedThing(at);
  }
  private placeCarriedThing(x: number, y: number): void {
    this.trayHand.placeCarriedThing(x, y);
  }
  private carryCameraMoved(): boolean {
    return this.trayHand.carryCameraMoved();
  }
  private refreshCarried(): void {
    this.trayHand.refreshCarried();
  }
  private placeArmedAt(x: number, y: number, flipped?: boolean): boolean {
    return this.trayHand.placeArmedAt(x, y, flipped);
  }
  private showPreview(x: number, y: number, touch = false, anywhere = false): void {
    this.trayHand.showPreview(x, y, touch, anywhere);
  }
  private hidePreview(): void {
    this.trayHand.hidePreview();
  }
  private onPreview(x: number, y: number): boolean {
    return this.trayHand.onPreview(x, y);
  }
  private previewNextAt(pieceId: number): void {
    this.trayHand.previewNextAt(pieceId);
  }

  /** Switch drawing track on or off (the tray's Draw chip). */
  setDrawing(on: boolean): void {
    if (on === this.drawing) return;
    this.drawing = on;
    if (on) {
      this.setErasing(false);
      // The first stroke shouldn't be the one the drawing code is compiled on (see `warmDrawing`): when idle, once.
      whenIdle(() => warmDrawing());
      this.draw.warm(whenIdle);
      this.arm(null);
      this.clearSelection();
      this.hud.hideCards();
      if (!this.drawHinted) {
        this.drawHinted = true;
        this.hud.toast("Draw from a track end · two fingers to pan", false, 3600);
      }
    } else if (this.mode.kind === "draw-track") this.cancel();
    this.onDrawing?.(on);
  }

  get isDrawing(): boolean {
    return this.drawing;
  }

  /** Does a press draw track now: Draw on, and no train's route being planned (see `pressDraws`)? */
  private get drawsNow(): boolean {
    return pressDraws(this.drawing, !!this.onPickPlace);
  }

  private drawHinted = false;

  /** Switch clearing on or off (the Clear chip): a tap takes away what's under it, a sweep all it passes over. */
  setErasing(on: boolean): void {
    if (on === this.erasing) return;
    this.erasing = on;
    if (on) {
      this.setDrawing(false);
      this.arm(null);
      this.clearSelection();
      this.hud.hideCards();
      if (!this.eraseHinted) {
        this.eraseHinted = true;
        this.hud.toast("Tap or sweep over things to clear them · two fingers to pan", false, 3600);
      }
    } else if (this.mode.kind === "erase") this.cancel();
    this.onErasing?.(on);
  }

  get isErasing(): boolean {
    return this.erasing;
  }

  /** Does a press clear now: Clear on, and no train's route being planned (a press picks a stop then)? */
  private get erasesNow(): boolean {
    return this.erasing && !this.onPickPlace;
  }

  private eraseHinted = false;

  // ---- pointer ----------------------------------------------------------------------------------------------

  /**
   * A second finger on the map while the first holds a piece or a model: twisting it about the first turns what's
   * held, as the line between the fingers turns (on the fine headings: `twistHeading`). Lifting it, the first still
   * holds. (Was: a second finger dropped the held piece, back in the box, and moved the camera.)
   */
  private twist: { id: number; x: number; y: number; start: number; base: number; camera: boolean } | null = null;

  /** The plan angle (world) of the line from the holding finger to the twisting one, or null off the ground. */
  private twistAngle(x: number, y: number): number | null {
    const a = this.groundAt(this.lastX, this.lastY);
    const b = a && this.groundAt(x, y);
    if (!a || !b || Math.hypot(b.x - a.x, b.z - a.z) < 1) return null;
    return Math.atan2(b.z - a.z, b.x - a.x);
  }

  private beginTwist(e: PointerEvent): boolean {
    const m = this.mode;
    if (m.kind !== "drag-piece" && m.kind !== "drag-prop") return false;
    // (A town's house goes about its town on its own squares: it isn't twisted.)
    if (m.kind === "drag-prop" && m.town) return false;
    // A second finger that came down before a hold had picked the piece up (a busy phone runs the hold's timer before
    // it hands over the finger) cancels it, as a second finger during a hold always has: two fingers move the view.
    if (this.holdFrom !== null && e.timeStamp < this.holdFrom + HOLD_MS) return false;
    const start = this.twistAngle(e.clientX, e.clientY);
    if (start === null) return false;
    // (The camera keeps still under the second finger: a drag out of the tray leaves it free, the finger being off the map.)
    this.twist = { id: e.pointerId, x: e.clientX, y: e.clientY, start, base: m.heading, camera: this.game.controls.enabled };
    this.game.controls.enabled = false;
    return true;
  }

  private endTwist(): void {
    if (this.twist?.camera) this.game.controls.enabled = true;
    this.twist = null;
  }

  /** Either finger of a twist moved: what's held turns to match (redrawn only when its heading changes). */
  private applyTwist(): void {
    const t = this.twist;
    const m = this.mode;
    if (!t || (m.kind !== "drag-piece" && m.kind !== "drag-prop")) return;
    const now = this.twistAngle(t.x, t.y);
    if (now === null) return;
    const h = twistHeading(t.base, t.start, now);
    if (h === m.heading) return;
    m.heading = h;
    if (m.kind === "drag-prop") this.propHeading = h;
    this.updateDrag(this.lastX, this.lastY);
    this.onTurned?.();
  }

  private onCanvasDown(e: PointerEvent): void {
    // A second finger while the first holds a piece or a model twists it.
    if (e.pointerType === "touch" && this.touches.size === 2 && !this.twist && this.beginTwist(e)) return;
    // Two fingers always move the camera: a second touch abandons any press or drag in progress.
    if (e.pointerType === "touch" && this.touches.size > 1) {
      this.cancel();
      // A pinch is never a tap, nor half of a double tap.
      this.floorDown = null;
      this.lastTap = null;
      return;
    }
    if (this.mode.kind !== "idle") return;
    // Carrying, a right-click puts the piece away (a right-drag still turns the view: see `onUp`).
    if (this.carrying && e.pointerType === "mouse" && e.button === 2) this.rightDown = { id: e.pointerId, x: e.clientX, y: e.clientY };
    if (e.pointerType === "mouse" && e.button !== 0) return;
    // Finish any settle/turn first: animating pieces are hidden from picking until their stand-in is done.
    this.game.flourishes.clear();
    // Clearing: the press marks what's under it, and a sweep from there all it passes over (two fingers still pan).
    if (this.erasesNow && this.touches.size <= 1) {
      this.game.controls.enabled = false;
      const m: Mode & { kind: "erase" } = { kind: "erase", pointerId: e.pointerId, x: e.clientX, y: e.clientY, pieces: new Set(), props: new Set(), signals: new Set(), told: new Map(), stays: new Set() };
      this.mode = m;
      this.eraseHand.at(m, e.clientX, e.clientY);
      this.eraseHand.show(m);
      return;
    }
    // Selected scenery (land editing's Move tool) is taken hold of on any of its squares.
    if (this.landMove && this.propHand.selectedScenery) {
      const i = this.squareAt(e.clientX, e.clientY);
      const s = this.propHand.selectedScenery;
      if (i !== -1 && sceneryCells(this.game.landscape, s).includes(i)) {
        const g = this.game.landscape.grid;
        this.game.controls.enabled = false;
        this.mode = { kind: "drag-scenery", pointerId: e.pointerId, scenery: s, grab: { col: g.colOf(i), row: g.rowOf(i) }, dc: 0, dr: 0, blocked: null, editor: this.landEditor() };
        return;
      }
    }
    // Choosing a square (lowering hills, or Sandbox's Raise and Lower): a tap is the square's, never a piece's or a
    // signal's on it (whose card would open over the land card); a drag pans.
    if (this.landCursor && this.touches.size <= 1) {
      this.floorDown = { id: e.pointerId, x: e.clientX, y: e.clientY, t: e.timeStamp };
      return;
    }
    // The Signal tool: on the track, a drag along it puts signals down (`signal-run`); off it, a tap still says where
    // to tap, and a drag pans.
    if (this.signals.signalReady && this.touches.size <= 1) {
      // (On the track, or near enough a joint or a signal for a tap to do something: its preview shown as the finger goes
      // down, and a tap lands just there. Else a drag pans.)
      const aim = this.signals.pressAt(e.clientX, e.clientY);
      if (aim || this.signals.onTrackAt(e.clientX, e.clientY)) {
        this.game.controls.enabled = false;
        this.mode = { kind: "signal-run", pointerId: e.pointerId, x: e.clientX, y: e.clientY, moved: false, ats: [], ghosts: [], gap: this.signals.trainGap(), fx: NaN, fz: NaN, oneWay: this.signals.signalOneWay, aim };
        return;
      }
      this.floorDown = { id: e.pointerId, x: e.clientX, y: e.clientY, t: e.timeStamp, signal: true };
      return;
    }
    // A ready road: a tap lays it there (handled as a floor tap, so a drag still pans).
    if (this.roadReady && this.touches.size <= 1) {
      this.floorDown = { id: e.pointerId, x: e.clientX, y: e.clientY, t: e.timeStamp, road: true };
      return;
    }
    // A carried piece (model, train): a click puts one down there (handled as a floor tap, so a drag still pans).
    if (this.carrying && this.touches.size <= 1) {
      this.floorDown = { id: e.pointerId, x: e.clientX, y: e.clientY, t: e.timeStamp, carry: true };
      return;
    }
    // The ready piece's ghost: a tap on it puts it down (handled as a floor tap, so a drag from it still pans).
    if (this.armed && this.touches.size <= 1 && this.onPreview(e.clientX, e.clientY)) {
      this.floorDown = { id: e.pointerId, x: e.clientX, y: e.clientY, t: e.timeStamp, ghost: true };
      return;
    }
    // Drawing: from a free end, or on empty ground, a drag draws track (two fingers still move the view).
    let drawsFromEnd = false;
    if (this.drawsNow && this.touches.size <= 1) {
      const atEnd = this.draw.nearFreeEnd(e.clientX, e.clientY);
      const over = this.pick(e.clientX, e.clientY, e.pointerType === "touch");
      // Near a free end but on something (a car, the line's last piece): a press there, as ever, unless it moves
      // (then it draws from the end: see the press's `draws`).
      if (atEnd && over) drawsFromEnd = true;
      else if ((atEnd || !over) && this.draw.begin(e.clientX, e.clientY)) {
        this.game.controls.enabled = false;
        this.mode = { kind: "draw-track", pointerId: e.pointerId };
        // On the ground, a tap (no line drawn) still does what a tap there does: deselect, or a double tap focuses.
        if (!atEnd) {
          this.hud.hideCards();
          this.clearSelection();
          this.floorDown = { id: e.pointerId, x: e.clientX, y: e.clientY, t: e.timeStamp };
        }
        return;
      }
    }
    let hit = this.pick(e.clientX, e.clientY, e.pointerType === "touch");
    // A lever found by a fingertip's slack, on a double tap's second tap: that's the floor's (it zooms), not the lever's.
    if (hit?.kind === "lever" && hit.slack !== undefined && !leverSlackOnPress(this.lastTap, { t: e.timeStamp, x: e.clientX, y: e.clientY })) hit = null;
    if (hit?.kind === "lever" && hit.slack !== undefined) hit.at = e.timeStamp;
    // Pressing on anything else puts the ready piece away.
    if (hit && this.armed) this.arm(null);
    // Track can only be picked up from close by, so a pan over a zoomed-out map never drags a piece away.
    // (While picking several, any track in view can be tapped.)
    // (Planning a route, a station or depot is tapped from any zoom.)
    // (And any track, from any zoom: a via point.)
    const place = !!this.onPickPlace && hit?.kind === "piece";
    // (Drawing, though, a line's body branches from any zoom: only taking hold of it needs to be close by. See `far`.)
    let far = false;
    // (A tap on a road that turns a turntable to it, as a lever's, is from any zoom (`deckRoadMeant`): only a tap,
    // though: from out of reach the piece isn't held or dragged, a drag there pans.)
    if (hit?.kind === "piece" && !this.picking && !place && !this.withinReach(hit.pieceId) && this.deckRoadMeant(hit)) hit = { ...hit, tapOnly: true };
    else if (hit?.kind === "piece" && !this.picking && !place && !this.withinReach(hit.pieceId)) {
      const p = this.drawsNow ? this.game.layout.getPiece(hit.pieceId) : undefined;
      if (p && branchesOff(p.type) && this.placeRules.fixedLabel(hit.pieceId) === null) far = true;
      else hit = null;
    }
    // (In Game mode, the town's houses only to move them about their town: a landmark not at all.)
    // (A grand project's site is moved by its own rule, by its city: `siteMove`.)
    if (hit?.kind === "prop" && ((this.placeRules.townHouse(hit.propId) && !movableBuilding(this.game.landscape, this.game.props.get(hit.propId)?.building)) || (this.placeRules.grandSite(hit.propId) && !this.siteMove) || !this.propHand.propWithinReach(hit.propId))) hit = null;
    if (hit?.kind === "road" && !this.propHand.roadWithinReach(hit.cell)) hit = null;
    const ground = this.groundAt(e.clientX, e.clientY) ?? new Vector3();
    // By a free end, on nothing that can be taken hold of from here after all: it draws straight away.
    if (!hit && drawsFromEnd && this.draw.begin(e.clientX, e.clientY)) {
      this.game.controls.enabled = false;
      this.mode = { kind: "draw-track", pointerId: e.pointerId };
      return;
    }
    // Planning a route: nothing is taken hold of, so the camera has every drag from its start, even one on a station
    // or a disc (handled as a floor tap: a tap there adds the place, see `onUp`).
    if (hit && this.onPickPlace) {
      this.floorDown = this.touches.size <= 1 ? { id: e.pointerId, x: e.clientX, y: e.clientY, t: e.timeStamp, press: hit } : null;
      return;
    }
    // A boat on the water (no piece or model there): a tap opens its card; a drag pans, as on the floor.
    // (Over the track or a dock's model too: a boat tied up at a landing lies over its jetty. Not over a train or a lever.)
    const boat = (!hit || hit.kind === "piece" || hit.kind === "depot") && !this.onPickPlace ? (this.boatAt?.(e.clientX, e.clientY) ?? -1) : -1;
    if (boat !== -1) {
      this.floorDown = this.touches.size <= 1 ? { id: e.pointerId, x: e.clientX, y: e.clientY, t: e.timeStamp, boat } : null;
      return;
    }
    if (!hit) {
      // Empty floor: the camera pans; a tap here deselects (but not the pieces being picked: Done lets them go), and a
      // double tap focuses on that spot.
      // (Planning a route, the engine's card stays: Done ends it.)
      // (Deselected on the tap, in `onUp`, not as the finger goes down: a pan or a pinch that starts on bare map keeps
      // the card open, so a player can pinch out to see where a selected train is going.)
      this.floorDown = this.touches.size <= 1 ? { id: e.pointerId, x: e.clientX, y: e.clientY, t: e.timeStamp, deselect: !this.picking && !this.onPickPlace } : null;
      return;
    }
    this.game.controls.enabled = false;
    const press: Extract<Mode, { kind: "press" }> = { kind: "press", press: hit, pointerId: e.pointerId, pointerType: e.pointerType, x: e.clientX, y: e.clientY, ground, add: e.shiftKey, draws: drawsFromEnd };
    // Drawing, on a line's body (a plain straight, a large curve or a switch, not one of the map's own): a drag
    // branches off it.
    if (this.drawsNow && !drawsFromEnd && !this.picking && hit.kind === "piece" && this.placeRules.fixedLabel(hit.pieceId) === null) {
      const p = this.game.layout.getPiece(hit.pieceId);
      if (p && branchesOff(p.type)) {
        press.branch = hit.pieceId;
        press.across = this.screenAcross(ground, p.pose.heading);
        press.far = far;
      }
    }
    // Out of reach, a press on a line's body only branches: a drag that doesn't leave the line pans, as on the floor.
    if (far && press.branch === undefined) {
      this.mode = { kind: "idle" };
      this.game.controls.enabled = true;
      return;
    }
    this.mode = press;
    this.armHold(press, e.timeStamp);
    this.armPin(press, e.timeStamp);
  }

  /**
   * Does a drag that starts on `press` move it, rather than pan the view (see `dragMoves`: on touch, only what's
   * selected)? Picking several, only a picked piece moves. Cargo is never selected: a mouse drags it off its pile or
   * wagon straight away, a finger rests on it first (see `armHold`), so a pan that starts on a pile pans.
   */
  private dragsWhatsPressed(press: Press, pointerType: string): boolean {
    // Planning a route, nothing moves: any drag pans (a tap adds a stop).
    if (this.onPickPlace) return false;
    switch (press.kind) {
      case "piece":
        if (press.tapOnly) return false;
        if (this.picking) return this.picked.has(press.pieceId);
        return dragMoves("piece", press.pieceId === this.selectedPiece, pointerType);
      case "car":
        return dragMoves("car", this.selectedCar !== -1 && this.game.sim.findCar(press.carId)?.train === this.game.sim.findCar(this.selectedCar)?.train, pointerType);
      case "depot":
        return dragMoves("depot", press.depotId === this.trainHand.selectedDepot, pointerType);
      case "prop":
        // (A town's house or a grand project's site in Game mode is never selected: a finger rests on it to pick it up,
        // a mouse drags it.)
        // (A site still being placed, before it's paid for: any drag on it moves it, a finger needn't rest.)
        if (press.propId === this.sitePending) return true;
        if (this.placeRules.townHouse(press.propId) || this.placeRules.grandSite(press.propId)) return pointerType === "mouse";
        return dragMoves("prop", press.propId === this.propHand.selectedProp, pointerType);
      case "road":
        // (A town's street, like its houses, is never selected: a finger rests on it, a mouse drags it.)
        if (this.roads.townStreet(press.cell)) return pointerType === "mouse";
        return dragMoves("road", press.cell === this.roads.selected, pointerType);
      case "cargo":
        return dragMoves("cargo", false, pointerType);
      case "signal":
        // (Its card open, or a mouse: a drag moves it. Else a drag pans: a finger rests on it for its card.)
        return press.markId === this.selectedMark || pointerType === "mouse";
      default:
        return true;
    }
  }

  private onMove(e: PointerEvent): void {
    // A floor press that has moved past the slop is a drag (the camera's), not a tap, wherever it's let go. (Every point
    // the pointer passed since the last event: a busy frame can't hide an out-and-back drag.)
    const f = this.floorDown;
    if (f && f.id === e.pointerId && !f.moved) {
      const slop = dragSlop(e.pointerType);
      const pts = e.getCoalescedEvents?.() ?? [];
      for (const p of pts.length ? pts : [e]) {
        if (Math.hypot(p.clientX - f.x, p.clientY - f.y) >= slop) {
          f.moved = true;
          break;
        }
      }
    }
    const m = this.mode;
    if (m.kind === "idle" && this.landCursor && e.pointerType === "mouse" && e.target === this.game.canvas) this.showSquare(this.squareAt(e.clientX, e.clientY));
    // Nothing in hand, the mouse over a signal: it's lit (a click opens it).
    if (m.kind === "idle" && e.pointerType === "mouse" && !this.floorDown && !this.signals.signalReady && !this.carrying && !this.roadReady) this.signals.hoverMark(e.clientX, e.target === this.game.canvas ? e.clientY : null);
    // With the Signal tool, its preview follows the mouse: where a click puts a signal, and which way it faces.
    if (m.kind === "idle" && this.signals.signalReady && e.pointerType === "mouse" && !this.floorDown) {
      if (e.target !== this.game.canvas || this.hud.isOverTray(e.clientX, e.clientY)) this.signals.hideHover();
      else this.signals.hover(e.clientX, e.clientY);
    }
    // A ready road's outline follows the mouse (not while the camera's being dragged).
    if (m.kind === "idle" && this.roadReady && e.pointerType === "mouse" && !this.floorDown) {
      const off = e.target !== this.game.canvas || this.hud.isOverTray(e.clientX, e.clientY);
      this.roads.update(this.roadReady.drag, off ? -1 : this.squareAt(e.clientX, e.clientY), off);
    }
    // A carried piece's ghost follows the mouse over the map (not while the camera's being dragged), worked out as a
    // held piece is: the same path as a drag's moves.
    // (While the camera's dragged, only where the mouse is: the ghost's placed again as the view moves, see `tick`.)
    if (m.kind === "idle" && this.carrying && e.pointerType !== "touch" && this.floorDown) this.carryAt = e.target === this.game.canvas ? { x: e.clientX, y: e.clientY } : null;
    if (m.kind === "idle" && this.carrying && e.pointerType !== "touch" && !this.floorDown) {
      this.carryAt = e.target === this.game.canvas ? { x: e.clientX, y: e.clientY } : null;
      if (this.carriedThing) this.showCarriedThing(this.carryAt);
      else if (this.carryAt) this.showPreview(e.clientX, e.clientY);
      else if (this.preview?.ghost.visible) {
        this.preview.ghost.visible = false;
        this.game.invalidate();
      }
    }
    // The twisting finger only turns what's held.
    const tw = this.twist;
    if (tw && tw.id === e.pointerId) {
      tw.x = e.clientX;
      tw.y = e.clientY;
      this.applyTwist();
      return;
    }
    if (this.vetoPin(e)) return;
    if (m.kind === "idle" || m.pointerId !== e.pointerId) return;
    if (tw) {
      // The holding finger moved: the piece goes with it, and turns as the line between the fingers does.
      this.updateDrag(e.clientX, e.clientY);
      this.applyTwist();
      return;
    }
    if (m.kind === "erase") {
      this.eraseHand.sweep(m, e);
      return;
    }
    if (m.kind === "signal-run") {
      for (const c of coalesced(e)) this.signals.run(m, c.clientX, c.clientY);
      return;
    }
    if (this.vetoHold(e)) return;
    if (m.kind === "draw-track") {
      this.feelBranch(e);
      this.updateDrawFrom(e);
      return;
    }
    const still = this.heldStill;
    if (still && still.pointerId === e.pointerId && Math.hypot(e.clientX - still.x, e.clientY - still.y) >= HOLD_SLOP) this.heldStill = null;
    if (m.kind === "press") {
      const travel = Math.hypot(e.clientX - m.x, e.clientY - m.y);
      if (m.pin) {
        // A lever pressed: a finger that strays before the pin's time is a tap (if it's let go near) or a pan, not a pin.
        const pin = m.pin;
        for (const c of coalesced(e)) {
          const at = c.timeStamp - pin.t;
          if (at < PIN_HOLD_MS && Math.hypot(c.clientX - m.x, c.clientY - m.y) >= HOLD_SLOP) pin.strayedAt ??= at;
        }
        if (pin.strayedAt !== null) {
          clearTimeout(pin.timer);
          m.pin = undefined;
        }
      }
      if (m.hold) {
        // Waiting to see if it's a hold: by the moves' own times (a slow phone delivers them late), each one since the
        // last (the browser may have run several into this event).
        const h = m.hold;
        let at = e.timeStamp - h.t;
        for (const c of coalesced(e)) {
          at = c.timeStamp - h.t;
          if (h.strayedAt === null && this.strayed(m, c.clientX - m.x, c.clientY - m.y)) h.strayedAt = at;
        }
        const outcome = decideHold(h.strayedAt, at, this.touches.size);
        // Still waiting, or held and not moved yet (the timer's frame picks it up; a held train waits for a move).
        if (outcome === "wait" || (outcome === "hold" && h.strayedAt === null)) return;
        clearTimeout(h.timer);
        m.hold = undefined;
        if (outcome === "hold") {
          // Rested long enough before it moved (the timer ran late, or a held train starts moving): picked up now.
          if (!h.armed) this.holdCue();
          if (!this.startDrag(m)) return;
          this.updateDrag(e.clientX, e.clientY);
          return;
        }
      } else if (travel < dragSlop(m.pointerType)) return;
      // Drawing, and it moved off a line's body: a branch off it (a long press, above, picked the piece up instead).
      if (m.branch !== undefined && this.drawsNow && this.touches.size <= 1) {
        if (this.draw.beginBranch(m.x, m.y, m.branch)) {
          this.clearSelection();
          this.game.controls.enabled = false;
          this.mode = { kind: "draw-track", pointerId: m.pointerId };
          this.feelBranch(e);
          this.updateDrawFrom(e);
        } else {
          this.mode = { kind: "idle" };
          this.game.controls.enabled = true;
        }
        return;
      }
      // Drawing, and it moved: a line from the free end it started by, not a drag of what's there.
      if (m.draws && this.drawsNow && this.draw.begin(m.x, m.y)) {
        this.game.controls.enabled = false;
        this.mode = { kind: "draw-track", pointerId: m.pointerId };
        this.updateDrawFrom(e);
        return;
      }
      if (!this.dragsWhatsPressed(m.press, m.pointerType)) {
        // Select first: a drag that starts on anything placed that isn't selected (a piece, a train, an industry, a
        // prop, a road) pans the view, like the floor, so panning over a busy map never moves something by accident.
        // Tap it to select it, then drag it (or, on touch, rest a finger on it: see armHold). The camera picks the
        // gesture up from here.
        this.mode = { kind: "idle" };
        this.game.controls.enabled = true;
        return;
      }
      if (!this.startDrag(m)) return;
    }
    this.updateDrag(e.clientX, e.clientY);
  }

  /**
   * A press becomes a drag of what's pressed (a piece, the industry, a train, cargo, a prop, a road). False, and back to
   * idle with the camera free, if what's pressed doesn't move (a station, a lever, a road that won't come up).
   */
  private startDrag(m: Extract<Mode, { kind: "press" }>): boolean {
    const idle = () => {
      this.mode = { kind: "idle" };
      this.game.controls.enabled = true;
      return false;
    };
    // Stations and depots are part of the map and stay put (but the starter map's lumber yard and sawmill: `movableMapDepot`).
    if (m.press.kind === "piece" && this.placeRules.fixedLabel(m.press.pieceId) && !this.placeRules.movesAsPlaced(m.press.pieceId)) return idle();
    // Track with a train on it stays put: lifted, it would derail the train (a turntable carrying an engine, say).
    const lifts = m.press.kind === "piece" ? (this.picking ? (this.picked.has(m.press.pieceId) ? this.groupHand.pickedWithRisers() : []) : [m.press.pieceId]) : m.press.kind === "depot" ? [this.placeRules.movableIndustry(m.press.depotId)] : [];
    if (lifts.some((id) => id !== -1 && this.game.sim.pieceOccupied(id))) {
      this.hud.toast(TRAIN_ON_TRACK);
      return idle();
    }
    // (A train lift going to its other end, empty: picked up, it would leave its ride mid-way.)
    if (lifts.some((id) => id !== -1 && !this.game.sim.liftFree(id))) {
      this.hud.toast(liftHeldMessage(false));
      return idle();
    }
    if (m.press.kind === "piece" && this.picking) {
      // Picking: a drag on a picked piece moves them all; anywhere else it pans (so a pan never breaks the group).
      if (!this.picked.has(m.press.pieceId)) return idle();
      this.groupHand.beginGroupMove(m.press.pieceId, m.pointerId, m.x, m.y);
    } else if (m.press.kind === "piece") this.beginPieceMove(m.press.pieceId, m.pointerId, m.ground);
    else if (m.press.kind === "depot" && this.placeRules.movableIndustry(m.press.depotId) !== -1) this.beginPieceMove(this.placeRules.movableIndustry(m.press.depotId), m.pointerId, m.ground);
    else if (m.press.kind === "cargo") this.trainHand.beginCargoDrag(m.press.slot, m.press.cargo, m.pointerId);
    else if (m.press.kind === "prop") this.propHand.beginPropMove(m.press.propId, m.pointerId, m.ground);
    else if (m.press.kind === "signal") {
      const id = m.press.markId;
      this.clearSelection();
      this.hud.hideCards();
      this.mode = this.signals.drag(m.pointerId, id);
    }
    else if (m.press.kind === "road") {
      const drag = this.roads.pickUp(m.press.cell);
      if (!drag) return idle();
      this.mode = { kind: "drag-road", pointerId: m.pointerId, drag, overTray: false };
      this.onPickup?.();
    } else if (m.press.kind === "car") {
      this.trainHand.beginTrainPickup(m.press.carId, m.pointerId);
      if (this.mode.kind === "idle") return false;
    } else return idle();
    return true;
  }

  /**
   * On touch, a press on something that isn't selected but a long press would pick up: wait to see whether the finger
   * rests (a hold) or moves (a pan). The cue that it's been picked up is the thing lifting under the finger, and a short
   * buzz where the phone has one.
   */
  private armHold(m: Extract<Mode, { kind: "press" }>, t: number): void {
    // (Out of reach, a line's body is only branched off: see `far`. A road tapped to turn a deck, only tapped.)
    if (m.far || (m.press.kind === "piece" && m.press.tapOnly)) return;
    const k = m.press.kind;
    // (A town's house in Game mode is picked up as a piece is: a finger resting on it; a grand project's site too.)
    // (And a town's street, as its houses: issue #18.)
    const house = (m.press.kind === "prop" && (this.placeRules.townHouse(m.press.propId) || this.placeRules.grandSite(m.press.propId))) || (m.press.kind === "road" && this.roads.townStreet(m.press.cell));
    const target = k === "piece" || k === "car" || k === "depot" || k === "cargo" ? k : house || k === "signal" ? "piece" : null;
    // Drawing, on a line's body: a drag draws a branch, so a long press (a mouse's too) is how the piece is picked up.
    // (Never while planning a route: then a press draws nothing, `drawsNow`, and a hold picks nothing up.)
    const branch = this.drawsNow && m.branch !== undefined;
    if (!branch && (!target || this.onPickPlace || !holdPicksUp(target, m.pointerType) || this.dragsWhatsPressed(m.press, m.pointerType))) return;
    // Drawing is its own tool: a finger resting there neither picks anything up nor starts a line (Rail and road's).
    // (But a town's house, which no line is drawn from, lifts as it does with drawing off.)
    if (this.drawing && !branch && !house) return;
    if (m.press.kind === "piece" && (this.picking || (this.placeRules.fixedLabel(m.press.pieceId) && !this.placeRules.movesAsPlaced(m.press.pieceId)))) return;
    if (m.press.kind === "depot" && this.placeRules.movableIndustry(m.press.depotId) === -1) return;
    m.hold = { timer: window.setTimeout(() => this.holdFired(m), HOLD_MS), t, strayedAt: null };
    this.holdFrom = t;
  }

  /** When (event time) the last press that may become a hold came down, till the gesture ends: see `beginTwist`. */
  private holdFrom: number | null = null;

  /**
   * A press on a switch's lever (or its semaphore), with a finger or a mouse: if it rests `PIN_HOLD_MS`, the switch is
   * pinned (or unpinned), and letting go doesn't flip it as well; a tap still flips it. Decided as a pickup's hold is,
   * by when things happened (see `pinFired`, `vetoPin`). Not a signal's lever, nor a deck's (they've nothing to pin),
   * and never while planning a route (a press there is a floor tap: nothing comes to this).
   */
  private armPin(m: Extract<Mode, { kind: "press" }>, t: number): void {
    if (m.press.kind !== "lever" || m.press.road || this.onPickPlace || !pressPins(m.press.slack)) return;
    const piece = this.game.layout.getPiece(m.press.pieceId);
    const def = piece && getPieceDef(piece.type, piece.flipped);
    if (!def?.isSwitch || def.gated || def.signal) return;
    m.pin = { timer: window.setTimeout(() => this.pinFired(m), PIN_HOLD_MS), t, strayedAt: null };
  }

  /** The pin's time is up: a frame on (moves a slow phone queued are seen first), pin it, if the press still rests. */
  private pinFired(m: Extract<Mode, { kind: "press" }>): void {
    requestAnimationFrame(() => {
      const pin = m.pin;
      if (this.mode !== m || !pin || m.press.kind !== "lever") return;
      if (decideHold(pin.strayedAt, performance.now() - pin.t, this.touches.size, PIN_HOLD_MS) !== "hold") return;
      m.pin = undefined;
      if (m.hold) clearTimeout(m.hold.timer);
      // The press is used up: letting go doesn't flip it as well.
      this.mode = { kind: "idle" };
      this.game.controls.enabled = true;
      const hints = this.pinHint.state();
      const said = this.togglePin(m.press.pieceId);
      this.pinUnsure = { pointerId: m.pointerId, t: pin.t, x: m.x, y: m.y, pieceId: m.press.pieceId, corner: m.press.corner, hints, said };
    });
  }

  /**
   * Pinned by the pin's timer, before any move had been seen: a slow phone may deliver the moves of a pan (or the lift
   * of a tap) only now. Settled (null) by the first move from after the pin's time.
   */
  private pinUnsure: { pointerId: number; t: number; x: number; y: number; pieceId: number; corner?: number; hints: PinHintState; said: string | null } | null = null;

  /**
   * A pin the late moves or lift undid (`pinUnsure`): unpinned, quietly, and what it said taken back (its toast, and
   * the hints as they were), so the tap it really was says how to pin if that's still to say.
   */
  private undoPin(u: NonNullable<Interaction["pinUnsure"]>): void {
    this.togglePin(u.pieceId, false);
    this.pinHint.restore(u.hints);
    if (u.said) this.hud.withdrawToast(u.said);
  }

  /** True if late moves showed a pin was really a pan: it's unpinned again (the view has the gesture from here). */
  private vetoPin(e: PointerEvent): boolean {
    const u = this.pinUnsure;
    if (!u || u.pointerId !== e.pointerId) return false;
    for (const c of coalesced(e)) {
      const at = c.timeStamp - u.t;
      if (at >= PIN_HOLD_MS) break;
      if (undoesHold(at, Math.hypot(c.clientX - u.x, c.clientY - u.y), false, PIN_HOLD_MS)) {
        this.pinUnsure = null;
        this.undoPin(u);
        return true;
      }
    }
    if (e.timeStamp - u.t >= PIN_HOLD_MS) this.pinUnsure = null;
    return false;
  }

  /** The pinning hints (how to, what a pin does, unpinned). */
  private readonly pinHint = new PinHint();

  /**
   * Once on this device, before any pin: how to pin a switch (a lever was tapped, or a routed train threw a switch in
   * view: see `Game.onThrownInView`).
   */
  hintPinHow(): void {
    const how = this.pinHint.how();
    if (how) this.hud.toast(how, false, 4200);
  }

  /**
   * Pin a switch, or unpin it (`cue`: a buzz, and a toast: the first time ever it's pinned, what pinning does; each
   * unpin, "Unpinned"): its peg shows or goes and its burned chevrons change colour (red when pinned); it's saved.
   */
  private togglePin(pieceId: number, cue = true): string | null {
    const g = this.game;
    const on = !g.layout.isPinned(pieceId);
    g.layout.setPinned(pieceId, on);
    g.switchesChanged();
    this.onSwitched?.();
    if (!cue) return null;
    this.holdCue();
    const hint = this.pinHint.next(on);
    if (hint) this.hud.toast(hint, false, on ? 4200 : 1400);
    return hint;
  }

  /** The hold's buzz a frame on, if `still()` says the pickup still stands then. */
  private holdCueIf(still: () => boolean): void {
    requestAnimationFrame(() => {
      if (still()) this.holdCue();
    });
  }

  /** The cue that something's been taken hold of: a short buzz where the phone has one (the lift is the rest). */
  private holdCue(): void {
    try {
      navigator.vibrate?.(15);
    } catch {
      // (Some browsers refuse it without a gesture of their own: the lift is cue enough.)
    }
  }

  /** Picked up with a hold and not moved since: letting go puts it back as it was (and selects it, as a tap would). */
  private heldStill: { pointerId: number; x: number; y: number; press: Press } | null = null;

  /**
   * The hold's time is up. Not decided here and now: moves the browser has queued (a slow phone) are seen first, a
   * frame on, and they say whether the finger had already strayed (a pan) before the time was up.
   */
  private holdFired(m: Extract<Mode, { kind: "press" }>): void {
    requestAnimationFrame(() => {
      const h = m.hold;
      if (this.mode !== m || !h || h.armed) return;
      const outcome = decideHold(h.strayedAt, performance.now() - h.t, this.touches.size);
      if (outcome !== "hold") return;
      // A signal: a long press opens its card (signals spec §4); a drag then moves it.
      if (m.press.kind === "signal") {
        m.hold = undefined;
        this.selectMark(m.press.markId);
        this.mode = { kind: "idle" };
        this.game.controls.enabled = true;
        this.holdCueIf(() => true);
        return;
      }
      // A train is picked up once the finger moves: let go here and it's selected, still running, as it was.
      if (m.press.kind === "car") {
        h.armed = true;
        this.holdCueIf(() => this.mode === m && !!m.hold?.armed);
        return;
      }
      m.hold = undefined;
      if (!this.startDrag(m)) return;
      this.heldStill = { pointerId: m.pointerId, x: m.x, y: m.y, press: m.press };
      this.heldUnsure = { pointerId: m.pointerId, x: m.x, y: m.y, t: h.t, press: m };
      this.updateDrag(m.x, m.y);
      // (The buzz waits a frame: moves a slow phone delivers late may yet undo the pickup, and it shouldn't buzz then.)
      const drag = this.mode;
      this.holdCueIf(() => this.mode === drag);
    });
  }

  /**
   * Picked up by the hold's timer, before any move had been seen: a slow phone may deliver the moves of a pan only now.
   * If the first moves to come say the finger had strayed before the hold's time was up, it was a pan: put it back.
   * Settled (null) by the first move from after that time.
   */
  private heldUnsure: { pointerId: number; x: number; y: number; t: number; press: Extract<Mode, { kind: "press" }> } | null = null;

  /**
   * A branch waiting for its way: the moves a slow phone ran together into this event, in order, so the switch faces
   * the way the finger set off (see `DrawHand.feel`), on the event that starts the branch as on every one after.
   */
  private feelBranch(e: PointerEvent): void {
    if (this.draw.branchPending) for (const c of coalesced(e)) this.draw.feel(c.clientX, c.clientY);
  }

  /** Has a press's finger strayed from where it came down (a pan; drawing, on a line's body, a branch): see `armHold`. */
  private strayed(m: Extract<Mode, { kind: "press" }>, dx: number, dy: number): boolean {
    return m.branch !== undefined && this.drawsNow ? branchStrayed(dx, dy, m.across) : Math.hypot(dx, dy) >= HOLD_SLOP;
  }

  /** The screen's unit normal to a line through world point `at` running at `heading` (for `branchStrayed`), or undefined. */
  private screenAcross(at: Vector3, heading: number): [number, number] | undefined {
    const cam = this.game.camera;
    const a = at.clone().project(cam);
    const b = new Vector3(at.x + Math.cos(heading) * 50, at.y, at.z + Math.sin(heading) * 50).project(cam);
    // (Screen y runs down; the normal's sign doesn't matter.)
    const dx = b.x - a.x;
    const dy = -(b.y - a.y);
    const r = this.game.canvas.getBoundingClientRect();
    const sx = (dx * r.width) / 2;
    const sy = (dy * r.height) / 2;
    const l = Math.hypot(sx, sy);
    return l < 1e-6 ? undefined : [-sy / l, sx / l];
  }

  /** True if the late moves undid a pickup that was really a pan (the view takes the gesture from here). */
  private vetoHold(e: PointerEvent): boolean {
    const u = this.heldUnsure;
    if (!u || u.pointerId !== e.pointerId) return false;
    for (const c of coalesced(e)) {
      const at = c.timeStamp - u.t;
      if (at >= HOLD_MS) break;
      // (Drawing, on a line's body: a few pixels across it is enough, and it was a branch, not a pan.)
      const strayed = at < HOLD_MS && this.strayed(u.press, c.clientX - u.x, c.clientY - u.y);
      if (strayed || undoesHold(at, Math.hypot(c.clientX - u.x, c.clientY - u.y), false)) {
        this.heldUnsure = null;
        this.heldStill = null;
        this.cancel();
        const b = u.press.branch;
        if (b !== undefined && this.drawsNow && this.touches.size <= 1 && this.draw.beginBranch(u.x, u.y, b)) {
          this.clearSelection();
          this.game.controls.enabled = false;
          this.mode = { kind: "draw-track", pointerId: e.pointerId };
          this.feelBranch(e);
          this.updateDrawFrom(e);
        }
        return true;
      }
    }
    if (e.timeStamp - u.t >= HOLD_MS) this.heldUnsure = null;
    return false;
  }

  private onUp(e: PointerEvent): void {
    const right = this.rightDown;
    if (right && right.id === e.pointerId) {
      this.rightDown = null;
      if (this.carrying && Math.hypot(e.clientX - right.x, e.clientY - right.y) < dragSlop(e.pointerType)) this.arm(null);
    }
    const f = this.floorDown;
    if (f && f.id === e.pointerId) {
      this.floorDown = null;
      // A tap is a press that stays put (a finger wobbles more than a mouse), let go within FLOOR_TAP_MS: a slow phone,
      // or a careful child, takes its time.
      const still = !f.moved && Math.hypot(e.clientX - f.x, e.clientY - f.y) < dragSlop(e.pointerType);
      // A press on bare map let go where it went down (no pan, no pinch: a second finger drops `floorDown`), however
      // long it rested: what's selected is let go and its card closed.
      if (f.deselect && still && this.touches.size <= 1) {
        this.hud.hideCards();
        this.clearSelection();
      }
      if (still && e.timeStamp - f.t < FLOOR_TAP_MS && this.touches.size <= 1) {
        // A boat: its card.
        if (f.boat !== undefined) {
          this.clearSelection();
          this.onBoatTap?.(f.boat);
          this.lastTap = null;
          return;
        }
        // Planning, on a place (or a disc, or a train at its station): that's the tap.
        if (f.press) {
          this.tap(f.press);
          this.lastTap = null;
          return;
        }
        const ground = this.groundAt(e.clientX, e.clientY);
        if (f.signal && this.signals.signalReady) {
          this.signals.placeAt(e.clientX, e.clientY);
          this.lastTap = null;
          return;
        }
        if (f.road && this.roadReady) {
          const r = this.roadReady;
          this.roads.update(r.drag, this.squareAt(e.clientX, e.clientY), false);
          this.roads.drop(r.drag, false);
          r.drag = this.roads.begin(r.item.piece, r.drag.held, r.item.auto);
          this.lastTap = null;
          return;
        }
        if (f.carry && this.carriedThing) {
          this.placeCarriedThing(e.clientX, e.clientY);
          this.lastTap = null;
          return;
        }
        if (f.carry && this.carried) {
          // Carried: one goes down where it's shown (or is refused, saying why), and the next follows the mouse.
          this.hidePreview();
          this.placeArmedAt(e.clientX, e.clientY);
          if (this.carried) this.showPreview(e.clientX, e.clientY);
          this.lastTap = null;
          return;
        }
        if (f.ghost) {
          // On the waiting piece: put it down where it waits.
          // (Mirrored as shown: turning on as the curve it meets, or as Flip left it.)
          const at = this.previewAt?.clone().project(this.game.camera);
          const r = this.game.canvas.getBoundingClientRect();
          const shown = this.preview?.flipped;
          this.hidePreview();
          if (at) this.placeArmedAt(r.left + ((at.x + 1) / 2) * r.width, r.top + ((1 - at.y) / 2) * r.height, shown);
          this.lastTap = null;
          return;
        }
        // Anywhere else: the ready piece is put away (that's all the tap does, if one was ready).
        if (this.armed) {
          this.arm(null);
          this.lastTap = null;
        } else if (this.onPickPlace) {
          this.lastTap = null;
          // Planning, a tap on a yard's ground or a town's: that place (its station), or what it needs first.
          if (ground) this.planAt(ground.x, ground.z);
        }
        else if (ground && this.onFloorTap?.(ground, e.clientX, e.clientY)) this.lastTap = null;
        else if (this.noteTap(e) && ground) this.game.director.focus(ground, 260);
      } else this.lastTap = null;
    }
    // Pinned by the pin's timer, but the lever was let go before its time (its lift delivered late): a tap after all.
    const pinned = this.pinUnsure;
    if (pinned && pinned.pointerId === e.pointerId) {
      this.pinUnsure = null;
      if (undoesHold(e.timeStamp - pinned.t, 0, true, PIN_HOLD_MS)) {
        this.undoPin(pinned);
        this.tap({ kind: "lever", pieceId: pinned.pieceId, ...(pinned.corner ? { corner: pinned.corner } : {}) });
      }
      return;
    }
    // The twisting finger lifted: the first still holds.
    if (this.twist?.id === e.pointerId) {
      this.endTwist();
      return;
    }
    const m = this.mode;
    if (m.kind === "idle" || m.pointerId !== e.pointerId) return;
    this.twist = null;
    this.holdFrom = null;
    this.game.controls.enabled = true;
    const still = this.heldStill;
    const unsure = this.heldUnsure;
    this.heldStill = null;
    this.heldUnsure = null;
    if (still && unsure && unsure.pointerId === e.pointerId && undoesHold(e.timeStamp - unsure.t, 0, true) && m.kind !== "press") {
      // Picked up by the timer, but the finger was lifted before the hold's time (its lift delivered late): a tap.
      this.cancel();
      this.tap(still.press);
      return;
    }
    if (still && still.pointerId === e.pointerId && m.kind !== "press") {
      // Held and let go without moving: back where it was (a drop would snap it to the nearest free end), and selected.
      // (Selected only: held on a turntable's deck or a lift's platform, it isn't turned or sent as well.)
      this.cancel();
      const p = still.press;
      this.tap(p.kind === "piece" && p.deck ? { kind: "piece", pieceId: p.pieceId } : p);
      return;
    }
    if (m.kind === "press") {
      if (m.hold) clearTimeout(m.hold.timer);
      if (m.pin) clearTimeout(m.pin.timer);
      this.mode = { kind: "idle" };
      // Rested on a lever its whole time, let go before the timer's frame came round (a slow phone): a pin, not a flip.
      if (m.pin && m.press.kind === "lever" && decideHold(m.pin.strayedAt, e.timeStamp - m.pin.t, this.touches.size, PIN_HOLD_MS) === "hold") {
        this.togglePin(m.press.pieceId);
        return;
      }
      // Out of reach, a line's body only branches (see `far`): a tap or a long press there that drew no branch is one
      // on the floor, as with Draw off (it lets go of what's selected), not one on the piece (QA: it opened the piece's
      // card from 4 m off, and a long press left it open).
      if (m.far) {
        this.lastTap = null;
        if (!this.picking) {
          this.hud.hideCards();
          this.clearSelection();
        }
        return;
      }
      // (Cargo is tapped again and again, a unit a tap: never a double tap.)
      // (A lever taken by a fingertip's slack is a tap on the grass too: a second tap there zooms. See `onCanvasDown`.)
      if (m.press.kind === "lever" && m.press.slack !== undefined) {
        this.noteTap(e);
        // (Resting there longer than a tap: a finger on the grass, not a tap on the lever. See `slackTapThrows`.)
        if (!slackTapThrows(e.timeStamp - (m.press.at ?? e.timeStamp))) return;
      }
      if (m.press.kind !== "lever" && m.press.kind !== "cargo" && this.noteTap(e)) this.focusOn(m.press);
      else this.tap(m.press, m.add);
      return;
    }
    if (m.kind === "erase") {
      this.mode = { kind: "idle" };
      this.eraseHand.commit(m);
      return;
    }
    if (m.kind === "signal-run") {
      this.signals.endRun(m, e.clientX, e.clientY);
      return;
    }
    if (m.kind === "draw-track") {
      this.game.director.setEdgePointer(null);
      this.mode = { kind: "idle" };
      this.draw.end();
    } else if (m.kind === "drag-piece") this.dropPiece(m);
    else if (m.kind === "drag-group") this.groupHand.dropGroup(m);
    else if (m.kind === "drag-prop") this.propHand.dropProp(m);
    else if (m.kind === "drag-road") {
      this.game.director.setEdgePointer(null);
      this.mode = { kind: "idle" };
      this.roads.drop(m.drag);
    } else if (m.kind === "drag-scenery") this.propHand.dropScenery(m);
    else if (m.kind === "drag-cargo") this.trainHand.dropCargo(m, e.clientX, e.clientY);
    else if (m.kind === "drag-signal") this.signals.drop(m);
    else this.trainHand.dropTrain(m);
  }

  private floorDown: { id: number; x: number; y: number; t: number; deselect?: boolean; ghost?: boolean; road?: boolean; signal?: boolean; carry?: boolean; press?: Press; moved?: boolean; boat?: number } | null = null;

  private somethingSelected(): boolean {
    return this.selectedPiece !== -1 || this.propHand.selectedProp !== -1 || this.selectedCar !== -1 || this.trainHand.selectedDepot !== -1 || this.propHand.selectedScenery !== null;
  }
  private lastTap: TapRecord | null = null;

  /** Record a tap; true when it completes a double tap (which then starts afresh). */
  private noteTap(e: PointerEvent): boolean {
    const now = { t: e.timeStamp, x: e.clientX, y: e.clientY };
    const double = isDoubleTap(this.lastTap, now);
    this.lastTap = double ? null : now;
    return double;
  }

  /** Double tap on a piece or car: glide the camera to frame it. */
  private focusOn(p: Press): void {
    const g = this.game;
    if (p.kind === "piece") {
      const c = pieceCentre(g.layout, p.pieceId);
      const piece = g.layout.getPiece(p.pieceId);
      g.director.focus(new Vector3(c.x, piece?.y ?? 0, c.z), 180);
    } else if (p.kind === "prop") {
      const prop = g.props.get(p.propId);
      if (prop) g.director.focus(new Vector3(prop.x, prop.y, prop.z), 160);
    } else if (p.kind === "car") {
      const obj = g.trainView.carObject(p.carId);
      if (obj) g.director.focus(obj.position.clone(), 160);
    }
  }

  private cancel(): void {
    this.twist = null;
    this.holdFrom = null;
    this.game.director.setEdgePointer(null);
    this.hud.setRefusal(null);
    const m = this.mode;
    if (m.kind === "press" && m.hold) clearTimeout(m.hold.timer);
    if (m.kind === "press" && m.pin) clearTimeout(m.pin.timer);
    this.heldStill = null;
    this.heldUnsure = null;
    this.pinUnsure = null;
    this.game.controls.enabled = true;
    if (m.kind === "drag-signal") this.signals.letGo(m);
    if (m.kind === "signal-run") this.signals.clearRun(m);
    if (m.kind === "drag-piece") {
      this.dropHeld(m.ghost);
      if (m.pieceId !== -1 && m.from) this.game.layout.dropPiece(m.pieceId, m.from.pose, m.from.y);
      if (m.pieceId === -1) {
        // Let go of where it couldn't go: why, as a drop says it (then the game says it's back in the box).
        const why = letGoRefusal({ isNew: true, overTray: m.overTray, blocked: m.blocked }, (b) => m.hint || this.placeRules.blockMessage(b as PlaceBlock));
        if (why) this.hud.refuse(why);
        this.onTrayPieceDropped?.(false);
      }
      if (INDUSTRY_ROLE[m.type]) this.game.depotView.syncSites(this.game.economy, this.game.layout);
      this.treeKey = "";
      this.game.previewTrees(null);
      this.changed();
    } else if (m.kind === "drag-train") {
      this.game.scene.remove(m.ghost);
      disposeObject(m.ghost);
      if (m.origin) this.trainHand.placeTrain(m.cars, m.origin, false, true);
      else this.onTrayTrainDropped?.(false);
    } else if (m.kind === "drag-cargo") {
      this.game.scene.remove(m.ghost);
      this.game.depotView.dragging = null;
    } else if (m.kind === "drag-prop") {
      this.game.scene.remove(m.ghost);
      if (m.town && m.town.preview !== -1) this.game.previewProp(m.town.preview, null);
      this.propHand.propOutline.hide();
      this.game.propsChanged(-1);
    } else if (m.kind === "drag-scenery") {
      this.propHand.outlineScenery(m.scenery, 0, 0);
    } else if (m.kind === "drag-group") {
      this.groupHand.putGroupBack(m);
    } else if (m.kind === "drag-road") this.roads.cancel(m.drag);
    else if (m.kind === "draw-track") this.draw.cancel();
    else if (m.kind === "erase") this.eraseHand.show(null);
    this.mode = { kind: "idle" };
  }

  /** Drawing: the finger moved (or the view edge-panned under it). */
  /**
   * Drawing: the finger moved, through every point the browser ran into this event, in order. (Only the last, the line
   * was drawn from whichever moves got through on their own, and the same stroke laid other pieces when the page was
   * busier: QA, a branch drawn the same way laid 1 or 2 pieces.)
   */
  private updateDrawFrom(e: PointerEvent): void {
    const pts = coalesced(e);
    for (let i = 0; i < pts.length - 1; i++) this.draw.move(pts[i].clientX, pts[i].clientY, false);
    this.updateDraw(e.clientX, e.clientY);
  }

  private updateDraw(x: number, y: number): void {
    this.lastX = x;
    this.lastY = y;
    const r = this.game.canvas.getBoundingClientRect();
    // The bottom edge is the chips above the tray (Draw), not the tray: a line pulled down that far pans the view on
    // rather than ending hidden under the chips and the finger.
    const chipsTop = this.hud.chipsTop() - r.top;
    // A line started near the screen's edge doesn't pan the view until the finger has been clear of the edge once. The
    // edge band is narrower than for a held piece (a phone is narrow, and a line wants room to bend).
    this.game.director.setEdgePointer({ x: x - r.left, y: y - r.top, touch: this.lastPointerWasTouch, bottom: chipsTop, waitForExit: true, zone: this.lastPointerWasTouch ? 36 : 40 });
    this.draw.move(x, y);
  }

  // ---- taps -------------------------------------------------------------------------------------------------

  /**
   * Planning, a tap at a ground point that met no place itself: a yard there (its depot, a little past its edge), or a
   * town's square (its station). True if it was one of those (added, or said why not).
   */
  private planAt(x: number, z: number): boolean {
    const g = this.game;
    const yard = g.depotView.depotAt(x, z, 30);
    if (yard !== -1) {
      this.onPickPlace?.(yard);
      return true;
    }
    const cell = g.landscape.grid.cellAtWorld(x, z);
    const town = cell === -1 ? undefined : g.landscape.towns.find((t) => t.cells.includes(cell));
    return town ? this.planTown(town.id) : false;
  }

  /** Planning, a town tapped (its houses, its square): its station is the stop; none, it's said. */
  private planTown(townId: number): boolean {
    const g = this.game;
    const town = g.landscape.towns.find((t) => t.id === townId);
    if (!town) return false;
    const station = g.economy.allDepots().find((d) => d.role === "town" && d.townId === townId);
    if (station) this.onPickPlace?.(station.id);
    else this.onNoStation?.(`${town.name} needs a station first`);
    return true;
  }

  private tap(p: Press, add = false): void {
    const g = this.game;
    // Planning a route: a found secret (its site, or its halt) is a stop like any station, its halt's: picked, not its
    // card (a user, 2026-11-30: the Summit's halt couldn't be picked). One not found yet: what to do first, said.
    if (this.onPickPlace && (p.kind === "secret" || p.kind === "piece")) {
      const site = p.kind === "secret" ? g.landscape.secrets?.find((s) => s.id === p.secretId) : secretOfPiece(g.world, p.pieceId);
      if (p.kind === "secret" && !site) {
        this.onNoStation?.("Add its land and lay track up to it first: its halt is laid when the track reaches it");
        return;
      }
      if (site) {
        const halt = haltOfSite(g.world, site);
        const depot = halt === -1 ? undefined : g.economy.depotAtPiece(halt);
        if (depot) this.onPickPlace(depot.id);
        else this.onNoStation?.("Lay track up to it first: its halt is laid when the track reaches it");
        return;
      }
    }
    if (p.kind === "secret") {
      this.clearSelection();
      this.onSecretTap?.(p.secretId);
      return;
    }
    // A found secret's halt (the site and its track): its card.
    if (p.kind === "piece" && !this.picking && !add && this.onSecretTap) {
      const site = secretOfPiece(g.world, p.pieceId);
      if (site) {
        this.clearSelection();
        this.onSecretTap(site.id);
        return;
      }
    }
    if (p.kind === "signal") {
      this.signals.tapMark(p.markId);
      return;
    }
    if (p.kind === "route-stop") {
      this.onTapStopDisc?.(p.index);
      return;
    }
    if (p.kind === "route-insert") {
      this.onTapInsertDisc?.(p.after);
      return;
    }
    if (p.kind === "route-via") {
      this.onPickVia?.(p.pieceId);
      return;
    }
    // Planning a train's route: a station or depot tapped is a stop (see `onPickPlace`).
    if (this.onPickPlace) {
      // A train tapped: the station or depot it stands at (its engine's own station, the first stop of many a route).
      const standsAt = (carId: number) => {
        const t = g.sim.findCar(carId)?.train;
        for (const b of t?.bogies ?? []) {
          const d = g.economy.depotAtPiece(b.pieceId);
          if (d) return d;
        }
        return undefined;
      };
      // (A yard's pile of goods: that yard. A full forest yard is mostly logs: a tap on them did nothing, bug 2026-11-30.)
      const depot =
        p.kind === "depot"
          ? g.economy.depot(p.depotId)
          : p.kind === "piece"
            ? g.economy.depotAtPiece(p.pieceId)
            : p.kind === "car"
              ? standsAt(p.carId)
              : p.kind === "cargo"
                ? p.slot.kind === "pile"
                  ? g.economy.depot(p.slot.depotId)
                  : standsAt(p.slot.carId)
                : undefined;
      if (depot) {
        this.onPickPlace(depot.id);
        return;
      }
      // A town's house or shop: the town's station (the user, 2026-11-06: "click on the town/mill/etc").
      if (p.kind === "prop") {
        const prop = g.props.get(p.propId);
        if (prop?.town !== undefined && this.planTown(prop.town)) return;
        if (prop && this.planAt(prop.x, prop.z)) return;
      }
      // An old industry's ruin: not a stop till it's restored.
      if (p.kind === "piece" && [...g.ruins.values()].includes(p.pieceId)) {
        this.onNoStation?.("An old industry: restore it first, then it can be a stop");
        return;
      }
      // Track that's a yard's or a town's ground under a model passed through: that place.
      if (p.kind === "piece" && p.at && !g.economy.depotAtPiece(p.pieceId) && g.depotView.depotAt(p.at.x, p.at.z, 0) !== -1) {
        this.onPickPlace(g.depotView.depotAt(p.at.x, p.at.z, 0));
        return;
      }
      // Plain track: a via point, passed on the way to the next stop (see `onPickVia`).
      if (p.kind === "piece" && this.onPickVia?.(p.pieceId)) return;
      // Another train, out on the line: planning ends and its card opens, as a tap on it does (QA: it did nothing).
      const other = p.kind === "car" && g.sim.findCar(p.carId)?.train !== g.sim.findCar(this.selectedCar)?.train;
      if (!other) return;
      // (Anything else tapped while planning does nothing: the engine's card stays open, Done ends planning.)
      this.onLeavePlanning?.();
    }
    if (p.kind === "lever") {
      this.throwLever(p.pieceId, p.road, p.corner);
      return;
    }
    if (p.kind === "piece" && p.deck && !this.picking && !add) {
      // (Turntable controls: a tap toward one of its roads turns it there; on its hub, or along the road it lies on,
      // it steps round as before.)
      if (this.turnDeckToRoad(p)) return;
      this.throwLever(p.pieceId);
      return;
    }
    // (A tap on a road leading off a turntable, or on its pit by a road, turns the deck to it: a second tap, the deck
    // now lying along it, takes the road's piece as any tap does.)
    if (p.kind === "piece" && !this.picking && !add && this.turnDeckToRoad(p)) return;
    if (p.kind === "piece") {
      const depot = g.economy.depotAtPiece(p.pieceId);
      // (A cargo kit's depot, Sandbox's loaders and unloaders, has nothing to set: its piece is picked, as any kit's.)
      // (A town's station upgraded to a big station's kit still opens its town's card.)
      // (A metro stop opens its stop's card, with Show the line: its track is two levels down, out of sight.)
      const kitDepot = !!depot && !!kitOf(g.layout.getPiece(p.pieceId)!.type) && !g.economy.stationPieces.has(p.pieceId) && !g.economy.isMetro(depot) && depot.role !== "landing" && depot.role !== "slip" && depot.role !== "boatyard" && depot.role !== "shipyard";
      const ruin = this.ruinOf(p.pieceId);
      if (depot && !kitDepot) this.trainHand.openDepot(depot.id);
      else if (ruin !== -1 && this.onRuinTap) {
        this.clearSelection();
        this.onRuinTap(ruin);
      } else if (this.placeRules.fixedLabel(p.pieceId)) this.hud.toast(this.placeRules.fixedLabel(p.pieceId)!);
      else if (this.picking || add) this.groupHand.togglePick(p.pieceId);
      else this.selectPiece(p.pieceId);
      return;
    }
    if (p.kind === "depot") {
      this.trainHand.openDepot(p.depotId);
      return;
    }
    if (p.kind === "prop") {
      // (A site still being placed: a tap on it does nothing, its bar says what to do.)
      if (p.propId === this.sitePending) return;
      // (A town's house in Game mode isn't selected: a tap there opens its town's card.)
      if (this.placeRules.townHouse(p.propId) || this.placeRules.grandSite(p.propId)) {
        const station = this.placeRules.townStation(p.propId);
        if (station !== -1 && this.townCard) this.trainHand.openDepot(station);
        else {
          this.hud.hideCards();
          this.clearSelection();
        }
      } else this.propHand.selectProp(p.propId);
      return;
    }
    if (p.kind === "road" && this.roads.townStreet(p.cell)) {
      // (A town's street, like its houses, isn't selected: a tap there opens its town's card.)
      const town = streetTown(this.game.landscape, p.cell);
      const piece = town ? this.game.stations.get(town.id) : undefined;
      const station = piece === undefined ? -1 : (this.game.economy.depotAtPiece(piece)?.id ?? -1);
      this.clearSelection();
      if (station !== -1 && this.townCard) this.trainHand.openDepot(station);
      else this.hud.hideCards();
      return;
    }
    if (p.kind === "road") {
      this.clearSelection();
      this.roads.select(p.cell);
      return;
    }
    if (p.kind === "cargo") {
      // A tap on cargo moves it, if it can go somewhere by itself: from a pile onto a wagon standing beside it, or
      // from a wagon onto the pile of the depot it's at. Else it opens whatever it's on: its depot, or its wagon.
      const to = g.economy.tapTarget(p.slot);
      if (to && g.economy.moveCargo(p.slot, to)) {
        this.onPlaced?.(true);
        this.changed();
        return;
      }
      if (p.slot.kind === "pile") this.trainHand.openDepot(p.slot.depotId);
      else this.tap({ kind: "car", carId: p.slot.carId });
      return;
    }
    const found = g.sim.findCar(p.carId);
    if (!found) return;
    if (found.train.derailed) {
      const back = g.rerail(found.train.id);
      this.hud.toast(back === -1 ? "No track nearby to put it back on" : "Back on the rails");
      this.changed();
      return;
    }
    // A first tap on any car takes the whole train (its engine's card); once it's taken, a tap on one of its cars
    // opens that car's own card. A train with no engine (wagons left standing) opens the car's card at once.
    const taken = this.selectedCar !== -1 && g.sim.findCar(this.selectedCar)?.train === found.train;
    const engine = found.train.cars.find((c) => c.kind === "engine");
    const car = !taken && engine ? engine : found.train.cars[found.index];
    this.clearSelection();
    this.selectedCar = car.id;
    g.trainView.setSelected(car.id);
    g.invalidate();
    if (car.kind === "engine") this.hud.showEngineCard(car.lever, g.following === car.id, g.sim.nameOf(car.id));
    else this.hud.showCarCard();
    // (The car tapped, kept in view: its engine's card may be what opens.)
    const tapped = found.train.cars[found.index].id;
    this.keepClearOfCard(() => g.trainView.carObject(tapped)?.getWorldPosition(new Vector3()) ?? null);
    this.hintDrag();
  }

  /** The old industry's site whose stub piece this is, or −1. */
  private ruinOf(pieceId: number): number {
    for (const [siteId, id] of this.game.ruins) if (id === pieceId) return siteId;
    return -1;
  }

  /**
   * An old industry's ruin tapped (its yard, buildings or stub): the game opens its card. A ruin on land not yet
   * bought isn't: a tap there is the land's.
   */
  onRuinTap: ((siteId: number) => void) | null = null;

  /**
   * A placed piece's card line where the game says more than what the piece is (Game mode's yard machines: the yard
   * and goods it speeds, or why none: src/game/yard-machine-words.ts). Null: the piece's own line.
   */
  pieceNote: ((pieceId: number) => string | null) | null = null;

  /** A secret site tapped (in its mist, or found: its halt or the site): the game opens its card (by its id). */
  onSecretTap: ((secretId: number) => void) | null = null;

  /** The standing ruin (site id) drawn at this screen point, or −1: what the ray meets first of the ruins, if anything. */
  ruinAtScreen(x: number, y: number): number {
    this.setNdc(x, y);
    const g = this.game;
    for (const h of this.picker.raycaster.intersectObject(g.ruinsView.group, true)) {
      const id = ruinAt(g.landscape, h.point.x, h.point.z);
      if (id !== -1) return id;
    }
    return -1;
  }

  private selectPiece(id: number): void {
    this.clearSelection();
    this.selectedPiece = id;
    this.game.trackView.setHighlight(id);
    const p = this.game.layout.getPiece(id)!;
    const info = pieceInfo(p.type);
    // (An extra stop, Game mode's: its own name, the town it serves or why none, a tap to serve the other: halt-card.ts.)
    const halt = this.extraStops ? haltCard(this.game.world, id) : null;
    this.hud.showPieceCard(getPieceDef(p.type, false).flippable, halt?.title ?? (isLift(p.type) ? LIFT_NAME : info.name), true, true, true, halt?.serves ?? this.pieceNote?.(id) ?? info.detail);
    if (halt) this.hud.showHaltCard(halt.none, halt.help, halt.others, (i) => this.pickTown(id, halt.others[i].townId));
    // (The game's own rows on a piece's card: the Royal shed's Bring out, game/royal.ts.)
    this.onPieceCard?.(id);
    this.keepClearOfCard(() => this.pieceCentre(id));
    if (!this.placeRules.fixedLabel(id)) this.hintDrag();
  }

  /** Game mode: a halt's card is an extra stop's (`haltCard`), with its name and town. */
  extraStops = false;
  /** A halt's town chosen on its card, and it named afresh: the game redraws its board and saves. */
  onHaltRenamed: ((pieceId: number) => void) | null = null;

  /** A halt's card's "Serve Dimbleby instead": it's that town's stop now, named for it; its card drawn again. */
  private pickTown(pieceId: number, townId: number): void {
    if (!pickHaltTown(this.game.world, pieceId, townId)) return;
    const name = this.game.economy.depotAtPiece(pieceId)?.name ?? "";
    const town = this.game.landscape.towns.find((t) => t.id === townId)?.name ?? "";
    this.hud.toast(`${name} is a stop of ${town} now`, false, 3000);
    this.onHaltRenamed?.(pieceId);
    this.changed();
    if (this.selectedPiece === pieceId) this.selectPiece(pieceId);
  }

  private dragHinted = hintSeen("drag-selected");

  /**
   * The first time ever (on this device) something movable is selected: it moves with a drag now (and on touch only
   * now: see `dragsWhatsPressed`). Not while drawing: a drag draws then (it's said the next time, with drawing off).
   */
  private hintDrag(): void {
    if (this.dragHinted || this.drawing) return;
    this.dragHinted = true;
    markHintSeen("drag-selected");
    this.hud.toast("Drag to move · drag elsewhere to look", false, 3600);
  }

  clearSelection(): void {
    if (this.selectedMark !== -1 || this.signals.waitTintAt !== -1) {
      this.selectedMark = -1;
      this.signals.waitTintAt = -1;
      if (this.game.blockTint.hide()) this.game.invalidate();
    }
    if (this.selectedPiece !== -1 || this.picking) {
      this.game.trackView.setHighlight(-1);
      this.game.invalidate();
    }
    this.picking = false;
    this.picked.clear();
    if (this.propHand.selectedProp !== -1) this.propHand.propOutline.hide();
    this.roads.clear();
    if (this.propHand.selectedScenery) {
      this.propHand.sceneryOutline.hide();
      this.game.invalidate();
    }
    this.propHand.selectedScenery = null;
    this.propHand.selectedProp = -1;
    this.selectedPiece = -1;
    if (this.selectedCar !== -1) {
      this.game.trainView.setSelected(-1);
      this.game.invalidate();
    }
    this.selectedCar = -1;
    this.trainHand.selectedDepot = -1;
  }

  // ---- depots and cargo -------------------------------------------------------------------------------------

  /** The car whose card is open (an engine's or a wagon's), or −1. */
  get selectedCarId(): number {
    return this.selectedCar;
  }

  /**
   * Open a depot's card, as a tap on it would ("Show me" opens the workshop's for "Make a switch"; a town's ledger, its
   * school's).
   */
  openDepotCard(depotId: number): void {
    if (!this.game.economy.depot(depotId)) return;
    this.trainHand.openDepot(depotId);
    this.game.invalidate();
  }

  /** Open an engine's card (as a tap on it would, with nothing else): planning its route goes on after the map. */
  openEngineCard(carId: number): void {
    const found = this.game.sim.findCar(carId);
    const car = found?.train.cars[found.index];
    if (!car || car.kind !== "engine" || found!.train.derailed) return;
    this.clearSelection();
    this.selectedCar = car.id;
    this.game.trainView.setSelected(car.id);
    this.game.invalidate();
    this.hud.showEngineCard(car.lever, this.game.following === car.id, this.game.sim.nameOf(car.id));
  }

  /** The engine whose card is open, or −1. */
  get openEngineCarId(): number {
    return this.hud.engineCardOpen ? this.selectedCar : -1;
  }

  /** The car (not an engine) whose card is open, or −1. */
  get openCarCardId(): number {
    return this.hud.carCardOpen ? this.selectedCar : -1;
  }

  /** The depot whose card is open, or −1. */
  get openDepotId(): number {
    return this.hud.depotCardOpen ? this.trainHand.selectedDepot : -1;
  }
  get schoolCard() {
    return this.trainHand.schoolCard;
  }
  set schoolCard(v: TrainHand["schoolCard"]) {
    this.trainHand.schoolCard = v;
  }
  get townCard() {
    return this.trainHand.townCard;
  }
  set townCard(v: TrainHand["townCard"]) {
    this.trainHand.townCard = v;
  }
  get depotChain() {
    return this.trainHand.depotChain;
  }
  set depotChain(v: TrainHand["depotChain"]) {
    this.trainHand.depotChain = v;
  }

  /** Counts the cards opened: a check for one that's been replaced since does nothing. */
  private cardNudge = 0;

  /** A piece's middle as it looks (not its pose, which is one of its ends: QA), at its height, or null if it's gone. */
  private pieceCentre(id: number): Vector3 | null {
    const p = this.game.layout.getPiece(id);
    if (!p) return null;
    const c = visualCentre(p.type, p.flipped, p.pose);
    return new Vector3(c.x, p.y, c.z);
  }

  /**
   * A card just opened over the thing it's for (on a phone a card covers much of the map, and the thing tapped is often
   * in the middle of it): glide the view just enough that `at` sits in the open map, above the card (or to its left, on
   * a phone on its side, where cards dock at the right). As the card settles, not per frame; nothing if it's clear
   * already, the camera is busy or following a train.
   */
  private keepClearOfCard(at: () => Vector3 | null): void {
    const token = ++this.cardNudge;
    const check = () => {
      const g = this.game;
      // (Not for a card opened since, nor under a finger that's moving the view.)
      if (token !== this.cardNudge || this.mode.kind !== "idle") return;
      const card = this.hud.openCardRect();
      const p = at();
      if (!card || !p || g.following !== -1 || g.director.busy) return;
      const r = g.canvas.getBoundingClientRect();
      const v = p.clone().project(g.camera);
      const sx = r.left + ((v.x + 1) / 2) * r.width;
      const sy = r.top + ((1 - v.y) / 2) * r.height;
      const pad = 28;
      if (sx < card.left - pad || sx > card.right + pad || sy < card.top - pad || sy > card.bottom + pad) return;
      // Docked at the right: to the middle of the room on its left. Otherwise between the top bar (and goals) and it.
      const side = card.left >= 200;
      const top = r.top + 124;
      if (!side && card.top - top < 80) return;
      // Where the screen points fall at the thing's own height (it may stand on a hill).
      const level = new Plane(new Vector3(0, 1, 0), -p.y);
      const onLevel = (x: number, y: number) => {
        this.setNdc(x, y);
        return this.picker.raycaster.ray.intersectPlane(level, new Vector3());
      };
      const from = onLevel(sx, sy);
      const to = onLevel(side ? card.left / 2 : sx, side ? sy : (top + card.top) / 2);
      if (!from || !to) return;
      g.director.glideTo(g.controls.target.clone().add(from.sub(to)), g.camera.position.distanceTo(g.controls.target), { duration: 0.4 });
    };
    // Once the card has settled (it grows as its rows fill in, the engine card from 140 px to 225): when its size
    // stops changing for a moment.
    let settle = 0;
    const later = () => {
      clearTimeout(settle);
      settle = window.setTimeout(check, 150);
    };
    this.hud.onCardResize = later;
    later();
  }

  showMetroLine(pieceId: number): void {
    this.trainHand.showMetroLine(pieceId);
  }
  redrawDepotCard(): void {
    this.trainHand.redrawDepotCard();
  }
  refreshDepotCard(): void {
    this.trainHand.refreshDepotCard();
  }
  toggleDepotAuto(): void {
    this.trainHand.toggleDepotAuto();
  }
  setStoreMode(kind: CargoKind | null, mode: StoreMode): void {
    this.trainHand.setStoreMode(kind, mode);
  }
  unlistStore(kind: CargoKind): void {
    this.trainHand.unlistStore(kind);
  }
  stepStoreStock(kind: CargoKind, step: -1 | 1): void {
    this.trainHand.stepStoreStock(kind, step);
  }
  toggleDepotWaitFull(): void {
    this.trainHand.toggleDepotWaitFull();
  }

  // ---- card actions -----------------------------------------------------------------------------------------

  setLever(v: -1 | 0 | 1): void {
    if (this.selectedCar === -1) return;
    const was = this.game.sim.findCar(this.selectedCar);
    if (was && was.train.cars[was.index].lever === 0 && v !== 0) this.onDepart?.();
    this.game.sim.setLever(this.selectedCar, v);
    this.hud.updateEngineCard(v, this.game.following === this.selectedCar);
    this.changed();
  }

  toggleFollow(): void {
    if (this.selectedCar === -1) return;
    this.game.follow(this.game.following === this.selectedCar ? -1 : this.selectedCar);
    const found = this.game.sim.findCar(this.selectedCar);
    if (found) this.hud.updateEngineCard(found.train.cars[found.index].lever, this.game.following === this.selectedCar);
  }

  turnSelectedCar(): void {
    if (this.selectedCar === -1) return;
    this.game.sim.flipCar(this.selectedCar);
    const found = this.game.sim.findCar(this.selectedCar);
    if (found) this.hud.updateEngineCard(found.train.cars[found.index].lever, this.game.following === this.selectedCar);
    this.changed();
  }

  /** Rename the engine whose card is open (as typed: `Sim.setName` tidies it). Returns the name it has now. */
  renameSelectedEngine(raw: string): string {
    const sim = this.game.sim;
    if (this.selectedCar === -1) return "";
    if (sim.setName(this.selectedCar, raw)) this.changed();
    return sim.nameOf(this.selectedCar);
  }

  removeSelectedTrain(): void {
    const found = this.selectedCar === -1 ? undefined : this.game.sim.findCar(this.selectedCar);
    if (!found) return;
    this.game.sim.removeTrain(found.train.id);
    // (Gone for good: off its line now, its cargo and route with it, not at the next track edit.)
    this.game.economy.prune();
    this.hud.hideCards();
    this.clearSelection();
    this.changed();
  }

  /** Turn what's held, carried or selected: an eighth (to the next eighth), or `fine`, 15° (Shift+R). */
  rotateSelected(fine = false): void {
    if (this.mode.kind === "drag-road") {
      this.roads.turnHeld(this.mode.drag);
      return;
    }
    if (this.roadReady) {
      this.roads.turnHeld(this.roadReady.drag);
      return;
    }
    if (this.roads.selected !== -1) {
      this.roads.turnSelected();
      this.onTurned?.();
      return;
    }
    if (this.carried && this.mode.kind === "idle") {
      this.turnTrayPiece(false, fine);
      return;
    }
    if (this.carriedThing?.m.kind === "drag-prop" && this.mode.kind === "idle") {
      this.turnTrayPiece(true, fine);
      return;
    }
    if (this.mode.kind === "drag-piece") {
      this.mode.heading = fine ? nextFine(this.mode.heading) : nextCoarse(this.mode.heading);
      // Seen at once, finger still (it snaps, or is refused, turned).
      this.updateDrag(this.lastX, this.lastY);
      return;
    }
    if (this.mode.kind === "drag-prop") {
      this.mode.heading = fine ? nextFine(this.mode.heading) : nextCoarse(this.mode.heading);
      this.propHeading = this.mode.heading;
      this.updateDrag(this.lastX, this.lastY);
      return;
    }
    if (this.propHand.selectedProp !== -1) {
      this.propHand.turnProp(this.propHand.selectedProp, fine);
      return;
    }
    if (this.picking) {
      this.groupHand.turnPicked();
      return;
    }
    const id = this.selectedPiece;
    const p = id === -1 ? undefined : this.game.layout.getPiece(id);
    if (!p || this.trainOn([id])) return;
    const c = pieceCentre(this.game.layout, id);
    const by = (fine ? nextFine(p.pose.heading) : nextCoarse(p.pose.heading)) - p.pose.heading;
    const pose = poseForCentre(p.type, p.flipped, c.x, c.z, p.pose.heading + by);
    if (!this.placeRules.allowed(id, p.type, p.flipped, pose, p.y)) {
      this.onRefused?.();
      return;
    }
    const before = { x: p.pose.x, y: p.y, z: p.pose.z, heading: p.pose.heading };
    if (this.editor().rotate(id, by)) this.animateChange(id, (mesh, after, done) => turn(mesh, before, after, done));
  }

  /**
   * Show an edit to a placed piece as a little animation: a stand-in mesh moves from the old look to the new while
   * the real piece (already changed in the layout) is hidden.
   */
  private animateChange(id: number, make: (mesh: Mesh, after: PiecePose, done: () => void) => Flourish): void {
    const g = this.game;
    const p = g.layout.getPiece(id);
    if (!p) return;
    const mesh = ghostMesh(p.type, p.flipped, [g.mats.track, g.mats.trackCut, g.mats.bridgePaint, g.mats.viaductStone], g.bridgeLevelsOf(p), g.archFloorsOf(p));
    mesh.castShadow = true;
    g.scene.add(mesh);
    g.trackView.setHidden(id, true);
    g.flourishes.add(
      make(mesh, { x: p.pose.x, y: p.y, z: p.pose.z, heading: p.pose.heading }, () => {
        g.scene.remove(mesh);
        g.trackView.setHidden(id, false);
      }),
    );
    this.onTurned?.();
  }

  /** Game mode: how many short tunnel mouths the toy box has (a tunnel takes two); null for no limit. */
  tunnelStock: (() => number) | null = null;
  /**
   * A mode's own rule for where a piece may go, beyond the track's (Game mode: an industry stands near its resource),
   * as the message to show, or null. `ignoreId`: the piece being moved (it doesn't count against itself). Runs on
   * every move while a piece is held: keep it cheap.
   */
  siteRule: ((type: PieceTypeId, pose: Pose, ignoreId: Ignore, y?: number) => string | null) | null = null;
  /**
   * What to say when a piece meets an old industry's ruin ("An old farm is in the way: tap it to restore or clear
   * it"), or null for the plain message. Asked only while a piece is refused for a ruin.
   */
  ruinMessage: ((type: PieceTypeId, flipped: boolean, pose: Pose) => string | null) | null = null;
  /**
   * The town a grand project's site stands for (Game mode, src/game/grand.ts: set by main), or −1 for any other prop.
   * Such a site is the city's: never lifted or taken up, and a tap opens its city's card.
   */
  siteTown: ((propId: number) => number) | null = null;

  /**
   * The prop of a grand project's site still being placed (Start, before Build here: spec 2026-11-22-grand-placement.md,
   * step 2), or −1. A drag on it moves it at once; its moves are no undo steps (Cancel takes it all back).
   */
  sitePending = -1;
  /** The pending site was let go somewhere it fits (main: the bar, the camera). */
  onSiteMoved: (() => void) | null = null;
  /**
   * Game mode: how a grand project's site moves (src/game/grand.ts, set by main), or null (not one: none can be lifted
   * without it). Its whole footprint, every stage's, and why a pose won't do beyond the props' own rule (its city's
   * reach, a road), or null. Asked once a lift; `why` on every move while it's held, so it must be cheap.
   */
  siteMove: ((propId: number) => SiteMove | null) | null = null;

  /** Is a placed piece close enough to pick up (big enough on screen to take hold of)? */
  private withinReach(pieceId: number): boolean {
    const g = this.game;
    const p = g.layout.getPiece(pieceId);
    if (!p) return false;
    const c = pieceCentre(g.layout, pieceId);
    const distance = Math.hypot(c.x - g.camera.position.x, p.y - g.camera.position.y, c.z - g.camera.position.z);
    // Screen pixels per mm at that distance.
    const pxPerMm = g.canvas.clientHeight / (2 * distance * Math.tan((g.camera.fov * Math.PI) / 360));
    return GRAB_PIECE_MM * pxPerMm >= GRAB_MIN_PX;
  }

  /** What a held piece's placement checks leave out: itself, and the straights it would take the place of. */
  private ignoreFor(m: Extract<Mode, { kind: "drag-piece" }>): Ignore {
    return m.covers ? new Set([m.pieceId, ...m.covers]) : m.pieceId;
  }

  // Placement rules (src/game/place-rules.ts): the public names, as thin delegates.

  /** The track's own placement rules, on the map as it is now (`TrackRules`; e2e and shot scripts read it). */
  get rules(): TrackRules {
    return this.placeRules.rules;
  }
  /** Can a piece go here, and what holds it up (`PlaceRules.placement`; e2e and shot scripts call it). */
  placement(type: PieceTypeId, flipped: boolean, pose: Pose, y: number, ignoreId: Ignore, ahead = true): { reason: PlaceBlock | null; risers: RiserAt[] } {
    return this.placeRules.placement(type, flipped, pose, y, ignoreId, ahead);
  }

  /** What the player has put where a signal's post would stand at plan (x, z), or null (`PlaceRules.postObstacle`). */
  postObstacle(x: number, z: number): string | null {
    return this.placeRules.postObstacle(x, z);
  }
  /** The underpass a bridge put down here would dig (`PlaceRules.digPlan`). */
  digPlan(type: PieceTypeId, flipped: boolean, pose: Pose, y: number, ignoreId: Ignore): DigPlan | null {
    return this.placeRules.digPlan(type, flipped, pose, y, ignoreId);
  }
  /** The straights and underpass a new straight under a bridge lays in its place (`PlaceRules.aheadPlan`). */
  aheadPlan(type: PieceTypeId, flipped: boolean, pose: Pose, y: number): DigPlan | null {
    return this.placeRules.aheadPlan(type, flipped, pose, y);
  }
  /** The tunnel a new straight run into a hill's side lays in its place (`PlaceRules.borePlan`). */
  borePlan(type: PieceTypeId, flipped: boolean, pose: Pose, y: number): TunnelPlan | null {
    return this.placeRules.borePlan(type, flipped, pose, y);
  }
  /** Would grand site `propId` fit where it stands, turned to `heading`? (`PlaceRules.siteFits`). */
  siteFits(propId: number, heading: number): PropPose | string {
    return this.placeRules.siteFits(propId, heading);
  }
  /** Why a piece of `type` can't go down at `pose`, with piece `ignoreId` not counted; null if it can. */
  placeWhy(type: PieceTypeId, pose: Pose, y: number, ignoreId: number): string | null {
    return this.placeRules.placeWhy(type, pose, y, ignoreId);
  }
  /** As `placeWhy`, for a piece mirrored or not, leaving out of the checks the pieces `ignore`. */
  placeWhyIgnoring(type: PieceTypeId, flipped: boolean, pose: Pose, y: number, ignore: Ignore): string | null {
    return this.placeRules.placeWhyIgnoring(type, flipped, pose, y, ignore);
  }

  /** What a player is told for a placement's block reason (e2e map-sites reads it). */
  blockMessage(reason: PlaceBlock): string {
    return this.placeRules.blockMessage(reason);
  }
  /** The name of a fixed piece (a town's station or a depot), or null for ordinary track. */
  fixedLabel(pieceId: number): string | null {
    return this.placeRules.fixedLabel(pieceId);
  }

  /** Flip pressed for `m`: if it's a new piece seated on an end, keep it seated by the same of its ends (`flipSeat`). */
  private pinFlipSeat(m: Extract<Mode, { kind: "drag-piece" }>): void {
    if (m.pieceId !== -1 || m.auto || !mirrors(m.type)) return;
    if (m.snap.kind === "snapped" && m.snap.target >= 0) this.flipSeat = { target: m.snap.target, connector: m.snap.connector };
  }

  flipSelected(): void {
    if (this.mode.kind === "drag-piece") {
      const m = this.mode;
      if (!getPieceDef(m.type, false).flippable) {
        // A depot turns right round: the same track, its building on the other side of the line.
        if (this.placeRules.splices(m.type)) {
          m.heading += Math.PI;
          this.updateDrag(this.lastX, this.lastY);
        }
        return;
      }
      this.pinFlipSeat(m);
      m.heldFlipped = !m.heldFlipped;
      m.flipped = m.heldFlipped;
      this.flipPressed = true;
      const visible = m.ghost.visible;
      this.dropHeld(m.ghost);
      m.ghost = this.heldMesh(m.type, m.flipped);
      m.ghost.visible = visible;
      this.updateDrag(this.lastX, this.lastY);
      return;
    }
    if (this.carried && this.mode.kind === "idle") {
      this.flipTrayPiece();
      return;
    }
    const id = this.selectedPiece;
    const p = id === -1 ? undefined : this.game.layout.getPiece(id);
    if (!p || this.trainOn([id])) return;
    const pose = this.editor().flippedPose(id) ?? p.pose;
    if (!this.placeRules.allowed(id, p.type, !p.flipped, pose, p.y)) {
      this.onRefused?.();
      return;
    }
    // Flipped: hop up and drop back down as the mirror image.
    if (this.editor().flip(id)) this.animateChange(id, (mesh, after, done) => settle(mesh, { ...after, y: after.y + 10 }, after, done));
  }

  deleteSelected(): void {
    if (this.selectedMark !== -1) {
      const id = this.selectedMark;
      this.clearSelection();
      this.hud.hideCards();
      // (With its set partner: placed together, taken away together.)
      this.editor().removeSignalSet(id);
      return;
    }
    if (this.roads.selected !== -1) {
      this.roads.removeSelected();
      return;
    }
    if (this.propHand.selectedScenery) {
      const s = this.propHand.selectedScenery;
      this.clearSelection();
      this.hud.hideCards();
      this.propHand.removeSelectedScenery(s);
      return;
    }
    if (this.propHand.selectedProp !== -1) {
      const id = this.propHand.selectedProp;
      this.clearSelection();
      this.hud.hideCards();
      this.propHand.removeProp(id);
      return;
    }
    if (this.picking) {
      this.groupHand.deletePicked();
      return;
    }
    if (this.selectedPiece === -1) return;
    const id = this.selectedPiece;
    // A train lift carrying a train, going, or with one on it stays (taken up, the train would be left in mid-air):
    // said, and left selected.
    if (this.liftHeld(id) || this.trainOn([id])) return;
    this.clearSelection();
    this.hud.hideCards();
    const p = this.game.layout.getPiece(id);
    if (!p) return;
    this.shrinkStandIn(id);
    this.editor().remove(id);
  }

  /**
   * Is a train on any of these pieces, under a wheel or a car? If so the player is told, and they're left as they are
   * (and selected): taken up, moved or turned, the train would derail. (The editor refuses such an edit too.)
   */
  private trainOn(ids: readonly number[]): boolean {
    if (!ids.some((id) => this.game.sim.pieceOccupied(id))) return false;
    this.hud.toast(TRAIN_ON_TRACK);
    this.onRefused?.();
    return true;
  }

  /** Is this a train lift that may not be taken up or moved now (`Sim.liftFree`)? If so the player is told why. */
  private liftHeld(id: number): boolean {
    const sim = this.game.sim;
    if (sim.liftFree(id)) return false;
    this.hud.toast(liftHeldMessage(sim.pieceOccupied(id)));
    this.onRefused?.();
    return true;
  }

  /** A stand-in for a piece about to be taken up: it lifts and shrinks away where the piece was. */
  private shrinkStandIn(id: number): void {
    const g = this.game;
    const p = g.layout.getPiece(id);
    if (!p) return;
    const mesh = ghostMesh(p.type, p.flipped, [g.mats.track, g.mats.trackCut, g.mats.bridgePaint, g.mats.viaductStone], g.bridgeLevelsOf(p), g.archFloorsOf(p));
    mesh.castShadow = true;
    mesh.position.set(p.pose.x, p.y, p.pose.z);
    mesh.rotation.y = -p.pose.heading;
    g.scene.add(mesh);
    g.flourishes.add(shrinkAway(mesh, () => g.scene.remove(mesh)));
  }

  // ---- dragging pieces --------------------------------------------------------------------------------------

  // ---- picking several pieces (delegated to GroupHand) ----------------------------------------------------

  selectMore(): void {
    this.groupHand.selectMore();
  }
  doneSelecting(): void {
    this.groupHand.doneSelecting();
  }
  selectJoined(): void {
    this.groupHand.selectJoined();
  }

  private beginPieceMove(pieceId: number, pointerId: number, ground: Vector3): void {
    this.pieceDragHand.beginPieceMove(pieceId, pointerId, ground);
  }
  warmHeld(): Promise<void> {
    return this.pieceDragHand.warmHeld();
  }
  private heldMesh(type: PieceTypeId, flipped: boolean): Mesh {
    return this.pieceDragHand.heldMesh(type, flipped);
  }
  private mirrorHeld(m: Extract<Mode, { kind: "drag-piece" }>, flipped: boolean): void {
    this.pieceDragHand.mirrorHeld(m, flipped);
  }
  private dropHeld(mesh: Mesh): void {
    this.pieceDragHand.dropHeld(mesh);
  }

  private updateDrag(x: number, y: number, keepingTurn: SnapResult | null = null): void {
    const m = this.mode;
    if (m.kind === "drag-signal") {
      this.signals.updateDrag(m, x, y);
      return;
    }
    if (m.kind === "drag-group") {
      this.lastX = x;
      this.lastY = y;
      const r = this.game.canvas.getBoundingClientRect();
      const trayTop = this.hud.tray.getBoundingClientRect().top - r.top;
      this.game.director.setEdgePointer({ x: x - r.left, y: y - r.top, touch: this.lastPointerWasTouch, bottom: trayTop, waitForExit: false });
      this.groupHand.updateGroup(m, x, y);
      return;
    }
    if (m.kind === "drag-scenery") {
      this.propHand.updateSceneryDrag(m, x, y);
      return;
    }
    if (m.kind !== "drag-piece" && m.kind !== "drag-train" && m.kind !== "drag-cargo" && m.kind !== "drag-prop" && m.kind !== "drag-road") return;
    this.lastX = x;
    this.lastY = y;
    // (A town's house in Game mode can't go back in the box: it's the town's, not the player's.)
    const overTray = this.hud.isOverTray(x, y);
    m.overTray = overTray && !(m.kind === "drag-prop" && m.town) && !(m.kind === "drag-road" && m.drag.street);
    const r = this.game.canvas.getBoundingClientRect();
    const trayTop = this.hud.tray.getBoundingClientRect().top - r.top;
    // A drag coming up out of the tray passes through the bottom band: only pan once it has left the band. (Over the
    // tray, no pan: a town's house carried there, which can't go in, doesn't send the map away either.)
    // (Nor with a town's house in hand: it goes about its town, in view, and a finger held still near an edge mustn't
    // drift it onto another lot.)
    const house = (m.kind === "drag-prop" && !!m.town) || (m.kind === "drag-road" && !!m.drag.street);
    this.game.director.setEdgePointer(overTray || house ? null : { x: x - r.left, y: y - r.top, touch: this.lastPointerWasTouch, bottom: trayTop, waitForExit: true });
    const ground = this.groundAt(x, y);
    if (m.kind === "drag-prop") {
      this.propHand.updatePropDrag(m, x, y);
      return;
    }
    if (m.kind === "drag-road") {
      // On touch, the square a little above the finger, so the piece can be seen.
      this.roads.update(m.drag, this.squareAt(x, this.lastPointerWasTouch ? y - TOUCH_LIFT_PX : y), m.overTray);
      return;
    }
    if (m.kind === "drag-cargo") {
      m.ghost.visible = !m.overTray && !!ground;
      if (!ground) return;
      // Held above the ground (and, on touch, a little ahead of the finger so it can be seen).
      const mid = objectMiddle(m.ghost);
      const at = (this.lastPointerWasTouch ? this.planeAt(x, y - TOUCH_LIFT_PX, 34 + mid.y) : null) ?? ground;
      m.ghost.position.set(at.x - mid.x, 34, at.z - mid.z);
      return;
    }
    if (m.kind === "drag-piece") {
      this.pieceDragHand.updatePieceDrag(m, x, y, ground, keepingTurn);
      return;
    }
    notePointer(m.motion, x, y);
    m.ghost.visible = !m.overTray && !!ground;
    if (!ground) return;
    // On touch, a train is held (and seeks track) a little above the finger too, so it and where it'll go can be seen.
    // Its middle as drawn (an engine stands tall) at the lifted point: on the track it'd stand on, or held up loose.
    const mid = objectMiddle(m.ghost).y;
    const sy = y - TOUCH_LIFT_PX;
    // It goes the way it's been going (once the pointer's said a way), else the way the view looks.
    const way = m.facing ?? this.cameraHeading();
    let at = (this.lastPointerWasTouch ? this.planeAt(x, sy, 30 + mid) : null) ?? ground;
    let near = nearestCursor(this.game.layout, at.x, at.z, TRAIN_DROP_RANGE, way);
    if (near && this.lastPointerWasTouch) {
      const h = cursorWorld(this.game.layout, near.cursor, this.trainSample).y + 4 + mid;
      const onTrack = this.planeAt(x, sy, h);
      if (onTrack) {
        at = onTrack;
        near = nearestCursor(this.game.layout, at.x, at.z, TRAIN_DROP_RANGE, way);
      }
    }
    m.target = near?.cursor ?? null;
    if (near) {
      const w = cursorWorld(this.game.layout, near.cursor, this.trainSample);
      // The pointer pushed the other way along the track: turned round to go that way (the cursor is the drop's, so
      // the train put down goes just as the ghost shows).
      const said = this.facingSaid(m, w);
      if (said === -1) {
        flipCursor(this.game.layout, near.cursor);
        cursorWorld(this.game.layout, near.cursor, w);
      }
      if (said !== 0 || m.facing !== null) m.facing = w.heading;
      m.ghost.position.set(w.x, w.y + 4, w.z);
      m.ghost.rotation.set(0, -w.heading, 0);
    } else {
      m.ghost.position.set(at.x, 30, at.z);
      m.ghost.rotation.set(0, -way, 0);
    }
  }

  private readonly trainSample = createWorldSample();
  private readonly facingA = new Vector3();
  private readonly facingB = new Vector3();

  /**
   * Has the pointer said which way the held train goes on the track at `w` (going `w.heading`)? 1: that way, −1: the
   * other way, 0: not said. By the way its engine faces: an engine facing back along its train (Swap ends, then
   * picked up) faces the pointer's way with its train going the other.
   */
  private facingSaid(m: Extract<Mode, { kind: "drag-train" }>, w: { x: number; y: number; z: number; heading: number }): -1 | 0 | 1 {
    const cam = this.game.camera;
    const a = this.facingA.set(w.x, w.y, w.z).project(cam);
    const b = this.facingB.set(w.x + Math.cos(w.heading) * 20, w.y, w.z + Math.sin(w.heading) * 20).project(cam);
    const c = this.game.canvas;
    // (Screen px, y down.)
    const said = facingAlong(m.motion, ((b.x - a.x) * c.clientWidth) / 2, (-(b.y - a.y) * c.clientHeight) / 2);
    let engine: 1 | -1 = 1;
    for (const car of m.cars)
      if (car.kind === "engine") {
        engine = car.facing;
        break;
      }
    return (said * engine) as -1 | 0 | 1;
  }

  private lastX = 0;
  private lastY = 0;
  private get treeKey(): string {
    return this.pieceDragHand.treeKey;
  }
  private set treeKey(v: string) {
    this.pieceDragHand.treeKey = v;
  }

  private dropPiece(m: Extract<Mode, { kind: "drag-piece" }>): void {
    this.pieceDragHand.dropPiece(m);
  }

  // ---- keyboard ---------------------------------------------------------------------------------------------

  /** What the hand is doing and what's selected, for a debug report. */
  debugState(): Record<string, unknown> {
    const m = this.mode as { kind: string; type?: string; asset?: string; pieceId?: number; propId?: number; blocked?: unknown; snap?: { kind: string } };
    return {
      mode: m.kind,
      held: m.type ?? m.asset,
      heldId: m.pieceId ?? m.propId,
      blocked: m.blocked ?? null,
      snap: m.snap?.kind,
      selectedPiece: this.selectedPiece,
      selectedProp: this.propHand.selectedProp,
      selectedCar: this.selectedCar,
      selectedScenery: this.propHand.selectedScenery,
      trayTurns: this.trayTurns,
      trayFine: this.trayFine,
      trayFlipped: this.trayFlipped,
      propHeading: this.propHeading,
    };
  }

  /**
   * Is something selected, held or carried that R and F act on (turn, flip)? Else they tilt the view. (A carried train
   * isn't turned by them: they tilt the view then, as with nothing.)
   */
  get piecesTakeKeys(): boolean {
    const k = this.mode.kind;
    return k === "drag-piece" || k === "drag-prop" || this.selectedPiece !== -1 || this.propHand.selectedProp !== -1 || this.carried || this.carriedThing?.m.kind === "drag-prop";
  }

  /** Cmd or Ctrl went down on its own (and nothing else since): a tap that flips. */
  private modTapped = false;

  private onKey(e: KeyboardEvent): void {
    if ((e.target as HTMLElement)?.tagName === "INPUT" || (e.target as HTMLElement)?.tagName === "TEXTAREA") return;
    this.modTapped = (e.key === "Meta" || e.key === "Control") && !e.repeat && !e.shiftKey && !e.altKey;
    const mod = e.ctrlKey || e.metaKey;
    if (mod && this.busy && (e.key.toLowerCase() === "z" || e.key.toLowerCase() === "y")) {
      e.preventDefault();
      return;
    }
    if (mod && e.key.toLowerCase() === "z") {
      e.preventDefault();
      if (e.shiftKey) this.redo();
      else this.undo();
    } else if (mod && e.key.toLowerCase() === "y") {
      e.preventDefault();
      this.redo();
    } else if ((e.key === "r" || e.key === "R") && this.signals.flipHeld(this.mode.kind === "drag-signal" ? this.mode : null)) {
      // (A one-way signal in the hand, or the One way tool's next: turned to face the other way.)
    } else if (e.key === "r" || e.key === "R") this.rotateSelected(e.shiftKey);
    else if (e.key === "f" || e.key === "F") this.flipSelected();
    else if (e.key === "Delete" || e.key === "Backspace") this.deleteSelected();
    else if (e.key === "Escape") {
      this.arm(null);
      if (this.mode.kind !== "draw-track") this.setDrawing(false);
      this.setErasing(false);
      this.cancel();
      this.clearSelection();
      this.hud.hideCards();
    }
  }

  // ---- land & props (delegated to PropHand) --------------------------------------------------------------

  squareAt(x: number, y: number): number {
    return this.propHand.squareAt(x, y);
  }
  showSquare(i: number): void {
    this.propHand.showSquare(i);
  }
  landEditor(): LandEditor {
    return this.propHand.landEditor();
  }
  selectSceneryAt(x: number, y: number): void {
    this.propHand.selectSceneryAt(x, y);
  }
  /** A train was called home from a signal box's card (the Telegraph): the game saves its new line. */
  onCalledHome: (() => void) | null = null;

  /** Does a tap on this piece mean a road of a deck to turn it to (Turntable controls; not the road it lies along)? */
  private deckRoadMeant(p: { pieceId: number; at?: { x: number; z: number } }): boolean {
    if (!p.at || !this.deckRoads?.()) return false;
    const r = deckRoadAt(this.game.layout, p.pieceId, p.at.x, p.at.z);
    return !!r && !deckLiesAlong(this.game.layout, r);
  }

  /**
   * Turntable controls: a tap at `p.at` that means a road of a deck (`deckRoadAt`) turns the deck to it, or says why
   * it can't. False (nothing done) if they aren't learned, the tap means no road, or the deck lies along it already.
   */
  private turnDeckToRoad(p: { pieceId: number; at?: { x: number; z: number } }): boolean {
    if (!p.at || !this.deckRoads?.()) return false;
    const r = deckRoadAt(this.game.layout, p.pieceId, p.at.x, p.at.z);
    if (!r || deckLiesAlong(this.game.layout, r)) return false;
    this.throwLever(r.deck, 0, 0, r.road);
    return true;
  }

  /**
   * Throw a switch's points, or hold or let go a signal (`road`: which of a signal piece's, a gantry's road): redrawn
   * and saved, nothing else rebuilt (a signal skin's model follows its aspect: `KitStateMotion.source`). A deck steps
   * round to its next road, or (`deckTo`, Turntable controls) turns straight to that one.
   */
  private throwLever(pieceId: number, road = 0, corner = 0, deckTo = -1): void {
    const g = this.game;
    const piece = g.layout.getPiece(pieceId);
    const pd = piece && getPieceDef(piece.type, piece.flipped);
    if (pd?.signal) g.sim.toggleSignal(pieceId, road);
    else if (pd?.drawbridge) {
      // A lift bridge goes up for a while and comes down by itself; not with a train on it or coming in.
      if (g.paused) {
        this.hud.toast("The lift bridge works while the game's running");
        return;
      }
      if (!g.sim.toggleSwitch(pieceId)) {
        this.hud.toast(g.sim.bridgeRaised(pieceId) ? "The lift bridge is up: it comes down by itself" : "The lift bridge stays down while a train is on it or coming");
        return;
      }
      this.hud.toast("Up goes the lift bridge, for a boat");
    } else if (pd?.isSwitch && !pd.gated) {
      // Points: the router's gate. They never move under a train (it would split): they wait till it's off them. Set
      // for a routed train, they stay set for it (it keeps its route), and go the tapped way once it has passed.
      const r = g.economy.router.lever(pieceId, corner);
      if ("refused" in r) {
        this.hud.toast("These points move once the train is off them");
        return;
      }
      if ("deferred" in r) {
        this.hud.toast(pointsSetFor(g.economy, r.by));
        // (The new default is saved with the game.)
        this.onSwitched?.();
        return;
      }
    } else {
      // A turntable's deck turns a train standing still wholly on it, not one partly on it or moving.
      const refused = g.sim.deckRefusal(pieceId);
      const kit = kitOf(g.layout.getPiece(pieceId)!.type);
      const name = `The ${kit?.name ?? "deck"}`;
      const lift = !!kit?.track.lift;
      // (Paused, the train wouldn't go round with the deck; a lift doesn't go at all till the game runs.)
      if (!refused && g.paused && kit && (lift || g.sim.deckCarries(pieceId))) {
        this.hud.toast(lift ? `${name} works while the game's running` : `${name} turns a train while the game's running`);
        return;
      }
      if (refused || !(deckTo >= 0 ? g.sim.turnDeckTo(pieceId, deckTo) : g.sim.toggleSwitch(pieceId))) {
        this.hud.toast(
          lift
            ? refused === "turning"
              ? `${name} is still moving`
              : refused === "moving"
                ? `${name} goes once the train has stopped`
                : refused === "approaching"
                  ? `${name} waits for the train coming in`
                  : `${name} won't go with a train partly on it`
            : refused === "turning"
              ? `${name} is still turning`
              : refused === "moving"
                ? `${name} turns a train once it has stopped`
                : `${name} won't turn with a train partly on it`,
        );
        return;
      }
    }
    // A switch's points swing over (its chevrons slide across) with a clunk; a signal or a deck just shows how it's set.
    const points = !!pd?.isSwitch && !pd.gated;
    g.switchesChanged(points ? (id) => id === pieceId : undefined);
    if (points) {
      this.onLeverThrown?.(pieceId);
      this.hintPinHow();
    }
    this.onSwitched?.();
  }

  /** Is (x, z) on a lift bridge's span (within the track's width of its line), for a tap that raises it? */
  private onSpan(pieceId: number, x: number, z: number): boolean {
    const piece = this.game.layout.getPiece(pieceId);
    if (!piece || !getPieceDef(piece.type, piece.flipped).drawbridge) return false;
    const { x: px, z: pz, heading } = piece.pose;
    return Math.abs(-(x - px) * Math.sin(heading) + (z - pz) * Math.cos(heading)) <= TRACK_WIDTH / 2 + 4;
  }


  // ---- helpers ----------------------------------------------------------------------------------------------

  private lastPointerWasTouch = false;

  private planeAt(x: number, y: number, height: number): Vector3 | null {
    return this.picker.planeAt(x, y, height);
  }
  private setNdc(x: number, y: number): void {
    this.picker.setNdc(x, y);
  }
  groundAt(x: number, y: number): Vector3 | null {
    return this.picker.groundAt(x, y);
  }
  private pick(x: number, y: number, touch = false): Press | null {
    return this.picker.pick(x, y, touch);
  }
  leversOnScreen(posts = this.game.trackView.leverPosts()) {
    return this.picker.leversOnScreen(posts);
  }
  private pickExact(x: number, y: number): (Press & { footprint?: boolean }) | null {
    return this.picker.pickExact(x, y);
  }
  private captureRadius(x: number, y: number): number {
    return this.picker.captureRadius(x, y);
  }
  private cameraHeading(): number {
    return this.picker.cameraHeading();
  }

  private readonly touches = new Set<number>();

  /** Track touch pointers (for multi-touch) and whether the latest pointer is touch (for the lifted drag offset). */
  notePointer(e: PointerEvent): void {
    // (A line lifted just before, waiting a frame to go down: down first, before this press does anything.)
    this.draw.flush();
    this.lastPointerWasTouch = e.pointerType === "touch";
    if (e.pointerType === "touch") this.touches.add(e.pointerId);
  }

  /** A line lifted just before, waiting a frame to go down (see `DrawHand.end`), goes down now. */
  flushDraw(): void {
    this.draw.flush();
  }

  /** Undo, finishing any piece animation first so the change shows at once. */
  undo(): void {
    // (A line lifted just before, waiting a frame to go down: down first, so this undo takes it up, not what came
    // before it.)
    this.draw.flush();
    if (this.busy) return;
    this.game.flourishes.clear();
    // (Carrying, it stays carried: its ghost is placed again on the map as it now is.)
    if (!this.carrying) this.arm(null);
    this.editor().undo();
    this.refreshCarried();
  }

  redo(): void {
    this.draw.flush();
    if (this.busy) return;
    this.game.flourishes.clear();
    if (!this.carrying) this.arm(null);
    this.editor().redo();
    this.refreshCarried();
  }

  /** A piece's geometry came in (a bridge's taller arches): the piece in hand is redrawn where it is, finger still. */
  refreshHeld(): void {
    if (this.mode.kind === "drag-piece") this.updateDrag(this.lastX, this.lastY);
  }

  /** True while a press or drag is in progress (undo/redo must wait). */
  get busy(): boolean {
    return this.mode.kind !== "idle";
  }
}

