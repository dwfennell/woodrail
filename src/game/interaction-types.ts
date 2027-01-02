import { msg } from "../i18n";
import { Box3, DoubleSide, Mesh, MeshBasicMaterial, Shape, ShapeGeometry, Vector3, type BufferGeometry, type MOUSE, type Object3D, type TOUCH, type Group } from "three";
import type { Placement, RiserAt } from "../editor/editor";
import { STORE_MODES, type CargoKind, type CargoSlot, type DepotState, type YardBuild, type YardOrder } from "../economy";
import { CELL, STYLE_REACH, type BlockReason, type Landscape } from "../landscape";
import { plotSlotOf, type LandBlock, type LandEditor, type Scenery } from "../landscape/edit";
import type { PropBlock, TrackIndex } from "../props/placement";
import type { PropPose } from "../props/store";
import { findBuilding } from "../props/towns";
import type { Look } from "../render/dressing/buildings";
import type { PiecePose } from "../render/flourishes";
import { pieceGeometry } from "../render/track-view";
import { CAR_SPECS, COUPLER_GAP, type CarKind, type CarLook, type Cursor } from "../sim";
import { flipSwapsEnds, getPieceDef, SNAP_CAPTURE_RADIUS, type PieceTypeId, type Pose, type SnapResult, type WorldConnector } from "../track";
import type { TrayItem } from "../ui/hud";
import type { YardBlock } from "./depot-footprint";
import type { EraseRefusal } from "./erase";
import type { SiteMove } from "./grand";
import type { PointerMotion } from "./place-facing";
import type { RoadDrag } from "./road-hand";
import type { Aim as SignalAim } from "./signal-hand";
import type { TownLot, TownMoveBlock } from "./town-moves";
import { progressOf } from "./yards";

/** Said of a signal put on a joint in a tunnel. */
export const SIGNAL_DARK = msg("Signals need daylight: put it outside the tunnel");

/** Run `f` when the page is idle (soon after, where the browser has no idle callbacks). */
export function whenIdle(f: () => void): void {
  const idle = (globalThis as { requestIdleCallback?: (f: () => void, o?: { timeout: number }) => number }).requestIdleCallback;
  if (idle) idle(f, { timeout: 2000 });
  else setTimeout(f, 50);
}

/** The middle of a drawn shape, in its own frame (before it's turned to a heading or moved). */
export function geometryMiddle(g: BufferGeometry): Vector3 {
  if (!g.boundingBox) g.computeBoundingBox();
  return g.boundingBox!.getCenter(new Vector3());
}

const middles = new WeakMap<Object3D, Vector3>();
/** The middle of a ghost (a train, a prop, a load) in its own frame, measured once: it's built at the origin, unturned. */
export function objectMiddle(o: Object3D): Vector3 {
  let m = middles.get(o);
  if (!m) {
    const { position, rotation } = o;
    const p = position.clone();
    const r = rotation.clone();
    position.set(0, 0, 0);
    rotation.set(0, 0, 0);
    o.updateMatrixWorld(true);
    m = new Box3().setFromObject(o).getCenter(new Vector3());
    position.copy(p);
    rotation.copy(r);
    o.updateMatrixWorld(true);
    middles.set(o, m);
  }
  return m;
}

/** A point `(x, z)` in a shape's own frame, turned to `heading` (as `pieceMatrix` turns it). */
export function turned(x: number, z: number, heading: number): { x: number; z: number } {
  const c = Math.cos(heading);
  const s = Math.sin(heading);
  return { x: x * c - z * s, z: x * s + z * c };
}

/** Where a piece at `pose` looks to be: the middle of its drawn shape (as `pieceMatrix` places it). */
export function visualCentre(type: PieceTypeId, flipped: boolean, pose: Pose, geometry = pieceGeometry(type, flipped)): { x: number; z: number } {
  const b = geometryMiddle(geometry);
  const t = turned(b.x, b.z, pose.heading);
  return { x: pose.x + t.x, z: pose.z + t.z };
}

/**
 * On touch, held things float this far (px) straight above the finger so it doesn't hide them: the held thing's centre,
 * the same for every piece and every zoom (QA I5: with the grab point kept, it floated 30–90 px off, by piece and zoom,
 * and every snap took corrections). About a fingertip's height: just clear of the nail. The centre is the middle of
 * the thing as drawn, height and all (a bridge's arches reach down, an engine stands tall): aiming its foot at the
 * lifted point put a tall thing far above it close up, and a bridge under the thumb.
 */
export const TOUCH_LIFT_PX = 56;
/** A finger this near (mm, on the ground) a guide's marker holds the piece there, not above the finger (see `guideSpots`). */
export const GUIDE_REACH = 130;
/** A tap on touch takes a car this near it on screen (half a 44 px target): cars are small at the default zoom. */
export const TOUCH_SLACK_PX = 22;
/** Planning a route: how near (px, a finger; half for a mouse) a tap beside a station or depot's track takes the place. */
export const PLACE_SLACK_PX = 24;
/** About the middle of a car's body above the rails (mm): where a finger aims at it. */
export const CAR_BODY_MID_MM = 14;
/** Loose pieces snap to this grid (mm): a quarter of a landscape square, the step between straight lengths. */
export const PLACE_GRID = CELL / 4;
/** A train dropped this far (mm) beyond half its own length from another's end couples on to it. */
export const JOIN_REACH = 80;

/**
 * Is this piece's mirror image another shape, one it can't be seated as by its other end (a curve)? Not a ramp's or a
 * buffer's flip, which only swaps its ends' peg and hole.
 */
export function mirrors(type: PieceTypeId): boolean {
  return getPieceDef(type, false).flippable && getPieceDef(type, true) !== getPieceDef(type, false) && !flipSwapsEnds(type);
}

/** Along-track distance from the first car's leading axle to car `index`'s leading axle (see `Sim.addTrain`). */
export function trainSpan(cars: readonly { kind: CarKind }[], index: number): number {
  let d = 0;
  for (let i = 0; i < index; i++) {
    const spec = CAR_SPECS[cars[i].kind];
    const next = CAR_SPECS[cars[i + 1].kind];
    d += spec.length - spec.bogieInset + COUPLER_GAP + next.bogieInset;
  }
  return d;
}

/**
 * Placed track can be picked up when it looks big enough on screen to take hold of: a medium straight (144 mm) at
 * least this many pixels long. Zoomed out further, a press on track pans the view like the floor.
 */
export const GRAB_MIN_PX = 54;
export const GRAB_PIECE_MM = 144;
/** A press on the ground let go within this (ms) is a tap (a long one counts: a slow phone delays the lift). */
export const FLOOR_TAP_MS = 1200;
/** How far (mm) a picked group's free end reaches for a free end of other track to click onto, and how far off facing. */
export const GROUP_SNAP_REACH = SNAP_CAPTURE_RADIUS;
export const GROUP_SNAP_ANGLE = (8 * Math.PI) / 180;
/** A ready piece put down with a tap seats on a free track end this far (mm) from the finger (the end itself is track; was 80). */
export const TAP_REACH = 27;
/** A clearing sweep looks under the pointer this often along its way (px): a fast sweep doesn't jump a piece. */
export const ERASE_STEP_PX = 8;
/** …but at most this many looks a move (a raycast each): a far flick on a phone is looked along more sparsely. */
export const ERASE_LOOKS = 24;
/** At most this many squares of roads and trees a sweep passed over are outlined (each is a line drawn). */
export const ERASE_STAY_MARKS = 48;
/** How high a held piece floats above where it would land (mm). */
export const HOLD_LIFT = 12;
/** An OrbitControls touch mapping that does nothing (it falls through to "no gesture"). */
export const NO_TOUCH = -1 as unknown as TOUCH;
export const NO_MOUSE = -1 as unknown as MOUSE;
export const MAX_TILT = (2 * Math.PI) / 180;
export const TRAIN_DROP_RANGE = 70;

/**
 * Why a piece can't go somewhere: the track's own reasons, a mode's rule ("site", with its own message), a depot
 * held over a line where it can't take a straight's place ("splice-fit": no straight there its length; "splice-busy":
 * a train on it; "splice-onto": over other track, not a straight), or no room for a depot's yard beside its track
 * (`YardBlock`: something on the ground there, a hill, or water), or track run into a player's depot's yard ("in-yard").
 */
export type PlaceBlock = BlockReason | YardBlock | "in-yard" | "site" | "splice-fit" | "splice-busy" | "splice-onto" | "dig" | "under-bridge";

/** A crossing prop dropped this near a level crossing's middle (mm) goes onto it (see `styleCrossings`). */
export const CROSSING_DROP_REACH = 2 * STYLE_REACH;

export const SPLICE_MESSAGES = {
  "splice-fit": msg("Drop it onto a long straight"),
  "splice-busy": msg("A train is on that straight"),
  "splice-onto": msg("Drop it onto a straight"),
} as const;

export type Press =
  | { kind: "car"; carId: number }
  /** A switch's lever or a signal (`road`: which of a signal piece's signals, a gantry's road; else 0). */
  /** (`slack`: found by a fingertip's slack, this far off it, px; `at`: then, when the press came down.) */
  | { kind: "lever"; pieceId: number; road?: number; corner?: number; slack?: number; at?: number }
  /** A stop disc of the route being planned (its index in the route). */
  | { kind: "route-stop"; index: number }
  | { kind: "route-insert"; after: number }
  /** A via point's disc of the route being planned (the piece it's on). */
  | { kind: "route-via"; pieceId: number }
  /** A track piece; `deck`: a turntable's deck (a tap turns it; a drag or hold moves the piece, as anywhere on it). */
  | { kind: "piece"; pieceId: number; deck?: boolean; at?: { x: number; z: number }; tapOnly?: boolean }
  /** A depot's yard, building or crane (economy depot id). */
  | { kind: "depot"; depotId: number }
  /** A log or plank bundle on a pile or wagon. */
  | { kind: "cargo"; slot: CargoSlot; cargo: CargoKind }
  /** A placed prop (catalogue model). */
  | { kind: "prop"; propId: number }
  /** A road piece the player laid (on square `cell`). */
  | { kind: "road"; cell: number }
  /** A signal mark's post (signals spec §4): a tap holds it at red or lets it go, a long press opens its card. */
  | { kind: "signal"; markId: number }
  /** A secret site not yet found, in its mist (its id in `Landscape.secrets`): a tap opens its card. */
  | { kind: "secret"; secretId: number };

/** A car held in the hand: what it is, which way it faces, its lever, and (when picked up) its id and load. */
export type HeldCar = { kind: CarKind; facing: 1 | -1; lever: -1 | 0 | 1; id?: number; look?: CarLook; cargo?: { kind: CargoKind; count: number } };

export type Mode =
  | { kind: "idle" }
  /**
   * A signal in the hand (signals spec §4): from the tray (`moving` −1) or picked up (`moving`: its mark). `target`:
   * the joint end it would go on (−1: none), facing `dir` along the track under the finger (+1: that path's way; 0:
   * not known yet), `fx`/`fz` where the finger last was on the ground.
   */
  /**
   * A signal in the hand (`SignalHand.updateDrag`): the joint end it goes on (`target`, −1: none; `both`: a pair or a set)
   * or why not (`why`); a deliberate stroke's way along the track (`sx`, `sz`: plan, NaN none; `acc` the stroke so far,
   * mm), the last ground point (`fx`, `fz`), R's `flip`; the point aimed at on screen (`lx`, `ly`: lifted on touch) and
   * the ghost's key (shown again only on a change).
   */
  | { kind: "drag-signal"; pointerId: number; ghost: Group; target: number; both: boolean; why: string | null; sx: number; sz: number; acc: number; fx: number; fz: number; flip: boolean; lx: number; ly: number; overTray: boolean; moving: number; oneWay: boolean; key: string }
  /**
   * The Signal tool, a drag along the track (signals spec §4): a signal at each joint passed, a train's length or more
   * apart (`gap`), facing the way the finger goes (`ats`, each with its ghost). Let go: all put down, one undo step. A
   * press that hardly moves is a tap (one, on the nearest joint).
   */
  | { kind: "signal-run"; pointerId: number; x: number; y: number; moved: boolean; ats: number[]; ghosts: Group[]; gap: number; fx: number; fz: number; oneWay: boolean; aim: SignalAim | null }
  /** `add`: Shift was held (a tap picks the piece, along with any already picked). */
  | {
      kind: "press";
      press: Press;
      pointerId: number;
      pointerType: string;
      x: number;
      y: number;
      ground: Vector3;
      add: boolean;
      /** Drawing, on something near a free end: a drag draws from that end, a tap is a tap on what's there. */
      draws?: boolean;
      /**
       * Drawing, on a line's body (this plain straight): a drag draws a branch off it (a switch goes in), a long press
       * picks the piece up, a tap is a tap on it.
       */
      branch?: number;
      /** With `branch`: the line's way across, on screen (a unit normal), to tell a finger leaving it (see `branchStrayed`). */
      across?: [number, number];
      /** With `branch`: pressed from too far off to take hold of it (it only branches; no hold, no drag). */
      far?: boolean;
      /** On touch, a press on something not selected that a long press would pick up (see touch-hold.ts). */
      hold?: {
        timer: number;
        /** The press's timestamp (the events' clock): the hold is decided by when things happened. */
        t: number;
        /** When (ms after `t`) the finger first went past the slop, or null. */
        strayedAt: number | null;
        /** How long it must rest: `HOLD_MS`, or drawing on a line's body `DRAW_HOLD_MS` (a drag there draws a branch). */
        ms: number;
        /** A train held: it's picked up only once the finger moves (let go, and it's just selected, still running). */
        armed?: boolean;
      };
      /** A press on a switch's lever, finger or mouse: a long press pins it or unpins it (see `armPin`). */
      pin?: { timer: number; t: number; strayedAt: number | null };
    }
  | {
      /** The picked pieces dragged together, rigidly (with the risers under them). */
      kind: "drag-group";
      pointerId: number;
      /** Where it was taken hold of, at the height of the piece pressed. */
      grab: Vector3;
      ids: number[];
      members: Set<number>;
      /** Where they were, and the joints to other track parted for the drag (seated again if it's put back). */
      before: Map<number, Pose>;
      parted: number[];
      /** The group's free ends, where they were. */
      ends: WorldConnector[];
      /** How far it has moved (snapped). */
      dx: number;
      dz: number;
      snapped: boolean;
      blocked: PlaceBlock | null;
      /** The last move drawn (skip a pointer move that lands on the same spot). */
      key: string;
    }
  | {
      kind: "drag-piece";
      pointerId: number;
      type: PieceTypeId;
      /** As drawn and placed: may be mirrored from `heldFlipped` while snapped, to fit the connector it meets. */
      flipped: boolean;
      /** Mirrored or not, as the player chose. */
      heldFlipped: boolean;
      heading: number;
      /** Existing piece being moved, or -1 for a new piece from the tray. */
      pieceId: number;
      /** The tray item a new piece came from (it stays ready for the next, once placed). */
      tray?: TrayItem;
      /** Put down with a tap (not held): it seats on a free end this far (mm) from the finger. */
      tapReach?: number;
      /** The auto straight: held as a long straight, it takes the length that meets a free end along its line. */
      auto?: boolean;
      /** Seated where it can't go, but turned or flipped it would: says so ("Turn it to fit"), not why it can't. */
      hint?: string | null;
      /** The auto straight meets an end two pieces off: the gap this one leaves (shown amber, its far end marked). */
      gap?: number;
      from: { pose: Pose; y: number } | null;
      offset: { x: number; z: number };
      ghost: Mesh;
      snap: SnapResult;
      pose: Pose;
      /** Base height for a loose (unsnapped) drop: high enough to rest on what's under its ends. */
      looseY: number;
      /** A depot held over a line: the straights it would take the place of (it's snapped where they are), or null. */
      covers: readonly number[] | null;
      /** Straights put down with it beside it, in the rest of a longer straight it takes half of (a 108 kit on a 216). */
      rest: readonly Placement[] | null;
      /**
       * A depot picked up from inline (joined at both ends to plain track): the ends it was joined to, from its first
       * end's to its second's, so straights can close the gap it leaves when it goes elsewhere. Else null or absent.
       */
      leaves?: readonly [number, number] | null;
      blocked: PlaceBlock | null;
      /** Risers to put under the piece's ends that are in the air (added with it). */
      risers: RiserAt[];
      overTray: boolean;
      /** Where the held piece is heading (snapped or loose, plus the lift)… */
      goal: PiecePose;
      /** …and where it's drawn: it trails the goal slightly, for weight. */
      shown: PiecePose & { scale: number; tiltX: number; tiltZ: number };
      /** True until the piece has been drawn once (new pieces appear in place rather than flying in). */
      fresh: boolean;
    }
  | {
      kind: "drag-cargo";
      pointerId: number;
      from: CargoSlot;
      cargo: CargoKind;
      ghost: Group;
      overTray: boolean;
    }
  | {
      kind: "drag-prop";
      pointerId: number;
      asset: string;
      /** Carried (clicked in the tray, see `carriedThing`): why it can't go isn't said as the mouse passes, only on a click. */
      quiet?: boolean;
      /** Prop being moved, or −1 for a new one from the tray. */
      propId: number;
      /** Where a moved prop stood (to put it back). */
      from: PropPose | null;
      heading: number;
      /** From the grab point to the prop's origin, so it doesn't jump under the finger. */
      offset: { x: number; z: number };
      ghost: Group;
      pose: PropPose;
      blocked: PropBlock | null;
      overTray: boolean;
      /** The track, sampled once for the drag (it doesn't change meanwhile). */
      track: TrackIndex;
      /**
       * Game mode, a town's house being moved about its town: it snaps to its town's lots (see town-moves.ts). Its
       * building, its town look, the lot under the hand (worked out again only when the square under it changes).
       */
      town?: { building: number; look: Look; editor: LandEditor; cell: number; start: number; lot: TownLot | TownMoveBlock | null; preview: number; told: Set<string> };
      /** Game mode, a grand project's site being moved (`siteMove`): its whole footprint and its city's rule. */
      site?: SiteMove;
    }
  | { kind: "drag-road"; pointerId: number; drag: RoadDrag; overTray: boolean }
  /** Drawing a line of track (the Draw chip on): see `DrawHand`. */
  | { kind: "draw-track"; pointerId: number }
  /**
   * Clearing (the Clear chip on): a tap or a sweep marks what it passes over, taken away when the finger's lifted (see
   * `commitErase`). Where the pointer last was, what's marked, and why what it passed over stays (said once, on lift).
   */
  | { kind: "erase"; pointerId: number; x: number; y: number; pieces: Set<number>; props: Set<number>; signals: Set<number>; told: Map<EraseRefusal, string>; stays: Set<number> }
  | {
      kind: "drag-scenery";
      pointerId: number;
      scenery: Scenery;
      /** The square it was taken hold of by. */
      grab: { col: number; row: number };
      /** How far it would move, in squares. */
      dc: number;
      dr: number;
      blocked: LandBlock | null;
      editor: LandEditor;
    }
  | {
      kind: "drag-train";
      pointerId: number;
      cars: HeldCar[];
      /** Where it came from, to put it back if the drop misses the track. */
      origin: Cursor | null;
      ghost: Group;
      target: Cursor | null;
      overTray: boolean;
      /** The pointer's recent motion: the train faces the way it's been going along the track (`place-facing.ts`). */
      motion: PointerMotion;
      /**
       * The way (world heading) the held train's leading end goes, once the pointer has said (`motion`); followed
       * along the track as the train is moved. Null till then: it goes the way the view looks, as before.
       */
      facing: number | null;
    };

/**
 * A flat arrow lying on the track, pointing +x (its tip 22 mm out): which way a held train will go. Its own geometry
 * and material, freed with the ghost (`disposeObject`).
 */
export function facingArrow(): Mesh {
  const s = new Shape();
  s.moveTo(22, 0);
  s.lineTo(0, 18);
  s.lineTo(0, 8);
  s.lineTo(-12, 8);
  s.lineTo(-12, -8);
  s.lineTo(0, -8);
  s.lineTo(0, -18);
  s.closePath();
  const geometry = new ShapeGeometry(s);
  geometry.rotateX(-Math.PI / 2);
  const mesh = new Mesh(geometry, new MeshBasicMaterial({ color: "#fff6e0", transparent: true, opacity: 0.9, depthWrite: false, side: DoubleSide }));
  mesh.userData.ownsMaterial = true;
  mesh.renderOrder = 2;
  mesh.name = "facing-arrow";
  return mesh;
}

/** Signed shortest turn from angle a to angle b. */
export function angleDelta(a: number, b: number): number {
  let d = (b - a) % (Math.PI * 2);
  if (d > Math.PI) d -= Math.PI * 2;
  if (d < -Math.PI) d += Math.PI * 2;
  return d;
}

/** The plots a town building's squares are in (to redraw when it leaves them). */
export function townSlots(land: Landscape, building: number): number[] {
  return [...new Set((findBuilding(land, building)?.building.cells ?? []).map(plotSlotOf))];
}

/** Is this object drawn: it and everything it's in shown (a ray meets hidden meshes too, a lift's stop board put away)? */
export function shownInTree(o: Object3D | null): boolean {
  for (; o; o = o.parent) if (!o.visible) return false;
  return true;
}

/** The moves the browser ran into this event, or the event itself (an empty list would hide a pan's moves). */
export function coalesced(e: PointerEvent): readonly PointerEvent[] {
  const list = e.getCoalescedEvents?.();
  return list?.length ? list : [e];
}

/** A warehouse's store settings as one number, for its card's change check (no allocation: called every frame). */
export function storeKey(d: DepotState): number {
  // (Hashed, not a number in base 5: 32 goods' modes in base 5 run past what a double holds exactly, and a change to
  // one could be lost. Its stock levels too: a tap on Keep stocked's − or + redraws the card at once.)
  let key = STORE_MODES.indexOf(d.others) + 1;
  for (const m of d.modes) key = (Math.imul(key, 0x01000193) ^ (m === null ? 0 : STORE_MODES.indexOf(m) + 1)) | 0;
  for (let k = 0; k < d.stock.length; k++) key = (Math.imul(key, 0x01000193) ^ (d.stock[k] + 7)) | 0;
  return key;
}

const YARD_KEYS: readonly YardBuild[] = ["tug", "barge", "ship", "ferry"];

/** A yard's card key: what it builds and how far (goods go from its piles into the hull, so its piles alone miss the
 * order starting, stopping and finishing). */
export function yardKey(o: YardOrder | undefined): number {
  return o ? 1 + YARD_KEYS.indexOf(o.build) * 10000 + Math.round(progressOf(o) * 1000) : 0;
}
