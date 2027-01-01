import { type Mesh, Vector3 } from "three";
import { poseForCentre } from "../editor/editor";
import { shrinkAway, turn, type PiecePose } from "../render/flourishes";
import { disposeObject } from "../render/train-models";
import { connectorRef, getPieceDef, isKit, normalizeAngle, WAIT_AHEAD, waitAhead, type PieceTypeId, type Pose, type WorldConnector } from "../track";
import type { Hud, TrayItem } from "../ui/hud";
import { trayKey } from "../ui/tray-catalogue";
import { onwardEnds } from "./drop";
import { idsFromBox } from "./engine-box";
import type { Game } from "./game";
import { COARSE_STEP, FINE_STEP, nextCoarse, nextFine } from "./headings";
import { HOLD_LIFT, mirrors, TAP_REACH, whenIdle, type Mode, type Press } from "./interaction-types";
import { copyPointerMotion, createPointerMotion } from "./place-facing";
import type { PropHand } from "./prop-hand";
import type { RoadDrag, RoadHand } from "./road-hand";
import type { SignalHand } from "./signal-hand";
import type { TrainHand } from "./train-hand";
import { say, tr } from "../i18n";

export interface TrayHost {
  readonly game: Game;
  readonly hud: Hud;
  readonly roads: RoadHand;
  readonly signals: SignalHand;
  readonly propHand: PropHand;
  readonly trainHand: TrainHand;
  readonly mode: () => Mode;
  readonly setMode: (m: Mode) => void;
  readonly lastPointerWasTouch: () => boolean;
  readonly setLastPointerWasTouch: (touch: boolean) => void;
  readonly isPicking: () => boolean;
  readonly somethingSelected: () => boolean;
  readonly selectedPiece: () => number;
  readonly isDrawing: () => boolean;
  readonly cancel: () => void;
  readonly setDrawing: (on: boolean) => void;
  readonly setErasing: (on: boolean) => void;
  readonly clearSelection: () => void;
  readonly updateDrag: (x: number, y: number) => void;
  readonly dropPiece: (m: Extract<Mode, { kind: "drag-piece" }>) => void;
  readonly rotateSelected: (fine?: boolean) => void;
  readonly flipSelected: () => void;
  readonly pinFlipSeat: (m: Extract<Mode, { kind: "drag-piece" }>) => void;
  readonly mirrorHeld: (m: Extract<Mode, { kind: "drag-piece" }>, flipped: boolean) => void;
  readonly heldMesh: (type: PieceTypeId, flipped: boolean) => Mesh;
  readonly dropHeld: (mesh: Mesh) => void;
  readonly splices: (type: PieceTypeId) => boolean;
  readonly placement: (type: PieceTypeId, flipped: boolean, pose: Pose, y: number, ignore: number) => unknown;
  readonly clearTreeKey: () => void;
  readonly cameraHeading: () => number;
  readonly groundAt: (x: number, y: number) => Vector3 | null;
  readonly pick: (x: number, y: number, touch?: boolean) => Press | null;
  readonly trayAllowed: (item: TrayItem) => boolean;
  readonly onArmed: (item: TrayItem | null, carried?: boolean) => void;
  readonly onTurned: () => void;
}

/** How far out of view a tapped tile still goes on from the last piece laid (half-screens from the middle). */
const NEAR_VIEW = 1.8;
/** `trayArrow`'s scratch: the way the camera looks. */
const arrowLook = new Vector3();

/**
 * Tray state & gestures for Interaction: dragging/carrying/arming pieces, roads, props and trains from the tray,
 * waiting-piece previews at free ends, tray orientation (Turn/Flip) with floating preview flourish, and idle kit
 * warming.
 */
export class TrayHand {
  /**
   * A goal's "Show me" pointed at a spot for a piece (the workshop's straight), and the way round it fits there: one
   * taken from the tray comes out turned that way, not as the view would turn it, so held over the spot it fits as
   * guided. Until one is put down, the tray's Turn or Flip is pressed (the player's own choice), or another guide.
   */
  guided: { type: PieceTypeId; heading: number } | null = null;
  /**
   * The tray piece ready to add with a tap: the last one put down from the tray, waiting (a ghost) at the free end of
   * the piece just placed. A tap on the ghost puts it down there; a tap anywhere else puts it away (panning and
   * zooming keep it). Null when none is.
   */
  armed: TrayItem | null = null;
  /**
   * A road ready to lay (a road tapped in the tray): its outline follows the mouse over the map, and each click (or tap)
   * on the map lays one there, without its card, ready for the next. Tapping it in the tray again, Esc, or taking
   * something else from the tray puts it away. A drag on the map still moves the camera.
   */
  roadReady: { item: Extract<TrayItem, { kind: "road" }>; drag: RoadDrag } | null = null;
  /**
   * The ready piece is carried: clicked in the tray with a mouse or pen. Its ghost follows the pointer over the map,
   * snapping and checked as a held piece is, and each click on the map puts one down there, ready for the next.
   * Clicking it in the tray again, Esc, a right-click, Draw or another tray item puts it away. A drag on the map still
   * moves the camera. (On touch, a tap in the tray doesn't carry: see `tapTrayPiece`.)
   */
  carried = false;
  /** Where the mouse is over the map while carrying (null: off it, over the tray or a card). */
  carryAt: { x: number; y: number } | null = null;
  /** A right button pressed on the map while carrying: let go without moving, it puts the carried piece away. */
  rightDown: { id: number; x: number; y: number } | null = null;
  /**
   * A model or a train carried (clicked in the tray, as a piece is: see `carried`): its ghost, worked out by its drag's
   * own `updateDrag` as the mouse moves; each click on the map takes one from the tray and puts it down there, as a drag
   * out of the tray would (Game mode: made on the spot, or refused saying why).
   */
  carriedThing: { item: Extract<TrayItem, { kind: "prop" | "train" }>; m: Extract<Mode, { kind: "drag-prop" | "drag-train" }> } | null = null;
  /** The ready piece shown where it would go (as if held there): waiting at the free end of the piece just put down. */
  preview: Extract<Mode, { kind: "drag-piece" }> | null = null;
  /** Where (world) the ghost was shown from: a tap on the ghost puts the piece down there. */
  previewAt: Vector3 | null = null;
  /** The heading the waiting ghost is held at (running on from the free end it waits at), or null for the tray's. */
  previewFacing: number | null = null;

  /** The piece the ghost waits at the end of (-1: none). */
  private waitsAt = -1;
  /** Where (plan) that end is. */
  private readonly previewFrom = { x: 0, z: 0 };
  /**
   * The last few pieces put down from the tray, newest last: a tile tapped on a phone waits at the end of the newest
   * still there. Known by type and place as well as id, as another game's map uses the same ids.
   */
  private readonly laid: { id: number; type: PieceTypeId; x: number; z: number }[] = [];

  /** How pieces come out of the tray: eighth turns from facing away from the camera, and mirrored or not. */
  trayTurns = 0;
  /** ...and fine steps (15°, `FINE_STEP`) past that eighth: 0, 1 or 2 (Shift+R, Shift on Turn, with nothing in hand). */
  trayFine = 0;
  trayFlipped = false;
  /**
   * Flip pressed for the piece in hand (till it's put down, or another's taken): a curved ramp is then as the player
   * flips it, not turned on as the curve it meets. (On a desktop the piece in hand is made anew each time the mouse
   * comes back over the map, from the tray's turn and flip: this outlasts it.)
   */
  flipPressed = false;
  /**
   * Flip pressed while the piece in hand was seated on a free end (`target`) by its end `connector`: it stays seated
   * by that end there, mirrored, as it's moved about on that end (findSnap picks the end that turns it least from how
   * it's held, and by its other end a curve flipped lies just as it did before: 2026-11-27). Till it's seated on
   * another end, put down, or another's taken.
   */
  flipSeat: { target: number; connector: number } | null = null;
  /**
   * Which way the next model from the tray faces (its front, world heading): the way the last one placed or turned
   * faced, so a row of houses comes out alike; at first, toward the camera.
   */
  propHeading: number | null = null;

  /** Kits whose models are built (or asked for) ahead of a drag, and those waiting their turn. */
  private readonly kitsWarmed = new Set<PieceTypeId>();
  private readonly kitsToWarm: PieceTypeId[] = [];
  private armHinted = false;
  private roadHinted = false;
  private carryHinted = false;
  /** The camera as last seen with something carried (see `tick`): its ghost is placed again when it moves. */
  private readonly carryCamera: number[] = [];
  /** The next piece shown turning (Turn pressed with nothing in hand), and how long it has left. */
  private nextShown: { mesh: Mesh; heading: number } | null = null;

  constructor(private readonly host: TrayHost) {}

  startTrayDrag(item: TrayItem, e: PointerEvent): void {
    this.hidePreview();
    this.host.cancel();
    this.host.setErasing(false);
    // Something else taken from the tray: the ready piece is put away (a piece dragged out is ready once placed).
    if ((this.armed && trayKey(this.armed) !== trayKey(item)) || this.roadReady || this.host.signals.signalReady || (this.carriedThing && trayKey(this.carriedThing.item) !== trayKey(item))) this.arm(null);
    if (this.carriedThing) this.showCarriedThing(null);
    this.host.clearSelection();
    // The last piece's card would cover the bottom of the view, where this one may be going.
    this.host.hud.hideCards();
    if (item.kind === "piece") this.host.setMode(this.pieceFromTray(item, e.pointerId));
    else if (item.kind === "signal") this.host.setMode(this.host.signals.drag(e.pointerId, -1, !!item.oneWay));
    else if (item.kind === "road") {
      // Comes out turned as set in the tray.
      this.host.setMode({ kind: "drag-road", pointerId: e.pointerId, drag: this.host.roads.begin(item.piece, this.trayHeld(), item.auto), overTray: true });
    } else if (item.kind === "prop") {
      this.host.setMode(this.host.propHand.propDrag(item.asset, -1, e.pointerId, this.nextPropHeading(), null, { x: 0, z: 0 }));
    } else if (item.kind === "train") {
      // Ids now, so the train in the hand wears the colours it will have on the track.
      const ids = idsFromBox(this.host.game.world, item.cars, item.looks);
      const cars = item.cars.map((kind, i) => ({ kind, facing: 1 as const, lever: 0 as const, id: ids[i], look: item.looks?.[i] ?? ("classic" as const) }));
      this.host.setMode({ kind: "drag-train", pointerId: e.pointerId, cars, origin: null, ghost: this.host.trainHand.trainGhost(cars), target: null, overTray: true, motion: createPointerMotion(), facing: null });
    }
    // Taken out by a move (up off the shelf): held where that move is now. This handler had already seen that move
    // (before there was anything to drag), so a flick that lifts straight after it, with no move between, would drop
    // a piece still counted as over the tray, put back without a word (QA).
    if (e.pointerId !== -1 && typeof e.clientX === "number" && this.host.mode().kind !== "idle") this.host.updateDrag(e.clientX, e.clientY);
  }

  guideHeld(held: { type: PieceTypeId; heading: number } | null): void {
    this.guided = held;
  }

  /** A new piece taken from the tray, held (not yet drawn: the first pointer move places it). */
  private pieceFromTray(item: Extract<TrayItem, { kind: "piece" }>, pointerId: number): Extract<Mode, { kind: "drag-piece" }> {
    // Comes out turned and flipped as set in the tray.
    const flipped = this.trayFlipped && getPieceDef(item.type, false).flippable;
    const ghost = this.host.heldMesh(item.type, flipped);
    ghost.visible = false;
    return {
      kind: "drag-piece",
      pointerId,
      type: item.type,
      flipped,
      heldFlipped: flipped,
      // A depot can't mirror: Flip turns it right round instead, so its building is on the other side of the line.
      // A goal's guided piece comes out the way it fits at the guided spot (see `guideHeld`).
      heading:
        this.guided?.type === item.type
          ? this.guided.heading
          : this.trayHeading() + (this.trayFlipped && this.host.splices(item.type) ? Math.PI : 0),
      pieceId: -1,
      tray: item,
      auto: item.auto,
      from: null,
      offset: { x: 0, z: 0 },
      ghost,
      snap: { kind: "none" },
      pose: { x: 0, z: 0, heading: 0 },
      looseY: 0,
      covers: null,
      rest: null,
      blocked: null,
      risers: [],
      overTray: true,
      goal: { x: 0, y: 0, z: 0, heading: 0 },
      shown: { x: 0, y: 0, z: 0, heading: 0, scale: 0.6, tiltX: 0, tiltZ: 0 },
      fresh: true,
    };
  }

  /**
   * Kit pieces shown in the tray: build their models when idle, one at a time, and check a placement of each once, so
   * a kit's first drag isn't the one its model is built on (a long task as it comes out of the tray: 15-20 ms in
   * headless Chromium on a desktop, several times that on a phone, delaying the first pointer moves) nor the one its
   * placement checks are compiled on. A returning player's tray pictures are saved, so nothing else has built them.
   */
  warmKits(items: readonly TrayItem[]): void {
    const idle = this.kitsToWarm.length === 0;
    for (const item of items)
      if (item.kind === "piece" && isKit(item.type) && !this.kitsWarmed.has(item.type)) {
        this.kitsWarmed.add(item.type);
        this.kitsToWarm.push(item.type);
      }
    if (idle && this.kitsToWarm.length > 0) whenIdle(() => this.warmNextKit());
  }

  private warmNextKit(): void {
    const type = this.kitsToWarm.shift();
    if (!type) return;
    const next = () => {
      // (Off the drag's path: a placement where the view is, its answer thrown away.)
      const t = this.host.game.controls.target;
      if (this.host.mode().kind === "idle") this.host.placement(type, false, { x: t.x, z: t.z, heading: 0 }, 0, -1);
      if (this.kitsToWarm.length > 0) whenIdle(() => this.warmNextKit());
    };
    this.host.game.kitView.load(type).then(next, next);
  }

  arm(item: TrayItem | null): void {
    if (this.host.signals.signalReady) {
      this.host.signals.signalReady = false;
      this.host.signals.hideHover();
      if (!item) this.host.onArmed(null);
    }
    // Taking something from the tray puts the eraser down.
    if (item) this.host.setErasing(false);
    // (A carried model or train is put away by anything made ready, or by nothing: see `carriedThing`.)
    this.dropCarriedThing();
    // A road is laid where the map is clicked (see `readyRoad`); anything else puts a ready road away.
    if (item?.kind === "road") {
      this.readyRoad(item);
      return;
    }
    this.readyRoad(null);
    if (item && item.kind !== "piece") item = null;
    if (item === this.armed || (item && this.armed && trayKey(item) === trayKey(this.armed))) return;
    this.armed = item;
    this.flipPressed = false;
    this.flipSeat = null;
    if (this.carried) this.carryCursor(false);
    this.carried = false;
    this.carryAt = null;
    this.hidePreview();
    this.host.onArmed(item);
  }

  /** The first time a ready piece waits at a free end (see `previewNextAt`): how to add it. */
  private hintArmed(): void {
    if (this.armHinted) return;
    this.armHinted = true;
    this.host.hud.toast(tr("Tap the waiting piece to add it · tap another in the tray to swap it"), false, 3200);
  }

  private readyRoad(item: Extract<TrayItem, { kind: "road" }> | null): void {
    if (this.roadReady) {
      this.host.roads.cancel(this.roadReady.drag);
      this.roadReady = null;
      if (!item) this.host.onArmed(null);
    }
    if (!item) return;
    if (this.armed) {
      this.armed = null;
      this.hidePreview();
    }
    this.host.clearSelection();
    this.host.hud.hideCards();
    this.roadReady = { item, drag: this.host.roads.begin(item.piece, this.trayHeld(), item.auto) };
    this.host.onArmed(item);
    if (!this.roadHinted) {
      this.roadHinted = true;
      this.host.hud.toast(tr("Click the map to lay it · tap it in the tray again to stop"), false, 3200);
    }
  }

  /** A piece put down from the tray (see `laid`). */
  noteLaid(id: number): void {
    const p = this.host.game.layout.getPiece(id);
    if (!p) return;
    this.laid.push({ id, type: p.type, x: p.pose.x, z: p.pose.z });
    if (this.laid.length > 12) this.laid.shift();
  }

  /** The newest piece put down from the tray that's still where it went, or -1. */
  private lastLaid(): number {
    for (let i = this.laid.length - 1; i >= 0; i--) {
      const l = this.laid[i];
      const p = this.host.game.layout.getPiece(l.id);
      if (p && p.type === l.type && Math.hypot(p.pose.x - l.x, p.pose.z - l.z) < 1) return l.id;
    }
    return -1;
  }

  /**
   * A tile tapped with a finger: the piece waits, joined on, at the end where one waits already (swapping it), else at a
   * free end in view (or just out of it) of the piece selected, or of the last one put down. A tap on it there puts it down, so a line of
   * different pieces is laid by taps, not a drag for each. Nothing changes if it can't join on there.
   */
  private waitWith(item: Extract<TrayItem, { kind: "piece" }>): void {
    if (this.host.isDrawing() || this.host.isPicking() || this.host.mode().kind !== "idle") return;
    const old = this.armed;
    const swapAt = old && this.preview ? this.waitsAt : -1;
    const at = swapAt !== -1 ? swapAt : this.host.selectedPiece() !== -1 ? this.host.selectedPiece() : this.lastLaid();
    if (at === -1) return;
    const selected = this.host.selectedPiece() !== -1;
    if (selected && !this.hasFreeEnd(at)) return;
    this.host.clearSelection();
    if (selected) this.host.hud.hideCards();
    this.arm(item);
    if (this.previewNextAt(at, swapAt === -1 ? NEAR_VIEW : Infinity) && this.preview?.snap.kind === "snapped") {
      this.showWaiting();
      return;
    }
    this.arm(null);
    if (swapAt === -1 || !old) return;
    this.arm(old);
    this.previewNextAt(swapAt);
    this.host.hud.toast(tr("{thing} doesn't fit there", { thing: say(item.label) }), false, 2600);
  }

  /**
   * The view slid over, no more than it takes, so the waiting piece shows whole: a line laid by taps soon runs off a
   * phone's edge, and the next piece waited there out of sight till you panned to it. (Only after a tap that asked for
   * it, never a drag; not with a train followed.)
   */
  private showWaiting(): void {
    const g = this.host.game;
    const m = this.preview;
    if (!m || this.waitsAt === -1 || g.following !== -1) return;
    const r = g.canvas.getBoundingClientRect();
    const room = g.director.roomOf?.() ?? { left: 0, top: 0, right: r.width, bottom: r.height };
    const far = this.farEnd(m);
    const edge = 28;
    const [w, h] = [room.right - room.left, room.bottom - room.top];
    if (w < 4 * edge || h < 4 * edge) return;
    const v = far.clone().project(g.camera);
    if (v.z > 1) return;
    const x = ((v.x + 1) / 2) * r.width;
    const y = ((1 - v.y) / 2) * r.height;
    const tx = Math.min(room.right - edge, Math.max(room.left + edge, x));
    const ty = Math.min(room.bottom - edge, Math.max(room.top + edge, y));
    if (Math.hypot(tx - x, ty - y) < 1) return;
    // (On to a third of the way in, so the next few taps need no slide each.)
    const inX = tx === x ? tx : tx + Math.sign(tx - x) * w * 0.3;
    const inY = ty === y ? ty : ty + Math.sign(ty - y) * h * 0.3;
    const under = this.host.groundAt(r.left + inX, r.top + inY);
    if (!under) return;
    const target = g.controls.target.clone();
    target.x += far.x - under.x;
    target.z += far.z - under.z;
    g.director.glideTo(target, g.camera.position.distanceTo(g.controls.target), { duration: 0.35 });
  }

  /** The waiting piece's end furthest from the one it's joined on by (a piece's own place is one of its ends). */
  private farEnd(m: Extract<Mode, { kind: "drag-piece" }>): Vector3 {
    const { x, y, z, heading } = m.goal;
    const [c, s] = [Math.cos(heading), Math.sin(heading)];
    const far = new Vector3(x, y, z);
    let most = -1;
    for (const e of getPieceDef(m.type, m.flipped).connectors) {
      const ex = x + e.pose.x * c - e.pose.z * s;
      const ez = z + e.pose.x * s + e.pose.z * c;
      const d = Math.hypot(ex - this.previewFrom.x, ez - this.previewFrom.z);
      if (d > most) {
        most = d;
        far.set(ex, y, ez);
      }
    }
    return far;
  }

  /** Has this piece an end the line can run on from? */
  private hasFreeEnd(pieceId: number): boolean {
    const g = this.host.game;
    const p = g.layout.getPiece(pieceId);
    return !!p && getPieceDef(p.type, p.flipped).connectors.some((_, i) => g.layout.joinedConnector(connectorRef(pieceId, i)) === -1);
  }

  /**
   * Tray tap: a road is made ready to lay (or put away, if it already is); the ready piece is put away; another piece
   * waits at the end of the line (see `waitWith`).
   */
  tapTrayPiece(item: TrayItem): void {
    if (item.kind === "signal") {
      // (Tapped again: put away. The other signal tile tapped: that one's ready instead.)
      const oneWay = !!item.oneWay;
      this.host.signals.ready(!this.host.signals.signalReady || this.host.signals.signalOneWay !== oneWay, oneWay);
      return;
    }
    if (item.kind === "road") {
      this.arm(this.roadReady && trayKey(this.roadReady.item) === trayKey(item) ? null : item);
      return;
    }
    if (this.isArmed(item)) this.arm(null);
    else if (item.kind === "piece") this.waitWith(item);
  }

  /** Is this tray item the ready piece (waiting to be added with a tap)? */
  isArmed(item: TrayItem): boolean {
    return this.armed !== null && trayKey(this.armed) === trayKey(item);
  }

  /** Is anything carried (a piece, a model or a train)? */
  get carrying(): boolean {
    return this.carried || this.carriedThing !== null;
  }

  /** Is this tray item carried (clicked in the tray: see `carried`)? */
  isCarried(item: TrayItem): boolean {
    if (this.carriedThing) return trayKey(this.carriedThing.item) === trayKey(item);
    return this.carried && this.isArmed(item);
  }

  /** The carried model or train put away: its ghost (and a model's outline) gone, unmarked in the tray. */
  private dropCarriedThing(): void {
    const c = this.carriedThing;
    if (!c) return;
    this.carriedThing = null;
    this.carryAt = null;
    this.carryCursor(false);
    this.host.game.scene.remove(c.m.ghost);
    if (c.m.kind === "drag-train") disposeObject(c.m.ghost);
    else this.host.propHand.propOutline.hide();
    this.host.game.invalidate();
    this.host.onArmed(null);
  }

  /** A model or train's carried ghost, as its drag out of the tray starts it (turned as the tray says). */
  private carriedDrag(item: Extract<TrayItem, { kind: "prop" | "train" }>): Extract<Mode, { kind: "drag-prop" | "drag-train" }> {
    if (item.kind === "prop") return { ...this.host.propHand.propDrag(item.asset, -1, -3, this.nextPropHeading(), null, { x: 0, z: 0 }), quiet: true };
    const cars = item.cars.map((kind, i) => ({ kind, facing: 1 as const, lever: 0 as const, look: item.looks?.[i] ?? ("classic" as const) }));
    const ghost = this.host.trainHand.trainGhost(cars);
    ghost.visible = false;
    this.host.game.scene.add(ghost);
    return { kind: "drag-train", pointerId: -3, cars, origin: null, ghost, target: null, overTray: true, motion: createPointerMotion(), facing: null };
  }

  /** The carried model or train shown where the mouse is (x, y), as its drag would hold it there; or hidden (null). */
  showCarriedThing(at: { x: number; y: number } | null): void {
    const c = this.carriedThing;
    if (!c || this.host.mode().kind !== "idle") return;
    if (!at) {
      if (!c.m.ghost.visible) return;
      c.m.ghost.visible = false;
      if (c.m.kind === "drag-prop") this.host.propHand.propOutline.hide();
      this.host.game.invalidate();
      return;
    }
    const touch = this.host.lastPointerWasTouch();
    this.host.setLastPointerWasTouch(false);
    this.host.setMode(c.m);
    this.host.updateDrag(at.x, at.y);
    this.host.setMode({ kind: "idle" });
    this.host.setLastPointerWasTouch(touch);
    this.host.game.director.setEdgePointer(null);
    this.host.game.moveShadows();
    this.host.game.invalidate();
  }

  /**
   * A click on the map with a model or train carried: one taken from the tray and put down there, as if dragged out
   * and let go (Game mode: made on the spot, or refused saying why, which puts it away). The next follows the mouse.
   */
  placeCarriedThing(x: number, y: number): void {
    const c = this.carriedThing;
    if (!c) return;
    if (!this.host.trayAllowed(c.item)) {
      this.arm(null);
      return;
    }
    c.m.ghost.visible = false;
    this.startTrayDrag(c.item, { pointerId: -1 } as PointerEvent);
    const m = this.host.mode();
    if (m.kind !== "drag-prop" && m.kind !== "drag-train") return;
    // (Facing as the carried ghost shown there faces: the mouse's way along the track.)
    if (m.kind === "drag-train" && c.m.kind === "drag-train") {
      copyPointerMotion(c.m.motion, m.motion);
      m.facing = c.m.facing;
    }
    const touch = this.host.lastPointerWasTouch();
    this.host.setLastPointerWasTouch(false);
    this.host.updateDrag(x, y);
    this.host.setLastPointerWasTouch(touch);
    m.overTray = false;
    if (m.kind === "drag-prop") this.host.propHand.dropProp(m);
    else this.host.trainHand.dropTrain(m);
    // (Carried, what's put down isn't selected, nor its card opened: the next goes down with the next click.)
    if (this.carriedThing) {
      this.host.clearSelection();
      this.host.hud.hideCards();
      // A model comes out turned as the last one went down.
      if (c.m.kind === "drag-prop") c.m.heading = this.nextPropHeading();
      this.showCarriedThing({ x, y });
    }
  }

  /** A tray item clicked with a mouse or pen: a piece is carried (or put away, if it was); a road is made ready. */
  carryTrayItem(item: TrayItem): void {
    if (item.kind !== "piece" && item.kind !== "prop" && item.kind !== "train") {
      this.tapTrayPiece(item);
      return;
    }
    if (this.isCarried(item)) {
      this.arm(null);
      return;
    }
    this.host.cancel();
    this.host.setDrawing(false);
    this.host.setErasing(false);
    this.arm(null);
    this.host.clearSelection();
    this.host.hud.hideCards();
    if (item.kind === "piece") {
      this.arm(item);
      this.carried = true;
    } else this.carriedThing = { item, m: this.carriedDrag(item) };
    this.host.onArmed(item, true);
    this.carryCursor(true);
    // (Up a good while, the first time: QA missed it at three seconds.)
    if (!this.carryHinted) {
      this.carryHinted = true;
      this.host.hud.toast(tr("Click to place · Esc to stop"), false, 7000);
    }
  }

  /** Over the map, the pointer says something's carried (a copy cursor), or goes back to the arrow. */
  private carryCursor(on: boolean): void {
    this.host.game.canvas.style.cursor = on ? "copy" : "";
  }

  /** Has the camera moved since this was last asked (see `tick`)? */
  carryCameraMoved(): boolean {
    const c = this.host.game.camera;
    const now = [c.position.x, c.position.y, c.position.z, c.quaternion.x, c.quaternion.y, c.quaternion.z, c.quaternion.w];
    const last = this.carryCamera;
    let moved = last.length !== now.length;
    for (let i = 0; i < now.length && !moved; i++) moved = Math.abs(now[i] - last[i]) > (i < 3 ? 0.01 : 1e-6);
    if (moved) for (let i = 0; i < now.length; i++) last[i] = now[i];
    return moved;
  }

  /** Whatever's carried shown again where the mouse is (the view moved, or an undo changed the map). */
  refreshCarried(): void {
    const at = this.carryAt;
    if (!at || this.host.mode().kind !== "idle") return;
    if (this.carriedThing) this.showCarriedThing(at);
    else if (this.carried) this.showPreview(at.x, at.y);
  }

  /** The carried piece's ghost shown again where the mouse is (it was turned or flipped in the tray). */
  private refreshCarry(): void {
    this.hidePreview();
    const at = this.carryAt;
    if (at) this.showPreview(at.x, at.y);
  }

  /** Quarter turns a road comes out of the tray at: as set in the tray, from facing away from the camera. */
  private trayHeld(): number {
    return Math.round(this.host.cameraHeading() / (Math.PI / 2)) + Math.floor(this.trayTurns / 2);
  }

  /**
   * Put the ready piece down at screen point x, y (where its ghost waits), as if dragged there from the tray and let
   * go: onto the free end there. True if one was tried (placed, or refused with the reason shown).
   */
  placeArmedAt(x: number, y: number, flipped?: boolean): boolean {
    const item = this.armed;
    if (!item) return false;
    // The ready piece comes out of the toy box like one taken from the tray (Game mode: owned, or made on the spot).
    if (!this.host.trayAllowed(item)) return false;
    this.startTrayDrag(item, { pointerId: -1 } as PointerEvent);
    const m = this.host.mode();
    if (m.kind !== "drag-piece") return false;
    m.tapReach = TAP_REACH;
    // (The waiting one tapped: mirrored as it was shown.)
    if (flipped !== undefined) this.host.mirrorHeld(m, flipped);
    // A tap puts it where the finger is, not above it (as a held piece floats).
    const touch = this.host.lastPointerWasTouch();
    this.host.setLastPointerWasTouch(false);
    this.host.updateDrag(x, y);
    this.host.setLastPointerWasTouch(touch);
    m.overTray = false;
    if (!m.ghost.visible) {
      this.host.cancel();
      return false;
    }
    this.host.dropPiece(m);
    if (!this.carried) this.showWaiting();
    return true;
  }

  showPreview(x: number, y: number, touch = false, anywhere = false): void {
    const item = this.armed;
    // Over track (or a train, a model) a click selects what's there, so nothing is shown: the piece appears only where
    // a click would put it down.
    // (Carried, it shows over track too: a click there puts it down, joined to it.)
    if (!item || item.kind !== "piece" || this.host.mode().kind !== "idle" || this.host.isPicking() || (!this.carried && (this.host.somethingSelected() || this.host.pick(x, y)))) {
      this.hidePreview();
      return;
    }
    const m = (this.preview ??= { ...this.pieceFromTray(item, -2), tapReach: TAP_REACH });
    // Worked out exactly as a held piece is, then drawn where it would land (no trailing: it's not in a hand).
    const wasTouch = this.host.lastPointerWasTouch();
    this.host.setLastPointerWasTouch(touch);
    this.host.setMode(m);
    this.host.updateDrag(x, y);
    this.host.setMode({ kind: "idle" });
    this.host.setLastPointerWasTouch(wasTouch);
    this.host.game.director.setEdgePointer(null);
    m.overTray = !anywhere && this.host.hud.isOverTray(x, y);
    if (m.overTray) m.ghost.visible = false;
    const mat = m.ghost.matrix;
    mat.makeRotationY(-m.goal.heading);
    mat.setPosition(m.goal.x, m.goal.y, m.goal.z);
    this.host.game.moveShadows();
    this.host.game.invalidate();
  }

  hidePreview(): void {
    const m = this.preview;
    if (!m) return;
    this.preview = null;
    this.waitsAt = -1;
    this.previewAt = null;
    this.previewFacing = null;
    this.host.game.scene.remove(m.ghost);
    this.host.clearTreeKey();
    this.host.game.previewTrees(null);
    this.host.game.invalidate();
  }

  /** The waiting ghost worked out again where it waits, mirrored from how it was shown (Flip was pressed for it). */
  private reshowPreview(): void {
    const at = this.previewAt;
    const item = this.armed;
    if (!at || !this.preview || item?.kind !== "piece") return;
    const flipped = !this.preview.flipped;
    const v = at.clone().project(this.host.game.camera);
    const r = this.host.game.canvas.getBoundingClientRect();
    const facing = this.previewFacing;
    const waitsAt = this.waitsAt;
    this.hidePreview();
    this.newPreview(facing);
    this.host.mirrorHeld(this.preview!, flipped);
    this.showPreview(r.left + ((v.x + 1) / 2) * r.width, r.top + ((1 - v.y) / 2) * r.height, false, true);
    if (this.preview?.ghost.visible) {
      this.waitsAt = waitsAt;
      this.previewAt = at;
      this.previewFacing = facing;
    } else this.hidePreview();
  }

  /** A fresh waiting ghost for the ready tray piece, held at `facing` if given (else as the tray turns it). */
  private newPreview(facing: number | null): void {
    const item = this.armed;
    if (item?.kind !== "piece") return;
    this.hidePreview();
    const m = { ...this.pieceFromTray(item, -2), tapReach: TAP_REACH };
    if (facing !== null && this.guided?.type !== item.type) m.heading = facing;
    this.preview = m;
  }

  /** The heading a tray piece has with its first end joined to free end `w` (so it runs on from it). */
  private headingOnFrom(item: Extract<TrayItem, { kind: "piece" }>, w: WorldConnector): number {
    const type: PieceTypeId = item.auto ? "straight-216" : item.type;
    const flipped = this.trayFlipped && getPieceDef(type, false).flippable;
    const c = getPieceDef(type, flipped).connectors[0].pose;
    return normalizeAngle(w.heading + Math.PI - c.heading);
  }

  /** True if screen point x, y is on the waiting ghost (or close by: it's a small thing to hit with a finger). */
  onPreview(x: number, y: number): boolean {
    const m = this.preview;
    if (!m || !m.ghost.visible || !this.previewAt) return false;
    const r = this.host.game.canvas.getBoundingClientRect();
    const at = (v: Vector3) => ({ x: r.left + ((v.x + 1) / 2) * r.width, y: r.top + ((1 - v.y) / 2) * r.height });
    // Near its own place (one of its ends), or near where it was shown from (the free end's side of it).
    const mid = at(new Vector3(m.goal.x, m.goal.y, m.goal.z).project(this.host.game.camera));
    const from = at(this.previewAt.clone().project(this.host.game.camera));
    const reach = 44;
    if (Math.hypot(x - mid.x, y - mid.y) < reach || Math.hypot(x - from.x, y - from.y) < reach) return true;
    // Anywhere along it, out to its far end (a tap on a long one's far half put it away).
    if (this.waitsAt === -1) return false;
    const far = this.farEnd(m).project(this.host.game.camera);
    if (far.z > 1) return false;
    const end = at(far);
    const [dx, dy] = [end.x - mid.x, end.y - mid.y];
    const f = Math.max(0, Math.min(1, ((x - mid.x) * dx + (y - mid.y) * dy) / Math.max(1, dx * dx + dy * dy)));
    return Math.hypot(x - mid.x - f * dx, y - mid.y - f * dy) < reach;
  }

  /**
   * After a ready piece goes down: show the next one waiting at the piece's free end (or, with none, put it away).
   * `reach`: how far out of view that end may be, in half-screens from the middle (1: at the edge). True if one waits.
   */
  previewNextAt(pieceId: number, reach = Infinity): boolean {
    const g = this.host.game;
    const p = g.layout.getPiece(pieceId);
    if (!p) return false;
    const w: WorldConnector = { x: 0, z: 0, heading: 0, y: 0, kind: "socket" };
    const def = getPieceDef(p.type, p.flipped);
    const r = g.canvas.getBoundingClientRect();
    // Only at an end the line runs on from (not beside the road a terminus came in by, nor round a turntable).
    const ends = onwardEnds(def, def.connectors.map((_, i) => g.layout.joinedConnector(connectorRef(pieceId, i)) !== -1));
    // A little beyond the end, clear of the track (a tap there puts it down; one on the track selects that), within the
    // piece's reach ahead of the end: a short one's middle as seated there (`waitAhead`; a flat 60 mm left a tight
    // curve waiting loose, unjoined, turned as the camera faces). The Auto piece is held as the long straight.
    const item = this.armed;
    const ahead = item?.kind === "piece" ? waitAhead(item.auto ? "straight-216" : item.type, this.trayFlipped) : WAIT_AHEAD;
    // A free end in view (clear of the tray) if there is one; else one out of view, waiting there till you pan to it.
    for (const inView of [true, false]) {
      for (const i of ends) {
        const ref = connectorRef(pieceId, i);
        g.layout.worldConnector(ref, w);
        const at = new Vector3(w.x + Math.cos(w.heading) * ahead, w.y, w.z + Math.sin(w.heading) * ahead);
        const v = at.clone().project(g.camera);
        if (v.z > 1) continue;
        const sx = r.left + ((v.x + 1) / 2) * r.width;
        const sy = r.top + ((1 - v.y) / 2) * r.height;
        if (inView && (Math.abs(v.x) > 0.95 || Math.abs(v.y) > 0.95 || this.host.hud.isOverTray(sx, sy))) continue;
        if (Math.abs(v.x) > reach || Math.abs(v.y) > reach) continue;
        // Held running on from this end, not as the tray's Turn has it: turned across the line it's past the snap's
        // turn limit, and waited there loose and crosswise (playthrough).
        const facing = item?.kind === "piece" ? this.headingOnFrom(item, w) : null;
        this.newPreview(facing);
        this.showPreview(sx, sy, false, !inView);
        if (this.preview?.ghost.visible) {
          this.waitsAt = pieceId;
          this.previewFrom.x = w.x;
          this.previewFrom.z = w.z;
          this.previewAt = at;
          this.previewFacing = facing;
          // (Said only now: a terminus, or a piece with no room at its ends, has nothing waiting, and is put away.)
          this.hintArmed();
          return true;
        }
        this.hidePreview();
      }
    }
    this.arm(null);
    return false;
  }

  /** The heading (plan) the next piece comes out of the tray at. */
  private trayHeading(): number {
    return this.host.cameraHeading() + this.trayTurns * COARSE_STEP + this.trayFine * FINE_STEP;
  }

  nextPropHeading(): number {
    return this.propHeading ?? this.host.cameraHeading() + Math.PI;
  }

  /**
   * Is a kit piece in hand, or ready to put down with a tap (from a models shelf, whose tray shows only Turn: Flip
   * shows too, and Turn and Flip act on the kit)?
   */
  get holdingKit(): boolean {
    const m = this.host.mode();
    if (m.kind === "drag-piece") return isKit(m.type);
    return this.armed?.kind === "piece" && isKit(this.armed.type);
  }

  /**
   * The tray's Turn arrow, as seen on screen (degrees clockwise from straight up = away from the camera): which way
   * the next model faces (`props`), or the next piece runs.
   */
  trayArrow(props: boolean): number {
    // (Asked every frame: no vector made for it.)
    const d = this.host.game.camera.getWorldDirection(arrowLook);
    const heading = props ? this.nextPropHeading() : this.trayHeading();
    const a = ((heading - Math.atan2(d.z, d.x)) * 180) / Math.PI;
    return ((a % 360) + 540) % 360 - 180;
  }

  /**
   * Tray "Turn": turns the piece in hand (if any) and every piece taken out after it (`props`: every model), an eighth
   * (to the next eighth, if it's turned in between), or `fine`, 15° (`FINE_STEP`).
   */
  turnTrayPiece(props = false, fine = false): void {
    const m = this.host.mode();
    // (A kit piece from a models shelf, in hand or ready, turns as a piece: the shelf's own Turn is for models.)
    if ((props && !this.holdingKit) || m.kind === "drag-prop") {
      if (m.kind === "drag-prop") this.host.rotateSelected(fine);
      else {
        const h = this.nextPropHeading();
        this.propHeading = fine ? nextFine(h) : nextCoarse(h);
        // (Carried, its ghost turns where it is.)
        const c = this.carriedThing;
        if (c?.m.kind === "drag-prop") {
          c.m.heading = this.propHeading;
          if (this.carryAt) this.showCarriedThing(this.carryAt);
        }
      }
      return;
    }
    const holding = m.kind === "drag-piece";
    if (holding) this.host.rotateSelected(fine);
    // (Roads go on squares: a quarter turn each time, fine or not.)
    if (m.kind === "drag-road") this.host.roads.turnHeld(m.drag);
    else if (this.roadReady) this.host.roads.turnHeld(this.roadReady.drag);
    const was = this.trayHeading();
    if (fine && this.trayFine < 2) this.trayFine++;
    else {
      // (Turned in between, Turn goes on to the next eighth: as `nextCoarse`.)
      this.trayFine = 0;
      this.trayTurns = (this.trayTurns + 1) % 8;
    }
    this.guided = null;
    // Nothing in hand: the next piece shows for a moment, turning, so you see which way it'll come out. (Carried, its
    // ghost turns.)
    if (this.carried && !holding) this.refreshCarry();
    else if (!holding && !this.roadReady && m.kind !== "drag-road") this.showNextPiece(was);
    this.host.onTurned();
  }

  /**
   * Show the piece the tray will give next (the ready one, else a long straight) floating in the middle of the view,
   * turning from `from` to the way it'll come out now (mirrored as it'll come out), for a second, then away.
   */
  private showNextPiece(from: number): void {
    const g = this.host.game;
    const r = g.canvas.getBoundingClientRect();
    const ground = this.host.groundAt(r.left + r.width / 2, r.top + r.height * 0.42);
    if (!ground) return;
    const item = this.armed?.kind === "piece" ? this.armed : null;
    const type: PieceTypeId = item && !item.auto ? item.type : "straight-216";
    const flipped = this.trayFlipped && getPieceDef(type, false).flippable;
    const to = this.trayHeading();
    const old = this.nextShown;
    if (old) {
      from = old.heading;
      this.host.dropHeld(old.mesh);
    }
    const mesh = this.host.heldMesh(type, flipped);
    g.scene.add(mesh);
    const shown = { mesh, heading: to };
    this.nextShown = shown;
    // Its middle over the spot, as it's turned.
    const at = (heading: number): PiecePose => {
      const p = poseForCentre(type, flipped, ground.x, ground.z, heading);
      return { x: p.x, y: ground.y + HOLD_LIFT * 3, z: p.z, heading };
    };
    let held = 0;
    g.flourishes.add(
      turn(mesh, at(from), at(to), () => {
        if (this.nextShown !== shown) return;
        // A moment to see it, then away.
        g.flourishes.add({
          update: (dt) => (held += dt) < 1,
          dispose: () => {
            if (this.nextShown !== shown) return;
            g.flourishes.add(
              shrinkAway(mesh, () => {
                this.host.dropHeld(mesh);
                if (this.nextShown === shown) this.nextShown = null;
              }),
            );
          },
        });
      }),
    );
    g.invalidate();
  }

  /** Tray "Flip": mirrors the piece in hand (if any) and every piece taken out after it. */
  flipTrayPiece(): void {
    const m = this.host.mode();
    const holding = m.kind === "drag-piece";
    // Flip mirrors what's shown. A carried or waiting curve may be shown mirrored from the tray's setting (turned on as
    // the curve it meets: `keepTurning`), so the tray's hand becomes the other of the one shown, not just the other of
    // the tray's own (which, for such a curve, was the hand already shown: Flip did nothing, 2026-11-27). Kept while
    // the mouse is over the button (the ghost hidden, its hand remembered).
    const shown = !holding && this.preview && !this.preview.auto && mirrors(this.preview.type) ? this.preview.heldFlipped : null;
    if (holding) this.host.flipSelected();
    else if (this.preview) this.host.pinFlipSeat(this.preview);
    this.trayFlipped = shown !== null ? !shown : !this.trayFlipped;
    this.flipPressed = true;
    this.guided = null;
    // Nothing in hand: the next piece shows for a moment, mirrored as it'll come out. (Carried, its ghost flips.)
    if (this.carried && !holding) this.refreshCarry();
    // Waiting at the end of the last one put down: it's shown again there, mirrored (as the player has it now, not
    // turning on as the curve it meets: #8), so a tap on it puts down what's shown.
    else if (!holding && this.preview?.ghost.visible && this.previewAt) this.reshowPreview();
    else if (!holding && !this.roadReady && m.kind !== "drag-road") this.showNextPiece(this.nextShown?.heading ?? this.trayHeading());
    this.host.onTurned();
  }
}
